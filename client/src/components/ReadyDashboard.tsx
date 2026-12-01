// แดชบอร์ด "พร้อมส่งโรงงาน" — การ์ดยอดรวมด้านบน แล้วกรอบตามโครงการ ในกรอบแบ่งช่องละ 1 สินค้า
// พร้อมส่ง = ยังไม่ส่งโรงงาน − อยู่กับสมาชิก − ยังไม่ได้แจก
import { projectLabel, parseProductLabel } from '../projectLabel';
import { sortByColorGroup } from '../productOrder';

const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const total = (items: any[], k: string) => items.reduce((s, p) => s + (Number(p[k]) || 0), 0);
// ติดลบ = ลงส่งออกมากกว่างานที่คืนแล้ว ต้องตรวจ จึงโชว์ตามจริงเป็นสีแดง
const readyTone = (n: number) => (n < 0 ? 'text-rose-600' : n > 0 ? 'text-forest' : 'text-stone-300');

export default function ReadyDashboard({ products }: { products: any[] }) {
  const hasWaiting = products.some(p => Number(p.in_warehouse));
  const projects = new Map<string, any[]>();
  for (const p of sortByColorGroup(products, (x: any) => x.name, (x: any) => x.color)) {
    const key = p.project || p.name;
    projects.set(key, [...(projects.get(key) || []), p]);
  }
  const summary = [
    { label: 'พร้อมส่งโรงงาน', hint: 'คืนแล้ว รอส่ง', value: total(products, 'unshipped_ready'), cls: 'bg-forest text-white', sub: 'text-white/75' },
    { label: 'อยู่กับสมาชิก', hint: 'เบิกแล้ว ยังไม่คืน', value: total(products, 'with_members'), cls: 'bg-mustard text-ink', sub: 'text-ink/70' },
    ...(hasWaiting ? [{ label: 'ยังไม่ได้แจก', hint: 'รับแล้ว รอเบิก', value: total(products, 'in_warehouse'), cls: 'bg-white text-ink', sub: 'text-stone-500' }] : []),
    { label: 'ยังไม่ส่งโรงงาน', hint: 'รวมทั้งหมดที่ยังค้าง', value: total(products, 'unshipped'), cls: 'bg-ink text-white', sub: 'text-white/70' },
  ];

  return (
    <div className="space-y-2.5">
      <div className={`grid gap-2 md:gap-3 ${summary.length === 4 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3'}`}>
        {summary.map(c => (
          <div key={c.label} data-summary={c.label} className={`rounded-2xl p-3 md:p-4 shadow-sm ${c.cls}`}>
            <p className="text-xs md:text-sm font-semibold leading-tight">{c.label}</p>
            <p className="mt-1 text-2xl md:text-3xl font-bold tabular-nums leading-tight">{fmt(c.value)}</p>
            <p className={`text-[11px] md:text-xs leading-tight ${c.sub}`}>{c.hint}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
        {[...projects].map(([key, items]) => {
          const project = items[0].project;
          const title = project ? projectLabel(project) : parseProductLabel(items[0].name).label;
          return (
            <article key={key} aria-label={title} className="card !p-2.5 !rounded-2xl flex flex-col gap-2">
              <header className="flex items-center gap-2 px-1">
                <span className="w-3.5 h-3.5 rounded-full border border-black/20 shrink-0" style={{ backgroundColor: items[0].color || '#d6d3d1' }} />
                <h3 className="text-sm font-bold text-ink">{title}</h3>
                {project && <span className="hidden xl:inline text-xs text-stone-500">{project}</span>}
                <p className="ml-auto text-xs text-stone-600 whitespace-nowrap">พร้อมส่งรวม <b className="text-base text-ink tabular-nums">{fmt(total(items, 'unshipped_ready'))}</b></p>
              </header>
              <div className={`grid gap-1.5 flex-1 ${items.length >= 3 ? 'grid-cols-3' : items.length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                {items.map(p => {
                  const { num, label } = parseProductLabel(p.name);
                  const ready = Number(p.unshipped_ready) || 0;
                  return (
                    <div key={p.id} data-product={p.id} title={p.name} className="rounded-xl border border-stone-300 bg-white overflow-hidden flex flex-col text-center">
                      <div className="bg-stone-100 border-b border-stone-300 px-1 py-1">
                        <p className="text-[13px] font-semibold text-ink leading-snug">{label}{num && <span className="font-normal text-stone-500"> {num}</span>}</p>
                      </div>
                      <div className="px-1 py-1.5 flex-1">
                        <p className="text-[11px] text-stone-500 leading-none">พร้อมส่ง</p>
                        <p data-ready className={`text-2xl font-bold tabular-nums leading-tight ${readyTone(ready)}`}>{fmt(ready)}</p>
                      </div>
                      <dl className="border-t border-stone-200 bg-stone-50/70 px-2 py-1 text-[11px] leading-snug text-stone-600">
                        {([['ยังไม่ส่ง', p.unshipped], ['กับสมาชิก', p.with_members], ...(hasWaiting ? [['รอแจก', p.in_warehouse]] : [])] as [string, number][]).map(([k, v]) => (
                          <div key={k} className="flex flex-wrap justify-between gap-x-1">
                            <dt>{k}</dt><dd className="tabular-nums font-semibold text-ink">{fmt(v)}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
