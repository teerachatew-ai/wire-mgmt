import { useEffect, useState } from 'react';
import { reportApi } from '../api';
import { Users, Save, RotateCcw, Loader2, DollarSign } from 'lucide-react';

/* ค่าตอบแทนผู้บริหาร (แยกออกจากหน้าสรุปค่าแรง) — ดู/กรอกค่าตอบแทนรายเดือนของผู้บริหารแต่ละคน
   ค่าที่กรอก "เฉพาะเดือน" (manager_month) มีผลเหนืออัตราปกติ · ใช้ข้อมูลชุดเดียวกับหน้าสรุปค่าแรง (reportApi.payrollMonthly) */
const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// ช่องกรอกค่าตอบแทนผู้บริหารรายเดือน (กำหนดเอง / ใช้อัตโนมัติ)
function MgrCompInput({ mg, month, onSaved }: { mg: any; month: string; onSaved: () => void }) {
  const isPercent = mg.compensation_type === 'percent';
  // แบบ % ของรายรับ: กรอก/แสดงเป็น "%" เฉพาะเดือนนี้ (ค่าเริ่มต้น = % ปกติของผู้บริหารคนนี้ ถ้ายังไม่เคยกำหนดเอง)
  // แบบจำนวนคงที่: กรอก/แสดงเป็นบาทเหมือนเดิม
  const defaultVal = () => isPercent
    ? String(mg.overridden ? mg.override_value : mg.amount)
    : String(Math.round((mg.computed || 0) * 100) / 100);
  const [val, setVal] = useState<string>(defaultVal());
  const [saving, setSaving] = useState(false);
  useEffect(() => { setVal(defaultVal()); }, [mg.computed, mg.override_value, mg.amount, month]);
  const changed = Number(val || 0) !== Number(defaultVal() || 0);
  const save = async () => { setSaving(true); try { await reportApi.setManagerMonth({ month, manager_id: mg.id, amount: val === '' ? null : Number(val) }); onSaved(); } finally { setSaving(false); } };
  const reset = async () => { setSaving(true); try { await reportApi.setManagerMonth({ month, manager_id: mg.id, amount: null }); onSaved(); } finally { setSaving(false); } };
  return (
    <div className="flex flex-col items-end gap-0.5">
      <div className="flex items-center justify-end gap-1.5">
        {mg.overridden ? <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">กำหนดเอง</span>
          : <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">อัตโนมัติ</span>}
        <div className="flex items-center gap-1">
          <input type="number" step="0.01" className="input !min-h-[34px] !py-1 !px-2 text-sm w-24 text-right" value={val} onChange={e => setVal(e.target.value)} />
          <span className="text-xs text-gray-400 w-4">{isPercent ? '%' : 'บ.'}</span>
        </div>
        {changed && <button className="text-blue-600 hover:text-blue-800" title="บันทึกเดือนนี้" onClick={save} disabled={saving}><Save size={15} /></button>}
        {mg.overridden && !changed && <button className="text-gray-400 hover:text-gray-600" title="กลับไปใช้อัตโนมัติ" onClick={reset} disabled={saving}><RotateCcw size={14} /></button>}
      </div>
      {isPercent && <span className="text-[10px] text-gray-400">= ฿{fmt(mg.computed)}</span>}
    </div>
  );
}

export default function ManagerComp() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const [fetching, setFetching] = useState(false);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');

  const load = async () => {
    setFetching(true); setErr('');
    try { setData(await reportApi.payrollMonthly(month)); }
    catch (e: any) { setErr(e?.response?.data?.error || 'โหลดข้อมูลไม่สำเร็จ'); }
    finally { setFetching(false); }
  };
  useEffect(() => { load(); }, [month]);

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <Users size={22} className="text-purple-600" />
        <h1 className="text-xl font-bold text-gray-800">ค่าตอบแทนผู้บริหาร</h1>
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">รอบจ่าย (เดือน)</label>
          <input type="month" className="input" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
        </div>
        {fetching && <span className="text-sm text-gray-500 flex items-center gap-2 pb-2"><Loader2 size={14} className="animate-spin" /> กำลังคำนวณ...</span>}
      </div>

      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-3xl p-4 shadow-lg shadow-stone-900/10 bg-forest text-white">
            <div className="flex items-center gap-2 mb-2 text-white/85"><DollarSign size={16} /><span className="text-xs">รายได้จาก Amphenol</span></div>
            <p className="text-2xl font-bold tabular-nums">{fmt(data.month_revenue ?? 0)}</p>
            <p className="text-xs mt-1 text-white/85">เดือนนี้ (ฐานคิดค่าตอบแทน)</p>
          </div>
          <div className="rounded-3xl p-4 shadow-lg shadow-stone-900/10 bg-rust text-white">
            <div className="flex items-center gap-2 mb-2 text-white/85"><Users size={16} /><span className="text-xs">ค่าตอบแทนผู้บริหารรวม</span></div>
            <p className="text-2xl font-bold tabular-nums">{fmt(data.total_manager_comp ?? 0)}</p>
            <p className="text-xs mt-1 text-white/85">
              {data.managers?.length || 0} คน{data.month_revenue > 0 ? ` · ${(data.total_manager_comp / data.month_revenue * 100).toFixed(1)}% ของรายได้` : ''}
            </p>
          </div>
        </div>
      )}
      {err && <p className="text-sm text-rose-600">{err}</p>}

      {data?.managers?.length > 0 && (
            <div className="card p-0 overflow-hidden">
              <div className="px-4 py-3 border-b bg-purple-50 flex items-center gap-2">
                <Users size={15} className="text-purple-600" />
                <h2 className="font-semibold text-purple-800 text-sm">ค่าตอบแทนผู้บริหาร</h2>
              </div>
              <table className="w-full text-sm">
                <thead className="border-b bg-gray-50">
                  <tr className="text-left text-xs text-gray-500">
                    <th className="px-4 py-2.5 font-medium">ลำดับ</th>
                    <th className="px-4 py-2.5 font-medium">ชื่อ-ตำแหน่ง</th>
                    <th className="px-4 py-2.5 font-medium">รูปแบบ</th>
                    <th className="px-4 py-2.5 font-medium text-right">อัตรา</th>
                    <th className="px-4 py-2.5 font-medium text-right">ค่าตอบแทนเดือนนี้</th>
                  </tr>
                </thead>
                <tbody>
                  {data.managers.map((mg: any, i: number) => (
                    <tr key={mg.id} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="px-4 py-2.5 text-gray-400 text-xs">คนที่ {i + 1}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-gray-800">{mg.name}</p>
                        {mg.role && <p className="text-xs text-gray-400">{mg.role}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <span className={`px-2 py-0.5 rounded-full ${mg.compensation_type === 'percent' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                          {mg.compensation_type === 'percent' ? `% ของรายได้` : 'ตายตัว'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-gray-600">
                        {mg.compensation_type === 'percent' ? `${mg.amount}%` : `${fmt(mg.amount)} บาท`}
                      </td>
                      <td className="px-4 py-2.5"><MgrCompInput mg={mg} month={month} onSaved={load} /></td>
                    </tr>
                  ))}
                  <tr className="bg-purple-50 border-t">
                    <td colSpan={4} className="px-4 py-2.5 text-sm font-semibold text-purple-800">รวมค่าตอบแทนผู้บริหาร</td>
                    <td className="px-4 py-2.5 text-right font-bold text-purple-800">{fmt(data.total_manager_comp)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
      {data && !(data.managers?.length > 0) && !fetching && (
        <div className="card text-center text-gray-400 py-8">ยังไม่มีผู้บริหารในระบบ — เพิ่มได้ที่หน้าตั้งค่า</div>
      )}
      <p className="text-xs text-gray-400">
        ค่าที่กรอกเฉพาะเดือนนี้ (ป้าย “กำหนดเอง”) มีผลเหนืออัตราปกติของผู้บริหารคนนั้น · กดไอคอนลูกศรย้อนเพื่อกลับไปใช้อัตโนมัติ
      </p>
    </div>
  );
}
