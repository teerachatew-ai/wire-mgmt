import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { reportApi, expenseApi, memberApi, managerApi } from '../api';
import {
  Factory, Wallet, Sparkles, Truck, ShieldCheck, Clock,
  AlertTriangle, Users, FileStack, Calculator, Plus, Trash2, Receipt, FileDown, Loader2, FileText, Landmark, TrendingUp,
} from 'lucide-react';
import { downloadBlob, openDownloadTab } from '../utils/downloadBlob';
import ProfitPie from '../components/ProfitPie';
import BulkActionBar from '../components/BulkActionBar';
import { useBulkSelect, bulkDelete, bulkDeleteSummary } from '../utils/bulkSelect';

/* ── Monthly management expenses manager ── */
function ExpensesManager({ month }: { month: string }) {
  const qc = useQueryClient();
  const { data: list = [] } = useQuery({ queryKey: ['expenses', month], queryFn: () => expenseApi.list(month) });
  const { data: members = [] } = useQuery({ queryKey: ['members'], queryFn: () => memberApi.list() });
  const { data: managers = [] } = useQuery({ queryKey: ['managers'], queryFn: () => managerApi.list() });
  const [desc, setDesc] = useState('');
  const [amt, setAmt] = useState('');
  const [payTo, setPayTo] = useState('general');   // 'general' | 'member:<id>' | 'manager:<id>'
  const refresh = () => { qc.invalidateQueries({ queryKey: ['expenses', month] }); qc.invalidateQueries({ queryKey: ['performance'] }); };
  const buildPayload = () => {
    if (payTo.startsWith('member:')) {
      const id = Number(payTo.split(':')[1]);
      const mm = (members as any[]).find((x: any) => x.id === id);
      return { paid_to_type: 'member', paid_to_id: id, paid_to_name: mm ? mm.name : '' };
    }
    if (payTo.startsWith('manager:')) {
      const id = Number(payTo.split(':')[1]);
      const mg = (managers as any[]).find((x: any) => x.id === id);
      return { paid_to_type: 'manager', paid_to_id: id, paid_to_name: mg ? mg.name : '' };
    }
    return { paid_to_type: 'general', paid_to_id: null, paid_to_name: null };
  };
  const add = useMutation({
    mutationFn: () => expenseApi.create({ month, description: desc, amount: amt, ...buildPayload() }),
    onSuccess: () => { setDesc(''); setAmt(''); setPayTo('general'); refresh(); }
  });
  const del = useMutation({ mutationFn: (id: number) => expenseApi.delete(id), onSuccess: refresh });
  const { selected, toggle, toggleAll, clear } = useBulkSelect();
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const handleBulkDelete = async () => {
    const ids = Array.from(selected);
    if (ids.length === 0 || !confirm(`ลบรายการค่าใช้จ่ายที่เลือกไว้ ${ids.length} รายการ?`)) return;
    setBulkDeleting(true);
    const result = await bulkDelete(ids, (id) => expenseApi.delete(id));
    setBulkDeleting(false);
    clear();
    refresh();
    alert(bulkDeleteSummary(result));
  };
  const total = (list as any[]).reduce((s, e) => s + e.amount, 0);
  const fmt2 = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const recipientLabel = (e: any) =>
    e.paid_to_type === 'member' ? `👤 ${e.paid_to_name || 'สมาชิก'}`
      : e.paid_to_type === 'manager' ? `👔 ${e.paid_to_name || 'ผู้บริหาร'}`
        : '';

  return (
    <div className="rounded-3xl bg-white/80 border border-slate-100 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
        <span className="p-2 rounded-xl bg-orange-100 text-orange-600"><Receipt size={16} /></span>
        <h2 className="font-bold text-slate-800">ค่าใช้จ่ายบริหารจัดการ</h2>
        <span className="ml-auto text-xs text-slate-400">เพิ่มเองรายเดือน</span>
      </div>
      <div className="p-4 space-y-2">
        {(list as any[]).length === 0 && <p className="text-sm text-slate-400 text-center py-2">ยังไม่มีรายการ</p>}
        {(list as any[]).length > 0 && (
          <div className="flex items-center gap-2 pb-1">
            <input type="checkbox" checked={(list as any[]).every((e: any) => selected.has(e.id))}
              onChange={() => toggleAll((list as any[]).map((e: any) => e.id))} />
            <span className="text-xs text-slate-400">เลือกทั้งหมด</span>
          </div>
        )}
        <BulkActionBar count={selected.size} onDelete={handleBulkDelete} onClear={clear} deleting={bulkDeleting} />
        {(list as any[]).map((e: any) => (
          <div key={e.id} className="flex items-center gap-2 text-sm border-b border-slate-50 pb-2">
            <input type="checkbox" checked={selected.has(e.id)} onChange={() => toggle(e.id)} />
            <span className="flex-1 text-slate-700">
              {e.description || '(ไม่มีคำอธิบาย)'}
              {recipientLabel(e) && <span className="ml-2 text-xs px-1.5 py-0.5 rounded bg-violet-50 text-violet-600">{recipientLabel(e)}</span>}
            </span>
            <span className="tabular-nums font-medium text-orange-700">฿{fmt2(e.amount)}</span>
            <button className="text-gray-300 hover:text-red-500" onClick={() => del.mutate(e.id)}><Trash2 size={14} /></button>
          </div>
        ))}
        {/* add form */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input className="input flex-1 !min-h-[40px] !py-2 min-w-[140px]" placeholder="รายการ เช่น ค่าน้ำมัน, ค่าไฟ" value={desc} onChange={e => setDesc(e.target.value)} />
          <select className="input !min-h-[40px] !py-2 w-44 text-sm" value={payTo} onChange={e => setPayTo(e.target.value)}>
            <option value="general">จ่ายทั่วไป (ไม่ระบุ)</option>
            <optgroup label="— ผู้บริหาร —">
              {(managers as any[]).map((mg: any) => <option key={`mg${mg.id}`} value={`manager:${mg.id}`}>👔 {mg.name}</option>)}
            </optgroup>
            <optgroup label="— สมาชิก —">
              {(members as any[]).map((mm: any) => <option key={`m${mm.id}`} value={`member:${mm.id}`}>👤 {mm.name}{mm.nickname ? ` (${mm.nickname})` : ''}</option>)}
            </optgroup>
          </select>
          <input type="number" step="0.01" className="input w-28 !min-h-[40px] !py-2" placeholder="จำนวน" value={amt} onChange={e => setAmt(e.target.value)} />
          <button className="btn-primary btn-sm" disabled={!amt || add.isPending} onClick={() => add.mutate()}>
            <Plus size={15} /> เพิ่ม
          </button>
        </div>
        <p className="text-[11px] text-slate-400">💡 ถ้าเลือกจ่ายให้สมาชิก/ผู้บริหาร ยอดจะถูกนับรวมใน "ค่าตอบแทนผู้บริหาร" ของภาพรวมโดยอัตโนมัติ</p>
        {total > 0 && (
          <div className="flex justify-between pt-2 border-t border-slate-100 text-sm font-semibold">
            <span className="text-slate-600">รวมค่าใช้จ่ายเดือนนี้</span>
            <span className="tabular-nums text-orange-700">฿{fmt2(total)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

const thb = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const thb2 = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthLabel = (m: string) => {
  const [y, mo] = m.split('-');
  const names = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${names[parseInt(mo) - 1]} ${(parseInt(y) + 543).toString().slice(-2)}`;
};

/* ── Hero financial card — soft pastel, period-aware ── */
export function HeroCard({ theme, icon: Icon, label, value, sub, sub2, foot }: any) {
  const t = ({
    mint:   { box: 'bg-forest text-white',  soft: 'text-white/80', chip: 'bg-white/15' },
    peach:  { box: 'bg-mustard text-ink',   soft: 'text-ink/70',   chip: 'bg-black/10' },
    sky:    { box: 'bg-rust text-white',    soft: 'text-white/85', chip: 'bg-white/15' },
    violet: { box: 'bg-ink text-white',     soft: 'text-white/70', chip: 'bg-white/15' },
  } as any)[theme];
  return (
    <div className={`rounded-3xl ${t.box} p-5 shadow-lg shadow-stone-900/10 transition-transform hover:-translate-y-0.5`}>
      <div className="flex items-center justify-between gap-2 mb-4">
        <span className={`text-sm font-medium ${t.soft}`}>{label}</span>
        <span className={`p-2 rounded-full ${t.chip}`}><Icon size={18} /></span>
      </div>
      <p className="text-3xl md:text-[32px] font-bold tabular-nums leading-none">฿{value}</p>
      {sub && <p className={`text-xs mt-3 tabular-nums ${t.soft}`}>{sub}</p>}
      {sub2 && <p className={`text-xs mt-1 tabular-nums ${t.soft}`}>{sub2}</p>}
      {foot}
    </div>
  );
}

/* ── ตัวเลขสรุปข้างชื่อหน้า ── */
function HeadStat({ icon: Icon, value, label }: any) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex items-center justify-center w-12 h-12 rounded-full bg-white shadow-sm text-ink"><Icon size={19} /></span>
      <div>
        <p className="text-2xl font-bold tabular-nums leading-tight text-ink">{value}</p>
        <p className="text-xs text-stone-500">{label}</p>
      </div>
    </div>
  );
}

/* ── Mini stat — pastel icon chip ── */
function MiniStat({ icon: Icon, label, value, unit, chip, alert }: any) {
  return (
    <div className={`rounded-3xl bg-white/80 border p-4 flex items-center gap-3 transition-all hover:shadow-sm ${alert ? 'border-rose-200 bg-rose-50/40' : 'border-slate-100'}`}>
      <span className={`p-2.5 rounded-xl shrink-0 ${chip}`}><Icon size={19} /></span>
      <div className="min-w-0">
        <p className="text-xs text-slate-400 leading-tight">{label}</p>
        <p className={`text-xl font-bold tabular-nums ${alert ? 'text-rose-600' : 'text-slate-800'}`}>
          {value}{unit && <span className="text-xs font-normal text-slate-400 ml-1">{unit}</span>}
        </p>
      </div>
    </div>
  );
}

/* ── Interactive revenue/wage chart ── */
function TrendChart({ trend, selected, onSelect }: { trend: any[]; selected?: string; onSelect?: (m: string) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...trend.map(t => Math.max(t.revenue, t.wage)), 1);
  const active = hover != null ? trend[hover] : trend[trend.length - 1];

  return (
    <div className="card">
      <div className="flex items-start justify-between mb-4">
        <div>
          <h2 className="font-bold text-slate-800">แนวโน้มรายรับ vs ค่าแรง</h2>
          <p className="text-xs text-slate-400">6 เดือนล่าสุด · คลิกแท่งเพื่อดูข้อมูลเดือนนั้นทั้งหน้า</p>
        </div>
        {active && (
          <div className="text-right">
            <p className="text-xs text-slate-400">{monthLabel(active.month)}</p>
            <p className="text-lg font-bold text-forest tabular-nums">รายรับ ฿{thb2(active.revenue)}</p>
            <p className="text-sm text-stone-700 tabular-nums">ค่าแรง ฿{thb2(active.wage)} · กำไร ฿{thb2(active.profit)}</p>
          </div>
        )}
      </div>
      <div className="flex items-end justify-between gap-2 md:gap-5 h-44 pt-2">
        {trend.map((t, i) => {
          const on = hover === i;
          const isSel = selected === t.month;
          return (
            <div key={t.month} className="flex-1 flex flex-col items-center justify-end h-full cursor-pointer"
                 onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                 onClick={() => onSelect?.(t.month)}>
              <div className={`w-full flex items-end justify-center gap-1 flex-1 rounded-t-lg ${isSel ? 'bg-black/[0.05]' : ''}`}>
                <div className={`w-1/2 max-w-[20px] rounded-t-lg transition-all ${on || isSel ? 'bg-forest' : 'bg-forest/60'}`}
                     style={{ height: `${Math.max((t.revenue / max) * 100, 2)}%` }} />
                <div className={`w-1/2 max-w-[20px] rounded-t-lg transition-all ${on || isSel ? 'bg-mustard' : 'bg-mustard/60'}`}
                     style={{ height: `${Math.max((t.wage / max) * 100, 2)}%` }} />
              </div>
              <span className={`text-[11px] mt-1.5 whitespace-nowrap transition-colors ${on || isSel ? 'text-slate-700 font-semibold' : 'text-slate-400'}`}>
                {monthLabel(t.month)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex items-center gap-4 text-xs text-slate-500 mt-3 pt-3 border-t border-slate-100">
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-forest" /> รายรับ (Amphenol)</span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-mustard" /> ค่าแรงสมาชิก</span>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [period, setPeriod] = useState<'month' | 'all'>('month');
  const [selectedMonth, setSelectedMonth] = useState<string | undefined>(undefined); // undefined = เดือนปัจจุบัน
  const [plBusy, setPlBusy] = useState<'' | 'xlsx' | 'pdf'>('');
  const { data, isLoading } = useQuery({
    queryKey: ['performance', selectedMonth || 'current'],
    queryFn: () => reportApi.performance(selectedMonth),
  });

  if (isLoading || !data) return <div className="p-8 text-slate-400 text-sm">กำลังโหลด…</div>;

  const isM = period === 'month';
  const revenue = isM ? data.revenue_month : data.revenue_all;
  const wage    = isM ? data.wage_month : data.wage_all;
  const profit  = isM ? data.profit_month : data.profit_all;
  const finalNet = isM ? data.final_net_month : data.final_net_all;
  const margin  = revenue > 0 ? (finalNet / revenue) * 100 : 0;
  const grossMargin = revenue > 0 ? (profit / revenue) * 100 : 0;   // อัตรากำไรขั้นต้น (ก่อนหักผู้บริหาร/บริหารจัดการ)
  const taxPct  = data.withholding_tax_pct ?? 3;
  const tax = isM ? data.tax_month : data.tax_all;
  const grossAfterTax = profit - tax;   // กำไรขั้นต้นหลังหักภาษี ณ ที่จ่าย (ก่อนหักผู้บริหาร/ค่าใช้จ่ายบริหาร)
  const grossAfterTaxMargin = revenue > 0 ? (grossAfterTax / revenue) * 100 : 0;
  const products = (data.products as any[]).filter(p => p.revenue_all > 0 || p.revenue_month > 0);

  const onSelectMonth = (m: string) => { setSelectedMonth(m); setPeriod('month'); };

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <p className="text-sm text-stone-500">วิสาหกิจชุมชนตัดสายไฟ</p>
          <h1 className="text-3xl md:text-[40px] leading-tight font-bold text-ink mt-0.5">ภาพรวม<br />ผลประกอบการ</h1>
        </div>
        <div className="flex gap-x-7 gap-y-3 flex-wrap mr-auto md:ml-6">
          <HeadStat icon={Truck} value={thb(data.shipped_units_month)} label={`หน่วยที่ส่งออก ${monthLabel(data.month)}`} />
          <HeadStat icon={Clock} value={thb(data.with_members_units)} label="หน่วยคงค้างกับสมาชิก" />
          <HeadStat icon={AlertTriangle} value={thb(data.overdue_count)} label="ใบเกินกำหนดคืน" />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {/* Period toggle */}
          <div className="inline-flex rounded-full bg-black/[0.06] p-1 text-sm">
            {([['month', `เดือน ${monthLabel(data.month)}`], ['all', 'สะสมทั้งหมด']] as const).map(([k, lbl]: any) => (
              <button key={k} onClick={() => setPeriod(k)}
                className={`px-4 py-1.5 rounded-full font-medium transition-all ${period === k ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
                {lbl}
              </button>
            ))}
          </div>
          <Link to="/finance-simulate" className="btn-secondary btn-sm flex items-center gap-1.5"><Calculator size={14} /> Simulate การเงิน</Link>
          <button className="btn-secondary btn-sm flex items-center gap-1.5" disabled={plBusy === 'xlsx'}
            onClick={async () => {
              const tab = openDownloadTab();
              setPlBusy('xlsx');
              try {
                const blob = await reportApi.plExport(data.month);
                downloadBlob(blob, `รายงานรายรับรายจ่าย-${monthLabel(data.month)}.xlsx`, tab);
              } catch { tab?.close(); alert('สร้างรายงานไม่สำเร็จ'); } finally { setPlBusy(''); }
            }}>
            {plBusy === 'xlsx' ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} รายงาน Excel
          </button>
          <button className="btn-primary btn-sm flex items-center gap-1.5" disabled={plBusy === 'pdf'}
            onClick={async () => {
              const tab = openDownloadTab();
              setPlBusy('pdf');
              try {
                const blob = await reportApi.plExport(data.month, 'pdf');
                downloadBlob(blob, `รายงานรายรับรายจ่าย-${monthLabel(data.month)}.pdf`, tab);
              } catch { tab?.close(); alert('สร้างรายงาน PDF ไม่สำเร็จ'); } finally { setPlBusy(''); }
            }}>
            {plBusy === 'pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} รายงาน PDF
          </button>
        </div>
      </div>

      {/* Hero financial cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <HeroCard theme="mint"   icon={Factory} label="รายรับจาก Amphenol" value={thb2(revenue)}
          sub={isM ? `สะสม ฿${thb2(data.revenue_all)}` : `เดือนนี้ ฿${thb2(data.revenue_month)}`}
          sub2="(หลังหักงาน NG ที่โรงงานแจ้งแล้ว)"
          foot={data.pipeline_value > 0 ? (
            <a href="#revenue-forecast" className="mt-3 block rounded-xl bg-white/70 border border-emerald-200 px-3 py-2 hover:bg-white transition">
              <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700"><TrendingUp size={12} /> คาดการณ์ ถ้าส่งออกล็อตล่าสุดหมด</span>
              <span className="block text-lg font-bold tabular-nums text-emerald-800 leading-tight">฿{thb2(isM ? data.predicted_revenue_month : data.predicted_revenue_all)}</span>
              <span className="block text-[11px] text-slate-500 tabular-nums">+฿{thb2(data.pipeline_value)} จากล็อต {data.pipeline_last_receive ? new Date(data.pipeline_last_receive + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short' }) : 'ล่าสุด'}</span>
            </a>
          ) : undefined} />
        <HeroCard theme="peach"  icon={Wallet} label="ค่าแรงจ่ายสมาชิก" value={thb2(wage)}
          sub={isM ? `สะสม ฿${thb2(data.wage_all)}` : `เดือนนี้ ฿${thb2(data.wage_month)}`}
          sub2={data.outstanding_wage > 0 ? `(ถ้าคืนครบทั้งหมด ฿${thb2(wage + data.outstanding_wage)})` : undefined} />
        <HeroCard theme="sky"    icon={Landmark} label="กำไรขั้นต้น (หลังหักภาษี ณ ที่จ่าย)" value={thb2(grossAfterTax)}
          sub={`ก่อนหักผู้บริหาร/บริหารจัดการ · อัตรากำไร ${grossAfterTaxMargin.toFixed(0)}%`} />
        <HeroCard theme="violet" icon={Sparkles} label="กำไรสุทธิ" value={thb2(finalNet)}
          sub={`หลังหักทุกรายการ · อัตรากำไร ${margin.toFixed(0)}%`} />
      </div>

      {/* กำไรขั้นต้นแยกตามกลุ่มงาน (pie) — ผู้ใช้ขอให้อยู่ใต้การ์ดกำไรขั้นต้นทันที · เปลี่ยนเดือนได้จากปุ่มด้านบน/คลิกแท่งกราฟแนวโน้ม */}
      <div className="rounded-3xl bg-white/80 border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <span className="p-2 rounded-xl bg-sky-100 text-sky-600"><Landmark size={16} /></span>
          <h2 className="font-bold text-slate-800">กำไรขั้นต้น แยกตามกลุ่มงาน</h2>
          <span className="ml-auto text-xs text-slate-400">{isM ? `เดือน ${monthLabel(data.month)}` : 'สะสมทั้งหมด'}</span>
        </div>
        <ProfitPie products={data.products} period={period}
          periodLabel={isM ? `เดือน ${monthLabel(data.month)}` : 'สะสมทั้งหมด'} />
      </div>

      {/* กำไรสุทธิสุดท้าย — หักครบทุกอย่าง */}
      <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4">
        <p className="text-[11px] font-semibold tracking-wide uppercase text-slate-400 mb-2">สรุปกำไรสุทธิ ({isM ? `เดือน ${monthLabel(data.month)}` : 'สะสม'})</p>
        <div className="space-y-1 text-sm tabular-nums max-w-md">
          {[
            ['รายรับจาก Amphenol', revenue, 'text-emerald-700'],
            ['หัก ค่าแรงสมาชิก (ค่าตัด)', -wage, 'text-rose-600'],
          ].map(([label, val, cls]: any) => (
            <div key={label} className="flex justify-between">
              <span className="text-slate-600">{label}</span>
              <span className={cls}>{val < 0 ? '−' : ''}฿{thb2(Math.abs(val))}</span>
            </div>
          ))}
          {/* กำไรขั้นต้น + % */}
          <div className="flex justify-between pt-1.5 mt-1 border-t border-dashed border-slate-300 font-semibold">
            <span className="text-slate-700">กำไรขั้นต้น <span className="text-xs font-normal text-slate-400">(ก่อนหักผู้บริหาร/บริหาร)</span></span>
            <span className="text-emerald-700">฿{thb2(profit)} <span className="text-xs px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 ml-1">{grossMargin.toFixed(1)}%</span></span>
          </div>
          {data.outstanding_wage > 0 && (
            <div className="flex justify-between -mt-0.5">
              <span />
              <span className="text-[11px] text-slate-400">(ถ้าคืนครบทั้งหมด ฿{thb2(profit + data.outstanding_gross)})</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-600">{`หัก ภาษี ณ ที่จ่าย ${taxPct}%`}</span>
            <span className="text-rose-600">−฿{thb2(isM ? data.tax_month : data.tax_all)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-600">หัก ค่าตอบแทนผู้บริหาร</span>
            <span className="text-rose-600">−฿{thb2(isM ? data.manager_comp_month : data.manager_comp_all)}</span>
          </div>
          {((isM ? data.manager_breakdown_month : data.manager_breakdown_all) as any[] || []).map((m: any) => (
            <div key={m.id} className="pt-0.5">
              <div className="flex justify-between">
                <span className="text-[11px] text-slate-500 pl-3">↳ {m.name}{m.role ? ` (${m.role})` : ''}</span>
                <span className="text-[11px] font-medium text-slate-500">฿{thb2(m.computed)}</span>
              </div>
              <div className="flex justify-between -mt-0.5">
                <span className={`text-[10px] pl-6 ${m.overridden ? 'text-amber-600' : 'text-slate-300'}`}>{m.overridden
                  ? (m.compensation_type === 'percent'
                    ? `ค่าตอบแทน ${m.override_value}% ของรายได้ — กำหนดเฉพาะเดือนนี้ (อัตราปกติ ${m.rate}%)`
                    : `ค่าตอบแทนกำหนดเฉพาะเดือนนี้ (ปกติ ฿${thb2(m.rate)})`)
                  : m.compensation_type === 'percent' ? `ค่าตอบแทน ${m.rate}% ของรายได้` : 'ค่าตอบแทนคงที่'}</span>
                <span className="text-[10px] text-slate-300">฿{thb2(m.formula_amount)}</span>
              </div>
              {m.extra_amount > 0 && (
                <div className="flex justify-between -mt-0.5">
                  <span className="text-[10px] text-slate-300 pl-6">ค่าตอบแทนอื่นๆ (เพิ่มเองรายเดือน)</span>
                  <span className="text-[10px] text-slate-300">฿{thb2(m.extra_amount)}</span>
                </div>
              )}
            </div>
          ))}
          {/* ค่าใช้จ่ายประจำ (ตั้งในหน้าตั้งค่า > โครงสร้างค่าตอบแทน) — หักอัตโนมัติทุกเดือน */}
          {((isM ? data.recurring_month : data.recurring_all) > 0 || (isM && (data.recurring_lines_month || []).length > 0)) && (
            <>
              <div className="flex justify-between">
                <span className="text-slate-600">หัก ค่าใช้จ่ายประจำ</span>
                <span className="text-rose-600">−฿{thb2(isM ? data.recurring_month : data.recurring_all)}</span>
              </div>
              {isM && (data.recurring_lines_month || []).map((l: any) => (
                <div key={l.id} className="flex justify-between -mt-0.5">
                  <span className="text-[11px] text-slate-500 pl-3">↳ {l.name}{l.kind === 'percent' ? ` (${l.value}% ของรายได้)` : ''}</span>
                  <span className="text-[11px] font-medium text-slate-500">฿{thb2(l.amount)}</span>
                </div>
              ))}
            </>
          )}
          <div className="flex justify-between">
            <span className="text-slate-600">หัก ค่าใช้จ่ายบริหารจัดการ</span>
            <span className="text-rose-600">−฿{thb2(isM ? data.expenses_month : data.expenses_all)}</span>
          </div>
          <div className="flex justify-between pt-2 mt-1 border-t border-slate-300 font-bold text-base">
            <span className="text-slate-800">กำไรสุทธิสุดท้าย (bottom line)</span>
            <span className="text-violet-700">฿{thb2(isM ? data.final_net_month : data.final_net_all)} <span className="text-xs px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 ml-1">{margin.toFixed(1)}%</span></span>
          </div>
        </div>
      </div>

      {/* Operational mini stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MiniStat icon={Truck} label={`ส่งออกโรงงาน (${monthLabel(data.month)})`} value={thb(data.shipped_units_month)} unit="หน่วย" chip="bg-sky-100 text-sky-600" />
        <MiniStat icon={ShieldCheck} label="คุณภาพงานดี" value={`${data.quality_month_pct.toFixed(0)}%`} chip="bg-emerald-100 text-emerald-600" />
        <MiniStat icon={Clock} label="คงค้างกับสมาชิก" value={thb(data.with_members_units)} unit="หน่วย" chip="bg-amber-100 text-amber-600" />
        <MiniStat icon={AlertTriangle} label="เกินกำหนดคืน" value={data.overdue_count} unit="ใบ" chip="bg-rose-100 text-rose-600" alert={data.overdue_count > 0} />
      </div>

      {/* คาดการณ์รายรับ ถ้างานล็อตล่าสุดที่รับจากโรงงานส่งออกครบ */}
      {data.pipeline_products?.length > 0 && (
        <div id="revenue-forecast" className="rounded-3xl bg-white/80 border border-emerald-100 shadow-sm overflow-hidden scroll-mt-4">
          <div className="px-5 py-4 border-b border-emerald-100 bg-emerald-50/50 flex items-center gap-2 flex-wrap">
            <span className="p-2 rounded-xl bg-emerald-100 text-emerald-600"><TrendingUp size={16} /></span>
            <div>
              <h2 className="font-bold text-slate-800">คาดการณ์รายรับ ถ้าส่งออกล็อตล่าสุดหมด</h2>
              <p className="text-xs text-slate-500">งานที่รับจากโรงงานล็อตล่าสุด{data.pipeline_last_receive ? ` (${new Date(data.pipeline_last_receive + 'T00:00:00').toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: '2-digit' })})` : ''} × ราคาโรงงาน</p>
            </div>
            <div className="ml-auto text-right">
              <p className="text-xs text-slate-500">รายรับ{isM ? `เดือน ${monthLabel(data.month)}` : 'สะสม'} ฿{thb2(revenue)} + ล็อตล่าสุด ฿{thb2(data.pipeline_value)}</p>
              <p className="text-2xl font-bold tabular-nums text-emerald-700">฿{thb2(isM ? data.predicted_revenue_month : data.predicted_revenue_all)}</p>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-xs text-slate-500 border-b">
                <tr>
                  <th className="px-4 py-2.5 text-left font-medium">รุ่น</th>
                  <th className="px-3 py-2.5 text-right font-medium">รับเข้าล็อตล่าสุด</th>
                  <th className="px-3 py-2.5 text-right font-medium">ยังไม่ได้ส่งออก</th>
                  <th className="px-3 py-2.5 text-right font-medium">ราคา/เส้น</th>
                  <th className="px-4 py-2.5 text-right font-medium">รายรับที่จะได้</th>
                </tr>
              </thead>
              <tbody>
                {(data.pipeline_products as any[]).map(p => (
                  <tr key={p.id} className="border-b border-slate-50">
                    <td className="px-4 py-2 whitespace-nowrap">
                      {p.color && <span className="inline-block w-2.5 h-2.5 rounded-full border border-slate-300 mr-2 align-middle" style={{ background: p.color }} />}{p.name}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-600">{thb(p.lot_qty)}</td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-800">{thb(p.qty)}</td>
                    <td className="px-3 py-2 text-right text-slate-500">{Number(p.price).toFixed(3)}</td>
                    <td className="px-4 py-2 text-right font-semibold text-emerald-700">฿{thb2(p.value)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-emerald-50/60 font-semibold">
                  <td className="px-4 py-2.5">รวมล็อตล่าสุด</td>
                  <td className="px-3 py-2.5 text-right">{thb((data.pipeline_products as any[]).reduce((t, p) => t + p.lot_qty, 0))}</td>
                  <td className="px-3 py-2.5 text-right">{thb((data.pipeline_products as any[]).reduce((t, p) => t + p.qty, 0))}</td>
                  <td></td>
                  <td className="px-4 py-2.5 text-right text-emerald-700">฿{thb2(data.pipeline_value)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="px-5 py-2.5 text-[11px] text-slate-500 border-t">คิดแบบส่งออกเป็นงานดีทั้งหมด — ถ้าโรงงานแจ้ง NG จะได้น้อยกว่านี้เล็กน้อย · ยอดล็อต = ยอดนับจริงที่ใบรับ (ถ้ามี) ไม่งั้นตามใบส่งของ · ส่วนที่ส่งออกไปแล้วไม่นับซ้ำ</p>
        </div>
      )}

      {/* Forecast from incoming work */}
      <div className="rounded-2xl bg-sky-50 border border-sky-200 p-4">
        <p className="text-[11px] font-semibold tracking-wide uppercase text-sky-500 mb-3">
          ประมาณการจากงานที่รับเข้า ({isM ? `เดือน ${monthLabel(data.month)}` : 'สะสม'}) · แม้ยังไม่แจกจ่ายสมาชิก
        </p>
        <div className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-white p-3 border border-sky-100">
            <p className="text-xl md:text-2xl font-bold tabular-nums text-emerald-700 leading-none">฿{thb2(isM ? data.forecast_revenue_month : data.forecast_revenue_all)}</p>
            <p className="text-xs text-slate-500 mt-1.5">ประมาณการรายรับ</p>
          </div>
          <div className="rounded-xl bg-white p-3 border border-sky-100">
            <p className="text-xl md:text-2xl font-bold tabular-nums text-amber-700 leading-none">฿{thb2(isM ? data.forecast_wage_month : data.forecast_wage_all)}</p>
            <p className="text-xs text-slate-500 mt-1.5">ประมาณการค่าแรงตัด</p>
          </div>
          <div className="rounded-xl bg-white p-3 border border-sky-100">
            <p className="text-xl md:text-2xl font-bold tabular-nums text-violet-700 leading-none">฿{thb2(isM ? data.forecast_gross_month : data.forecast_gross_all)}</p>
            <p className="text-xs text-slate-500 mt-1.5">ประมาณการกำไรขั้นต้น</p>
          </div>
        </div>
      </div>

      {/* Trend */}
      <TrendChart trend={data.trend} selected={isM ? data.month : undefined} onSelect={onSelectMonth} />

      {/* Management expenses for the selected month */}
      {isM && <ExpensesManager month={data.month} />}

      {/* Revenue by product */}
      <div className="rounded-3xl bg-white/80 border border-slate-100 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <span className="p-2 rounded-xl bg-emerald-100 text-emerald-600"><Factory size={16} /></span>
          <h2 className="font-bold text-slate-800">รายรับ-กำไร แยกตามรุ่นสายไฟ</h2>
          <span className="ml-auto text-xs text-slate-400">{isM ? `เดือน ${monthLabel(data.month)}` : 'สะสมทั้งหมด'}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-xs text-slate-400 border-b border-slate-100">
                <th className="px-5 py-3 text-left font-medium">รุ่นสายไฟ</th>
                <th className="px-4 py-3 text-right font-medium">ส่งออกแล้ว</th>
                <th className="px-4 py-3 text-right font-medium">ราคาโรงงาน</th>
                <th className="px-4 py-3 text-right font-medium">รายรับ</th>
                <th className="px-4 py-3 text-right font-medium">ค่าแรง</th>
                <th className="px-5 py-3 text-right font-medium">กำไร</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {products.length === 0 && (
                <tr><td colSpan={6} className="py-10 text-center text-slate-400">ยังไม่มีรายรับ — เริ่มเมื่อมีการส่งงานออกโรงงาน</td></tr>
              )}
              {products.map((p: any) => (
                <tr key={p.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3 text-slate-800">
                    <span className="font-mono text-xs text-slate-400 mr-2">{p.code}</span>{p.name}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-500">{thb(isM ? p.shipped_good_month : p.shipped_good_all)} {p.unit}</td>
                  <td className="px-4 py-3 text-right text-slate-500">{Number(p.factory_price || 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</td>
                  <td className="px-4 py-3 text-right font-medium text-emerald-700">฿{thb2(isM ? p.revenue_month : p.revenue_all)}</td>
                  <td className="px-4 py-3 text-right text-amber-700">฿{thb2(isM ? p.wage_month : p.wage_all)}</td>
                  <td className="px-5 py-3 text-right font-bold text-violet-700">฿{thb2(isM ? p.profit_month : p.profit_all)}</td>
                </tr>
              ))}
              {products.length > 0 && (
                <tr className="bg-slate-50 font-semibold text-slate-800">
                  <td className="px-5 py-3">รวม</td>
                  <td></td><td></td>
                  <td className="px-4 py-3 text-right text-emerald-700">฿{thb2(revenue)}</td>
                  <td className="px-4 py-3 text-right text-amber-700">฿{thb2(wage)}</td>
                  <td className="px-5 py-3 text-right text-violet-700">฿{thb2(profit)}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* People */}
      <div className="grid grid-cols-2 gap-3">
        <MiniStat icon={Users} label="สมาชิกที่มีงานอยู่" value={data.members_with_work} unit={`/ ${data.active_members} คน`} chip="bg-violet-100 text-violet-600" />
        <MiniStat icon={FileStack} label="ใบเบิกค้างทั้งหมด" value={data.pending_issues_count} unit="ใบ" chip="bg-slate-100 text-slate-500" />
      </div>
    </div>
  );
}
