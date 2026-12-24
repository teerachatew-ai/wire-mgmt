import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { reportApi } from '../api';
import { Calculator, Loader2, Info, RotateCcw, Factory, Wallet, Landmark, Sparkles } from 'lucide-react';
import { HeroCard } from './Dashboard';
import ProfitPie from '../components/ProfitPie';

/* Simulate การเงิน — ถ้าส่งงานล็อตล่าสุดที่รับจากโรงงานออกไป จะได้เงินกี่บาท
   ใช้ข้อมูลล็อตชุดเดียวกับ "คาดการณ์รายรับ" ในหน้าภาพรวม (server: latestLotPipeline)
   ปรับจำนวนที่จะส่ง / สัดส่วน NG ที่โรงงานอาจแจ้ง แล้วคำนวณซ้ำได้ทันที — หน้านี้ไม่เขียนข้อมูลใดๆ */
const thb = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const thb2 = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const monthLabel = (m: string) => { const [y, mo] = m.split('-'); return `${TH_MONTHS[parseInt(mo) - 1]} ${parseInt(y) + 543}`; };
const dateLabel = (d?: string | null) => d ? new Date(d + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' }) : '-';

// สูตรสรุปเดือน — ฐานตรงกับ final_net_month ของหน้าภาพรวม; หลังส่งล็อตหักค่าแรงของล็อตเพิ่ม (รายรับ − ภาษี − ค่าแรง − ค่าตอบแทนผู้บริหาร − ค่าบริหาร − ค่าใช้จ่ายประจำ)
function summarize(d: any, lotPaid: number, lotWage = 0) {
  const revenue = d.revenue_now + lotPaid;
  const tax = revenue * d.tax_pct / 100;
  const managerLines = d.managers.map((m: any) => ({ id: m.id, name: m.name, role: m.role, amount: m.type === 'percent' ? revenue * m.rate / 100 : m.rate }));
  const managerComp = managerLines.reduce((s: number, m: any) => s + m.amount, 0) + d.manager_extra;
  const recurringLines = d.recurring.map((l: any) => ({ id: l.id, name: l.name, amount: l.kind === 'percent' ? revenue * l.value / 100 : l.value }));
  const recurring = recurringLines.reduce((s: number, l: any) => s + l.amount, 0);
  const general = d.general_expenses;
  const wage = d.wage_month + lotWage;                // ค่าแรงรอบจ่ายของเดือน + ค่าแรงของล็อตที่จะส่ง
  const gross = revenue - wage;                       // กำไรขั้นต้น (ก่อนหักภาษี/ผู้บริหาร/ค่าใช้จ่าย)
  const net = revenue - tax - wage - managerComp - general - recurring;
  return { revenue, tax, wage, lotWage, gross, grossAfterTax: gross - tax, managerLines, managerExtra: d.manager_extra, managerComp, recurringLines, recurring, general, net };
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
    const after = summarize(data, paid, wage);
    return { lines, gross, paid, ngDeduct: gross - paid, wage, taxOnLot: paid * data.tax_pct / 100, before, after };
  }, [data, qty, ngPct]);

  // รายการสินค้าตามหน้าภาพรวม (รายรับ/ค่าแรงรายรุ่นของเดือน) บวกล็อตที่จำลอง — ใช้วาด pie กำไรขั้นต้นแยกกลุ่มงาน
  const { data: perf } = useQuery({ queryKey: ['performance', month], queryFn: () => reportApi.performance(month) });
  const simProducts = useMemo(() => {
    if (!perf || !calc) return [] as any[];
    const byId = new Map(calc.lines.map(l => [l.id, l]));
    return (perf.products as any[]).map(p => {
      const l = byId.get(p.id);
      return l ? { ...p, revenue_month: (p.revenue_month || 0) + l.paid, wage_month: (p.wage_month || 0) + l.wage } : p;
    });
  }, [perf, calc]);

  const cardCls = 'rounded-3xl bg-white/80 border border-slate-100 shadow-sm overflow-hidden';
  const hasLot = !!data && data.products.length > 0;

  return (
    <div className="p-4 md:p-6 space-y-4 max-w-5xl mx-auto">
      <div className="flex items-center gap-2">
        <Calculator size={22} className="text-forest" />
        <h1 className="text-xl font-bold text-gray-800">Simulate การเงิน</h1>
        <Link to="/dashboard" className="btn-secondary btn-sm ml-auto">← กลับหน้าภาพรวม</Link>
      </div>

      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">เดือนที่จะส่งงาน</label>
          <input type="month" className="input" value={month} onChange={e => e.target.value && setMonth(e.target.value)} />
        </div>
        <p className="text-xs text-gray-500 pb-2 max-w-xl">
          จำลองว่า<b>ถ้าส่งงานล็อตล่าสุดที่รับจากโรงงานในเดือนที่เลือกออกไป</b> จะได้เงินจากโรงงานเท่าไหร่ และกำไรสุทธิของเดือนจะเป็นเท่าไหร่
          — เป็นการคำนวณคาดการณ์เท่านั้น ไม่มีการบันทึกข้อมูลใดๆ ลงระบบ
        </p>
      </div>

      {isLoading && <div className="py-12 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>}
      {error && <p className="text-sm text-rose-600">โหลดข้อมูลไม่สำเร็จ</p>}
      {data && !hasLot && (
        <div className="card text-center text-gray-400 py-8">เดือน {monthLabel(month)} ไม่มีงานล็อตที่รับจากโรงงาน (หรือส่งออกครบแล้ว) — ไม่มีอะไรให้จำลอง ลองเลือกเดือนที่มีการรับงาน</div>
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

          {/* สรุปชัดๆ ว่ากำไรหรือขาดทุน */}
          {(() => {
            const net = calc.after.net, profit = net >= 0;
            const lotNet = calc.paid - calc.taxOnLot - calc.wage;   // เฉพาะล็อตนี้: เงินที่ได้หลังภาษี − ค่าแรงของล็อต
            return (
              <div className={`rounded-3xl border-2 p-5 ${profit ? 'border-emerald-300 bg-emerald-50' : 'border-rose-300 bg-rose-50'}`}>
                <p className={`text-xl md:text-2xl font-bold ${profit ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {profit ? '✅ เดือนนี้มีกำไร' : '🔴 เดือนนี้ขาดทุน'} {monthLabel(month)} — {profit ? 'กำไร' : 'ขาดทุน'} ฿{thb2(Math.abs(net))}
                </p>
                <p className="text-sm text-slate-600 mt-1">
                  กำไรสุทธิรวมทั้งเดือน หลังส่งล็อตนี้ออกไปและหักค่าใช้จ่ายทุกอย่างแล้ว
                  {' '}(ตอนนี้ก่อนส่ง: {calc.before.net >= 0 ? 'กำไร' : 'ขาดทุน'} ฿{thb2(Math.abs(calc.before.net))})
                </p>
                <p className={`text-sm font-semibold mt-2 ${lotNet >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  เฉพาะล็อตนี้: {lotNet >= 0 ? 'ได้กำไร' : 'ขาดทุน'} ฿{thb2(Math.abs(lotNet))}
                  <span className="font-normal text-slate-500"> (เงินที่ได้ ฿{thb2(calc.paid)} − ภาษี ฿{thb2(calc.taxOnLot)} − ค่าแรงของล็อต ฿{thb2(calc.wage)})</span>
                </p>
              </div>
            );
          })()}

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

          {/* การ์ดสรุปแบบหน้าภาพรวม — ตัวเลข "หลังส่งล็อตนี้" */}
          <div>
            <p className="text-sm font-semibold text-stone-600 mb-2">ภาพรวมเดือน {monthLabel(month)} ถ้าส่งล็อตนี้ออกไปแล้ว</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <HeroCard theme="mint" icon={Factory} label="รายรับจาก Amphenol" value={thb2(calc.after.revenue)}
                sub={`ตอนนี้ ฿${thb2(calc.before.revenue)} (+฿${thb2(calc.after.revenue - calc.before.revenue)})`} sub2="(หลังหักงาน NG ที่โรงงานแจ้งแล้ว)" />
              <HeroCard theme="peach" icon={Wallet} label="ค่าแรงจ่ายสมาชิก" value={thb2(calc.after.wage)}
                sub={`ตอนนี้ ฿${thb2(calc.before.wage)} (+฿${thb2(calc.after.wage - calc.before.wage)} ค่าแรงล็อตนี้)`} />
              <HeroCard theme="sky" icon={Landmark} label="กำไรขั้นต้น (หลังหักภาษี ณ ที่จ่าย)" value={thb2(calc.after.grossAfterTax)}
                sub={`ตอนนี้ ฿${thb2(calc.before.grossAfterTax)} · อัตรากำไร ${calc.after.revenue > 0 ? (calc.after.grossAfterTax / calc.after.revenue * 100).toFixed(0) : 0}%`} />
              <HeroCard theme="violet" icon={Sparkles} label={calc.after.net >= 0 ? 'กำไรสุทธิ' : 'ขาดทุนสุทธิ'} value={thb2(calc.after.net)}
                sub={`ตอนนี้ ฿${thb2(calc.before.net)} · อัตรากำไร ${calc.after.revenue > 0 ? (calc.after.net / calc.after.revenue * 100).toFixed(0) : 0}%`} />
            </div>
          </div>

          {/* กำไรขั้นต้นแยกตามกลุ่มงาน (pie) — คิดรวมล็อตที่จำลอง */}
          {simProducts.length > 0 && (
            <div className={cardCls}>
              <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
                <span className="p-2 rounded-xl bg-sky-100 text-sky-600"><Landmark size={16} /></span>
                <h2 className="font-bold text-slate-800">กำไรขั้นต้น แยกตามกลุ่มงาน (หลังส่งล็อตนี้)</h2>
                <span className="ml-auto text-xs text-slate-400">เดือน {monthLabel(month)}</span>
              </div>
              <ProfitPie products={simProducts} period="month" periodLabel={`เดือน ${monthLabel(month)}`} />
            </div>
          )}

          {/* สรุปกำไรสุทธิ ตอนนี้ vs หลังส่งล็อต */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 overflow-x-auto">
            <p className="text-[11px] font-semibold tracking-wide uppercase text-slate-400 mb-2">สรุปกำไรสุทธิ (เดือน {monthLabel(month)})</p>
            <table className="w-full text-sm tabular-nums max-w-2xl">
              <thead>
                <tr className="text-xs text-slate-400 border-b border-slate-200">
                  <th className="text-left font-medium py-1">รายการ</th>
                  <th className="text-right font-medium py-1">ตอนนี้</th>
                  <th className="text-right font-medium py-1">หลังส่งล็อตนี้</th>
                  <th className="text-right font-medium py-1">เปลี่ยน</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const B = calc.before, A = calc.after;
                  const line = (label: string, b: number, a: number, o: { minus?: boolean; sub?: boolean; cls?: string; bold?: boolean } = {}) => {
                    const sg = o.minus ? -1 : 1, diff = (a - b) * sg;
                    const money = (v: number) => `${v * sg < 0 ? '−' : ''}฿${thb2(Math.abs(v))}`;
                    return (
                      <tr key={label} className={`${o.bold ? 'font-bold border-t border-slate-300' : ''}`}>
                        <td className={`py-1 ${o.sub ? 'pl-3 text-[11px] text-slate-500' : 'text-slate-600'}`}>{label}</td>
                        <td className={`py-1 text-right ${o.sub ? 'text-[11px] text-slate-500' : o.cls || 'text-slate-700'}`}>{money(b)}</td>
                        <td className={`py-1 text-right ${o.sub ? 'text-[11px] text-slate-500' : o.cls || 'text-slate-700'}`}>{money(a)}</td>
                        <td className={`py-1 text-right text-[11px] ${Math.abs(a - b) < 0.005 ? 'text-slate-300' : diff >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                          {Math.abs(a - b) < 0.005 ? '-' : `${diff >= 0 ? '+' : '−'}฿${thb2(Math.abs(diff))}`}
                        </td>
                      </tr>
                    );
                  };
                  const rows = [
                    line('รายรับจาก Amphenol', B.revenue, A.revenue, { cls: 'text-emerald-700' }),
                    line('หัก ค่าแรงสมาชิก (รอบจ่ายของเดือน)', B.wage - B.lotWage, A.wage - A.lotWage, { minus: true, cls: 'text-rose-600' }),
                    line('หัก ค่าแรงของล็อตนี้ (ประมาณ)', B.lotWage, A.lotWage, { minus: true, cls: 'text-rose-600' }),
                    line('กำไรขั้นต้น (ก่อนหักผู้บริหาร/บริหาร)', B.gross, A.gross, { bold: true, cls: 'text-emerald-700' }),
                    line(`หัก ภาษี ณ ที่จ่าย ${data.tax_pct}%`, B.tax, A.tax, { minus: true, cls: 'text-rose-600' }),
                    line('หัก ค่าตอบแทนผู้บริหาร', B.managerComp, A.managerComp, { minus: true, cls: 'text-rose-600' }),
                    ...A.managerLines.map((m: any, i: number) => line(`↳ ${m.name}${m.role ? ` (${m.role})` : ''}`, B.managerLines[i].amount, m.amount, { minus: true, sub: true })),
                    ...(B.managerExtra > 0 ? [line('↳ ค่าตอบแทนอื่นๆ (เพิ่มเองรายเดือน)', B.managerExtra, A.managerExtra, { minus: true, sub: true })] : []),
                    ...(A.recurring > 0 ? [line('หัก ค่าใช้จ่ายประจำ', B.recurring, A.recurring, { minus: true, cls: 'text-rose-600' }),
                      ...A.recurringLines.map((l: any, i: number) => line(`↳ ${l.name}`, B.recurringLines[i].amount, l.amount, { minus: true, sub: true }))] : []),
                    line('หัก ค่าใช้จ่ายบริหารจัดการ', B.general, A.general, { minus: true, cls: 'text-rose-600' }),
                    line(A.net >= 0 ? 'กำไรสุทธิสุดท้าย (มีกำไร)' : 'ขาดทุนสุทธิสุดท้าย (ขาดทุน)', B.net, A.net, { bold: true, cls: A.net >= 0 ? 'text-violet-700' : 'text-rose-600' }),
                  ];
                  return rows;
                })()}
              </tbody>
            </table>
          </div>

          {/* ค่าแรงของล็อต */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
            <p className="flex items-start gap-2"><Info size={14} className="shrink-0 mt-0.5 text-slate-400" />
              <span>ค่าแรงสมาชิกของงานล็อตนี้ประมาณ <b>฿{thb2(calc.wage)}</b> (จำนวนที่จะส่ง × ค่าแรงต่อเส้น) — กำไรขั้นต้นจากล็อตนี้ประมาณ <b>{calc.paid - calc.wage < 0 ? '−' : ''}฿{thb2(Math.abs(calc.paid - calc.wage))}</b></span></p>
            <p className="pl-6">ตารางกำไรสุทธิ "หลังส่งล็อตนี้" หักค่าแรงของล็อตนี้เพิ่มจากค่าแรงรอบจ่ายของเดือนแล้ว — ถ้าค่าแรงของงานนี้ถูกจ่ายไปในรอบจ่ายที่ผ่านมา ตัวเลขอาจหักซ้ำเล็กน้อย</p>
            <p className="pl-6">หมายเหตุ: ตัวเลขนี้คือเงินที่<b>โรงงานจะจ่าย</b>ตามราคาต่อเส้น — ระยะเวลาที่โรงงานโอนจริงขึ้นกับรอบวางบิล</p>
          </div>
        </>
      )}
    </div>
  );
}
