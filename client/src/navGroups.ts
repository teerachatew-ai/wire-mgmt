// รายการเมนูของระบบ แยกตามกลุ่ม — ใช้ร่วมกันทั้งแถบเมนู (Layout) และหน้าแรก (Home)
import {
  Home, LayoutDashboard, Users, Package, ArrowDownToLine, ArrowLeftRight,
  DollarSign, ScanLine, Settings, Layers, Truck, FileText, Boxes, Target, Scale, PackageCheck, ClipboardList, Wrench, History,
  Image as Images, Share2, Crown, Calculator,
} from 'lucide-react';

// beta = เมนูทดลองใช้ (ขึ้นป้าย BETA)
export type NavItem = { to: string; icon: any; label: string; short: string; beta?: boolean };
// title ว่าง = เมนูเดี่ยว ไม่มีหัวกลุ่ม · tone = สีวงไอคอนของกลุ่มบนหน้าแรก
export type NavGroup = { title: string; tone: string; items: NavItem[] };

export const navGroups: NavGroup[] = [
  { title: '', tone: 'bg-ink text-white', items: [
    { to: '/',          icon: Home,            label: 'หน้าแรก',            short: 'หน้าแรก' },
  ] },
  { title: '', tone: 'bg-ink text-white', items: [
    { to: '/dashboard', icon: LayoutDashboard, label: 'ภาพรวม',            short: 'ภาพรวม' },
    { to: '/finance-simulate', icon: Calculator, label: 'Simulate การเงิน', short: 'Simulate' },
  ] },
  { title: 'สต๊อก', tone: 'bg-forest text-white', items: [
    { to: '/stock',    icon: Layers,          label: 'สต็อค & ตรวจสอบ',    short: 'สต็อค' },
    { to: '/stock-ledger', icon: ClipboardList, label: 'สต็อกสินค้า เข้า-ออก', short: 'สต็อกสินค้า' },
    { to: '/stock-adjustments', icon: Wrench,   label: 'ปรับยอดสต็อก',       short: 'ปรับยอด' },
  ] },
  { title: 'รับของ · เบิก-คืนงาน', tone: 'bg-mustard text-ink', items: [
    { to: '/receives', icon: ArrowDownToLine, label: 'รับของจากโรงงาน',    short: 'รับของ' },
    { to: '/issues',   icon: ArrowLeftRight,  label: 'เบิก-คืนงานของสมาชิก', short: 'เบิก-คืน' },
    { to: '/distribution-plan', icon: Share2, label: 'วางแผนแจกงาน',     short: 'แจกงาน', beta: true },
    { to: '/ng-album', icon: Images,          label: 'อัลบั้มงาน NG',       short: 'อัลบั้ม NG' },
    { to: '/ocr',      icon: ScanLine,        label: 'สแกนฟอร์ม (OCR)',    short: 'สแกน' },
  ] },
  { title: 'ส่งงานออกโรงงาน', tone: 'bg-rust text-white', items: [
    { to: '/shipments',icon: Truck,           label: 'ส่งงานออกโรงงาน',    short: 'ส่งออก' },
    { to: '/packing-plan', icon: PackageCheck, label: 'จัดลังส่งงาน',      short: 'จัดลัง' },
    { to: '/shipment-plan', icon: Target,     label: 'วางแผนการส่งงาน',    short: 'วางแผน' },
  ] },
  { title: 'ค่าแรง · การเงิน', tone: 'bg-forest text-white', items: [
    { to: '/payroll',  icon: DollarSign,      label: 'สรุปค่าแรง',         short: 'ค่าแรง' },
    { to: '/manager-comp', icon: Crown,      label: 'ค่าตอบแทนผู้บริหาร',  short: 'ผู้บริหาร' },
    { to: '/billing',  icon: FileText,        label: 'ใบแจ้งหนี้/วางบิล',  short: 'วางบิล' },
    { to: '/financial-statements', icon: Scale, label: 'งบการเงิน',        short: 'งบการเงิน' },
    { to: '/assets',   icon: Boxes,           label: 'สินทรัพย์/ลงทุน',     short: 'สินทรัพย์' },
  ] },
  { title: 'สมาชิก · ระบบ', tone: 'bg-ink text-white', items: [
    { to: '/members',  icon: Users,           label: 'สมาชิก',             short: 'สมาชิก' },
    { to: '/products', icon: Package,         label: 'ประเภทสินค้า',        short: 'สินค้า' },
    { to: '/audit-log', icon: History,        label: 'ประวัติการแก้ไข',     short: 'ประวัติ' },
    { to: '/settings', icon: Settings,        label: 'ตั้งค่าระบบ',         short: 'ตั้งค่า' },
  ] },
];
