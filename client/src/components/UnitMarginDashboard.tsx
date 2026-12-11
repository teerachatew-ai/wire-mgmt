// แดชบอร์ดอัตรากำไรต่อชุด (หน้าประเภทงาน / สินค้า) — วงแหวนรายโครงการ (อยู่เหนือตารางสินค้า)
// คิดต่อ "ชุด" = ทุกรุ่นในโครงการรวมกันอย่างละ 1 หน่วย — สูตรเดียวกับแถว "รวมต่อชุด" ในตาราง
// อัตรากำไร = (ราคาโรงงาน − ค่าจ้างสมาชิก) ÷ ราคาโรงงาน · ยังไม่หักค่าใช้จ่ายอื่นของกลุ่ม
const baht = (n: number) => n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const pct = (n: number) => `${n.toLocaleString('th-TH', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// วงแหวน: ส่วนสีเขียว = สัดส่วนกำไรในราคาโรงงาน (ขาดทุน = สีแดง)
function Ring({ margin }: { margin: number }) {
  const r = 44, len = 2 * Math.PI * r;
  return (
    <svg width="112" height="112" viewBox="0 0 112 112" role="img" aria-label={`อัตรากำไร ${pct(margin)}`}>
      <circle cx="56" cy="56" r={r} fill="none" strokeWidth="11" className="stroke-gray-100" />
      <circle cx="56" cy="56" r={r} fill="none" strokeWidth="11" strokeLinecap="round" transform="rotate(-90 56 56)"
        className={margin >= 0 ? 'stroke-green-600' : 'stroke-red-500'}
        strokeDasharray={`${len * Math.min(Math.abs(margin), 100) / 100} ${len}`} />
      <text x="56" y="63" textAnchor="middle" className={`text-xl font-bold ${margin >= 0 ? 'fill-gray-800' : 'fill-red-600'}`}>{pct(margin)}</text>
    </svg>
  );
}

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
  return (
    <section className="card p-0 overflow-hidden">
      <h2 className="px-4 pt-3 pb-2 font-semibold text-gray-800">อัตรากำไรต่อชุด</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-4 pb-4">
        {sets.map(s => (
          <div key={s.name} className="rounded-lg border border-gray-200 py-3 flex flex-col items-center">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-800">
              {s.items[0]?.color && <span className="w-3 h-3 rounded-full border border-gray-300" style={{ backgroundColor: s.items[0].color }} />}
              {s.name}
            </div>
            <div className="my-2"><Ring margin={s.margin} /></div>
            <div className="text-sm text-gray-600 tabular-nums">{s.profit >= 0 ? 'กำไร' : 'ขาดทุน'} {baht(Math.abs(s.profit))} บาท</div>
            <div className="text-xs text-gray-400 tabular-nums">จากราคา {baht(s.factory)}</div>
          </div>
        ))}
      </div>
      <p className="px-4 py-2 text-xs text-gray-400">
        1 ชุด = ทุกรุ่นในโครงการอย่างละ 1 หน่วย · อัตรากำไร = กำไร ÷ ราคาโรงงาน (ก่อนหักค่าใช้จ่ายอื่นของกลุ่ม)
      </p>
    </section>
  );
}
