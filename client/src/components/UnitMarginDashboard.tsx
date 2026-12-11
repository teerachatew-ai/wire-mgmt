// แดชบอร์ดอัตรากำไรต่อชุด (หน้าประเภทงาน / สินค้า) — ตารางจัดอันดับ
// คิดต่อ "ชุด" = ทุกรุ่นในโครงการรวมกันอย่างละ 1 หน่วย — สูตรเดียวกับแถว "รวมต่อชุด" ในตาราง
// อัตรากำไร = (ราคาโรงงาน − ค่าจ้างสมาชิก) ÷ ราคาโรงงาน · ยังไม่หักค่าใช้จ่ายอื่นของกลุ่ม
const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const pct = (n: number) => `${n.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const cols = 'grid grid-cols-[minmax(6rem,1.2fr)_repeat(3,minmax(3.5rem,1fr))_minmax(9rem,3fr)] items-center gap-3 px-4';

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
  // แท่งยาวเทียบกับโครงการที่อัตรากำไรสูงสุด (ปัดขึ้นเป็นหลักสิบ)
  const scale = Math.max(10, Math.ceil(Math.max(...sets.map(s => Math.abs(s.margin))) / 10) * 10);

  return (
    <section className="card p-0 overflow-hidden">
      <h2 className="px-4 pt-3 pb-2 font-semibold text-gray-800">อัตรากำไรต่อชุด</h2>
      <div className="overflow-x-auto">
        <div className="min-w-[34rem]">
          <div className={`${cols} py-2 border-y bg-gray-50 text-xs text-gray-500`}>
            <span>โครงการ</span>
            <span className="text-right">ราคาโรงงาน</span>
            <span className="text-right">ค่าจ้าง</span>
            <span className="text-right">กำไร (บาท)</span>
            <span className="pl-3">อัตรากำไร</span>
          </div>
          {sets.map(s => (
            <div key={s.name} className={`${cols} py-3 border-b border-gray-100 text-sm tabular-nums`}>
              <span className="flex items-center gap-2 font-medium text-gray-800">
                {s.items[0]?.color && <span className="w-3 h-3 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: s.items[0].color }} />}
                {s.name}
              </span>
              <span className="text-right text-gray-800">{baht(s.factory)}</span>
              <span className="text-right text-gray-500">{baht(s.wage)}</span>
              <span className={`text-right font-semibold ${s.profit >= 0 ? 'text-green-700' : 'text-red-600'}`}>{baht(s.profit)}</span>
              <span className="flex items-center gap-3 pl-3">
                <span className="flex-1 h-2.5 rounded-full bg-gray-100 overflow-hidden">
                  <span className={`block h-full rounded-full ${s.profit >= 0 ? 'bg-green-600' : 'bg-red-500'}`}
                    style={{ width: `${(Math.abs(s.margin) / scale) * 100}%` }} />
                </span>
                <span className={`w-14 text-right font-bold ${s.profit >= 0 ? 'text-gray-800' : 'text-red-600'}`}>{pct(s.margin)}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <p className="px-4 py-2 text-xs text-gray-400">
        1 ชุด = ทุกรุ่นในโครงการอย่างละ 1 หน่วย · อัตรากำไร = กำไร ÷ ราคาโรงงาน (ก่อนหักค่าใช้จ่ายอื่นของกลุ่ม)
      </p>
    </section>
  );
}
