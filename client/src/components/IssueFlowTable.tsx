// ตารางสรุป "รับเข้า → เบิกออก → ยกไป" ของหน้าเบิกงาน แถวละสินค้า
// แสดงเฉพาะสินค้าที่มีการแจกจ่ายในช่วงนั้น · ดูได้ 3 แบบ: รายวันที่เบิก / สะสมทั้งเดือน / สะสมทั้งหมด
// ตัวเลขทั้งหมดมาจาก /api/receives/balance (ระบบล็อตเดียวกับหน้าสต็อก): ยกมา + รับเข้า − เบิกออก (+ ปรับยอด) = ยกไป
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { issueApi, receiveApi } from '../api';
import { DateFilterValue, dateFilterLabel } from './DateRangeFilter';
import { parseProductLabel } from '../projectLabel';
import { sortByColorGroup } from '../productOrder';

type Mode = 'day' | 'month' | 'all';
type Row = {
  product_id: number; name: string; color?: string; unit?: string;
  opening: number; received: number; issued: number; adjusted: number; closing: number; now: number; outside: number;
};
type NumKey = 'opening' | 'received' | 'issued' | 'adjusted' | 'closing' | 'outside';
export type WaitingLots = Record<string, { lots: { date: string; qty: number }[] }>;

const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const signed = (n: number) => n ? `${n > 0 ? '+' : '−'}${fmt(Math.abs(n))}` : '0';
const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_DOW = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const shortTH = (iso: string) => { const [, m, d] = iso.slice(0, 10).split('-').map(Number); return `${d} ${TH_M[m - 1]}`; };
const dayTH = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return `${TH_DOW[new Date(y, m - 1, d).getDay()]} ${shortTH(iso)}`; };
const sum = (rows: Row[], k: NumKey) => rows.reduce((s, r) => s + (r[k] || 0), 0);
const memberTotal = (issues: any[]) => new Set(issues.map(i => i.member_id ?? i.member_name)).size;

export default function IssueFlowTable({ dateFilter, waiting }: {
  dateFilter: DateFilterValue; waiting?: WaitingLots;
}) {
  const [mode, setMode] = useState<Mode>('day');
  // เดือนของกรอบสรุป ตามตัวกรองวันที่ของหน้า (ไม่ได้เลือกเดือน/วัน = เดือนปัจจุบัน)
  const month = (dateFilter.date || dateFilter.from || new Date().toISOString()).slice(0, 7);
  const picked = dateFilter.date?.length === 10 ? dateFilter.date : '';
  useEffect(() => { if (picked) setMode('day'); }, [picked]);

  // key ขึ้นต้น 'receive-lots' / 'issues' — การเบิก/แก้/ลบ ที่ invalidate อยู่แล้วจะรีเฟรชกรอบนี้ด้วย
  const monthBal = useQuery({ queryKey: ['receive-lots', 'balance', { date: month }], queryFn: () => receiveApi.balance({ date: month }) });
  const monthIssues = useQuery({ queryKey: ['issues', '', { date: month }], queryFn: () => issueApi.list({ date: month }) });

  // วันรอยต่อรอบ (เดือนที่ปิดแล้ว) เป็นของรอบถัดไป — ตัดออกให้ตรงกับยอดของ server
  const seam: string = monthBal.data?.end_exclusive ? String(monthBal.data.end).slice(0, 10) : '';
  const issuesInRound = ((monthIssues.data || []) as any[]).filter(i => String(i.issued_at).slice(0, 10) !== seam);
  const days = [...new Set(issuesInRound.map(i => String(i.issued_at).slice(0, 10)))].sort();
  // เลือก "วันเดียว" ที่ตัวกรองด้านบน = ดูวันนั้น · ไม่ได้เลือก = วันเบิกล่าสุดของเดือน
  const day = picked || days[days.length - 1] || '';

  const dayBal = useQuery({
    queryKey: ['receive-lots', 'balance', { date: day }], queryFn: () => receiveApi.balance({ date: day }),
    enabled: mode === 'day' && !!day,
  });
  const allBal = useQuery({
    queryKey: ['receive-lots', 'balance', {}], queryFn: () => receiveApi.balance({}), enabled: mode === 'all',
  });

  const active = mode === 'day' ? dayBal : mode === 'month' ? monthBal : allBal;
  const all = (active.data?.products || []) as Row[];
  const rows = sortByColorGroup(all.filter(r => r.issued), r => r.name, r => r.color);
  // สินค้าที่ไม่ได้แจกในช่วงนี้แต่ยังมีของค้าง — บอกเป็นบรรทัดเดียว กันเข้าใจว่าไม่มีของเหลือ
  const idle = sortByColorGroup(all.filter(r => !r.issued && r.closing), r => r.name, r => r.color);

  const monthName = dateFilterLabel({ date: month });
  const period = mode === 'day' ? (day ? dayTH(day) : monthName) : mode === 'month' ? `สะสมเดือน ${monthName}` : 'สะสมทั้งหมด';
  const carryLabel = mode === 'day' ? 'ยกไปวันอื่น' : 'ยกไป (รอเบิก)';
  const members = mode === 'day' ? memberTotal(((monthIssues.data || []) as any[]).filter(i => String(i.issued_at).slice(0, 10) === day))
    : mode === 'month' ? memberTotal(issuesInRound) : 0;
  const loading = monthBal.isLoading || monthIssues.isLoading || (mode !== 'month' && active.isLoading && (mode === 'all' || !!day));

  // คอลัมน์ปรับยอด / ก่อนเริ่มนับสต็อก โผล่เฉพาะเมื่อมีตัวเลข — ให้แต่ละแถวบวกลบแล้วลงตัว
  const hasAdj = rows.some(r => r.adjusted);
  const hasOutside = rows.some(r => r.outside);

  return (
    <section aria-label="สรุปรับเข้าและเบิกออก" className="space-y-2.5">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h2 className="text-base font-bold text-ink">รับเข้า → เบิกออก — {period}
          {!!members && <span className="ml-2 text-sm font-normal text-stone-600">สมาชิก {members} คน</span>}
        </h2>
        <div className="inline-flex flex-wrap rounded-3xl bg-black/[0.06] p-1 text-sm" role="group" aria-label="ช่วงยอดที่แสดง">
          {([['day', 'รายวันที่เบิก'], ['month', `เดือน ${monthName}`], ['all', 'สะสมทั้งหมด']] as [Mode, string][]).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
              className={`px-3.5 py-1.5 rounded-full font-medium transition-all ${mode === key ? 'bg-white text-ink shadow-sm' : 'text-stone-600 hover:text-ink'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {active.isError || monthBal.isError || monthIssues.isError ? (
        <div className="card text-center text-rose-600 py-6">โหลดยอดไม่สำเร็จ ลองรีเฟรชหน้าอีกครั้ง</div>
      ) : loading ? (
        <div className="card text-center text-stone-500 py-6">กำลังโหลด…</div>
      ) : rows.length === 0 || (mode === 'day' && !day) ? (
        <div className="card text-center text-stone-500 py-6">
          ยังไม่มีการเบิกงานใน {period}
          {mode !== 'all' && <div className="text-xs mt-1">ดูวันหรือเดือนอื่นได้จากตัวกรองวันที่ด้านบน</div>}
        </div>
      ) : (
        <>
          <div className="card !p-0 overflow-x-auto">
            <table className="w-full tabular-nums [&_td]:text-xs sm:[&_td]:text-sm [&_th]:text-[11px] sm:[&_th]:text-xs">
              <thead>
                <tr className="text-[11px] sm:text-xs text-stone-500 border-b bg-stone-50/80">
                  <th className="px-2 sm:px-3 py-2 font-medium text-left">ชนิดงาน</th>
                  <th className="px-1 sm:px-3 py-2 font-medium text-right">ยกมา</th>
                  <th className="px-1 sm:px-3 py-2 font-medium text-right">รับเข้า</th>
                  <th className="px-1 sm:px-3 py-2 font-semibold text-right text-ink">เบิกออก</th>
                  {hasAdj && <th className="px-1 sm:px-3 py-2 font-medium text-right">ปรับยอด</th>}
                  {hasOutside && <th className="px-1 sm:px-3 py-2 font-medium text-right" title={active.data?.stock_cutoff ? `รายการก่อนวันเริ่มนับสต็อก ${shortTH(active.data.stock_cutoff)}` : undefined}>ก่อนเริ่มนับสต็อก</th>}
                  <th className="px-2 sm:px-3 py-2 font-semibold text-right text-amber-800 bg-amber-50">{carryLabel}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const { num, label } = parseProductLabel(r.name);
                  const lots = r.closing && r.closing === r.now ? waiting?.[r.name]?.lots : undefined;
                  return (
                    <tr key={r.product_id} className="border-b border-stone-100 align-top">
                      <td className="px-2 sm:px-3 py-1.5" title={r.name}>
                        <span className="flex items-center gap-1.5">
                          <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: r.color || '#d6d3d1' }} />
                          <span className="text-ink whitespace-nowrap">{label}{num && <span className="block sm:inline text-stone-500 leading-tight"> {num}</span>}</span>
                        </span>
                      </td>
                      <td className="px-1 sm:px-3 py-1.5 text-right"><Num n={r.opening} /></td>
                      <td className="px-1 sm:px-3 py-1.5 text-right"><Num n={r.received} /></td>
                      <td data-qty className="px-1 sm:px-3 py-1.5 text-right font-bold text-ink">{fmt(r.issued)}</td>
                      {hasAdj && <td className="px-1 sm:px-3 py-1.5 text-right text-stone-600">{r.adjusted ? signed(r.adjusted) : <span className="text-stone-300">–</span>}</td>}
                      {hasOutside && <td className="px-1 sm:px-3 py-1.5 text-right text-stone-600">{r.outside ? signed(r.outside) : <span className="text-stone-300">–</span>}</td>}
                      <td className={`px-2 sm:px-3 py-1.5 text-right font-semibold bg-amber-50/70 ${r.closing < 0 ? 'text-rose-600' : r.closing ? 'text-amber-800' : 'text-stone-400'}`}>
                        {r.closing < 0 && '⚠ '}{fmt(r.closing)}
                        {lots && lots.length > 0 && (
                          <div className="text-[10px] font-normal leading-snug">{lots.map(l => <div key={l.date}>ล็อต {shortTH(l.date)}: {fmt(l.qty)}</div>)}</div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-stone-50 font-semibold text-ink">
                  <td className="px-2 sm:px-3 py-2">รวม</td>
                  <td className="px-1 sm:px-3 py-2 text-right"><Num n={sum(rows, 'opening')} /></td>
                  <td className="px-1 sm:px-3 py-2 text-right">{fmt(sum(rows, 'received'))}</td>
                  <td className="px-1 sm:px-3 py-2 text-right font-bold">{fmt(sum(rows, 'issued'))}</td>
                  {hasAdj && <td className="px-1 sm:px-3 py-2 text-right">{signed(sum(rows, 'adjusted'))}</td>}
                  {hasOutside && <td className="px-1 sm:px-3 py-2 text-right">{signed(sum(rows, 'outside'))}</td>}
                  <td className={`px-2 sm:px-3 py-2 text-right bg-amber-50 ${sum(rows, 'closing') < 0 ? 'text-rose-600' : 'text-amber-800'}`}>{fmt(sum(rows, 'closing'))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {!loading && idle.length > 0 && (mode !== 'day' || !!day) && (
        <div data-idle className="flex items-center flex-wrap gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
          <b>{carryLabel} (ไม่ได้แจกในช่วงนี้)</b>
          {idle.map(r => (
            <span key={r.product_id} className={`rounded-full bg-white border px-2.5 ${r.closing < 0 ? 'border-rose-300 text-rose-700' : 'border-amber-200'}`}>
              {r.name} <b className="tabular-nums">{fmt(r.closing)}</b>
            </span>
          ))}
        </div>
      )}
      <p className="text-xs text-stone-500">
        ยกมา = ของรอเบิกที่เหลือจากก่อนหน้า · {carryLabel} = ของที่ยังไม่ได้แจกเมื่อจบช่วงนั้น
        {seam && mode === 'month' && ` · ไม่รวม ${shortTH(seam)} (วันรอยต่อ นับเป็นของรอบถัดไป)`}
        {' '}· ตัวแดง = ติดลบ คือเบิกเกินของที่รับจริง ต้องตรวจ
      </p>
    </section>
  );
}

function Num({ n }: { n: number }) {
  return n ? <span className={n < 0 ? 'text-rose-600' : undefined}>{fmt(n)}</span> : <span className="text-stone-300">–</span>;
}
