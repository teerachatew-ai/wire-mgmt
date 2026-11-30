// สรุปยอดรายเดือน (รับเข้า/ส่งออก) แบบกรอบแยกตามโครงการ (1 โครงการ = 1 กรอบ · ในกรอบแบ่งช่องละ 1 สินค้า)
import type { SumGroup } from './DaySummary';
import { projectLabel, parseProductLabel } from '../projectLabel';
import { sortByColorGroup } from '../productOrder';

export type ProductSum = SumGroup & { project?: string | null };

const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const sum = (items: ProductSum[]) => items.reduce((s, g) => s + (g.qty || 0), 0);

export default function ProductMonthCards({ groups, period, verb = 'รับเข้า', memberCount }: { groups: ProductSum[]; period: string; verb?: string; memberCount?: number }) {
  // สินค้าที่ไม่ได้ผูกโครงการ แยกเป็นกรอบของตัวเอง
  const projects = new Map<string, ProductSum[]>();
  for (const g of sortByColorGroup(groups, x => x.name, x => x.color)) {
    const key = g.project || g.name;
    projects.set(key, [...(projects.get(key) || []), g]);
  }
  return (
    <section aria-label={`ยอด${verb} ${period}`}>
      <div className="flex items-baseline justify-between flex-wrap gap-2 mb-2.5">
        <h2 className="text-base font-bold text-ink">ยอด{verb} — {period}
          {!!memberCount && <span className="ml-2 text-sm font-normal text-stone-600">สมาชิก {memberCount} คน</span>}
        </h2>
        {groups.length > 0 && <p className="text-sm text-stone-600">รวมทุกสินค้า <b className="text-xl text-ink tabular-nums">{fmt(sum(groups))}</b></p>}
      </div>
      {groups.length === 0 ? (
        <div className="card text-center text-stone-500 py-6">ยังไม่มีรายการ{verb}ใน {period}</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[...projects].map(([key, items]) => {
            const project = items[0].project;
            const title = project ? projectLabel(project) : parseProductLabel(items[0].name).label;
            return (
              <article key={key} className="card !p-2.5 !rounded-2xl flex flex-col gap-2">
                <header className="flex items-center gap-2 px-1">
                  <span className="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: items[0].color || '#d6d3d1' }} />
                  <h3 className="text-sm font-bold text-ink">{title}</h3>
                  {project && <span className="hidden xl:inline text-xs text-stone-500">{project}</span>}
                  <p className="ml-auto text-sm text-stone-600 whitespace-nowrap">รวม <b className="text-base text-ink tabular-nums">{fmt(sum(items))}</b></p>
                </header>
                <div className={`grid gap-1.5 flex-1 ${items.length >= 3 ? 'grid-cols-3' : items.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {items.map(g => {
                    const { num, label } = parseProductLabel(g.name);
                    return (
                      <div key={g.name} title={g.name} className="rounded-xl border border-stone-300 bg-white overflow-hidden flex flex-col text-center">
                        <div className="bg-stone-100 border-b border-stone-300 px-1.5 py-1 flex-1">
                          <p className="text-[13px] font-semibold text-ink leading-snug">{label}{num && <span className="font-normal text-stone-500"> {num}</span>}</p>
                        </div>
                        <p className="px-1.5 py-1 leading-tight">
                          <span data-qty className="text-lg font-bold tabular-nums text-ink">{fmt(g.qty)}</span>
                          <span className="text-[11px] text-stone-500"> {g.unit}</span>
                        </p>
                      </div>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
