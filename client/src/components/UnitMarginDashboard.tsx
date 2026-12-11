// แดชบอร์ดอัตรากำไรต่อชุด (หน้าประเภทงาน / สินค้า)
// คิดต่อ "ชุด" = ทุกรุ่นในโครงการรวมกันอย่างละ 1 หน่วย — สูตรเดียวกับแถว "รวมต่อชุด" ในตาราง
// อัตรากำไร = (ราคาโรงงาน − ค่าจ้างสมาชิก) ÷ ราคาโรงงาน · ยังไม่หักค่าใช้จ่ายอื่นของกลุ่ม
const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const pct = (n: number) => `${n.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

export default function UnitMarginDashboard({ groups }: { groups: { name: string; items: any[] }[] }) {
  const sets = groups.map(g => {
    const items = g.items.filter(p => p.active);
    const factory = items.reduce((s, p) => s + (Number(p.factory_price) || 0), 0);
    const wage = items.reduce((s, p) => s + (Number(p.wage_per_unit) || 0), 0);
    const profit = factory - wage;
    return { name: g.name, items, factory, wage, profit, margin: factory > 0 ? (profit / factory) * 100 : 0 };
  }).filter(s => s.items.length > 0 && s.factory > 0)   // ไม่มีราคาโรงงาน = คิดอัตรากำไรไม่ได้
    .sort((a, b) => b.margin - a.margin);

  if (sets.length === 0) return null;
  const maxFactory = Math.max(...sets.map(s => Math.max(s.factory, s.wage)));

  return (
    <section className="card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h2 className="font-semibold text-gray-800">อัตรากำไรต่อชุด</h2>
        <div className="flex items-center gap-4 text-xs text-gray-500">
          <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-amber-400" />ค่าจ้างสมาชิก</span>
          <span className="inline-flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm bg-green-600" />กำไรกลุ่ม</span>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {sets.map(s => (
          <div key={s.name} className="rounded-lg border border-gray-200 p-3">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-700">
              {s.items[0]?.color && <span className="w-3 h-3 rounded-full border border-gray-300" style={{ backgroundColor: s.items[0].color }} />}
              {s.name}
            </div>
            <div className={`mt-1 text-3xl font-bold tabular-nums ${s.profit >= 0 ? 'text-green-700' : 'text-red-600'}`}>{pct(s.margin)}</div>
            <div className="text-sm text-gray-600 tabular-nums">กำไร {baht(s.profit)} บาท/ชุด</div>
            <div className="text-xs text-gray-400">{s.items.length} รุ่นต่อชุด</div>
          </div>
        ))}
      </div>

      {/* แท่งยาวตามราคาโรงงานต่อชุด แบ่งเป็นค่าจ้าง + กำไร — เทียบข้ามโครงการได้ */}
      <div className="space-y-3">
        {sets.map(s => (
          <div key={s.name} className="grid grid-cols-[4.5rem_1fr] sm:grid-cols-[5.5rem_1fr] items-center gap-3">
            <span className="text-sm font-medium text-gray-700">{s.name}</span>
            <div>
              <div className="flex h-6 gap-0.5" style={{ width: `${(Math.max(s.factory, s.wage) / maxFactory) * 100}%` }}>
                <div className="bg-amber-400 rounded-sm" style={{ flexGrow: Math.min(s.wage, s.factory), flexBasis: 0 }} />
                {s.profit !== 0 && (
                  <div className={`rounded-sm ${s.profit > 0 ? 'bg-green-600' : 'bg-red-500'}`} style={{ flexGrow: Math.abs(s.profit), flexBasis: 0 }} />
                )}
              </div>
              <div className="mt-0.5 text-xs text-gray-500 tabular-nums">
                ราคาโรงงาน {baht(s.factory)} = ค่าจ้าง {baht(s.wage)} {s.profit >= 0 ? '+ กำไร' : '− ขาดทุน'} {baht(Math.abs(s.profit))} บาท
              </div>
            </div>
          </div>
        ))}
      </div>

      <p className="mt-3 text-xs text-gray-400">
        อัตรากำไร = กำไร ÷ ราคาโรงงาน · 1 ชุด = ทุกรุ่นในโครงการอย่างละ 1 หน่วย · เป็นกำไรก่อนหักค่าใช้จ่ายอื่นของกลุ่ม
      </p>
    </section>
  );
}
