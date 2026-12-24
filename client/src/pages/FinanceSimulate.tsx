import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { reportApi } from '../api';
import { Calculator, Loader2, Info, RotateCcw, TrendingUp, TrendingDown } from 'lucide-react';

/* Simulate การเงิน — ถ้าส่งงานล็อตล่าสุดที่รับจากโรงงานออกไป จะได้เงินกี่บาท
   ใช้ข้อมูลล็อตชุดเดียวกับ "คาดการณ์รายรับ" ในหน้าภาพรวม (server: latestLotPipeline)
   ปรับจำนวนที่จะส่ง / สัดส่วน NG ที่โรงงานอาจแจ้ง แล้วคำนวณซ้ำได้ทันที — หน้านี้ไม่เขียนข้อมูลใดๆ */
const thb = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const thb2 = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const monthLabel = (m: string) => { const [y, mo] = m.split('-'); return `${TH_MONTHS[parseInt(mo) - 1]} ${parseInt(y) + 543}`; };
const dateLabel = (d?: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

// สูตรสรุปเดือน — ตรงกับ final_net_month ของหน้าภาพรวม (รายรับ − ภาษี − ค่าแรง − ค่าตอบแทนผู้บริหาร − ค่าบริหาร − ค่าใช้จ่ายประจำ)
function summarize(d: any, lotPaid: number) {
  const revenue = d.revenue_now + lotPaid;
  const tax = revenue * d.tax_pct / 100;
  const managerComp = d.managers.reduce((s: number, m: any) => s + (m.type === 'percent' ? revenue * m.rate / 100 : m.rate), 0) + d.manager_extra;
  const recurring = d.recurring.reduce((s: number, l: any) => s + (l.kind === 'percent' ? revenue * l.value / 100 : l.value), 0);
  const general = d.general_expenses;
  const net = revenue - tax - d.wage_month - managerComp - general - recurring;
  return { revenue, tax, wage: d.wage_month, managerComp, general, recurring, net };
}

function Row({ label, value, sub, bold, tone, minus }: { label: string; value: number; sub?: string; bold?: boolean; tone?: string; minus?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 py-1.5 ${bold ? 'font-bold' : ''}`}>
      <span className={tone || 'text-slate-600'}>{label}{sub && <span className="block text-[11px] font-normal text-slate-400">{sub}</span>}</span>
      <span className={`tabular-nums shrink-0 ${tone || 'text-slate-800'}`}>{minus ? '−' : ''}฿{thb2(Math.abs(value))}</span>
    </div>
  );
}

export default function FinanceSimulate() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  const { data, isLoading, error } = useQuery({ queryKey: ['finance-simulate', month], queryFn: () => reportApi.financeSimulate(month) });
  const [qty, setQty] = useState<Record<number, number>>({});
  const [ngPct, setNgPct] = useState(0);

  const resetAll = () => {
    if (!data) return;
    setQty(Object.fromEntries((data.products as any[]).map(p => [p.id, p.qty])));
    setNgPct(0);
  };
  useEffect(() => { resetAll(); }, [data]);

  const calc = useMemo(() => {
    if (!data) return null;
    const rate = (data.bill_ng_rate_pct ?? 100) / 100;
    const lines = (data.products as any[]).map(p => {
      const q = Math.max(0, Math.min(Number(qty[p.id] ?? p.qty) || 0, p.lot_qty));
      const ngQty = q * ngPct / 100;
      const paidQty = Math.max(0, q - ngQty * rate);
      return { ...p, sendQty: q, ngQty, paidQty, gross: q * p.price, paid: paidQty * p.price, wage: q * p.wage_per_unit };
    });
    const gross = lines.reduce((s, l) => s + l.gross, 0);
    const paid = lines.reduce((s, l) => s + l.paid, 0);
    const wage = lines.reduce((s, l) => s + l.wage, 0);
    const before = summarize(data, 0);
    const after = summarize(data, paid);
    return { lines, gross, paid, ngDeduct: gross - paid, wage, taxOnLot: paid * data.tax_pct / 100, before, after };
  }, [data, qty, ngPct]);

  const cardCls = 'rounded-3xl bg-white/80 border border-slate-100 shadow-sm overflow-hidden';
  const hasLot = !!data && data.products.length > 0;

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
      <div className="flex items-center gap-2">
        <Calculator size={22} className="text-forest" />
        <h1 className="text-xl font-bold text-gray-800">Simulate การเงิน</h1>
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">เดือนที่จะส่งงาน</label>
          <input type="month" className="input" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
        </div>
        <p className="text-xs text-gray-500 pb-2 max-w-xl">
          จำลองว่า<b>ถ้าส่งงานล็อตล่าสุดที่รับจากโรงงานออกไป</b>ในเดือนนี้ จะได้เงินจากโรงงานเท่าไหร่ และกำไรสุทธิของเดือนจะเป็นเท่าไหร่
          — เป็นการคำนวณคาดการณ์เท่านั้น ไม่มีการบันทึกข้อมูลใดๆ ลงระบบ
        </p>
      </div>

      {isLoading && <div className="py-12 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>}
      {error && <p className="text-sm text-rose-600">โหลดข้อมูลไม่สำเร็จ</p>}
      {data && !hasLot && (
        <div className="card text-center text-gray-400 py-8">ยังไม่มีงานล็อตที่รับจากโรงงาน (หรือล็อตล่าสุดส่งออกครบแล้ว) — ไม่มีอะไรให้จำลอง</div>
      )}

      {data && calc && hasLot && (
        <>
          {/* คำตอบหลัก */}
          <div className="rounded-3xl bg-forest text-white p-5 shadow-lg shadow-stone-900/10">
            <p className="text-sm text-white/80">
              ถ้าส่งล็อตล่าสุด (รับจากโรงงานเมื่อ {dateLabel(data.last_receive)}) ออกไป จะได้เงินจากโรงงาน
            </p>
            <p className="text-4xl md:text-5xl font-bold tabular-nums leading-tight mt-1">฿{thb2(calc.paid)}</p>
            <p className="text-sm text-white/85 mt-2 tabular-nums">
              {thb(calc.lines.reduce((s, l) => s + l.sendQty, 0))} เส้น
              {calc.ngDeduct > 0.005 ? ` · หักงาน NG ที่โรงงานอาจแจ้ง −฿${thb2(calc.ngDeduct)}` : ''}
              {' · '}หลังหักภาษี ณ ที่จ่าย {data.tax_pct}% (−฿{thb2(calc.taxOnLot)}) เหลือรับสุทธิ ฿{thb2(calc.paid - calc.taxOnLot)}
            </p>
          </div>

          {/* ตัวปรับ */}
          <div className="card space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-semibold text-gray-700 text-sm">ปรับสถานการณ์</h2>
              <button className="btn-secondary btn-sm ml-auto flex items-center gap-1" onClick={resetAll}><RotateCcw size={13} /> กลับค่าเริ่มต้น</button>
            </div>
            <div className="flex flex-wrap items-end gap-4">
              <div>
                <label className="label">โรงงานแจ้ง NG กี่ % ของที่ส่ง</label>
                <div className="flex items-center gap-2">
                  <input type="number" min={0} max={100} step="0.1" className="input w-28 text-right" value={ngPct}
                    onChange={e => setNgPct(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
                  <span className="text-sm text-gray-500">%</span>
                </div>
              </div>
              <p className="text-xs text-gray-400 pb-2 max-w-md">
                ค่าเริ่มต้น 0% = ส่งเป็นงานดีทั้งหมด · โรงงานหักงาน NG ตามอัตราที่ตั้งไว้ในหน้าวางบิล ({thb(data.bill_ng_rate_pct)}% ของจำนวน NG)
              </p>
            </div>
          </div>

          {/* ตารางรุ่น */}
          <div className={cardCls}>
            <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70">
              <h2 className="font-semibold text-slate-700 text-sm">งานล็อตล่าสุดแยกรุ่น — แก้จำนวนที่จะส่งได้</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm tabular-nums">
                <thead className="text-xs text-slate-500 border-b">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">รุ่น</th>
                    <th className="px-3 py-2.5 text-right font-medium">รับเข้าล็อตนี้</th>
                    <th className="px-3 py-2.5 text-right font-medium">ส่งได้ (พร้อมส่ง)</th>
                    <th className="px-3 py-2.5 text-right font-medium">จำนวนที่จะส่ง</th>
                    <th className="px-3 py-2.5 text-right font-medium">ราคา/เส้น</th>
                    <th className="px-4 py-2.5 text-right font-medium">ได้เงิน</th>
                  </tr>
                </thead>
                <tbody>
                  {calc.lines.map(l => (
                    <tr key={l.id} className="border-b border-slate-50">
                      <td className="px-4 py-2 whitespace-nowrap">
                        {l.color && <span className="inline-block w-2.5 h-2.5 rounded-full border border-slate-300 mr-2 align-middle" style={{ background: l.color }} />}{l.name}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-500">{thb(l.lot_qty)}</td>
                      <td className="px-3 py-2 text-right text-slate-500">{thb(l.qty)}</td>
                      <td className="px-3 py-2 text-right">
                        <input type="number" min={0} max={l.lot_qty} className="input !min-h-[34px] !py-1 !px-2 w-28 text-right text-sm"
                          value={qty[l.id] ?? l.qty} onChange={e => setQty(q => ({ ...q, [l.id]: Math.max(0, Number(e.target.value) || 0) }))} />
                      </td>
                      <td className="px-3 py-2 text-right text-slate-500">{Number(l.price).toFixed(3)}</td>
                      <td className="px-4 py-2 text-right font-semibold text-emerald-700">฿{thb2(l.paid)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-emerald-50/60 font-semibold">
                    <td className="px-4 py-2.5">รวม</td>
                    <td className="px-3 py-2.5 text-right">{thb(calc.lines.reduce((s, l) => s + l.lot_qty, 0))}</td>
                    <td className="px-3 py-2.5 text-right">{thb(calc.lines.reduce((s, l) => s + l.qty, 0))}</td>
                    <td className="px-3 py-2.5 text-right">{thb(calc.lines.reduce((s, l) => s + l.sendQty, 0))}</td>
                    <td></td>
                    <td className="px-4 py-2.5 text-right text-emerald-700">฿{thb2(calc.paid)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="px-5 py-2.5 text-[11px] text-slate-500 border-t">
              "ส่งได้" = งานที่พร้อมส่งจริงในสต็อก ณ ตอนนี้ (ไม่เกินยอดที่รับเข้าล็อตนี้) · จำนวนที่จะส่งเพิ่มได้ไม่เกินยอดรับเข้าของล็อต
            </p>
          </div>

          {/* งบเดือน ก่อน/หลัง */}
          <div className={cardCls}>
            <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center gap-2">
              <h2 className="font-semibold text-slate-700 text-sm">กำไรสุทธิเดือน {monthLabel(month)} ก่อน-หลังส่งล็อตนี้</h2>
            </div>
            <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              {([['ตอนนี้ (ยังไม่ส่งล็อตนี้)', calc.before, false], ['หลังส่งล็อตนี้', calc.after, true]] as const).map(([title, s, isAfter]) => (
                <div key={title} className={`rounded-2xl p-4 ${isAfter ? 'bg-emerald-50/60 border border-emerald-100' : 'bg-slate-50 border border-slate-100'}`}>
                  <p className="text-xs font-semibold text-slate-500 mb-1">{title}</p>
                  <Row label="รายรับจาก Amphenol" value={s.revenue} />
                  <Row label={`ภาษี ณ ที่จ่าย ${data.tax_pct}%`} value={s.tax} minus />
                  <Row label="ค่าแรงจ่ายสมาชิก (ตามรอบจ่าย)" value={s.wage} minus />
                  <Row label="ค่าตอบแทนผู้บริหาร" value={s.managerComp} minus />
                  <Row label="ค่าบริหารจัดการ" value={s.general} minus />
                  {s.recurring > 0 && <Row label="ค่าใช้จ่ายประจำ" value={s.recurring} minus />}
                  <div className="border-t mt-1 pt-1">
                    <Row label="กำไรสุทธิ" value={s.net} bold tone={s.net >= 0 ? 'text-emerald-700' : 'text-rose-600'} minus={s.net < 0} />
                  </div>
                </div>
              ))}
            </div>
            <div className="px-5 pb-4">
              {(() => {
                const diff = calc.after.net - calc.before.net;
                const up = diff >= 0;
                return (
                  <p className={`text-sm font-semibold flex items-center gap-1.5 ${up ? 'text-emerald-700' : 'text-rose-600'}`}>
                    {up ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                    กำไรสุทธิเดือนนี้ {up ? 'เพิ่มขึ้น' : 'ลดลง'} ฿{thb2(Math.abs(diff))}
                    <span className="font-normal text-slate-400 text-xs">(หลังหักภาษี และค่าตอบแทน/ค่าใช้จ่ายที่คิดเป็น % ของรายรับ ที่ขยับตาม)</span>
                  </p>
                );
              })()}
            </div>
          </div>

          {/* ค่าแรงของล็อต */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
            <p className="flex items-start gap-2"><Info size={14} className="shrink-0 mt-0.5 text-slate-400" />
              <span>ค่าแรงสมาชิกของงานล็อตนี้ประมาณ <b>฿{thb2(calc.wage)}</b> (จำนวนที่จะส่ง × ค่าแรงต่อเส้น) — กำไรขั้นต้นจากล็อตนี้ประมาณ <b>{calc.paid - calc.wage < 0 ? '−' : ''}฿{thb2(Math.abs(calc.paid - calc.wage))}</b></span></p>
            <p className="pl-6">ตารางกำไรสุทธิด้านบนใช้ค่าแรงตาม<b>รอบจ่ายจริงของเดือน</b>เหมือนหน้าภาพรวม (ค่าแรงจ่ายตามวันที่สมาชิกคืนงาน ไม่ใช่วันที่ส่งออก) จึงไม่บวกค่าแรงล็อตนี้ซ้ำ</p>
            <p className="pl-6">หมายเหตุ: ตัวเลขนี้คือเงินที่<b>โรงงานจะจ่าย</b>ตามราคาต่อเส้น — ระยะเวลาที่โรงงานโอนจริงขึ้นกับรอบวางบิล</p>
          </div>
        </>
      )}
    </div>
  );
}
