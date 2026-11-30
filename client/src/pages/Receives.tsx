import { useState, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, useFieldArray } from 'react-hook-form';
import { receiveApi, productApi, ocrApi } from '../api';
import { colorDot } from '../colorDot';
import { matchProduct } from '../matchProduct';
import ProductMonthCards from '../components/ProductMonthCards';
import PeriodToggle from '../components/PeriodToggle';
import DateProductMatrix from '../components/DateProductMatrix';
import ExportExcelButton from '../components/ExportExcelButton';
import DateRangeFilter, { DateFilterValue, dateFilterLabel } from '../components/DateRangeFilter';
import BulkActionBar from '../components/BulkActionBar';
import { useBulkSelect, bulkDelete, bulkDeleteSummary } from '../utils/bulkSelect';
import { Plus, X, ArrowDownToLine, Trash2, Edit2, ScanLine, Upload, FileText, Loader2, CheckCircle, AlertTriangle } from 'lucide-react';

/* ช่อง "รับจริง" ที่แก้ได้ในตาราง — คลิกตัวเลขแล้วพิมพ์ยอดที่นับได้เลย (กด Enter บันทึก / Esc ยกเลิก)
   ถ้ายังไม่เคยนับเอง ช่องนี้จะโชว์ยอดที่ระบบคิดให้จากที่สมาชิกแจ้งขาด/เกินตอนตัดงาน
   เคลียร์ช่องว่างแล้ว Enter = กลับไปใช้ยอดที่ระบบคิดให้เหมือนเดิม */
function CountedCell({ row, onSave, saving }: { row: any; onSave: (qty: number | null) => void; saving: boolean }) {
  const effective = Number(row.actual_qty ?? row.quantity) || 0;
  const manual = row.counted_qty !== null && row.counted_qty !== undefined;
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  if (editing) {
    return (
      <input
        autoFocus type="number" inputMode="numeric" value={val}
        className="input w-28 text-right py-1 px-2"
        placeholder={String(effective)}
        onChange={e => setVal(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={e => {
          if (e.key === 'Escape') { setEditing(false); return; }
          if (e.key !== 'Enter') return;
          const t = val.trim();
          const qty = t === '' ? null : Number(t);
          if (t !== '' && !isFinite(qty as number)) return;
          if ((qty ?? null) !== (manual ? Number(row.counted_qty) : null)) onSave(qty);
          setEditing(false);
        }}
      />
    );
  }
  const v = Number(row.variance_qty) || 0;
  return (
    <button type="button" disabled={saving}
      className="text-right leading-tight hover:bg-amber-50 rounded px-1.5 -mx-1.5 py-0.5"
      title={manual ? `นับเองไว้ ${Number(row.counted_qty).toLocaleString()} — คลิกเพื่อแก้ (ลบให้ว่างแล้ว Enter = กลับไปใช้ยอดที่ระบบคิดให้)`
                    : 'คลิกเพื่อกรอกยอดที่นับได้จริงตอนของลงจากรถ (โรงงานนับไม่ละเอียด ของอาจไม่ตรงใบส่งของ)'}
      onClick={() => { setVal(manual ? String(Number(row.counted_qty)) : ''); setEditing(true); }}>
      <span className={`font-semibold ${v ? (v < 0 ? 'text-rose-600' : 'text-emerald-600') : 'text-gray-800'}`}>
        {effective.toLocaleString()}
      </span>
      {!!v && (
        <div className="text-[11px] text-gray-400">
          {v < 0 ? 'ขาด' : 'เกิน'} {Math.abs(v).toLocaleString()} · {manual ? 'นับเอง'
            : Number(row.variance_auto) === v ? 'ปรับอัตโนมัติ (ปิดล็อต)'
            : Number(row.variance_auto) ? 'สมาชิกแจ้ง + ปรับอัตโนมัติ' : 'สมาชิกแจ้ง'}
        </div>
      )}
      {!v && <div className="text-[11px] text-gray-300">คลิกเพื่อกรอกยอดนับจริง</div>}
    </button>
  );
}

function Modal({ title, onClose, children }: any) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between p-4 border-b shrink-0">
          <h3 className="font-semibold text-gray-800">{title}</h3>
          <button onClick={onClose}><X size={18} className="text-gray-400" /></button>
        </div>
        <div className="p-4 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

/* ── Edit receive modal (single product) ── */
function EditReceiveModal({ rec, products, onClose, onSaved }: any) {
  const { register, handleSubmit } = useForm<any>({
    defaultValues: {
      received_at: rec.received_at, product_id: rec.product_id, quantity: rec.quantity,
      factory_ref: rec.factory_ref || '', notes: rec.notes || '',
    }
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const onSubmit = async (d: any) => {
    setLoading(true); setError('');
    try { await receiveApi.update(rec.id, d); onSaved(); onClose(); }
    catch (e: any) { setError(e.response?.data?.error || 'เกิดข้อผิดพลาด'); setLoading(false); }
  };
  return (
    <Modal title={`แก้ไขรับของ ${rec.code}`} onClose={onClose}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
        <div>
          <label className="label">วันที่รับ *</label>
          <input type="date" className="input" {...register('received_at', { required: true })} />
        </div>
        <div>
          <label className="label">สินค้า *</label>
          <select className="input" {...register('product_id', { required: true })}>
            {(products as any[]).map((p: any) => (
              <option key={p.id} value={p.id}>{colorDot(p.color)}{p.project ? `${p.project} · ` : ''}{p.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">จำนวน *</label>
          <input type="number" step="0.01" min="0.01" className="input" {...register('quantity', { required: true })} />
        </div>
        <div>
          <label className="label">เลขเอกสารโรงงาน</label>
          <input className="input" {...register('factory_ref')} />
        </div>
        <div>
          <label className="label">หมายเหตุ</label>
          <input className="input" {...register('notes')} />
        </div>
        {error && <p className="text-red-500 text-sm">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="btn-primary" disabled={loading}>{loading ? 'กำลังบันทึก...' : 'บันทึกการแก้ไข'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ── Record Receive Modal — สินค้าทุกตัวเรียงลงมาให้กรอกเลย (แบบเดียวกับหน้าส่งของ) ── */
function ReceiveModal({ products, onClose }: { products: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { register, handleSubmit, control, setValue, getValues, watch } = useForm<any>({
    defaultValues: {
      received_at: new Date().toISOString().split('T')[0],
      factory_ref: '', notes: '',
      items: products.map(p => ({ product_id: p.id, product_name: p.name, color: p.color, unit: p.unit, quantity: '' })),
    }
  });
  const { fields } = useFieldArray({ control, name: 'items' });
  const watchedItems = watch('items');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [ocrState, setOcrState] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [ocrMsg, setOcrMsg] = useState('');

  const handleOcr = async (files: File[]) => {
    setOcrState('loading'); setOcrMsg('');
    try {
      const { extracted } = await ocrApi.readShipment(files);
      if (extracted.shipped_at) setValue('received_at', extracted.shipped_at);
      if (extracted.po_number) setValue('factory_ref', extracted.po_number);
      const current = getValues('items') as any[];
      const unmatched: string[] = [];
      let matched = 0;
      for (const it of (extracted.items || [])) {
        const prod = matchProduct(products, it, extracted.po_number);
        const idx = prod ? current.findIndex((f: any) => String(f.product_id) === String(prod.id)) : -1;
        if (idx >= 0) { setValue(`items.${idx}.quantity`, Number(it.quantity) || 0); matched++; }
        else unmatched.push(`${it.name}=${it.quantity}`);
      }
      setOcrState('done');
      setOcrMsg(
        `อ่านสำเร็จ — เติมจำนวนให้ ${matched} รายการ` +
        (unmatched.length ? ` · ไม่พบสินค้า: ${unmatched.join(', ')}` : '') +
        ' (ตรวจทานก่อนบันทึก)'
      );
    } catch (e: any) {
      setOcrState('error');
      setOcrMsg(e.response?.data?.error || 'อ่านไม่สำเร็จ');
    }
  };

  const onSubmit = async (vals: any) => {
    const valid = (vals.items || []).filter((it: any) => it.quantity !== '' && Number(it.quantity) > 0);
    if (valid.length === 0) { setError('กรุณากรอกจำนวนอย่างน้อย 1 รายการ'); return; }
    setSaving(true); setError('');
    try {
      for (const it of valid) {
        await receiveApi.create({
          received_at: vals.received_at, product_id: it.product_id, quantity: it.quantity,
          factory_ref: vals.factory_ref, notes: vals.notes,
        });
      }
      qc.invalidateQueries({ queryKey: ['receives'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    } catch (e: any) {
      setError(e.response?.data?.error || 'เกิดข้อผิดพลาด');
    } finally { setSaving(false); }
  };

  const filledCount = (watchedItems || []).filter((it: any) => it?.quantity !== '' && Number(it?.quantity) > 0).length;

  return (
    <Modal title="บันทึกรับของจากโรงงาน" onClose={onClose}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-3">
        {/* OCR — อ่านจากใบส่ง/ใบรับของ */}
        <div className="rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50 p-3">
          <div className="flex items-center gap-2 text-indigo-700 mb-2">
            <ScanLine size={16} />
            <span className="text-sm font-semibold">อ่านจากใบส่งของ (รูป / PDF)</span>
            <span className="ml-auto text-xs text-indigo-500">AI อ่านจำนวนให้อัตโนมัติ</span>
          </div>
          {ocrState !== 'loading' ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium px-3 py-2 rounded-lg cursor-pointer">
                <Upload size={15} /> แนบรูป/PDF (หลายไฟล์ได้)
                <input type="file" accept="image/*,application/pdf,.pdf" multiple className="hidden"
                  onChange={e => { const fs = Array.from(e.target.files || []); if (fs.length) handleOcr(fs); e.target.value = ''; }} />
              </label>
              <label className="inline-flex items-center gap-1.5 bg-white border border-indigo-300 text-indigo-700 text-sm font-medium px-3 py-2 rounded-lg cursor-pointer">
                <FileText size={15} /> ถ่ายรูป
                <input type="file" accept="image/*" capture="environment" multiple className="hidden"
                  onChange={e => { const fs = Array.from(e.target.files || []); if (fs.length) handleOcr(fs); e.target.value = ''; }} />
              </label>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-indigo-700 text-sm"><Loader2 size={16} className="animate-spin" /> AI กำลังอ่านเอกสาร...</div>
          )}
          {ocrMsg && (
            <p className={`text-xs mt-2 flex items-start gap-1 ${ocrState === 'error' ? 'text-red-600' : 'text-green-700'}`}>
              {ocrState === 'error' ? <AlertTriangle size={13} className="mt-0.5 shrink-0" /> : <CheckCircle size={13} className="mt-0.5 shrink-0" />}
              <span>{ocrMsg}</span>
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">วันที่รับ *</label>
            <input type="date" className="input" {...register('received_at', { required: true })} />
          </div>
          <div>
            <label className="label">เลขเอกสารโรงงาน</label>
            <input className="input" {...register('factory_ref')} />
          </div>
        </div>

        {/* รายการสินค้า — เรียงทุกตัวลงมาให้กรอกจำนวนได้เลย ไม่ต้องเลือกจาก dropdown */}
        <div>
          <label className="label mb-2 block">สินค้าที่รับ (กรอกเฉพาะที่มี)</label>
          <div className="space-y-2">
            {fields.map((f: any, i: number) => (
              <div key={f.id} className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                <span className="flex-1 min-w-0 text-sm font-medium text-gray-800 inline-flex items-center gap-2">
                  {f.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: f.color }} />}
                  <span className="truncate">{f.product_name}</span>
                </span>
                <input type="number" step="0.01" min="0" className="input w-32 shrink-0 text-right" placeholder="0"
                  {...register(`items.${i}.quantity`)} />
                <span className="text-xs text-gray-400 w-10 shrink-0">{f.unit}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <label className="label">หมายเหตุ</label>
          <input className="input" {...register('notes')} />
        </div>
        {error && <p className="text-red-500 text-sm">{error}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'กำลังบันทึก...' : `บันทึก (${filledCount} รายการ)`}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ── แก้ยอดรับของทั้งวันในหน้าเดียว — คลิกวันที่ในตารางสรุปรายวันมาเปิด ──
   หน้าตาเหมือนกล่อง "บันทึกรับของ" (ทุกสินค้าเรียงลงมาพร้อมช่องกรอก) แต่เติมยอดเดิมของวันนั้นมาให้แล้ว
   แก้ตัวเลขแล้วกดบันทึกทีเดียว ไม่ต้องไล่เปิดทีละใบ
   ปกติสินค้าหนึ่งมีใบรับวันเดียว 1 ใบ — ถ้ามีมากกว่านั้น (เช่น "รอบที่ 1/2") ส่วนต่างที่แก้จะลงที่ใบล่าสุดใบเดียว
   ใบอื่นคงเดิม (กติกาเดียวกับที่ /api/receives ใช้ผูกยอด "รับจริง" ของล็อตอยู่แล้ว) */
function EditDayModal({ date, products, onClose }: { date: string; products: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: dayReceives = [], isLoading } = useQuery({
    queryKey: ['receives', 'day-edit', date],
    queryFn: () => receiveApi.list({ date }),
  });
  const byProduct = useMemo(() => {
    const m: Record<string, any[]> = {};
    for (const r of (dayReceives as any[])) (m[String(r.product_id)] ??= []).push(r);
    return m;
  }, [dayReceives]);

  const [qty, setQty] = useState<Record<string, string> | null>(null);
  // ตั้งค่าเริ่มต้นครั้งเดียวหลังโหลดยอดเดิมเสร็จ (แก้ต่อได้อิสระหลังจากนั้น ไม่โดนยอดเดิมทับซ้ำ)
  if (qty === null && !isLoading) {
    const initial: Record<string, string> = {};
    for (const p of products) {
      const sum = (byProduct[String(p.id)] || []).reduce((s, r) => s + (Number(r.quantity) || 0), 0);
      if (sum > 0) initial[p.id] = String(sum);
    }
    setQty(initial);
  }

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // สินค้าที่ยังใช้งานอยู่ + สินค้าที่ปิดใช้ไปแล้วแต่มีของรับวันนี้ค้างอยู่ (ต้องยังแก้ได้)
  const visibleProducts = products.filter((p: any) => p.active || (byProduct[String(p.id)] || []).length > 0);

  const save = async () => {
    if (!qty) return;
    setSaving(true); setError('');
    try {
      for (const p of visibleProducts) {
        const recs = byProduct[String(p.id)] || [];
        const newQty = parseFloat(qty[p.id]) || 0;
        const oldSum = recs.reduce((s, r) => s + (Number(r.quantity) || 0), 0);
        if (newQty === oldSum) continue;

        if (recs.length === 0) {
          if (newQty > 0) await receiveApi.create({ received_at: date, product_id: p.id, quantity: newQty });
        } else if (recs.length === 1) {
          if (newQty > 0) {
            await receiveApi.update(recs[0].id, {
              received_at: recs[0].received_at, product_id: p.id, quantity: newQty,
              factory_ref: recs[0].factory_ref || '', notes: recs[0].notes || '',
            });
          } else {
            await receiveApi.delete(recs[0].id);
          }
        } else {
          // มีหลายใบ — ปรับเฉพาะใบล่าสุด ให้ผลรวมเท่ากับที่กรอกใหม่ ใบอื่นคงเดิมไว้ (กันงงว่ายอดไหนของใบไหน)
          const last = recs.reduce((a: any, b: any) => (a.id > b.id ? a : b));
          const othersSum = oldSum - (Number(last.quantity) || 0);
          const lastNew = newQty - othersSum;
          if (lastNew <= 0) {
            throw new Error(`${p.name}: วันนี้มี ${recs.length} ใบ ยอดรวมใหม่น้อยกว่าใบอื่นๆรวมกัน (${othersSum}) แก้ในหน้านี้ไม่ได้ กรุณาไปแก้ทีละใบที่ "รายการทีละใบ"`);
          }
          await receiveApi.update(last.id, {
            received_at: last.received_at, product_id: p.id, quantity: lastNew,
            factory_ref: last.factory_ref || '', notes: last.notes || '',
          });
        }
      }
      qc.invalidateQueries({ queryKey: ['receives'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['stock-flow'] });
      onClose();
    } catch (e: any) {
      setError(e?.response?.data?.error || e?.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const filledCount = qty ? Object.values(qty).filter(v => parseFloat(v) > 0).length : 0;

  return (
    <Modal title={`แก้ไขยอดรับของ — ${date}`} onClose={onClose}>
      {isLoading || qty === null ? (
        <div className="py-8 text-center text-gray-400">กำลังโหลด...</div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="label mb-2 block">สินค้าที่รับ (กรอก 0 หรือเว้นว่าง = ไม่มี)</label>
            <div className="space-y-2">
              {visibleProducts.map((p: any) => {
                const recs = byProduct[String(p.id)] || [];
                return (
                  <div key={p.id} className="flex items-center gap-3 p-3 bg-gray-50 rounded-xl">
                    <span className="flex-1 min-w-0 text-sm font-medium text-gray-800 inline-flex items-center gap-2">
                      {p.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: p.color }} />}
                      <span className="truncate">{p.name}</span>
                      {recs.length > 1 && <span className="text-[10px] text-amber-600 shrink-0">({recs.length} ใบ)</span>}
                    </span>
                    <input type="number" step="0.01" min="0" className="input w-32 shrink-0 text-right" placeholder="0"
                      value={qty[p.id] ?? ''} onChange={e => setQty(q => ({ ...(q as any), [p.id]: e.target.value }))} />
                    <span className="text-xs text-gray-400 w-10 shrink-0">{p.unit}</span>
                  </div>
                );
              })}
            </div>
          </div>
          {error && <p className="text-red-500 text-sm whitespace-pre-line">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary" onClick={onClose}>ยกเลิก</button>
            <button type="button" className="btn-primary" disabled={saving} onClick={save}>
              {saving ? 'กำลังบันทึก...' : `บันทึก (${filledCount} รายการ)`}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ── ยอดรับจริงของล็อต (คลิกตัวเลข "รับจริง" ที่มีป้ายส่วนต่างในตารางสรุปรายวัน) ──
   ออกแบบให้ตัดสินใจเรื่องเดียว: "ล็อตนี้ได้ของมาจริงกี่เส้น"
     • บนสุด: ใบส่งของ → รับจริง (ส่วนต่าง) + เบิกไปแล้ว / เหลือรอเบิก
     • ช่องเดียวกรอกยอดรับจริง + ปุ่มลัด "ตามใบส่งของ" / "เท่าที่เบิกไป (ไม่มีของเหลือ)" + บอกผลก่อนกดบันทึก
     • ที่มาของส่วนต่าง (ใบเบิกที่แก้ยอด / นับเอง / ปิดล็อตอัตโนมัติ) ซ่อนไว้ กดดูได้ อ่านอย่างเดียว
   บันทึก = กำหนดยอดรับจริงของล็อต (POST /receives/lot-set-actual) — ใบเบิก/ค่าแรงไม่เปลี่ยน */
function LotDetailDialog({ date, productId, productName, onClose }: { date: string; productId: number; productName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['lot-detail', productId, date],
    queryFn: () => receiveApi.lotDetail(productId, date),
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [target, setTarget] = useState('');
  const [showWhy, setShowWhy] = useState(false);
  const fmtN = (n: any) => Number(n || 0).toLocaleString('th-TH');
  const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtN(Math.abs(n))}`;
  const lot = data?.lot;
  const issued = lot ? Number(lot.tagged) + Number(lot.untagged) : 0;
  const adjTotal = lot ? Number(lot.adjusted) || 0 : 0;   // ปรับยอดรอแจกจ่าย (ส่วนต่างนับหน้างาน)
  const adjList: any[] = data?.adjustments || [];
  const value = target === '' ? null : Number(target);
  const valid = value !== null && Number.isFinite(value) && value >= 0;
  const after = valid ? (value as number) - issued + adjTotal : null;
  const delAdj = async (id: number) => {
    if (!confirm('ลบรายการปรับยอดนี้? ยอดรอแจกจ่ายของล็อตนี้จะกลับไปเท่าเดิมก่อนปรับ')) return;
    setBusy(true); setMsg(null);
    try {
      await receiveApi.deleteWaitingAdj(id);
      for (const k of ['receives', 'receive-lots', 'stock-flow', 'issues', 'reports', 'lot-detail']) qc.invalidateQueries({ queryKey: [k] });
      refetch();
    } catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.error || 'ลบไม่สำเร็จ' }); }
    finally { setBusy(false); }
  };
  const issues: any[] = data?.issues || [];
  const counted: any[] = (data?.receives || []).filter((r: any) => r.actual_qty != null);
  const countDiff = counted.reduce((s: number, r: any) => s + (Number(r.actual_qty) - Number(r.quantity)), 0);

  const save = async () => {
    if (!lot || !valid) return;
    setBusy(true); setMsg(null);
    try {
      const r = await receiveApi.lotSetActual(productId, date, value as number);
      setMsg({ ok: true, text: `บันทึกแล้ว · ยอดรับจริง ${fmtN(r.before)} → ${fmtN(r.after)}` });
      setTarget('');
      for (const k of ['receives', 'receive-lots', 'stock-flow', 'issues', 'reports', 'lot-detail']) qc.invalidateQueries({ queryKey: [k] });
      refetch();
    } catch (e: any) { setMsg({ ok: false, text: e?.response?.data?.error || 'บันทึกไม่สำเร็จ' }); }
    finally { setBusy(false); }
  };

  const Quick = ({ label, qty }: { label: string; qty: number }) => (
    <button type="button" onClick={() => setTarget(String(qty))}
      className={`flex-1 rounded-xl border px-3 py-2 text-left hover:border-blue-400 hover:bg-blue-50 ${value === qty ? 'border-blue-500 bg-blue-50' : 'border-gray-200'}`}>
      <div className="text-[11px] text-gray-500">{label}</div>
      <div className="font-bold tabular-nums text-gray-900">{fmtN(qty)}</div>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-labelledby="lot-detail-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-4 border-b flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h3 id="lot-detail-title" className="font-bold text-gray-900">ยอดรับจริง — ล็อต {date}</h3>
            <p className="text-xs text-gray-500 mt-0.5 truncate">{productName}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-gray-400 hover:text-gray-700"><X size={18} /></button>
        </div>
        {isLoading ? <div className="py-10 text-center text-gray-400"><Loader2 className="animate-spin mx-auto" size={20} /></div>
        : !lot ? <div className="py-10 px-5 text-center text-sm text-gray-500">ล็อตนี้อยู่ก่อนวันเริ่มนับสต็อก — ไม่มีข้อมูลยอดเบิกรายล็อตให้แก้</div> : (
          <div className="overflow-y-auto p-5 space-y-4 text-sm">
            {/* สถานะตอนนี้ */}
            <div className="rounded-xl bg-gray-50 px-4 py-3 space-y-1.5 tabular-nums">
              <div className="flex justify-between"><span className="text-gray-500">ตามใบส่งของ</span><span>{fmtN(lot.note)}</span></div>
              <div className="flex justify-between font-semibold">
                <span>รับจริง (ที่ระบบใช้ตอนนี้)</span>
                <span>{fmtN(lot.actual)}{lot.actual !== lot.note && <span className={`ml-1.5 text-xs ${lot.actual > lot.note ? 'text-emerald-600' : 'text-rose-600'}`}>({signed(lot.actual - lot.note)})</span>}</span>
              </div>
              <div className="flex justify-between text-gray-500"><span>เบิกให้สมาชิกไปแล้ว</span><span>{fmtN(issued)}</span></div>
              {adjList.length > 0 && (
                <div className="text-gray-500">
                  <div className="flex justify-between"><span>ปรับยอดนับหน้างาน</span><span>{signed(adjTotal)}</span></div>
                  {adjList.map((a: any) => (
                    <div key={a.id} className="flex items-center gap-2 text-[11px] text-gray-400 pl-3">
                      <span className="truncate">{a.adjusted_at} · {a.reason || 'นับของหน้างาน'}{a.created_by ? ` · ${a.created_by}` : ''}</span>
                      <span className="ml-auto tabular-nums">{signed(Number(a.quantity))}</span>
                      <button type="button" disabled={busy} onClick={() => delAdj(a.id)} className="text-rose-600 hover:underline disabled:opacity-40">ลบ</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex justify-between border-t pt-1.5">
                <span className="text-gray-700">เหลือรอเบิก</span>
                <span className={`font-semibold ${lot.remaining < 0 ? 'text-rose-600' : lot.remaining > 0 ? 'text-violet-700' : 'text-gray-700'}`}>{fmtN(lot.remaining)}</span>
              </div>
            </div>

            {/* แก้ยอดรับจริง */}
            <div className="space-y-2">
              <div className="font-semibold text-gray-800">ล็อตนี้ได้ของมาจริงกี่เส้น?</div>
              <div className="flex gap-2">
                <Quick label="ตามใบส่งของ" qty={Number(lot.note)} />
                <Quick label="เท่าที่เบิกไป (ไม่มีของเหลือ)" qty={issued - adjTotal} />
              </div>
              <div className="flex items-center gap-2">
                <input type="number" min="0" step="1" inputMode="numeric" aria-label="ยอดรับจริง"
                  className="input !min-h-[42px] text-right font-bold text-base flex-1" placeholder="หรือพิมพ์ยอดที่นับได้"
                  value={target} onChange={e => setTarget(e.target.value)} />
                <span className="text-gray-500">เส้น</span>
              </div>
              {valid && (
                <p className={`text-xs ${after! < 0 ? 'text-rose-600' : 'text-gray-600'}`}>
                  บันทึกแล้วเหลือรอเบิก <b className={after! > 0 ? 'text-violet-700' : after! < 0 ? 'text-rose-600' : 'text-emerald-700'}>{fmtN(after)}</b> เส้น
                  {after! < 0 && ' — น้อยกว่าที่เบิกไปแล้ว ล็อตนี้จะติดลบ (บันทึกได้ ถ้านับมาแล้วได้เท่านี้จริง)'}
                </p>
              )}
              {msg && <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</p>}
            </div>

            {/* ที่มาของส่วนต่าง — อ่านอย่างเดียว */}
            {lot.actual !== lot.note && (
              <div>
                <button type="button" onClick={() => setShowWhy(v => !v)} className="text-xs text-blue-700 hover:underline">
                  {showWhy ? '▾' : '▸'} ทำไมรับจริงไม่เท่าใบส่งของ
                </button>
                {showWhy && (
                  <ul className="mt-2 space-y-1 text-xs text-gray-600 rounded-lg border px-3 py-2">
                    {issues.map(i => (
                      <li key={i.id} className="flex justify-between gap-2">
                        <span className="min-w-0 truncate">แก้ยอดเบิก {i.code} {i.member_name} ({fmtN(i.orig_quantity)} → {fmtN(i.quantity)})</span>
                        <span className={`shrink-0 font-semibold ${i.diff > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{signed(i.diff)}</span>
                      </li>
                    ))}
                    {countDiff !== 0 && (
                      <li className="flex justify-between gap-2"><span>กำหนด/นับยอดเองที่ใบรับ</span><span className={`font-semibold ${countDiff > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{signed(countDiff)}</span></li>
                    )}
                    {lot.auto !== 0 && (
                      <li className="flex justify-between gap-2"><span>ระบบปิดล็อตอัตโนมัติ (คลาดไม่กี่เส้น)</span><span className={`font-semibold ${lot.auto > 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{signed(lot.auto)}</span></li>
                    )}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
        <div className="border-t px-5 py-3 flex gap-2 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>ปิด</button>
          <button type="button" className="btn-primary disabled:opacity-40" disabled={busy || !valid || value === lot?.actual} onClick={save}>
            {busy ? 'กำลังบันทึก...' : 'บันทึกยอดรับจริง'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Receives() {
  const qc = useQueryClient();
  const [showModal, setShowModal] = useState(false);
  const [editingDay, setEditingDay] = useState<string | null>(null);

  // ตั้งต้นที่เดือนปัจจุบัน (เวลาในเครื่อง) — เลือก "ทุกวันที่" เองได้ถ้าจะดูย้อนหลัง
  const thisMonth = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; })();
  const [dateFilter, setDateFilter] = useState<DateFilterValue>({ date: thisMonth });
  // เดือนที่เลือกล่าสุด — กดกลับจาก "สะสมทั้งหมด" แล้วได้เดือนเดิม
  const lastMonth = useRef(thisMonth);
  if (dateFilter.date?.length === 7) lastMonth.current = dateFilter.date;
  const [filterKey, setFilterKey] = useState(0);   // ให้ช่องตัวกรองวันที่รีเซ็ตตามเมื่อกดปุ่มสลับ
  const pickPeriod = (v: DateFilterValue) => { setDateFilter(v); setFilterKey(k => k + 1); };
  const [search, setSearch] = useState('');
  const { data: receivesRaw = [], isLoading } = useQuery({ queryKey: ['receives', dateFilter], queryFn: () => receiveApi.list(dateFilter) });
  // ค้นหา: เลขที่ใบรับ / เลขอ้างอิงโรงงาน / สินค้า
  const rq = search.trim().toLowerCase();
  const receives = (receivesRaw as any[]).filter((r: any) => !rq
    || String(r.code || '').toLowerCase().includes(rq)
    || String(r.factory_ref || '').toLowerCase().includes(rq)
    || String(r.product_name || '').toLowerCase().includes(rq));
  const { data: products = [] } = useQuery({ queryKey: ['products'], queryFn: productApi.list });

  const [editing, setEditing] = useState<any>(null);
  const activeProducts = (products as any[]).filter((p: any) => p.active);
  // มุมมอง: ตารางสรุปรายวัน (matrix แถว=วันที่ คอลัมน์=ประเภทงาน) หรือ รายการทีละใบ (มีปุ่มแก้ไข/ลบ)
  const [view, setView] = useState<'matrix' | 'list'>('matrix');
  // ตารางสรุปโชว์ "ยอดรับจริง" (ยอดใบส่งของ ± ของที่ขาด/เกินซึ่งพบตอนแจกงาน) พร้อมส่วนต่างไว้ทำสัญลักษณ์
  const matrixEntries = (receives as any[]).map((r: any) => ({
    date: String(r.received_at || '').slice(0, 10),
    product_name: r.product_name, color: r.color, unit: r.unit,
    qty: Number(r.actual_qty ?? r.quantity) || 0,
    variance: Number(r.variance_qty) || 0,
    product_id: r.product_id,
    note: Number(r.quantity) || 0,
    // ที่มาของส่วนต่าง: นับ/กำหนดเองที่ใบรับ · ระบบปิดล็อต · ที่เหลือ = จากใบเบิก (สมาชิกนับในมัดได้ไม่ตรง)
    adjust: (() => {
      const counted = r.counted_qty != null ? Number(r.counted_qty) - (Number(r.quantity) || 0) : 0;
      const auto = Number(r.variance_auto) || 0;
      return { counted, auto, member: (Number(r.variance_qty) || 0) - counted - auto };
    })(),
  }));
  const [lotDetail, setLotDetail] = useState<{ date: string; productId: number; productName: string } | null>(null);

  const deleteMut = useMutation({
    mutationFn: (id: number) => receiveApi.delete(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['receives'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); }
  });

  // กรอกยอดที่นับได้จริงตอนของลงจากรถ — ทุกหน้าที่คิดสต็อก/ยอดรอเบิกจะใช้ยอดนี้แทนยอดใบส่งของทันที
  const countedMut = useMutation({
    mutationFn: ({ id, qty }: { id: number; qty: number | null }) => receiveApi.setCounted(id, qty),
    onSuccess: (res: any) => {
      if (res?.warn) alert(res.warn);
      for (const k of ['receives', 'dashboard', 'stock-flow', 'reports', 'issues']) qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e: any) => alert(e?.response?.data?.error || 'บันทึกยอดที่นับได้ไม่สำเร็จ'),
  });

  const { selected, toggle, toggleAll, clear } = useBulkSelect();
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const handleBulkDelete = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || !confirm(`ลบรายการรับของที่เลือกไว้ ${ids.length} รายการ?`)) return;
    setBulkDeleting(true);
    const result = await bulkDelete(ids, (id) => receiveApi.delete(id));
    setBulkDeleting(false);
    clear();
    qc.invalidateQueries({ queryKey: ['receives'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    alert(bulkDeleteSummary(result));
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2">
          <ArrowDownToLine size={20} className="text-blue-600" />
          <h1 className="text-xl font-bold text-gray-800 whitespace-nowrap">รับของจากโรงงาน</h1>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input className="input w-52 text-sm" placeholder="🔍 เลขใบรับ / Ref / สินค้า" value={search} onChange={e => setSearch(e.target.value)} />
          <DateRangeFilter key={filterKey} value={dateFilter} onChange={setDateFilter} />
          <ExportExcelButton filename="รับของจากโรงงาน" rows={(receives as any[]).map(r => ({
            'เลขที่รับ': r.code, 'วันที่': r.received_at, 'สินค้า': r.product_name,
            'ตามใบส่งของ': r.quantity, 'ขาด/เกิน': r.variance_qty || 0, 'รับจริง': r.actual_qty ?? r.quantity, 'หน่วย': r.unit,
            'เลขเอกสารโรงงาน': r.factory_ref || '', 'หมายเหตุ': r.notes || '', 'ผู้บันทึก': r.created_by || '',
          }))} />
          <button className="btn-primary btn-sm flex items-center gap-2" onClick={() => setShowModal(true)}>
            <Plus size={16} /> บันทึกรับของ
          </button>
        </div>
      </div>

      {/* สลับดูยอดรายเดือน หรือยอดสะสม — การ์ดกับตารางใช้ช่วงเดียวกัน */}
      <div><PeriodToggle value={dateFilter} month={lastMonth.current} onChange={pickPeriod} /></div>
      {!isLoading && <ProductMonthCards
        groups={Object.values((receives as any[]).reduce((a: any, r: any) => {
          // ใช้ยอดรับจริงให้ตรงกับตารางสรุปด้านล่าง (ยอดใบส่งของ ± ขาด/เกิน)
          const k = r.product_name; (a[k] ??= { name: k, unit: r.unit, color: r.color, project: r.project, qty: 0 }).qty += Number(r.actual_qty ?? r.quantity) || 0; return a;
        }, {})) as any[]}
        period={!dateFilter.date && !dateFilter.from && !dateFilter.to ? 'สะสมทั้งหมด' : dateFilterLabel(dateFilter)} />}

      {/* สลับมุมมอง: ตารางสรุปรายวัน หรือ รายการทีละใบ */}
      <div className="flex items-center gap-1.5 bg-gray-100 rounded-xl p-1 w-fit">
        <button type="button" onClick={() => setView('matrix')}
          className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition ${view === 'matrix' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}>
          📊 ตารางสรุปรายวัน
        </button>
        <button type="button" onClick={() => setView('list')}
          className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition ${view === 'list' ? 'bg-white shadow-sm text-gray-800' : 'text-gray-500 hover:text-gray-700'}`}>
          📄 รายการทีละใบ
        </button>
      </div>

      {view === 'matrix' && (
        isLoading
          ? <div className="card text-center text-gray-400 py-8">กำลังโหลด...</div>
          : <DateProductMatrix entries={matrixEntries} accent="blue" split
              emptyText={rq ? 'ไม่พบที่ค้นหา' : `ไม่มีรายการรับของใน${dateFilterLabel(dateFilter)}`}
              onDateClick={setEditingDay}
              onVarianceClick={(date, productId, productName) => setLotDetail({ date, productId, productName })} />
      )}

      {lotDetail && <LotDetailDialog {...lotDetail} onClose={() => setLotDetail(null)} />}

      {view === 'list' && <>
      <BulkActionBar count={selected.size} onDelete={handleBulkDelete} onClear={clear} deleting={bulkDeleting} />

      <div className="card p-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr className="text-left text-xs text-gray-500">
              <th className="px-4 py-3 w-8">
                <input type="checkbox" checked={receives.length > 0 && receives.every((r: any) => selected.has(r.id))}
                  onChange={() => toggleAll(receives.map((r: any) => r.id))} />
              </th>
              <th className="px-4 py-3 font-medium">เลขที่รับ</th>
              <th className="px-4 py-3 font-medium">วันที่</th>
              <th className="px-4 py-3 font-medium">สินค้า</th>
              <th className="px-4 py-3 font-medium text-right">ตามใบส่งของ</th>
              <th className="px-4 py-3 font-medium text-right" title="ยอดตามใบส่งของ ± ของที่ขาด/เกินจริง ซึ่งพบตอนสมาชิกเบิกงานไปนับ (ระบบปรับให้เองจากการแก้ยอดใบเบิก)">
                รับจริง
              </th>
              <th className="px-4 py-3 font-medium">เลขเอกสารโรงงาน</th>
              <th className="px-4 py-3 font-medium">หมายเหตุ</th>
              <th className="px-4 py-3 font-medium"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={9} className="py-8 text-center text-gray-400">กำลังโหลด...</td></tr>}
            {receives.map((r: any) => (
              <tr key={r.id} className={`border-b border-gray-50 hover:bg-gray-50 ${selected.has(r.id) ? 'bg-blue-50/50' : ''}`}>
                <td className="px-4 py-3"><input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} /></td>
                <td className="px-4 py-3 font-mono text-xs text-blue-600 font-semibold">{r.code}</td>
                <td className="px-4 py-3 text-gray-600">{r.received_at}{r.created_by && <div className="text-xs text-gray-400">โดย {r.created_by}</div>}</td>
                <td className="px-4 py-3 font-medium text-gray-800">
                  <span className="inline-flex items-center gap-2">
                    {r.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: r.color }} />}
                    {r.product_name}
                  </span>
                </td>
                <td className="px-4 py-3 text-right text-gray-500">{r.quantity.toLocaleString()} {r.unit}</td>
                {/* รับจริง — คลิกกรอกยอดที่นับได้เองตอนของลงจากรถ ถ้าไม่กรอก ระบบคิดให้จากที่สมาชิกแจ้งขาด/เกิน */}
                <td className="px-4 py-3 text-right">
                  <CountedCell row={r} onSave={(qty) => countedMut.mutate({ id: r.id, qty })} saving={countedMut.isPending} />
                </td>
                <td className="px-4 py-3 text-gray-500">{r.factory_ref || '-'}</td>
                <td className="px-4 py-3 text-gray-400 text-xs">{r.notes || '-'}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <button className="text-gray-400 hover:text-amber-600" title="แก้ไข" onClick={() => setEditing(r)}>
                      <Edit2 size={15} />
                    </button>
                    <button className="text-gray-400 hover:text-red-600" title="ลบ"
                      onClick={() => { if (confirm(`ลบรายการรับของ ${r.code}?`)) deleteMut.mutate(r.id); }}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!isLoading && receives.length === 0 && <tr><td colSpan={9} className="py-8 text-center text-gray-400">ยังไม่มีรายการ</td></tr>}
          </tbody>
        </table>
      </div>
      </>}

      {showModal && (
        <ReceiveModal products={activeProducts} onClose={() => setShowModal(false)} />
      )}

      {editingDay && (
        <EditDayModal date={editingDay} products={products as any[]} onClose={() => setEditingDay(null)} />
      )}

      {editing && (
        <EditReceiveModal
          rec={editing}
          products={(products as any[]).filter((p: any) => p.active || p.id === editing.product_id)}
          onClose={() => setEditing(null)}
          onSaved={() => { qc.invalidateQueries({ queryKey: ['receives'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); }}
        />
      )}
    </div>
  );
}
