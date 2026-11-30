import { useState, useEffect, useRef, useMemo, memo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { returnApi, issueApi, returnRequestApi, productApi } from '../api';
import { useNgGate } from '../components/NgWarning';
import { Plus, X, RotateCcw, AlertTriangle, Edit2, Trash2, Smartphone, Check, CheckCheck, Loader2 } from 'lucide-react';

// วันที่แบบสั้น dd/mm/yyyy (พ.ศ.)
function fmtDate(s: string) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}`;
}

function Modal({ title, onClose, children }: any) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white">
          <h3 className="font-semibold text-gray-800">{title}</h3>
          <button onClick={onClose}><X size={18} className="text-gray-400" /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/* ── Edit Return Modal ── */
function EditReturnModal({ ret, onClose, onSaved }: any) {
  const { register, handleSubmit } = useForm<any>({
    defaultValues: {
      returned_at: ret.returned_at,
      good_qty: ret.good_qty,
      ng_cut: ret.ng_cut ?? ret.defect_qty ?? 0,
      ng_factory: ret.ng_factory ?? 0,
      ng_rope: ret.ng_rope ?? 0,
      rework_qty: ret.rework_qty ?? 0,
      waste_qty: ret.waste_qty,
      lost_qty: ret.lost_qty ?? 0,
      uncut_qty: ret.uncut_qty ?? 0,
      ng_note: ret.ng_note || '',
      inspector: ret.inspector || '',
      notes: ret.notes || '',
    }
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const { gate, dialog } = useNgGate();
  const [siblings, setSiblings] = useState<any[] | null>(null); // รายการรับคืนคู่กัน (คืนพร้อมกัน) — รอถามว่าจะแก้งานดีให้ตรงกันด้วยไหม
  const [pendingGoodQty, setPendingGoodQty] = useState<any>(null);
  const [applying, setApplying] = useState(false);

  const onSubmit = async (data: any) => {
    // เตือน NG (ไม่นับรายการเดิมที่กำลังแก้ ใช้ค่าที่แก้ใหม่แทน)
    if (!(await gate({ returned_at: data.returned_at, exclude_return_id: ret.id,
      lines: [{ issue_id: ret.issue_id, ng_cut: data.ng_cut, ng_rope: data.ng_rope, good_qty: data.good_qty }] }))) return;
    setLoading(true); setError('');
    try {
      // เศษ/หาย ไม่มีช่องให้กรอกแล้ว — ส่งค่าเดิมกลับไปด้วย กันรายการเก่าถูกล้างเป็น 0 ตอนแก้ไขเรื่องอื่น
      const result = await returnApi.update(ret.id, { ...data, waste_qty: ret.waste_qty ?? 0, lost_qty: ret.lost_qty ?? 0 });
      if (result.siblings?.length > 0) {
        setSiblings(result.siblings);
        setPendingGoodQty(data.good_qty);
      } else {
        onSaved(); onClose();
      }
    } catch (e: any) {
      setError(e.response?.data?.error || 'เกิดข้อผิดพลาด');
    } finally { setLoading(false); }
  };

  const skipSiblings = () => { onSaved(); onClose(); };
  const applySiblings = async () => {
    setApplying(true);
    for (const s of siblings || []) {
      try {
        await returnApi.update(s.id, {
          returned_at: s.returned_at, good_qty: pendingGoodQty,
          ng_cut: s.ng_cut, ng_factory: s.ng_factory, waste_qty: s.waste_qty, lost_qty: s.lost_qty,
          inspector: s.inspector || '', notes: s.notes || '',
        });
      } catch { /* ข้ามรายการที่แก้ไม่ได้ (เช่นเกินจำนวนเบิกของใบนั้น) ไม่บล็อกรายการอื่น */ }
    }
    setApplying(false);
    onSaved(); onClose();
  };
  const deleteSiblings = async () => {
    setApplying(true);
    for (const s of siblings || []) {
      try { await returnApi.delete(s.id); } catch { /* ข้ามรายการที่ลบไม่ได้ ไม่บล็อกรายการอื่น */ }
    }
    setApplying(false);
    onSaved(); onClose();
  };

  if (siblings) {
    return (
      <Modal title={`แก้ไขรับคืน ${ret.code}`} onClose={onClose}>
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            พบรายการรับคืนอื่นที่คืนพร้อมกัน (คนเดียวกัน วันเดียวกัน งานดีเดิมเท่ากัน) <strong>{siblings.length}</strong> รายการ
            ต้องการแก้งานดีเป็น <strong className="text-green-600">{pendingGoodQty}</strong> ให้ตรงกันด้วยหรือไม่?
          </p>
          <div className="border rounded-xl divide-y">
            {siblings.map((s: any) => (
              <div key={s.id} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                <span><span className="font-mono text-xs text-green-600">{s.code}</span> {s.product_name}</span>
                <span className="text-gray-400">{s.good_qty} {s.unit}</span>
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
    <Modal title={`แก้ไขรับคืน ${ret.code}`} onClose={onClose}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="bg-gray-50 rounded-lg p-3 text-sm">
          <p><span className="text-gray-500">อ้างใบเบิก: </span><strong className="text-blue-600">{ret.issue_code}</strong> — {ret.member_name}</p>
          <p className="text-gray-500 text-xs mt-0.5">{ret.product_name}</p>
        </div>
        <div>
          <label className="label">วันที่คืน *</label>
          <input type="date" className="input" {...register('returned_at', { required: true })} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">งานดี * <span className="text-[11px] text-gray-400 font-normal">(รวมงานแก้ไข)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('good_qty', { required: true })} />
          </div>
          <div>
            <label className="label text-amber-700">งานแก้ไข <span className="text-[11px] text-gray-400 font-normal">(หักค่าแรง %)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('rework_qty')} />
          </div>
          <div>
            <label className="label text-amber-600">งาน NG โรงงาน <span className="text-[11px] text-gray-400 font-normal">(ไม่ปรับ)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('ng_factory')} />
          </div>
          <div>
            <label className="label text-rose-600">NG โดยสมาชิก <span className="text-[11px] text-gray-400 font-normal">(มีค่าปรับ)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('ng_cut')} />
          </div>
          <div>
            <label className="label text-rose-600">NG ดึงเชือก <span className="text-[11px] text-gray-400 font-normal">(มีค่าปรับ)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('ng_rope')} />
          </div>
          <div>
            <label className="label text-slate-700">ไม่ได้ตัด <span className="text-[11px] text-gray-400 font-normal">(ไม่จ่ายค่าแรง · กลับเป็นของรอเบิก)</span></label>
            <input type="number" step="0.01" min="0" className="input" {...register('uncut_qty')} />
          </div>
        </div>
        <div>
          <label className="label text-rose-600">รายละเอียด NG โดยสมาชิก <span className="text-[11px] text-gray-400 font-normal">(เช่น ตัดโดนอะไร — ขึ้นในใบเสร็จค่าแรง)</span></label>
          <input className="input" maxLength={120} {...register('ng_note')} />
        </div>
        <div>
          <label className="label">ผู้ตรวจรับ</label>
          <input className="input" {...register('inspector')} />
        </div>
        <div>
          <label className="label">หมายเหตุ</label>
          <input className="input" {...register('notes')} />
        </div>
        {error && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-600">{error}</div>}
        {dialog}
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

/* ── Delete Return Dialog ── */
function DeleteReturnDialog({ ret, onClose, onDeleted }: any) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [siblings, setSiblings] = useState<any[] | null>(null);
  const [applying, setApplying] = useState(false);

  const doDelete = async () => {
    setLoading(true); setError('');
    try {
      const result = await returnApi.delete(ret.id);
      if (result.siblings?.length > 0) { setSiblings(result.siblings); }
      else { onDeleted(); onClose(); }
    } catch (e: any) { setError(e.response?.data?.error || 'เกิดข้อผิดพลาด'); setLoading(false); }
  };

  const skipSiblings = () => { onDeleted(); onClose(); };
  const deleteSiblingsToo = async () => {
    setApplying(true);
    for (const s of siblings || []) {
      try { await returnApi.delete(s.id); } catch { /* ข้ามรายการที่ลบไม่ได้ ไม่บล็อกรายการอื่น */ }
    }
    setApplying(false);
    onDeleted(); onClose();
  };

  if (siblings) {
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-red-100 rounded-lg shrink-0"><Trash2 size={20} className="text-red-600" /></div>
            <div>
              <h3 className="font-semibold text-gray-800">ลบทั้งชุดด้วยไหม?</h3>
              <p className="text-sm text-gray-500 mt-0.5">ลบ {ret.code} แล้ว</p>
            </div>
          </div>
          <p className="text-sm text-gray-700">
            พบรายการรับคืนอื่นที่คืนพร้อมกัน (คนเดียวกัน วันเดียวกัน งานดีเดิมเท่ากัน) <strong>{siblings.length}</strong> รายการ
            ต้องการลบรายการเหล่านี้ด้วยหรือไม่?
          </p>
          <div className="border rounded-xl divide-y max-h-40 overflow-y-auto">
            {siblings.map((s: any) => (
              <div key={s.id} className="px-3 py-2 text-sm flex items-center justify-between gap-2">
                <span><span className="font-mono text-xs text-green-600">{s.code}</span> {s.product_name}</span>
                <span className="text-gray-400">{s.good_qty} {s.unit}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-2 justify-end pt-1">
            <button className="btn-secondary" disabled={applying} onClick={skipSiblings}>ไม่ต้อง ลบแค่รายการนี้</button>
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
            <h3 className="font-semibold text-gray-800">ลบรายการรับคืน</h3>
            <p className="text-sm text-gray-500 mt-0.5">{ret.code} — {ret.member_name}</p>
          </div>
        </div>
        <p className="text-sm text-gray-600">ลบรายการคืนนี้? สถานะใบเบิกจะถูกคำนวณใหม่อัตโนมัติ</p>
        {error && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-600">{error}</div>}
        <div className="flex gap-2 justify-end">
          <button className="btn-secondary" onClick={onClose} disabled={loading}>ยกเลิก</button>
          <button className="btn-danger" onClick={doDelete} disabled={loading}>{loading ? 'กำลังลบ...' : 'ลบ'}</button>
        </div>
      </div>
    </div>
  );
}

import ProductMonthCards from '../components/ProductMonthCards';
import PeriodToggle from '../components/PeriodToggle';
import ExportExcelButton from '../components/ExportExcelButton';
import DateRangeFilter, { DateFilterValue, dateFilterLabel } from '../components/DateRangeFilter';
import BulkActionBar from '../components/BulkActionBar';
import { useBulkSelect, bulkDelete, bulkDeleteSummary } from '../utils/bulkSelect';
import { useDebounced } from '../utils/useDebounced';

/* ── แถวคำขอคืนงานที่สมาชิกส่งเองผ่านลิงก์ (รอเจ้าหน้าที่ตรวจนับของจริงแล้วยืนยัน) ── */
function PendingRequestRow({ req, onDone, onChange }: { req: any; onDone: () => void; onChange: (id: number, data: any) => void }) {
  const [good, setGood] = useState(String(req.good_qty ?? 0));
  const [ngCut, setNgCut] = useState(String(req.ng_cut ?? 0));
  const [ngFactory, setNgFactory] = useState(String(req.ng_factory ?? 0));
  const [waste, setWaste] = useState(String(req.waste_qty ?? 0));
  const [lost, setLost] = useState(String(req.lost_qty ?? 0));
  const [returnedAt, setReturnedAt] = useState(req.returned_at || new Date().toISOString().split('T')[0]);
  const [busy, setBusy] = useState<'confirm' | 'reject' | null>(null);
  const [error, setError] = useState('');
  const { gate, dialog } = useNgGate();

  // แจ้งค่าล่าสุดของแถวนี้ขึ้นไปให้ปุ่ม "ยืนยันทั้งหมด" ด้านบนใช้ตอนกด (แก้ตัวเลขไว้ก่อนแล้วค่อยกดยืนยันทั้งหมดทีเดียวได้)
  useEffect(() => {
    onChange(req.id, { good_qty: good, ng_cut: ngCut, ng_factory: ngFactory, waste_qty: waste, lost_qty: lost, returned_at: returnedAt });
  }, [good, ngCut, ngFactory, waste, lost, returnedAt]);

  const confirm = async () => {
    if (!(await gate({ returned_at: returnedAt, lines: [{ issue_id: req.issue_id, ng_cut: ngCut, good_qty: good }] }))) return;
    setBusy('confirm'); setError('');
    try {
      await returnRequestApi.confirm(req.id, { good_qty: good, ng_cut: ngCut, ng_factory: ngFactory, waste_qty: waste, lost_qty: lost, returned_at: returnedAt });
      onDone();
    } catch (e: any) { setError(e.response?.data?.error || 'ยืนยันไม่สำเร็จ'); setBusy(null); }
  };
  const reject = async () => {
    setBusy('reject'); setError('');
    try { await returnRequestApi.reject(req.id); onDone(); }
    catch (e: any) { setError(e.response?.data?.error || 'ปฏิเสธไม่สำเร็จ'); setBusy(null); }
  };

  const numField = (label: string, val: string, set: (v: string) => void, cls = '') => (
    <div className="w-20 shrink-0">
      <label className="block text-[10px] text-gray-400">{label}</label>
      <input type="number" className={`input !py-1.5 !min-h-0 text-sm ${cls}`} value={val} onChange={e => set(e.target.value)} />
    </div>
  );

  return (
    <div className="p-3.5 border-b last:border-0 bg-amber-50/40">
      {dialog}
      <div className="flex items-center gap-2 flex-wrap">
        {req.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: req.color }} />}
        <span className="font-semibold text-gray-800">{req.member_name}</span>
        {req.member_nickname && <span className="text-gray-400 text-sm">({req.member_nickname})</span>}
        <span className="text-gray-400">·</span>
        <span className="text-gray-600 text-sm">{req.product_name}</span>
        <span className="text-gray-400">·</span>
        <span className="text-xs text-gray-400">อ้างใบเบิก {req.issue_code}</span>
        <span className="ml-auto text-xs text-gray-400">{fmtDate(req.submitted_at)}</span>
      </div>
      <div className="flex items-end gap-2 mt-2 flex-wrap">
        {numField('งานดี', good, setGood, 'font-semibold text-green-700')}
        {numField('NG โดยสมาชิก', ngCut, setNgCut)}
        {numField('NG โรงงาน', ngFactory, setNgFactory)}
        <div className="w-36 shrink-0">
          <label className="block text-[10px] text-gray-400">วันที่คืน</label>
          <input type="date" className="input !py-1.5 !min-h-0 text-sm" value={returnedAt} onChange={e => setReturnedAt(e.target.value)} />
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

function PendingRequestsPanel() {
  const qc = useQueryClient();
  const { data: pending = [] } = useQuery({
    queryKey: ['return-requests', 'pending'],
    queryFn: () => returnRequestApi.list('pending'),
    refetchInterval: 20000,
  });
  const valuesRef = useRef<Record<number, any>>({});
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [bulkError, setBulkError] = useState('');

  const onDone = () => {
    qc.invalidateQueries({ queryKey: ['return-requests'] });
    qc.invalidateQueries({ queryKey: ['returns'] });
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['issues-open'] });
    qc.invalidateQueries({ queryKey: ['issues-partial'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };
  const handleRowChange = (id: number, data: any) => { valuesRef.current[id] = data; };
  const { gate, dialog } = useNgGate();

  const confirmAll = async () => {
    setConfirmingAll(true); setBulkError('');
    const failed: string[] = [];
    for (const r of pending as any[]) {
      const v = valuesRef.current[r.id] || {};
      // มี NG -> เด้งเตือนทีละคำขอ (กดกลับไปแก้ไข = ข้ามคำขอนั้นไว้ก่อน)
      if (!(await gate({ returned_at: v.returned_at || r.returned_at || new Date().toISOString().split('T')[0],
        lines: [{ issue_id: r.issue_id, ng_cut: v.ng_cut ?? r.ng_cut, good_qty: v.good_qty ?? r.good_qty }] }))) continue;
      try { await returnRequestApi.confirm(r.id, v); }
      catch (e: any) { failed.push(`${r.member_name} · ${r.product_name}: ${e.response?.data?.error || 'ผิดพลาด'}`); }
    }
    setConfirmingAll(false);
    onDone();
    setBulkError(failed.length ? failed.join('\n') : '');
  };

  if ((pending as any[]).length === 0) return null;
  return (
    <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 overflow-hidden">
      {dialog}
      <div className="px-4 py-3 bg-amber-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Smartphone size={16} className="text-amber-700" />
          <span className="font-semibold text-amber-800 text-sm">คำขอคืนงานจากสมาชิก (ผ่านลิงก์มือถือ) — รอตรวจสอบ {(pending as any[]).length} รายการ</span>
        </div>
        {(pending as any[]).length > 1 && (
          <button type="button" disabled={confirmingAll} onClick={confirmAll}
            className="btn-primary btn-sm flex items-center gap-1.5">
            {confirmingAll ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
            ยืนยันทั้งหมด ({(pending as any[]).length})
          </button>
        )}
      </div>
      <p className="px-4 pt-2 text-xs text-amber-700">ตรวจนับของจริงก่อน แก้ไขจำนวนให้ตรงได้ที่นี่ แล้วกดยืนยัน — ยอดจะเข้าระบบก็ต่อเมื่อกดยืนยันแล้วเท่านั้น (แก้ไว้หลายแถวแล้วกด "ยืนยันทั้งหมด" ทีเดียวได้)</p>
      {bulkError && <p className="px-4 pt-2 text-xs text-rose-600 whitespace-pre-line">ยืนยันไม่สำเร็จบางรายการ:{'\n'}{bulkError}</p>}
      <div>
        {(pending as any[]).map((r: any) => <PendingRequestRow key={r.id} req={r} onDone={onDone} onChange={handleRowChange} />)}
      </div>
    </div>
  );
}

/* ตารางรายการรับคืนทีละใบ — ใช้ทั้งแท็บ "รับคืนงาน" และมุมมอง "รับคืนทีละใบ" ฝั่งเบิกงาน */
function ReturnTable({ rows, isLoading, selected, toggle, toggleAll, onEdit, onDelete }: {
  rows: any[]; isLoading: boolean; selected: Set<number>;
  toggle: (id: number) => void; toggleAll: (ids: number[]) => void;
  onEdit: (r: any) => void; onDelete: (r: any) => void;
}) {
  return (
    <div className="card p-0 overflow-x-auto">
      <table className="w-full text-sm min-w-[860px]">
        <thead className="bg-gray-50 border-b">
          <tr className="text-left text-xs text-gray-500">
            <th className="px-4 py-3 w-8">
              <input type="checkbox" checked={rows.length > 0 && rows.every((r: any) => selected.has(r.id))}
                onChange={() => toggleAll(rows.map((r: any) => r.id))} />
            </th>
            <th className="px-4 py-3 font-medium">เลขที่คืน</th>
            <th className="px-4 py-3 font-medium">อ้างใบเบิก</th>
            <th className="px-4 py-3 font-medium">วันที่เบิก</th>
            <th className="px-4 py-3 font-medium">วันที่คืน</th>
            <th className="px-4 py-3 font-medium">สมาชิก</th>
            <th className="px-4 py-3 font-medium">สินค้า</th>
            <th className="px-4 py-3 font-medium text-right">งานดี</th>
            <th className="px-4 py-3 font-medium text-right text-rose-500">NG โดยสมาชิก</th>
            <th className="px-4 py-3 font-medium text-right text-amber-600">NG โรงงาน</th>
            <th className="px-4 py-3 font-medium">ผู้ตรวจ</th>
            <th className="px-4 py-3 font-medium"></th>
          </tr>
        </thead>
        <tbody>
          {isLoading && <tr><td colSpan={12} className="py-8 text-center text-gray-400">กำลังโหลด...</td></tr>}
          {rows.map((r: any) => (
            <ReturnRow key={r.id} r={r} checked={selected.has(r.id)}
              onToggle={toggle} onEdit={onEdit} onDelete={onDelete} />
          ))}
          {!isLoading && rows.length === 0 && <tr><td colSpan={12} className="py-8 text-center text-gray-400">ยังไม่มีรายการ</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

/* รายการรับคืนทีละใบแบบสำเร็จรูป (โหลดเอง แก้/ลบ/ลบหลายรายการได้) — ใช้ตัวกรองวันที่และคำค้นของหน้าที่เรียก */
export function ReturnList({ dateFilter, search }: { dateFilter: DateFilterValue; search: string }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<any>(null);
  const [deleting, setDeleting] = useState<any>(null);
  const { selected, toggle, toggleAll, clear } = useBulkSelect();
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const { data: raw = [], isLoading } = useQuery({ queryKey: ['returns', dateFilter], queryFn: () => returnApi.list(dateFilter) });
  const q = search.trim().toLowerCase();
  const rows = useMemo(() => (raw as any[]).filter((r: any) => !q
    || [r.code, r.issue_code, r.member_name, r.member_nickname, r.product_name].some(v => String(v || '').toLowerCase().includes(q))), [raw, q]);
  // การแก้/ลบรับคืน เปลี่ยนสถานะใบเบิกและยอดรอแจกจ่ายด้วย
  const refetch = () => ['returns', 'issues', 'issues-open', 'issues-partial', 'dashboard', 'receive-lots', 'stock-flow', 'stock-ledger']
    .forEach(key => qc.invalidateQueries({ queryKey: [key] }));
  const removeSelected = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || !confirm(`ลบรายการรับคืนที่เลือกไว้ ${ids.length} รายการ?`)) return;
    setBulkDeleting(true);
    const result = await bulkDelete(ids, (id) => returnApi.delete(id));
    setBulkDeleting(false);
    clear();
    refetch();
    alert(bulkDeleteSummary(result));
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-stone-600">
        รายการรับคืน {rows.length.toLocaleString('th-TH')} รายการ · {!dateFilter.date && !dateFilter.from && !dateFilter.to ? 'ทุกวันที่' : dateFilterLabel(dateFilter)}
        {dateFilter.date?.length === 7 && ' (นับตามรอบจ่ายค่าแรง)'}
      </p>
      <BulkActionBar count={selected.size} onDelete={removeSelected} onClear={clear} deleting={bulkDeleting} />
      <ReturnTable rows={rows} isLoading={isLoading} selected={selected} toggle={toggle} toggleAll={toggleAll}
        onEdit={setEditing} onDelete={setDeleting} />
      {editing && <EditReturnModal ret={editing} onClose={() => setEditing(null)} onSaved={refetch} />}
      {deleting && <DeleteReturnDialog ret={deleting} onClose={() => setDeleting(null)} onDeleted={refetch} />}
    </div>
  );
}

export default function Returns() {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [searchIssue, setSearchIssue] = useState('');
  const [issueDayFilter, setIssueDayFilter] = useState('');   // filter ตามวันที่เบิก
  const [lines, setLines] = useState<any[]>([]); // { issue, good_qty, ng_cut, ng_factory, waste_qty }
  const [saving, setSaving] = useState(false);
  const [editingReturn, setEditingReturn] = useState<any>(null);
  const [deletingReturn, setDeletingReturn] = useState<any>(null);
  const { selected, toggle, toggleAll, clear } = useBulkSelect();
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const refetchAll = () => {
    qc.invalidateQueries({ queryKey: ['returns'] });
    qc.invalidateQueries({ queryKey: ['issues'] });
    qc.invalidateQueries({ queryKey: ['issues-open'] });
    qc.invalidateQueries({ queryKey: ['issues-partial'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const handleBulkDelete = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || !confirm(`ลบรายการรับคืนที่เลือกไว้ ${ids.length} รายการ?`)) return;
    setBulkDeleting(true);
    const result = await bulkDelete(ids, (id) => returnApi.delete(id));
    setBulkDeleting(false);
    clear();
    refetchAll();
    alert(bulkDeleteSummary(result));
  };

  // ตั้งต้นที่เดือนปัจจุบัน ไม่ใช่ทั้งหมด — ดึงทั้งประวัติ (2,000+ รายการ) ทำให้หน้าหน่วงมากบนเครื่องช้า
  // เลือก "ทุกวันที่" เองได้ถ้าต้องการดูย้อนหลัง
  // (ดู ReturnRow ด้านล่างไฟล์ — แยกเป็น memo component เพื่อไม่ให้ 800+ แถวถูกเรนเดอร์ใหม่ทุกครั้งที่พิมพ์)
  const thisMonth = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
  const [dateFilter, setDateFilter] = useState<DateFilterValue>({ date: thisMonth });
  // เดือนที่เลือกล่าสุด — กดกลับจาก "สะสมทั้งหมด" แล้วได้เดือนเดิม
  const lastMonth = useRef(thisMonth);
  if (dateFilter.date?.length === 7) lastMonth.current = dateFilter.date;
  const [filterKey, setFilterKey] = useState(0);   // ให้ช่องตัวกรองวันที่รีเซ็ตตามเมื่อกดปุ่มสลับ
  const pickPeriod = (v: DateFilterValue) => { setDateFilter(v); setFilterKey(k => k + 1); };
  const { data: allProducts = [] } = useQuery({ queryKey: ['products'], queryFn: productApi.list });
  const [search, setSearch] = useState('');
  const searchDebounced = useDebounced(search, 250);
  const { data: returnsRaw = [], isLoading } = useQuery({ queryKey: ['returns', dateFilter], queryFn: () => returnApi.list(dateFilter) });
  // ค้นหา: เลขที่คืน / เลขใบเบิก / ชื่อ-สกุล / ชื่อเล่น / สินค้า
  const rq = searchDebounced.trim().toLowerCase();
  const returns_ = useMemo(() => (returnsRaw as any[]).filter((r: any) => !rq
    || String(r.code || '').toLowerCase().includes(rq)
    || String(r.issue_code || '').toLowerCase().includes(rq)
    || String(r.member_name || '').toLowerCase().includes(rq)
    || String(r.member_nickname || '').toLowerCase().includes(rq)
    || String(r.product_name || '').toLowerCase().includes(rq)), [returnsRaw, rq]);
  const { data: openIssues = [] } = useQuery({
    queryKey: ['issues-open'],
    queryFn: () => issueApi.list({ status: 'pending' })
  });
  const { data: partialIssues = [] } = useQuery({
    queryKey: ['issues-partial'],
    queryFn: () => issueApi.list({ status: 'partial' })
  });

  // useMemo ทั้งหมด — ของเดิมคำนวณใหม่ทุกครั้งที่ state ใดๆ ขยับ (พิมพ์ค้นหา/ติ๊ก checkbox/เปิดกล่อง)
  // ทั้งที่ใบเบิกค้างมี 175 ใบ และตารางรับคืนมี 800+ แถว
  const allOpenIssues = useMemo(
    () => [...(openIssues as any[]), ...(partialIssues as any[])],
    [openIssues, partialIssues]);

  const searchIssueDebounced = useDebounced(searchIssue, 200);   // พิมพ์ค้นใบเบิกไม่ต้องกรองใหม่ทุกตัวอักษร
  const filtered = useMemo(() => (searchIssueDebounced
    ? allOpenIssues.filter((i: any) => {
        const q = searchIssueDebounced.toLowerCase();
        return i.code.toLowerCase().includes(q)
          || i.member_name.toLowerCase().includes(q)
          || i.member_code.toLowerCase().includes(q)
          || (i.member_nickname ?? '').toLowerCase().includes(q);
      })
    : allOpenIssues
  )
    .filter((i: any) => !issueDayFilter || String(i.issued_at || '').slice(0, 10) === issueDayFilter)  // filter วันที่เบิก
    .filter((i: any) => !lines.some(l => l.issue.id === i.id))  // ซ่อนใบที่เลือกแล้ว
    .sort((a: any, b: any) => String(b.issued_at || '').localeCompare(String(a.issued_at || ''))),     // ใบเบิกล่าสุดขึ้นก่อน
    [allOpenIssues, searchIssueDebounced, issueDayFilter, lines]);

  // สรุปยอดหัวหน้า — เดิมคำนวณคาไว้ใน JSX เลยวิ่งใหม่ทุกครั้งที่เรนเดอร์ (ไล่ 800+ แถวทุกรอบ)
  const returnSummary = useMemo(() => ({
    groups: Object.values((returns_ as any[]).reduce((a: any, r: any) => {
      const k = r.product_name; (a[k] ??= { name: k, qty: 0 }).qty += Number(r.good_qty) || 0; return a;
    }, {})) as any[],
    memberCount: new Set((returns_ as any[]).map((r: any) => r.member_name)).size,
  }), [returns_]);

  // วันที่เบิกที่มีใบค้างอยู่ (ให้เลือกใน dropdown พร้อมจำนวนใบ)
  const issueDays = useMemo(() => Object.entries(allOpenIssues.reduce((a: any, i: any) => {
    const d = String(i.issued_at || '').slice(0, 10);
    if (d) a[d] = (a[d] || 0) + 1;
    return a;
  }, {})).sort((x, y) => y[0].localeCompare(x[0])) as [string, number][], [allOpenIssues]);

  const { register, handleSubmit, reset } = useForm<any>({
    defaultValues: { returned_at: new Date().toISOString().split('T')[0] }
  });

  const remainOf = (i: any) => i.quantity - (i.returned_good + i.returned_defect + i.returned_waste);
  // ค่าเริ่มต้น = คืนครบ ไม่มีงานเสีย (งานดี = คงเหลือ) — hasDefect=false จะซ่อนช่องกรอกตัวเลข
  // เลือกใบเบิกแล้ว "คงคำค้นหาไว้" เพื่อเลือกใบถัดไปของคนเดียวกันได้เลย ไม่ต้องพิมพ์ใหม่
  const addIssue = (i: any) => { setLines(l => [...l, { issue: i, good_qty: remainOf(i), ng_cut: 0, ng_factory: 0, ng_rope: 0, rework_qty: 0, waste_qty: 0, lost_qty: 0, uncut_qty: 0, ng_note: '', hasDefect: false }]); };
  const removeIssue = (id: number) => setLines(l => l.filter(x => x.issue.id !== id));
  const updateLine = (id: number, field: string, val: any) =>
    setLines(l => l.map(x => x.issue.id === id ? { ...x, [field]: val } : x));
  // สลับโหมด "มีงานเสีย": เปิด = ให้กรอกเอง · ปิด = คืนครบ (งานดี=คงเหลือ, เสีย/เศษ=0)
  const toggleDefect = (i: any, on: boolean) =>
    setLines(l => l.map(x => x.issue.id === i.id
      ? (on ? { ...x, hasDefect: true } : { ...x, hasDefect: false, good_qty: remainOf(i), ng_cut: 0, ng_factory: 0, ng_rope: 0, rework_qty: 0, waste_qty: 0, lost_qty: 0, uncut_qty: 0, ng_note: '' })
      : x));
  // งานแก้ไขอยู่ในงานดีแล้ว ไม่บวกซ้ำ
  const lineTotal = (l: any) => (parseFloat(l.good_qty) || 0) + (parseFloat(l.ng_cut) || 0) + (parseFloat(l.ng_factory) || 0) + (parseFloat(l.ng_rope) || 0) + (parseFloat(l.waste_qty) || 0) + (parseFloat(l.lost_qty) || 0) + (parseFloat(l.uncut_qty) || 0);

  const { gate, dialog } = useNgGate();   // เตือน "NG ครั้งที่" + ค่าปรับ ก่อนยืนยัน
  const closeModal = () => { setShowModal(false); setError(''); setWarning(''); setLines([]); setSearchIssue(''); setIssueDayFilter(''); reset(); };

  const submit = handleSubmit(async (shared: any) => {
    if (lines.length === 0) { setError('กรุณาเลือกใบเบิกอย่างน้อย 1 ใบ'); return; }
    if (!(await gate({ returned_at: shared.returned_at,
      lines: lines.map(l => ({ issue_id: l.issue.id, ng_cut: l.ng_cut, ng_rope: l.ng_rope, good_qty: l.good_qty })) }))) return;
    setSaving(true); setError('');
    const warnings: string[] = [];
    try {
      // ส่งทุกใบไปในรอบเดียว — เดิมยิงทีละใบเรียงกัน คืนทั้งชุด 4 รุ่นต้องรอ 4 รอบ (เกือบ 1 วินาที)
      const res = await returnApi.createBatch({
        returned_at: shared.returned_at, inspector: shared.inspector, notes: shared.notes,
        lines: lines.map(l => ({
          issue_id: l.issue.id,
          good_qty: l.good_qty || 0, ng_cut: l.ng_cut || 0, ng_factory: l.ng_factory || 0,
          ng_rope: l.ng_rope || 0, rework_qty: l.rework_qty || 0,
          waste_qty: l.waste_qty || 0, lost_qty: l.lost_qty || 0,
          uncut_qty: l.uncut_qty || 0, ng_note: (parseFloat(l.ng_cut) || 0) > 0 ? String(l.ng_note || '').trim() : '',
        })),
      });
      for (const w of (res.warnings || [])) warnings.push(`${w.code}: ${w.warning}`);
      for (const f of (res.failed || [])) warnings.push(`${f.code || f.issue_id}: ${f.error}`);
      refetchAll();
      if (warnings.length) { setWarning(warnings.join('\n')); setLines([]); }
      else { closeModal(); }
    } catch (e: any) {
      setError(e.response?.data?.error || 'เกิดข้อผิดพลาด');
    } finally { setSaving(false); }
  });

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-end flex-wrap gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <input className="input w-52 text-sm" placeholder="🔍 เลขที่คืน/ใบเบิก/ชื่อ/ชื่อเล่น" value={search} onChange={e => setSearch(e.target.value)} />
          <DateRangeFilter key={filterKey} value={dateFilter} onChange={setDateFilter} />
          <ExportExcelButton filename="รับคืนงาน" rows={(returns_ as any[]).map(r => ({
            'เลขที่คืน': r.code, 'อ้างใบเบิก': r.issue_code, 'วันที่เบิก': r.issued_at || '', 'วันที่คืน': r.returned_at,
            'สมาชิก': r.member_name, 'ชื่อเล่น': r.member_nickname || '', 'สินค้า': r.product_name,
            'งานดี': r.good_qty, 'งานแก้ไข': r.rework_qty ?? 0, 'NG โดยสมาชิก': r.ng_cut ?? r.defect_qty, 'รายละเอียด NG': r.ng_note || '', 'NG ดึงเชือก': r.ng_rope ?? 0, 'NG โรงงาน': r.ng_factory ?? 0, 'ไม่ได้ตัด': r.uncut_qty ?? 0,
            'ผู้ตรวจ': r.inspector || '', 'ผู้บันทึก': r.created_by || '',
          }))} />
          <button className="btn-primary btn-sm flex items-center gap-2" onClick={() => { setShowModal(true); setWarning(''); }}>
            <Plus size={16} /> บันทึกรับคืน
          </button>
        </div>
      </div>

      <PendingRequestsPanel />

      {/* สลับดูยอดรายเดือน (ตามรอบจ่ายค่าแรง) หรือยอดสะสม — การ์ดกับตารางใช้ช่วงเดียวกัน */}
      <div><PeriodToggle value={dateFilter} month={lastMonth.current} onChange={pickPeriod} /></div>
      {!isLoading && <ProductMonthCards verb="งานดีคืน" memberCount={returnSummary.memberCount}
        groups={returnSummary.groups.map((g: any) => {
          const p: any = (allProducts as any[]).find((x: any) => x.name === g.name);
          return { ...g, color: p?.color, unit: p?.unit, project: p?.project };
        })}
        period={!dateFilter.date && !dateFilter.from && !dateFilter.to ? 'สะสมทั้งหมด' : dateFilterLabel(dateFilter)} />}

      <BulkActionBar count={selected.size} onDelete={handleBulkDelete} onClear={clear} deleting={bulkDeleting} />

      <ReturnTable rows={returns_ as any[]} isLoading={isLoading} selected={selected} toggle={toggle} toggleAll={toggleAll}
        onEdit={setEditingReturn} onDelete={setDeletingReturn} />

      {showModal && (
        <Modal title="บันทึกรับคืนงาน" onClose={closeModal}>
          {warning ? (
            <div className="space-y-4">
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex gap-3">
                <AlertTriangle size={20} className="text-amber-500 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-amber-800">แจ้งเตือนของเสีย</p>
                  <p className="text-sm text-amber-700 mt-1 whitespace-pre-line">{warning}</p>
                  <p className="text-xs text-amber-600 mt-2">บันทึกเรียบร้อยแล้ว กรุณาแจ้งสมาชิกก่อนรับเบิกครั้งถัดไป</p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button className="btn-primary" onClick={closeModal}>รับทราบ</button>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-3">
              <div>
                <label className="label">วันที่คืน *</label>
                <input type="date" className="input" {...register('returned_at', { required: true })} />
              </div>

              {/* Add outstanding issues — search + date filter + list */}
              <div>
                <label className="label">เพิ่มใบเบิกที่จะรับคืน ({filtered.length} ใบที่เลือกได้)</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input className="input" placeholder="🔍 ค้นหา เลขที่ / ชื่อ-สกุล / ชื่อเล่น"
                    value={searchIssue} onChange={e => setSearchIssue(e.target.value)} />
                  <select className={`input ${issueDayFilter ? '!border-blue-400 !bg-blue-50' : ''}`}
                    value={issueDayFilter} onChange={e => setIssueDayFilter(e.target.value)}>
                    <option value="">📅 วันที่เบิก — ทุกวัน</option>
                    {issueDays.map(([d, n]) => <option key={d} value={d}>เบิกเมื่อ {fmtDate(d)} ({n} ใบ)</option>)}
                  </select>
                </div>
                {(issueDayFilter || searchIssue) && (
                  <p className="text-xs text-blue-600 mt-1 flex items-center gap-2 flex-wrap">
                    {searchIssue && <>ค้นหา "{searchIssue}" <button type="button" className="underline text-gray-500 hover:text-gray-700" onClick={() => setSearchIssue('')}>ล้างคำค้นหา</button></>}
                    {issueDayFilter && <>เฉพาะวันที่เบิก {fmtDate(issueDayFilter)} <button type="button" className="underline text-gray-500 hover:text-gray-700" onClick={() => setIssueDayFilter('')}>ล้างวันที่</button></>}
                  </p>
                )}
                <div className="border rounded-lg mt-1 max-h-44 overflow-y-auto">
                  {filtered.length === 0 && (
                    <div className="px-3 py-5 text-center text-gray-400 text-sm">
                      {allOpenIssues.length === 0 ? 'ไม่มีใบเบิกที่ค้างอยู่' : 'เลือกครบแล้ว หรือไม่พบที่ค้นหา'}
                    </div>
                  )}
                  {filtered.map((i: any) => {
                    const rem = remainOf(i);
                    const overdue = i.due_date && i.due_date < new Date().toISOString().split('T')[0];
                    return (
                      <button key={i.id} type="button" onClick={() => addIssue(i)}
                        className="w-full text-left px-3 py-2.5 text-sm hover:bg-blue-50 border-b last:border-b-0 flex items-center justify-between gap-2">
                        <span className="min-w-0">
                          <span className="font-mono text-blue-600 text-xs">{i.code}</span>{' '}
                          <span className="font-medium">{i.member_name}</span>
                          {i.member_nickname && i.member_nickname !== i.member_name && <span className="text-gray-400">{' '}({i.member_nickname})</span>}
                          <span className="text-gray-500 block text-xs inline-flex items-center gap-1">{i.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: i.color }} />}{i.product_name}</span>
                          {i.issued_at && <span className="text-gray-400 block text-[11px]">📅 เบิกเมื่อ {fmtDate(i.issued_at)}</span>}
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="text-amber-600 font-medium text-sm">เหลือ {rem}</span>
                          <span className="text-gray-400 text-xs block">{i.unit}{overdue && ' ⚠️เกินกำหนด'}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected issue lines */}
              {lines.map((l: any) => {
                const rem = remainOf(l.issue);
                const total = lineTotal(l);
                return (
                  <div key={l.issue.id} className="border border-blue-200 bg-blue-50/50 rounded-xl p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-sm">
                        <span className="font-mono text-blue-600 text-xs">{l.issue.code}</span>{' '}
                        <span className="font-medium">{l.issue.member_name}</span>
                        <span className="text-gray-500 block text-xs inline-flex items-center gap-1">{l.issue.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: l.issue.color }} />}{l.issue.product_name} · คงเหลือ <strong className="text-amber-600">{rem}</strong> {l.issue.unit}</span>
                        {l.issue.issued_at && <span className="text-gray-400 block text-[11px]">📅 เบิกเมื่อ {fmtDate(l.issue.issued_at)}</span>}
                      </div>
                      <button type="button" onClick={() => removeIssue(l.issue.id)} className="shrink-0 p-1.5 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg"><Trash2 size={16} /></button>
                    </div>
                    {!l.hasDefect ? (
                      <div className="flex items-center justify-between gap-2 bg-green-50 border border-green-200 rounded-lg px-3 py-2.5">
                        <span className="text-sm text-green-700">✅ คืนครบ <strong>{rem}</strong> {l.issue.unit} (ไม่มีงานเสีย)</span>
                        <button type="button" onClick={() => toggleDefect(l.issue, true)}
                          className="shrink-0 text-xs font-medium text-rose-600 bg-white border border-rose-200 hover:bg-rose-50 px-2.5 py-1.5 rounded-lg">
                          + มีงานเสีย
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-end">
                          <button type="button" onClick={() => toggleDefect(l.issue, false)} className="text-xs text-green-600 hover:underline">↩ คืนครบ ไม่มีงานเสีย</button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-xs text-gray-500">งานดี * (รวมงานแก้ไข)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.good_qty} onChange={e => updateLine(l.issue.id, 'good_qty', e.target.value)} />
                          </div>
                          <div>
                            <label className="text-xs text-amber-700">งานแก้ไข (หักค่าแรง %)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.rework_qty} onChange={e => updateLine(l.issue.id, 'rework_qty', e.target.value)} />
                          </div>
                          <div>
                            <label className="text-xs text-amber-600">งาน NG โรงงาน (ไม่ปรับ)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.ng_factory} onChange={e => updateLine(l.issue.id, 'ng_factory', e.target.value)} />
                          </div>
                          <div>
                            <label className="text-xs text-rose-600">NG โดยสมาชิก (มีค่าปรับ)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.ng_cut} onChange={e => updateLine(l.issue.id, 'ng_cut', e.target.value)} />
                          </div>
                          <div>
                            <label className="text-xs text-rose-600">NG ดึงเชือก (มีค่าปรับ)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.ng_rope} onChange={e => updateLine(l.issue.id, 'ng_rope', e.target.value)} />
                          </div>
                          <div>
                            <label className="text-xs text-slate-700">ไม่ได้ตัด (ไม่จ่ายค่าแรง)</label>
                            <input type="number" step="0.01" min="0" className="input !min-h-[40px] !py-1.5" value={l.uncut_qty} onChange={e => updateLine(l.issue.id, 'uncut_qty', e.target.value)} />
                          </div>
                        </div>
                        {(parseFloat(l.ng_cut) || 0) > 0 && (
                          <input type="text" maxLength={120} aria-label="รายละเอียด NG โดยสมาชิก" className="input !min-h-[40px] !py-1.5 !border-rose-200"
                            placeholder="รายละเอียด NG โดยสมาชิก เช่น ตัดโดนสายไฟเส้นแดง"
                            value={l.ng_note} onChange={e => updateLine(l.issue.id, 'ng_note', e.target.value)} />
                        )}
                        <p className={`text-xs ${total > rem + 0.001 ? 'text-red-500' : 'text-gray-500'}`}>
                          รวม {total} / คงเหลือ {rem} {l.issue.unit}
                          {total > rem + 0.001 && ' ⚠️ เกินจำนวนคงเหลือ'}
                          {total > 0 && total >= rem && total <= rem + 0.001 && ' ✅ ใบเบิกจะปิดอัตโนมัติ'}
                        </p>
                      </>
                    )}
                  </div>
                );
              })}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">ผู้ตรวจรับ</label>
                  <input className="input" {...register('inspector')} />
                </div>
                <div>
                  <label className="label">หมายเหตุ</label>
                  <input className="input" {...register('notes')} />
                </div>
              </div>
              {error && <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-600">{error}</div>}
              {dialog}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" className="btn-secondary" onClick={closeModal}>ยกเลิก</button>
                <button type="submit" className="btn-primary" disabled={saving || lines.length === 0}>
                  {saving ? 'กำลังบันทึก...' : `บันทึกการคืน (${lines.length} ใบ)`}
                </button>
              </div>
            </form>
          )}
        </Modal>
      )}

      {editingReturn && (
        <EditReturnModal
          ret={editingReturn}
          onClose={() => setEditingReturn(null)}
          onSaved={refetchAll}
        />
      )}

      {deletingReturn && (
        <DeleteReturnDialog
          ret={deletingReturn}
          onClose={() => setDeletingReturn(null)}
          onDeleted={refetchAll}
        />
      )}
    </div>
  );
}

/* แถวในตารางรับคืน — แยกออกมาแล้วครอบ memo()
   ตารางนี้มี 800+ แถว (1 เดือน) ถ้าเขียน JSX ไว้ในหน้าแม่ตรงๆ ทุกครั้งที่ state ใดๆ ขยับ
   (พิมพ์ค้นหา/เปิดกล่อง/ติ๊ก checkbox) React ต้องไล่เทียบใหม่ทั้ง 800 แถว = หน่วงเป็นร้อย ms
   แยกเป็น component + memo แล้ว แถวที่ข้อมูลไม่เปลี่ยนจะถูกข้ามไปเลย */
const ReturnRow = memo(function ReturnRow({ r, checked, onToggle, onEdit, onDelete }: {
  r: any; checked: boolean;
  onToggle: (id: number) => void; onEdit: (r: any) => void; onDelete: (r: any) => void;
}) {
  return (
    <tr className={`border-b border-gray-50 hover:bg-gray-50 ${checked ? 'bg-blue-50/50' : ''}`}>
      <td className="px-4 py-3"><input type="checkbox" checked={checked} onChange={() => onToggle(r.id)} /></td>
      <td className="px-4 py-3 font-mono text-xs text-green-600 font-semibold">{r.code}</td>
      <td className="px-4 py-3 font-mono text-xs text-blue-600">{r.issue_code}</td>
      <td className="px-4 py-3 text-gray-500 text-xs">{r.issued_at ? fmtDate(r.issued_at) : '-'}</td>
      <td className="px-4 py-3 text-gray-600">{r.returned_at}{r.created_by && <div className="text-xs text-gray-400">โดย {r.created_by}</div>}</td>
      <td className="px-4 py-3 text-gray-800">{r.member_name}{r.member_nickname && <span className="text-xs text-gray-400"> ({r.member_nickname})</span>}</td>
      <td className="px-4 py-3 text-gray-600"><span className="inline-flex items-center gap-1.5">{r.product_color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: r.product_color }} />}{r.product_name}</span></td>
      <td className="px-4 py-3 text-right font-medium text-green-600">{r.good_qty}</td>
      <td className="px-4 py-3 text-right font-medium text-rose-500">
        {r.ng_cut ?? r.defect_qty}
        {r.ng_note && <span className="block text-[11px] font-normal text-rose-400 max-w-[160px] ml-auto truncate" title={r.ng_note}>{r.ng_note}</span>}
        {Number(r.ng_rope) > 0 && <span className="block text-[11px] font-normal">ดึงเชือก {r.ng_rope}</span>}
        {Number(r.uncut_qty) > 0 && <span className="block text-[11px] font-normal text-slate-600">ไม่ได้ตัด {r.uncut_qty}</span>}
        {Number(r.rework_qty) > 0 && <span className="block text-[11px] font-normal text-amber-700">แก้ไข {r.rework_qty}</span>}
      </td>
      <td className="px-4 py-3 text-right font-medium text-amber-600">{r.ng_factory ?? 0}</td>
      <td className="px-4 py-3 text-gray-500 text-xs">{r.inspector || '-'}</td>
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <button className="text-gray-400 hover:text-amber-600" onClick={() => onEdit(r)}><Edit2 size={15} /></button>
          <button className="text-gray-400 hover:text-red-600" onClick={() => onDelete(r)}><Trash2 size={15} /></button>
        </div>
      </td>
    </tr>
  );
});
