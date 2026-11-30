// ตาราง Check & Balance ตารางเดียว แบ่งกลุ่มตามโครงการ
// ชื่อโครงการ → สินค้าแต่ละตัว → แถว "รวม" ของโครงการ · ล่างสุดคือรวมทุกโครงการ
// เปิดมาเห็นเฉพาะยอดหลัก ส่วนรายละเอียดการผลิตกดสลับดูได้
import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { projectLabel, parseProductLabel } from '../projectLabel';
import { sortByColorGroup } from '../productOrder';

// sign = เครื่องหมายหน้าหัวคอลัมน์ (อ่านตารางเป็นสมการ) · strong = คอลัมน์ผลลัพธ์ · optional = โชว์เฉพาะเมื่อมีตัวเลข
export type BalanceCol = { key: string; label: string; note?: string; sign?: string; strong?: boolean; optional?: boolean };
export type BalanceView = { name: string; columns: BalanceCol[] };

const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const total = (items: any[], k: string) => items.reduce((s, p) => s + (Number(p[k]) || 0), 0);
const cellCls = (c: BalanceCol, n: number) =>
  `px-1 sm:px-3 text-right ${c.strong ? 'bg-amber-50' : ''} ${n < 0 ? 'text-rose-600' : !n ? 'text-stone-400' : c.strong ? 'text-amber-900' : 'text-ink'}`;

export default function ProjectBalanceTables({ products, views }: { products: any[]; views: BalanceView[] }) {
  const [viewIndex, setViewIndex] = useState(0);
  const view = views[viewIndex] || views[0];
  const columns = view.columns.filter(c => !c.optional || products.some(p => Number(p[c.key])));
  const narrow = columns.length <= 4;

  // สินค้าที่ไม่ได้ผูกโครงการ แยกเป็นกลุ่มของตัวเอง
  const projects = new Map<string, any[]>();
  for (const p of sortByColorGroup(products, (x: any) => x.name, (x: any) => x.color)) {
    const key = p.project || p.name;
    projects.set(key, [...(projects.get(key) || []), p]);
  }
  const warn = (list: any[]) => list.some(p => p.ok === false)
    && <AlertTriangle size={14} className="inline ml-1 text-rose-600" aria-label="ไม่สมดุล" />;

  return (
    <div className="space-y-2">
      <div className="inline-flex rounded-full bg-black/[0.06] p-1 text-sm" role="group" aria-label="คอลัมน์ที่แสดง">
        {views.map((v, i) => (
          <button key={v.name} type="button" aria-pressed={i === viewIndex} onClick={() => setViewIndex(i)}
            className={`px-3.5 py-1 rounded-full font-medium transition-all ${i === viewIndex ? 'bg-white text-ink shadow-sm' : 'text-stone-600 hover:text-ink'}`}>
            {v.name}
          </button>
        ))}
      </div>
      <div className="card !p-0 overflow-x-auto">
        <table className="w-full tabular-nums lg:table-fixed [&_td]:text-xs sm:[&_td]:text-sm xl:[&_td]:text-base [&_th]:text-[11px] sm:[&_th]:text-[13px] xl:[&_th]:text-sm">
          <thead>
            <tr className="border-b-2 border-stone-200">
              <th className="px-2 sm:px-3 py-1.5 sm:py-2 text-left font-medium text-stone-500 lg:w-[26%]">โครงการ / สินค้า</th>
              {columns.map(c => (
                <th key={c.key} className={`px-1 sm:px-3 py-1.5 sm:py-2 text-right font-semibold align-bottom ${c.strong ? 'bg-amber-50 text-amber-900' : 'text-ink'}`}>
                  {c.sign && <span className="mr-0.5 font-normal text-stone-400">{c.sign}</span>}{c.label}
                  {c.note && <span className="block text-[10px] sm:text-[11px] font-normal leading-tight">{c.note}</span>}
                </th>
              ))}
            </tr>
          </thead>
          {[...projects].map(([key, items]) => {
            const project = items[0].project;
            const title = project ? projectLabel(project) : parseProductLabel(items[0].name).label;
            return (
              <tbody key={key} aria-label={title}>
                <tr className="border-t-2 border-stone-200">
                  <td colSpan={columns.length + 1} className="px-2 sm:px-3 pt-1.5 pb-0.5 font-bold text-ink">
                    <span className="flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: items[0].color || '#d6d3d1' }} />
                      <span>{title}{warn(items)}</span>
                    </span>
                  </td>
                </tr>
                {items.map(p => {
                  const { num, label } = parseProductLabel(p.name);
                  return (
                      <tr key={p.id} data-product className="border-t border-stone-100">
                        <td className="pl-3 sm:pl-8 pr-1 py-1 text-stone-600 leading-tight" title={p.name}>
                          <span className="whitespace-nowrap text-[11px] sm:text-[length:inherit]">{label}</span>
                          {/* จอมือถือ: คอลัมน์น้อยวางรหัสต่อท้ายชื่อ คอลัมน์เยอะวางไว้บรรทัดล่าง */}
                          {num && <span className={`${narrow ? 'inline' : 'block sm:inline'} text-[11px] sm:text-[length:inherit] text-stone-400`}> {num}</span>}{warn([p])}
                        </td>
                        {columns.map(c => <td key={c.key} className={`${cellCls(c, Number(p[c.key]) || 0)} py-1`}>{fmt(p[c.key])}</td>)}
                      </tr>
                  );
                })}
                {/* ช่องรวมของโครงการ อยู่ใต้สินค้าตัวสุดท้าย */}
                <tr data-project className="border-t border-stone-300 bg-stone-100 font-semibold">
                  <td className="pl-3 sm:pl-8 pr-1 py-1.5 text-ink font-bold">รวม</td>
                  {columns.map(c => { const n = total(items, c.key); return <td key={c.key} className={`${cellCls(c, n)} py-1.5 font-bold`}>{fmt(n)}</td>; })}
                </tr>
              </tbody>
            );
          })}
          <tfoot>
            <tr data-total className="border-t-2 border-ink bg-ink text-white font-bold">
              <td className="px-2 sm:px-3 py-2">รวมทุกโครงการ</td>
              {columns.map(c => <td key={c.key} className="px-1 sm:px-3 py-2 text-right font-bold">{fmt(total(products, c.key))}</td>)}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
