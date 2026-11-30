// หน้าแรกหลังเข้าระบบ — เมนูทั้งหมดเป็นช่องสี่เหลี่ยม แยกตามกลุ่มเดียวกับแถบเมนู (แสดงเฉพาะที่มีสิทธิ์)
import { Link } from 'react-router-dom';
import { navGroups, NavItem } from '../navGroups';
import { useAuth, canAccess } from '../auth';

function Tile({ item, tone }: { item: NavItem; tone: string }) {
  const Icon = item.icon;
  return (
    <Link to={item.to}
      className="relative aspect-square flex flex-col items-center justify-center gap-2 rounded-3xl bg-white/90 border border-black/5 shadow-sm p-2 text-center transition hover:-translate-y-0.5 hover:shadow-lg hover:bg-white active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
      <span className={`flex items-center justify-center w-12 h-12 sm:w-14 sm:h-14 rounded-2xl ${tone}`}>
        <Icon size={26} />
      </span>
      <span className="text-[13px] sm:text-sm font-semibold text-ink leading-snug">{item.label}</span>
      {item.beta && <span className="absolute top-2 right-2 rounded-full bg-mustard text-ink px-1.5 text-[9px] font-bold leading-[15px]">BETA</span>}
    </Link>
  );
}

export default function HomeMenu() {
  const { user } = useAuth();
  const allowed = (n: NavItem) => !user || canAccess(user.role, n.to);
  const groups = navGroups
    .map(g => ({ ...g, items: g.items.filter(n => n.to !== '/' && allowed(n)) }))
    .filter(g => g.items.length > 0);
  // เมนูเดี่ยว (ไม่มีหัวกลุ่ม เช่น ภาพรวม) แสดงเป็นการ์ดใหญ่ด้านบน
  const singles = groups.filter(g => !g.title).flatMap(g => g.items);

  return (
    <div className="p-4 md:p-6 space-y-5">
      <div>
        <p className="text-sm text-stone-500">วิสาหกิจชุมชนตัดสายไฟ{user ? ` · สวัสดี ${user.name}` : ''}</p>
        <h1 className="text-3xl md:text-[40px] leading-tight font-bold text-ink mt-0.5">เมนูหลัก</h1>
      </div>

      {singles.map(({ to, icon: Icon, label }) => (
        <Link key={to} to={to}
          className="flex items-center gap-4 rounded-3xl bg-ink text-white p-4 md:p-5 shadow-lg transition hover:-translate-y-0.5 hover:shadow-xl active:scale-[0.99]">
          <span className="flex items-center justify-center w-12 h-12 rounded-2xl bg-white/15"><Icon size={26} /></span>
          <span className="text-lg font-bold">{label}</span>
          <span aria-hidden className="ml-auto text-2xl text-white/60">→</span>
        </Link>
      ))}

      {/* จอกว้างวางกลุ่มเมนูสองคอลัมน์ ช่องจะได้ไม่ใหญ่เกินและเลื่อนน้อยลง */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        {groups.filter(g => g.title).map(g => (
          <section key={g.title} aria-label={g.title}>
            <h2 className="text-sm font-bold text-stone-600 mb-2">{g.title}</h2>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
              {g.items.map(item => <Tile key={item.to} item={item} tone={g.tone} />)}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
