import { useState, useEffect, useRef, useMemo, useCallback, Fragment } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { issueApi, memberApi, productApi, reportApi, receiveApi, issueRequestApi, returnApi } from '../api';
import MemberSelect from '../components/MemberSelect';
import { colorDot } from '../colorDot';
import { projectLabel } from '../projectLabel';
import { Upload, Plus, X, Eye, ArrowUpFromLine, Printer, FileText, FileDown, Trash2, Edit2, Smartphone, Check, CheckCheck, Loader2, ChevronDown, ChevronUp, RotateCcw, Undo2, ArrowRightLeft, Users } from 'lucide-react';
import IssueFlowTable from '../components/IssueFlowTable';
import { IssueTimeline, QtyAdjustBadge } from '../components/IssueTimeline';
import { ReturnList } from './Returns';
import ImportIssuesModal from '../components/ImportIssuesModal';
import IssueMatrix, { shortLot, parseReturnLog, cycleLabel, ReturnHistoryDialog, type MatrixCell, type MatrixRow } from '../components/IssueMatrix';
import { useNgGate } from '../components/NgWarning';
import { sortByColorGroup } from '../productOrder';
import ExportExcelButton from '../components/ExportExcelButton';
import DateRangeFilter, { DateFilterValue, dateFilterLabel } from '../components/DateRangeFilter';
import BulkActionBar from '../components/BulkActionBar';
import { useBulkSelect, bulkDelete, bulkDeleteSummary } from '../utils/bulkSelect';
import { useDebounced } from '../utils/useDebounced';
import { downloadBlob, openDownloadTab } from '../utils/downloadBlob';
import { useScrollLock } from '../utils/useScrollLock';

function openPrint(url: string) {
  window.open(url, '_blank', 'width=900,height=700,scrollbars=yes');
}

// อธิบายว่ายอดคงเหลือสะสมติดลบของวันนี้ เกิดจาก "เบิกวันนี้มากกว่ารับเข้าวันนี้" ล้วนๆ (ของใหม่ยังไม่ทันรับเข้าก็เบิกไปแล้ว)
// หรือแค่ทยอยแจกงานที่มีคงเหลือสะสมจากวันก่อนหน้าอยู่แล้ว (ปกติ ไม่ใช่ปัญหา) — คำนวณย้อนจากตัวเลขในแถวนั้นเอง ไม่ต้องพึ่งแถวก่อนหน้า
function ledgerExplain(r: any): { text: string; tone: 'partial' | 'bad' } | null {
  const dayExcess = Math.max(0, (r.issued || 0) - (r.received || 0));
  if (dayExcess === 0) {
    if (r.balance < 0) return { text: 'วันนี้เบิกไม่เกินยอดรับเข้าของวันนี้เอง แต่ยอดคงเหลือสะสมยังติดลบต่อเนื่องมาจากก่อนหน้า', tone: 'bad' };
    return null;
  }
  if (r.balance >= 0) return null; // ยอดคงเหลือก่อนหน้าพอรองรับส่วนเกินวันนี้ได้ทั้งหมด ไม่ต้องอธิบายเพิ่ม
  const priorBalance = r.balance - r.received + r.issued;
  const explained = Math.max(0, Math.min(priorBalance, dayExcess));
  const unexplained = dayExcess - explained;
  if (explained > 0) {
    return {
      text: `วันนี้เบิกเกินยอดรับเข้าวันนี้ ${dayExcess.toLocaleString()} เส้น — ${explained.toLocaleString()} เส้น ใกล้เคียงกับยอดคงเหลือสะสมที่มีอยู่ก่อนหน้า (${priorBalance.toLocaleString()} เส้น) น่าจะเป็นการแจกงานที่รับเข้าไว้ก่อนหน้านี้ เหลือส่วนที่อธิบายไม่ได้จริง ${unexplained.toLocaleString()} เส้น`,
      tone: 'partial',
    };
  }
  return {
    text: `วันนี้เบิกเกินยอดรับเข้าวันนี้ ${dayExcess.toLocaleString()} เส้น และไม่มียอดคงเหลือสะสมจากก่อนหน้ามารองรับเลย (ก่อนวันนี้อยู่ที่ ${priorBalance.toLocaleString()} เส้น) ส่วนเกินนี้ยังอธิบายไม่ได้ ควรตรวจสอบ`,
    tone: 'bad',
  };
}

const statusLabel: Record<string, string> = { pending: 'ค้างส่ง', partial: 'คืนบางส่วน', closed: 'ปิดแล้ว' };
const statusClass: Record<string, string> = { pending: 'badge-pending', partial: 'badge-partial', closed: 'badge-closed' };

function Modal({ title, onClose, children, wide }: any) {
  // ล็อกหน้าข้างหลังไม่ให้เลื่อนระหว่างเปิดกล่อง + คืนตำแหน่งเดิมตอนปิด (เดิมปิดแล้วชอบเด้งไปล่างสุด โดยเฉพาะบน Mac)
  useScrollLock();
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      {/* overscrollBehavior: contain — เลื่อนในกล่องจนสุดแล้ว ไม่ให้แรงเหวี่ยงไหลต่อไปเลื่อนหน้าข้างหลัง */}
      <div className={`bg-white rounded-2xl shadow-xl w-full ${wide ? 'max-w-2xl' : 'max-w-lg'} max-h-[90vh] overflow-y-auto`}
        style={{ overscrollBehavior: 'contain' }}>
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white rounded-t-2xl">
          <h3 className="font-semibold text-gray-800 text-base">{title}</h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100"><X size={20} className="text-gray-400" /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

function DetailModal({ issue, onClose }: any) {
  if (!issue) return null;
  // ยอดที่คืนแล้ว = ดี + เสีย + เศษ + หาย ของทุกครั้งที่คืน (ข้อมูลใบเดียวจาก server ไม่มียอดรวมมาให้)
  const returned = (issue.returns || []).reduce((t: number, r: any) => t + (Number(r.good_qty) || 0) + (Number(r.defect_qty) || 0) + (Number(r.waste_qty) || 0) + (Number(r.lost_qty) || 0), 0);
  const remaining = issue.quantity - returned;
  return (
    <Modal title={`ใบเบิก ${issue.code}`} onClose={onClose}>
      <div className="space-y-3 text-sm">
        <div className="grid grid-cols-2 gap-2">
          <div><span className="text-gray-500">สมาชิก: </span><strong>{issue.member_code} — {issue.member_name}</strong></div>
          <div><span className="text-gray-500">สินค้า: </span><strong>{issue.product_name}</strong></div>
          <div><span className="text-gray-500">วันที่เบิก: </span>{issue.issued_at}</div>
          <div><span className="text-gray-500">กำหนดคืน: </span>{issue.due_date || '-'}</div>
          <div><span className="text-gray-500">จำนวนเบิก: </span><strong>{issue.quantity} {issue.unit}</strong></div>
          <div><span className="text-gray-500">สถานะ: </span><span className={statusClass[issue.status]}>{statusLabel[issue.status]}</span></div>
        </div>
        <div>
          <p className="text-xs font-medium text-gray-500 mb-2">ประวัติยอดเบิก–คืน</p>
          <IssueTimeline issueId={issue.id} />
        </div>
        {(() => {
          // แยกชนิดงานที่คืน — จากรายการคืนทุกครั้งของใบนี้ (late_ng: งานดีติดลบ = ส่วนที่ไม่ได้ตัด แสดงในช่อง "ไม่ได้ตัด" แทน)
          const rets: any[] = issue.returns || [];
          const n = (v: any) => Number(v) || 0;
          const sum = (f: (r: any) => number) => rets.reduce((t, r) => t + f(r), 0);
          const tot = {
            good: sum(r => (r.kind === 'late_ng' ? 0 : n(r.good_qty))),
            ngf: sum(r => n(r.ng_factory)), ngc: sum(r => n(r.ng_cut)), ngr: sum(r => n(r.ng_rope)),
            rew: sum(r => n(r.rework_qty)), lost: sum(r => n(r.lost_qty)), uncut: sum(r => n(r.uncut_qty)),
          };
          const boxes: [string, number, string][] = [
            ['งานดี', tot.good, 'text-green-600'], ['NG โรงงาน', tot.ngf, 'text-orange-600'],
            ['NG ตัดเสีย', tot.ngc, 'text-red-500'], ['NG ดึงเชือก', tot.ngr, 'text-red-500'],
            ...(tot.rew ? [['งานแก้', tot.rew, 'text-amber-700'] as [string, number, string]] : []),
            ...(tot.lost ? [['ของหาย', tot.lost, 'text-gray-600'] as [string, number, string]] : []),
            ...(tot.uncut ? [['ไม่ได้ตัด', tot.uncut, 'text-gray-600'] as [string, number, string]] : []),
            ['คงเหลือ', remaining, remaining > 0 ? 'text-amber-600' : 'text-green-600'],
          ];
          return (
            <>
              <div className="bg-gray-50 rounded-xl p-3 space-y-1">
                <p className="text-xs font-medium text-gray-500 mb-2">สรุปการคืน</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 text-center">
                  {boxes.map(([label, v, cls]) => (
                    <div key={label}><p className="text-xs text-gray-400">{label}</p><p className={`font-bold ${v ? cls : 'text-gray-300'}`}>{v.toLocaleString('th-TH')}</p></div>
                  ))}
                </div>
                {tot.rew > 0 && <p className="text-[11px] text-gray-500">งานแก้นับอยู่ในงานดีแล้ว (หักค่าแรงบางส่วน)</p>}
              </div>
              {rets.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-gray-500 mb-2">ประวัติการคืน</p>
                  <div className="overflow-x-auto border rounded-xl">
                    <table className="w-full text-xs tabular-nums">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-2 py-2 text-left">วันที่</th>
                          <th className="px-2 py-2 text-right">งานดี</th>
                          <th className="px-2 py-2 text-right">NG โรงงาน</th>
                          <th className="px-2 py-2 text-right">NG ตัดเสีย</th>
                          <th className="px-2 py-2 text-right">NG ดึงเชือก</th>
                          {(tot.rew || tot.lost || tot.uncut) ? <th className="px-2 py-2 text-right">แก้/หาย/ไม่ตัด</th> : null}
                          <th className="px-2 py-2 text-left">หมายเหตุ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rets.map((r: any) => (
                          <tr key={r.id} className={`border-t ${r.kind === 'late_ng' ? 'bg-rose-50/50' : ''}`}>
                            <td className="px-2 py-2 whitespace-nowrap">{String(r.returned_at).slice(0, 10)}</td>
                            <td className="px-2 py-2 text-right text-green-600">{r.kind === 'late_ng' ? '–' : n(r.good_qty) || '–'}</td>
                            <td className="px-2 py-2 text-right text-orange-600">{n(r.ng_factory) || '–'}</td>
                            <td className="px-2 py-2 text-right text-red-500">{n(r.ng_cut) || '–'}</td>
                            <td className="px-2 py-2 text-right text-red-500">{n(r.ng_rope) || '–'}</td>
                            {(tot.rew || tot.lost || tot.uncut) ? <td className="px-2 py-2 text-right text-gray-600">{[n(r.rework_qty), n(r.lost_qty), n(r.uncut_qty)].map(v => v || '–').join(' / ')}</td> : null}
                            <td className="px-2 py-2 text-gray-500">{r.kind === 'late_ng' ? <span className="text-rose-600 font-medium">โรงงานแจ้งภายหลัง </span> : null}{r.ng_note || r.notes || ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          );
        })()}
      </div>
    </Modal>
  );
}

/* ── Create Issue Modal — สถานีแจกงาน: ตั้งวันที่ครั้งเดียว แล้วเบิกทีละคนต่อเนื่องได้เลย ──
   ออกแบบให้กรอกน้อยที่สุด เพราะหน้านี้ต้องกรอกบ่อยและเยอะ:
   • วันที่/กำหนดคืน ตั้งครั้งเดียวค้างไว้ตลอด ไม่ต้องกรอกซ้ำทุกคน
   • งานทุกชนิดโชว์เป็นรายการพร้อมช่องตัวเลขเลย ไม่ต้องเลือกจาก dropdown ก่อน
   • ช่อง "ทั้งชุด" ของแต่ละกลุ่ม = พิมพ์ครั้งเดียวเติมให้ทุกรุ่นในกลุ่มนั้น (เคสเบิกเป็นชุดตามปกติ)
   • บันทึกแล้วเคลียร์เฉพาะคน+จำนวน คงวันที่ไว้ พร้อมรับคนถัดไปทันที (Enter = บันทึก & คนต่อไป)
   • ปุ่ม "จำนวนเดิม" ดึงจำนวนของคนก่อนหน้ามาใช้ซ้ำ (เคสแจกเท่ากันหลายคน) */
function CreateIssueModal({ members, products, stockMap = {}, onClose, onCreated }: any) {
  const [issuedAt, setIssuedAt] = useState(new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState('');
  const [memberId, setMemberId] = useState<any>('');
  const [qty, setQty] = useState<Record<string, string>>({});
  const [lotBy, setLotBy] = useState<Record<string, string>>({});   // ล็อตที่เลือกไว้ต่อรุ่น (วันที่รับเข้าจากโรงงาน)
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<any[]>([]);        // คนที่เบิกไปแล้วในรอบนี้ (ยังไม่ปิดหน้าต่าง)
  const [lastQty, setLastQty] = useState<Record<string, string> | null>(null);
  const [memberOpenKey, setMemberOpenKey] = useState(0);

  const activeProducts = (products as any[]).filter((p: any) => p.active);
  const stockOf = (id: any) => Math.max(0, Math.round(stockMap[id] ?? 0));

  /* ล็อตที่รับเข้าจากโรงงานและยังแจกไม่หมด — ให้เลือกได้ว่างานที่เบิกรอบนี้ตัดมาจากล็อตวันไหน
     ปกติมีล็อตเดียวก็ผูกให้เงียบๆ ไม่ต้องโชว์อะไร (ไม่รกตา) จะโชว์ช่องเลือกเฉพาะตอนมีล็อตค้างมากกว่า 1 */
  const { data: allLots = [] } = useQuery({ queryKey: ['receive-lots'], queryFn: () => receiveApi.lots() });
  const lotsOf = useMemo(() => {
    const m: Record<string, any[]> = {};
    for (const l of (allLots as any[])) (m[String(l.product_id)] ??= []).push(l);
    for (const k of Object.keys(m)) m[k].sort((a, b) => String(a.lot_date).localeCompare(String(b.lot_date)));
    return m;
  }, [allLots]);
  /* ค่าเริ่มต้น = ล็อตเก่าสุดที่ยังเหลือของ (FIFO — เคลียร์ของเก่าก่อน) เปลี่ยนเป็นล็อตอื่นได้
     ถ้าทุกล็อตแจกหมดแล้ว (แต่ยังเบิกเพิ่ม เช่นยอดในระบบคลาดเคลื่อน) ใช้ล็อตล่าสุดเป็นค่าตั้งต้น */
  const lotFor = (pid: any) => {
    const key = String(pid);
    if (lotBy[key]) return lotBy[key];
    const lots = lotsOf[key] || [];
    return (lots.find((l: any) => Number(l.remaining_qty) > 0) || lots[lots.length - 1])?.lot_date || '';
  };

  // จัดกลุ่มตามโครงการ (ชื่อกลุ่มที่คนใช้งานคุ้นเคย เช่น "งานป้ายขาว")
  const groups = Object.values(
    activeProducts.reduce((acc: any, p: any) => {
      const key = p.project || 'อื่นๆ';
      (acc[key] ??= { key, products: [] }).products.push(p);
      return acc;
    }, {})
  ) as any[];

  const setQtyFor = (pid: any, v: string) => setQty(q => ({ ...q, [pid]: v }));
  const fillGroup = (g: any, v: string) => setQty(q => {
    const next = { ...q };
    for (const p of g.products) { if (v) next[p.id] = v; else delete next[p.id]; }
    return next;
  });
  // ช่อง "ทั้งชุด" จะโชว์ตัวเลขก็ต่อเมื่อทุกรุ่นในกลุ่มมีจำนวนเท่ากัน (ถ้ากรอกแยกไม่เท่ากันให้ว่างไว้)
  const groupValue = (g: any) => {
    const vals = g.products.map((p: any) => qty[p.id] || '');
    return vals.every((v: string) => v === vals[0]) ? vals[0] : '';
  };

  const lines = activeProducts
    .map((p: any) => ({ p, q: parseFloat(qty[p.id]) }))
    .filter((x: any) => x.q > 0);
  const totalQty = lines.reduce((s: number, x: any) => s + x.q, 0);
  const member = (members as any[]).find((m: any) => String(m.id) === String(memberId));

  const save = async (closeAfter: boolean) => {
    if (!issuedAt) { setError('กรุณาเลือกวันที่เบิก'); return; }
    if (!memberId) { setError('กรุณาเลือกสมาชิก'); return; }
    if (lines.length === 0) { setError('กรุณากรอกจำนวนอย่างน้อย 1 รายการ'); return; }
    setSaving(true); setError('');

    // ส่งทุกรุ่นไปในรอบเดียว — เดิมยิงทีละรุ่นเรียงกัน เบิกทั้งชุด 4 รุ่นต้องรอ 4 รอบ (เกือบ 1 วินาที)
    // ถ้ารุ่นไหนไม่ผ่าน เก็บไว้ในช่องให้แก้ต่อ ไม่ทิ้งรุ่นที่สำเร็จไปแล้ว
    const failedIds = new Set<string>();
    const failMsg: string[] = [];
    let ok = 0, okQty = 0;
    try {
      const r = await issueApi.createBatch({
        issued_at: issuedAt, due_date: dueDate || undefined, member_id: memberId,
        notes: notes || undefined,
        lines: lines.map(({ p, q }: any) => ({ product_id: p.id, quantity: q, lot_date: lotFor(p.id) || undefined })),
      });
      ok = (r.created || []).length;
      okQty = (r.created || []).reduce((s: number, c: any) => s + (Number(c.quantity) || 0), 0);
      for (const f of (r.failed || [])) {
        failedIds.add(String(f.product_id));
        const p = lines.find((x: any) => String(x.p.id) === String(f.product_id))?.p;
        failMsg.push(`${p?.name || f.product_id}: ${f.error}`);
      }
    } catch (e: any) {
      // ทั้งชุดไม่ผ่าน (เช่น เกินเพดานคงค้าง/สมาชิกมีงานเกินกำหนด) — คงจำนวนที่กรอกไว้ให้แก้
      setSaving(false);
      setError(e.response?.data?.error || 'บันทึกไม่สำเร็จ');
      return;
    }
    setSaving(false);
    onCreated();

    if (ok > 0) {
      setDone(d => [...d, { key: `${memberId}-${Date.now()}`, name: member?.name, nickname: member?.nickname, code: member?.code, lines: ok, qty: okQty }]);
      setLastQty(qty);
    }
    if (failedIds.size > 0) {
      // เหลือไว้เฉพาะรุ่นที่ยังไม่สำเร็จ (คนเดิม) — กดบันทึกซ้ำได้เลยโดยไม่ซ้ำซ้อนกับที่บันทึกไปแล้ว
      setQty(q => Object.fromEntries(Object.entries(q).filter(([k]) => failedIds.has(k))));
      setError(`บันทึกสำเร็จ ${ok} รายการ · ไม่สำเร็จ ${failedIds.size} รายการ (ยังค้างอยู่ในช่องให้แก้)\n${failMsg.join('\n')}`);
      return;
    }
    if (closeAfter) { onClose(); return; }
    setMemberId(''); setQty({}); setNotes('');
    setMemberOpenKey(k => k + 1);   // เปิดช่องค้นหาสมาชิกให้เลย พร้อมรับคนต่อไป
  };

  return (
    <Modal title="แจกงานให้สมาชิก" onClose={onClose} wide>
      <form onSubmit={e => { e.preventDefault(); save(false); }} className="space-y-4">
        {/* ① วันที่ — ตั้งครั้งเดียว ใช้กับทุกคนที่เบิกในรอบนี้ */}
        <div className="rounded-2xl border-2 border-blue-200 bg-blue-50 p-3 flex items-end gap-3 flex-wrap">
          <div>
            <label className="block text-[11px] font-semibold text-blue-800 mb-0.5">วันที่เบิก (ใช้กับทุกคน)</label>
            <input type="date" className="input !min-h-[38px] !py-1.5 w-40 font-semibold" value={issuedAt} onChange={e => setIssuedAt(e.target.value)} />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-blue-700 mb-0.5">กำหนดคืน (ไม่บังคับ)</label>
            <input type="date" className="input !min-h-[38px] !py-1.5 w-40" value={dueDate} onChange={e => setDueDate(e.target.value)} />
          </div>
          {done.length > 0 && (
            <span className="ml-auto text-sm font-bold text-blue-800 bg-white border border-blue-200 rounded-xl px-3 py-1.5">
              เบิกไปแล้ว {done.length} คน
            </span>
          )}
        </div>

        {/* ② สมาชิก */}
        <div>
          <label className="label">สมาชิก *</label>
          <MemberSelect members={members} value={memberId} onChange={setMemberId} activeOnly autoOpenKey={memberOpenKey} byStaffNo />
        </div>

        {/* ③ จำนวน — ทุกชนิดโชว์พร้อมช่องกรอกเลย ไม่ต้องเลือกจาก dropdown */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="label mb-0">กรอกจำนวนที่เบิก <span className="font-normal text-gray-400">— กรอกเฉพาะรุ่นที่เบิก</span></label>
            <div className="flex items-center gap-1.5">
              {lastQty && Object.keys(lastQty).length > 0 && (
                <button type="button" onClick={() => setQty(lastQty)}
                  className="text-xs font-medium text-blue-600 px-2 py-1 rounded-lg hover:bg-blue-50">↺ จำนวนเดิม</button>
              )}
              {lines.length > 0 && (
                <button type="button" onClick={() => setQty({})}
                  className="text-xs font-medium text-gray-500 px-2 py-1 rounded-lg hover:bg-gray-100">ล้าง</button>
              )}
            </div>
          </div>

          {groups.map((g: any) => (
            <div key={g.key}>
              <div className="flex items-center justify-between gap-2 mb-1.5 px-1">
                <p className="text-sm font-semibold text-gray-500">{projectLabel(g.key)}</p>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-gray-400">ทั้งชุด</span>
                  {/* onWheel blur — กันเลื่อนเมาส์ผ่านช่องตัวเลขแล้วค่าเปลี่ยนเองโดยไม่รู้ตัว (หน้านี้ต้องเลื่อนบ่อย) */}
                  <input type="number" min="0" step="0.01" inputMode="numeric" placeholder="—"
                    className="input !min-h-[34px] !py-1 !px-2 w-24 text-right text-sm font-semibold"
                    onWheel={e => e.currentTarget.blur()}
                    value={groupValue(g)} onChange={e => fillGroup(g, e.target.value)} />
                </div>
              </div>
              <div className="space-y-1.5">
                {g.products.map((p: any) => {
                  const st = stockOf(p.id);
                  const v = parseFloat(qty[p.id]);
                  const over = v > st;
                  const lots = lotsOf[String(p.id)] || [];
                  return (
                    <div key={p.id} className={`flex items-center gap-3 bg-white border rounded-2xl px-3 py-2 transition ${v > 0 ? 'border-blue-300 bg-blue-50/40' : 'border-gray-200'}`}>
                      {p.color && <span className="w-6 h-6 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: p.color }} />}
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-gray-800 text-sm truncate">{p.name}</div>
                        <div className="text-[11px] text-gray-400 flex items-center gap-1 flex-wrap">
                          <span>คงคลัง {st.toLocaleString()} {p.unit}</span>
                          {/* โชว์ล็อตที่กำลังตัดตลอดเวลา (แม้มีล็อตเดียว) จะได้รู้ทันทีว่าเบิกจากของล็อตไหน
                              มีหลายล็อตก็กดเปลี่ยนที่ช่องนี้ได้เลย · สีม่วง = ตัดจากล็อตวันอื่น ไม่ใช่ของที่เพิ่งส่งมาวันนี้ */}
                          {lots.length > 0 && (
                            <>
                              <span className="text-gray-300">·</span>
                              <span>ล็อต</span>
                              <select
                                className={`text-[11px] border rounded px-1 py-0.5 max-w-[190px] ${lotFor(p.id) && lotFor(p.id) !== issuedAt
                                  ? 'border-violet-300 bg-violet-50 text-violet-700 font-medium' : 'border-gray-200 bg-white text-gray-600'}`}
                                value={lotFor(p.id)} onChange={e => setLotBy(l => ({ ...l, [String(p.id)]: e.target.value }))}
                                title="ล็อตที่โรงงานส่งมา — เลือกว่างานที่เบิกรอบนี้ตัดมาจากของล็อตวันไหน">
                                {lots.map((l: any) => (
                                  <option key={l.lot_date} value={l.lot_date}>
                                    {shortLot(l.lot_date)}{Number(l.remaining_qty) > 0
                                      ? ` · เหลือ ${Number(l.remaining_qty).toLocaleString('th-TH')}`
                                      : ' · แจกหมดแล้ว'}
                                  </option>
                                ))}
                              </select>
                            </>
                          )}
                        </div>
                      </div>
                      <input type="number" min="0" step="0.01" inputMode="numeric" placeholder="0"
                        className={`input !min-h-[38px] !py-1 !px-2 w-24 shrink-0 text-right ${v > 0 ? 'font-bold' : ''} ${over ? '!border-rose-400 !bg-rose-50 !text-rose-700' : ''}`}
                        onWheel={e => e.currentTarget.blur()}
                        value={qty[p.id] ?? ''} onChange={e => setQtyFor(p.id, e.target.value)} />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* หมายเหตุ — ซ่อนไว้ก่อน กดเปิดเมื่อต้องใช้จริง (ปกติไม่ต้องกรอก) */}
        {showNotes ? (
          <div>
            <label className="label">หมายเหตุ</label>
            <input className="input" value={notes} onChange={e => setNotes(e.target.value)} placeholder="(ไม่บังคับ)" />
          </div>
        ) : (
          <button type="button" onClick={() => setShowNotes(true)} className="text-xs text-gray-400 hover:text-gray-600">+ เพิ่มหมายเหตุ</button>
        )}

        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}

        {/* แถบสรุป+ปุ่ม ติดขอบล่างไว้ตลอด — ไม่ต้องเลื่อนลงมาหาปุ่มบันทึกทุกคน */}
        <div className="sticky bottom-0 -mx-4 px-4 pt-2 pb-1 bg-white/95 backdrop-blur border-t space-y-2">
          {lines.length > 0 && (
            <div className="bg-blue-50 rounded-xl p-3 text-sm text-blue-900">
              <p className="font-semibold mb-1">
                {member ? `${member.code} ${member.name}` : 'ยังไม่ได้เลือกสมาชิก'} — {lines.length} รายการ รวม {totalQty.toLocaleString()} เส้น
              </p>
              <p className="text-xs">{lines.map((x: any) => {
                const lot = lotFor(x.p.id);
                // บอกล็อตต่อท้ายเฉพาะตอนตัดจากล็อตวันอื่น (ล็อตวันเดียวกับที่เบิก = ปกติ ไม่ต้องบอก)
                return `${x.p.name} ${x.q.toLocaleString()}${lot && lot !== issuedAt ? ` (ล็อต ${shortLot(lot)})` : ''}`;
              }).join(' · ')}</p>
            </div>
          )}
          <div className="flex gap-2 justify-end items-center flex-wrap">
            <button type="button" className="btn-secondary" onClick={onClose}>{done.length > 0 ? 'ปิด' : 'ยกเลิก'}</button>
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => save(true)}>บันทึก & ปิด</button>
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? 'กำลังบันทึก...' : `บันทึก & คนต่อไป${lines.length ? ` (${lines.length})` : ''}`}
            </button>
          </div>
        </div>

        {/* รายชื่อที่เบิกไปแล้วในรอบนี้ — เห็นความคืบหน้าโดยไม่ต้องปิดหน้าต่างไปดูตาราง */}
        {done.length > 0 && (
          <div className="border-t pt-3">
            <p className="text-xs font-semibold text-gray-500 mb-1.5">เบิกไปแล้วในรอบนี้ ({done.length} คน)</p>
            <div className="flex flex-wrap gap-1.5">
              {done.map((d: any) => (
                <span key={d.key} className="inline-flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1 text-xs">
                  <Check size={12} className="text-emerald-600 shrink-0" />
                  <span className="text-gray-700">{d.nickname || d.name}</span>
                  <b className="text-emerald-700">{d.qty.toLocaleString()}</b>
                </span>
              ))}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
}

/* ── Edit Issue Modal (single product) ── */
function EditIssueModal({ issue, members, products, onClose, onSaved }: any) {
  const { register, handleSubmit, watch, setValue } = useForm<any>({
    defaultValues: {
      issued_at: issue.issued_at,
      due_date: issue.due_date || '',
      member_id: issue.member_id,
      product_id: issue.product_id,
      quantity: issue.quantity,
      notes: issue.notes || '',
    }
  });
  register('member_id', { required: true });
  const memberId = watch('member_id');
  const qtyChanged = watch('quantity') !== '' && Number(watch('quantity')) !== Number(issue.quantity);
  const [why, setWhy] = useState<QtyWhy>(DEFAULT_WHY);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [siblings, setSiblings] = useState<any[] | null>(null); // ใบเบิกคู่กัน (เบิกพร้อมกัน) — รอถามว่าจะแก้จำนวนให้ตรงกันด้วยไหม
  const [pendingQty, setPendingQty] = useState<any>(null);
  const [applying, setApplying] = useState(false);
  // แก้จำนวนให้น้อยกว่าที่คืนไปแล้ว -> เซิร์ฟเวอร์ขอให้ยืนยันก่อน (เก็บข้อมูลที่กรอกไว้รอส่งซ้ำแบบ force)
  const [confirmBelow, setConfirmBelow] = useState<{ data: any; message: string } | null>(null);

  const activeProducts = (products as any[]).filter((p: any) => p.active || String(p.id) === String(issue.product_id));
  const returned = issue.returned_good + issue.returned_defect + issue.returned_waste;

  // แยกจาก onSubmit เพราะ handleSubmit ส่ง event มาเป็นอาร์กิวเมนต์ที่ 2 — ถ้ารับ force ตรงนั้นจะกลายเป็น true เสมอ
  const submitUpdate = async (data: any, force: boolean, adjustReturns = false) => {
    setLoading(true); setError('');
    try {
      const result = await issueApi.update(issue.id, { ...data, ...why, ...(force ? { force: true, adjust_returns: adjustReturns } : {}) });
      setConfirmBelow(null);
      if (result.siblings?.length > 0) {
        setSiblings(result.siblings);
        setPendingQty(data.quantity);
      } else {
        onSaved(); onClose();
      }
    } catch (e: any) {
      const d = e.response?.data;
      if (e.response?.status === 409 && d?.confirm_required) setConfirmBelow({ data, message: d.message });
      else setError(d?.error || 'เกิดข้อผิดพลาด');
    } finally { setLoading(false); }
  };
  const onSubmit = (data: any) => {
    if (qtyChanged && whyError(why)) { setError(whyError(why)); return; }
    return submitUpdate(data, false);
  };

  const skipSiblings = () => { onSaved(); onClose(); };
  const applySiblings = async () => {
    setApplying(true);
    for (const s of siblings || []) {
      try {
        await issueApi.update(s.id, { issued_at: s.issued_at, due_date: s.due_date || '', member_id: s.member_id, product_id: s.product_id, quantity: pendingQty, notes: s.notes || '', ...why });
      } catch { /* ข้ามใบที่แก้ไม่ได้ (เช่นคืนไปแล้วเกินจำนวนใหม่) ไม่บล็อกใบอื่น */ }
    }
    setApplying(false);
    onSaved(); onClose();
  };
  const deleteSiblings = async () => {
    setApplying(true);
    for (const s of siblings || []) {
      try { await issueApi.delete(s.id, true); } catch { /* ข้ามใบที่ลบไม่ได้ ไม่บล็อกใบอื่น */ }
    }
    setApplying(false);
    onSaved(); onClose();
  };

  if (confirmBelow) {
    return (
      <Modal title={`แก้ไขใบเบิก ${issue.code}`} onClose={onClose}>
        <div className="space-y-4">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800">{confirmBelow.message}</div>
          {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}
          <div className="space-y-2">
            <button type="button" disabled={loading} onClick={() => submitUpdate(confirmBelow.data, true, true)}
              className="w-full text-left rounded-xl border-2 border-blue-300 bg-blue-50 hover:bg-blue-100 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-blue-800 text-sm">✅ แก้ยอดคืนให้ตรงกันด้วย (แนะนำ)</p>
              <p className="text-xs text-blue-700 mt-0.5">ตัดยอดรับคืนส่วนเกินออกให้เท่ากับจำนวนเบิกใหม่พอดี ไม่ต้องไปแก้ยอดคืนแยกอีกที (ตัดจากใบคืนล่าสุดก่อน)</p>
            </button>
            <button type="button" disabled={loading} onClick={() => submitUpdate(confirmBelow.data, true, false)}
              className="w-full text-left rounded-xl border border-gray-200 hover:bg-gray-50 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-gray-700 text-sm">แก้จำนวนเบิกอย่างเดียว ไม่แตะยอดคืน</p>
              <p className="text-xs text-gray-500 mt-0.5">ยอดรับคืนคงเดิม ใบเบิกนี้จะถือว่าคืนครบแล้ว ไม่มียอดค้างส่ง</p>
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" className="btn-secondary" disabled={loading} onClick={() => setConfirmBelow(null)}>กลับไปแก้</button>
          </div>
          {loading && <p className="text-xs text-gray-400 text-right">กำลังบันทึก...</p>}
        </div>
      </Modal>
    );
  }

  if (siblings) {
    return (
      <Modal title={`แก้ไขใบเบิก ${issue.code}`} onClose={onClose}>
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            พบใบเบิกอื่นที่เบิกพร้อมกัน (คนเดียวกัน วันเดียวกัน จำนวนเดิมเท่ากัน) <strong>{siblings.length}</strong> ใบ
            ต้องการแก้จำนวนเป็น <strong className="text-blue-600">{pendingQty}</strong> ให้ตรงกันด้วยหรือไม่?
          </p>
          <div className="border rounded-xl divide-y">
            {siblings.map((s: any) => (
              <div key={s.id} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                <span><span className="font-mono text-xs text-blue-600">{s.code}</span> {s.product_name}</span>
                <span className="text-gray-400">{s.quantity} {s.unit}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 justify-end pt-1">
            <button type="button" className="btn-secondary" disabled={applying} onClick={skipSiblings}>ไม่ต้อง</button>
            <button type="button" className="btn-secondary !text-red-600" disabled={applying} onClick={deleteSiblings}>
              {applying ? 'กำลังลบ...' : 'ลบคู่ชุดนี้ทิ้ง'}
            </button>
            <button type="button" className="btn-primary" disabled={applying} onClick={applySiblings}>
              {applying ? 'กำลังแก้ไข...' : 'ใช่ แก้ให้ตรงกัน'}
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`แก้ไขใบเบิก ${issue.code}`} onClose={onClose}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">วันที่เบิก *</label>
            <input type="date" className="input" {...register('issued_at', { required: true })} />
          </div>
          <div>
            <label className="label">กำหนดคืน</label>
            <input type="date" className="input" {...register('due_date')} />
          </div>
        </div>

        <div>
          <label className="label">สมาชิก *</label>
          <MemberSelect
            byStaffNo
            members={members}
            value={memberId}
            onChange={(id) => setValue('member_id', id, { shouldValidate: true })}
          />
        </div>

        <div>
          <label className="label">สินค้า *</label>
          <select className="input" {...register('product_id', { required: true })}>
            {activeProducts.map((p: any) => (
              <option key={p.id} value={p.id}>{colorDot(p.color)}{p.project ? `${p.project} · ` : ''}{p.name} ({p.wage_per_unit} บาท/{p.unit})</option>
            ))}
          </select>
        </div>

        <div>
          <label className="label">จำนวนเบิก *</label>
          <input type="number" step="0.01" min="0.01" className="input" {...register('quantity', { required: true })} />
          {returned > 0 && <p className="text-xs text-amber-600 mt-1">คืนไปแล้ว {returned} หน่วย — ถ้าแก้ให้น้อยกว่านี้ ระบบจะถามยืนยันก่อน (ยอดรับคืนไม่ถูกแก้)</p>}
        </div>

        {qtyChanged && <QtyReasonPicker value={why} onChange={w => { setWhy(w); setError(''); }} />}

        <div>
          <label className="label">หมายเหตุ</label>
          <input className="input" {...register('notes')} placeholder="(ไม่บังคับ)" />
        </div>

        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}

        <div className="flex gap-2 justify-end pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="btn-primary" disabled={loading}>
            {loading ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ── แก้จำนวนเบิกจากตารางสรุปรายวัน ──
   คลิกตัวเลขในตารางแล้วแก้ได้ทันที ไม่ต้องไปค้นหาใบเบิกทีละใบ
   ช่องหนึ่งอาจมีหลายใบ (คนเดียวกันเบิกงานชนิดเดียวกันหลายรอบในวันเดียว) จึงให้แก้ได้ทีละใบในกล่องเดียว
   แก้ให้น้อยกว่าที่คืนไปแล้วได้ — เซิร์ฟเวอร์ตอบ 409 กลับมาให้ถามยืนยันก่อน แล้วค่อยส่งซ้ำแบบ force
   (ใช้ยอดคืนจากเซิร์ฟเวอร์เป็นหลัก เพราะรวมยอดสูญหายที่รายการในตารางไม่ได้ดึงมาด้วย) */
/* เหตุผลที่แก้จำนวนเบิก (ดู server/routes/issues.ts)
   typo / count = ส่วนต่างไปปรับยอดรับจริงของล็อต · correction = ไม่กระทบยอดโรงงาน ต้องใส่เหตุผลและลงชื่อผู้บันทึก */
type QtyWhy = { reason: 'typo' | 'count' | 'correction'; note: string; recorder: string };
const DEFAULT_WHY: QtyWhy = { reason: 'typo', note: '', recorder: '' };
const whyError = (w: QtyWhy) =>
  w.reason === 'correction' && (!w.note.trim() || !w.recorder.trim()) ? 'กรุณาใส่เหตุผลและชื่อผู้บันทึก' : '';

function QtyReasonPicker({ value, onChange }: { value: QtyWhy; onChange: (v: QtyWhy) => void }) {
  const opt = (v: QtyWhy['reason'], title: string, sub: string) => (
    <label className={`flex gap-2 rounded-lg border px-3 py-2 cursor-pointer text-sm ${value.reason === v ? 'border-blue-400 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
      <input type="radio" name="qty-reason" className="mt-0.5 shrink-0" checked={value.reason === v} onChange={() => onChange({ ...value, reason: v })} />
      <span><span className="font-medium text-gray-800">{title}</span><span className="block text-[11px] text-gray-500">{sub}</span></span>
    </label>
  );
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-gray-600 mb-1">แก้จำนวนเพราะอะไร</legend>
      {opt('typo', 'ลงผิด / พิมพ์ผิด', 'แก้ให้ถูก — ระบบปรับยอดรับจริงของล็อตให้ด้วย')}
      {opt('count', 'นับในมัดได้จริงไม่ตรงกับที่เบิก', 'ของที่ได้จากโรงงานขาด/เกินจริง — ระบบปรับยอดรับจริงของล็อตให้ด้วย')}
      {opt('correction', 'ลงผิด / พิมพ์ผิด', 'แก้ให้ถูก — ไม่กระทบยอดรับจากโรงงาน (ต้องใส่เหตุผลและลงชื่อผู้บันทึก)')}
      {value.reason === 'correction' && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
          <div>
            <label className="label" htmlFor="qty-why-note">เหตุผล *</label>
            <input id="qty-why-note" className="input" autoFocus maxLength={300} value={value.note}
              onChange={e => onChange({ ...value, note: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="qty-why-recorder">ชื่อผู้บันทึก *</label>
            <input id="qty-why-recorder" className="input" maxLength={80} value={value.recorder}
              onChange={e => onChange({ ...value, recorder: e.target.value })} />
          </div>
        </div>
      )}
    </fieldset>
  );
}

/* ── โอนงานที่ยังไม่คืนให้สมาชิกคนอื่น (สมาชิกส่งต่องานกันเอง) ──
   ลดยอดเบิกของคนเดิมเท่าที่โอน แล้วสร้างใบเบิกให้คนรับ (วันที่เบิกเดิม ล็อตเดิม) — ไม่กระทบยอดรับจากโรงงาน
   ค่าแรงจะไปเป็นของคนที่คืนงานนั้นจริง */
function TransferDialog({ row, members, onClose, onDone }: { row: MatrixRow; members: any[]; onClose: () => void; onDone: () => void }) {
  const returnedOf = (i: any) => (Number(i.returned_good) || 0) + (Number(i.returned_defect) || 0) + (Number(i.returned_waste) || 0);
  const items = sortByColorGroup(row.items.filter((i: any) => i.quantity - returnedOf(i) > 0.0001),
    (i: any) => i.product_name || '', (i: any) => i.color);
  const [to, setTo] = useState<number | ''>('');
  const [effDate, setEffDate] = useState(() => new Intl.DateTimeFormat('en-CA').format(new Date()));   // วันที่มีผล (วันที่เบิกของคนรับ)
  const [qty, setQty] = useState<Record<number, string>>(() => Object.fromEntries(items.map((i: any) => [i.id, String(i.quantity - returnedOf(i))])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fromMemberId = row.items[0]?.member_id;
  const lines = items.map((i: any) => ({ i, q: parseFloat(qty[i.id]) || 0, max: i.quantity - returnedOf(i) })).filter(x => x.q > 0);
  const over = lines.filter(x => x.q > x.max + 0.0001);
  const total = lines.reduce((s, x) => s + x.q, 0);
  const submit = async () => {
    if (!to) { setError('เลือกสมาชิกที่จะรับโอน'); return; }
    setBusy(true); setError('');
    try {
      const r = await issueApi.transfer(Number(to), lines.map(x => ({ issue_id: x.i.id, quantity: x.q })), effDate);
      onDone();
      if (r.failed?.length) setError(r.failed.map((f: any) => `${f.code || f.issue_id}: ${f.error}`).join('\n'));
      else onClose();
    } catch (e: any) { setError(e?.response?.data?.error || 'โอนไม่สำเร็จ'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="โอนงานให้สมาชิกคนอื่น" onClose={onClose}>
      <div className="space-y-4">
        <div className="text-sm bg-gray-50 rounded-xl px-3 py-2.5">
          จาก <span className="font-mono text-xs text-gray-400 mx-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b>
          <span className="text-gray-400 text-xs ml-2">เบิกวันที่ {row.date}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3">
          <div>
            <label className="label">โอนให้</label>
            <MemberSelect members={members.filter((m: any) => m.id !== fromMemberId)} value={to} onChange={setTo} activeOnly byStaffNo />
          </div>
          <div>
            <label className="label" htmlFor="transfer-date">วันที่มีผล</label>
            <input id="transfer-date" type="date" className="input sm:w-40" value={effDate} onChange={e => setEffDate(e.target.value)} />
          </div>
        </div>
        {items.length === 0 ? <p className="text-sm text-gray-500">ไม่มีงานค้างให้โอน (คืนครบแล้ว)</p> : (
          <div className="border rounded-xl divide-y">
            {items.map((i: any) => {
              const max = i.quantity - returnedOf(i);
              const v = qty[i.id];
              return (
                <div key={i.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex-1 min-w-0">
                    <span className="flex items-center gap-1.5 text-sm">
                      {i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}
                      <span className="truncate">{i.product_name}</span>
                    </span>
                    <span className="text-[11px] text-gray-400">ค้าง {max.toLocaleString('th-TH')} {i.unit}</span>
                  </span>
                  <input type="number" min="0" max={max} step="1" aria-label={`จำนวนโอน ${i.product_name}`}
                    className={`input !w-28 !min-h-[36px] !py-1 text-right font-semibold ${(parseFloat(v) || 0) > max + 0.0001 ? '!border-rose-400 !bg-rose-50' : ''}`}
                    value={v} onChange={e => setQty(q => ({ ...q, [i.id]: e.target.value }))} />
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] text-gray-500 leading-relaxed">
          ยอดเบิกของคนเดิมลดลงเท่าที่โอน และสร้างใบเบิกใหม่ให้คนรับ โดยใช้ "วันที่มีผล" เป็นวันที่เบิก (ล็อตเดิม) · <b>ไม่กระทบยอดรับจากโรงงาน</b> · ค่าแรงเป็นของคนที่คืนงานจริง · ใส่ 0 = ไม่โอนรายการนั้น
        </p>
        {over.length > 0 && <p className="text-xs text-rose-600">มีรายการที่โอนเกินยอดค้าง</p>}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary" disabled={busy || !to || lines.length === 0 || over.length > 0} onClick={submit}>
            {busy ? 'กำลังโอน...' : `โอน ${total.toLocaleString('th-TH')} เส้น`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function QuickQtyEditor({ cell, onClose, onSaved, onOpenDetail }: {
  cell: MatrixCell; onClose: () => void; onSaved: () => void; onOpenDetail: (id: number) => void;
}) {
  const items = cell.items;
  const [draft, setDraft] = useState<Record<number, string>>(
    () => Object.fromEntries(items.map((i: any) => [i.id, String(i.quantity)])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmList, setConfirmList] = useState<any[] | null>(null);   // ใบที่แก้ให้น้อยกว่าที่คืน รอยืนยัน
  const [why, setWhy] = useState<QtyWhy>(DEFAULT_WHY);
  const firstInput = useRef<HTMLInputElement>(null);
  useEffect(() => { firstInput.current?.select(); }, []);

  const returnedOf = (i: any) => (Number(i.returned_good) || 0) + (Number(i.returned_defect) || 0) + (Number(i.returned_waste) || 0);
  const changed = items.filter((i: any) => draft[i.id] !== '' && Number(draft[i.id]) !== Number(i.quantity));
  const draftTotal = items.reduce((s: number, i: any) => s + (Number(draft[i.id]) || 0), 0);
  const origTotal = items.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

  // บันทึกไปแล้วบางใบ -> รีเฟรชตารางเสมอ แม้จะยังค้างใบที่รอยืนยันหรือเจอ error
  const save = async () => {
    setError('');
    const bad = changed.find((i: any) => !(Number(draft[i.id]) > 0));
    if (bad) { setError(`ใบ ${bad.code}: จำนวนเบิกต้องมากกว่า 0`); return; }
    if (changed.length === 0) { onClose(); return; }
    if (changed.some((i: any) => Number(draft[i.id]) !== Number(i.quantity)) && whyError(why)) { setError(whyError(why)); return; }

    setSaving(true);
    const needConfirm: any[] = [];
    let savedAny = false;
    for (const i of changed) {
      const qty = Number(draft[i.id]);
      try { await issueApi.updateQuantity(i.id, qty, false, false, why); savedAny = true; }
      catch (e: any) {
        const d = e.response?.data;
        if (e.response?.status === 409 && d?.confirm_required) needConfirm.push({ ...i, newQty: qty, returnedTotal: d.returned_total });
        else { setError(`ใบ ${i.code}: ${d?.error || 'บันทึกไม่สำเร็จ'}`); if (savedAny) onSaved(); setSaving(false); return; }
      }
    }
    setSaving(false);
    if (savedAny) onSaved();
    if (needConfirm.length) setConfirmList(needConfirm); else onClose();
  };

  const confirmSave = async (adjustReturns: boolean) => {
    setSaving(true); setError('');
    for (const i of confirmList || []) {
      try { await issueApi.updateQuantity(i.id, i.newQty, true, adjustReturns, why); }
      catch (e: any) { setError(`ใบ ${i.code}: ${e.response?.data?.error || 'บันทึกไม่สำเร็จ'}`); setSaving(false); onSaved(); return; }
    }
    setSaving(false);
    onSaved(); onClose();
  };

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm bg-gray-50 rounded-xl px-3 py-2">
      <span><span className="font-mono text-xs text-gray-400 mr-1">{cell.memberCode}</span><b className="text-gray-800">{cell.memberName}</b></span>
      <span className="inline-flex items-center gap-1.5 text-gray-600">
        {cell.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: cell.color }} />}
        {cell.productName}
      </span>
      <span className="text-gray-400 text-xs">เบิกวันที่ {cell.date}</span>
    </div>
  );

  if (confirmList) {
    return (
      <Modal title="ยืนยันแก้จำนวนเบิกให้น้อยกว่าที่คืนไปแล้ว" onClose={onClose}>
        <div className="space-y-4">
          {header}
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800 space-y-2">
            {confirmList.map((i: any) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-blue-700">{i.code}</span>
                <span>คืนแล้ว <b>{i.returnedTotal}</b> → แก้จำนวนเบิกเป็น <b className="text-red-600">{i.newQty}</b></span>
              </div>
            ))}
          </div>
          {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}
          <div className="space-y-2">
            <button type="button" disabled={saving} onClick={() => confirmSave(true)}
              className="w-full text-left rounded-xl border-2 border-blue-300 bg-blue-50 hover:bg-blue-100 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-blue-800 text-sm">✅ แก้ยอดคืนให้ตรงกันด้วย (แนะนำ)</p>
              <p className="text-xs text-blue-700 mt-0.5">ตัดยอดรับคืนส่วนเกินออกให้เท่ากับจำนวนเบิกใหม่พอดี ไม่ต้องไปแก้ยอดคืนแยกอีกที (ตัดจากใบคืนล่าสุดก่อน)</p>
            </button>
            <button type="button" disabled={saving} onClick={() => confirmSave(false)}
              className="w-full text-left rounded-xl border border-gray-200 hover:bg-gray-50 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-gray-700 text-sm">แก้จำนวนเบิกอย่างเดียว ไม่แตะยอดคืน</p>
              <p className="text-xs text-gray-500 mt-0.5">ยอดรับคืนคงเดิม ใบเบิกนี้จะถือว่าคืนครบแล้ว ไม่มียอดค้างส่ง</p>
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setConfirmList(null)}>กลับไปแก้</button>
          </div>
          {saving && <p className="text-xs text-gray-400 text-right">กำลังบันทึก...</p>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="แก้ไขจำนวนเบิก" onClose={onClose}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(); }}>
        {header}

        <div className="border rounded-xl divide-y">
          {items.map((i: any, idx: number) => {
            const returned = returnedOf(i);
            const v = draft[i.id];
            const below = v !== '' && Number(v) < returned;
            return (
              <div key={i.id} className="px-3 py-2.5 space-y-1">
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-mono text-xs text-blue-600 font-semibold">{i.code}</div>
                    <div className="text-[11px] text-gray-400">
                      เดิม {Number(i.quantity).toLocaleString('th-TH')}
                      {returned > 0 && <> · คืนแล้ว <span className="text-emerald-600 font-medium">{returned.toLocaleString('th-TH')}</span></>}
                    </div>
                    <ReturnLogNote log={i.return_log} />
                    <QtyAdjustBadge issue={i} onClick={() => onOpenDetail(i.id)} />
                  </div>
                  <input ref={idx === 0 ? firstInput : undefined} type="number" inputMode="decimal" step="any" min="0.01"
                    className={`input !w-32 text-right text-base font-semibold tabular-nums ${below ? '!border-amber-400 !bg-amber-50' : ''}`}
                    value={v} onChange={e => setDraft(d => ({ ...d, [i.id]: e.target.value }))} />
                  <button type="button" title="ดูรายละเอียดใบเบิก" className="text-gray-400 hover:text-blue-600"
                    onClick={() => onOpenDetail(i.id)}><Eye size={16} /></button>
                </div>
                {below && (
                  <p className="text-[11px] text-amber-700 text-right">น้อยกว่าที่คืนไปแล้ว — จะถามยืนยันก่อนบันทึก</p>
                )}
              </div>
            );
          })}
        </div>

        {items.length > 1 && (
          <div className="flex justify-between text-sm px-1">
            <span className="text-gray-500">รวมช่องนี้</span>
            <span className="tabular-nums">
              {origTotal !== draftTotal && <span className="text-gray-400 line-through mr-2">{origTotal.toLocaleString('th-TH')}</span>}
              <b className="text-blue-700">{draftTotal.toLocaleString('th-TH')}</b>
            </span>
          </div>
        )}

        {changed.length > 0 && <QtyReasonPicker value={why} onChange={w => { setWhy(w); setError(''); }} />}

        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}

        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="btn-primary" disabled={saving || changed.length === 0}>
            {saving ? 'กำลังบันทึก...' : changed.length > 1 ? `บันทึก ${changed.length} ใบ` : 'บันทึก'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ── แก้ข้อมูล (จำนวน/วันที่) ของงานทุกชนิดของสมาชิกคนหนึ่งในวันเดียว — คลิกที่ชื่อในตารางสรุปรายวัน ──
   ต่างจาก QuickQtyEditor (แก้ทีละช่อง/ทีละชนิด) ตรงที่รวมทุกใบของคนนั้นในวันนั้นมาแก้พร้อมกันในกล่องเดียว
   และแก้ "วันที่" ได้ด้วย — เปลี่ยนวันที่ = ย้ายใบเบิกทุกใบในแถวนี้ไปวันใหม่พร้อมกันทั้งหมด (ใช้ PUT เต็มฟอร์ม
   เพราะ endpoint แก้เฉพาะจำนวนไม่รองรับวันที่) ส่วนแก้แค่จำนวนอย่างเดียวยังใช้ PATCH เดิม
   แก้ให้น้อยกว่าที่คืนไปแล้วได้เหมือนกัน — เซิร์ฟเวอร์ตอบ 409 ให้ถามยืนยันก่อน */
function QuickRowEditor({ row, members = [], onClose, onSaved, onOpenDetail }: {
  row: MatrixRow; members?: any[]; onClose: () => void; onSaved: () => void; onOpenDetail: (id: number) => void;
}) {
  // เรียงตามกลุ่มสีงาน (สีเดียวกันอยู่ติดกัน) — ลำดับเดียวกับคอลัมน์ในตารางสรุปรายวัน
  const items = useMemo(() => sortByColorGroup(row.items, (i: any) => i.product_name || '', (i: any) => i.color), [row.items]);
  const [date, setDate] = useState(row.date);
  const [draft, setDraft] = useState<Record<number, string>>(
    () => Object.fromEntries(items.map((i: any) => [i.id, String(i.quantity)])));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmList, setConfirmList] = useState<any[] | null>(null);
  const [why, setWhy] = useState<QtyWhy>(DEFAULT_WHY);
  const [transfer, setTransfer] = useState(false);

  const returnedOf = (i: any) => (Number(i.returned_good) || 0) + (Number(i.returned_defect) || 0) + (Number(i.returned_waste) || 0);
  const dateChanged = date !== row.date;
  // เปลี่ยนวันที่ = ต้องอัปเดตทุกใบ (แม้จำนวนไม่เปลี่ยน) เพราะต้องย้ายวันที่ของทุกใบไปพร้อมกัน
  const changed = items.filter((i: any) => dateChanged || (draft[i.id] !== '' && Number(draft[i.id]) !== Number(i.quantity)));
  const draftTotal = items.reduce((s: number, i: any) => s + (Number(draft[i.id]) || 0), 0);
  const origTotal = items.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);

  // ไม่แตะวันที่ -> ใช้ PATCH จำนวนอย่างเดียวเหมือน QuickQtyEditor · เปลี่ยนวันที่ -> ต้องใช้ PUT เต็มฟอร์ม
  // (คงฟิลด์อื่นของใบนั้นไว้ตามเดิมทั้งหมด แก้แค่วันที่กับจำนวน)
  const applyOne = (i: any, force: boolean, adjustReturns = false) => {
    const qty = Number(draft[i.id]);
    if (dateChanged) {
      return issueApi.update(i.id, {
        issued_at: date, due_date: i.due_date || '', member_id: i.member_id, product_id: i.product_id,
        quantity: qty, notes: i.notes || '', ...why, ...(force ? { force: true, adjust_returns: adjustReturns } : {}),
      });
    }
    return issueApi.updateQuantity(i.id, qty, force, adjustReturns, why);
  };

  const save = async () => {
    setError('');
    if (!date) { setError('กรุณาเลือกวันที่'); return; }
    const bad = changed.find((i: any) => !(Number(draft[i.id]) > 0));
    if (bad) { setError(`ใบ ${bad.code}: จำนวนเบิกต้องมากกว่า 0`); return; }
    if (changed.length === 0) { onClose(); return; }
    if (changed.some((i: any) => Number(draft[i.id]) !== Number(i.quantity)) && whyError(why)) { setError(whyError(why)); return; }

    setSaving(true);
    const needConfirm: any[] = [];
    let savedAny = false;
    for (const i of changed) {
      try { await applyOne(i, false); savedAny = true; }
      catch (e: any) {
        const d = e.response?.data;
        if (e.response?.status === 409 && d?.confirm_required) needConfirm.push({ ...i, newQty: Number(draft[i.id]), returnedTotal: d.returned_total });
        else { setError(`ใบ ${i.code}: ${d?.error || 'บันทึกไม่สำเร็จ'}`); if (savedAny) onSaved(); setSaving(false); return; }
      }
    }
    setSaving(false);
    if (savedAny) onSaved();
    if (needConfirm.length) setConfirmList(needConfirm); else onClose();
  };

  const confirmSave = async (adjustReturns: boolean) => {
    setSaving(true); setError('');
    for (const i of confirmList || []) {
      try { await applyOne(i, true, adjustReturns); }
      catch (e: any) { setError(`ใบ ${i.code}: ${e.response?.data?.error || 'บันทึกไม่สำเร็จ'}`); setSaving(false); onSaved(); return; }
    }
    setSaving(false);
    onSaved(); onClose();
  };

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm bg-gray-50 rounded-xl px-3 py-2.5">
      <span><span className="font-mono text-xs text-gray-400 mr-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b></span>
      <span className="text-gray-400 text-xs">{items.length} รายการ</span>
      <div className="flex items-center gap-1.5 ml-auto">
        <label className="text-xs text-gray-500">วันที่เบิก</label>
        <input type="date" className={`input !min-h-0 !py-1 !px-2 text-sm w-36 ${dateChanged ? '!border-blue-400 !bg-blue-50 font-semibold' : ''}`}
          value={date} onChange={e => setDate(e.target.value)} />
      </div>
    </div>
  );

  if (confirmList) {
    return (
      <Modal title="ยืนยันแก้จำนวนเบิกให้น้อยกว่าที่คืนไปแล้ว" onClose={onClose}>
        <div className="space-y-4">
          {header}
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800 space-y-2">
            {confirmList.map((i: any) => (
              <div key={i.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-blue-700">{i.code}</span>
                <span>{i.product_name} — คืนแล้ว <b>{i.returnedTotal}</b> → แก้จำนวนเบิกเป็น <b className="text-red-600">{i.newQty}</b></span>
              </div>
            ))}
          </div>
          {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}
          <div className="space-y-2">
            <button type="button" disabled={saving} onClick={() => confirmSave(true)}
              className="w-full text-left rounded-xl border-2 border-blue-300 bg-blue-50 hover:bg-blue-100 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-blue-800 text-sm">✅ แก้ยอดคืนให้ตรงกันด้วย (แนะนำ)</p>
              <p className="text-xs text-blue-700 mt-0.5">ตัดยอดรับคืนส่วนเกินออกให้เท่ากับจำนวนเบิกใหม่พอดี ไม่ต้องไปแก้ยอดคืนแยกอีกที (ตัดจากใบคืนล่าสุดก่อน)</p>
            </button>
            <button type="button" disabled={saving} onClick={() => confirmSave(false)}
              className="w-full text-left rounded-xl border border-gray-200 hover:bg-gray-50 p-3 transition disabled:opacity-60">
              <p className="font-semibold text-gray-700 text-sm">แก้จำนวนเบิกอย่างเดียว ไม่แตะยอดคืน</p>
              <p className="text-xs text-gray-500 mt-0.5">ยอดรับคืนคงเดิม ใบเบิกเหล่านี้จะถือว่าคืนครบแล้ว ไม่มียอดค้างส่ง</p>
            </button>
          </div>
          <div className="flex justify-end">
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => setConfirmList(null)}>กลับไปแก้</button>
          </div>
          {saving && <p className="text-xs text-gray-400 text-right">กำลังบันทึก...</p>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="แก้ไขงานที่เบิกวันนี้" onClose={onClose} wide>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save(); }}>
        {header}

        {dateChanged && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-xs text-blue-700">
            จะย้ายใบเบิกทั้ง {items.length} รายการนี้ จากวันที่ {row.date} ไปเป็นวันที่ {date}
          </div>
        )}

        <div className="border rounded-xl divide-y max-h-[50vh] overflow-y-auto">
          {items.map((i: any) => {
            const returned = returnedOf(i);
            const v = draft[i.id];
            const below = v !== '' && Number(v) < returned;
            return (
              <div key={i.id} className="px-3 py-2.5 space-y-1">
                <div className="flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      {i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}
                      <span className="font-medium text-gray-800 text-sm truncate">{i.product_name}</span>
                    </div>
                    <div className="text-[11px] text-gray-400">
                      <span className="font-mono text-blue-600">{i.code}</span> · เดิม {Number(i.quantity).toLocaleString('th-TH')}
                      {returned > 0 && <> · คืนแล้ว <span className="text-emerald-600 font-medium">{returned.toLocaleString('th-TH')}</span></>}
                    </div>
                    <ReturnLogNote log={i.return_log} />
                    <QtyAdjustBadge issue={i} onClick={() => onOpenDetail(i.id)} />
                  </div>
                  <input type="number" inputMode="decimal" step="any" min="0.01"
                    className={`input !w-28 text-right text-base font-semibold tabular-nums ${below ? '!border-amber-400 !bg-amber-50' : ''}`}
                    value={v} onChange={e => setDraft(d => ({ ...d, [i.id]: e.target.value }))} />
                  <button type="button" title="ดูรายละเอียดใบเบิก" className="text-gray-400 hover:text-blue-600"
                    onClick={() => onOpenDetail(i.id)}><Eye size={16} /></button>
                </div>
                {below && (
                  <p className="text-[11px] text-amber-700 text-right">น้อยกว่าที่คืนไปแล้ว — จะถามยืนยันก่อนบันทึก</p>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-between text-sm px-1">
          <span className="text-gray-500">รวมทั้งหมด</span>
          <span className="tabular-nums">
            {origTotal !== draftTotal && <span className="text-gray-400 line-through mr-2">{origTotal.toLocaleString('th-TH')}</span>}
            <b className="text-blue-700">{draftTotal.toLocaleString('th-TH')}</b>
          </span>
        </div>

        {items.some((i: any) => draft[i.id] !== '' && Number(draft[i.id]) !== Number(i.quantity)) && <QtyReasonPicker value={why} onChange={w => { setWhy(w); setError(''); }} />}

        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}

        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary mr-auto flex items-center gap-1.5" onClick={() => setTransfer(true)}
            title="สมาชิกส่งต่องานให้กัน — ย้ายงานที่ยังไม่คืนไปเป็นของอีกคน (ไม่กระทบยอดรับจากโรงงาน)">
            <ArrowRightLeft size={14} /> โอนงาน
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="btn-primary" disabled={saving || changed.length === 0}>
            {saving ? 'กำลังบันทึก...' : `บันทึก${changed.length > 0 ? ` (${changed.length} ใบ)` : ''}`}
          </button>
        </div>
      </form>
      {transfer && <TransferDialog row={row} members={members} onClose={() => setTransfer(false)} onDone={() => { onSaved(); onClose(); }} />}
    </Modal>
  );
}

/* ── รับคืนงานทั้งหมดของสมาชิกคนหนึ่งในวันเดียว — คลิกที่ยอดค้างส่ง (สีส้ม) ในตารางสรุปรายวัน ──
   รวมใบเบิกที่ยังค้างของคนนั้น "ทุกชนิดงาน" ที่เบิกวันนั้นมาคืนพร้อมกันในกล่องเดียว ไม่ต้องไปหน้า "รับคืนงาน" แยก
   ค่าเริ่มต้น = คืนครบทุกใบ ไม่มีงานเสีย · ช่องงานเสียโชว์ให้กรอกเลยทุกใบ (ไม่ต้องกด +)
   กรอก "คืนทั้งหมด" + งาน NG โรงงาน / NG โดยสมาชิก / NG ดึงเชือก / งานแก้ไข → งานดีคำนวณให้เอง
   (งานแก้ไขเป็นส่วนหนึ่งของงานดี ส่งโรงงานได้ แต่หักค่าแรงตาม % ในหน้าตั้งค่า)
   ใช้ remainOf สูตรเดียวกับที่ IssueMatrix ใช้ตัดสินว่าจะโชว์ปุ่มนี้ไหม (ผลรวม good+defect+waste ไม่รวม lost —
   สอดคล้องกับยอด "ค้างส่ง" ที่เห็นในตาราง ตัวเลขจะได้ตรงกัน) */
function QuickReturnModal({ row, onClose, onSaved }: { row: MatrixRow; onClose: () => void; onSaved: () => void }) {
  const remainOf = (i: any) => i.quantity - (Number(i.returned_good) || 0) - (Number(i.returned_defect) || 0) - (Number(i.returned_waste) || 0);
  // เรียงตามกลุ่มสีงาน (ขาวติดขาว เขียวติดเขียว) — ลำดับเดียวกับคอลัมน์ในตารางสรุปรายวัน
  const outstanding = useMemo(() => sortByColorGroup(row.items.filter((i: any) => remainOf(i) > 0.0001),
    (i: any) => i.product_name || '', (i: any) => i.color), [row.items]);

  // วันที่คืน = วันที่ทำรายการรับคืน (วันนี้ตามเวลาเครื่อง) ไม่ใช่วันที่เบิก — แก้เองได้ถ้ารับคืนย้อนหลัง
  const [returnedAt, setReturnedAt] = useState(() => new Intl.DateTimeFormat('en-CA').format(new Date()));
  // on = ติ๊กเลือกคืนรายการนี้ (ค่าเริ่มต้นเลือกทุกรายการ) · total = จำนวนที่คืนมาทั้งหมด แก้ได้เผื่อคืนไม่ครบ
  const [lines, setLines] = useState<Record<number, any>>(() => Object.fromEntries(
    outstanding.map((i: any) => [i.id, { on: true, total: remainOf(i), ng_factory: '', ng_cut: '', ng_rope: '', rework_qty: '', uncut_qty: '', ng_note: '' }])
  ));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { gate, dialog } = useNgGate();   // เตือน "NG ครั้งที่" + ค่าปรับ ก่อนยืนยัน
  // ยอดคืนไม่เท่ายอดค้าง -> ถามก่อนว่า "คืนบางส่วน" หรือ "เบิกไปจริงเท่านี้" (แก้ยอดเบิก + ยอดรับจริงของล็อต)
  const [mismatch, setMismatch] = useState<{ items: any[]; lots: Record<number, string | null>; resolve: (v: Record<number, boolean> | null) => void } | null>(null);

  const updateLine = (id: number, field: string, val: any) => setLines(l => ({ ...l, [id]: { ...l[id], [field]: val } }));
  const toggleOn = (id: number, on: boolean) => setLines(l => ({ ...l, [id]: { ...l[id], on } }));
  const setAllOn = (on: boolean) => setLines(l => Object.fromEntries(Object.entries(l).map(([k, v]: any) => [k, { ...v, on }])));
  // กรอกจำนวนคืน "เป็นชุด" ครั้งเดียว -> เติมให้ทุกรายการที่ติ๊กไว้ทันที (1 ชุด = 1 เส้นต่อชนิดงาน จึงเท่ากันทุกรายการ)
  const [bulk, setBulk] = useState('');
  const applyBulk = (v: string) => {
    setBulk(v);
    if (v === '' || !isFinite(Number(v))) return;
    setLines(l => Object.fromEntries(Object.entries(l).map(([k, x]: any) => [k, x.on ? { ...x, total: v } : x])));
  };
  const resetFull = () => {
    setBulk('');
    setLines(l => Object.fromEntries(outstanding.map((i: any) => [i.id, lines[i.id]?.on ? { ...l[i.id], total: remainOf(i) } : l[i.id]])));
  };
  const n = (v: any) => parseFloat(v) || 0;
  const lineTotal = (l: any) => n(l.total);
  const ngOf = (l: any) => n(l.ng_factory) + n(l.ng_cut) + n(l.ng_rope);
  // งานดีทั้งหมด (รวมงานแก้ไข) = คืนทั้งหมด − งานเสีย − ที่ยังไม่ได้ตัด
  const goodOf = (l: any) => lineTotal(l) - ngOf(l) - n(l.uncut_qty);
  // ช่องงานเสีย — ลำดับ/ชื่อตามที่หน้างานใช้ + คำใบ้สั้นๆ ว่าคิดเงินยังไง
  const NG_FIELDS = [
    ['ng_factory', 'NG โรงงาน', 'ไม่ปรับ'],
    ['ng_cut', 'NG โดยสมาชิก', 'มีค่าปรับ'],
    ['ng_rope', 'NG ดึงเชือก', 'มีค่าปรับ'],
    ['rework_qty', 'งานแก้ไข', 'หักค่าแรง %'],
    ['uncut_qty', 'ไม่ได้ตัด', 'ไม่จ่ายค่าแรง'],
  ] as const;

  const save = async () => {
    // 1) คืนไม่เท่ายอดค้าง -> ถามยืนยันรายใบ (ขาด: คืนบางส่วน/แก้ยอดเบิก · เกิน: แก้ยอดเบิก)
    let adjust: Record<number, boolean> = {};
    const off = picked.filter((i: any) => Math.abs(lineTotal(lines[i.id]) - remainOf(i)) > 0.0001);
    if (off.length) {
      let lots: Record<number, string | null> = {};
      try { lots = await returnApi.issueLots(off.map((i: any) => i.id)); } catch { /* ไม่รู้ล็อตก็ยังถามได้ */ }
      const choice = await new Promise<Record<number, boolean> | null>(resolve => setMismatch({ items: off, lots, resolve }));
      setMismatch(null);
      if (!choice) return;
      adjust = choice;
    }
    const payload = picked.map((i: any) => {
      const l = lines[i.id];
      return { issue_id: i.id, good_qty: goodOf(l), ng_cut: n(l.ng_cut), ng_factory: n(l.ng_factory), ng_rope: n(l.ng_rope), rework_qty: n(l.rework_qty), waste_qty: 0, lost_qty: 0,
        uncut_qty: n(l.uncut_qty), ng_note: n(l.ng_cut) > 0 ? String(l.ng_note || '').trim() : '',
        adjust_issue: adjust[i.id] === true };
    });
    // 2) มี NG -> เตือน "NG ครั้งที่" + ค่าปรับ
    if (!(await gate({ returned_at: returnedAt, lines: payload }))) return;
    setSaving(true); setError('');
    try {
      const res = await returnApi.createBatch({ returned_at: returnedAt, lines: payload });
      const problems = [
        ...((res.warnings || []) as any[]).map((w: any) => `${w.code}: ${w.warning}`),
        ...((res.failed || []) as any[]).map((f: any) => `${f.code || f.issue_id}: ${f.error}`),
      ];
      onSaved();
      if (problems.length) setError(problems.join('\n'));
      else onClose();
    } catch (e: any) {
      setError(e.response?.data?.error || 'เกิดข้อผิดพลาด');
    } finally {
      setSaving(false);
    }
  };

  const header = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm bg-gray-50 rounded-xl px-3 py-2.5">
      <span><span className="font-mono text-xs text-gray-400 mr-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b></span>
      <span className="text-gray-400 text-xs">เบิกวันที่ {row.date} · ค้างส่ง {outstanding.length} รายการ</span>
      <div className="flex items-center gap-1.5 ml-auto">
        <label className="text-xs text-gray-500">วันที่คืน</label>
        <input type="date" className="input !min-h-0 !py-1 !px-2 text-sm w-36" value={returnedAt} onChange={e => setReturnedAt(e.target.value)} />
      </div>
    </div>
  );

  if (outstanding.length === 0) {
    // กันไว้เผื่อข้อมูลเปลี่ยนไปแล้วระหว่างที่ยังไม่ได้ปิดกล่อง (เช่นคืนไปจากที่อื่นพอดี) — ไม่ควรเกิดในการใช้งานปกติ
    return (
      <Modal title="รับคืนงาน" onClose={onClose}>
        <div className="space-y-4">
          {header}
          <p className="text-sm text-gray-500 text-center py-4">ไม่มีงานค้างส่งแล้ว</p>
          <div className="flex justify-end"><button type="button" className="btn-secondary" onClick={onClose}>ปิด</button></div>
        </div>
      </Modal>
    );
  }

  const picked = outstanding.filter((i: any) => lines[i.id]?.on && lineTotal(lines[i.id]) > 0.0001);
  const grandTotal = picked.reduce((s: number, i: any) => s + lineTotal(lines[i.id]), 0);
  // คืนมากกว่ายอดค้าง = มัดที่ได้ไปมีมากกว่าที่เบิก -> ไม่บล็อก แต่ตอนกดบันทึกจะถามยืนยันแก้ยอดเบิก
  const overLines = picked.filter((i: any) => lineTotal(lines[i.id]) > remainOf(i) + 0.0001);
  // งานเสียรวมเกินจำนวนที่คืน หรืองานแก้ไขเกินงานดี = กรอกผิด
  const badLines = picked.filter((i: any) => goodOf(lines[i.id]) < -0.0001 || n(lines[i.id].rework_qty) > goodOf(lines[i.id]) + 0.0001);

  return (
    <Modal title="รับคืนงาน" onClose={onClose} wide>
      <div className="space-y-4">
        {header}

        {outstanding.length > 1 && (
          <div className="flex items-center gap-3 text-xs text-gray-500 px-1 -mb-1">
            <span>เลือกรายการที่จะคืน</span>
            <button type="button" className="text-blue-600 hover:underline" onClick={() => setAllOn(true)}>เลือกทั้งหมด</button>
            <button type="button" className="text-gray-500 hover:underline" onClick={() => setAllOn(false)}>ไม่เลือกเลย</button>
          </div>
        )}
        {outstanding.length > 1 && (
          // กรอกครั้งเดียว เติมให้ทุกรายการที่ติ๊กอยู่ — แก้รายตัวต่อได้ (เช่นตัวที่คืนไม่เท่ากัน หรือมี NG)
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-blue-200 bg-blue-50/60 px-3 py-2">
            <label htmlFor="bulk-return" className="text-sm font-medium text-blue-900">คืนเป็นชุด</label>
            <input id="bulk-return" type="number" min="0" step="1" inputMode="numeric" placeholder="เช่น 500"
              className="input !min-h-[36px] !py-1 !px-2 w-28 text-right font-semibold"
              value={bulk} onChange={e => applyBulk(e.target.value)} />
            <span className="text-sm text-blue-900/80">เส้นต่อรายการ</span>
            <button type="button" className="text-xs text-blue-700 hover:underline ml-auto" onClick={resetFull}>คืนครบทุกรายการ</button>
            <p className="basis-full text-[11px] text-blue-900/60 leading-snug">
              พิมพ์ครั้งเดียว ระบบเติมช่อง "คืนทั้งหมด" ให้ทุกรายการที่ติ๊กไว้ · 1 ชุด = 1 เส้นต่อชนิดงาน จึงเท่ากันทุกรายการ · แก้ทีละรายการต่อได้
            </p>
          </div>
        )}

        <div className="border rounded-xl divide-y max-h-[55vh] overflow-y-auto">
          {outstanding.map((i: any) => {
            const l = lines[i.id];
            const rem = remainOf(i);
            return (
              <div key={i.id} className={`px-3 py-2.5 space-y-2 ${l.on ? '' : 'bg-gray-50/70'}`}>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input type="checkbox" className="w-4 h-4 shrink-0" checked={!!l.on} onChange={e => toggleOn(i.id, e.target.checked)} />
                    <span className={`flex items-center gap-1.5 text-sm font-medium ${l.on ? 'text-gray-800' : 'text-gray-400'}`}>
                      {i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}
                      {i.product_name}
                      <span className="text-[11px] font-mono text-blue-600 font-normal">{i.code}</span>
                    </span>
                  </label>
                  <span className="text-xs text-gray-400">ค้าง {rem.toLocaleString('th-TH')} {i.unit}</span>
                </div>
                {!l.on ? (
                  <div className="text-xs text-gray-400 pl-6">ไม่คืนรายการนี้ (ยังค้างไว้เหมือนเดิม)</div>
                ) : (
                  <div className="space-y-2 pl-6">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm text-gray-600">คืนทั้งหมด</span>
                      <input type="number" step="0.01" min="0" max={rem} className="input !min-h-[34px] !py-1 !px-2 text-sm w-28 text-right font-semibold"
                        value={l.total} onChange={e => updateLine(i.id, 'total', e.target.value)} />
                      <span className="text-sm text-gray-500">{i.unit}</span>
                      {lineTotal(l) !== rem && (
                        <button type="button" onClick={() => updateLine(i.id, 'total', rem)}
                          className="text-[11px] text-blue-600 hover:underline">คืนครบ {rem.toLocaleString('th-TH')}</button>
                      )}
                      {lineTotal(l) < rem - 0.0001 && (
                        <span className="text-[11px] text-amber-600">ค้างต่ออีก {(rem - lineTotal(l)).toLocaleString('th-TH')}</span>
                      )}
                      {lineTotal(l) > rem + 0.0001 && <span className="text-[11px] text-sky-700">เกินยอดเบิก {(lineTotal(l) - rem).toLocaleString('th-TH')} (จะถามยืนยันแก้ยอดเบิก)</span>}
                    </div>
                    {/* หัวช่อง 2 บรรทัดคงที่ (ชื่อ / คำใบ้) ทุกช่องสูงเท่ากัน ไม่ตัดคำครึ่งๆ */}
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-x-2 gap-y-2">
                      {NG_FIELDS.map(([f, label, hint]) => (
                        <label key={f} className="block min-w-0">
                          <span className="block text-[11px] font-medium text-gray-700 leading-4 whitespace-nowrap overflow-hidden text-ellipsis">{label}</span>
                          <span className="block text-[10px] text-gray-400 leading-4 whitespace-nowrap overflow-hidden text-ellipsis">{hint}</span>
                          <input type="number" step="0.01" min="0" placeholder="0" aria-label={label}
                            className={`input !min-h-0 !h-9 !py-0 !px-2 mt-0.5 text-sm text-right tabular-nums ${n(l[f]) > 0 ? (f === 'rework_qty' ? '!border-amber-300 bg-amber-50' : f === 'uncut_qty' ? '!border-slate-400 bg-slate-100' : '!border-rose-300 bg-rose-50') : ''}`}
                            value={l[f]} onChange={e => updateLine(i.id, f, e.target.value)} />
                        </label>
                      ))}
                    </div>
                    {n(l.ng_cut) > 0 && (
                      // รายละเอียด NG โดยสมาชิก — ขึ้นในใบเสร็จค่าแรงรายคน (บรรทัด NG ครั้งที่)
                      <input type="text" maxLength={120} aria-label="รายละเอียด NG โดยสมาชิก"
                        className="input !min-h-[34px] !py-1 !px-2 text-sm !border-rose-200"
                        placeholder="รายละเอียด NG โดยสมาชิก เช่น ตัดโดนสายไฟเส้นแดง, ปอกลึกเกิน"
                        value={l.ng_note} onChange={e => updateLine(i.id, 'ng_note', e.target.value)} />
                    )}
                    <div className="text-[11px]">
                      {goodOf(l) < -0.0001 ? (
                        <span className="text-rose-600">งานเสีย + ไม่ได้ตัด รวม {(ngOf(l) + n(l.uncut_qty)).toLocaleString('th-TH')} มากกว่าจำนวนที่คืน</span>
                      ) : n(l.rework_qty) > goodOf(l) + 0.0001 ? (
                        <span className="text-rose-600">งานแก้ไขมากกว่างานดี ({goodOf(l).toLocaleString('th-TH')})</span>
                      ) : (
                        <span className="text-gray-500">
                          งานดี <b className="text-green-700">{goodOf(l).toLocaleString('th-TH')}</b>
                          {n(l.rework_qty) > 0 && <> (ในนั้นงานแก้ไข <b className="text-amber-700">{n(l.rework_qty).toLocaleString('th-TH')}</b>)</>}
                          {ngOf(l) > 0 && <> · งานเสีย <b className="text-rose-600">{ngOf(l).toLocaleString('th-TH')}</b></>}
                          {n(l.uncut_qty) > 0 && <> · ไม่ได้ตัด <b className="text-slate-700">{n(l.uncut_qty).toLocaleString('th-TH')}</b> (ไม่จ่ายค่าแรง · กลับเป็นของรอเบิก)</>}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-between text-sm px-1">
          <span className="text-gray-500">รวมรับคืน {picked.length} รายการ</span>
          <b className="text-blue-700 tabular-nums">{grandTotal.toLocaleString('th-TH')}</b>
        </div>
        {overLines.length > 0 && (
          <div className="text-xs text-sky-700 px-1">มีรายการที่คืนเกินยอดเบิก — กดรับคืนแล้วระบบจะถามยืนยันแก้ยอดเบิกให้</div>
        )}
        {badLines.length > 0 && (
          <div className="text-xs text-rose-600 px-1">มีรายการที่งานเสีย/งานแก้ไขไม่ตรงกับจำนวนที่คืน — แก้ก่อนบันทึก</div>
        )}

        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}

        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary flex items-center gap-1.5"
            disabled={saving || picked.length === 0 || badLines.length > 0} onClick={save}>
            {saving ? <><Loader2 size={14} className="animate-spin" /> กำลังบันทึก...</> : <><RotateCcw size={14} /> รับคืน {picked.length} รายการ</>}
          </button>
        </div>
      </div>
      {dialog}
      {mismatch && (
        <QtyMismatchDialog items={mismatch.items} lots={mismatch.lots} remainOf={remainOf} totalOf={(i: any) => lineTotal(lines[i.id])}
          onCancel={() => mismatch.resolve(null)} onConfirm={v => mismatch.resolve(v)} />
      )}
    </Modal>
  );
}

/* ประวัติการคืนของใบเบิก — โชว์เฉพาะเมื่อแบ่งคืนตั้งแต่ 2 ครั้ง (วันที่ · จำนวน · รอบค่าแรงที่จ่าย)
   คืนคร่อมวัน Cut-off: แต่ละครั้งจ่ายค่าแรงในรอบของวันที่คืนครั้งนั้น */
function ReturnLogNote({ log }: { log?: string | null }) {
  const list = parseReturnLog(log);
  if (list.length < 2) return null;
  const split = new Set(list.map(e => e.cycle).filter(Boolean)).size > 1;
  return (
    <div className={`text-[11px] mt-0.5 ${split ? 'text-violet-700' : 'text-gray-500'}`}>
      แบ่งคืน {list.length} ครั้ง: {list.map((e, k) => (
        <span key={k}>{k > 0 && ' · '}{shortLot(e.date)} <b className="font-semibold">{e.qty.toLocaleString('th-TH')}</b>{split && <> ({cycleLabel(e.cycle)})</>}</span>
      ))}
      {split && <span className="text-violet-500"> — ค่าแรงแยกจ่ายตามรอบ</span>}
    </div>
  );
}

/* ── ยืนยันเมื่อยอดคืนไม่เท่ายอดที่เบิก — เลือกครั้งเดียวใช้กับทุกรายการ ──
   A) คืนบางส่วน: รายการที่คืนขาด ยังค้างส่งส่วนที่เหลือ (ยอดเบิกคงเดิม) · รายการที่คืนเกินจะแก้ยอดเบิกให้เอง (คืนเกินเบิกไม่ได้)
   B) เบิกไปจริงเท่าที่คืน: ทุกรายการแก้ยอดเบิก = ที่คืนแล้วก่อนหน้า + ที่คืนครั้งนี้
      และส่วนต่างไปบวก/ลบ "ยอดรับจริง" ของล็อตโรงงานที่ใบนั้นเบิกมา (ยอดตามใบส่งของไม่แตะ — ดู returns.ts adjustIssueToReturned)
   ถ้าทุกรายการคืนเกิน มีทางเดียว (B) จึงเลือกให้ ไม่ต้องกดเลือก */
function QtyMismatchDialog({ items, lots, remainOf, totalOf, onCancel, onConfirm }: {
  items: any[]; lots: Record<number, string | null>; remainOf: (i: any) => number; totalOf: (i: any) => number;
  onCancel: () => void; onConfirm: (adjust: Record<number, boolean>) => void;
}) {
  const fmt = (v: number) => Number(v || 0).toLocaleString('th-TH');
  const thDate = (d?: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : '';
  const shorts = items.filter((i: any) => totalOf(i) < remainOf(i));
  const overs = items.filter((i: any) => totalOf(i) > remainOf(i));
  const [mode, setMode] = useState<'partial' | 'adjust' | null>(shorts.length === 0 ? 'adjust' : null);

  // รายการไหนจะถูกแก้ยอดเบิกตามตัวเลือกที่เลือก
  const adjusts = (i: any) => mode === 'adjust' || (mode === 'partial' && totalOf(i) > remainOf(i));
  const opt = (v: 'partial' | 'adjust', title: React.ReactNode, sub: React.ReactNode) => (
    <label className={`flex gap-2.5 rounded-xl border px-3.5 py-3 cursor-pointer ${mode === v ? 'border-blue-400 bg-blue-50' : 'border-gray-200 hover:bg-gray-50'}`}>
      <input type="radio" name="qty-mm-mode" className="mt-1 shrink-0" checked={mode === v} onChange={() => setMode(v)} />
      <span className="text-sm"><span className="font-semibold text-gray-800">{title}</span><span className="block text-xs text-gray-500 mt-0.5">{sub}</span></span>
    </label>
  );
  return (
    <div className="fixed inset-0 z-[70] bg-black/50 flex items-center justify-center p-4" onClick={onCancel}>
      <div role="alertdialog" aria-labelledby="qty-mm-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b bg-sky-50">
          <h3 id="qty-mm-title" className="font-bold text-sky-900 text-lg">ยอดคืนไม่เท่ากับยอดที่เบิก</h3>
          <p className="text-xs text-sky-800/80 mt-0.5">
            {shorts.length > 0 && <>คืนขาด {shorts.length} รายการ</>}{shorts.length > 0 && overs.length > 0 && ' · '}{overs.length > 0 && <>คืนเกิน {overs.length} รายการ</>} — เลือกครั้งเดียวใช้กับทุกรายการ
          </p>
        </div>
        <div className="overflow-y-auto p-4 space-y-3">
          <div className="space-y-2">
            {shorts.length > 0 && opt('partial', 'คืนบางส่วน — ที่ขาดมาคืนทีหลัง',
              <>ยอดเบิกคงเดิม รายการที่คืนขาดยังค้างส่ง{overs.length > 0 && <> · รายการที่คืนเกิน ({overs.length}) ระบบแก้ยอดเบิกให้เอง</>}</>)}
            {opt('adjust', 'เบิกไปจริงเท่าที่คืน — แก้ยอดเบิกอัตโนมัติ',
              <>แก้ยอดเบิกทุกรายการให้เท่ากับที่คืน และปรับ "ยอดรับจริง" ของล็อตโรงงานที่ใบนั้นเบิกมาให้ตรงกัน</>)}
          </div>
          <div className="border rounded-xl divide-y">
            <div className="px-3 py-1.5 text-[11px] font-medium text-gray-500 bg-gray-50 rounded-t-xl">ผลที่จะเกิดกับแต่ละรายการ</div>
            {items.map((i: any) => {
              const rem = remainOf(i), tot = totalOf(i), diff = tot - rem;
              const before = (Number(i.quantity) || 0) - rem;
              const newQty = before + tot;
              const lot = lots[i.id];
              return (
                <div key={i.id} className="px-3 py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 min-w-0">
                      {i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}
                      <b className="text-gray-800 truncate">{i.product_name}</b>
                    </span>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${diff < 0 ? 'bg-amber-100 text-amber-800' : 'bg-sky-100 text-sky-800'}`}>
                      {diff < 0 ? `ขาด ${fmt(-diff)}` : `เกิน ${fmt(diff)}`}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500 mt-0.5">
                    เบิก {fmt(i.quantity)}{before > 0 && <> · คืนแล้ว {fmt(before)}</>} · คืนครั้งนี้ <b className="text-gray-800">{fmt(tot)}</b>
                    {mode && (adjusts(i)
                      ? <span className="text-blue-700"> → ยอดเบิก {fmt(i.quantity)} → <b>{fmt(newQty)}</b>{lot ? <> · ล็อต {thDate(lot)} {diff > 0 ? `+${fmt(diff)}` : `−${fmt(-diff)}`}</> : <> · ไม่พบล็อตโรงงาน แก้เฉพาะยอดเบิก</>}</span>
                      : <span className="text-amber-700"> → ยังค้างส่งอีก <b>{fmt(-diff)}</b> ยอดเบิกคงเดิม</span>)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="border-t px-5 py-3 flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onCancel}>กลับไปแก้ไข</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={!mode}
            onClick={() => onConfirm(Object.fromEntries(items.map((i: any) => [i.id, adjusts(i)])))}>
            {mode ? 'ยืนยันรับคืน' : 'เลือกก่อนยืนยัน'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── ลบใบเบิกของคนนี้ที่เบิกวันนี้ (เลือกได้ทีละรายการ) ──
   กดถังขยะหน้าชื่อในตารางสรุปรายวัน → ติ๊กเลือกเฉพาะรายการที่จะลบ (ค่าเริ่มต้นยังไม่เลือก กันลบพลาด)
   มี "เลือกทั้งหมด" ให้กดทีเดียวถ้าจะลบทั้งบรรทัด
   ใบที่มีรายการรับคืนผูกอยู่ จะลบรายการรับคืนนั้นไปด้วย (เตือนไว้ชัดๆ เฉพาะเมื่อเลือกใบแบบนั้น) */
function DeleteRowDialog({ row, onClose, onDone }: { row: MatrixRow; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const all = sortByColorGroup(row.items, (i: any) => i.product_name || '', (i: any) => i.color);   // สีเดียวกันอยู่ติดกัน
  // มีใบเดียว = ติ๊กให้เลย (ไม่มีอะไรให้เลือก) · หลายใบ = เริ่มจากยังไม่ติ๊ก ให้เลือกเองว่าจะลบใบไหน
  const [picked, setPicked] = useState<Record<number, boolean>>(() => all.length === 1 ? { [all[0].id]: true } : {});
  const items = all.filter((i: any) => picked[i.id]);
  const returnedOf = (i: any) => (Number(i.returned_good) || 0) + (Number(i.returned_defect) || 0) + (Number(i.returned_waste) || 0);
  const withReturns = items.filter((i: any) => returnedOf(i) > 0);
  const total = items.reduce((s: number, i: any) => s + (Number(i.quantity) || 0), 0);
  const allOn = all.length > 0 && all.every((i: any) => picked[i.id]);

  const doDelete = async () => {
    if (items.length === 0) return;
    setBusy(true); setError('');
    const failed: string[] = [];
    for (const i of items) {
      try { await issueApi.delete(i.id, true); }
      catch (e: any) { failed.push(`${i.code}: ${e?.response?.data?.error || 'ลบไม่สำเร็จ'}`); }
    }
    setBusy(false);
    onDone();
    if (failed.length) setError(failed.join('\n'));
    else onClose();
  };

  return (
    <Modal title="ลบใบเบิก" onClose={onClose}>
      <div className="space-y-3">
        <div className="text-sm bg-gray-50 rounded-xl px-3 py-2.5">
          <span className="font-mono text-xs text-gray-400 mr-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b>
          <span className="text-gray-400 text-xs ml-2">เบิกวันที่ {row.date}</span>
        </div>
        {all.length > 1 && (
          <div className="flex items-center gap-3 text-xs text-gray-500 px-1">
            <span>ติ๊กเลือกรายการที่จะลบ</span>
            <button type="button" className="text-blue-600 hover:underline"
              onClick={() => setPicked(allOn ? {} : Object.fromEntries(all.map((i: any) => [i.id, true])))}>
              {allOn ? 'ไม่เลือกเลย' : 'เลือกทั้งหมด'}
            </button>
          </div>
        )}
        <div className="border rounded-xl divide-y">
          {all.map((i: any) => (
            <label key={i.id} className={`flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer ${picked[i.id] ? 'bg-red-50/60' : 'hover:bg-gray-50'}`}>
              <input type="checkbox" className="w-4 h-4 shrink-0" checked={!!picked[i.id]}
                onChange={e => setPicked(p => ({ ...p, [i.id]: e.target.checked }))} />
              <span className="flex-1 flex items-center gap-1.5 min-w-0">
                {i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}
                <span className={picked[i.id] ? 'text-gray-800' : 'text-gray-600'}>{i.product_name}</span>
                <span className="text-[11px] font-mono text-blue-600">{i.code}</span>
              </span>
              <span className="tabular-nums text-gray-700 shrink-0">
                {Number(i.quantity).toLocaleString('th-TH')} {i.unit}
                {returnedOf(i) > 0 && <span className="text-[11px] text-rose-600 ml-1.5">(คืนแล้ว {returnedOf(i).toLocaleString('th-TH')})</span>}
              </span>
            </label>
          ))}
        </div>
        <p className="text-sm text-gray-600">
          {items.length > 0
            ? <>จะลบ <b>{items.length}</b> ใบ รวม <b>{total.toLocaleString('th-TH')}</b> เส้น{items.length < all.length && <span className="text-gray-400"> · ที่เหลือ {all.length - items.length} ใบไม่ถูกแตะ</span>}</>
            : <span className="text-gray-400">ยังไม่ได้เลือกรายการ</span>}
        </p>
        {withReturns.length > 0 && (
          <div className="text-sm bg-rose-50 border border-rose-200 text-rose-700 rounded-xl px-3 py-2">
            ⚠ มี {withReturns.length} ใบที่รับคืนไปแล้ว — รายการรับคืนของใบเหล่านั้นจะถูกลบไปด้วย (ค่าแรงของงานที่คืนแล้วจะหายไป)
          </div>
        )}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-danger flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl px-4 py-2 font-medium disabled:opacity-40"
            disabled={busy || items.length === 0} onClick={doDelete}>
            {busy ? <><Loader2 size={14} className="animate-spin" /> กำลังลบ...</> : <><Trash2 size={14} /> ลบ {items.length} ใบ</>}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ── Undo การรับคืน ของคนนี้ที่เบิกวันนี้ ──
   ดึงรายการรับคืนทุกรายการของใบเบิกในบรรทัดนี้มาให้เห็นก่อน ติ๊กเลือกได้ว่าจะยกเลิกอันไหน
   (ค่าเริ่มต้นเลือกทั้งหมด = กลับไปเป็นค้างส่งเหมือนตอนยังไม่ได้รับคืน)
   รายการที่อยู่ในรอบค่าแรงเดือนก่อน (อาจจ่ายเงินไปแล้ว) จะเตือนไว้ ไม่บล็อก */
function UndoReturnDialog({ row, onClose, onDone }: { row: MatrixRow; onClose: () => void; onDone: () => void }) {
  const [rets, setRets] = useState<any[] | null>(null);
  const [picked, setPicked] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const thisMonth = new Intl.DateTimeFormat('en-CA').format(new Date()).slice(0, 7);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const details = await Promise.all(row.items.map((i: any) => issueApi.get(i.id)));
        const list = details.flatMap((d: any) => (d.returns || []).map((r: any) => ({ ...r, product_name: d.product_name, unit: d.unit, issue_code: d.code })));
        list.sort((a: any, b: any) => String(b.returned_at).localeCompare(String(a.returned_at)) || b.id - a.id);
        if (!alive) return;
        setRets(list);
        setPicked(Object.fromEntries(list.map((r: any) => [r.id, true])));
      } catch (e: any) {
        if (alive) { setRets([]); setError(e?.response?.data?.error || 'โหลดรายการรับคืนไม่สำเร็จ'); }
      }
    })();
    return () => { alive = false; };
  }, [row]);

  const chosen = (rets || []).filter((r: any) => picked[r.id]);
  const qtyOf = (r: any) => r.kind === 'late_ng'
    ? (Number(r.ng_cut) || 0) + (Number(r.ng_rope) || 0) + (Number(r.uncut_qty) || 0)
    : (Number(r.good_qty) || 0) + (Number(r.defect_qty) || 0) + (Number(r.waste_qty) || 0) + (Number(r.lost_qty) || 0);
  const oldCycle = chosen.filter((r: any) => r.pay_cycle && r.pay_cycle < thisMonth);

  const doUndo = async () => {
    setBusy(true); setError('');
    const failed: string[] = [];
    for (const r of chosen) {
      try { await returnApi.delete(r.id); }
      catch (e: any) { failed.push(`${r.code}: ${e?.response?.data?.error || 'ยกเลิกไม่สำเร็จ'}`); }
    }
    setBusy(false);
    onDone();
    if (failed.length) setError(failed.join('\n'));
    else onClose();
  };

  return (
    <Modal title="Undo — ยกเลิกการรับคืน" onClose={onClose}>
      <div className="space-y-3">
        <div className="text-sm bg-gray-50 rounded-xl px-3 py-2.5">
          <span className="font-mono text-xs text-gray-400 mr-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b>
          <span className="text-gray-400 text-xs ml-2">เบิกวันที่ {row.date}</span>
        </div>
        {rets === null ? (
          <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> กำลังโหลดรายการรับคืน...</p>
        ) : rets.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-3">ไม่มีรายการรับคืนให้ยกเลิก</p>
        ) : (
          <>
            <p className="text-xs text-gray-500">เลือกรายการรับคืนที่จะยกเลิก — งานส่วนนั้นจะกลับไปเป็น "ค้างส่ง" เหมือนเดิม</p>
            <div className="border rounded-xl divide-y max-h-[45vh] overflow-y-auto">
              {rets.map((r: any) => (
                <label key={r.id} className={`flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer ${picked[r.id] ? '' : 'bg-gray-50/70 text-gray-400'}`}>
                  <input type="checkbox" className="w-4 h-4" checked={!!picked[r.id]}
                    onChange={e => setPicked(p => ({ ...p, [r.id]: e.target.checked }))} />
                  <span className="flex-1 min-w-0">
                    <span className="font-medium">{r.product_name}</span>
                    <span className="text-[11px] font-mono text-blue-600 ml-1.5">{r.code}</span>
                    {r.kind === 'late_ng' && <span className="ml-1.5 text-[10px] font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded px-1">NG แจ้งภายหลัง</span>}
                    <span className="block text-[11px] text-gray-400">
                      {r.kind === 'late_ng' ? 'โรงงานแจ้งวันที่' : 'คืนวันที่'} {r.returned_at}{r.pay_cycle ? ` · รอบค่าแรง ${r.pay_cycle}` : ''}
                      {Number(r.ng_factory) > 0 && ` · NG โรงงาน ${r.ng_factory}`}{Number(r.ng_cut) > 0 && ` · NG โดยสมาชิก ${r.ng_cut}${r.ng_note ? ` (${r.ng_note})` : ''}`}
                      {Number(r.uncut_qty) > 0 && ` · ไม่ได้ตัด ${r.uncut_qty}`}
                      {Number(r.ng_rope) > 0 && ` · NG ดึงเชือก ${r.ng_rope}`}{Number(r.rework_qty) > 0 && ` · งานแก้ไข ${r.rework_qty}`}
                    </span>
                  </span>
                  <span className="tabular-nums font-semibold">{qtyOf(r).toLocaleString('th-TH')} {r.unit}</span>
                </label>
              ))}
            </div>
            {oldCycle.length > 0 && (
              <div className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-3 py-2">
                ⚠ มี {oldCycle.length} รายการอยู่ในรอบค่าแรงเดือนก่อน ({[...new Set(oldCycle.map((r: any) => r.pay_cycle))].join(', ')})
                ซึ่งอาจจ่ายเงินไปแล้ว — ยกเลิกแล้วยอดค่าแรงของรอบนั้นจะลดลง
              </div>
            )}
          </>
        )}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ปิด</button>
          {rets && rets.length > 0 && (
            <button type="button" className="btn-primary flex items-center gap-1.5" disabled={busy || chosen.length === 0} onClick={doUndo}>
              {busy ? <><Loader2 size={14} className="animate-spin" /> กำลังยกเลิก...</> : <><Undo2 size={14} /> ยกเลิกการรับคืน {chosen.length} รายการ</>}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ── NG แจ้งภายหลัง ──
   โรงงานแจ้งมาทีหลังว่าเจองานตัดเสียของคนนี้ (สมาชิกไม่ได้แจ้งตอนคืน) → กรอก NG สมาชิก / NG ดึงเชือก / ไม่ได้ตัด
   ค่าแรงส่วนนั้นถูกหักคืนในรอบค่าแรงของ "วันที่โรงงานแจ้ง" + ค่าปรับ NG ตามขั้นบันได (เตือนก่อนบันทึก)
   ยกเลิกได้ด้วยปุ่ม Undo ของบรรทัดเดิม */
function LateNgDialog({ row, onClose, onDone }: { row: MatrixRow; onClose: () => void; onDone: () => void }) {
  const { gate, dialog } = useNgGate();
  const [items, setItems] = useState<any[] | null>(null);
  const [vals, setVals] = useState<Record<number, { ng_cut: string; ng_rope: string; uncut_qty: string }>>({});
  const [date, setDate] = useState(new Intl.DateTimeFormat('en-CA').format(new Date()));
  // รายละเอียด: เลือกจากรายการ · "อื่นๆ" จึงพิมพ์เองได้
  const [reason, setReason] = useState('ตัดโดนสายไฟ');
  const [custom, setCustom] = useState('');
  const note = reason === 'อื่นๆ' ? custom.trim() : reason;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const details = await Promise.all(row.items.map((i: any) => issueApi.get(i.id)));
        const list = details.map((d: any) => ({ ...d, product_color: (row.items.find((x: any) => x.id === d.id) as any)?.color,
          good: (d.returns || []).reduce((s: number, r: any) => s + (Number(r.good_qty) || 0), 0) }))
          .filter((d: any) => d.good > 0);
        if (alive) setItems(list);
      } catch (e: any) { if (alive) { setItems([]); setError(e?.response?.data?.error || 'โหลดข้อมูลไม่สำเร็จ'); } }
    })();
    return () => { alive = false; };
  }, [row]);

  const n = (x: any) => Math.max(0, parseFloat(x) || 0);
  const v = (id: number) => vals[id] || { ng_cut: '', ng_rope: '', uncut_qty: '' };
  const setV = (id: number, k: string, x: string) => setVals(s => ({ ...s, [id]: { ...v(id), [k]: x } }));
  const sumOf = (id: number) => n(v(id).ng_cut) + n(v(id).ng_rope) + n(v(id).uncut_qty);
  const deductOf = (it: any) => {
    // NG สมาชิก / ดึงเชือก ค่าแรงจ่ายตามปกติ (โดนแค่ค่าปรับ) — หักคืนเฉพาะ "ไม่ได้ตัด"
    const w = Number(it.wage_per_unit) || 0, x = v(it.id);
    return n(x.uncut_qty) * w;
  };
  const filled = (items || []).filter(it => sumOf(it.id) > 0);
  const over = filled.filter(it => sumOf(it.id) > it.good + 0.001);
  const totalDeduct = filled.reduce((s, it) => s + deductOf(it), 0);
  const fmtB = (x: number) => x.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // ค่าปรับ NG (ขั้นบันได) คิดแยกจากค่าแรงที่หักคืน — พรีวิวสดขณะกรอก
  const penKey = useDebounced(JSON.stringify({ date, l: filled.map(it => [it.id, n(v(it.id).ng_cut), n(v(it.id).ng_rope), sumOf(it.id)]) }), 400);
  const [pen, setPen] = useState<{ amount: number; strikes: any[]; loading: boolean } | null>(null);
  useEffect(() => {
    const k = JSON.parse(penKey);
    const lines = k.l.filter((x: any) => x[1] > 0 || x[2] > 0).map((x: any) => ({ issue_id: x[0], ng_cut: x[1], ng_rope: x[2], good_qty: -x[3], kind: 'late_ng' }));
    if (!lines.length) { setPen(null); return; }
    let alive = true;
    setPen(p => ({ amount: p?.amount || 0, strikes: p?.strikes || [], loading: true }));
    returnApi.ngPreview({ returned_at: k.date, lines }).then((d: any) => {
      if (!alive) return;
      const m = (d.members || [])[0];
      setPen({ amount: m?.amount || 0, strikes: m?.strikes || [], loading: false });
    }).catch(() => alive && setPen(null));
    return () => { alive = false; };
  }, [penKey]);

  const save = async () => {
    if (!filled.length || over.length) return;
    setBusy(true); setError('');
    const lines = filled.map(it => ({ issue_id: it.id, ng_cut: n(v(it.id).ng_cut), ng_rope: n(v(it.id).ng_rope), uncut_qty: n(v(it.id).uncut_qty) }));
    // ค่าปรับ NG ตามขั้นบันได — เตือนก่อนบันทึกเหมือนตอนรับคืน
    const ok = await gate({ returned_at: date, lines: lines.map(l => ({ issue_id: l.issue_id, ng_cut: l.ng_cut, ng_rope: l.ng_rope, good_qty: -(l.ng_cut + l.ng_rope + l.uncut_qty), kind: 'late_ng' })) } as any);
    if (!ok) { setBusy(false); return; }
    try {
      await returnApi.lateNg({ reported_at: date, ng_note: note, lines });
      onDone(); onClose();
    } catch (e: any) { setError(e?.response?.data?.error || 'บันทึกไม่สำเร็จ'); }
    finally { setBusy(false); }
  };

  const cellInput = (it: any, k: 'ng_cut' | 'ng_rope' | 'uncut_qty', tone: string, label: string) => (
    <input type="number" min="0" inputMode="numeric" placeholder="0"
      className={`input !min-h-0 !h-9 !py-0 !px-2 w-full text-right tabular-nums ${n(v(it.id)[k]) > 0 ? tone : ''}`}
      value={v(it.id)[k]} onChange={e => setV(it.id, k, e.target.value)} aria-label={`${label} ${it.product_name}`} />
  );

  return (
    <Modal title="แจ้ง NG ภายหลัง (โรงงานเจองานเสีย)" onClose={onClose} wide>
      <div className="space-y-3">
        <div className="text-sm bg-gray-50 rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span><span className="font-mono text-xs text-gray-400 mr-1">{row.memberCode}</span><b className="text-gray-800">{row.memberName}</b></span>
          <span className="text-gray-400 text-xs">งานที่เบิกวันที่ {row.date}</span>
        </div>
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 leading-relaxed">
          ใช้เมื่อคืนงานไปแล้ว แต่โรงงานแจ้งทีหลังว่าเจองานตัดเสียของคนนี้ (สมาชิกไม่ได้แจ้ง NG ตอนคืน) ·
          <b>NG สมาชิก / ดึงเชือก</b>: ค่าแรงยังจ่ายตามปกติ แต่ <b>หักค่าปรับ NG ที่โรงงานแจ้ง</b> (นับครั้งแยกจาก NG ที่สมาชิกแจ้งเอง) ·
          <b>ไม่ได้ตัด</b>: หักค่าแรงคืน และของกลับมาเป็นงานรอเบิก · ทั้งหมดหักในรอบค่าแรงของวันที่โรงงานแจ้ง
        </p>
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-sm">
            <span className="block text-xs text-gray-500 mb-1">วันที่โรงงานแจ้ง</span>
            <input type="date" className="input !min-h-[38px]" value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <div className="text-sm flex-1 min-w-[220px]">
            <span className="block text-xs text-gray-500 mb-1">รายละเอียด (แสดงในใบเสร็จค่าแรง)</span>
            <div className="flex gap-2">
              <select className="input !min-h-[38px] w-auto" value={reason} onChange={e => setReason(e.target.value)} aria-label="รายละเอียด NG">
                <option value="ตัดโดนสายไฟ">ตัดโดนสายไฟ</option>
                <option value="ตัดโดนยางปลอกหุ้มสีดำ">ตัดโดนยางปลอกหุ้มสีดำ</option>
                <option value="อื่นๆ">อื่นๆ (พิมพ์เอง)</option>
              </select>
              {reason === 'อื่นๆ' && (
                <input type="text" className="input !min-h-[38px] flex-1 min-w-0" placeholder="พิมพ์รายละเอียด" autoFocus
                  value={custom} onChange={e => setCustom(e.target.value)} aria-label="รายละเอียดอื่นๆ" />
              )}
            </div>
          </div>
        </div>
        {items === null ? (
          <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> กำลังโหลด...</p>
        ) : items.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-3">ยังไม่มีงานดีที่คืนแล้วในบรรทัดนี้</p>
        ) : (
          <div className="overflow-x-auto border rounded-xl">
            <table className="w-full text-sm tabular-nums">
              <thead className="bg-gray-50 text-xs text-gray-600">
                <tr>
                  <th className="px-3 py-2 text-left">ชนิดงาน</th>
                  <th className="px-2 py-2 text-right">คืนงานดีแล้ว</th>
                  <th className="px-2 py-2 text-right w-28 text-rose-700">NG สมาชิก</th>
                  <th className="px-2 py-2 text-right w-28 text-rose-700">NG ดึงเชือก</th>
                  <th className="px-2 py-2 text-right w-28 text-slate-700">ไม่ได้ตัด</th>
                  <th className="px-3 py-2 text-right">ค่าแรงที่หักคืน</th>
                </tr>
              </thead>
              <tbody>
                {items.map(it => {
                  const bad = sumOf(it.id) > it.good + 0.001;
                  return (
                    <tr key={it.id} className={`border-t ${bad ? 'bg-rose-50' : ''}`}>
                      <td className="px-3 py-1.5">
                        <span className="flex items-center gap-1.5">{it.product_color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ background: it.product_color }} />}<span className="font-medium text-gray-800">{it.product_name}</span></span>
                        <span className="text-[11px] font-mono text-blue-600">{it.code}</span>
                      </td>
                      <td className="px-2 py-1.5 text-right text-gray-700">{it.good.toLocaleString('th-TH')}</td>
                      <td className="px-2 py-1.5">{cellInput(it, 'ng_cut', '!border-rose-300 bg-rose-50', 'NG สมาชิก')}</td>
                      <td className="px-2 py-1.5">{cellInput(it, 'ng_rope', '!border-rose-300 bg-rose-50', 'NG ดึงเชือก')}</td>
                      <td className="px-2 py-1.5">{cellInput(it, 'uncut_qty', '!border-slate-400 bg-slate-100', 'ไม่ได้ตัด')}</td>
                      <td className="px-3 py-1.5 text-right">
                        {bad ? <span className="text-xs text-rose-600">เกินงานดีที่คืน</span>
                          : deductOf(it) > 0 ? <span className="font-semibold text-rose-700">−{fmtB(deductOf(it))}</span> : <span className="text-gray-300">–</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filled.length > 0 && !over.length && (
          <div className="text-sm bg-rose-50 border border-rose-200 rounded-xl divide-y divide-rose-100">
            <div className="flex items-center justify-between px-3 py-2">
              <span className="text-rose-800">① ค่าแรงที่หักคืน <span className="text-xs text-rose-700/70">(เฉพาะ "ไม่ได้ตัด" — NG ยังได้ค่าแรงปกติ)</span></span>
              <b className="text-rose-700 tabular-nums">−{fmtB(totalDeduct)}</b>
            </div>
            <div className="px-3 py-2">
              <div className="flex items-center justify-between">
                <span className="text-rose-800">② ค่าปรับ NG ที่โรงงานแจ้ง <span className="text-xs text-rose-700/70">(นับครั้งแยก · อัตราในหน้าตั้งค่า)</span></span>
                {pen?.loading ? <Loader2 size={14} className="animate-spin text-rose-400" />
                  : <b className="text-rose-700 tabular-nums">{(pen?.amount || 0) > 0 ? `−${fmtB(pen!.amount)}` : '0.00'}</b>}
              </div>
              {(pen?.strikes || []).map((st: any) => (
                <div key={st.strike} className="text-[11px] text-rose-700/80 mt-0.5">
                  โรงงานแจ้งครั้งที่ {st.strike} · งานเบิก {st.issue_day} · {st.detail}
                  {st.amount <= 0 && ' — ตักเตือน (ไม่หักเงิน)'}
                  {!st.is_new && ' (นับรวมกับครั้งเดิมของวันเบิกนี้)'}
                </div>
              ))}
              {!pen?.loading && !(pen?.strikes || []).length && filled.some(it => n(v(it.id).ng_cut) > 0 || n(v(it.id).ng_rope) > 0) && (
                <div className="text-[11px] text-rose-700/70 mt-0.5">อยู่ในเกณฑ์ที่ยอมรับได้ — ไม่ปรับ ไม่นับครั้ง</div>
              )}
            </div>
            <div className="flex items-center justify-between px-3 py-2 font-semibold">
              <span className="text-rose-900">รวมหักจากค่าแรง (รอบของวันที่โรงงานแจ้ง)</span>
              <span className="text-rose-700 tabular-nums">−{fmtB(totalDeduct + (pen?.amount || 0))} บาท</span>
            </div>
          </div>
        )}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={busy || !filled.length || over.length > 0 || !note} onClick={save}>
            {busy ? 'กำลังบันทึก...' : 'บันทึก NG ภายหลัง'}
          </button>
        </div>
      </div>
      {dialog}
    </Modal>
  );
}

/* ── ย้ายล็อตของใบเบิก ── (คลิกป้ายล็อตในตาราง)
   เบิกไปแล้วเพิ่งรู้ว่าของมาจากล็อตอื่น → เลือกล็อตใหม่ทีละใบ (ช่องหนึ่งอาจมีหลายใบ)
   เลือกได้เฉพาะล็อตของชนิดงานเดียวกันที่มาถึงแล้ว ณ วันที่เบิก · แสดงของคงเหลือของแต่ละล็อต + ผลหลังย้าย */
function MoveLotDialog({ cell, onClose, onDone }: { cell: MatrixCell; onClose: () => void; onDone: () => void }) {
  const items: any[] = cell.items || [];
  const pid = items[0]?.product_id;
  const { data: lots = [], isLoading } = useQuery({ queryKey: ['receive-lots', 'product', pid], queryFn: () => receiveApi.lots(pid), enabled: !!pid });
  const [pick, setPick] = useState<Record<number, string>>(() => Object.fromEntries(items.map((i: any) => [i.id, i.lot_date || ''])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const issueDay = (i: any) => String(i.issued_at).slice(0, 10);
  const lotList = (lots as any[]).slice().sort((a, b) => b.lot_date.localeCompare(a.lot_date));
  const remainOf = (d: string) => Number((lotList.find(l => l.lot_date === d) || {}).remaining_qty) || 0;
  const changed = items.filter((i: any) => pick[i.id] && pick[i.id] !== (i.lot_date || ''));
  // คงเหลือของล็อตปลายทางหลังย้าย (ล็อตต้นทางได้คืน ล็อตปลายทางถูกหัก)
  const after = (d: string) => {
    let v = remainOf(d);
    for (const i of changed) {
      const q = Number(i.quantity) || 0;
      if (pick[i.id] === d) v -= q;
      if ((i.lot_date || '') === d) v += q;
    }
    return v;
  };
  const touched = [...new Set(changed.flatMap((i: any) => [pick[i.id], i.lot_date].filter(Boolean)))].sort() as string[];

  const save = async () => {
    setBusy(true); setError('');
    const failed: string[] = [];
    for (const i of changed) {
      try { await issueApi.moveLot(i.id, pick[i.id]); }
      catch (e: any) { failed.push(`${i.code}: ${e?.response?.data?.error || 'ย้ายไม่สำเร็จ'}`); }
    }
    setBusy(false);
    onDone();
    if (failed.length) setError(failed.join('\n')); else onClose();
  };

  return (
    <Modal title="ย้ายล็อตของใบเบิก" onClose={onClose}>
      <div className="space-y-3">
        <div className="text-sm bg-gray-50 rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span><span className="font-mono text-xs text-gray-400 mr-1">{cell.memberCode}</span><b className="text-gray-800">{cell.memberName}</b></span>
          <span className="flex items-center gap-1.5 text-gray-600">
            {cell.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300" style={{ background: cell.color }} />}{cell.productName}
          </span>
          <span className="text-gray-400 text-xs">เบิกวันที่ {cell.date}</span>
        </div>
        {isLoading ? (
          <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> กำลังโหลดล็อต...</p>
        ) : (
          <div className="border rounded-xl divide-y">
            {items.map((i: any) => {
              const opts = lotList.filter(l => l.lot_date <= issueDay(i));
              const moved = pick[i.id] && pick[i.id] !== (i.lot_date || '');
              return (
                <div key={i.id} className={`flex flex-wrap items-center gap-3 px-3 py-2.5 ${moved ? 'bg-blue-50/50' : ''}`}>
                  <div className="flex-1 min-w-[140px]">
                    <span className="font-mono text-[11px] text-blue-600">{i.code}</span>
                    <span className="ml-2 font-semibold tabular-nums">{Number(i.quantity).toLocaleString('th-TH')} {i.unit || 'เส้น'}</span>
                    <div className="text-[11px] text-gray-400">ล็อตเดิม: {i.lot_date ? shortLot(i.lot_date) : 'ไม่ระบุ'}</div>
                  </div>
                  <label className="text-xs text-gray-500 flex items-center gap-2">
                    ย้ายไปล็อต
                    <select className="input !min-h-[36px] !py-0 text-sm w-60" value={pick[i.id] || ''} onChange={e => setPick(p => ({ ...p, [i.id]: e.target.value }))}>
                      {!i.lot_date && <option value="">— เลือกล็อต —</option>}
                      {opts.map(l => (
                        <option key={l.lot_date} value={l.lot_date}>
                          {shortLot(l.lot_date)}{l.lot_date === i.lot_date ? ' (เดิม)' : ''} · เหลือ {Number(l.remaining_qty).toLocaleString('th-TH')}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              );
            })}
          </div>
        )}
        {changed.length > 0 && (
          <div className="text-xs bg-gray-50 border rounded-xl px-3 py-2 space-y-0.5">
            <div className="font-medium text-gray-600 mb-1">ของรอเบิกของแต่ละล็อต หลังย้าย</div>
            {touched.map(d => {
              const a = after(d);
              return (
                <div key={d} className="flex justify-between tabular-nums">
                  <span className="text-gray-600">ล็อต {shortLot(d)}</span>
                  <span>{remainOf(d).toLocaleString('th-TH')} → <b className={a < 0 ? 'text-rose-600' : 'text-gray-800'}>{a.toLocaleString('th-TH')}</b>{a < 0 && ' (ติดลบ = เบิกเกินของที่ล็อตนี้มี)'}</span>
                </div>
              );
            })}
            <p className="text-[11px] text-gray-400 pt-1">ย้ายแค่ล็อต จำนวนเบิก/ค่าแรงไม่เปลี่ยน · ถ้าใบนี้เคยแก้ยอดตามที่สมาชิกแจ้งขาด/เกิน ส่วนต่างจะย้ายไปอยู่ล็อตใหม่ด้วย</p>
          </div>
        )}
        {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-600 whitespace-pre-line">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={busy || changed.length === 0} onClick={save}>
            {busy ? 'กำลังย้าย...' : changed.length ? `ย้ายล็อต ${changed.length} ใบ` : 'ย้ายล็อต'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ── Delete Issue Dialog ── */
function DeleteIssueDialog({ issue, onClose, onDeleted }: any) {
  useScrollLock();
  const [step, setStep] = useState<'confirm' | 'loading' | 'error' | 'siblings'>('confirm');
  const [msg, setMsg] = useState('');
  const [needForce, setNeedForce] = useState(false);
  const [siblings, setSiblings] = useState<any[]>([]);
  const [applying, setApplying] = useState(false);

  const doDelete = async (force = false) => {
    setStep('loading');
    try {
      const result = await issueApi.delete(issue.id, force);
      if (result.siblings?.length > 0) { setSiblings(result.siblings); setStep('siblings'); }
      else { onDeleted(); onClose(); }
    } catch (e: any) {
      const data = e.response?.data;
      if (data?.confirm_required) { setMsg(data.message); setNeedForce(true); setStep('confirm'); }
      else { setMsg(data?.error || 'เกิดข้อผิดพลาด'); setStep('error'); }
    }
  };

  const skipSiblings = () => { onDeleted(); onClose(); };
  const deleteSiblingsToo = async () => {
    setApplying(true);
    for (const s of siblings) {
      try { await issueApi.delete(s.id, true); } catch { /* ข้ามใบที่ลบไม่ได้ ไม่บล็อกใบอื่น */ }
    }
    setApplying(false);
    onDeleted(); onClose();
  };

  if (step === 'siblings') {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-red-100 rounded-lg shrink-0"><Trash2 size={20} className="text-red-600" /></div>
            <div>
              <h3 className="font-semibold text-gray-800">ลบทั้งชุดด้วยไหม?</h3>
              <p className="text-sm text-gray-500 mt-0.5">ลบ {issue.code} แล้ว</p>
            </div>
          </div>
          <p className="text-sm text-gray-700">
            พบใบเบิกอื่นที่เบิกพร้อมกัน (คนเดียวกัน วันเดียวกัน จำนวนเดิมเท่ากัน) <strong>{siblings.length}</strong> ใบ
            ต้องการลบใบเหล่านี้ด้วยหรือไม่?
          </p>
          <div className="border rounded-xl divide-y max-h-40 overflow-y-auto">
            {siblings.map((s: any) => (
              <div key={s.id} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                <span><span className="font-mono text-xs text-blue-600">{s.code}</span> {s.product_name}</span>
                <span className="text-gray-400">{s.quantity} {s.unit}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-2 justify-end pt-1">
            <button className="btn-secondary" disabled={applying} onClick={skipSiblings}>ไม่ต้อง ลบแค่ใบนี้</button>
            <button className="btn-danger" disabled={applying} onClick={deleteSiblingsToo}>
              {applying ? 'กำลังลบ...' : 'ใช่ ลบทั้งชุด'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="p-2 bg-red-100 rounded-lg shrink-0"><Trash2 size={20} className="text-red-600" /></div>
          <div>
            <h3 className="font-semibold text-gray-800">ลบใบเบิก</h3>
            <p className="text-sm text-gray-500 mt-0.5">{issue.code} — {issue.member_name}</p>
          </div>
        </div>
        {step === 'loading' && <p className="text-sm text-gray-500">กำลังลบ...</p>}
        {step === 'error' && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-600">{msg}</div>}
        {step === 'confirm' && !needForce && <p className="text-sm text-gray-600">ต้องการลบใบเบิกนี้? การกระทำนี้ยกเลิกไม่ได้</p>}
        {step === 'confirm' && needForce && <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">⚠️ {msg}</div>}
        <div className="flex gap-2 justify-end">
          <button className="btn-secondary" onClick={onClose} disabled={step === 'loading'}>ยกเลิก</button>
          {step !== 'error' && (
            <button className="btn-danger" disabled={step === 'loading'} onClick={() => doDelete(needForce)}>
              {needForce ? 'ยืนยันลบทั้งหมด' : 'ลบ'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ── แถวคำขอเบิกงานที่สมาชิกส่งเองผ่านลิงก์ (รอเจ้าหน้าที่ตรวจสอบแล้วยืนยัน) ── */
function PendingIssueRequestRow({ req, onDone, onChange }: { req: any; onDone: () => void; onChange: (id: number, data: any) => void }) {
  const [qty, setQty] = useState(String(req.quantity ?? 0));
  const [issuedAt, setIssuedAt] = useState(req.issued_at || new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState<'confirm' | 'reject' | null>(null);
  const [error, setError] = useState('');

  // แจ้งค่าล่าสุดของแถวนี้ขึ้นไปให้ปุ่ม "ยืนยันทั้งหมด" ด้านบนใช้ตอนกด (แก้ตัวเลขไว้ก่อนแล้วค่อยกดยืนยันทั้งหมดทีเดียวได้)
  useEffect(() => {
    onChange(req.id, { quantity: qty, issued_at: issuedAt, due_date: dueDate || undefined });
  }, [qty, issuedAt, dueDate]);

  const confirm = async () => {
    setBusy('confirm'); setError('');
    try {
      await issueRequestApi.confirm(req.id, { quantity: qty, issued_at: issuedAt, due_date: dueDate || undefined });
      onDone();
    } catch (e: any) { setError(e.response?.data?.error || 'ยืนยันไม่สำเร็จ'); setBusy(null); }
  };
  const reject = async () => {
    setBusy('reject'); setError('');
    try { await issueRequestApi.reject(req.id); onDone(); }
    catch (e: any) { setError(e.response?.data?.error || 'ปฏิเสธไม่สำเร็จ'); setBusy(null); }
  };

  return (
    <div className="p-3.5 border-b last:border-0 bg-amber-50/40">
      <div className="flex items-center gap-2 flex-wrap">
        {req.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: req.color }} />}
        <span className="font-semibold text-gray-800">{req.member_name}</span>
        {req.member_nickname && <span className="text-gray-400 text-sm">({req.member_nickname})</span>}
        <span className="text-gray-400">·</span>
        <span className="text-gray-600 text-sm">{req.product_name}</span>
        <span className="ml-auto text-xs text-gray-400">{req.submitted_at}</span>
      </div>
      <div className="flex items-end gap-2 mt-2 flex-wrap">
        <div className="w-24 shrink-0">
          <label className="block text-[10px] text-gray-400">จำนวน</label>
          <input type="number" className="input !py-1.5 !min-h-0 text-sm font-semibold" value={qty} onChange={e => setQty(e.target.value)} />
        </div>
        <div className="w-36 shrink-0">
          <label className="block text-[10px] text-gray-400">วันที่เบิก</label>
          <input type="date" className="input !py-1.5 !min-h-0 text-sm" value={issuedAt} onChange={e => setIssuedAt(e.target.value)} />
        </div>
        <div className="w-36 shrink-0">
          <label className="block text-[10px] text-gray-400">กำหนดคืน</label>
          <input type="date" className="input !py-1.5 !min-h-0 text-sm" value={dueDate} onChange={e => setDueDate(e.target.value)} />
        </div>
        <div className="flex items-center gap-1.5 ml-auto">
          <button type="button" disabled={!!busy} onClick={reject}
            className="btn-secondary btn-sm !text-rose-600 flex items-center gap-1">
            {busy === 'reject' ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />} ปฏิเสธ
          </button>
          <button type="button" disabled={!!busy} onClick={confirm}
            className="btn-primary btn-sm flex items-center gap-1">
            {busy === 'confirm' ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} ยืนยัน
          </button>
        </div>
      </div>
      {error && <p className="text-xs text-rose-600 mt-1.5">{error}</p>}
    </div>
  );
}

function PendingIssueRequestsPanel() {
  const qc = useQueryClient();
  const { data: pending = [] } = useQuery({
    queryKey: ['issue-requests', 'pending'],
    queryFn: () => issueRequestApi.list('pending'),
    refetchInterval: 20000,
  });
  const valuesRef = useRef<Record<number, any>>({});
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [bulkError, setBulkError] = useState('');

  const onDone = () => {
    qc.invalidateQueries({ queryKey: ['issue-requests'] });
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['receive-lots'] });
  };
  const handleRowChange = (id: number, data: any) => { valuesRef.current[id] = data; };

  const confirmAll = async () => {
    setConfirmingAll(true); setBulkError('');
    const failed: string[] = [];
    for (const r of pending as any[]) {
      try { await issueRequestApi.confirm(r.id, valuesRef.current[r.id] || {}); }
      catch (e: any) { failed.push(`${r.member_name} · ${r.product_name}: ${e.response?.data?.error || 'ผิดพลาด'}`); }
    }
    setConfirmingAll(false);
    onDone();
    setBulkError(failed.length ? failed.join('\n') : '');
  };

  if ((pending as any[]).length === 0) return null;
  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 overflow-hidden">
      <div className="px-4 py-3 bg-amber-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Smartphone size={16} className="text-amber-700" />
          <span className="font-semibold text-amber-800 text-sm">คำขอเบิกงานจากสมาชิก (ผ่านลิงก์มือถือ) — รอตรวจสอบ {(pending as any[]).length} รายการ</span>
        </div>
        {(pending as any[]).length > 1 && (
          <button type="button" disabled={confirmingAll} onClick={confirmAll}
            className="btn-primary btn-sm flex items-center gap-1.5">
            {confirmingAll ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
            ยืนยันทั้งหมด ({(pending as any[]).length})
          </button>
        )}
      </div>
      <p className="px-4 pt-2 text-xs text-amber-700">ตรวจสอบแล้วแก้จำนวน/วันที่ให้ถูกต้องได้ที่นี่ แล้วกดยืนยัน — จะกลายเป็นใบเบิกจริงก็ต่อเมื่อกดยืนยันแล้วเท่านั้น (แก้ไว้หลายแถวแล้วกด "ยืนยันทั้งหมด" ทีเดียวได้)</p>
      {bulkError && <p className="px-4 pt-2 text-xs text-rose-600 whitespace-pre-line">ยืนยันไม่สำเร็จบางรายการ:{'\n'}{bulkError}</p>}
      <div>
        {(pending as any[]).map((r: any) => <PendingIssueRequestRow key={r.id} req={r} onDone={onDone} onChange={handleRowChange} />)}
      </div>
    </div>
  );
}

/* เลือกวันก่อน export รายงานรายวัน (Excel / PDF ใบคุมการเบิก–คืนงาน) — ติ๊กเฉพาะวันที่ต้องการพิมพ์
   รายการวัน = วันที่มีใบเบิกในตัวกรองปัจจุบัน (ใหม่อยู่บน) · ค่าเริ่มต้นเลือกวันล่าสุดวันเดียว (ใช้บ่อยสุด: พิมพ์ของวันนี้) */
function DayPickDialog({ days, format, onClose, onExport }: {
  days: { date: string; members: Set<number>; qty: number }[]; format?: 'pdf'; onClose: () => void; onExport: (dates: string[]) => void;
}) {
  const [sel, setSel] = useState<Record<string, boolean>>(() => (days[0] ? { [days[0].date]: true } : {}));
  const chosen = days.filter(d => sel[d.date]).map(d => d.date);
  const setAll = (on: boolean) => setSel(Object.fromEntries(days.map(d => [d.date, on])));
  const TH_D = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
  const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  const th = (iso: string) => { const d = new Date(iso + 'T00:00:00'); return `${TH_D[d.getDay()]} ${d.getDate()} ${TH_M[d.getMonth()]} ${String(d.getFullYear() + 543).slice(2)}`; };
  return (
    <Modal title={format === 'pdf' ? 'พิมพ์ใบคุมการเบิก–คืนงาน (PDF)' : 'รายงานใบเบิกรายวัน (Excel)'} onClose={onClose}>
      <div className="space-y-3">
        {days.length === 0 ? (
          <p className="text-sm text-gray-500 text-center py-6">ไม่มีใบเบิกในช่วงที่เลือก — เปลี่ยนตัวกรองวันที่ด้านบนก่อน</p>
        ) : (
          <>
            <div className="flex items-center gap-3 text-xs">
              <span className="text-gray-600">เลือกวันที่ต้องการ ({chosen.length}/{days.length})</span>
              <button type="button" className="text-blue-600 hover:underline ml-auto" onClick={() => setAll(true)}>เลือกทั้งหมด</button>
              <button type="button" className="text-gray-500 hover:underline" onClick={() => setAll(false)}>ไม่เลือกเลย</button>
            </div>
            <div className="border rounded-xl divide-y max-h-[50vh] overflow-y-auto">
              {days.map(d => (
                <label key={d.date} className={`flex items-center gap-3 px-3 py-2.5 cursor-pointer ${sel[d.date] ? 'bg-blue-50/60' : 'hover:bg-gray-50'}`}>
                  <input type="checkbox" className="w-4 h-4" checked={!!sel[d.date]} onChange={e => setSel(s => ({ ...s, [d.date]: e.target.checked }))} />
                  <span className="font-medium text-gray-800">{th(d.date)}</span>
                  <span className="ml-auto text-xs text-gray-500 tabular-nums">{d.members.size} คน · {d.qty.toLocaleString('th-TH')} เส้น</span>
                </label>
              ))}
            </div>
          </>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={chosen.length === 0} onClick={() => onExport(chosen)}>
            {format === 'pdf' ? 'สร้าง PDF' : 'สร้าง Excel'} {chosen.length > 0 && `(${chosen.length} วัน)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export default function Issues() {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [showImport, setShowImport] = useState(false);   // นำเข้าใบเบิกจากรูป/Excel
  const [detailId, setDetailId] = useState<number | null>(null);
  const [editing, setEditing] = useState<any>(null);
  const [deleting, setDeleting] = useState<any>(null);
  const { selected, toggle, toggleAll, clear } = useBulkSelect();
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  // ตั้งต้นที่ "เดือนปัจจุบัน" ไม่ใช่ทั้งหมด — ถ้าดึงทุกใบตั้งแต่เปิดระบบ (ตอนนี้ 2,600+ ใบ และเพิ่มขึ้นเรื่อยๆ)
  // หน้าเว็บจะต้องเรนเดอร์เป็นหมื่น DOM node ทำให้พิมพ์/คลิกหน่วงเป็นวินาที โดยเฉพาะบนเครื่องที่ CPU ช้ากว่า
  // ผู้ใช้เลือก "ทุกวันที่" เองได้ตลอดถ้าต้องการดูย้อนหลัง
  const [dateFilter, setDateFilter] = useState<DateFilterValue>(
    () => ({ date: new Date().toISOString().slice(0, 7) })
  );
  const [search, setSearch] = useState('');
  const searchDebounced = useDebounced(search, 250);   // พิมพ์เร็วๆ ไม่ต้องกรองใหม่ทุกตัวอักษร
  const [dailyBusy, setDailyBusy] = useState<'' | 'xlsx' | 'pdf'>('');
  // มุมมองตาราง: matrix (สรุปทั้งวัน อ่านง่าย) หรือ list (รายใบ มีปุ่มแก้ไข/พิมพ์/ลบ)
  const [view, setView] = useState<'matrix' | 'list' | 'returns'>('matrix');

  const { data: issues = [], isLoading } = useQuery({
    queryKey: ['issues', statusFilter, dateFilter],
    queryFn: () => issueApi.list({ status: statusFilter || undefined, ...dateFilter })
  });
  const { data: members = [] } = useQuery({ queryKey: ['members'], queryFn: () => memberApi.list() });
  const { data: products = [] } = useQuery({ queryKey: ['products'], queryFn: productApi.list });

  // คงเหลือรอเบิก "ณ ตอนนี้" ต่อชนิดงาน (รวมทุกล็อต + แยกล็อต) — ใช้บอกล็อตของยอดยกไปในกรอบรับเข้า-เบิกออก
  // ไม่ขึ้นกับตัวกรองวันที่ · เลขเดียวกับหน้าสต็อก "รอแจกจ่ายสมาชิก" และช่องเลือกล็อตตอนสร้างใบเบิก
  // key ขึ้นต้นด้วย 'receive-lots' — การเบิก/แก้ยอด/ลบใบเบิกที่ invalidate 'receive-lots' อยู่แล้วจะรีเฟรชให้เอง
  const { data: allLots } = useQuery({ queryKey: ['receive-lots', 'all'], queryFn: () => receiveApi.lots() });
  const waitingByName = useMemo(() => {
    if (!allLots) return undefined;
    const byId = new Map((products as any[]).map((p: any) => [p.id, p]));
    const out: Record<string, { qty: number; lots: { date: string; qty: number }[]; color?: string; unit?: string; suspect?: boolean }> = {};
    // วันที่ล็อตล่าสุดที่เริ่มมีการเบิกแล้ว ต่อสินค้า — ใช้จับกรณีล็อตเก่ายังค้างทั้งที่แจกล็อตใหม่ไปแล้ว
    const newestStarted = new Map<number, string>();
    for (const l of allLots as any[]) {
      if ((Number(l.issued_qty) || 0) > 0 && l.lot_date > (newestStarted.get(l.product_id) || '')) newestStarted.set(l.product_id, l.lot_date);
    }
    for (const l of allLots as any[]) {
      const q = Number(l.remaining_qty) || 0;
      if (q === 0) continue;   // ล็อตติดลบ (เบิกเกิน) ต้องนับด้วย ไม่งั้นยอดรวมสูงเกินจริงและมองไม่เห็นว่าเบิกเกิน
      const p: any = byId.get(l.product_id);
      if (!p) continue;
      const w = (out[p.name] ??= { qty: 0, lots: [], color: p.color, unit: p.unit, suspect: false });
      w.qty += q;
      w.lots.push({ date: l.lot_date, qty: q });
      if (q > 0 && l.lot_date < (newestStarted.get(l.product_id) || '')) w.suspect = true;
    }
    return out;
  }, [allLots, products]);
  const { data: stockData } = useQuery({ queryKey: ['stock-flow', 'all'], queryFn: () => reportApi.stockFlow() });
  const stockMap: Record<number, number> = Object.fromEntries(((stockData?.products || []) as any[]).map((p: any) => [p.id, p.in_warehouse]));
  const { data: detail } = useQuery({
    queryKey: ['issue-detail', detailId],
    queryFn: () => issueApi.get(detailId!),
    enabled: !!detailId
  });

  // ของเข้าจากโรงงานวันนี้เสมอ (ไม่ผูกกับตัวกรองตาราง) — เผื่อดูก่อนตัดสินใจเบิกให้สมาชิก ไม่ว่ากำลังกรองดูช่วงไหนอยู่
  const todayStr = new Date().toISOString().split('T')[0];
  const { data: receivesOfDay = [] } = useQuery({
    queryKey: ['receives', 'day', todayStr],
    queryFn: () => receiveApi.list({ date: todayStr }),
  });
  const receiveGroups = useMemo(() => Object.values((receivesOfDay as any[]).reduce((a: any, r: any) => {
    // ใช้ยอด "รับจริง" (ใบส่งของ ± ของที่นับได้จริง/สมาชิกแจ้งขาด-เกิน) ให้คงเหลือรอเบิกตรงกับของจริงหน้างาน
    const k = r.product_name; (a[k] ??= { name: k, unit: r.unit, color: r.color, qty: 0 }).qty += Number(r.actual_qty ?? r.quantity) || 0; return a;
  }, {})) as any[], [receivesOfDay]);

  // บัตรคุมสต็อก (stock ledger) — cross check รับเข้า vs เบิก รายวันทีละสินค้า พร้อมยอดคงเหลือสะสม
  // แสดงประวัติทั้งหมดของสินค้าที่เลือกเสมอ ไม่ผูกกับตัวกรองวันที่ของตารางใบเบิกด้านบน (คนละวัตถุประสงค์กัน —
  // ตัวกรองด้านบนไว้ดูใบเบิกเฉพาะช่วง แต่บัตรคุมสต็อกต้องเห็นภาพรวมทั้งหมดถึงจะเห็นว่าวันไหนของแต่ละรุ่นเบิกหมดจริงๆ)
  const [ledgerProductId, setLedgerProductId] = useState<string>('');
  const [ledgerOpen, setLedgerOpen] = useState(false);
  useEffect(() => {
    if (!ledgerProductId && (products as any[]).length > 0) setLedgerProductId(String((products as any[])[0].id));
  }, [products, ledgerProductId]);
  const { data: ledger } = useQuery({
    queryKey: ['stock-ledger', ledgerProductId],
    queryFn: () => reportApi.stockLedger(Number(ledgerProductId), {}),
    enabled: !!ledgerProductId,
  });
  const ledgerRows = (ledger?.rows || []) as any[];

  const handleCreated = () => {
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['receive-lots'] });   // ยอดคงเหลือรายล็อตเปลี่ยนทุกครั้งที่เบิก
  };

  // useCallback — ถ้าส่ง arrow function ใหม่ทุกรอบ memo() ของ IssueMatrix จะไร้ผล
  // (มองว่า prop เปลี่ยนตลอด เลยสร้างตารางใหม่ทั้งหมดทุกครั้งที่พิมพ์)
  const openDetail = useCallback((id: number) => setDetailId(id), []);

  // คลิกตัวเลขในตารางสรุปรายวัน -> แก้จำนวนเบิกได้ทันที (useCallback ด้วยเหตุผลเดียวกับ openDetail)
  const [qtyCell, setQtyCell] = useState<MatrixCell | null>(null);
  const openQtyEditor = useCallback((cell: MatrixCell) => setQtyCell(cell), []);
  // คลิกที่ชื่อสมาชิกในแถว -> แก้จำนวน/วันที่ของงานทุกชนิดที่คนนั้นเบิกวันนั้นทีเดียว
  const [rowCell, setRowCell] = useState<MatrixRow | null>(null);
  const openRowEditor = useCallback((row: MatrixRow) => setRowCell(row), []);
  // คลิกที่ยอดค้างส่ง (สีส้ม) -> รับคืนงานทุกชนิดที่ค้างของคนนั้นวันนั้นทีเดียว
  const [returnRow, setReturnRow] = useState<MatrixRow | null>(null);
  const openReturnRow = useCallback((row: MatrixRow) => setReturnRow(row), []);
  // ถังขยะหน้าชื่อ -> ลบใบเบิกทั้งบรรทัด · ปุ่ม Undo ขวาสุด -> ยกเลิกการรับคืนกลับไปเป็นค้างส่ง
  const [deleteRow, setDeleteRow] = useState<MatrixRow | null>(null);
  const openDeleteRow = useCallback((row: MatrixRow) => setDeleteRow(row), []);
  const [undoRow, setUndoRow] = useState<MatrixRow | null>(null);
  const openUndoRow = useCallback((row: MatrixRow) => setUndoRow(row), []);
  const [lateNgRow, setLateNgRow] = useState<MatrixRow | null>(null);   // แจ้ง NG ภายหลัง (โรงงานเจองานเสีย)
  const openLateNgRow = useCallback((row: MatrixRow) => setLateNgRow(row), []);
  const [moveLotCell, setMoveLotCell] = useState<MatrixCell | null>(null);   // คลิกป้ายล็อต → ย้ายล็อต
  const openMoveLot = useCallback((cell: MatrixCell) => setMoveLotCell(cell), []);
  const [historyRow, setHistoryRow] = useState<MatrixRow | null>(null);   // หน้าต่าง "ดูการคืน"
  const handleQtySaved = () => {
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['stock-flow'] });
    qc.invalidateQueries({ queryKey: ['stock-ledger'] });
    qc.invalidateQueries({ queryKey: ['receive-lots'] });
  };

  // ลบหลายใบพร้อมกัน — ใช้ force=1 ตรงๆ ทุกใบ (ข้ามขั้นยืนยันซ้อนแบบทีละใบ) เพราะเตือนเรื่องการลบรายการรับคืนที่ผูกอยู่ไว้ใน confirm() ครั้งเดียวตั้งแต่ต้นแล้ว
  const handleBulkDelete = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || !confirm(`ลบใบเบิกที่เลือกไว้ ${ids.length} ใบ? ถ้าใบไหนมีรายการรับคืนผูกอยู่ จะลบรายการรับคืนนั้นไปด้วย`)) return;
    setBulkDeleting(true);
    const result = await bulkDelete(ids, (id) => issueApi.delete(id, true));
    setBulkDeleting(false);
    clear();
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['receive-lots'] });
    alert(bulkDeleteSummary(result));
  };

  // รายงานใบเบิกงานรายวัน (Excel/PDF) — matrix แยกวัน: แถว=สมาชิก, คอลัมน์=ชนิดสินค้า + subtotal + จำนวนคนเบิก + ยอดรับเข้าจากโรงงานวันนั้น
  // กดปุ่ม Excel/PDF รายวัน → เปิดหน้าต่างเลือกวันก่อน (ติ๊กเฉพาะวันที่ต้องการ)
  const [dayPick, setDayPick] = useState<{ format?: 'pdf' } | null>(null);
  const issueDays = useMemo(() => {
    const m = new Map<string, { date: string; members: Set<number>; qty: number }>();
    for (const i of issues as any[]) {
      const d = String(i.issued_at || '').slice(0, 10);
      if (!d) continue;
      if (!m.has(d)) m.set(d, { date: d, members: new Set(), qty: 0 });
      const x = m.get(d)!; x.members.add(i.member_id); x.qty += Number(i.quantity) || 0;
    }
    return [...m.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [issues]);
  const downloadIssueDaily = async (format: 'pdf' | undefined, dates: string[]) => {
    setDayPick(null);
    const tab = openDownloadTab();
    setDailyBusy(format === 'pdf' ? 'pdf' : 'xlsx');
    try {
      const blob = await reportApi.issueDailyExport({ ...dateFilter, status: statusFilter || undefined, dates }, format);
      downloadBlob(blob, `ใบเบิกงานรายวัน-${dateFilterLabel(dateFilter)}.${format === 'pdf' ? 'pdf' : 'xlsx'}`, tab);
    } catch {
      tab?.close();
      alert('สร้างรายงานไม่สำเร็จ (อาจไม่มีข้อมูลใบเบิกในช่วงที่เลือก)');
    } finally {
      setDailyBusy('');
    }
  };

  // ค้นหา: เลขใบเบิก / ชื่อ-สกุล / ชื่อเล่น / สินค้า
  // useMemo ทั้งชุด — ไม่งั้นทุกครั้งที่ state ใดๆ เปลี่ยน (พิมพ์ค้นหา/กดปุ่ม/เปิด-ปิดกล่อง)
  // จะไล่กรองและรวมยอดใหม่ทั้งหมดแล้วเรนเดอร์ตารางใหม่ทั้งหน้า
  const q = searchDebounced.trim().toLowerCase();
  const visibleIssues = useMemo(() => (issues as any[]).filter((i: any) => !q
    || String(i.code || '').toLowerCase().includes(q)
    || String(i.member_name || '').toLowerCase().includes(q)
    || String(i.member_nickname || '').toLowerCase().includes(q)
    || String(i.product_name || '').toLowerCase().includes(q)), [issues, q]);

  const summary = useMemo(() => Object.values(visibleIssues.reduce((a: any, i: any) => {
    const k = i.product_name; (a[k] ??= { name: k, unit: i.unit, color: i.color, qty: 0 }).qty += Number(i.quantity) || 0; return a;
  }, {})) as any[], [visibleIssues]);
  // จำนวนสมาชิกที่มาเบิก (คนเดียวเบิกหลายชนิด/หลายใบ นับ 1)
  const memberCount = useMemo(
    () => new Set(visibleIssues.map((i: any) => i.member_id ?? i.member_code ?? i.member_name)).size,
    [visibleIssues]);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-end flex-wrap gap-x-10 gap-y-3">
        <div className="flex gap-x-7 gap-y-3 flex-wrap">
          {([
            [Users, memberCount.toLocaleString('th-TH'), 'สมาชิกที่เบิก'],
            [FileText, visibleIssues.length.toLocaleString('th-TH'), 'ใบเบิก'],
            [ArrowUpFromLine, summary.reduce((t: number, p: any) => t + p.qty, 0).toLocaleString('th-TH'), 'จำนวนที่เบิกรวม'],
          ] as [any, string, string][]).map(([Icon, value, label]) => (
            <div key={label} className="flex items-center gap-3">
              <span className="flex items-center justify-center w-12 h-12 rounded-full bg-white shadow-sm text-ink"><Icon size={19} /></span>
              <div>
                <p className="text-2xl font-bold tabular-nums leading-tight text-ink">{value}</p>
                <p className="text-xs text-stone-500">{label} · {dateFilterLabel(dateFilter)}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center justify-end flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <input className="input w-52 text-sm" placeholder="🔍 เลขใบเบิก / ชื่อ / ชื่อเล่น" value={search} onChange={e => setSearch(e.target.value)} />
          <DateRangeFilter value={dateFilter} onChange={setDateFilter} />
          <select className="input w-36 text-sm" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">ทุกสถานะ</option>
            <option value="pending">ค้างส่ง</option>
            <option value="partial">คืนบางส่วน</option>
            <option value="closed">ปิดแล้ว</option>
          </select>
          <button className="btn-secondary btn-sm" onClick={() => openPrint(`/print?blank=1&count=10`)}>
            <FileText size={16} /> พิมพ์ฟอร์มเปล่า
          </button>
          <ExportExcelButton filename="ใบเบิกงาน" rows={visibleIssues.map((i: any) => ({
            'เลขใบเบิก': i.code, 'วันที่เบิก': i.issued_at, 'กำหนดคืน': i.due_date || '',
            'รหัสสมาชิก': i.member_code, 'ชื่อสมาชิก': i.member_name, 'ชื่อเล่น': i.member_nickname || '',
            'สินค้า': i.product_name, 'จำนวนเบิก': i.quantity, 'หน่วย': i.unit,
            'คืนดี': i.returned_good, 'คืนเสีย': i.returned_defect,
            'คงเหลือ': i.quantity - (i.returned_good + i.returned_defect + i.returned_waste),
            'สถานะ': statusLabel[i.status] || i.status, 'ผู้บันทึก': i.created_by || '',
          }))} />
          <button type="button" className="btn-secondary btn-sm flex items-center gap-1.5" disabled={dailyBusy === 'xlsx'}
            onClick={() => setDayPick({})} title="รายงานใบเบิกงานรายวัน แยกเป็นวันๆ (Excel) — เลือกวันได้">
            {dailyBusy === 'xlsx' ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} Excel รายวัน
          </button>
          <button type="button" className="btn-secondary btn-sm flex items-center gap-1.5" disabled={dailyBusy === 'pdf'}
            onClick={() => setDayPick({ format: 'pdf' })} title="ใบคุมการเบิก–คืนงาน A4 สำหรับพิมพ์ (PDF) — เลือกวันได้">
            {dailyBusy === 'pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} PDF รายวัน
          </button>
          {dayPick && <DayPickDialog days={issueDays} format={dayPick.format} onClose={() => setDayPick(null)}
            onExport={dates => downloadIssueDaily(dayPick.format, dates)} />}
          <button type="button" className="btn-secondary btn-sm flex items-center gap-1.5" onClick={() => setShowImport(true)}
            title="อัปโหลดรูป/Excel ใบรายชื่อผู้รับสายไฟรายวัน แล้วสร้างใบเบิกให้ทุกคนในครั้งเดียว">
            <Upload size={14} /> นำเข้าจากรูป/Excel
          </button>
          {showImport && <ImportIssuesModal onClose={() => setShowImport(false)} />}
          <button className="btn-primary btn-sm" onClick={() => setShowModal(true)}>
            <Plus size={18} /> สร้างใบเบิก
          </button>
        </div>
      </div>

      <PendingIssueRequestsPanel />

      {receiveGroups.length > 0 && (
        <div className="rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-center justify-between mb-2 flex-wrap gap-1">
            <span className="text-sm font-semibold text-emerald-800">
              📦 มีของเข้าจากโรงงานวันนี้
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {receiveGroups.map((g: any) => (
              <span key={g.name} className="inline-flex items-center gap-1.5 bg-white border border-emerald-200 rounded-lg px-3 py-1.5 text-sm">
                {g.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: g.color }} />}
                <span className="text-gray-700">{g.name}</span>
                <b className="text-emerald-700">{Number(g.qty || 0).toLocaleString('th-TH')}</b>
                {g.unit && <span className="text-gray-400 text-xs">{g.unit}</span>}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* รับเข้า → เบิกออก → ยกไป: รายวันที่เบิก / สะสมเดือน / สะสมทั้งหมด (ไม่ขึ้นกับช่องค้นหา/สถานะของตารางด้านล่าง) */}
      <IssueFlowTable dateFilter={dateFilter} waiting={waitingByName} />

      <div className="card overflow-x-auto">
        <button type="button" className="w-full flex items-center justify-between flex-wrap gap-2 mb-0 text-left" onClick={() => setLedgerOpen(o => !o)}>
          <div className="flex items-center gap-2">
            {ledgerOpen ? <ChevronUp size={16} className="text-gray-400 shrink-0" /> : <ChevronDown size={16} className="text-gray-400 shrink-0" />}
            <div>
              <p className="text-sm font-semibold text-gray-700">📋 บัตรคุมสต็อก — cross check รับเข้า vs เบิก รายวัน</p>
              <p className="text-xs text-gray-400">แสดงประวัติทั้งหมดของสินค้าที่เลือก ไม่ขึ้นกับตัวกรองวันที่ด้านบน</p>
            </div>
          </div>
          {ledger && !ledgerOpen && (
            <span className={`text-xs font-medium px-2 py-1 rounded-lg ${ledger.has_over_issue ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
              {ledger.has_over_issue ? '⚠ พบความผิดปกติ' : '✅ ปกติ'} · คงเหลือสะสม {Number(ledger.closing_balance).toLocaleString()} {ledger.unit}
            </span>
          )}
        </button>

        {ledgerOpen && (
        <>
        <div className="flex justify-end mb-3 mt-3">
          <select className="input w-auto text-sm py-1.5" value={ledgerProductId} onChange={e => setLedgerProductId(e.target.value)} onClick={e => e.stopPropagation()}>
            {(products as any[]).map((p: any) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        {ledger && (
          <div className={`mb-3 px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-2 ${ledger.has_over_issue ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}>
            {ledger.has_over_issue
              ? <>⚠ พบวันที่ยอดเบิกสะสมเกินยอดรับเข้าสะสม — ตรวจสอบแถวที่ไฮไลท์แดงด้านล่าง</>
              : <>✅ ไม่พบความผิดปกติ — ยอดเบิกสะสมไม่เกินยอดรับเข้าสะสมทุกวัน</>}
            <span className="ml-auto font-normal text-xs">คงเหลือสะสมล่าสุด {Number(ledger.closing_balance).toLocaleString()} {ledger.unit}</span>
          </div>
        )}

        <table className="w-full text-sm min-w-[480px]">
          <thead className="bg-gray-50 border-b">
            <tr className="text-left text-gray-500">
              <th className="px-3 py-2 font-medium">วันที่</th>
              <th className="px-3 py-2 font-medium text-right">รับเข้า</th>
              <th className="px-3 py-2 font-medium text-right">เบิก</th>
              <th className="px-3 py-2 font-medium text-right">คงเหลือสะสม</th>
            </tr>
          </thead>
          <tbody>
            {ledger && ledger.opening_balance !== 0 && (
              <tr className="border-b bg-gray-50/60">
                <td className="px-3 py-2 text-gray-500 italic" colSpan={3}>ยอดคงเหลือยกมา (ก่อนช่วงที่เลือก)</td>
                <td className={`px-3 py-2 text-right font-semibold ${ledger.opening_balance < 0 ? 'text-rose-600' : 'text-gray-700'}`}>
                  {Number(ledger.opening_balance).toLocaleString()}
                </td>
              </tr>
            )}
            {ledgerRows.length === 0 && (
              <tr><td colSpan={4} className="px-3 py-6 text-center text-gray-400">ไม่มีการเคลื่อนไหวในช่วงที่เลือก</td></tr>
            )}
            {ledgerRows.map((r: any) => {
              const explain = ledgerExplain(r);
              return (
                <Fragment key={r.date}>
                  <tr className={`border-b ${explain ? '' : 'last:border-0'} hover:bg-gray-50/70 ${r.balance < 0 ? 'bg-rose-50' : ''}`}>
                    <td className="px-3 py-2 text-gray-600">{r.date}</td>
                    <td className="px-3 py-2 text-right text-emerald-700">{r.received ? `+${Number(r.received).toLocaleString()}` : '–'}</td>
                    <td className="px-3 py-2 text-right text-amber-700">{r.issued ? `−${Number(r.issued).toLocaleString()}` : '–'}</td>
                    <td className={`px-3 py-2 text-right font-semibold ${r.balance < 0 ? 'text-rose-600' : 'text-gray-800'}`}>
                      {Number(r.balance).toLocaleString()}{r.balance < 0 && ' ⚠'}
                    </td>
                  </tr>
                  {explain && (
                    <tr className="border-b last:border-0">
                      <td colSpan={4} className={`px-3 pb-2 pt-0 text-xs italic ${explain.tone === 'bad' ? 'text-rose-500 bg-rose-50' : 'text-amber-600 bg-rose-50'}`}>
                        ↳ {explain.text}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        </>
        )}
      </div>

      {/* สลับมุมมอง: ตารางสรุปรายวัน (matrix) หรือ รายการใบเบิกทีละใบ */}
      <div className="flex flex-wrap items-center gap-1.5 bg-gray-100 rounded-xl p-1 w-fit">
        <button type="button" onClick={() => setView('matrix')}
          className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition ${view === 'matrix' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}>
          📊 ตารางสรุปรายวัน
        </button>
        <button type="button" onClick={() => setView('list')}
          className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition ${view === 'list' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}>
          📄 ใบเบิกทีละใบ
        </button>
        <button type="button" onClick={() => setView('returns')}
          className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition ${view === 'returns' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}>
          ↩️ รับคืนทีละใบ
        </button>
      </div>

      {view === 'returns' && <ReturnList dateFilter={dateFilter} search={searchDebounced} />}

      {view === 'matrix' && (
        <>
          {isLoading && <div className="card text-center text-gray-400 py-8">กำลังโหลด...</div>}
          {!isLoading && visibleIssues.length === 0 && (
            <div className="card text-center py-8 space-y-2">
              <p className="text-gray-400">{q ? 'ไม่พบที่ค้นหา' : `ยังไม่มีใบเบิกใน${dateFilterLabel(dateFilter)}`}</p>
              {!q && (
                <button type="button" onClick={() => setDateFilter({})}
                  className="text-sm text-blue-600 hover:underline">ดูทั้งหมดย้อนหลัง</button>
              )}
            </div>
          )}
          <IssueMatrix issues={visibleIssues} onOpen={openDetail} onEdit={openQtyEditor} onEditRow={openRowEditor} onReturnRow={openReturnRow}
            onDeleteRow={openDeleteRow} onUndoReturnRow={openUndoRow} onLateNgRow={openLateNgRow} onMoveLot={openMoveLot} onHistoryRow={setHistoryRow} />
          {historyRow && <ReturnHistoryDialog row={historyRow} onClose={() => setHistoryRow(null)} />}
        </>
      )}

      {view === 'list' && <>
      {/* Mobile card view */}
      <div className="md:hidden space-y-3">
        {isLoading && <div className="text-center text-gray-400 py-8">กำลังโหลด...</div>}
        {visibleIssues.map((i: any) => {
          const returned = i.returned_good + i.returned_defect + i.returned_waste;
          const remaining = i.quantity - returned;
          const overdue = i.status !== 'closed' && i.due_date && i.due_date < new Date().toISOString().split('T')[0];
          return (
            <div key={i.id} className={`card space-y-2 ${overdue ? 'border-red-300 bg-red-50' : ''}`}>
              <div className="flex items-start justify-between">
                <div>
                  <span className="font-mono text-xs text-blue-600 font-bold">{i.code}</span>
                  <p className="font-semibold text-gray-800 mt-0.5">{i.member_name}{i.member_nickname && <span className="text-xs text-gray-400 font-normal"> ({i.member_nickname})</span>}</p>
                  <p className="text-sm text-gray-500 inline-flex items-center gap-1.5">{i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}{i.product_name}</p>
                </div>
                <span className={statusClass[i.status]}>{statusLabel[i.status]}</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-sm bg-gray-50 rounded-xl p-2">
                <div><p className="text-xs text-gray-400">เบิก</p><p className="font-bold">{i.quantity}</p><QtyAdjustBadge issue={i} onClick={() => setDetailId(i.id)} /></div>
                <div><p className="text-xs text-gray-400">คืนแล้ว</p><p className="font-bold text-green-600">{returned}</p></div>
                <div><p className="text-xs text-gray-400">คงเหลือ</p><p className={`font-bold ${remaining > 0 ? 'text-amber-600' : 'text-gray-400'}`}>{remaining}</p></div>
              </div>
              <div className="flex gap-2 justify-between items-center text-xs text-gray-400">
                <span>เบิก {i.issued_at}{i.due_date && ` · คืน ${i.due_date}`}{i.created_by && ` · โดย ${i.created_by}`}</span>
                <div className="flex gap-3">
                  <button className="text-blue-500 hover:text-blue-700" onClick={() => setDetailId(i.id)}><Eye size={18} /></button>
                  <button className="text-amber-500 hover:text-amber-700" onClick={() => setEditing(i)}><Edit2 size={18} /></button>
                  <button className="text-green-500 hover:text-green-700" onClick={() => openPrint(`/print?id=${i.id}`)}><Printer size={18} /></button>
                  <button className="text-red-400 hover:text-red-600" onClick={() => setDeleting(i)}><Trash2 size={18} /></button>
                </div>
              </div>
            </div>
          );
        })}
        {!isLoading && (issues as any[]).length === 0 && <div className="text-center text-gray-400 py-8">ยังไม่มีรายการ</div>}
      </div>

      {/* Desktop table view */}
      <BulkActionBar count={selected.size} onDelete={handleBulkDelete} onClear={clear} deleting={bulkDeleting} label="ใบ" />
      <div className="hidden md:block card p-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr className="text-left text-xs text-gray-500">
              <th className="px-4 py-3 w-8">
                <input type="checkbox" checked={visibleIssues.length > 0 && visibleIssues.every((i: any) => selected.has(i.id))}
                  onChange={() => toggleAll(visibleIssues.map((i: any) => i.id))} />
              </th>
              <th className="px-4 py-3 font-medium">เลขใบเบิก</th>
              <th className="px-4 py-3 font-medium">วันที่/กำหนดคืน</th>
              <th className="px-4 py-3 font-medium">สมาชิก</th>
              <th className="px-4 py-3 font-medium">สินค้า</th>
              <th className="px-4 py-3 font-medium text-right">เบิก</th>
              <th className="px-4 py-3 font-medium text-right">คืนแล้ว</th>
              <th className="px-4 py-3 font-medium text-right">คงเหลือ</th>
              <th className="px-4 py-3 font-medium">สถานะ</th>
              <th className="px-4 py-3 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={10} className="py-8 text-center text-gray-400">กำลังโหลด...</td></tr>}
            {!isLoading && visibleIssues.length === 0 && <tr><td colSpan={10} className="py-8 text-center text-gray-400">{q ? 'ไม่พบที่ค้นหา' : 'ยังไม่มีรายการ'}</td></tr>}
            {visibleIssues.map((i: any) => {
              const returned = i.returned_good + i.returned_defect + i.returned_waste;
              const remaining = i.quantity - returned;
              const overdue = i.status !== 'closed' && i.due_date && i.due_date < new Date().toISOString().split('T')[0];
              return (
                <tr key={i.id} className={`border-b border-gray-50 hover:bg-gray-50 ${overdue ? 'bg-red-50' : selected.has(i.id) ? 'bg-blue-50/50' : ''}`}>
                  <td className="px-4 py-3"><input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} /></td>
                  <td className="px-4 py-3 font-mono text-xs text-blue-600 font-semibold">{i.code}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">
                    <div>{i.issued_at}</div>
                    {i.due_date && <div className={overdue ? 'text-red-600 font-medium' : 'text-gray-400'}>คืน: {i.due_date}</div>}
                    {i.created_by && <div className="text-gray-400">โดย {i.created_by}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-mono text-xs text-gray-500">{i.member_code}</span>{' '}
                    <span className="font-medium text-gray-800">{i.member_name}</span>
                    {i.member_nickname && <span className="text-xs text-gray-400"> ({i.member_nickname})</span>}
                  </td>
                  <td className="px-4 py-3 text-gray-600"><span className="inline-flex items-center gap-1.5">{i.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}{i.product_name}</span></td>
                  <td className="px-4 py-3 text-right font-medium">{i.quantity} {i.unit}<div><QtyAdjustBadge issue={i} onClick={() => setDetailId(i.id)} /></div></td>
                  <td className="px-4 py-3 text-right text-green-600">{returned}</td>
                  <td className="px-4 py-3 text-right">
                    <span className={remaining > 0 ? 'text-amber-600 font-medium' : 'text-green-600'}>{remaining}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={statusClass[i.status]}>{statusLabel[i.status]}</span>
                    {overdue && <span className="ml-1 text-red-500 text-xs">⚠️เกินกำหนด</span>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <button className="text-gray-400 hover:text-blue-600" onClick={() => setDetailId(i.id)}><Eye size={15} /></button>
                      <button className="text-gray-400 hover:text-amber-600" onClick={() => setEditing(i)}><Edit2 size={15} /></button>
                      <button className="text-gray-400 hover:text-green-600" onClick={() => openPrint(`/print?id=${i.id}`)}><Printer size={15} /></button>
                      <button className="text-gray-400 hover:text-red-600" onClick={() => setDeleting(i)}><Trash2 size={15} /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {!isLoading && (issues as any[]).length === 0 && <tr><td colSpan={10} className="py-8 text-center text-gray-400">ยังไม่มีรายการ</td></tr>}
          </tbody>
        </table>
      </div>
      </>}

      {showModal && (
        <CreateIssueModal
          members={members}
          products={products}
          stockMap={stockMap}
          onClose={() => setShowModal(false)}
          onCreated={handleCreated}
        />
      )}

      {qtyCell && (
        <QuickQtyEditor cell={qtyCell} onClose={() => setQtyCell(null)} onSaved={handleQtySaved} onOpenDetail={openDetail} />
      )}

      {rowCell && (
        <QuickRowEditor row={rowCell} members={members as any[]} onClose={() => setRowCell(null)} onSaved={handleQtySaved} onOpenDetail={openDetail} />
      )}

      {deleteRow && (
        <DeleteRowDialog row={deleteRow} onClose={() => setDeleteRow(null)} onDone={handleQtySaved} />
      )}
      {undoRow && (
        <UndoReturnDialog row={undoRow} onClose={() => setUndoRow(null)} onDone={handleQtySaved} />
      )}
      {lateNgRow && (
        <LateNgDialog row={lateNgRow} onClose={() => setLateNgRow(null)} onDone={handleQtySaved} />
      )}
      {moveLotCell && (
        <MoveLotDialog cell={moveLotCell} onClose={() => setMoveLotCell(null)} onDone={handleQtySaved} />
      )}
      {returnRow && (
        <QuickReturnModal row={returnRow} onClose={() => setReturnRow(null)} onSaved={handleQtySaved} />
      )}

      {/* วางหลังกล่องแก้จำนวน — กดดูรายละเอียดจากในกล่องแก้แล้วจะซ้อนขึ้นมาด้านบน */}
      {detailId && <DetailModal issue={detail} onClose={() => setDetailId(null)} />}

      {editing && (
        <EditIssueModal
          issue={editing}
          members={members}
          products={products}
          onClose={() => setEditing(null)}
          onSaved={handleCreated}
        />
      )}

      {deleting && (
        <DeleteIssueDialog
          issue={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={handleCreated}
        />
      )}
    </div>
  );
}
