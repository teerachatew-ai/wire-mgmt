import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Members from './pages/Members';
import Products from './pages/Products';
import Receives from './pages/Receives';
import IssueReturn from './pages/IssueReturn';
import HomeMenu from './pages/Home';
import Payroll from './pages/Payroll';
import Billing from './pages/Billing';
import ManagerComp from './pages/ManagerComp';
import FinanceSimulate from './pages/FinanceSimulate';
import OCR from './pages/OCR';
import SettingsPage from './pages/SettingsPage';
import StockFlow from './pages/StockFlow';
import StockLedger from './pages/StockLedger';
import StockAdjustments from './pages/StockAdjustments';
import Shipments from './pages/Shipments';
import ShipmentPlan from './pages/ShipmentPlan';
import PackingPlan from './pages/PackingPlan';
import FormPrint from './pages/FormPrint';
import PdpaConsent from './pages/PdpaConsent';
import MemberPortal from './pages/MemberPortal';
import Login from './pages/Login';
import Assets from './pages/Assets';
import FinancialStatements from './pages/FinancialStatements';
import DistributionPlan from './pages/DistributionPlan';
import AuditLog from './pages/AuditLog';
import NgAlbum from './pages/NgAlbum';
import { AuthProvider, useAuth, canAccess, homePath } from './auth';

/* เข้าเว็บใหม่ (เปิดลิงก์/บุ๊กมาร์ก/พิมพ์ที่อยู่) ให้เริ่มที่หน้าเมนูหลัก · กดรีเฟรชหรือย้อนกลับ = ค้างที่หน้าเดิม
   ยกเว้น: หน้าพิมพ์ / PDPA / พอร์ทัลสมาชิก / ลิงก์อัลบั้ม NG ที่ส่งในกลุ่ม LINE — เปิดตามลิงก์เสมอ */
function startAtHome() {
  const path = window.location.pathname;
  if (path === '/' || path === '/print' || path === '/pdpa' || path === '/ng-album' || path.startsWith('/portal/')) return;
  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav && nav.type !== 'navigate') return;   // reload / back_forward
  window.history.replaceState(null, '', '/');
}
startAtHome();   // ต้องรันก่อน BrowserRouter อ่านที่อยู่หน้า

// จำกัดสิทธิ์ตาม role — ถ้าเข้าไม่ได้ ส่งกลับหน้าแรกของ role นั้น
function Guard({ path, children }: { path: string; children: JSX.Element }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/" replace />;
  if (!canAccess(user.role, path)) return <Navigate to={homePath(user.role)} replace />;
  return children;
}

function AppRoutes() {
  const { user } = useAuth();
  if (!user) return <Login />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Guard path="/"><HomeMenu /></Guard>} />
        <Route path="/dashboard" element={<Guard path="/dashboard"><Dashboard /></Guard>} />
        <Route path="/members" element={<Guard path="/members"><Members /></Guard>} />
        <Route path="/products" element={<Guard path="/products"><Products /></Guard>} />
        <Route path="/receives" element={<Guard path="/receives"><Receives /></Guard>} />
        <Route path="/issues" element={<Guard path="/issues"><IssueReturn /></Guard>} />
        {/* หน้ารับคืนเดิมรวมอยู่ในหน้าเบิก-คืนแล้ว — ลิงก์เก่ายังใช้ได้ */}
        <Route path="/returns" element={<Navigate to="/issues?tab=returns" replace />} />
        <Route path="/stock" element={<Guard path="/stock"><StockFlow /></Guard>} />
        <Route path="/stock-ledger" element={<Guard path="/stock-ledger"><StockLedger /></Guard>} />
        <Route path="/stock-adjustments" element={<Guard path="/stock-adjustments"><StockAdjustments /></Guard>} />
        <Route path="/ng-album" element={<Guard path="/ng-album"><NgAlbum /></Guard>} />
        <Route path="/shipments" element={<Guard path="/shipments"><Shipments /></Guard>} />
        <Route path="/packing-plan" element={<Guard path="/packing-plan"><PackingPlan /></Guard>} />
        <Route path="/shipment-plan" element={<Guard path="/shipment-plan"><ShipmentPlan /></Guard>} />
        <Route path="/payroll" element={<Guard path="/payroll"><Payroll /></Guard>} />
        <Route path="/distribution-plan" element={<Guard path="/distribution-plan"><DistributionPlan /></Guard>} />
        <Route path="/financial-statements" element={<Guard path="/financial-statements"><FinancialStatements /></Guard>} />
        <Route path="/assets" element={<Guard path="/assets"><Assets /></Guard>} />
        <Route path="/finance-simulate" element={<Guard path="/finance-simulate"><FinanceSimulate /></Guard>} />
        <Route path="/manager-comp" element={<Guard path="/manager-comp"><ManagerComp /></Guard>} />
        <Route path="/billing" element={<Guard path="/billing"><Billing /></Guard>} />
        <Route path="/ocr" element={<Guard path="/ocr"><OCR /></Guard>} />
        <Route path="/audit-log" element={<Guard path="/audit-log"><AuditLog /></Guard>} />
        <Route path="/settings" element={<Guard path="/settings"><SettingsPage /></Guard>} />
        <Route path="*" element={<Navigate to={homePath(user.role)} replace />} />
      </Routes>
    </Layout>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          {/* print page — no layout/auth wrapper */}
          <Route path="/print" element={<FormPrint />} />
          <Route path="/pdpa" element={<PdpaConsent />} />
          {/* พอร์ทัลส่วนตัวสมาชิก — เข้าด้วยลิงก์/QR โทเคน ไม่ต้อง login ไม่มีเมนู/แถบด้านข้าง */}
          <Route path="/portal/:token" element={<MemberPortal />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
