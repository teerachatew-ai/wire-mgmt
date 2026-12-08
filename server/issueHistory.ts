import { prepare, rawQuery } from './db';

/* ประวัติยอดเบิกของใบเบิก (เบิกครั้งแรกเท่าไร → คืนกี่ครั้ง → ยอดเบิกถูกแก้เมื่อไร โดยใคร)
 *
 * เก็บถาวรในตาราง issue_qty_log ด้วย trigger: ทุกครั้งที่ issues.quantity / orig_quantity เปลี่ยน (ไม่ว่า route ไหนเป็นคนแก้)
 * จะมีแถวใหม่ = ยอดก่อน/หลัง + เวลา + ใคร (จาก _req_ctx ที่ auditMiddleware ตั้งไว้ต่อ request)
 * ไม่ผูกกับ audit_log (ถูกล้างทุก 400 วัน) และไม่หายเมื่อกดปุ่ม "ถือว่ายอดเบิกถูกต้อง"
 * รายการก่อนเปิดใช้ตารางนี้ (issue_qty_meta.since) ดึงย้อนหลังจาก audit_log ที่มีอยู่ — ถ้าไม่มี ใช้ส่วนต่าง orig_quantity แทน */

export function installIssueHistory() {
  try {
    rawQuery(`CREATE TABLE IF NOT EXISTS issue_qty_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, issue_id INTEGER NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')),
      old_qty REAL, new_qty REAL, old_orig REAL, new_orig REAL, user TEXT, method TEXT, path TEXT)`);
    rawQuery(`CREATE INDEX IF NOT EXISTS idx_iql_issue ON issue_qty_log(issue_id)`);
    const cols = rawQuery(`PRAGMA table_info(issue_qty_log)`).values.map(v => v[1]);
    for (const c of ['reason', 'note', 'recorder']) if (!cols.includes(c)) rawQuery(`ALTER TABLE issue_qty_log ADD COLUMN ${c} TEXT`);
    rawQuery(`CREATE TABLE IF NOT EXISTS _req_ctx (user TEXT, method TEXT, path TEXT)`);
    rawQuery(`DELETE FROM _req_ctx`);
    rawQuery(`CREATE TABLE IF NOT EXISTS issue_qty_meta (k TEXT PRIMARY KEY, v TEXT)`);
    rawQuery(`INSERT OR IGNORE INTO issue_qty_meta (k, v) VALUES ('since', datetime('now'))`);
    rawQuery(`DROP TRIGGER IF EXISTS _iqh_update`);
    rawQuery(`CREATE TRIGGER _iqh_update AFTER UPDATE OF quantity, orig_quantity ON issues
      WHEN OLD.quantity IS NOT NEW.quantity OR OLD.orig_quantity IS NOT NEW.orig_quantity BEGIN
        INSERT INTO issue_qty_log (issue_id, old_qty, new_qty, old_orig, new_orig, user, method, path)
        VALUES (NEW.id, OLD.quantity, NEW.quantity, OLD.orig_quantity, NEW.orig_quantity,
          (SELECT user FROM _req_ctx LIMIT 1), (SELECT method FROM _req_ctx LIMIT 1), (SELECT path FROM _req_ctx LIMIT 1));
      END`);
  } catch (e) {
    // ห้ามให้ระบบหลักพังเพราะประวัติ
    console.error('[issue-history] install failed', e);
    try { rawQuery(`DROP TRIGGER IF EXISTS _iqh_update`); } catch {}
  }
}

// SQL ย่อย: ยอดเบิกครั้งแรกของใบ (ยอดก่อนการแก้ครั้งแรกในตารางบันทึก · ไม่มีบันทึก = ยอดฐาน orig_quantity) — ใช้โชว์ป้าย "ยอดเบิกถูกแก้"
// ตารางยังไม่พร้อม (ติดตั้งไม่สำเร็จ) = ใช้ยอดฐานแทน ไม่ให้หน้ารายการพัง
export function firstQtySql(alias = 'i'): string {
  let ok = false;
  try { ok = rawQuery(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'issue_qty_log'`).values.length > 0; } catch {}
  const log = ok ? `(SELECT old_qty FROM issue_qty_log WHERE issue_id = ${alias}.id ORDER BY id LIMIT 1), ` : '';
  return `COALESCE(${log}${alias}.orig_quantity, ${alias}.quantity)`;
}

export function setReqContext(user: string | null, method: string, path: string) {
  try { rawQuery(`DELETE FROM _req_ctx`); rawQuery(`INSERT INTO _req_ctx (user, method, path) VALUES (?, ?, ?)`, [user, method, path]); } catch {}
}
export function clearReqContext() {
  try { rawQuery(`DELETE FROM _req_ctx`); } catch {}
}

// จดเหตุผล/ผู้บันทึกลงแถวประวัติล่าสุดของใบ (แถวที่ trigger เพิ่งสร้างจากการแก้ครั้งนี้)
export function noteQtyChange(issueId: number, reason: string, note: string, recorder: string) {
  try {
    rawQuery(`UPDATE issue_qty_log SET reason = ?, note = ?, recorder = ? WHERE id = (SELECT MAX(id) FROM issue_qty_log WHERE issue_id = ?)`,
      [reason, note || null, recorder || null, issueId]);
  } catch (e) { console.error('[issue-history] note failed', e); }
}

const KIND_LABEL: Record<string, string> = {
  typo: 'แก้ยอดเบิก (ลงผิด/พิมพ์ผิด — ปรับยอดล็อต)',
  return_adjust: 'แก้ยอดเบิกให้ตรงกับที่สมาชิกคืนจริง',
  uncut: 'คืนแบบไม่ได้ตัด — ลดยอดเบิก',
  correction: 'แก้ยอดเบิก (ลงผิด/พิมพ์ผิด — ไม่กระทบยอดโรงงาน)',
  count: 'แก้ยอดเบิก (นับในมัดได้จริงไม่ตรง)',
  mark_correct: 'ยืนยันว่ายอดเบิกปัจจุบันถูกต้อง (ล้างส่วนต่างที่เคยบันทึก)',
  transfer: 'โอนงานให้สมาชิกอื่น',
  revert: 'ย้อนการกระทำ',
  unknown_time: 'แก้ยอดเบิก (ไม่ทราบวันเวลา)',
  other: 'แก้ยอดเบิก',
};

function classify(method: string | null, path: string | null, dq: number, dOrig: number): string {
  const both = dq !== 0 && Math.abs(dq - dOrig) < 0.0001;
  if (!path) return 'other';
  if (/^\/audit\//.test(path)) return 'revert';
  if (/^\/returns/.test(path)) return both ? 'uncut' : 'return_adjust';
  if (/^\/issues\/transfer/.test(path)) return 'transfer';
  if (/^\/receives\/lot-reset/.test(path)) return 'mark_correct';
  if (/^\/issues\/\d+(\/quantity)?$/.test(path)) return both ? 'correction' : 'count';
  return 'other';
}

const toMs = (s: string) => Date.parse(String(s).replace(' ', 'T').slice(0, 19) + 'Z');
const toTH = (s: string) => new Date(toMs(s) + 7 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
const num = (v: any) => Number(v) || 0;

type Ev = { at: string; user: string | null; from: number; to: number; origFrom: number | null; origTo: number | null;
  kind: string; path: string | null; approx: string | null; note?: string | null; recorder?: string | null };

export function issueHistory(id: number) {
  const issue = prepare(`SELECT i.*, m.name member_name, m.code member_code, p.name product_name, p.unit
    FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(id) as any;
  if (!issue) return null;
  const since = String(rawQuery(`SELECT v FROM issue_qty_meta WHERE k = 'since'`).values[0]?.[0] || '');

  const events: Ev[] = [];
  // 1) ตารางบันทึกถาวร (ตั้งแต่เปิดใช้)
  for (const r of prepare(`SELECT * FROM issue_qty_log WHERE issue_id = ? ORDER BY id`).all(id) as any[]) {
    const oo = r.old_orig ?? r.old_qty, no = r.new_orig ?? r.new_qty;
    events.push({ at: r.at, user: r.user || null, from: num(r.old_qty), to: num(r.new_qty), origFrom: num(oo), origTo: num(no),
      kind: r.reason || classify(r.method, r.path, num(r.new_qty) - num(r.old_qty), num(no) - num(oo)), path: r.path, approx: null,
      note: r.note || null, recorder: r.recorder || null });
  }
  // 2) ก่อนเปิดใช้ — ดึงจากประวัติการแก้ไข (audit_log) ที่ยังเหลืออยู่
  const olds = prepare(`SELECT at, user, method, path, changes, source, approx_note FROM audit_log
    WHERE at < ? AND at >= ? AND changes LIKE '%"t":"issues"%' AND changes LIKE ? ORDER BY at, id`)
    .all(since || '9999', String(issue.created_at || '0000'), `%"k":"${id}"%`) as any[];
  for (const a of olds) {
    let ch: any[] = [];
    try { ch = JSON.parse(a.changes || '[]'); } catch { continue; }
    for (const c of ch) {
      if (c.t !== 'issues' || String(c.k) !== String(id) || c.op !== 'update' || !c.f || !(c.f.quantity || c.f.orig_quantity)) continue;
      const q = c.f.quantity || [null, null], o = c.f.orig_quantity || [null, null];
      const from = q[0] == null ? num(o[0]) : num(q[0]), to = q[1] == null ? from : num(q[1]);
      if (!c.f.quantity && !c.f.orig_quantity) continue;
      // ประวัติบันทึกเฉพาะฟิลด์ที่เปลี่ยน — ไม่มี orig_quantity = ยอดฐานไม่เปลี่ยน (ส่วนต่างอยู่ที่ quantity อย่างเดียว)
      const dq = to - from, dOrig = c.f.orig_quantity ? num(o[1]) - (o[0] == null ? from : num(o[0])) : 0;
      events.push({ at: a.at, user: a.user || null, from, to, origFrom: o[0] == null ? null : num(o[0]), origTo: o[1] == null ? null : num(o[1]),
        kind: classify(a.method, a.path, dq, dOrig), path: a.path,
        approx: a.approx_note ? 'ประมาณจากข้อมูลเดิม — ไม่ทราบเวลาแน่นอน' : null });
    }
  }
  events.sort((a, b) => toMs(a.at) - toMs(b.at));

  // 3) ไม่มีบันทึกเลยแต่ยอดเบิกไม่เท่ายอดแรก → สร้างรายการประมาณจากส่วนต่าง
  const origNow = issue.orig_quantity == null ? num(issue.quantity) : num(issue.orig_quantity);
  if (!events.length && Math.abs(origNow - num(issue.quantity)) > 0.0001) {
    events.push({ at: issue.created_at, user: null, from: origNow, to: num(issue.quantity), origFrom: origNow, origTo: origNow,
      kind: 'unknown_time', path: null, approx: 'ระบบไม่มีบันทึกวันเวลาของการแก้ครั้งนี้ — แสดงจากส่วนต่างที่เก็บไว้' });
  }

  const firstQty = events.length ? events[0].from : num(issue.quantity);

  type Item = Record<string, any>;
  const items: Item[] = [];
  const rets = prepare(`SELECT * FROM returns WHERE issue_id = ? ORDER BY returned_at, id`).all(id) as any[];
  const retItems = rets.map(r => {
    const good = num(r.good_qty), ngF = num(r.ng_factory), ngC = num(r.ng_cut), ngR = num(r.ng_rope), lost = num(r.lost_qty),
      waste = num(r.waste_qty), uncut = num(r.uncut_qty), rework = num(r.rework_qty);
    const ngOther = Math.max(0, num(r.defect_qty) - ngF - ngC - ngR);
    return { type: 'return', at: r.created_at, at_th: toTH(r.created_at), date: String(r.returned_at).slice(0, 10), code: r.code,
      kind: r.kind || null, by: r.created_by || null, note: r.ng_note || r.notes || null,
      good, ng_factory: ngF, ng_cut: ngC, ng_rope: ngR, ng_other: ngOther, rework, waste, lost, uncut,
      total: good + num(r.defect_qty) + waste + lost + uncut, adjust: null as any };
  });

  // ยอดที่ถูกแก้ระหว่างบันทึกรับคืน (เช่น คืนเกิน) ติดไปกับรายการรับคืนนั้นเลย
  const standalone: Item[] = [];
  for (const e of events) {
    const base = { from: e.from, to: e.to, orig_from: e.origFrom, orig_to: e.origTo, user: e.user, kind: e.kind,
      label: KIND_LABEL[e.kind] || KIND_LABEL.other, approx: e.approx, note: e.note || null, recorder: e.recorder || null, at: e.at, at_th: toTH(e.at) };
    // เลือกรายการรับคืนที่บันทึกใกล้เวลาที่สุด (ใน request เดียวกัน ไม่เกิน 5 วินาที)
    const cands = (e.kind === 'return_adjust' || e.kind === 'uncut') && e.path && /^\/returns/.test(e.path)
      ? retItems.filter(r => !r.adjust && Math.abs(toMs(r.at) - toMs(e.at)) <= 5000)
        .sort((a, b) => Math.abs(toMs(a.at) - toMs(e.at)) - Math.abs(toMs(b.at) - toMs(e.at)) || toMs(b.at) - toMs(a.at)) : [];
    let near = cands[0] || null;
    // ไม่ทราบวันเวลาที่แก้จริง (ข้อมูลเก่า) — ความผิดปกติของยอดรู้ตอนสมาชิกเอางานมาคืนเสมอ จึงผูกกับการคืนครั้งที่ยอดคืนเริ่มไม่ตรงยอดเบิก
    // เกิน: ครั้งแรกที่ยอดคืนสะสมเกินยอดเบิกเดิม · ขาด: ครั้งที่ยอดคืนสะสมครบยอดใหม่ (ปิดใบ) · ไม่พบ: ครั้งสุดท้าย
    if (!near && (e.kind === 'unknown_time' || e.approx) && retItems.length) {
      let cum = 0;
      const cumAfter = retItems.map(r => (cum += r.total));
      let idx = e.to > e.from ? cumAfter.findIndex(c => c > e.from + 0.0001) : cumAfter.findIndex(c => c >= e.to - 0.0001);
      if (idx < 0) idx = retItems.length - 1;
      // แสดงเป็นรายการแยกเหมือนเดิม แต่ลงวันที่ตามวันที่รับคืนครั้งนั้น (ไม่ใช้เวลาสร้างใบเบิก) และวางไว้ก่อนการรับคืนครั้งนั้น
      standalone.push({ type: 'adjust', ...base, label: KIND_LABEL.other, at: retItems[idx].at, at_th: retItems[idx].at_th, date: retItems[idx].date, bias: -1,
        approx: 'วันที่อ้างอิงตามวันที่รับคืน — ระบบไม่มีบันทึกวันเวลาที่แก้จริง' });
      continue;
    }
    if (near) near.adjust = base; else standalone.push({ type: 'adjust', ...base });
  }

  items.push({ type: 'issue', at: issue.created_at, at_th: toTH(issue.created_at), date: String(issue.issued_at).slice(0, 10),
    qty: firstQty, by: issue.created_by || null, note: issue.notes || null });
  items.push(...retItems, ...standalone);
  const order = (x: Item) => (x.type === 'issue' ? 0 : 1);
  const ms = (x: Item) => toMs(x.at) + (x.bias || 0);   // bias -1 = วางก่อนรายการที่เวลาเดียวกัน
  items.sort((a, b) => order(a) - order(b) || ms(a) - ms(b));

  const returned = retItems.reduce((s, r) => s + r.total, 0);
  return {
    issue: { id: issue.id, code: issue.code, issued_at: String(issue.issued_at).slice(0, 10), member_name: issue.member_name,
      member_code: issue.member_code, product_name: issue.product_name, unit: issue.unit, status: issue.status },
    summary: { first_qty: firstQty, current_qty: num(issue.quantity), returned_total: returned, adjusted: Math.abs(firstQty - num(issue.quantity)) > 0.0001,
      since: since ? toTH(since) : null },
    timeline: items,
  };
}
