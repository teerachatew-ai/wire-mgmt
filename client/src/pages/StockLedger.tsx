import { Fragment, useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { productApi, receiveApi, issueApi, shipmentApi, reportApi } from '../api';
import { projectLabel, parseProductLabel } from '../projectLabel';
import { sortByColorGroup, colorPriority } from '../productOrder';
import ExportExcelButton from '../components/ExportExcelButton';
import { downloadBlob, openDownloadTab } from '../utils/downloadBlob';
import { buildFactoryCheck, carryByProduct } from '../utils/factoryCheck';
import { ClipboardList, ClipboardCheck, Check, ArrowDownToLine, ArrowUpFromLine, Boxes, ArrowDownUp, Loader2, Truck, Wrench, X, ChevronRight, Download } from 'lucide-react';
import { Link } from 'react-router-dom';

/* บัตรสต็อกสินค้า — ไล่วันที่ลงมา เห็นของเข้า ของออก และยอดคงเหลือในตารางเดียว
   (แทนไฟล์ Excel 交货明细 ที่เคยทำมือ — แยกบล็อกซ้าย-ขวาแล้วต้องบวกยอดคงเหลือเอง)

   2 มุมมอง:
   1) สต็อกหน้างาน = รับเข้าจากโรงงาน − เบิกออกให้สมาชิก
      คือของที่ยังอยู่หน้างานรอแจกจ่าย — ตรงกับการ์ด "เทียบรับเข้า vs เบิกออก" ในหน้าใบเบิกงาน
      ค่าเริ่มต้นนับจาก STOCK_CUTOFF เพราะยอดสะสมช่วงก่อนหน้าไม่ตรงกับของจริงหน้างาน
      (แต่ยังเลือกดูย้อนก่อนหน้านั้นได้ ถ้าต้องการดูประวัติ)
   2) รับ-ส่ง โรงงาน = รับเข้าจากโรงงาน − ส่งงานออกโรงงาน (ยอดที่โรงงานรับจริงถ้ายืนยันแล้ว)
      ค่าเริ่มต้นดูทั้งหมด ไม่ตัดที่ STOCK_CUTOFF เพราะเป็นการกระทบยอดกับโรงงานย้อนหลัง */
const STOCK_CUTOFF = '2026-08-28';

const TH_M = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const dateTH = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d} ${TH_M[m - 1]} ${String((y + 543) % 100).padStart(2, '0')}`;
};
const monthTH = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  return `${TH_M[m - 1]} ${y + 543}`;
};
const monthRange = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` };
};
const prevMonth = (ym: string) => {
  let [y, m] = ym.split('-').map(Number);
  m--; if (m < 1) { m = 12; y--; }
  return `${y}-${String(m).padStart(2, '0')}`;
};
const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const isoOf = (d: Date) => new Intl.DateTimeFormat('en-CA').format(d);
const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return isoOf(d); };

/* สถานะงาน ณ วันนี้ — แยกของที่ยังอยู่ที่กลุ่ม (ยังไม่ได้ส่งโรงงาน) ออกเป็นส่วนๆ ตามแถวสรุปในไฟล์ Excel 交货明细
   ตัวเลขมาจาก server (computeStockStatus) · รวมทุกแถว = รับเข้าทั้งหมด − ส่งออกทั้งหมด */
const STATUS_ROWS: { key: string; label: string; zh: string; hint: string; cls: string; optional?: boolean }[] = [
  { key: 'with_members', label: 'รอรับกลับจากสมาชิก', zh: '代加工完', hint: 'เบิกไปแล้ว ยังคืนไม่ครบ', cls: 'text-amber-700' },
  { key: 'in_warehouse', label: 'รอแจกจ่ายสมาชิก', zh: '待领料', hint: `รับเข้าแล้ว ยังไม่ได้เบิก (นับตั้งแต่ ${dateTH(STOCK_CUTOFF)}) · แก้ได้ด้วยปุ่ม "นับของหน้างาน"`, cls: 'text-violet-700' },
  // เศษ/หาย เลิกใช้แล้ว ไม่โชว์เป็นแถว — รายการเก่าที่เหลือถือว่าออกจากกลุ่มไปแล้ว (หักออกจาก "รวมของที่อยู่ที่กลุ่ม" ที่ server)
  { key: 'stock_ready', label: 'พร้อมส่งโรงงาน', zh: '待出货', hint: 'คืนแล้ว รอส่ง', cls: 'text-emerald-700' },
];

/* จัดกลุ่มรายการของสมาชิกหนึ่งคนตามวันที่เบิก (เรียงเก่า→ใหม่) · ภายในกลุ่มเรียงตามวันที่คืน */
function groupByIssueDate(items: any[], isReady: boolean): { date: string; qty: number; items: any[] }[] {
  const map = new Map<string, { date: string; qty: number; items: any[] }>();
  for (const it of items) {
    const d = String(isReady ? it.issued_date : it.date);
    const g = map.get(d) || { date: d, qty: 0, items: [] };
    g.qty += Number(it.qty) || 0; g.items.push(it); map.set(d, g);
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date))
    .map(g => ({ ...g, items: [...g.items].sort((x, y) => String(x.date).localeCompare(String(y.date)) || String(x.code).localeCompare(String(y.code))) }));
}

/* ── แตกยอด "รอรับกลับจากสมาชิก" / "พร้อมส่งโรงงาน" เป็นรายสมาชิก ──
   เปิดจากการคลิกตัวเลขในกล่องสถานะงาน · ข้อมูลจาก /reports/stock-status-breakdown (สูตรเดียวกับยอดในบัตร)
   คลิกชื่อสมาชิกเพื่อดูรายใบ: รอรับกลับ = ใบเบิกไหนค้างกี่เส้น · พร้อมส่ง = คืนวันไหนกี่เส้น */
function StatusBreakdownModal({ product, kind, onClose }: { product: any; kind: 'with_members' | 'ready'; onClose: () => void }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['stock-status-breakdown', product.id, kind],
    queryFn: () => reportApi.stockStatusBreakdown(product.id, kind),
  });
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {   // Esc = ปิด
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  const isReady = kind === 'ready';
  const tone = isReady ? { head: 'bg-emerald-50 border-emerald-200', title: 'text-emerald-800', bar: 'bg-emerald-400', num: 'text-emerald-700' }
    : { head: 'bg-amber-50 border-amber-200', title: 'text-amber-800', bar: 'bg-amber-400', num: 'text-amber-700' };
  const { num, label } = parseProductLabel(product.name);
  const members: any[] = data?.members || [];
  // รอรับกลับ: ใบเบิกค้างหลายวัน → แบ่งหัวข้อตาม "วันที่เบิก" (เก่า→ใหม่) แล้วไล่รายคนในวันนั้น
  const issueDates = isReady ? [] : [...new Set(members.flatMap(m => m.items.map((it: any) => String(it.date))))].sort();
  const byDate = issueDates.length > 1;
  const rows: any[] = byDate
    ? issueDates.flatMap(d => members
        .map(m => { const items = m.items.filter((it: any) => String(it.date) === d);
          return items.length ? { ...m, section: d, items, qty: items.reduce((t: number, it: any) => t + (Number(it.qty) || 0), 0) } : null; })
        .filter(Boolean)
        .sort((a: any, b: any) => b.qty - a.qty || String(a.code).localeCompare(String(b.code))))
    : members;
  const max = Math.max(1, ...rows.map(m => m.qty));
  const unit = product.unit || 'เส้น';
  const shortDate = (d: string) => { const [y, m, dd] = String(d).split('-').map(Number); return `${dd} ${TH_M[m - 1]}`; };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-labelledby="sb-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className={`flex items-start gap-3 px-5 py-4 border-b ${tone.head}`}>
          <div className="flex-1 min-w-0">
            <h3 id="sb-title" className={`font-bold text-lg leading-tight ${tone.title}`}>
              {isReady ? 'พร้อมส่งโรงงาน' : 'รอรับกลับจากสมาชิก'}
              <span className="ml-2 text-sm font-semibold text-gray-600">{num} {label}</span>
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              {isReady
                ? (data?.last_ship ? `งานที่สมาชิกคืนแล้วยังไม่ได้ส่ง · ส่งงานครั้งล่าสุด ${shortDate(data.last_ship)} (ถือว่าส่งของที่คืนก่อนออกไปก่อน)` : 'งานที่สมาชิกคืนมาแล้ว (ยังไม่เคยส่งออก)')
                : 'ใบเบิกที่สมาชิกยังคืนไม่ครบ — แยกตามคนที่ถือ'}
            </p>
          </div>
          <div className="text-right shrink-0">
            <div className={`text-2xl font-bold tabular-nums leading-none ${tone.num}`}>{isLoading ? '…' : fmt(data?.total || 0)}</div>
            <div className="text-[11px] text-gray-500 mt-1">{unit}{!isLoading && members.length > 0 && <> · {members.length} คน</>}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด" className="text-gray-400 hover:text-gray-700 -mr-1"><X size={18} /></button>
        </div>

        <div className="overflow-y-auto">
          {isLoading ? (
            <div className="py-12 text-center text-gray-400"><Loader2 className="animate-spin mx-auto" size={22} /></div>
          ) : isError ? (
            <div className="py-10 text-center text-sm text-rose-600">โหลดข้อมูลไม่สำเร็จ</div>
          ) : members.length === 0 && !(data?.unassigned > 0) && !(data?.adjustments || []).length ? (
            <div className="py-10 text-center text-sm text-gray-400">{isReady && data?.last_ship ? `ไม่มีงานคืนเข้ามาหลังส่งงานครั้งล่าสุด (${shortDate(data.last_ship)})` : 'ไม่มีรายการ'}</div>
          ) : (
            <ul className="divide-y">
              {rows.map((m, idx) => {
                const mk = `${m.section || ''}-${m.member_id}`;
                // หัวข้อแบ่งกลุ่ม — พร้อมส่ง: "คืนหลังส่งครั้งล่าสุด" / "ค้างจากการส่งงานครั้งก่อน" · รอรับกลับ: วันที่เบิก
                const secHead = !!m.section && (idx === 0 || rows[idx - 1].section !== m.section)
                  && (byDate || rows.some(x => x.section === 'carried'));
                const secRows = rows.filter(x => x.section === m.section);
                const secQty = secRows.reduce((t, x) => t + x.qty, 0);
                return (
                <Fragment key={mk}>
                {secHead && (
                  <li className="px-5 pt-2.5 pb-1 flex items-baseline gap-2 text-[11px] font-semibold text-gray-500 bg-gray-50 border-t first:border-t-0">
                    <span>{byDate
                      ? `เบิก ${shortDate(m.section)} · ${secRows.length} คน`
                      : m.section === 'carried'
                      ? `ค้างจากการส่งงานครั้งก่อน (คืนถึง ${shortDate(data.last_ship)} แต่ยังไม่ได้ส่ง)`
                      : `คืนหลังส่งงานครั้งล่าสุด (${shortDate(data.last_ship)})`}</span>
                    <span className="ml-auto tabular-nums text-gray-600">{fmt(secQty)}</span>
                  </li>
                )}
                <li>
                  <button type="button" className="w-full text-left px-5 py-2.5 hover:bg-gray-50 focus-visible:bg-gray-50 focus-visible:outline-none"
                    aria-expanded={!!open[mk]} onClick={() => setOpen(o => ({ ...o, [mk]: !o[mk] }))}>
                    <div className="flex items-center gap-2 text-sm">
                      <ChevronRight size={14} className={`shrink-0 text-gray-400 transition-transform ${open[mk] ? 'rotate-90' : ''}`} />
                      <span className="font-mono text-[11px] text-gray-400 shrink-0">{m.code}</span>
                      <span className="font-medium text-gray-800 truncate">{m.name}{m.nickname && <span className="text-gray-400 font-normal text-xs"> ({m.nickname})</span>}</span>
                      <span className={`ml-auto font-bold tabular-nums ${tone.num}`}>{fmt(m.qty)}</span>
                    </div>
                    <div className="mt-1.5 ml-[22px] h-1.5 rounded-full bg-gray-100 overflow-hidden" aria-hidden>
                      <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${Math.max(3, (m.qty / max) * 100)}%` }} />
                    </div>
                  </button>
                  {open[mk] && (
                    <div className="pb-2.5 pl-[42px] pr-5 bg-gray-50/60 divide-y divide-gray-100">
                      {/* จัดกลุ่มตาม "วันที่เบิก" — งานที่เบิกวันเดียวกันอยู่ติดกัน เรียงวันเบิกเก่า→ใหม่ แล้วไล่วันที่คืนในกลุ่ม */}
                      {groupByIssueDate(m.items, isReady).map(g => (
                        <div key={g.date} className="py-1.5">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-semibold text-gray-700">เบิก {shortDate(g.date)}</span>
                            {g.items.length > 1 && <span className="text-[11px] text-gray-400">{g.items.length} รายการ</span>}
                            <span className="ml-auto font-semibold tabular-nums text-gray-800">{fmt(g.qty)}</span>
                          </div>
                          <div className="mt-0.5 space-y-0.5">
                            {g.items.map((it: any, k: number) => (
                              <div key={k} className="flex items-center gap-2 text-[11px] text-gray-500 pl-3">
                                {isReady ? (
                                  <>
                                    <span className="shrink-0 text-emerald-700">คืน {shortDate(it.date)}</span>
                                    <span className="font-mono text-blue-600 shrink-0">{it.code}</span>
                                    {it.partial && <span className="text-gray-400 truncate">จากที่คืน {fmt(it.returned)} (ที่เหลือส่งออกแล้ว)</span>}
                                  </>
                                ) : (
                                  <>
                                    <span className="font-mono text-blue-600 shrink-0">{it.code}</span>
                                    <span className="text-gray-400 truncate">เบิก {fmt(it.issued)}{it.returned > 0 ? ` · คืนแล้ว ${fmt(it.returned)}` : ''}</span>
                                  </>
                                )}
                                <span className="ml-auto tabular-nums text-gray-600">{fmt(it.qty)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </li>
                </Fragment>
                );
              })}
              {data?.unassigned > 0 && (
                <li className="px-5 py-2.5 flex items-center gap-2 text-sm bg-gray-50">
                  <span className="text-gray-600">ไม่ระบุสมาชิก</span>
                  <span className="text-[11px] text-gray-400">ยอดยกมา / ปรับยอดสต็อก</span>
                  <span className="ml-auto font-bold tabular-nums text-gray-700">{fmt(data.unassigned)}</span>
                </li>
              )}
              {/* ยอดที่ไม่ใช่ของสมาชิกคนไหน — แยกให้เห็นที่มา แทนการไปตัดยอดของคนท้ายรายการ */}
              {(data?.adjustments || []).length > 0 && (
                <li className="px-5 pt-2.5 pb-1 text-[11px] font-semibold text-gray-500 bg-gray-50 border-t-2 border-gray-200">ไม่ระบุว่าเป็นของใคร</li>
              )}
              {(data?.adjustments || []).map((a: any, k: number) => (
                <li key={k} className="px-5 py-2 flex items-center gap-2 text-sm bg-gray-50">
                  <span className={a.qty < 0 ? 'text-rose-700' : 'text-gray-700'}>{a.label}</span>
                  {a.date && <span className="text-[11px] text-gray-400 shrink-0">{shortDate(a.date)}</span>}
                  <span className={`ml-auto font-bold tabular-nums ${a.qty < 0 ? 'text-rose-600' : 'text-gray-700'}`}>{a.qty > 0 ? '+' : ''}{fmt(a.qty)}</span>
                </li>
              ))}
              {(data?.adjustments || []).length > 0 && (
                <li className="px-5 py-2 flex items-center gap-2 text-xs bg-gray-50 text-gray-500">
                  <span>รวมทั้งหมด = ของสมาชิก {fmt(members.reduce((t: number, m: any) => t + m.qty, 0))} {(data.adjustments as any[]).map((a: any) => `${a.qty < 0 ? '−' : '+'} ${fmt(Math.abs(a.qty))}`).join(' ')}</span>
                  <span className="ml-auto font-semibold tabular-nums text-gray-700">{fmt(data.total_raw ?? data.total)}</span>
                </li>
              )}
              {data?.total_raw != null && data.total_raw < 0 && (
                <li className="px-5 py-2 text-[11px] text-rose-600 bg-rose-50">ยอดคำนวณติดลบ {fmt(data.total_raw)} — ส่งออกเกินของที่คืนตามบันทึก บัตรสต็อกจึงแสดงเป็น 0</li>
              )}
            </ul>
          )}
        </div>
        {data?.note && <div className="px-5 py-2 text-[11px] text-gray-500 border-t bg-gray-50">{data.note}</div>}
        {/* ยอดพร้อมส่งในบัตรสต็อก (คืน − ส่งออก สะสม) ไม่เท่ารายชื่อ → บอกเป็นหมายเหตุบรรทัดเดียว ไม่หักลบในรายการ */}
        {isReady && data && data.stock_ready != null && Math.abs(Number(data.stock_ready) - Number(data.total)) > 0.0001 && (() => {
          const diff = Number(data.stock_ready) - Number(data.total);
          const since = data.last_ship ? shortDate(data.last_ship) : '';
          return (
            <div className="px-5 py-2.5 text-[11px] leading-relaxed border-t bg-amber-50 text-amber-900">
              บัตรสต็อกบอกพร้อมส่ง <b>{fmt(Number(data.stock_ready))}</b> เส้น ·{' '}
              {diff > 0
                ? <>มากกว่ารายชื่อนี้ <b>{fmt(diff)}</b> = ของที่คืนก่อน {since} แต่ยังไม่ได้ส่ง หรือบันทึกคลาด</>
                : <>น้อยกว่ารายชื่อนี้ <b>{fmt(-diff)}</b> = ส่งออกมากกว่าของที่บันทึกคืน (เช่น ลงรับคืนไม่ครบ)</>}
              {' '}→ นับของพร้อมส่งจริงแล้วกด <Link to="/stock-adjustments" className="underline font-semibold">ปรับยอดสต็อก</Link>
            </div>
          );
        })()}
      </div>
    </div>
  );
}

/* กล่อง "สถานะงาน ณ วันนี้" ใต้ตารางของแต่ละกลุ่ม — ตอบคำถาม "ของที่ยังไม่ได้ส่งโรงงาน ตอนนี้อยู่ตรงไหนบ้าง"
   ไม่ขึ้นกับช่วงวันที่ที่เลือกด้านบน (เป็นยอด ณ วันนี้เสมอ) */
function StatusBlock({ items, statusOf }: { items: any[]; statusOf: Map<number, any> }) {
  const qc = useQueryClient();
  // โหมดนับของ: กดปุ่มทีเดียว ช่อง "รอแจกจ่ายสมาชิก" ของทุกชนิดในกลุ่มนี้กลายเป็นช่องกรอก
  // กรอกเฉพาะตัวที่นับแล้วไม่ตรง แล้วกดบันทึกครั้งเดียวจบ (ระบบไปไล่แก้ยอดรับจริงของล็อตให้เอง)
  const [counting, setCounting] = useState(false);
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [detail, setDetail] = useState<{ product: any; kind: 'with_members' | 'ready' } | null>(null);   // คลิกตัวเลข -> ดูรายสมาชิก
  const saveMut = useMutation({
    mutationFn: async (entries: { id: number; qty: number }[]) => {
      const out: any[] = [];
      for (const e of entries) out.push({ id: e.id, res: await receiveApi.countWaiting(e.id, e.qty) });
      return out;
    },
    onSuccess: (list: any[]) => {
      for (const k of ['receives', 'stock-flow', 'reports', 'issues', 'dashboard']) qc.invalidateQueries({ queryKey: [k] });
      setCounting(false); setDraft({});
      const lines = list.map(({ id, res }) => {
        const name = String(items.find(p => p.id === id)?.name || id);
        const lots = (res.changed || []).map((c: any) => `ล็อต ${c.lot_date} ${c.delta > 0 ? '+' : ''}${fmt(c.delta)}`).join(', ');
        // ล็อตที่กรอกยอดรับจริงเองไว้ถูกล็อก ระบบไม่แตะ → ส่วนต่างลงเป็น "ปรับยอดรอแจกจ่าย" รายล็อตแทน
        const adj = (res.adjusted || []).map((a: any) => `ล็อต ${a.lot_date} ${a.qty > 0 ? '+' : ''}${fmt(a.qty)}`).join(', ');
        const lockNote = adj ? `\n   ปรับยอดรอแจกจ่าย: ${adj}` : '';
        return `• ${parseProductLabel(name).num}: ${fmt(res.before)} -> ${fmt(res.after)}${lots ? ` (${lots})` : ''}${lockNote}`;
      }).join('\n');
      alert(`บันทึกยอดที่นับได้แล้ว\n${lines}\n\nยอดรับจริงที่กรอกไว้เองไม่เปลี่ยน — ส่วนต่างบันทึกเป็น "ปรับยอดรอแจกจ่าย" (ดู/ลบได้ที่หน้ารับของ คลิกยอดรับจริงของล็อต)`);
    },
    onError: (e: any) => alert(e?.response?.data?.error || 'บันทึกยอดที่นับได้ไม่สำเร็จ'),
  });

  if (!items.some(p => statusOf.has(p.id))) return null;
  const val = (p: any, key: string) => Number(statusOf.get(p.id)?.[key]) || 0;
  const rows = STATUS_ROWS.filter(r => !r.optional || items.some(p => val(p, r.key) > 0));

  const saveCount = () => {
    const entries = items
      .filter(p => statusOf.has(p.id))
      .map(p => ({ id: p.id, raw: (draft[p.id] ?? '').trim(), current: val(p, 'in_warehouse') }))
      .filter(e => e.raw !== '' && isFinite(Number(e.raw)) && Number(e.raw) >= 0 && Number(e.raw) !== e.current)
      .map(e => ({ id: e.id, qty: Number(e.raw) }));
    if (entries.length === 0) { setCounting(false); setDraft({}); return; }
    saveMut.mutate(entries);
  };

  return (
    <div className="border-t-4 border-double border-gray-200 bg-slate-50/60">
      <div className="px-4 pt-2.5 pb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-semibold text-slate-800">สถานะงาน ณ วันนี้</span>
        <span className="text-xs text-gray-400">{dateTH(isoOf(new Date()))} · นับรวมทุกวัน ไม่ขึ้นกับช่วงวันที่ด้านบน</span>
        <div className="ml-auto flex items-center gap-2">
          {counting ? (
            <>
              <button type="button" className="btn-primary btn-sm flex items-center gap-1" disabled={saveMut.isPending} onClick={saveCount}>
                <Check size={13} /> {saveMut.isPending ? 'กำลังบันทึก...' : 'บันทึกยอดที่นับได้'}
              </button>
              <button type="button" className="text-xs text-gray-500 hover:underline"
                onClick={() => { setCounting(false); setDraft({}); }}>ยกเลิก</button>
            </>
          ) : (
            <button type="button" className="btn-secondary btn-sm flex items-center gap-1"
              title="นับของที่ยังไม่ได้แจกหน้างาน แล้วกรอกยอดที่นับได้ — ระบบจะไปแก้ยอดรับจริงของล็อตให้ตรงกันเอง ทุกหน้าอัปเดตตาม"
              onClick={() => { setCounting(true); setDraft({}); }}>
              <ClipboardCheck size={13} /> นับของหน้างาน
            </button>
          )}
          <Link to="/stock-adjustments" className="text-xs text-blue-600 hover:underline flex items-center gap-1"
            title="ยอดในระบบไม่ตรงกับของจริงหน้างาน? ปรับยอดได้ที่นี่">
            <Wrench size={12} /> ปรับยอดสต็อก
          </Link>
        </div>
      </div>
      {counting && (
        <div className="px-4 pb-1.5 text-xs text-violet-700">
          กรอกยอดที่ <b>นับได้จริงหน้างาน</b> ในแถว "รอแจกจ่ายสมาชิก" เฉพาะชนิดที่ไม่ตรง แล้วกด "บันทึกยอดที่นับได้"
          — ระบบจะไล่แก้ยอดรับจริงของล็อตที่ยังไม่เคยกรอกยอดเอง · ล็อตที่กรอกยอดรับจริงไว้แล้วไม่แตะ ส่วนต่างลงเป็น "ปรับยอดรอแจกจ่าย" แทน
        </div>
      )}
      <div className="overflow-x-auto">
        {/* ไม่ยืดเต็มกว้าง — ให้ตัวเลขอยู่ชิดชื่อแถว อ่านแนวนอนได้ทันทีแบบแถวสรุปในไฟล์ Excel */}
        <table className="text-sm tabular-nums">
          <thead>
            <tr className="text-[11px] text-gray-500">
              <th className="px-4 py-1 min-w-[230px]" />
              {items.map(p => {
                const { num, label } = parseProductLabel(p.name);
                return (
                  <th key={p.id} className="px-3 py-1 text-right font-medium whitespace-nowrap min-w-[110px]">
                    <div className="font-semibold text-gray-700">{num}</div>
                    <div className="text-[10px] font-normal text-gray-400">{label}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key} className="border-t border-gray-100">
                <td className="px-4 py-1.5 leading-tight whitespace-nowrap">
                  <span className={`font-medium ${r.cls}`}>{r.label}</span>
                  {r.zh && <span className="text-[10px] text-gray-400 ml-1.5">{r.zh}</span>}
                  <div className="text-[10px] text-gray-400">{r.hint}</div>
                </td>
                {items.map(p => {
                  const s = statusOf.get(p.id);
                  if (!s) return <td key={p.id} className="px-3 py-1.5 text-right text-gray-300">–</td>;
                  // โชว์ยอดจริง ไม่ปัดติดลบเป็น 0 — 3 แถวจึงบวกกันได้เท่า "รวมของที่อยู่ที่กลุ่ม" เสมอ
                  // ติดลบ = บันทึกไม่สมดุล (สีแดง + ⚠ + บอกสาเหตุ) ให้เห็นและแก้ได้ ไม่ซ่อนเงียบๆ
                  const raw = r.key === 'in_warehouse' ? Number(s.wait_raw ?? val(p, r.key))
                    : r.key === 'stock_ready' ? Number(s.ready_raw ?? val(p, r.key)) : val(p, r.key);
                  const v = raw;
                  const upb = Number(p.units_per_box) || 0;
                  return (
                    <td key={p.id} className="px-3 py-1.5 text-right align-top"
                      title={raw < 0 ? (r.key === 'in_warehouse'
                        ? 'ติดลบ = เบิกให้สมาชิกเกินของที่รับจริง — ตรวจยอดรับของ/ใบเบิกในหน้ารับของจากโรงงาน'
                        : 'ติดลบ = ส่งออกโรงงานมากกว่าของที่บันทึกรับคืน — มักเกิดจากลงรับคืนไม่ครบ หรือลงวันที่รับคืนช้ากว่าวันส่ง') : undefined}>
                      {r.key === 'in_warehouse' && counting
                        ? <input type="number" inputMode="numeric" className="input w-24 text-right py-0.5 px-1.5 text-sm"
                            placeholder={String(v)} value={draft[p.id] ?? ''}
                            onChange={e => setDraft(d => ({ ...d, [p.id]: e.target.value }))}
                            onKeyDown={e => { if (e.key === 'Enter') saveCount(); }} />
                        : (v && (r.key === 'with_members' || r.key === 'stock_ready')
                            // คลิกตัวเลข -> เปิดรายชื่อสมาชิกที่ประกอบเป็นยอดนี้
                            ? <button type="button" onClick={() => setDetail({ product: p, kind: r.key === 'stock_ready' ? 'ready' : 'with_members' })}
                                title="คลิกเพื่อดูว่าเป็นงานของสมาชิกคนไหนบ้าง"
                                className={`font-semibold underline decoration-dotted underline-offset-4 decoration-current/50 rounded px-1 -mx-1 hover:bg-white hover:decoration-solid focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 cursor-pointer ${v < 0 ? 'text-rose-600' : r.cls}`}>
                                {fmt(v)}
                              </button>
                            : v ? <span className={`font-semibold ${v < 0 ? 'text-rose-600' : r.cls}`}>{fmt(v)}</span> : <span className="text-gray-300">–</span>)}
                      {raw < 0 && <span className="text-rose-500 text-[10px] ml-0.5">⚠</span>}
                      {r.key === 'stock_ready' && v > 0 && upb > 0 && (
                        <div className="text-[10px] text-gray-400 whitespace-nowrap">
                          {v >= upb
                            ? <>{fmt(Math.floor(v / upb))} ลังเต็ม{v % upb ? ` + ${fmt(v % upb)}` : ''}</>
                            : <>ยังไม่ครบ 1 ลัง ({fmt(upb)}/ลัง)</>}
                        </div>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="border-t-2 border-gray-300">
              <td className="px-4 py-2 leading-tight whitespace-nowrap">
                <span className="font-semibold text-slate-800">รวมของที่อยู่ที่กลุ่ม</span>
                <div className="text-[10px] text-gray-400">ของที่ยังอยู่ที่กลุ่มจริงตอนนี้ = ผลรวม 3 แถวด้านบน</div>
              </td>
              {items.map(p => (
                <td key={p.id} className="px-3 py-2 text-right">
                  {statusOf.has(p.id)
                    ? <span className="inline-block border-b-[3px] border-double border-gray-500 pb-0.5 font-bold text-slate-900">{fmt(val(p, 'available'))}</span>
                    : <span className="text-gray-300">–</span>}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {detail && <StatusBreakdownModal product={detail.product} kind={detail.kind} onClose={() => setDetail(null)} />}
    </div>
  );
}

type Preset = 'all' | 'month' | '14d' | '7d' | 'custom';
type Mode = 'site' | 'factory';
type Move = { in: Record<number, number>; issue: Record<number, number>; ship: Record<number, number> };

// ช่องรับเข้า/จ่ายออก: 0 = "วันนี้ไม่มีความเคลื่อนไหว" แสดงเป็นขีดจาง อ่านง่ายกว่าเลขศูนย์เต็มตาราง
const Cell = ({ v, cls = '' }: { v: number; cls?: string }) =>
  v ? <span className={cls}>{fmt(v)}</span> : <span className="text-gray-300">–</span>;


export default function StockLedger() {
  const [mode, setMode] = useState<Mode>('factory');   // เปิดหน้ามาเจอ "รับ-ส่ง โรงงาน" ก่อน (ดูทั้งหมดย้อนหลังได้)
  const [scope, setScope] = useState('ALL');
  const [preset, setPreset] = useState<Preset>('month');   // เปิดหน้ามาเจอเดือนปัจจุบันก่อน
  const [month, setMonth] = useState(isoOf(new Date()).slice(0, 7));
  const [cFrom, setCFrom] = useState('');
  const [cTo, setCTo] = useState('');
  const [newestFirst, setNewestFirst] = useState(false);   // ค่าเริ่มต้น เก่า→ใหม่ (ยอดคงเหลือไหลลงตามธรรมชาติ)

  // สลับมุมมองแล้วคงช่วงวันที่เดิมไว้ — จะได้เทียบเดือนเดียวกันระหว่าง 2 มุมมองได้ทันที
  const switchMode = (m: Mode) => setMode(m);

  const { data: products = [], isLoading: lp } = useQuery({ queryKey: ['products'], queryFn: productApi.list });
  const { data: receives = [], isLoading: lr } = useQuery({ queryKey: ['receives', 'ledger'], queryFn: () => receiveApi.list() });
  const { data: shipments = [], isLoading: ls } = useQuery({ queryKey: ['shipments', 'ledger'], queryFn: () => shipmentApi.list() });
  // สถานะงาน ณ วันนี้ (รอรับกลับ / รอแจกจ่าย / เศษ / พร้อมส่ง)
  const { data: flow } = useQuery({ queryKey: ['stock-flow', 'all'], queryFn: () => reportApi.stockFlow() });
  const statusOf = useMemo(() => new Map<number, any>(((flow?.products || []) as any[]).map(p => [p.id, p])), [flow]);

  /* ── วันรอยต่อรอบ ──────────────────────────────────────────────────────────
     รอบของแต่ละเดือนเริ่มนับจาก "วันที่โรงงานส่งของครั้งสุดท้ายของเดือนก่อน" (กติกาเดียวกับ
     ตัวกรองรายเดือนในหน้าใบเบิกงาน) เช่น รอบเดือน ก.ย. เริ่ม 28 ส.ค.
     วันรอยต่อนี้ของ 2 รอบมาเจอกัน จึงต้องแบ่งให้ชัดว่าอะไรเป็นของรอบไหน:
       • รับเข้า / เบิกออก ของวันรอยต่อ = ของ "รอบใหม่" (ของที่เพิ่งส่งมาถึงเริ่มรอบใหม่)
       • ส่งงานออกโรงงาน ของวันรอยต่อ  = ปิดยอดของ "รอบเก่า" (ไม่นับซ้ำในรอบใหม่) */
  const { boundaries, lastRecvByMonth } = useMemo(() => {
    const lastRecvByMonth = new Map<string, string>();
    for (const r of (receives as any[])) {
      const d = String(r.received_at).slice(0, 10), ym = d.slice(0, 7);
      if (!lastRecvByMonth.has(ym) || d > lastRecvByMonth.get(ym)!) lastRecvByMonth.set(ym, d);
    }
    return { boundaries: new Set(lastRecvByMonth.values()), lastRecvByMonth };
  }, [receives]);

  const todayISO = isoOf(new Date());
  // ช่วงของ "รอบเดือน" ที่เลือก — เดือนปัจจุบันยังไม่ปิดรอบ จึงเปิดถึงวันนี้
  const cycle = useMemo(() => {
    const start = lastRecvByMonth.get(prevMonth(month)) || monthRange(month).from;
    const own = lastRecvByMonth.get(month);
    const isCurrent = month === todayISO.slice(0, 7);
    return { start, end: isCurrent ? todayISO : (own || monthRange(month).to), closed: !isCurrent && !!own };
  }, [month, lastRecvByMonth, todayISO]);

  const fromDate =
    preset === 'all' ? '' :
    preset === 'month' ? cycle.start :
    preset === 'custom' ? cFrom :
    daysAgo(preset === '14d' ? 14 : 7);
  const toDate = preset === 'month' ? cycle.end : preset === 'custom' ? cTo : '';

  // ส่งออกของวันเริ่มรอบ = ของรอบก่อน (ยกไปอยู่ในยอดยกมาแทน ไม่โชว์ซ้ำในรอบนี้)
  const shipBelongsToPrev = !!fromDate && boundaries.has(fromDate);
  // รับเข้า/เบิกออกของวันปิดรอบ = ของรอบถัดไป (เฉพาะรอบที่ปิดแล้วเท่านั้น รอบเดือนปัจจุบันยังไม่ปิด)
  const inBelongsToNext = preset === 'month' && cycle.closed && !!toDate && boundaries.has(toDate);

  /* จุด "เริ่มเดินยอด" ของโหมดสต็อกหน้างาน = STOCK_CUTOFF (ยอดก่อนหน้านั้นไม่ตรงกับของจริงหน้างาน)
     ทำงานอัตโนมัติเมื่อช่วงที่ดูอยู่เริ่มตั้งแต่เส้นเริ่มนับเป็นต้นไป — ไม่ต้องมีปุ่มให้กดเอง
     ถ้าย้อนไปดูก่อนหน้านั้น (เช่น เลือกเดือน ก.ค.) จะเดินยอดจากวันแรกของระบบแทน = ดูประวัติได้
     แต่มีหมายเหตุใต้ตารางเตือนว่ายอดอาจไม่ตรงกับของจริง */
  // รับ-ส่งโรงงานก็เริ่มนับใหม่ที่วันเดียวกัน — กลุ่มย้ายมาเริ่มทำใหม่รอบเดือน ก.ย. (28 ส.ค.) ยอดก่อนหน้านั้นไม่ยกมา
  const countFrom = !!fromDate && fromDate >= STOCK_CUTOFF ? STOCK_CUTOFF : '';

  // ใบเบิกทั้งหมดมี ~2,900 แถว (1.3 MB) — โหลดเต็มเฉพาะตอนต้องเดินยอดจากวันแรกของระบบจริงๆ
  const issuesFrom = mode === 'site' && !countFrom ? '' : STOCK_CUTOFF;
  const { data: issues = [], isLoading: li } = useQuery({
    queryKey: ['issues', 'ledger', issuesFrom || 'all'],
    queryFn: () => issueApi.list(issuesFrom ? { from: issuesFrom } : {}),
  });
  const loading = lp || lr || ls || li;

  const outLabel = mode === 'site' ? 'เบิกออกให้สมาชิก' : 'ส่งงานออกโรงงาน';
  // รับ-ส่งโรงงานแบบเลือกช่วง: มียอดยกมาด้านบนแล้ว ตัวเลขล่างสุดจึงต้องรวมยกมาด้วย = งานที่ค้างส่งคืนโรงงาน ณ ท้ายช่วง
  const balLabel = mode === 'site' ? 'คงเหลือหน้างาน' : fromDate ? 'คงค้างส่งคืนโรงงาน' : 'ยอดความต่าง';
  /* ตารางรายวันโชว์แค่ของเข้า/ของออก แล้วสรุปตัวเลขสุดท้ายไว้ "ใต้ตาราง" แถวเดียว แบบไฟล์ Excel 交货明细
     (ไม่ไล่ยอดสะสมทุกบรรทัด — เคยทำแล้วงง เพราะแยกไม่ออกว่าเลขไหนเป็นยอดเคลื่อนไหว เลขไหนเป็นยอดคงเหลือ)
     - รับ-ส่งโรงงาน: ยอดความต่าง = รวมรับเข้า − รวมส่งออก ของช่วงที่เลือก (สูตรเดียวกับ Excel)
     - สต็อกหน้างาน:  คงเหลือหน้างาน = ของที่เหลืออยู่จริง (เดินยอดจากเส้นเริ่มนับ) */
  const finalOf = (tin: number, tout: number, closing: number) => (mode === 'factory' && !fromDate ? tin - tout : closing);

  // ── รวมความเคลื่อนไหวรายวัน ──
  const { dates, moves } = useMemo(() => {
    const moves = new Map<string, Move>();
    const at = (d: string) => {
      let m = moves.get(d);
      if (!m) { m = { in: {}, issue: {}, ship: {} }; moves.set(d, m); }
      return m;
    };
    for (const r of (receives as any[])) {
      const m = at(String(r.received_at).slice(0, 10));
      // ทุกมุมมองใช้ "ยอดรับจริง" (ใบส่งของ ± ส่วนต่างที่นับได้/สมาชิกแจ้ง/ปิดล็อต/กำหนดเอง) — ไม่ใช่ยอดตามใบส่งของ
      const q = Number(r.actual_qty ?? r.quantity);
      m.in[r.product_id] = (m.in[r.product_id] || 0) + (q || 0);
    }
    for (const i of (issues as any[])) {
      const m = at(String(i.issued_at).slice(0, 10));
      m.issue[i.product_id] = (m.issue[i.product_id] || 0) + (Number(i.quantity) || 0);
    }
    for (const s of (shipments as any[])) {
      const m = at(String(s.shipped_at).slice(0, 10));
      for (const it of (s.items || [])) {
        // ยอดที่โรงงานรับจริง (received_qty) ถ้ายืนยันแล้ว มิฉะนั้นใช้ยอดที่บันทึกส่ง
        const qty = (it.received_qty ?? it.good_qty ?? 0) + (it.defect_qty || 0);
        m.ship[it.product_id] = (m.ship[it.product_id] || 0) + qty;
      }
    }
    return { dates: [...moves.keys()].sort(), moves };
  }, [receives, issues, shipments, mode]);

  // ── จัดสินค้าเป็นกลุ่มงาน เรียงสีเดียวกันติดกัน (กติกาเดียวกับรายงานค่าแรง/ตาราง matrix) ──
  const groups = useMemo(() => {
    const byProject = new Map<string, any[]>();
    for (const p of (products as any[])) {
      const k = p.project || 'อื่นๆ';
      if (!byProject.has(k)) byProject.set(k, []);
      byProject.get(k)!.push(p);
    }
    return [...byProject.entries()]
      .map(([key, items]) => ({ key, items: sortByColorGroup(items, (p: any) => p.name, (p: any) => p.color) }))
      .sort((a, b) => colorPriority(a.items[0]?.color) - colorPriority(b.items[0]?.color) || a.key.localeCompare(b.key));
  }, [products]);

  // ── เดินยอดทีละวัน เก็บเฉพาะแถวที่อยู่ในช่วงที่เลือก ──
  const ledger = useMemo(() => {
    const bal: Record<number, number> = {};
    // รับ-ส่งโรงงาน (เริ่มนับที่ 28 ส.ค.): ยอดยกมาเริ่มต้น = ของที่อยู่ที่กลุ่มจริง ณ วันนั้น (พร้อมส่ง + กับสมาชิก
    //   − ส่งออกวันนั้น) คิดที่ server (factory_open) → คงค้างส่งคืนโรงงาน เทียบกับ "รวมของที่อยู่ที่กลุ่ม" ได้
    // ช่วงที่เริ่มตั้งแต่รอบ พ.ย. (carry_baseline ฝั่ง server) เริ่มเดินยอดใหม่ที่จุดนั้น — ยอดค้างเก่าก่อนหน้าตัดจบ
    //   ใช้จุดเดียวกับหน้า Check & Balance (เจ้าของสั่ง 11 ธ.ค. 69) · รอบ ก.ย./ต.ค. คงเดิม
    const base = flow?.carry_baseline;
    const useBase = mode === 'factory' && !!countFrom && !!base && fromDate >= base.receiveFrom;
    const walkFrom: string = useBase ? base.receiveFrom : countFrom;
    if (useBase) {
      for (const [pid, q] of Object.entries(base.opening)) bal[+pid] = Number(q) || 0;
    } else if (mode === 'factory' && countFrom) {
      for (const [pid, st] of statusOf) if (st.factory_open) bal[pid] = Number(st.factory_open) || 0;
    }
    const rows = new Map<string, any[]>();
    const EMPTY: Record<number, number> = {};

    for (const d of dates) {
      if (walkFrom && d < walkFrom) continue;        // ก่อนจุดเริ่มเดินยอด = ไม่นับเลย
      if (toDate && d > toDate) break;
      const mv = moves.get(d)!;
      const inRange = !fromDate || d >= fromDate;
      // วันเริ่มรอบ — มีผลเฉพาะมุมมองรับ-ส่งโรงงาน เพราะเป็นกติกาของยอด "ส่งออก" เท่านั้น
      // (มุมมองสต็อกหน้างานไม่เกี่ยวกับการส่งออกเลย ยอดเบิกออกวันรอยต่อเป็นของรอบใหม่ตามปกติ)
      // วันเริ่มนับใหม่ที่เป็นวันรอยต่อรอบ: ส่งออกวันนั้นเป็นการปิดรอบเก่า (ก่อนเริ่มนับ) → ไม่นับเลย ไม่ยกมาเป็นยอดติดลบ
      const dropOldShip = mode === 'factory' && !!walkFrom && d === walkFrom && boundaries.has(d);
      const atStartSeam = inRange && d === fromDate && shipBelongsToPrev && mode === 'factory' && !dropOldShip;
      const atEndSeam = inBelongsToNext && d === toDate;                     // วันปิดรอบ

      // วันเริ่มรอบ: ยอด "ส่งงานออกโรงงาน" เป็นของรอบก่อน — ไม่นับในรอบนี้
      if (atStartSeam) for (const [pid, q] of Object.entries(mv.ship)) bal[+pid] = (bal[+pid] || 0) - q;

      // วันปิดรอบ: ของที่รับเข้า/เบิกออกวันนั้นเป็นของรอบถัดไป
      const inQty = atEndSeam ? EMPTY : mv.in;
      const outQty = mode === 'site'
        ? (atEndSeam ? EMPTY : mv.issue)
        : (atStartSeam || dropOldShip ? EMPTY : mv.ship);

      for (const [pid, q] of Object.entries(inQty)) bal[+pid] = (bal[+pid] || 0) + q;
      for (const [pid, q] of Object.entries(outQty)) bal[+pid] = (bal[+pid] || 0) - q;
      if (!inRange) continue;

      for (const g of groups) {
        if (!g.items.some((p: any) => inQty[p.id] || outQty[p.id])) continue;   // กลุ่มนี้ไม่มีความเคลื่อนไหววันนี้
        if (!rows.has(g.key)) rows.set(g.key, []);
        rows.get(g.key)!.push({ date: d, in: inQty, out: outQty });
      }
    }
    return { rows, closing: bal };
  }, [dates, moves, groups, fromDate, toDate, countFrom, mode, shipBelongsToPrev, inBelongsToNext, boundaries, statusOf, flow]);

  const shownGroups = groups.filter(g => scope === 'ALL' || g.key === scope);

  /* สต็อกหน้างาน: ยอดยกมา/คงเหลือ = "ของรอแจกจ่าย" ตามระบบล็อต (เลขเดียวกับแถว "รอแจกจ่ายสมาชิก" และหน้าใบเบิก)
     เดิมเดินยอดเองจากยอดใบส่งของ − ใบเบิก จึงได้ "คงเหลือหน้างาน" เท่ากับส่วนต่างใบส่งของ−รับจริง ไม่ใช่ของจริง
     วันปิดรอบที่รับ/เบิกเป็นของรอบถัดไป → ตัดวันนั้นออกจากท้ายช่วงให้ตรงกับตาราง */
  const balTo = toDate && inBelongsToNext
    ? (() => { const d = new Date(toDate + 'T00:00:00'); d.setDate(d.getDate() - 1); return isoOf(d); })()
    : toDate;
  const { data: siteBal } = useQuery({
    queryKey: ['receive-lots', 'balance', 'ledger', fromDate, balTo],
    queryFn: () => receiveApi.balance({ from: fromDate || undefined, to: balTo || undefined }),
    enabled: mode === 'site' && !!countFrom,
  });
  const siteBalOf = useMemo(() => new Map<number, any>(((siteBal?.products || []) as any[]).map(p => [p.product_id, p])), [siteBal]);
  const useLots = mode === 'site' && !!countFrom && !!siteBal;
  const closingOf = (pid: number) => (useLots ? Number(siteBalOf.get(pid)?.closing) || 0 : (ledger.closing[pid] || 0));
  const openingOf = (pid: number) => (useLots ? Number(siteBalOf.get(pid)?.opening) || 0 : 0);

  const summary = useMemo(() => {
    let tin = 0, tout = 0, closing = 0;
    for (const g of shownGroups) {
      for (const r of (ledger.rows.get(g.key) || [])) {
        for (const p of g.items) { tin += r.in[p.id] || 0; tout += r.out[p.id] || 0; }
      }
      for (const p of g.items) closing += closingOf(p.id);
    }
    return { tin, tout, closing };
  }, [shownGroups, ledger, siteBalOf, useLots]);

  // มุมมองรับ-ส่งโรงงานแบบรายเดือน: ส่งออกเป็นไฟล์ "ตรวจสอบยอดงาน <เดือน> <ปี>"
  const [exporting, setExporting] = useState(false);
  const exportFactoryCheck = async () => {
    const tab = openDownloadTab();
    setExporting(true);
    try {
      const data = buildFactoryCheck({
        groups: shownGroups, moves, carry: carryByProduct(issues as any[], cycle.start, STOCK_CUTOFF), start: cycle.start, end: cycle.end, closed: cycle.closed,
        startShipBelongsToPrev: shipBelongsToPrev,
      });
      const blob = await reportApi.factoryCheckExport(data);
      const [y, m] = month.split('-').map(Number);
      const TH_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
      downloadBlob(blob, `ตรวจสอบยอดงาน ${TH_FULL[m - 1]} ${y}.xlsx`, tab);
    } catch {
      tab?.close();
      alert('สร้างไฟล์ Excel ไม่สำเร็จ');
    } finally { setExporting(false); }
  };

  // Export ให้หน้าตาเหมือนไฟล์ Excel เดิม: รายวัน → แถว "รวม" → แถว "ยอดความต่าง" (ใต้คอลัมน์ส่งออก) ต่อกลุ่มงาน
  const exportRows = useMemo(() => {
    const out: Record<string, any>[] = [];
    for (const g of shownGroups) {
      const rows = ledger.rows.get(g.key) || [];
      if (rows.length === 0) continue;
      const names = g.items.map((p: any) => { const { num, label } = parseProductLabel(p.name); return `${num} ${label}`; });
      const sumOf = (pid: number, k: 'in' | 'out') => rows.reduce((a: number, r: any) => a + (r[k][pid] || 0), 0);
      if (mode === 'factory' && fromDate) {
        // แถวแรก: ยกมาจากรอบก่อน (ใต้คอลัมน์รับเข้า) — เหมือนบนหน้าเว็บ
        const carry: Record<string, any> = { 'กลุ่มงาน': projectLabel(g.key), 'วันที่': 'ยกมาจากรอบก่อน' };
        g.items.forEach((p: any, i: number) => {
          carry[`รับเข้า ${names[i]}`] = (ledger.closing[p.id] || 0) - sumOf(p.id, 'in') + sumOf(p.id, 'out');
          carry[`${outLabel} ${names[i]}`] = '';
        });
        out.push(carry);
      }
      for (const r of rows) {
        const row: Record<string, any> = { 'กลุ่มงาน': projectLabel(g.key), 'วันที่': r.date };
        g.items.forEach((p: any, i: number) => {
          row[`รับเข้า ${names[i]}`] = r.in[p.id] || 0;
          row[`${outLabel} ${names[i]}`] = r.out[p.id] || 0;
        });
        out.push(row);
      }
      const total: Record<string, any> = { 'กลุ่มงาน': projectLabel(g.key), 'วันที่': 'รวม' };
      const diff: Record<string, any> = { 'กลุ่มงาน': projectLabel(g.key), 'วันที่': balLabel };
      g.items.forEach((p: any, i: number) => {
        const sIn = rows.reduce((a: number, r: any) => a + (r.in[p.id] || 0), 0);
        const sOut = rows.reduce((a: number, r: any) => a + (r.out[p.id] || 0), 0);
        total[`รับเข้า ${names[i]}`] = sIn;
        total[`${outLabel} ${names[i]}`] = sOut;
        diff[`รับเข้า ${names[i]}`] = '';
        diff[`${outLabel} ${names[i]}`] = mode === 'factory' && !fromDate ? sIn - sOut : closingOf(p.id);
      });
      out.push(total, diff);
      // สถานะงาน ณ วันนี้ — วางใต้คอลัมน์ส่งออก แบบแถวสรุปในไฟล์ Excel
      const statusRows = [...STATUS_ROWS, { key: 'available', label: 'รวมของที่อยู่ที่กลุ่ม', optional: false }];
      for (const s of statusRows) {
        if (s.optional && !g.items.some((p: any) => Number(statusOf.get(p.id)?.[s.key]) > 0)) continue;
        const row: Record<string, any> = { 'กลุ่มงาน': projectLabel(g.key), 'วันที่': `ณ วันนี้: ${s.label}` };
        g.items.forEach((p: any, i: number) => {
          row[`รับเข้า ${names[i]}`] = '';
          const st = statusOf.get(p.id);
          row[`${outLabel} ${names[i]}`] = !st ? '' : s.key === 'stock_ready' ? (st.ready_raw ?? st.stock_ready) : s.key === 'in_warehouse' ? (st.wait_raw ?? st.in_warehouse) : (st[s.key] ?? '');
        });
        out.push(row);
      }
    }
    return out;
  }, [shownGroups, ledger, outLabel, balLabel, mode, statusOf, fromDate, siteBalOf, useLots]);

  const pill = (active: boolean) =>
    `px-2.5 py-1 rounded-lg text-sm border transition ${active ? 'bg-slate-800 text-white border-slate-800' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`;
  const datePill = (active: boolean) =>
    `px-2.5 py-1 rounded-lg text-sm border transition ${active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-gray-200 text-gray-600 hover:bg-gray-50'}`;

  // ป้ายอธิบายช่วงที่กำลังดูอยู่ (ให้รู้ทันทีว่ายอดคงเหลือคิดจากตรงไหน)
  const rangeNote =
    preset === 'all' ? 'ดูทั้งหมดตั้งแต่วันแรกของระบบ' :
    preset === 'month' ? `รอบเดือน ${monthTH(month)} · ${dateTH(cycle.start)} – ${dateTH(cycle.end)}` : '';

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ClipboardList size={20} className="text-blue-600" />
        <h1 className="text-xl font-bold text-gray-800">สต็อกสินค้า — เข้า / ออก / คงเหลือ</h1>
        {rangeNote && (
          <span className="text-xs bg-amber-50 border border-amber-200 text-amber-700 rounded-lg px-2 py-0.5">{rangeNote}</span>
        )}
      </div>

      <div className="card space-y-3">
        {/* มุมมอง */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-gray-500 mr-1">มุมมอง:</span>
          <button onClick={() => switchMode('factory')} className={`${pill(mode === 'factory')} flex items-center gap-1.5`}>
            <Truck size={13} /> รับ-ส่ง โรงงาน
          </button>
          <button onClick={() => switchMode('site')} className={`${pill(mode === 'site')} flex items-center gap-1.5`}>
            <Boxes size={13} /> สต็อกหน้างาน
          </button>
          <span className="text-xs text-gray-400 ml-1">
            {mode === 'site' ? 'ของที่ยังอยู่หน้างานรอแจกจ่าย = รับเข้า − เบิกออกให้สมาชิก' : 'เทียบของที่รับจากโรงงาน กับที่ส่งกลับไปโรงงาน (ดูย้อนหลังได้ทั้งหมด)'}
          </span>
        </div>

        {/* กลุ่มงาน */}
        <div className="flex flex-wrap items-center gap-1.5 border-t pt-3">
          <span className="text-xs text-gray-500 mr-1">กลุ่มงาน:</span>
          <button onClick={() => setScope('ALL')} className={pill(scope === 'ALL')}>ทุกกลุ่ม</button>
          {groups.map(g => (
            <button key={g.key} onClick={() => setScope(g.key)} className={`${pill(scope === g.key)} flex items-center gap-1.5`}>
              <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: g.items[0]?.color || '#ccc' }} />
              {projectLabel(g.key)}
            </button>
          ))}
        </div>

        {/* ช่วงวันที่ + เรียงลำดับ + export */}
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="text-xs text-gray-500">ช่วงวันที่:</span>
          <button onClick={() => setPreset('month')} className={datePill(preset === 'month')}>รายเดือน</button>
          <button onClick={() => setPreset('all')} className={datePill(preset === 'all')}>ทั้งหมด</button>
          <button onClick={() => setPreset('14d')} className={datePill(preset === '14d')}>14 วันล่าสุด</button>
          <button onClick={() => setPreset('custom')} className={datePill(preset === 'custom')}>กำหนดเอง</button>

          {preset === 'month' && (
            <input type="month" className="input w-40 text-sm" value={month} onChange={e => setMonth(e.target.value || month)} />
          )}
          {preset === 'custom' && (
            <>
              <input type="date" className="input w-36 text-sm" value={cFrom} onChange={e => setCFrom(e.target.value)} />
              <span className="text-gray-400 text-sm">ถึง</span>
              <input type="date" className="input w-36 text-sm" value={cTo} onChange={e => setCTo(e.target.value)} />
            </>
          )}

          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => setNewestFirst(v => !v)} className="btn-secondary btn-sm flex items-center gap-1.5" title="สลับลำดับวันที่">
              <ArrowDownUp size={14} /> {newestFirst ? 'ใหม่ → เก่า' : 'เก่า → ใหม่'}
            </button>
            {mode === 'factory' && preset === 'month' ? (
              <button onClick={exportFactoryCheck} disabled={exporting || loading || !flow} className="btn-secondary btn-sm flex items-center gap-1.5">
                <Download size={14} /> {exporting ? 'กำลังสร้างไฟล์...' : 'Export Excel'}
              </button>
            ) : (
              <ExportExcelButton filename={`สต็อกสินค้า-${isoOf(new Date())}`} rows={exportRows} />
            )}
          </div>
        </div>
      </div>

      {/* ── สรุปยอดรวม ─────────────────────────────────────── */}
      <div className="grid grid-cols-3 gap-3">
        <div className="card !p-3 border-l-4 border-l-emerald-500">
          <div className="flex items-center gap-1.5 text-xs text-gray-500"><ArrowDownToLine size={13} className="text-emerald-600" /> รับเข้าในช่วงนี้</div>
          <div className="text-xl font-bold text-emerald-700 tabular-nums mt-0.5">{fmt(summary.tin)}</div>
        </div>
        <div className="card !p-3 border-l-4 border-l-blue-500">
          <div className="flex items-center gap-1.5 text-xs text-gray-500"><ArrowUpFromLine size={13} className="text-blue-600" /> {outLabel}ในช่วงนี้</div>
          <div className="text-xl font-bold text-blue-700 tabular-nums mt-0.5">{fmt(summary.tout)}</div>
        </div>
        <div className="card !p-3 border-l-4 border-l-slate-700">
          <div className="flex items-center gap-1.5 text-xs text-gray-500"><Boxes size={13} className="text-slate-700" /> {balLabel}{mode === 'factory' ? (fromDate ? ' (ท้ายช่วง)' : 'ในช่วงนี้') : ' (ล่าสุด)'}</div>
          {(() => {
            const v = finalOf(summary.tin, summary.tout, summary.closing);
            return <div className={`text-xl font-bold tabular-nums mt-0.5 ${v < 0 ? 'text-rose-600' : 'text-slate-800'}`}>{fmt(v)}</div>;
          })()}
        </div>
      </div>

      {loading && <div className="card text-center text-gray-400 py-8"><Loader2 size={20} className="animate-spin mx-auto" /></div>}

      {/* ── ตารางแยกตามกลุ่มงาน ────────────────────────────── */}
      {!loading && shownGroups.map(g => {
        const rows = ledger.rows.get(g.key) || [];
        const view = newestFirst ? [...rows].reverse() : rows;
        const gIn = g.items.reduce((s: number, p: any) => s + rows.reduce((a: number, r: any) => a + (r.in[p.id] || 0), 0), 0);
        const gOut = g.items.reduce((s: number, p: any) => s + rows.reduce((a: number, r: any) => a + (r.out[p.id] || 0), 0), 0);
        const gBal = g.items.reduce((s: number, p: any) => s + closingOf(p.id), 0);
        const gOpen = g.items.reduce((s: number, p: any) => s + openingOf(p.id), 0);
        const gFinal = finalOf(gIn, gOut, gBal);
        const sumIn = (pid: number) => rows.reduce((a: number, r: any) => a + (r.in[pid] || 0), 0);
        const sumOut = (pid: number) => rows.reduce((a: number, r: any) => a + (r.out[pid] || 0), 0);
        const finalFor = (pid: number) => (mode === 'factory' && !fromDate ? sumIn(pid) - sumOut(pid) : closingOf(pid));
        /* รับ-ส่งโรงงาน: ยอดยกมา/ยกไป — งานที่รับจากโรงงานแล้วยังไม่ได้ส่งคืน สะสมตั้งแต่วันแรกของระบบ
           ยกไป = เดินยอด (รับเข้า − ส่งออก) ถึงท้ายช่วง · ยกมา = ยกไป − ความเคลื่อนไหวในช่วง → ยกมา + ยอดความต่าง = ยกไป */
        const carryOut = (pid: number) => ledger.closing[pid] || 0;
        const carryIn = (pid: number) => carryOut(pid) - sumIn(pid) + sumOut(pid);
        const gCarryIn = g.items.reduce((s: number, p: any) => s + carryIn(p.id), 0);
        // รอบ ก.ย.: ยกมา = ของที่อยู่ที่กลุ่ม ณ 28 ส.ค. · รอบถัดไป: ยกมา = คงค้างของรอบก่อน
        const showCarry = mode === 'factory' && !!fromDate;
        // แถว "ยกมาจากรอบก่อน" — งานที่รับจากโรงงานแล้วยังค้างส่งคืน ณ ต้นช่วง (ไล่สายตาจากบนลงล่าง: ยกมา → รายวัน → รวม)
        const carryRow = (
          <tr className="border-b border-gray-200 bg-slate-50/70">
            <td className="sticky left-0 bg-slate-50 z-10 px-3 py-1.5 border-r whitespace-nowrap leading-tight">
              <span className="text-gray-700 font-medium">ยกมาจากรอบก่อน</span>
              <div className="text-[10px] text-gray-400">ค้างส่งคืนโรงงาน ณ {fromDate ? dateTH(fromDate) : ''}</div>
            </td>
            {g.items.map((p: any, i: number) => {
              const v = carryIn(p.id);
              return (
                <td key={'ci' + p.id} className={`px-2 py-1.5 text-right tabular-nums font-medium ${v < 0 ? 'text-rose-600' : 'text-slate-600'} ${i === g.items.length - 1 ? 'border-r' : ''}`}>
                  {v ? fmt(v) : <span className="text-gray-300">–</span>}
                </td>
              );
            })}
            {g.items.map((p: any) => <td key={'co' + p.id} />)}
          </tr>
        );

        return (
          <div key={g.key} className="card !p-0 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-slate-50 border-b">
              <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: g.items[0]?.color || '#ccc' }} />
              <span className="font-semibold text-gray-800">{projectLabel(g.key)}</span>
              <span className="text-xs text-gray-400">{g.key}</span>
              <span className="ml-auto flex items-center gap-3 text-xs tabular-nums">
                {(useLots || showCarry) && <span className="text-gray-500">ยกมา <b>{fmt(useLots ? gOpen : gCarryIn)}</b></span>}
                <span className="text-emerald-700">{(useLots || showCarry) && '+ '}รับเข้า <b>{fmt(gIn)}</b></span>
                <span className="text-blue-700">{(useLots || showCarry) && '− '}{outLabel} <b>{fmt(gOut)}</b></span>
                <span className={gFinal < 0 ? 'text-rose-600' : 'text-slate-800'}>{(useLots || showCarry) && '= '}{balLabel} <b>{fmt(gFinal)}</b></span>
              </span>
            </div>

            {rows.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-gray-400">ไม่มีความเคลื่อนไหวในช่วงวันที่ที่เลือก</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm tabular-nums">
                  <thead>
                    <tr className="text-xs">
                      <th className="sticky left-0 bg-white z-10 px-3 py-1.5 text-left font-medium text-gray-500 border-b border-r">วันที่</th>
                      <th colSpan={g.items.length} className="px-2 py-1.5 bg-emerald-50 text-emerald-800 font-semibold border-b border-r">📦 รับเข้าจากโรงงาน</th>
                      <th colSpan={g.items.length} className="px-2 py-1.5 bg-blue-50 text-blue-800 font-semibold border-b">{mode === 'site' ? '👤' : '🚚'} {outLabel}</th>
                    </tr>
                    <tr className="text-[11px] text-gray-500">
                      <th className="sticky left-0 bg-white z-10 border-b border-r px-3 py-1" />
                      {(['in', 'out'] as const).map(kind => g.items.map((p: any, i: number) => {
                        const { num, label } = parseProductLabel(p.name);
                        const divider = kind === 'in' && i === g.items.length - 1;
                        return (
                          <th key={kind + p.id} className={`px-2 py-1 text-right font-medium border-b whitespace-nowrap ${divider ? 'border-r' : ''} ${kind === 'in' ? 'bg-emerald-50/40' : 'bg-blue-50/40'}`}>
                            <div className="font-semibold text-gray-700">{num}</div>
                            <div className="text-[10px] font-normal text-gray-400">{label}</div>
                          </th>
                        );
                      }))}
                    </tr>
                  </thead>
                  <tbody>
                    {showCarry && !newestFirst && carryRow}
                    {view.map((r: any) => (
                      <tr key={r.date} className="border-b border-gray-50 hover:bg-blue-50/30">
                        <td className="sticky left-0 bg-white z-10 px-3 py-1.5 border-r whitespace-nowrap text-gray-700" title={r.date}>{dateTH(r.date)}</td>
                        {g.items.map((p: any, i: number) => (
                          <td key={'i' + p.id} className={`px-2 py-1.5 text-right bg-emerald-50/20 ${i === g.items.length - 1 ? 'border-r' : ''}`}>
                            <Cell v={r.in[p.id] || 0} cls="text-emerald-700 font-medium" />
                          </td>
                        ))}
                        {g.items.map((p: any) => <td key={'o' + p.id} className="px-2 py-1.5 text-right bg-blue-50/20"><Cell v={r.out[p.id] || 0} cls="text-blue-700 font-medium" /></td>)}
                      </tr>
                    ))}
                    {showCarry && newestFirst && carryRow}
                  </tbody>
                  <tfoot>
                    {/* แถว Total — ยอดรวมของเข้า/ของออกในช่วง */}
                    <tr className="bg-gray-50 font-semibold border-t-2 border-gray-300">
                      <td className="sticky left-0 bg-gray-50 z-10 px-3 py-2 border-r text-gray-700">รวม</td>
                      {g.items.map((p: any, i: number) => (
                        <td key={'ti' + p.id} className={`px-2 py-2 text-right text-emerald-800 ${i === g.items.length - 1 ? 'border-r' : ''}`}>
                          {fmt(sumIn(p.id))}
                        </td>
                      ))}
                      {g.items.map((p: any) => (
                        <td key={'to' + p.id} className="px-2 py-2 text-right text-blue-800">{fmt(sumOut(p.id))}</td>
                      ))}
                    </tr>
                    {/* แถวยอดความต่าง — อยู่ใต้คอลัมน์ส่งออก ขีดเส้นใต้คู่ แบบไฟล์ Excel 交货明细 */}
                    <tr>
                      <td className="sticky left-0 bg-white z-10 px-3 py-2.5 border-r text-gray-800 font-semibold leading-tight">
                        {balLabel}
                        <div className="text-[10px] font-normal text-gray-400">
                          {mode === 'factory' ? (fromDate ? 'ยกมา + รับเข้า − ส่งออก' : 'รวมรับเข้า − รวมส่งออก') : 'ของที่เหลืออยู่ตอนนี้'}
                        </div>
                      </td>
                      {g.items.map((p: any, i: number) => (
                        <td key={'di' + p.id} className={i === g.items.length - 1 ? 'border-r' : ''} />
                      ))}
                      {g.items.map((p: any) => {
                        const v = finalFor(p.id);
                        return (
                          <td key={'dv' + p.id} className="px-2 py-2.5 text-right">
                            <span className={`inline-block border-b-[3px] border-double border-gray-500 pb-0.5 text-base font-bold tabular-nums ${v < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                              {fmt(v)}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            <StatusBlock items={g.items} statusOf={statusOf} />
          </div>
        );
      })}

      <p className="text-xs text-gray-400 px-1 leading-relaxed">
        {mode === 'site'
          ? <><b>คงเหลือหน้างาน = ยกมา + รับเข้า (ยอดรับจริง) − เบิกออกให้สมาชิก</b> คือของที่ยังรอแจกจ่าย — เลขเดียวกับแถว "รอแจกจ่ายสมาชิก" ด้านล่างและหน้าใบเบิก (ยังไม่รวมงานที่สมาชิกคืนกลับมาแล้วรอส่งโรงงาน)
              {countFrom
                ? <> · เดินยอดตั้งแต่ <b>{dateTH(STOCK_CUTOFF)}</b> เป็นต้นมา ซึ่งเป็นยอดที่ตรงกับของจริงหน้างาน</>
                : <> · ช่วงนี้ย้อนไปก่อน {dateTH(STOCK_CUTOFF)} ยอดคงเหลืออาจไม่ตรงกับของจริงหน้างาน (ใช้ดูประวัติเท่านั้น)</>}</>
          : <><b>คงค้างส่งคืนโรงงาน = ยกมาจากรอบก่อน + รับเข้า − ส่งออก</b> (เลือก "ทั้งหมด" = รวมรับเข้า − รวมส่งออก) · ยกมาของเดือนนี้ = คงค้างของเดือนก่อน
              · รับเข้าใช้<b>ยอดรับจริง</b> (ใบส่งของ ± ส่วนต่างที่ปรับแล้ว) · ส่งออกใช้ยอดที่โรงงานรับจริงถ้ายืนยันแล้ว</>}
        {' '}· <span className="text-rose-600">ติดลบ</span> = จ่ายออกมากกว่าที่รับเข้าในช่วงนี้ (ใช้ของค้างจากรอบก่อน)
        <br /><b>สถานะงาน ณ วันนี้:</b> รอรับกลับ + รอแจกจ่าย + เศษ + พร้อมส่ง = รวมของที่อยู่ที่กลุ่ม
        {(shipBelongsToPrev || inBelongsToNext) && (
          <><br /><b>วันรอยต่อรอบ:</b>
            {shipBelongsToPrev && <> ยอด "ส่งงานออกโรงงาน" ของวันที่ {dateTH(fromDate)} เป็นการปิดยอดรอบก่อน จึงไม่นับซ้ำในรอบนี้</>}
            {inBelongsToNext && <> · ยอด "รับเข้า/เบิกออก" ของวันที่ {dateTH(toDate)} เป็นของรอบถัดไป (วันที่ของมาถึงคือวันเริ่มรอบใหม่)</>}
          </>
        )}
      </p>
    </div>
  );
}
