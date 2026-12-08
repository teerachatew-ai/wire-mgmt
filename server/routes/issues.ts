import { Router } from 'express';
import { prepare, nextDateCode } from '../db';
import { userOf } from '../reqUser';
import { issueLotOf } from '../receivedActual';
import { deliveryCutoffRange } from '../payCycle';
import { issueHistory, firstQtySql, noteQtyChange } from '../issueHistory';

const router = Router();

function getSettings() {
  const rows = prepare(`SELECT key, value FROM settings`).all() as any[];
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

function calcIssueStatus(issueId: number) {
  const issue = prepare(`SELECT quantity FROM issues WHERE id = ?`).get(issueId) as any;
  const rets = prepare(`SELECT COALESCE(SUM(good_qty),0) as g, COALESCE(SUM(defect_qty),0) as d, COALESCE(SUM(waste_qty),0) as w FROM returns WHERE issue_id = ?`).get(issueId) as any;
  const total = rets.g + rets.d + rets.w;
  if (total >= issue.quantity) return 'closed';
  if (total > 0) return 'partial';
  return 'pending';
}

router.get('/', (req, res) => {
  const { status, member_id, from, to, date } = req.query;
  let sql = `SELECT i.*, ${firstQtySql('i')} as first_qty,
    m.name as member_name, m.code as member_code, m.nickname as member_nickname, m.staff_no as member_staff_no,
    p.name as product_name, p.unit, p.wage_per_unit, p.color, p.project,
    COALESCE((SELECT SUM(good_qty) FROM returns WHERE issue_id = i.id),0) as returned_good,
    COALESCE((SELECT SUM(defect_qty) FROM returns WHERE issue_id = i.id),0) as returned_defect,
    COALESCE((SELECT SUM(waste_qty) FROM returns WHERE issue_id = i.id),0) as returned_waste,
    (SELECT MAX(returned_at) FROM returns WHERE issue_id = i.id) as last_returned_at,
    -- ประวัติการคืนของใบนี้ "วันที่|จำนวน|รอบค่าแรง|ดี|NGโรงงาน|NGตัดเสีย|NGดึงเชือก|งานแก้|หาย|ไม่ได้ตัด|ชนิด|หมายเหตุ;..." เรียงตามวันที่
    -- 3 ช่องแรกเหมือนเดิม (ตารางบอกแบ่งคืนกี่ครั้ง/รอบค่าแรง) · ช่องที่เหลือ = แยกชนิดงานที่คืน ใช้ในหน้าต่าง "ดูการคืน"
    (SELECT GROUP_CONCAT(x, ';') FROM (
       SELECT substr(returned_at, 1, 10) || '|' || (COALESCE(good_qty,0) + COALESCE(defect_qty,0) + COALESCE(waste_qty,0) + COALESCE(lost_qty,0)) || '|' || COALESCE(pay_cycle, '')
         || '|' || COALESCE(good_qty,0) || '|' || COALESCE(ng_factory,0) || '|' || COALESCE(ng_cut,0) || '|' || COALESCE(ng_rope,0)
         || '|' || COALESCE(rework_qty,0) || '|' || COALESCE(lost_qty,0) || '|' || COALESCE(uncut_qty,0) || '|' || COALESCE(kind,'')
         || '|' || REPLACE(REPLACE(COALESCE(ng_note,''), '|', '/'), ';', ',') x
       FROM returns WHERE issue_id = i.id ORDER BY returned_at, id)) as return_log,
    COALESCE((SELECT SUM(ng_factory) FROM returns WHERE issue_id = i.id),0) as returned_ng_factory,
    COALESCE((SELECT SUM(ng_cut) FROM returns WHERE issue_id = i.id),0) as returned_ng_cut,
    COALESCE((SELECT SUM(COALESCE(ng_rope,0)) FROM returns WHERE issue_id = i.id),0) as returned_ng_rope,
    COALESCE((SELECT SUM(COALESCE(lost_qty,0)) FROM returns WHERE issue_id = i.id),0) as returned_lost
    FROM issues i
    JOIN members m ON i.member_id = m.id
    JOIN products p ON i.product_id = p.id
    WHERE 1=1`;
  const params: any[] = [];
  if (status) { sql += ` AND i.status = ?`; params.push(status); }
  if (member_id) { sql += ` AND i.member_id = ?`; params.push(member_id); }
  if (date) {
    const d = String(date);
    if (/^\d{4}-\d{2}$/.test(d)) {
      // โหมด "รายเดือน" — รอบเดือนอิงวันรับของจริงจากโรงงาน (ไม่ใช่ปฏิทิน 1-สิ้นเดือน)
      // ให้ตารางเทียบรับเข้า vs เบิกออกตรงกับรอบที่ของจริงเข้ามา (คนละตัวกับรอบจ่ายค่าแรง ไม่กระทบเงิน)
      const lastRecvRows = prepare(`SELECT substr(received_at,1,7) as ym, MAX(received_at) as last FROM receives GROUP BY ym`).all() as any[];
      const lastRecvByMonth = Object.fromEntries(lastRecvRows.map((r: any) => [r.ym, r.last]));
      const { start, end } = deliveryCutoffRange(d, lastRecvByMonth);
      sql += ` AND i.issued_at >= ? AND i.issued_at <= ?`; params.push(start, end);
    } else {
      sql += ` AND i.issued_at LIKE ?`; params.push(`${d}%`);
    }
  }
  if (from) { sql += ` AND i.issued_at >= ?`; params.push(from); }
  if (to) { sql += ` AND i.issued_at <= ?`; params.push(to); }
  sql += ` ORDER BY i.issued_at DESC, i.id DESC`;
  res.json(prepare(sql).all(...params));
});

// ประวัติยอดเบิกของใบ: เบิกครั้งแรก → รับคืนแต่ละครั้ง → การแก้ยอดเบิก (ใครแก้ เมื่อไร)
router.get('/:id/history', (req, res) => {
  const h = issueHistory(Number(req.params.id));
  if (!h) return res.status(404).json({ error: 'ไม่พบใบเบิก' });
  res.json(h);
});

router.get('/:id', (req, res) => {
  const row = prepare(`SELECT i.*, m.name as member_name, m.code as member_code, p.name as product_name, p.unit, p.wage_per_unit
    FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(req.params.id);
  if (!row) return res.status(404).json({ error: 'ไม่พบใบเบิก' });
  const rets = prepare(`SELECT * FROM returns WHERE issue_id = ? ORDER BY returned_at`).all(req.params.id);
  res.json({ ...row as object, returns: rets });
});

router.post('/', (req, res) => {
  const { issued_at, member_id, product_id, quantity, due_date, notes, lot_date } = req.body;
  if (!issued_at || !member_id || !product_id || !quantity) return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบ' });

  const settings = getSettings();
  const member = prepare(`SELECT * FROM members WHERE id = ?`).get(member_id) as any;
  if (!member) return res.status(400).json({ error: 'ไม่พบสมาชิก' });
  if (member.status !== 'active') return res.status(400).json({ error: 'สมาชิกถูกพักสถานะ' });

  const overdue = prepare(`SELECT COUNT(*) as cnt FROM issues WHERE member_id = ? AND status != 'closed' AND due_date < date('now')`).get(member_id) as any;
  if (overdue.cnt > 0) return res.status(400).json({ error: `สมาชิกมีงานค้างเกินกำหนด ${overdue.cnt} ใบ` });

  const pending = prepare(`SELECT COALESCE(SUM(quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0)),0) as total FROM issues i WHERE member_id = ? AND status != 'closed'`).get(member_id) as any;
  const maxUnits = parseFloat(settings.max_pending_units || '500');
  if ((pending.total || 0) + parseFloat(quantity) > maxUnits) {
    return res.status(400).json({ error: `เบิกเกินเพดาน (คงค้าง ${pending.total} + ขอเบิก ${quantity} > ${maxUnits} หน่วย)` });
  }

  const code = nextDateCode('IS', 'issues', issued_at);
  const result = prepare(`INSERT INTO issues (code, issued_at, member_id, product_id, quantity, due_date, notes, created_by, lot_date, orig_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(code, issued_at, member_id, product_id, quantity, due_date || null, notes || null, userOf(req), lot_date || null, quantity);

  res.json(prepare(`SELECT i.*, m.name as member_name, m.code as member_code, p.name as product_name, p.unit, p.wage_per_unit FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(result.lastInsertRowid));
});

// สร้างใบเบิกหลายรุ่นให้สมาชิกคนเดียวใน request เดียว — ฝั่งหน้าเว็บเคยยิงทีละรุ่นเรียงกัน
// (เบิกทั้งชุด 4 รุ่น = 4 รอบ รอบละ ~250ms บนเซิร์ฟเวอร์ฟรี = รอเกือบ 1 วินาทีทุกครั้งที่เซฟ)
// รวมเป็นรอบเดียว + ตรวจเพดานคงค้างจากยอดรวมทั้งชุดทีเดียว (ยิงแยกขนานกันจะตรวจเพดานพลาด
// เพราะแต่ละ request เห็นยอดคงค้างก่อนหน้าเหมือนกันหมด รวมกันแล้วอาจทะลุเพดานได้)
router.post('/batch', (req, res) => {
  const { issued_at, member_id, due_date, notes, lines } = req.body || {};
  if (!issued_at || !member_id || !Array.isArray(lines) || lines.length === 0) {
    return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบ' });
  }
  const valid = lines.filter((l: any) => l && l.product_id && parseFloat(l.quantity) > 0);
  if (valid.length === 0) return res.status(400).json({ error: 'ไม่มีรายการที่มีจำนวนมากกว่า 0' });

  const settings = getSettings();
  const member = prepare(`SELECT * FROM members WHERE id = ?`).get(member_id) as any;
  if (!member) return res.status(400).json({ error: 'ไม่พบสมาชิก' });
  if (member.status !== 'active') return res.status(400).json({ error: 'สมาชิกถูกพักสถานะ' });

  const overdue = prepare(`SELECT COUNT(*) as cnt FROM issues WHERE member_id = ? AND status != 'closed' AND due_date < date('now')`).get(member_id) as any;
  if (overdue.cnt > 0) return res.status(400).json({ error: `สมาชิกมีงานค้างเกินกำหนด ${overdue.cnt} ใบ` });

  const pending = prepare(`SELECT COALESCE(SUM(quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0)),0) as total FROM issues i WHERE member_id = ? AND status != 'closed'`).get(member_id) as any;
  const maxUnits = parseFloat(settings.max_pending_units || '500');
  const askTotal = valid.reduce((s: number, l: any) => s + parseFloat(l.quantity), 0);
  if ((pending.total || 0) + askTotal > maxUnits) {
    return res.status(400).json({ error: `เบิกเกินเพดาน (คงค้าง ${pending.total} + ขอเบิกรวม ${askTotal} > ${maxUnits} หน่วย)` });
  }

  const by = userOf(req);
  const created: any[] = [];
  const failed: any[] = [];
  for (const l of valid) {
    try {
      const code = nextDateCode('IS', 'issues', issued_at);
      const r = prepare(`INSERT INTO issues (code, issued_at, member_id, product_id, quantity, due_date, notes, created_by, lot_date, orig_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(code, issued_at, member_id, l.product_id, l.quantity, due_date || null, notes || null, by, l.lot_date || null, l.quantity);
      created.push(prepare(`SELECT i.*, m.name as member_name, m.code as member_code, p.name as product_name, p.unit, p.wage_per_unit FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(r.lastInsertRowid));
    } catch (e: any) {
      failed.push({ product_id: l.product_id, error: e?.message || 'บันทึกไม่สำเร็จ' });
    }
  }
  res.json({ created, failed });
});

// ยอดที่คืนแล้วของใบเบิก (ดี + เสีย + เศษ + สูญหาย)
function returnedTotal(issueId: number | string): number {
  const r = prepare(`SELECT COALESCE(SUM(good_qty+defect_qty+waste_qty+lost_qty),0) as total FROM returns WHERE issue_id = ?`).get(issueId) as any;
  return Number(r?.total) || 0;
}
const statusFor = (returned: number, qty: number) => returned >= qty ? 'closed' : returned > 0 ? 'partial' : 'pending';

// แก้จำนวนเบิกให้น้อยกว่าที่คืนไปแล้ว "ทำได้" (เช่น บันทึกเบิกเกินไปตอนแรก) แต่ต้องยืนยันก่อน —
// ตอบ 409 ให้หน้าเว็บถามผู้ใช้ แล้วค่อยส่งซ้ำพร้อม force: true (และเลือกได้ว่าจะ adjust_returns ด้วยหรือไม่)
const belowReturnedConfirm = (code: string, returned: number, qty: number) => ({
  confirm_required: true,
  returned_total: returned,
  message: `ใบเบิก ${code} คืนงานไปแล้ว ${returned} หน่วย แต่จะแก้จำนวนเบิกเป็น ${qty} (น้อยกว่าที่คืน)`,
});

// ตัดยอดคืนงานของใบเบิกให้เหลือเท่ากับ targetQty พอดี — ใช้ตอนผู้ใช้เลือก "แก้ยอดคืนให้ตรงกันด้วย"
// แทนที่จะปล่อยให้ยอดคืน > ยอดเบิกค้างไว้เฉยๆ (ต้องไปแก้ทีละรายการคืนเองอีกที)
// ตัดจากใบคืนล่าสุดก่อน (ใบเก่ากว่าไม่โดนแตะถ้าไม่จำเป็น) ตามลำดับ: งานดี -> เสีย (defect รวม ng_cut/ng_factory
// ให้ผลรวมตรงกันเสมอ) -> เศษ -> สูญหาย · ใบที่เหลือ 0 ทุกช่องหลังตัดจะถูกลบทิ้ง (ใบคืนเปล่าไม่มีประโยชน์เก็บไว้)
function trimReturnsTo(issueId: number | string, targetQty: number) {
  let excess = returnedTotal(issueId) - targetQty;
  if (excess <= 0.0001) return;
  const rows = prepare(`SELECT * FROM returns WHERE issue_id = ? ORDER BY id DESC`).all(issueId) as any[];
  for (const row of rows) {
    if (excess <= 0.0001) break;
    let g = Number(row.good_qty) || 0, dft = Number(row.defect_qty) || 0,
        w = Number(row.waste_qty) || 0, l = Number(row.lost_qty) || 0,
        nc = Number(row.ng_cut) || 0, nf = Number(row.ng_factory) || 0;
    const gCut = Math.min(g, excess); g -= gCut; excess -= gCut;
    const dCut = Math.min(dft, excess); dft -= dCut; excess -= dCut;
    if (dCut > 0) {
      const ncCut = Math.min(nc, dCut); nc -= ncCut;
      const nfCut = Math.min(nf, dCut - ncCut); nf -= nfCut;
    }
    const wCut = Math.min(w, excess); w -= wCut; excess -= wCut;
    const lCut = Math.min(l, excess); l -= lCut; excess -= lCut;
    if (g + dft + w + l <= 0.0001) {
      prepare(`DELETE FROM returns WHERE id = ?`).run(row.id);
    } else {
      prepare(`UPDATE returns SET good_qty=?, defect_qty=?, ng_cut=?, ng_factory=?, waste_qty=?, lost_qty=? WHERE id=?`)
        .run(g, dft, nc, nf, w, l, row.id);
    }
  }
}

/* เหตุผลที่แก้จำนวนเบิก — กันไม่ให้การแก้ "พิมพ์ผิด" ไปเพิ่ม/ลดยอดรับจริงของล็อตโรงงานโดยไม่ตั้งใจ
   ระบบล็อต (receivedActual) ถือว่า quantity − orig_quantity = "สมาชิกนับในมัดได้ไม่ตรง" และบวก/ลบเข้ายอดรับจริงของล็อต
   • 'typo' (ค่าเริ่มต้น) = ลงผิด/พิมพ์ผิด → เปลี่ยนเฉพาะ quantity ส่วนต่างไปปรับยอดรับจริงของล็อต
   • 'count' = นับในมัดได้จริงไม่ตรงกับที่เบิก → ผลต่อยอดเหมือน 'typo' ต่างกันที่เหตุผลในประวัติ
   • 'correction' = ลงผิดแบบไม่กระทบยอดโรงงาน → เลื่อน orig_quantity ไปพร้อมกัน ล็อตไม่เปลี่ยน · ต้องมีเหตุผล + ชื่อผู้บันทึก */
type QtyReason = 'typo' | 'count' | 'correction';
const qtyReason = (v: any): QtyReason => (v === 'count' || v === 'correction' ? v : 'typo');
const missingSignature = (body: any) =>
  body?.reason === 'correction' && (!String(body?.note || '').trim() || !String(body?.recorder || '').trim());
const SIGNATURE_ERROR = 'แบบไม่กระทบยอดรับจากโรงงาน ต้องใส่เหตุผลและชื่อผู้บันทึก (ถ้าไม่เห็นช่องกรอก ให้รีเฟรชหน้าเว็บ)';

// แก้จำนวนจากหน้าจอ: ปรับยอด + จดเหตุผล/ผู้บันทึกลงประวัติของใบ
function editIssueQuantity(id: number | string, oldQty: number, newQty: number, body: any) {
  if (oldQty === newQty) return;
  const reason = qtyReason(body?.reason);
  setIssueQuantity(id, oldQty, newQty, reason);
  noteQtyChange(Number(id), reason, String(body?.note || '').trim().slice(0, 300), String(body?.recorder || '').trim().slice(0, 80));
}

function setIssueQuantity(id: number | string, oldQty: number, newQty: number, reason: QtyReason) {
  if (reason !== 'correction') {
    prepare(`UPDATE issues SET orig_quantity = COALESCE(orig_quantity, quantity), quantity = ? WHERE id = ?`).run(newQty, id);
  } else {
    prepare(`UPDATE issues SET orig_quantity = COALESCE(orig_quantity, quantity) + ?, quantity = ? WHERE id = ?`).run(newQty - oldQty, newQty, id);
  }
}

// แก้เฉพาะจำนวนเบิก — ใช้จากตารางสรุปรายวัน (คลิกที่ตัวเลขแล้วแก้ได้ทันที ไม่ต้องไปค้นหาใบ)
router.patch('/:id/quantity', (req, res) => {
  const issue = prepare(`SELECT * FROM issues WHERE id = ?`).get(req.params.id) as any;
  if (!issue) return res.status(404).json({ error: 'ไม่พบใบเบิก' });
  const qty = Number(req.body?.quantity);
  if (!Number.isFinite(qty) || qty <= 0) return res.status(400).json({ error: 'จำนวนเบิกต้องมากกว่า 0' });

  if (qty !== Number(issue.quantity) && missingSignature(req.body)) return res.status(400).json({ error: SIGNATURE_ERROR });

  let returned = returnedTotal(req.params.id);
  if (qty < returned && req.body?.force !== true) return res.status(409).json(belowReturnedConfirm(issue.code, returned, qty));
  if (qty < returned && req.body?.adjust_returns === true) {
    trimReturnsTo(req.params.id, qty);
    returned = returnedTotal(req.params.id);
  }

  editIssueQuantity(req.params.id, Number(issue.quantity) || 0, qty, req.body);
  prepare(`UPDATE issues SET status = ? WHERE id = ?`).run(statusFor(returned, qty), req.params.id);
  res.json(prepare(`SELECT i.*, m.name as member_name, m.code as member_code, p.name as product_name, p.unit, p.wage_per_unit FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(req.params.id));
});

/* ย้ายล็อตของใบเบิก (เบิกไปแล้ว เพิ่งรู้ว่าของมาจากล็อตอื่น) — แก้แค่ lot_date ไม่แตะจำนวน/ค่าแรง
   ล็อตปลายทางต้องเป็นล็อตของชนิดงานเดียวกัน และมาถึงแล้ว ณ วันที่เบิก (ไม่ก่อนวันรับของ)
   ส่วนต่างที่สมาชิกแจ้ง (quantity − orig_quantity) ผูกกับล็อตของใบ → ย้ายตามไปล็อตใหม่ด้วย (ระบบล็อตคิดใหม่เอง) */
router.patch('/:id/lot', (req, res) => {
  const issue = prepare(`SELECT id, code, product_id, substr(issued_at, 1, 10) d, lot_date FROM issues WHERE id = ?`).get(req.params.id) as any;
  if (!issue) return res.status(404).json({ error: 'ไม่พบใบเบิก' });
  const lot = String(req.body?.lot_date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lot)) return res.status(400).json({ error: 'กรุณาเลือกล็อต' });
  if (lot > issue.d) return res.status(400).json({ error: `ล็อต ${lot} มาถึงหลังวันที่เบิก (${issue.d}) — เลือกล็อตที่มาถึงก่อนหรือวันเดียวกับที่เบิก` });
  const has = prepare(`SELECT 1 FROM receives WHERE product_id = ? AND substr(received_at, 1, 10) = ? LIMIT 1`).get(issue.product_id, lot);
  if (!has) return res.status(400).json({ error: 'ไม่พบล็อตนี้ของชนิดงานนี้' });
  prepare(`UPDATE issues SET lot_date = ? WHERE id = ?`).run(lot, issue.id);
  res.json({ ok: true, code: issue.code, from: issue.lot_date, to: lot });
});

router.put('/:id', (req, res) => {
  const { issued_at, member_id, product_id, quantity, due_date, notes } = req.body;
  const issue = prepare(`SELECT * FROM issues WHERE id = ?`).get(req.params.id) as any;
  if (!issue) return res.status(404).json({ error: 'ไม่พบใบเบิก' });
  if (!issued_at || !member_id || !product_id || !quantity) return res.status(400).json({ error: 'กรุณากรอกข้อมูลให้ครบ' });

  if (parseFloat(quantity) !== issue.quantity && missingSignature(req.body)) return res.status(400).json({ error: SIGNATURE_ERROR });

  let returned = returnedTotal(req.params.id);
  if (parseFloat(quantity) < returned && req.body?.force !== true) {
    return res.status(409).json(belowReturnedConfirm(issue.code, returned, parseFloat(quantity)));
  }
  if (parseFloat(quantity) < returned && req.body?.adjust_returns === true) {
    trimReturnsTo(req.params.id, parseFloat(quantity));
    returned = returnedTotal(req.params.id);
  }
  const ret = { total: returned };

  const member = prepare(`SELECT * FROM members WHERE id = ?`).get(member_id) as any;
  if (!member) return res.status(400).json({ error: 'ไม่พบสมาชิก' });

  // ใบเบิกอื่นที่เบิกพร้อมกัน (ชุดเดียวกัน) — คนเดียวกัน วันเดียวกัน จำนวนเท่ากับก่อนแก้ — เผื่ออยากแก้จำนวนให้ตรงกันด้วย
  const qtyChanged = parseFloat(quantity) !== issue.quantity;
  const siblings = qtyChanged ? prepare(`
    SELECT i.id, i.code, i.quantity, i.issued_at, i.member_id, i.product_id, i.due_date, i.notes, p.name as product_name, p.unit
    FROM issues i JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND i.issued_at = ? AND i.quantity = ? AND i.id != ?
  `).all(issue.member_id, issue.issued_at, issue.quantity, req.params.id) : [];

  prepare(`UPDATE issues SET issued_at=?, member_id=?, product_id=?, due_date=?, notes=? WHERE id=?`)
    .run(issued_at, member_id, product_id, due_date || null, notes || null, req.params.id);
  if (qtyChanged) editIssueQuantity(req.params.id, Number(issue.quantity) || 0, parseFloat(quantity), req.body);

  // คำนวณสถานะใหม่ตามจำนวนเบิกที่เปลี่ยน
  const newStatus = (ret.total || 0) >= parseFloat(quantity) ? 'closed' : (ret.total || 0) > 0 ? 'partial' : 'pending';
  prepare(`UPDATE issues SET status = ? WHERE id = ?`).run(newStatus, req.params.id);

  res.json({
    ...prepare(`SELECT i.*, m.name as member_name, m.code as member_code, p.name as product_name, p.unit, p.wage_per_unit FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE i.id = ?`).get(req.params.id) as any,
    siblings,
  });
});

/* โอนงานที่ยังไม่ได้คืนให้สมาชิกคนอื่น (สมาชิกส่งต่องานกันเอง) — ไม่กระทบยอดรับจากโรงงาน/ล็อต
   ต่อใบ: ลดยอดเบิกของคนเดิมลงเท่าที่โอน (เลื่อน orig_quantity ไปด้วย = ไม่ใช่ส่วนต่างที่สมาชิกแจ้ง)
   แล้วสร้างใบเบิกใหม่ให้คนรับโอน วันที่เบิกเดิม ผูกล็อตเดิม (ใบที่ไม่ได้ติดป้ายล็อต ผูกทั้งสองใบกับล็อตที่ระบบจัดสรรไว้ ก่อนแยก)
   โอนทั้งใบและยังไม่มีการคืน = ย้ายเจ้าของใบเลย (ไม่ต้องแยกใบ)
   issued_at (ไม่บังคับ) = วันที่มีผลของการโอน → วันที่เบิกของใบที่คนรับได้ (ไม่ส่งมา = วันที่เบิกเดิม)
   ผูกล็อตก่อนเปลี่ยนวันที่เสมอ ล็อตที่ของมาจริงจึงไม่เลื่อน */
router.post('/transfer', (req, res) => {
  const toId = Number(req.body?.to_member_id);
  const effDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.issued_at || '')) ? String(req.body.issued_at) : '';
  const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
  const to = prepare(`SELECT * FROM members WHERE id = ?`).get(toId) as any;
  if (!to) return res.status(400).json({ error: 'เลือกสมาชิกที่จะรับโอน' });
  const by = userOf(req);
  const done: any[] = [], failed: any[] = [];
  for (const l of lines) {
    const issue = prepare(`SELECT * FROM issues WHERE id = ?`).get(l.issue_id) as any;
    const qty = Number(l.quantity);
    if (!issue) { failed.push({ issue_id: l.issue_id, error: 'ไม่พบใบเบิก' }); continue; }
    if (issue.member_id === toId) { failed.push({ code: issue.code, error: 'เป็นคนเดียวกัน' }); continue; }
    const returned = returnedTotal(issue.id);
    const outstanding = (Number(issue.quantity) || 0) - returned;
    if (!(qty > 0) || qty > outstanding + 0.0001) { failed.push({ code: issue.code, error: `โอนได้ไม่เกินยอดค้าง ${outstanding}` }); continue; }
    const from = prepare(`SELECT code, name FROM members WHERE id = ?`).get(issue.member_id) as any;
    const note = `รับโอนจาก ${from?.code || ''} ${from?.name || ''} (${issue.code})`.trim();
    const lot = issue.lot_date || issueLotOf(issue.id);
    if (lot && !issue.lot_date) prepare(`UPDATE issues SET lot_date = ? WHERE id = ?`).run(lot, issue.id);
    const newDate = effDate || issue.issued_at;
    if (returned <= 0.0001 && Math.abs(qty - Number(issue.quantity)) < 0.0001) {
      prepare(`UPDATE issues SET member_id = ?, issued_at = ?, notes = TRIM(COALESCE(notes, '') || ' ' || ?) WHERE id = ?`).run(toId, newDate, note, issue.id);
      done.push({ code: issue.code, quantity: qty, moved: true });
      continue;
    }
    const newQty = Number(issue.quantity) - qty;
    setIssueQuantity(issue.id, Number(issue.quantity), newQty, 'correction');
    prepare(`UPDATE issues SET status = ? WHERE id = ?`).run(statusFor(returned, newQty), issue.id);
    const code = nextDateCode('IS', 'issues', newDate);
    const r = prepare(`INSERT INTO issues (code, issued_at, member_id, product_id, quantity, due_date, notes, created_by, lot_date, orig_quantity) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(code, newDate, toId, issue.product_id, qty, issue.due_date || null, note, by, lot || null, qty);
    done.push({ code: issue.code, new_code: code, new_id: r.lastInsertRowid, quantity: qty });
  }
  res.json({ done, failed, to: { id: to.id, code: to.code, name: to.name } });
});

router.delete('/:id', (req, res) => {
  const issue = prepare(`SELECT * FROM issues WHERE id = ?`).get(req.params.id) as any;
  if (!issue) return res.status(404).json({ error: 'ไม่พบใบเบิก' });

  const ret = prepare(`SELECT COUNT(*) as cnt FROM returns WHERE issue_id = ?`).get(req.params.id) as any;
  if (ret.cnt > 0 && req.query.force !== '1') {
    return res.status(409).json({
      confirm_required: true,
      return_count: ret.cnt,
      message: `ใบเบิก ${issue.code} มีรายการรับคืน ${ret.cnt} รายการ การลบจะลบรายการคืนทั้งหมดด้วย ยืนยันหรือไม่?`
    });
  }
  // ใบเบิกอื่นที่เบิกพร้อมกัน (ชุดเดียวกัน) — คนเดียวกัน วันเดียวกัน จำนวนเดิมเท่ากัน — เผื่ออยากลบทั้งชุดด้วย
  const siblings = prepare(`
    SELECT i.id, i.code, i.quantity, i.issued_at, p.name as product_name, p.unit
    FROM issues i JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND i.issued_at = ? AND i.quantity = ? AND i.id != ?
  `).all(issue.member_id, issue.issued_at, issue.quantity, req.params.id);

  // ลบใบเบิกแล้วต้องลบให้ครบทุกฝั่ง — ทั้งรายการรับคืนที่ผูกอยู่ และคำขอจากพอร์ทัลสมาชิก
  // (ทั้งคำขอเบิกที่ยืนยันแล้วกลายเป็นใบเบิกนี้ และคำขอคืนที่อ้างอิงใบเบิก/รายการคืนนี้)
  // กันไม่ให้เหลือแถวค้างอ้างถึงรายการที่ถูกลบไปแล้ว
  prepare(`DELETE FROM return_requests WHERE issue_id = ? OR confirmed_return_id IN (SELECT id FROM returns WHERE issue_id = ?)`)
    .run(req.params.id, req.params.id);
  prepare(`DELETE FROM issue_requests WHERE confirmed_issue_id = ?`).run(req.params.id);
  prepare(`DELETE FROM returns WHERE issue_id = ?`).run(req.params.id);
  prepare(`DELETE FROM issues WHERE id = ?`).run(req.params.id);
  res.json({ deleted: true, code: issue.code, siblings });
});

export default router;
