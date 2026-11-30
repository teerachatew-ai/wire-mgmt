import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard, Users, Package, ArrowDownToLine,
  ArrowUpFromLine, RotateCcw, DollarSign,
  ScanLine, Settings, Menu, X, Layers, ChevronDown, Truck, FileText, LogOut, Boxes, Target, Scale, PackageCheck, ClipboardList, Wrench, History, Image as Images, Share2
} from 'lucide-react';
import { useAuth, canAccess } from '../auth';

// beta = เมนูทดลองใช้ (ขึ้นป้าย BETA)
type NavItem = { to: string; icon: any; label: string; short: string; beta?: boolean };
// title ว่าง = เมนูเดี่ยว ไม่มีหัวกลุ่ม
const navGroups: { title: string; items: NavItem[] }[] = [
  { title: '', items: [
    { to: '/',         icon: LayoutDashboard, label: 'ภาพรวม',            short: 'ภาพรวม' },
  ] },
  { title: 'สต๊อก', items: [
    { to: '/stock',    icon: Layers,          label: 'สต็อค & ตรวจสอบ',    short: 'สต็อค' },
    { to: '/stock-ledger', icon: ClipboardList, label: 'สต็อกสินค้า เข้า-ออก', short: 'สต็อกสินค้า' },
    { to: '/stock-adjustments', icon: Wrench,   label: 'ปรับยอดสต็อก',       short: 'ปรับยอด' },
  ] },
  { title: 'รับของ · เบิกงาน · รับคืน', items: [
    { to: '/receives', icon: ArrowDownToLine, label: 'รับของจากโรงงาน',    short: 'รับของ' },
    { to: '/issues',   icon: ArrowUpFromLine, label: 'เบิกงานให้สมาชิก',   short: 'เบิกงาน' },
    { to: '/returns',  icon: RotateCcw,       label: 'รับคืนงาน',          short: 'รับคืน' },
    { to: '/distribution-plan', icon: Share2, label: 'วางแผนแจกงาน',     short: 'แจกงาน', beta: true },
    { to: '/ng-album', icon: Images,          label: 'อัลบั้มงาน NG',       short: 'อัลบั้ม NG' },
    { to: '/ocr',      icon: ScanLine,        label: 'สแกนฟอร์ม (OCR)',    short: 'สแกน' },
  ] },
  { title: 'ส่งงานออกโรงงาน', items: [
    { to: '/shipments',icon: Truck,           label: 'ส่งงานออกโรงงาน',    short: 'ส่งออก' },
    { to: '/packing-plan', icon: PackageCheck, label: 'จัดลังส่งงาน',      short: 'จัดลัง' },
    { to: '/shipment-plan', icon: Target,     label: 'วางแผนการส่งงาน',    short: 'วางแผน' },
  ] },
  { title: 'ค่าแรง · การเงิน', items: [
    { to: '/payroll',  icon: DollarSign,      label: 'สรุปค่าแรง',         short: 'ค่าแรง' },
    { to: '/billing',  icon: FileText,        label: 'ใบแจ้งหนี้/วางบิล',  short: 'วางบิล' },
    { to: '/financial-statements', icon: Scale, label: 'งบการเงิน',        short: 'งบการเงิน' },
    { to: '/assets',   icon: Boxes,           label: 'สินทรัพย์/ลงทุน',     short: 'สินทรัพย์' },
  ] },
  { title: 'สมาชิก · ระบบ', items: [
    { to: '/members',  icon: Users,           label: 'สมาชิก',             short: 'สมาชิก' },
    { to: '/products', icon: Package,         label: 'ประเภทสินค้า',        short: 'สินค้า' },
    { to: '/audit-log', icon: History,        label: 'ประวัติการแก้ไข',     short: 'ประวัติ' },
    { to: '/settings', icon: Settings,        label: 'ตั้งค่าระบบ',         short: 'ตั้งค่า' },
  ] },
];
const nav: NavItem[] = navGroups.flatMap(g => g.items);

// กลุ่มเมนูที่พับไว้ — จำไว้ในเครื่องของผู้ใช้แต่ละคน
const CLOSED_KEY = 'wire_menu_closed';
function loadClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// Bottom nav shows these 5 (most used)
const bottomNav = ['/', '/issues', '/returns', '/shipments'];

export default function Layout({ children }: { children: React.ReactNode }) {
  const [sideOpen, setSideOpen] = useState(false);
  const loc = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  // กรองเมนูตามสิทธิ์ผู้ใช้
  const visibleNav = nav.filter(n => !user || canAccess(user.role, n.to));
  // เรียงปุ่มล่างตามลำดับใน bottomNav ไม่ขึ้นกับลำดับในเมนูกลุ่ม
  const bottomItems = bottomNav.map(to => visibleNav.find(n => n.to === to)).filter(Boolean) as NavItem[];

  // กลุ่มที่ผู้ใช้ไม่มีสิทธิ์สักเมนู ไม่ต้องแสดงหัวกลุ่ม
  const visibleGroups = navGroups
    .map(g => ({ ...g, items: g.items.filter(n => visibleNav.includes(n)) }))
    .filter(g => g.items.length > 0);
  const activeGroup = visibleGroups.find(g => g.items.some(n => n.to === loc.pathname));
  const railItems = activeGroup?.items || [];
  const [closed, setClosed] = useState<string[]>(loadClosed);
  const toggleGroup = (title: string) => {
    const next = closed.includes(title) ? closed.filter(t => t !== title) : [...closed, title];
    setClosed(next);
    try { localStorage.setItem(CLOSED_KEY, JSON.stringify(next)); } catch { /* จำไม่ได้ก็ใช้งานต่อได้ */ }
  };
  const renderGroups = (renderItem: (n: NavItem) => React.ReactNode) => visibleGroups.map(g => {
    const hasActive = g.items.some(n => n.to === loc.pathname);
    const open = !g.title || !closed.includes(g.title);
    return (
      <div key={g.title || 'top'} className={g.title ? 'border-t border-slate-700/70 mt-1 pt-1' : ''}>
        {g.title && (
          <button type="button" onClick={() => toggleGroup(g.title)} aria-expanded={open}
            className={`w-full flex items-center justify-between gap-2 px-5 py-2 text-left text-xs font-bold tracking-wide hover:text-white ${hasActive ? 'text-blue-300' : 'text-slate-400'}`}>
            <span>{g.title}</span>
            <ChevronDown size={14} className={`shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} />
          </button>
        )}
        {/* ตอนพับกลุ่ม ยังเห็นเมนูของหน้าที่เปิดอยู่ */}
        {(open ? g.items : g.items.filter(n => n.to === loc.pathname)).map(renderItem)}
      </div>
    );
  });

  return (
    <div className="flex h-screen">
      {/* ── DESKTOP: แถบดำด้านซ้าย = หน้าในกลุ่มที่เลือกจากแท็บบน (กลุ่มที่มีหน้าเดียวไม่ต้องแสดง) ── */}
      {railItems.length > 1 && (
        <aside className="hidden md:flex items-center pl-3 shrink-0">
          <nav aria-label="หน้าในกลุ่ม" className="flex flex-col gap-1 bg-ink text-white rounded-[2rem] p-2 shadow-xl max-h-[calc(100vh-2rem)] overflow-y-auto">
            {railItems.map(({ to, icon: Icon, short, label, beta }) => {
              const active = loc.pathname === to;
              return (
                <Link key={to} to={to} title={label} aria-label={label} aria-current={active ? 'page' : undefined}
                  className={`w-[76px] flex flex-col items-center gap-1 rounded-3xl px-1 py-2.5 transition-colors ${active ? 'bg-white text-ink font-semibold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`}>
                  <Icon size={22} />
                  <span className="text-xs leading-snug text-center">{short}</span>
                  {beta && <span className="rounded-full bg-mustard text-ink px-1.5 text-[9px] font-bold leading-[14px]">BETA</span>}
                </Link>
              );
            })}
          </nav>
        </aside>
      )}

      {/* ── MOBILE DRAWER OVERLAY ────────────────────────── */}
      {sideOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSideOpen(false)} />
          <aside className="absolute left-0 top-0 h-full w-72 bg-ink text-white flex flex-col z-50">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700">
              <div>
                <p className="text-xs text-slate-400">ระบบบริหารงานกลุ่ม</p>
                <p className="text-base font-bold text-white">จ้างเหมาตัดสายไฟ</p>
              </div>
              <button onClick={() => setSideOpen(false)} className="text-slate-400 p-2 rounded-lg hover:bg-slate-800">
                <X size={22} />
              </button>
            </div>
            <nav className="flex-1 py-2 overflow-y-auto">
              {renderGroups(({ to, icon: Icon, label, beta }) => {
                const active = loc.pathname === to;
                return (
                  <Link key={to} to={to} onClick={() => setSideOpen(false)}
                    className={`flex items-center gap-4 px-5 py-3.5 text-base transition-colors ${active ? 'bg-blue-600 text-white font-semibold' : 'text-slate-300 hover:bg-slate-800'}`}
                  >
                    <Icon size={22} className="shrink-0" />
                    <span>{label}</span>
                    {beta && <span className="ml-1 shrink-0 rounded-full bg-amber-400 text-amber-950 px-1.5 py-px text-[10px] font-bold tracking-wide leading-4" title="ทดลองใช้">BETA</span>}
                  </Link>
                );
              })}
            </nav>
            {user && (
              <div className="px-4 py-3 border-t border-slate-700 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs text-slate-400">เข้าสู่ระบบ</p>
                  <p className="text-sm font-semibold text-white truncate">{user.name}</p>
                </div>
                <button onClick={() => { setSideOpen(false); logout(); navigate('/'); }}
                  className="flex items-center gap-1.5 text-xs text-slate-300 bg-slate-800 px-2.5 py-1.5 rounded-lg shrink-0">
                  <LogOut size={14} /> ออก
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* ── MAIN CONTENT ─────────────────────────────────── */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile top bar */}
        <header className="md:hidden flex items-center gap-3 bg-ink text-white px-4 py-3 shrink-0 sticky top-0 z-30">
          <button onClick={() => setSideOpen(true)} className="p-2 rounded-lg hover:bg-slate-800 active:bg-slate-700">
            <Menu size={24} />
          </button>
          <div className="flex-1">
            <p className="text-sm font-bold text-white">
              {nav.find(n => n.to === loc.pathname)?.label || 'ระบบบริหารงาน'}
            </p>
          </div>
          <p className="text-xs text-slate-400">วิสาหกิจชุมชน</p>
        </header>

        {/* ── DESKTOP: แถบบน + แท็บกลุ่มเมนู ──────────── */}
        <header className="hidden md:block shrink-0 px-6 pt-4 pb-2">
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center w-10 h-10 rounded-2xl bg-ink text-white font-bold text-lg">ส</span>
            <div className="leading-tight">
              <p className="text-base font-bold text-ink">จ้างเหมาตัดสายไฟ</p>
              <p className="text-xs text-stone-500">ระบบบริหารงานกลุ่ม</p>
            </div>
            {user && (
              <div className="ml-auto flex items-center gap-2">
                <span className="text-sm font-semibold text-ink">{user.name}</span>
                <button onClick={() => { logout(); navigate('/'); }}
                  className="flex items-center gap-1.5 text-sm bg-white/90 border border-black/10 shadow-sm px-3.5 py-2 rounded-full hover:bg-white">
                  <LogOut size={14} /> ออก
                </button>
              </div>
            )}
          </div>
          <nav aria-label="กลุ่มเมนู" className="flex gap-1.5 mt-3 overflow-x-auto pb-1">
            {visibleGroups.map(g => {
              const active = g === activeGroup;
              return (
                <Link key={g.title || 'top'} to={g.items[0].to}
                  className={`whitespace-nowrap px-4 py-2 rounded-full text-[15px] transition-colors ${active ? 'bg-ink text-white font-semibold shadow' : 'text-stone-700 hover:bg-white/80'}`}>
                  {g.title || g.items[0].label}
                </Link>
              );
            })}
          </nav>
        </header>

        {/* Page content */}
        {/* id นี้ใช้ล็อกการเลื่อนตอนเปิดกล่อง pop-up (ดู utils/useScrollLock) — ตัวที่เลื่อนหน้าคือ main ไม่ใช่ window */}
        <main id="app-scroll" className="flex-1 overflow-y-auto pb-24 md:pb-0">
          {children}
        </main>

        {/* ── MOBILE BOTTOM NAV ─────────────────────────── */}
        <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur border-t border-gray-200 shadow-[0_-2px_12px_rgba(0,0,0,0.06)] safe-area-pb">
          <div className="flex px-1 py-1.5">
            {bottomItems.map(({ to, icon: Icon, short }) => {
              const active = loc.pathname === to;
              return (
                <Link key={to} to={to}
                  className="flex-1 flex flex-col items-center justify-center gap-1"
                >
                  <span className={`flex items-center justify-center w-full py-1 rounded-xl transition-colors ${active ? 'bg-blue-50' : ''}`}>
                    <Icon size={23} strokeWidth={active ? 2.5 : 1.8} className={active ? 'text-blue-600' : 'text-gray-500'} />
                  </span>
                  <span className={`text-[11px] leading-none ${active ? 'text-blue-600 font-semibold' : 'text-gray-500'}`}>{short}</span>
                </Link>
              );
            })}
            {/* More button */}
            <button
              onClick={() => setSideOpen(true)}
              className="flex-1 flex flex-col items-center justify-center gap-1"
            >
              <span className="flex items-center justify-center w-full py-1 rounded-xl">
                <Menu size={23} strokeWidth={1.8} className="text-gray-500" />
              </span>
              <span className="text-[11px] leading-none text-gray-500">เพิ่มเติม</span>
            </button>
          </div>
        </nav>
      </div>
    </div>
  );
}
