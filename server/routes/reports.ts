import { Router } from 'express';
import { prepare } from '../db';
import { computePayCycle, loadCutoffConfig, computeCutoff, payCycleWindow, nextMonth, prevMonth, todayThai, monthCutoffRange } from '../payCycle';
import { STOCK_CUTOFF, CARRY_BASELINE } from '../stockConfig';
import { varianceByProduct, lotVariances, lotKey, computeLots } from '../receivedActual';
import { loadWagePolicy, WAGE_SQL, wageParams, returnWage, computePenalties, sumPenalties, deductionLines, NG_PAID_SQL, EXTRA_PAID_SQL, extraPaidQty } from '../wagePolicy';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { firstQtySql } from '../issueHistory';

const router = Router();

// Windows ใช้ "python", Linux (cloud) ใช้ "python3"
const PYTHON = process.platform === 'win32' ? 'python' : 'python3';

/* จำนวนที่โรงงาน "จ่ายเงินจริง" ต่อรายการส่ง = ยอดรับจริง (หรือที่ส่ง) − NG ที่โรงงานแจ้ง × อัตราหัก NG
   สูตรเดียวกับใบวางบิล/ใบแจ้งหนี้ (หน้าวางบิล billQty) — ต้องส่งพารามิเตอร์ billNgRate() 1 ตัว
   ใช้กับยอด "เงิน" (รายรับ) เท่านั้น · ยอดจำนวนส่งออกในสต็อก/ค่าแรงยังใช้ยอดรับจริงเต็มเหมือนเดิม */
const PAID_QTY_SQL = `MAX(0, COALESCE(si.received_qty, si.good_qty) - COALESCE(si.bill_ng_qty, 0) * ?)`;
function billNgRate(): number {
  const v = parseFloat((prepare(`SELECT value FROM settings WHERE key = 'bill_ng_rate'`).get() as any)?.value ?? '100');
  return (isFinite(v) ? v : 100) / 100;
}

// รายได้จาก Amphenol ของเดือน (ยอดที่โรงงานจ่ายจริง หลังหักงาน NG × ราคาโรงงาน) — อิงเดือนปฏิทิน (วันที่ส่งของ)
// ต้องตรงกับใบแจ้งหนี้/ใบวางบิลเป๊ะ (ทั้งสองใช้ shipped_at เดือนปฏิทินเดียวกัน) — ห้ามเปลี่ยนไปอิงรอบ cut-off ของค่าแรง
function monthRevenueOf(month: string): number {
  return (prepare(`SELECT COALESCE(SUM(${PAID_QTY_SQL} * p.factory_price),0) v
    FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id JOIN products p ON si.product_id=p.id
    WHERE s.shipped_at LIKE ?`).get(billNgRate(), `${month}%`) as any).v || 0;
}
/* ค่าใช้จ่ายประจำของเดือน (recurring_expenses ที่มีผลในเดือนนั้น)
   fixed = บาท/เดือน · percent = % ของรายได้เดือนนั้น (monthRevenueOf — หลังหักงาน NG แล้ว) */
function recurringExpenseLines(month: string): { id: number; name: string; kind: string; value: number; description: string; amount: number }[] {
  const items = prepare(`SELECT * FROM recurring_expenses WHERE active = 1 AND start_month <= ?
    AND (end_month IS NULL OR end_month = '' OR end_month >= ?) ORDER BY id`).all(month, month) as any[];
  if (items.length === 0) return [];
  const rev = items.some(i => i.kind === 'percent') ? monthRevenueOf(month) : 0;
  return items.map(i => {
    const value = Number(i.value) || 0;
    const amount = i.kind === 'percent' ? rev * value / 100 : value;
    return { id: i.id, name: i.name, kind: i.kind, value, amount,
      description: `ค่าใช้จ่ายประจำ: ${i.name}${i.kind === 'percent' ? ` (${value}% ของรายได้)` : ''}` };
  });
}
const recurringTotalOf = (month: string) => recurringExpenseLines(month).reduce((s, l) => s + l.amount, 0);
// รวมสะสม — ไล่ทุกเดือนปฏิทินตั้งแต่เดือนเริ่มของรายการแรกจนถึงเดือนปัจจุบัน (ค่าเช่า ฯลฯ เกิดทุกเดือนแม้ไม่มีการส่งงาน)
function recurringTotalAll(): number {
  const cur = todayThai().slice(0, 7);
  const first = (prepare(`SELECT MIN(start_month) m FROM recurring_expenses WHERE active = 1`).get() as any)?.m;
  if (!first || !/^\d{4}-\d{2}$/.test(first)) return 0;
  let t = 0;
  for (let m = first; m <= cur; m = nextMonth(m)) t += recurringTotalOf(m);
  return t;
}

// ค่าตอบแทนผู้บริหารของเดือน — ถ้ากำหนดเองใน manager_month ใช้ค่านั้น มิฉะนั้นคิดอัตโนมัติ
// ค่าที่กำหนดเองตีความตาม compensation_type ของผู้บริหารคนนั้นเสมอ:
//   - แบบ % ของรายรับ (percent)  -> ค่าที่กรอกใน manager_month.amount คือ "% ที่ต่างไปเฉพาะเดือนนี้" (คิดจากรายรับเดือนนี้ใหม่)
//   - แบบจำนวนคงที่ (fixed)      -> ค่าที่กรอกคือจำนวนบาทคงที่เฉพาะเดือนนี้ (เหมือนเดิม)
function managerCompForMonth(month: string): any[] {
  const rev = monthRevenueOf(month);
  const managers = prepare(`SELECT * FROM managers WHERE active = 1 ORDER BY sort_order, id`).all() as any[];
  const ov = Object.fromEntries((prepare(`SELECT manager_id, amount FROM manager_month WHERE month = ?`).all(month) as any[]).map((r: any) => [r.manager_id, r.amount]));
  return managers.map((mg: any) => {
    const auto = mg.compensation_type === 'percent' ? rev * (mg.amount / 100) : mg.amount;
    const overridden = ov[mg.id] !== undefined;
    const overrideRaw = ov[mg.id];
    const computed = overridden
      ? (mg.compensation_type === 'percent' ? rev * (overrideRaw / 100) : overrideRaw)
      : auto;
    return { ...mg, auto, computed, overridden, override_value: overridden ? overrideRaw : null };
  });
}

// ค่าใช้จ่ายคงที่รายเดือน (ค่าตอบแทนผู้บริหาร + ค่าบริหารจัดการทั่วไป ตามที่ตั้งไว้ในหน้าภาพรวม/ตั้งค่า)
// ใช้ยอดขายที่เกิดขึ้นจริง ณ ตอนนี้เป็นฐาน (สำหรับผู้บริหารแบบ %) — เป็นค่าประมาณ ณ ปัจจุบัน ไม่ได้ปรับพลวัตตามยอดขายที่จะเพิ่มในอนาคต
function monthlyOverhead(month: string): { manager_comp: number; manager_comp_auto: number; manager_comp_extra: number; general_expenses: number; total: number } {
  // รายการ "เพิ่มเองรายเดือน" ที่จ่ายให้บุคคล (ผู้บริหาร/สมาชิก) — นับรวมในค่าตอบแทนผู้บริหาร ไม่ใช่ค่าบริหารจัดการ
  const expToComp = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE month = ? AND paid_to_type IN ('member','manager')`).get(month) as any).v;
  const generalExpenses = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE month = ? AND (paid_to_type IS NULL OR paid_to_type='general')`).get(month) as any).v
    + recurringTotalOf(month);   // รวมค่าใช้จ่ายประจำ
  const managerCompBase = managerCompForMonth(month).reduce((s: number, mg: any) => s + (mg.computed || 0), 0);
  const manager_comp = managerCompBase + expToComp;
  return { manager_comp, manager_comp_auto: managerCompBase, manager_comp_extra: expToComp, general_expenses: generalExpenses, total: manager_comp + generalExpenses };
}

// มูลค่าค่าแรงประมาณการของงานที่เบิกไปสมาชิกแล้ว แต่ยังตัด/คืนไม่ครบ (ถ้าคืนครบทั้งหมดจะได้ค่าแรงเพิ่มอีกเท่านี้)
function outstandingWageValue(): number {
  const rows = prepare(`
    SELECT p.wage_per_unit as wage,
      COALESCE(SUM(i.quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0)), 0) as with_members
    FROM issues i JOIN products p ON i.product_id = p.id
    WHERE i.status != 'closed' AND p.active = 1
    GROUP BY p.id
  `).all() as any[];
  return rows.reduce((s: number, r: any) => s + (r.with_members || 0) * (r.wage || 0), 0);
}

// ค่าแรงสมาชิกรวมตาม "รอบจ่าย" (pay_cycle) — ตรงกับหน้าสรุปค่าแรง (หักค่าปรับ NG ตามกติกาของรอบนั้น + ปัดขึ้นเต็มบาทต่อคน)
function payCycleWage(cycle: string | null): number {
  return payCycleBreakdown(cycle).net;
}
// ค่าแรงรอบจ่ายแยกส่วน: ค่าแรงตัดก่อนหักค่าปรับ (gross) · ค่าปรับ NG (penalty) · ค่าแรงสุทธิ (net = Σ ปัดขึ้นเต็มบาทต่อคน)
// round = net − (gross − penalty) = ส่วนที่เพิ่มจากการปัดเศษขึ้นต่อคน
function payCycleBreakdown(cycle: string | null): { gross: number; penalty: number; net: number; round: number } {
  const pol = loadWagePolicy();
  const rows = prepare(`
    SELECT m.id, COALESCE(SUM(${WAGE_SQL}), 0) as gross
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    ${cycle ? 'WHERE r.pay_cycle = ?' : ''}
    GROUP BY m.id
  `).all(...wageParams(pol), ...(cycle ? [cycle] : [])) as any[];
  const pen = sumPenalties(computePenalties(pol, { cycle }), r => r.member_id);
  let gross = 0, penalty = 0, net = 0;
  for (const r of rows) {
    const g = r.gross || 0, p = pen.get(r.id) || 0;
    gross += g; penalty += p; net += Math.ceil(g - p);
  }
  return { gross, penalty, net, round: net - (gross - penalty) };
}

router.get('/dashboard', (_req, res) => {
  const stock = prepare(`
    SELECT p.id, p.name, p.unit, p.code,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id),0) as total_received,
      COALESCE((SELECT SUM(quantity) FROM issues WHERE product_id = p.id),0) as total_issued,
      COALESCE((SELECT SUM(i2.quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i2.id),0))
        FROM issues i2 WHERE i2.product_id = p.id AND i2.status != 'closed'),0) as with_members,
      COALESCE((SELECT SUM(si.good_qty+si.defect_qty) FROM shipment_items si WHERE si.product_id = p.id),0) as total_shipped
    FROM products p WHERE p.active = 1
  `).all();

  const today = new Date().toISOString().split('T')[0];
  const overdue = prepare(`SELECT COUNT(*) as cnt FROM issues WHERE status != 'closed' AND due_date < ?`).get(today) as any;
  const pending_issues = prepare(`SELECT COUNT(*) as cnt FROM issues WHERE status != 'closed'`).get() as any;
  const thisMonth = new Date().toISOString().substring(0, 7);
  const defect = prepare(`SELECT COALESCE(SUM(r.defect_qty),0) as d, COALESCE(SUM(r.good_qty+r.defect_qty),0) as t FROM returns r WHERE r.returned_at LIKE ?`).get(`${thisMonth}%`) as any;
  const members_with_work = prepare(`SELECT COUNT(DISTINCT member_id) as cnt FROM issues WHERE status != 'closed'`).get() as any;

  res.json({
    stock,
    overdue_count: overdue.cnt,
    pending_issues_count: pending_issues.cnt,
    defect_pct: defect.t > 0 ? ((defect.d / defect.t) * 100).toFixed(1) : '0.0',
    members_with_work: members_with_work.cnt
  });
});

// ── Performance dashboard: รายรับจาก Amphenol, ค่าแรง, กำไร, คุณภาพ ──────────
router.get('/performance', (req, res) => {
  const thisMonth = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month))
    ? req.query.month
    : new Date().toISOString().substring(0, 7);
  const mk = `${thisMonth}%`;
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));
  const defectWagePct = parseFloat(cfg.defect_wage_percent || '0') / 100;
  const withholdingTaxPct = parseFloat(cfg.withholding_tax_percent || '3');

  // Per-product money performance — รายรับอิงเดือนปฏิทิน (วันส่งของ) ให้ตรงกับใบแจ้งหนี้/ใบวางบิลเป๊ะ
  const ngRateNow = billNgRate();
  const products = prepare(`
    SELECT p.id, p.code, p.name, p.unit, p.color, p.project, p.factory_price, p.wage_per_unit,
      COALESCE((SELECT SUM(si.good_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id),0) as shipped_good_all,
      COALESCE((SELECT SUM(si.good_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at LIKE ?),0) as shipped_good_month,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id),0) as recv_good_all,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at LIKE ?),0) as recv_good_month,
      COALESCE((SELECT SUM(${PAID_QTY_SQL}) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id),0) as paid_good_all,
      COALESCE((SELECT SUM(${PAID_QTY_SQL}) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at LIKE ?),0) as paid_good_month,
      COALESCE((SELECT SUM(COALESCE(si.bill_ng_qty, 0)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at LIKE ?),0) as bill_ng_month,
      COALESCE((SELECT SUM(COALESCE(si.bill_ng_qty, 0)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id),0) as bill_ng_all,
      COALESCE((SELECT SUM(r.good_qty + r.ng_factory) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id),0) as ret_good_all,
      COALESCE((SELECT SUM(r.good_qty + r.ng_factory) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.returned_at LIKE ?),0) as ret_good_month,
      COALESCE((SELECT SUM(r.ng_cut) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.returned_at LIKE ?),0) as ret_defect_month,
      COALESCE((SELECT SUM(r.ng_cut) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id),0) as ret_ngcut_all,
      COALESCE((SELECT SUM(i.quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0))
        FROM issues i WHERE i.product_id=p.id AND i.status!='closed'),0) as with_members
    FROM products p WHERE p.active=1
  `).all(mk, mk, ngRateNow, ngRateNow, mk, mk, mk, mk) as any[];   // ลำดับ: shipped_m, recv_m, paid_all(rate), paid_m(rate, mk), ng_m(mk), ret_good_m, ret_defect_m

  const rows = products.map((p: any) => {
    // รายรับ = ยอดที่โรงงานจ่ายจริง (รับจริง − NG ที่โรงงานแจ้ง × อัตราหัก) ให้ตรงกับใบแจ้งหนี้/ใบวางบิล
    const revenue_all   = p.paid_good_all * p.factory_price;
    const revenue_month = p.paid_good_month * p.factory_price;
    // ค่าจ้างตัดในภาพรวม คิดจาก "งานที่ส่งออก" (shipped × ค่าจ้าง/หน่วย) — เห็นกำไรขั้นต้นได้แม้ยังไม่บันทึกเบิก/รับคืน
    const wage_all      = p.shipped_good_all * p.wage_per_unit;
    const wage_month    = p.shipped_good_month * p.wage_per_unit;
    return {
      ...p, revenue_all, revenue_month, wage_all, wage_month,
      profit_month: revenue_month - wage_month,
      profit_all: revenue_all - wage_all,
    };
  });
  const sum = (k: string) => rows.reduce((s: number, r: any) => s + (r[k] || 0), 0);

  // Quality — เดือนปฏิทิน (วันที่คืนงาน)
  const q    = prepare(`SELECT COALESCE(SUM(good_qty),0) g, COALESCE(SUM(defect_qty),0) d FROM returns WHERE returned_at LIKE ?`).get(mk) as any;
  const qAll = prepare(`SELECT COALESCE(SUM(good_qty),0) g, COALESCE(SUM(defect_qty),0) d FROM returns`).get() as any;

  // Operational
  const today = new Date().toISOString().split('T')[0];
  const overdue       = (prepare(`SELECT COUNT(*) c FROM issues WHERE status!='closed' AND due_date<?`).get(today) as any).c;
  const pendingIssues = (prepare(`SELECT COUNT(*) c FROM issues WHERE status!='closed'`).get() as any).c;
  const membersWork   = (prepare(`SELECT COUNT(DISTINCT member_id) c FROM issues WHERE status!='closed'`).get() as any).c;
  const shippedMonth  = (prepare(`SELECT COALESCE(SUM(si.good_qty+si.defect_qty),0) v FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE s.shipped_at LIKE ?`).get(mk) as any).v;
  const activeMembers = (prepare(`SELECT COUNT(*) c FROM members WHERE status='active'`).get() as any).c;
  // แยกค่าใช้จ่าย: จ่ายให้สมาชิก/ผู้บริหาร → นับรวมค่าตอบแทนผู้บริหาร · ที่เหลือ (general) → ค่าบริหารจัดการ
  const expToCompMonth = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE month = ? AND paid_to_type IN ('member','manager')`).get(thisMonth) as any).v;
  const expToCompAll   = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE paid_to_type IN ('member','manager')`).get() as any).v;
  const expensesMonth = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE month = ? AND (paid_to_type IS NULL OR paid_to_type='general')`).get(thisMonth) as any).v;
  const expensesAll = (prepare(`SELECT COALESCE(SUM(amount),0) v FROM expenses WHERE (paid_to_type IS NULL OR paid_to_type='general')`).get() as any).v;
  // ค่าใช้จ่ายประจำ (ตั้งในหน้าตั้งค่า) — แยกจากค่าใช้จ่ายบริหารจัดการที่เพิ่มเองรายเดือน
  const recurringLinesMonth = recurringExpenseLines(thisMonth);
  const recurringMonth = recurringLinesMonth.reduce((s, l) => s + l.amount, 0);
  const recurringAll = recurringTotalAll();

  // ประมาณการเดือนนี้ = งานที่มีอยู่พร้อมทำ = ยอดยกมาต้นเดือน (คงค้างในระบบจากเดือนก่อน) + รับเข้าในเดือนนี้
  // ยอดยกมา = รับเข้าสะสม − ส่งออกสะสม − สูญเสียสะสม (ก่อนเริ่มเดือน)  [สอดคล้องกับหน้าตรวจสอบสต้อค]
  const monthStart = `${thisMonth}-01`;
  const fcRows = prepare(`
    SELECT p.factory_price fp, p.wage_per_unit wp,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id AND received_at LIKE ?), 0) rm,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id), 0) ra,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id AND received_at < ?), 0) carry_recv,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty) + si.defect_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = p.id AND s.shipped_at < ?), 0) carry_ship,
      COALESCE((SELECT SUM(r.waste_qty) FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id AND r.returned_at < ?), 0) carry_waste
    FROM products p WHERE p.active = 1
  `).all(mk, monthStart, monthStart, monthStart) as any[];
  // งานพร้อมทำเดือนนี้ต่อชนิด = ยกมา (รับเข้าสะสม − ส่งออกสะสม) + รับเข้าเดือนนี้ (ไม่ติดลบ)
  const fcQtyMonth = (r: any) => Math.max(0, (r.carry_recv - r.carry_ship)) + r.rm;
  const fcRevenueMonth = fcRows.reduce((s, r) => s + fcQtyMonth(r) * r.fp, 0);
  const fcWageMonth = fcRows.reduce((s, r) => s + fcQtyMonth(r) * r.wp, 0);
  const fcRevenueAll = fcRows.reduce((s, r) => s + r.ra * r.fp, 0);
  const fcWageAll = fcRows.reduce((s, r) => s + r.ra * r.wp, 0);

  // ประมาณการ "ถ้าคืนครบ" — สมมติงานที่ยังค้างอยู่กับสมาชิก (เบิกไปแล้วยังไม่คืนครบ) ถูกตัดเสร็จคืนมา
  // และส่งขายให้โรงงานหมด — ใช้บอกเพดานค่าแรง/กำไรขั้นต้นที่เป็นไปได้จากงานที่มีอยู่ในมือสมาชิกตอนนี้
  const outstandingWage = rows.reduce((s: number, r: any) => s + (r.with_members || 0) * r.wage_per_unit, 0);
  const outstandingRevenue = rows.reduce((s: number, r: any) => s + (r.with_members || 0) * r.factory_price, 0);

  // ค่าแรงจ่ายสมาชิก อิงตาม "รอบจ่าย" (cut-off) ให้ตรงกับหน้าสรุปค่าแรง
  const wageMonthVal = payCycleWage(thisMonth);
  const wageAllVal = payCycleWage(null);
  const revMonthVal = sum('revenue_month');
  const revAllVal = sum('revenue_all');
  // ค่าตอบแทนผู้บริหาร: เดือนนี้ = ตามที่กำหนดรายเดือน (หรืออัตโนมัติ) + ค่าใช้จ่ายที่จ่ายให้สมาชิก/ผู้บริหาร · สะสม = รวมทุกเดือน
  const managerCompBaseMonth = managerCompForMonth(thisMonth).reduce((s, m) => s + (m.computed || 0), 0);
  const shipMonths = (prepare(`SELECT DISTINCT strftime('%Y-%m', shipped_at) m FROM shipments WHERE shipped_at IS NOT NULL AND shipped_at != ''`).all() as any[]).map(r => r.m);
  const managerCompBaseAll = shipMonths.reduce((s, m) => s + managerCompForMonth(m).reduce((a, x) => a + (x.computed || 0), 0), 0);
  const managerCompMonth = managerCompBaseMonth + expToCompMonth;
  const managerCompAll = managerCompBaseAll + expToCompAll;

  // ค่าตอบแทนผู้บริหารแยกรายคน — รวมทั้งส่วนอัตโนมัติ/กำหนดเอง (managerCompForMonth) และรายการ "เพิ่มเองรายเดือน" ที่จ่ายให้คนนั้นๆ โดยตรง
  const managerExtraByPerson = (month: string | null) => {
    const rows = (month
      ? prepare(`SELECT paid_to_id, COALESCE(SUM(amount),0) v FROM expenses WHERE month = ? AND paid_to_type = 'manager' GROUP BY paid_to_id`).all(month)
      : prepare(`SELECT paid_to_id, COALESCE(SUM(amount),0) v FROM expenses WHERE paid_to_type = 'manager' GROUP BY paid_to_id`).all()) as any[];
    return new Map(rows.map((r: any) => [r.paid_to_id, r.v]));
  };
  const extraByPersonMonth = managerExtraByPerson(thisMonth);
  const managerBreakdownMonth = managerCompForMonth(thisMonth).map((m: any) => {
    const formula_amount = m.computed || 0;
    const extra_amount = extraByPersonMonth.get(m.id) || 0;
    return {
      id: m.id, name: m.name, role: m.role || '',
      compensation_type: m.compensation_type, rate: m.amount,
      // กำหนดเฉพาะเดือนนี้ (manager_month) มีผลเหนืออัตราปกติ — ส่งไปให้หน้าเว็บบอกให้ชัด
      overridden: !!m.overridden, override_value: m.override_value,
      formula_amount, extra_amount, computed: formula_amount + extra_amount,
    };
  });
  const allManagers = prepare(`SELECT * FROM managers WHERE active = 1 ORDER BY sort_order, id`).all() as any[];
  const managerBreakdownAllMap = new Map<number, any>(allManagers.map((mg: any) => [mg.id, {
    id: mg.id, name: mg.name, role: mg.role || '',
    compensation_type: mg.compensation_type, rate: mg.amount,
    formula_amount: 0, extra_amount: 0, computed: 0,
  }]));
  for (const mo of shipMonths) {
    for (const mg of managerCompForMonth(mo)) {
      const cur = managerBreakdownAllMap.get(mg.id);
      if (cur) { cur.formula_amount += mg.computed || 0; cur.computed += mg.computed || 0; }
    }
  }
  for (const [id, extra] of managerExtraByPerson(null)) {
    const cur = managerBreakdownAllMap.get(id);
    if (cur) { cur.extra_amount += extra; cur.computed += extra; }
  }
  const managerBreakdownAll = Array.from(managerBreakdownAllMap.values());
  const taxRate = withholdingTaxPct / 100;
  const taxMonth = revMonthVal * taxRate;
  const taxAll = revAllVal * taxRate;
  // กำไรสุทธิสุดท้าย = รายรับ − ภาษี − ค่าแรง − ค่าตอบแทนผู้บริหาร − ค่าบริหารจัดการ
  const finalNetMonth = revMonthVal - taxMonth - wageMonthVal - managerCompMonth - expensesMonth - recurringMonth;
  const finalNetAll = revAllVal - taxAll - wageAllVal - managerCompAll - expensesAll - recurringAll;

  // 6-month trend: รายรับ + ค่าแรง คิดตามรอบจ่าย (cut-off) เดียวกันทั้งคู่ ให้เทียบช่วงเวลาเดียวกัน
  const trend: any[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const revenue = monthRevenueOf(m);
    const wage = payCycleWage(m);
    trend.push({ month: m, revenue, wage, profit: revenue - wage });
  }

  res.json({
    month: thisMonth,
    revenue_month: sum('revenue_month'),
    revenue_all: sum('revenue_all'),
    wage_month: wageMonthVal,
    wage_all: wageAllVal,
    profit_month: revMonthVal - wageMonthVal,
    profit_all: revAllVal - wageAllVal,
    quality_month_pct: (q.g + q.d) > 0 ? (q.g / (q.g + q.d)) * 100 : 0,
    defect_month_pct:  (q.g + q.d) > 0 ? (q.d / (q.g + q.d)) * 100 : 0,
    quality_all_pct:   (qAll.g + qAll.d) > 0 ? (qAll.g / (qAll.g + qAll.d)) * 100 : 0,
    shipped_units_month: shippedMonth,
    with_members_units: sum('with_members'),
    overdue_count: overdue,
    pending_issues_count: pendingIssues,
    members_with_work: membersWork,
    active_members: activeMembers,
    withholding_tax_pct: withholdingTaxPct,
    expenses_month: expensesMonth,
    expenses_all: expensesAll,
    recurring_month: recurringMonth,
    recurring_all: recurringAll,
    recurring_lines_month: recurringLinesMonth,
    net_profit_month: (revMonthVal - wageMonthVal) - expensesMonth - recurringMonth,
    net_profit_all: (revAllVal - wageAllVal) - expensesAll - recurringAll,
    // ตัวหัก + กำไรสุทธิสุดท้าย
    tax_month: taxMonth,
    tax_all: taxAll,
    manager_comp_month: managerCompMonth,
    manager_comp_all: managerCompAll,
    manager_breakdown_month: managerBreakdownMonth,
    manager_breakdown_all: managerBreakdownAll,
    final_net_month: finalNetMonth,
    final_net_all: finalNetAll,
    // ประมาณการจากงานรับเข้า
    forecast_revenue_month: fcRevenueMonth,
    forecast_wage_month: fcWageMonth,
    forecast_gross_month: fcRevenueMonth - fcWageMonth,
    forecast_revenue_all: fcRevenueAll,
    forecast_wage_all: fcWageAll,
    forecast_gross_all: fcRevenueAll - fcWageAll,
    // คาดการณ์รายรับ: ถ้างานล็อตล่าสุดที่รับจากโรงงานส่งออกครบ (เจ้าของขอ — ใช้เฉพาะล็อตล่าสุด)
    // ยอดล็อต = ยอดนับจริงที่ใบรับ (ถ้ามี) ไม่งั้นตามใบส่งของ · นับไม่เกินงานที่ยังไม่ได้ส่งออก กันนับซ้ำกับรายรับที่ส่งไปแล้ว
    ...(() => {
      const lastRecv = (prepare(`SELECT MAX(substr(received_at, 1, 10)) d FROM receives`).get() as any)?.d || null;
      if (!lastRecv) return { pipeline_products: [], pipeline_value: 0, pipeline_last_receive: null,
        predicted_revenue_month: sum('revenue_month'), predicted_revenue_all: sum('revenue_all') };
      const lot = new Map((prepare(`SELECT product_id, SUM(COALESCE(actual_qty, quantity)) q FROM receives
        WHERE substr(received_at, 1, 10) = ? GROUP BY product_id`).all(lastRecv) as any[]).map(r => [Number(r.product_id), Number(r.q) || 0]));
      const held = new Map((computeStockFlow('').products as any[]).map(p => [p.id, Math.max(0, Number(p.available) || 0)]));
      const list = [...lot.entries()].map(([id, lotQty]) => {
        const r: any = rows.find((x: any) => x.id === id) || {};
        const price = Number(r.factory_price) || 0;
        const qty = Math.min(lotQty, held.get(id) ?? lotQty);
        return { id, name: r.name, color: r.color, project: r.project, price, lot_qty: lotQty, qty, value: qty * price };
      }).filter(p => p.lot_qty > 0);
      const value = list.reduce((t, p) => t + p.value, 0);
      return { pipeline_products: list, pipeline_value: value, pipeline_last_receive: lastRecv,
        predicted_revenue_month: sum('revenue_month') + value, predicted_revenue_all: sum('revenue_all') + value };
    })(),
    // ประมาณการ "ถ้าคืนครบ" — งานที่เบิกไปสมาชิกตัดอยู่ ถ้าคืนมาครบ + ส่งขายหมด
    outstanding_wage: outstandingWage,
    outstanding_revenue: outstandingRevenue,
    outstanding_gross: outstandingRevenue - outstandingWage,
    products: rows,
    trend,
  });
});

router.get('/outstanding', (_req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const rows = prepare(`
    SELECT i.id, i.code, i.issued_at, i.due_date, i.quantity, i.status,
      m.code as member_code, m.name as member_name, m.phone,
      p.name as product_name, p.unit,
      COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0) as returned_total,
      i.quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i.id),0) as remaining
    FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE i.status != 'closed'
    ORDER BY i.due_date ASC
  `).all() as any[];
  res.json(rows.map(r => ({ ...r, is_overdue: r.due_date && r.due_date < today ? 1 : 0 })));
});

router.get('/payroll', (req, res) => {
  const { from, to } = req.query;
  if (!from || !to) return res.status(400).json({ error: 'กรุณาระบุช่วงวันที่' });
  const pol = loadWagePolicy();

  const detail = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.name as member_name,
      m.bank_name, m.bank_account, p.name as product_name, p.unit, p.wage_per_unit,
      COALESCE(SUM(r.good_qty),0) as good_qty, COALESCE(SUM(r.defect_qty),0) as defect_qty,
      COALESCE(SUM(${WAGE_SQL}),0) as wage
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.returned_at >= ? AND r.returned_at <= ?
    GROUP BY m.id, p.id ORDER BY m.code, p.name
  `).all(...wageParams(pol), from, to);

  const summary = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.name as member_name, m.nickname as member_nickname, m.bank_name, m.bank_account,
      COALESCE(SUM(${WAGE_SQL}),0) as total_wage
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.returned_at >= ? AND r.returned_at <= ?
    GROUP BY m.id ORDER BY m.code
  `).all(...wageParams(pol), from, to) as any[];
  // ค่าแรงสมาชิกปัดขึ้นเต็มบาท
  for (const s of summary) s.total_wage = Math.ceil(s.total_wage || 0);

  res.json({ detail, summary });
});

router.get('/member-history/:memberId', (req, res) => {
  const issues = prepare(`
    SELECT i.*, p.name as product_name, p.unit, p.wage_per_unit,
      COALESCE((SELECT SUM(good_qty) FROM returns WHERE issue_id=i.id),0) as good_qty,
      COALESCE((SELECT SUM(defect_qty) FROM returns WHERE issue_id=i.id),0) as defect_qty,
      COALESCE((SELECT SUM(waste_qty) FROM returns WHERE issue_id=i.id),0) as waste_qty
    FROM issues i JOIN products p ON i.product_id = p.id WHERE i.member_id = ? ORDER BY i.issued_at DESC
  `).all(req.params.memberId);

  const ds = prepare(`SELECT COALESCE(SUM(r.good_qty),0) as total_good, COALESCE(SUM(r.defect_qty),0) as total_defect
    FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.member_id = ?`).get(req.params.memberId) as any;

  const defect_pct = ds.total_good + ds.total_defect > 0
    ? (ds.total_defect / (ds.total_good + ds.total_defect) * 100).toFixed(1) : '0.0';

  res.json({ issues, defect_summary: { ...ds, defect_pct } });
});

// รายละเอียดงานของสมาชิกใน "รอบจ่าย" (pay_cycle) หนึ่ง — ให้ตรงกับค่าแรงที่แสดง
// รอบจ่ายคิดจากวันรับคืน + วัน cut-off (งานที่คืนปลายเดือนก่อนหลัง cut-off จะถูกนับเข้ารอบเดือนนี้)
router.get('/member-paycycle/:memberId', (req, res) => {
  const cycle = typeof req.query.cycle === 'string' && /^\d{4}-\d{2}$/.test(req.query.cycle) ? req.query.cycle : '';
  if (!cycle) return res.json({ rows: [], byProduct: [] });
  const pol = loadWagePolicy();
  const rows = prepare(`
    SELECT r.id, r.code as return_code, r.returned_at, r.good_qty, r.ng_cut, r.ng_factory, r.ng_rope, r.rework_qty, r.lost_qty, r.waste_qty,
      i.code as issue_code, i.id as issue_id, i.quantity as issue_qty, ${firstQtySql('i')} as issue_first_qty, i.issued_at, p.name as product_name, p.unit, p.color, p.wage_per_unit,
      ${WAGE_SQL} as wage
    FROM returns r
    JOIN issues i ON r.issue_id = i.id
    JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND r.pay_cycle = ?
    ORDER BY i.issued_at, i.code, r.returned_at
  `).all(...wageParams(pol), req.params.memberId, cycle) as any[];
  // ค่าปรับ NG ต่อรายการ (แสดงคู่กับค่าแรงของแถวนั้น) + บรรทัดหักเงินรวมของรอบ
  const penRows = computePenalties(pol, { cycle, memberId: Number(req.params.memberId) });
  const penById = new Map(penRows.map(p => [p.id, p]));
  for (const r of rows) {
    const pr = penById.get(r.id);
    r.penalty = pr ? pr.amount : 0;
    r.ng_strike = pr ? pr.strike : null;   // NG ครั้งที่เท่าไหร่ (สะสม) ของงานวันที่เบิกนี้
  }
  // สรุปต่อประเภทงาน
  const g: Record<string, any> = {};
  for (const r of rows) {
    const k = r.product_name;
    (g[k] ??= { name: k, color: r.color, unit: r.unit, good: 0, wage: 0 });
    g[k].good += Number(r.good_qty) || 0;
    g[k].wage += Number(r.wage) || 0;
  }
  const deductions = deductionLines(penRows, pol);
  const penalty_total = penRows.reduce((s, p) => s + p.amount, 0);
  res.json({ rows, byProduct: Object.values(g), deductions, penalty_total });
});

// ใบเสร็จของสมาชิก 1 คน (หน้าสรุปค่าแรง) — ข้อมูลชุดเดียวกับที่ใช้สร้างไฟล์ใบเสร็จ
router.get('/member-receipt/:memberId', (req, res) => {
  const cycle = typeof req.query.cycle === 'string' && /^\d{4}-\d{2}$/.test(req.query.cycle) ? req.query.cycle : '';
  if (!cycle) return res.status(400).json({ error: 'cycle required' });
  const { members, ...head } = buildPayrollDetail(cycle) as any;
  // คอลัมน์ชนิดงาน = ทุกชนิดที่มีในรอบนั้น (เหมือนใบเสร็จ ทุกคนได้หัวตารางชุดเดียวกัน)
  const products = new Map<string, string>();
  for (const m of members) for (const p of m.product_wages) if (!products.has(p.name)) products.set(p.name, p.color);
  res.json({
    month: head.month, org_name: head.org_name, rework_pct: head.rework_pct,
    products: [...products].map(([name, color]) => ({ name, color })),
    member: members.find((m: any) => m.member_id === Number(req.params.memberId)) || null,
  });
});

router.get('/stock-reconcile', (_req, res) => {
  res.json(prepare(`
    SELECT p.code, p.name, p.unit,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id),0) as total_received,
      COALESCE((SELECT SUM(quantity) FROM issues WHERE product_id = p.id),0) as total_issued,
      COALESCE((SELECT SUM(si.good_qty+si.defect_qty) FROM shipment_items si WHERE si.product_id = p.id),0) as total_shipped,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id),0)
        - COALESCE((SELECT SUM(quantity) FROM issues WHERE product_id = p.id),0) as in_stock,
      COALESCE((SELECT SUM(i2.quantity - COALESCE((SELECT SUM(good_qty+defect_qty+waste_qty+lost_qty) FROM returns WHERE issue_id=i2.id),0))
        FROM issues i2 WHERE i2.product_id=p.id AND i2.status != 'closed'),0) as with_members
    FROM products p WHERE p.active = 1
  `).all());
});

// ── Income chart (stacked bar) ────────────────────────────────────────────
router.get('/income-chart', (req, res) => {
  const months = Math.min(parseInt(req.query.months as string) || 12, 24);
  const settings = prepare(`SELECT key, value FROM settings`).all() as any[];
  const cfg = Object.fromEntries((settings as any[]).map((s: any) => [s.key, s.value]));

  const defectWagePct  = parseFloat(cfg.defect_wage_percent   || '0') / 100;
  const taxRate        = parseFloat(cfg.withholding_tax_percent|| '3') / 100;
  const groupFundPct   = parseFloat(cfg.group_deduction_percent|| '0') / 100;
  const adminCostPct   = parseFloat(cfg.admin_cost_percent     || '0') / 100;

  const managers = prepare(`SELECT * FROM managers WHERE active = 1`).all() as any[];

  const rows = prepare(`
    SELECT strftime('%Y-%m', r.returned_at) as month,
      COALESCE(SUM(r.good_qty * p.wage_per_unit + r.defect_qty * p.wage_per_unit * ?), 0) as gross
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN products p ON i.product_id = p.id
    GROUP BY month ORDER BY month DESC LIMIT ?
  `).all(defectWagePct, months) as any[];

  // Sort ascending for chart
  rows.reverse();

  const data = rows.map((r: any) => {
    const gross       = r.gross;
    const tax         = gross * taxRate;
    const group_fund  = gross * groupFundPct;   // กำไรสุทธิ / กองสะสม
    const admin_cost  = gross * adminCostPct;   // ค่าบริหารจัดการ
    const manager_comp = managers.reduce((s: number, mg: any) => {
      return s + (mg.compensation_type === 'percent' ? gross * (mg.amount / 100) : mg.amount);
    }, 0);
    const member_net = Math.max(0, gross - tax - group_fund - admin_cost - manager_comp);
    return { month: r.month, gross, member_net, tax, manager_comp, admin_cost, group_fund };
  });

  res.json({
    data,
    rates: { taxRate: taxRate * 100, groupFundPct: groupFundPct * 100, adminCostPct: adminCostPct * 100 }
  });
});

// ── Stock flow / Check & Balance ──────────────────────────────────────────
// ── ใบวางบิล (Billing Note) — ดึงจากการส่งออก × ราคาโรงงาน ──
router.get('/billing', (req, res) => {
  const m = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) ? req.query.month : '';
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));
  const whtRate = parseFloat(cfg.withholding_tax_percent || '3') / 100;

  const raw = m ? prepare(`
    SELECT si.id as item_id, s.id as shipment_id, s.code as shipment_code,
      s.shipped_at, s.notes as po, p.project as project, p.name as part_number, p.description as descr, p.color,
      si.good_qty as sent_qty, si.received_qty as received_qty, si.bill_ng_qty as ng_qty,
      COALESCE(si.received_qty, si.good_qty) as quantity, p.unit, p.factory_price as price
    FROM shipment_items si
    JOIN shipments s ON si.shipment_id = s.id
    JOIN products p ON si.product_id = p.id
    WHERE s.shipped_at LIKE ? AND COALESCE(si.received_qty, si.good_qty) > 0
    ORDER BY s.shipped_at, p.project, CASE WHEN p.name LIKE '%ป้ายขาวสั้น%' THEN 1 ELSE 0 END, p.name
  `).all(`${m}%`) as any[] : [];

  const lines = raw.map((r: any) => {
    const amount = (r.quantity || 0) * (r.price || 0);
    const wht = amount * whtRate;
    // Part Number = รหัสรุ่น ตัดคำอธิบายในวงเล็บออก เช่น "MA020-676_A (ป้ายขาวยาว)" -> "MA020-676_A"
    const part_number = (r.part_number || '').replace(/\s*[\(（].*$/, '').trim();
    // Description = รายละเอียดสินค้าในระบบ เช่น "9 Core Wire"
    const description = r.descr || '';
    return { ...r, part_number, description, wht, amount, net: amount - wht };
  });

  const months = (prepare(`SELECT DISTINCT substr(shipped_at,1,7) ym FROM shipments WHERE shipped_at IS NOT NULL AND shipped_at != '' ORDER BY ym DESC`).all() as any[]).map(r => r.ym);

  res.json({
    month: m || null,
    wht_rate: whtRate,
    ng_rate: parseFloat(cfg.bill_ng_rate || '100'),   // % ของราคาที่หักต่อชิ้น NG (100 = ไม่จ่ายชิ้น NG เลย)
    months,
    supplier: {
      name: cfg.bill_vender_name || '',
      code: cfg.bill_vender_code || 'TM013',
      address: cfg.bill_vender_address || '',
      contact: cfg.bill_contact || '',
      tel: cfg.bill_tel || '',
    },
    lines,
  });
});

// บันทึกยอด/วันที่ที่แก้ในหน้าวางบิล กลับไปยังรายการส่งของจริง (shipment history)
// -> จำนวน = อัปเดต "ยอดที่โรงงานรับจริง" (received_qty) ของ shipment_item นั้น
// -> วันที่ = อัปเดตวันที่ส่ง (shipped_at) ของใบส่งนั้น (กระทบทุกรายการในใบเดียวกัน)
// -> NG = จำนวนงาน NG ที่โรงงานแจ้ง (bill_ng_qty) — ว่าง = ล้างค่า · ไม่ส่งมา = ไม่แตะของเดิม
router.put('/billing-sync', (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) return res.status(400).json({ error: 'ไม่มีรายการให้บันทึก' });
    let updatedQty = 0, updatedDate = 0, updatedNg = 0, skipped = 0;
    for (const it of items) {
      const itemId = Number(it.item_id);
      if (!itemId) { skipped++; continue; }  // แถวที่เพิ่มเอง (ไม่ได้มาจากใบส่ง) ข้าม
      const row = prepare(`SELECT si.id, si.shipment_id, si.bill_ng_qty, s.shipped_at FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.id = ?`).get(itemId) as any;
      if (!row) { skipped++; continue; }
      const q = Number(it.quantity);
      if (Number.isFinite(q) && q >= 0) {
        prepare(`UPDATE shipment_items SET received_qty = ? WHERE id = ?`).run(q, itemId);
        updatedQty++;
      }
      if ('ng_qty' in it) {
        const ng = it.ng_qty === '' || it.ng_qty === null ? null : Number(it.ng_qty);
        const val = ng !== null && Number.isFinite(ng) && ng > 0 ? ng : null;
        if (val !== (row.bill_ng_qty ?? null)) {
          prepare(`UPDATE shipment_items SET bill_ng_qty = ? WHERE id = ?`).run(val, itemId);
          updatedNg++;
        }
      }
      const dt = typeof it.deliveryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.deliveryDate) ? it.deliveryDate : '';
      if (dt && dt !== String(row.shipped_at).slice(0, 10)) {
        prepare(`UPDATE shipments SET shipped_at = ? WHERE id = ?`).run(dt, row.shipment_id);
        updatedDate++;
      }
    }
    res.json({ ok: true, updatedQty, updatedDate, updatedNg, skipped });
  } catch (e: any) {
    console.error('[billing-sync] error:', e);
    res.status(500).json({ error: `บันทึกไม่สำเร็จ: ${e?.message || e}` });
  }
});

// ชื่อไฟล์เอกสารเรียกเก็บเงินตอนดาวน์โหลด (ตรงกับที่หน้าเว็บตั้ง ใน Billing.tsx): "Billing note - November - 2026", "Invoice - November - 2026"
function englishDocName(title: string, month: string): string {
  const [y, mo] = month.split('-').map(Number);
  const name = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][mo - 1];
  return name ? `${title} - ${name} - ${y}` : title;
}

// ปัดเศษเงินเป็นสตางค์ (ROUND ทุกบรรทัด + ยอดรวม + ภาษี + สุทธิ) ในใบวางบิล/ใบแจ้งหนี้/ใบเสร็จ
// เริ่มรอบ พ.ย. 2569 — เดือนก่อนหน้าออกเอกสารแบบเดิม ยอดไม่เปลี่ยน (ค่าเดียวกับ client/src/billingMoney.ts)
const MONEY_ROUND_FROM = '2026-11';

// Export ใบวางบิลเป็นไฟล์ Excel (.xlsx) จาก template จริง — เป๊ะ 100%
router.post('/billing-export', (req, res) => {
  const body = req.body || {};
  const month: string = typeof body.month === 'string' && /^\d{4}-\d{2}$/.test(body.month) ? body.month : '';
  if (!month) return res.status(400).json({ error: 'month required' });

  const root = process.cwd();
  const tpl = path.join(root, 'server', 'templates', 'billing-template.xlsx');
  const script = path.join(root, 'server', 'scripts', 'fill_billing.py');
  const wantPdf = req.query.format === 'pdf';
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `billing-${month}.xlsx`);
  const pdfFile = path.join(tmpDir, `billing-${month}.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };

  fs.writeFileSync(dataFile, JSON.stringify({
    month,
    wht_rate: typeof body.wht_rate === 'number' ? body.wht_rate : 0.03,
    supplier: body.supplier || {},
    lines: Array.isArray(body.lines) ? body.lines : [],
    round_money: month >= MONEY_ROUND_FROM,
  }), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const fillArgs = [script, tpl, dataFile, xlsxFile];
  if (wantPdf) fillArgs.push('pdf'); // PDF: เหลือเฉพาะชีตฟอร์ม (ตัดหน้าตัวอย่างออก)
  const py = spawn(PYTHON, fillArgs, {
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) {
      cleanup();
      return res.status(500).json({ error: 'fill failed', detail: errOut });
    }
    if (!wantPdf) {
      return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${englishDocName('Billing note', String(month))}.xlsx`);
    }
    // แปลง xlsx -> pdf ให้หน้าตาเหมือน Excel เป๊ะ
    //  - Windows: ใช้ MS Excel (COM) ผ่าน PowerShell
    //  - Linux (cloud): ใช้ LibreOffice headless
    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 90000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', (pc) => {
      clearTimeout(killTimer);
      // LibreOffice ตั้งชื่อไฟล์เป็น <ชื่อเดียวกับ xlsx>.pdf ใน outdir -> ใช้ pdfFile ที่ตั้งไว้ตรงกันแล้ว
      if (!fs.existsSync(pdfFile)) {
        cleanup();
        return res.status(500).json({ error: 'pdf convert failed', detail: psErr });
      }
      sendFile(pdfFile, 'application/pdf', `${englishDocName('Billing note', String(month))}.pdf`);
    });
  });
});

// Export ใบแจ้งหนี้ (Invoice) — รวมยอดต่อสินค้าทั้งเดือน, ออกบิลให้ลูกค้า
router.post('/invoice-export', (req, res) => {
  const body = req.body || {};
  const month: string = typeof body.month === 'string' && /^\d{4}-\d{2}$/.test(body.month) ? body.month : '';
  if (!month) return res.status(400).json({ error: 'month required' });
  const [yy, mm] = month.split('-');

  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));

  // รวมยอดส่งออกต่อสินค้าในเดือนนั้น — หักงาน NG ที่โรงงานแจ้ง (bill_ng_qty × อัตราหัก NG %) แบบเดียวกับหน้าวางบิล
  const ngRate = parseFloat(cfg.bill_ng_rate || '100') / 100;
  const rows = prepare(`
    SELECT p.project, p.name, p.description, p.factory_price as price,
      SUM(MAX(0, COALESCE(si.received_qty, si.good_qty) - COALESCE(si.bill_ng_qty, 0) * ?)) as quantity
    FROM shipment_items si
    JOIN shipments s ON si.shipment_id = s.id
    JOIN products p ON si.product_id = p.id
    WHERE s.shipped_at LIKE ? AND COALESCE(si.received_qty, si.good_qty) > 0
    GROUP BY p.id
    ORDER BY p.project, CASE WHEN p.name LIKE '%ป้ายขาวสั้น%' THEN 1 ELSE 0 END, p.name
  `).all(ngRate, `${month}%`) as any[];

  let lines = rows.map((r: any) => ({
    project: r.project || '',
    part_number: (r.name || '').replace(/\s*[\(（].*$/, '').trim(),
    description: r.description || (r.name || '').replace(/\s*[\(（].*$/, '').trim(),
    quantity: r.quantity || 0,
    price: r.price || 0,
  }));

  // ถ้าหน้าวางบิลส่งรายการที่แก้แล้วมา (เช่น หัก NG) -> รวมยอดต่อสินค้าจากรายการนั้นแทน
  if (Array.isArray(body.lines_override) && body.lines_override.length) {
    const g: Record<string, any> = {};
    for (const l of body.lines_override) {
      const key = `${l.project || ''}|${l.part_number || ''}|${l.price || 0}`;
      if (!g[key]) g[key] = { project: l.project || '', part_number: l.part_number || '', description: l.description || l.part_number || '', quantity: 0, price: l.price || 0 };
      g[key].quantity += Number(l.quantity) || 0;
    }
    lines = Object.values(g).filter((l: any) => l.quantity > 0);
    lines.sort((a: any, b: any) => String(a.project).localeCompare(String(b.project)) || String(a.part_number).localeCompare(String(b.part_number)));
  }
  // ค่าขนส่ง (ถ้ากำหนดใน settings)
  const transport = parseFloat(cfg.invoice_transport_fee || '0');
  if (transport > 0) lines.push({ project: '', part_number: '', description: 'Transportation fee', quantity: 1, price: transport });

  const payload = {
    invoice_no: body.invoice_no || `${yy}${mm}01`,
    date: body.date || new Date().toISOString().slice(0, 10),
    customer: {
      name: cfg.invoice_customer_name || 'บริษัท แอมฟีนอล ฟีนิกซ์ (ประเทศไทย) จำกัด (สำนักงานใหญ่)',
      address: cfg.invoice_customer_address || '40/39-40,40/42-43 หมู่ที่ 5 ตำบลอุทัย อำเภออุทัย จังหวัดพระนครศรีอยุธยา 13210',
      contact: cfg.invoice_customer_contact || '',
      taxid: cfg.invoice_customer_taxid || '0145566000923',
    },
    lines,
    round_money: month >= MONEY_ROUND_FROM,
  };

  const wantPdf = req.query.format === 'pdf';
  const isReceipt = req.query.doc === 'receipt';
  const docName = isReceipt ? 'receipt' : 'invoice';   // ใบเสร็จรับเงิน vs ใบแจ้งหนี้
  const downloadName = isReceipt ? `${docName}-${month}` : englishDocName('Invoice', String(month));
  const root = process.cwd();
  const tpl = path.join(root, 'server', 'templates', `${docName}-template.xlsx`);
  const script = path.join(root, 'server', 'scripts', 'fill_invoice.py');
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `${docName}-${month}.xlsx`);
  const pdfFile = path.join(tmpDir, `${docName}-${month}.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(payload), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const args = [script, tpl, dataFile, xlsxFile];
  if (wantPdf) args.push('pdf', docName);  // docName: invoice | receipt (receipt = 2 หน้า ต้นฉบับ/คู่ฉบับ)
  const py = spawn(PYTHON, args, { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'fill failed', detail: errOut }); }
    if (!wantPdf) return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${downloadName}.xlsx`);
    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 90000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', () => {
      clearTimeout(killTimer);
      if (!fs.existsSync(pdfFile)) { cleanup(); return res.status(500).json({ error: 'pdf convert failed', detail: psErr }); }
      sendFile(pdfFile, 'application/pdf', `${downloadName}.pdf`);
    });
  });
});

/* สถานะงาน ณ วันนี้ ต่อรุ่น — แยก "ของที่ยังอยู่ที่กลุ่ม" (รับเข้าทั้งหมด − ส่งออกทั้งหมด) ออกเป็นส่วนๆ
   แบบแถวสรุปในไฟล์ Excel 交货明细 (代加工完 / 待领料 / 零数 / 待出货)
   - รอแจกจ่าย = รับเข้า − เบิกออก นับตั้งแต่ STOCK_CUTOFF (ยอดก่อนหน้านั้นไม่ตรงกับของจริงหน้างาน)
   - รอรับกลับ = ใบเบิกที่ยังคืนไม่ครบ คิดทีละใบ (ใบที่คืนเกินจะได้ไม่ไปหักล้างใบที่ยังค้าง)
   - เศษ / หาย = ยอดที่บันทึกตอนรับคืน
   - พร้อมส่ง  = ส่วนที่เหลือ → ทุกส่วนรวมกันเท่ากับของที่อยู่ที่กลุ่มเสมอ
   เดิมพร้อมส่งคิดจาก "คืนแล้วสะสม − ส่งออกสะสม" ซึ่งเพี้ยน เพราะช่วงแรกส่งออกโดยไม่ได้บันทึกเบิก/คืนครบ
   (เช่นป้ายขาวเคยขึ้นพร้อมส่ง 2,794 ทั้งที่ของเหลืออยู่ที่กลุ่มแค่ 1,260) */
// asOf = "YYYY-MM-DD" (ไม่รวมวันนั้น) — ยอด ณ สิ้นวันก่อนหน้า ใช้คิดเงินกันข้ามเดือน ณ วันเริ่ม/วันปิดรอบจ่าย
// ไม่ใส่ = ณ ตอนนี้ · ยอดปรับสต็อกด้วยมือนับเต็มเสมอไม่สนวันที่ เพราะเป็นการแก้ยอดสะสมที่ผิดมาตั้งแต่ช่วงแรก
// (ถ้าตัดตามวันที่ ยอดผีที่เพิ่งมาปรับกลางเดือนจะไปโผล่เป็น "เงินคืนงบ" ของเดือนนั้นแทน)
function computeStockStatus(asOf?: string) {
  const d = asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : '';
  const before = (col: string) => (d ? ` AND ${col} < '${d}'` : '');
  const sumBy = (sql: string, ...params: any[]) =>
    new Map((prepare(sql).all(...params) as any[]).map(r => [r.pid, Number(r.v) || 0]));
  const received = sumBy(`SELECT product_id pid, SUM(quantity) v FROM receives WHERE 1=1${before('received_at')} GROUP BY product_id`);
  const shipped = sumBy(`SELECT si.product_id pid, SUM(COALESCE(si.received_qty, si.good_qty) + COALESCE(si.defect_qty, 0)) v
    FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE 1=1${before('s.shipped_at')} GROUP BY si.product_id`);
  const recvCut = sumBy(`SELECT product_id pid, SUM(quantity) v FROM receives WHERE received_at >= ?${before('received_at')} GROUP BY product_id`, STOCK_CUTOFF);
  const issCut = sumBy(`SELECT product_id pid, SUM(quantity) v FROM issues WHERE issued_at >= ?${before('issued_at')} GROUP BY product_id`, STOCK_CUTOFF);
  const waste = sumBy(`SELECT i.product_id pid, SUM(COALESCE(r.waste_qty, 0)) v FROM returns r JOIN issues i ON r.issue_id = i.id WHERE 1=1${before('r.returned_at')} GROUP BY i.product_id`);
  const lost = sumBy(`SELECT i.product_id pid, SUM(COALESCE(r.lost_qty, 0)) v FROM returns r JOIN issues i ON r.issue_id = i.id WHERE 1=1${before('r.returned_at')} GROUP BY i.product_id`);
  const withMembers = sumBy(`
    SELECT i.product_id pid, SUM(MAX(0, i.quantity - COALESCE(rt.t, 0))) v
    FROM issues i LEFT JOIN (
      SELECT issue_id, SUM(COALESCE(good_qty, 0) + COALESCE(defect_qty, 0) + COALESCE(waste_qty, 0) + COALESCE(lost_qty, 0)) t
      FROM returns WHERE 1=1${before('returned_at')} GROUP BY issue_id
    ) rt ON rt.issue_id = i.id
    WHERE 1=1${before('i.issued_at')}
    GROUP BY i.product_id`);
  // ยอดปรับสต็อกด้วยมือ (ดูหน้า "ปรับยอดสต็อก") — แก้ยอดสะสมที่คลาดเคลื่อนจากการบันทึกช่วงแรกๆ
  const adjustments = sumBy(`SELECT product_id pid, SUM(quantity) v FROM stock_adjustments GROUP BY product_id`);
  // ของที่เข้ามาจริงอาจไม่ตรงใบส่งของ (โรงงานนับไม่ละเอียด) — บวกส่วนต่างที่นับได้/สมาชิกแจ้งเข้าไปด้วย
  const recvVar = varianceByProduct({ before: d || undefined });
  const recvCutVar = varianceByProduct({ from: STOCK_CUTOFF, before: d || undefined });

  // ณ ตอนนี้: "รอแจกจ่าย" ใช้ระบบล็อตเป็นแหล่งเดียว (ผลรวมคงเหลือทุกล็อต รวมล็อตที่ติดลบ) — เลขเดียวกับหน้าใบเบิก/ช่องเลือกล็อต
  // (สูตรเดิม รับเข้า − เบิกออก ตั้งแต่เริ่มนับ ไม่นับใบเบิกที่หักของก่อนเริ่มนับ จึงคลาดจากระบบล็อตได้ เช่น 675_A −183)
  // ย้อนหลัง (asOf) ระบบล็อตไม่รู้ยอด ณ วันนั้น จึงใช้สูตรเดิม
  const lotsNet = d ? null : (() => {
    const m = new Map<number, number>();
    for (const l of computeLots()) m.set(l.product_id, (m.get(l.product_id) || 0) + l.remaining);
    return m;
  })();
  const piles = d ? null : readyPiles();   // พร้อมส่ง ณ ตอนนี้ (กองของที่คืนแล้ว ไม่ติดลบ) — ดู readyPiles

  return (pid: number) => {
    const at_site = (received.get(pid) || 0) + (recvVar.get(pid) || 0) + (adjustments.get(pid) || 0) - (shipped.get(pid) || 0);
    const wait_raw = lotsNet ? (lotsNet.get(pid) || 0)
      : (recvCut.get(pid) || 0) + (recvCutVar.get(pid) || 0) - (issCut.get(pid) || 0);
    // ณ ตอนนี้ไม่ปัดเป็น 0 — ติดลบ (เบิกเกินรับจริง) ต้องโชว์ให้เห็น และให้ 3 แถวสถานะบวกกันได้เท่ายอดรวมเสมอ
    const wait_distribute = lotsNet ? wait_raw : Math.max(0, wait_raw);
    const with_members = withMembers.get(pid) || 0;
    const w = waste.get(pid) || 0, l = lost.get(pid) || 0;
    // ย้อนหลัง (asOf — ใช้กับงบ/กำไรขาดทุน) คงสูตรเดิม · ณ ตอนนี้ใช้กองของที่คืนแล้ว (ไม่ติดลบ)
    const ready_raw = piles ? (piles.get(pid)?.ready || 0) : at_site - wait_distribute - with_members - w - l;
    return { at_site, wait_raw, wait_distribute, with_members, waste: w, lost: l, ready_raw, ready: Math.max(0, ready_raw) };
  };
}

/* ── "พร้อมส่งโรงงาน" ณ ตอนนี้ = กองของที่สมาชิกคืนมาแล้วรอส่ง ──────────────────────────
   ไล่ตามวันที่ตั้งแต่วันเริ่มนับสต็อก: เริ่มด้วยยอดยกมา ณ วันนั้น → คืน = เพิ่มเข้ากอง · ส่งออก = หยิบออกจากกอง
   ส่งออกมากกว่าของในกอง (ลงรับคืนไม่ครบ/ลงวันที่คืนช้ากว่าวันส่ง) → กองเหลือ 0 ไม่ติดลบสะสม
   (เดิม = คืน − ส่งออก สะสม ทำให้ติดลบค้าง และตัวเลขก่อนคลิก/หลังคลิกไม่ตรงกัน)
   ผล: ไม่ติดลบเสมอ · = ของที่ค้างจากการส่งครั้งล่าสุด (ส่งไม่หมด) + งานที่คืนมาหลังส่งครั้งล่าสุด
   วันเดียวกัน: คืนก่อนส่ง (ของที่คืนเช้าแล้วส่งบ่าย ถือว่าส่งไปแล้ว) */
type Pile = { ready: number; lastShip: string | null; leftover: number; adjAfterShip: boolean };
function readyPiles(): Map<number, Pile> {
  const cut = String(STOCK_CUTOFF).slice(0, 10);
  const openSt = computeStockStatus(cut);   // ยอดยกมา ณ วันเริ่มนับ (รวมยอดปรับสต็อกทั้งหมดแล้ว)
  const ev = new Map<number, { d: string; t: number; q: number }[]>();
  const push = (pid: number, e: { d: string; t: number; q: number }) => { if (!ev.has(pid)) ev.set(pid, []); ev.get(pid)!.push(e); };
  for (const r of prepare(`SELECT i.product_id pid, substr(r.returned_at, 1, 10) d, SUM(COALESCE(r.good_qty,0) + COALESCE(r.defect_qty,0)) q
      FROM returns r JOIN issues i ON r.issue_id = i.id WHERE r.returned_at >= ? GROUP BY i.product_id, d`).all(cut) as any[]) push(r.pid, { d: r.d, t: 0, q: Number(r.q) || 0 });
  for (const s of prepare(`SELECT si.product_id pid, substr(s.shipped_at, 1, 10) d, SUM(COALESCE(si.received_qty, si.good_qty) + COALESCE(si.defect_qty, 0)) q
      FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE s.shipped_at >= ? GROUP BY si.product_id, d`).all(cut) as any[]) push(s.pid, { d: s.d, t: 1, q: Number(s.q) || 0 });
  // ยอดปรับสต็อก (หน้า "ปรับยอดสต็อก" = นับของพร้อมส่งจริงแล้วแก้) มีผล ณ วันที่ปรับ — ปิดท้ายวัน (หลังคืน/ส่งของวันนั้น)
  // ยอดยกมา ณ วันเริ่มนับรวมยอดปรับทุกรายการไว้แล้ว (สูตรเดิมไม่สนวันที่) → หักรายการตั้งแต่วันเริ่มนับออก แล้วใส่เป็นเหตุการณ์ตามวันแทน
  const adjAfterCut = new Map<number, number>();
  for (const a of prepare(`SELECT product_id pid, substr(adjusted_at, 1, 10) d, SUM(quantity) q FROM stock_adjustments
      WHERE adjusted_at >= ? GROUP BY product_id, d`).all(cut) as any[]) {
    push(a.pid, { d: a.d, t: 2, q: Number(a.q) || 0 });
    adjAfterCut.set(a.pid, (adjAfterCut.get(a.pid) || 0) + (Number(a.q) || 0));
  }
  const out = new Map<number, Pile>();
  const pids = new Set<number>([...ev.keys(), ...(prepare(`SELECT id FROM products`).all() as any[]).map(p => p.id)]);
  for (const pid of pids) {
    let pile = Math.max(0, openSt(pid).ready_raw - (adjAfterCut.get(pid) || 0));
    let lastShip: string | null = null, leftover = pile, adjAfterShip = false;
    for (const e of (ev.get(pid) || []).sort((a, b) => a.d.localeCompare(b.d) || a.t - b.t)) {
      if (e.t === 0) pile += e.q;
      else if (e.t === 1) { pile = Math.max(0, pile - e.q); lastShip = e.d; leftover = pile; adjAfterShip = false; }
      else { pile = Math.max(0, pile + e.q); adjAfterShip = true; }
    }
    out.set(pid, { ready: pile, lastShip, leftover, adjAfterShip });
  }
  return out;
}

/* ── ยอดยกมาเริ่มต้นของมุมมอง "รับ-ส่ง โรงงาน" = ของที่อยู่ที่กลุ่มจริง ณ วันเริ่มนับ (STOCK_CUTOFF) ──
   = พร้อมส่ง (กองของที่คืนแล้ว ตั้งต้นแบบเดียวกับ readyPiles) + ของที่อยู่กับสมาชิก ณ วันนั้น − ส่งออกวันเริ่มนับ
   (ส่งออกวันเริ่มนับเป็นการปิดรอบ ส.ค. ตารางโรงงานไม่นับ จึงหักออกจากยอดตั้งต้นแทน) · ไม่ติดลบ
   ของรอแจกจ่ายจากใบรับก่อนวันเริ่มนับรวมอยู่ในก้อนพร้อมส่งแล้ว (สูตร ready_raw = ของที่กลุ่ม − กับสมาชิก − เศษ)
   ทำให้ คงค้างส่งคืนโรงงาน เทียบกับ "รวมของที่อยู่ที่กลุ่ม" ได้ — ต่างกันเฉพาะของที่หาย/ปรับยอด/เศษ */
function factoryOpening(): Map<number, number> {
  const cut = String(STOCK_CUTOFF).slice(0, 10);
  const openSt = computeStockStatus(cut);
  const adjAfterCut = new Map((prepare(`SELECT product_id pid, SUM(quantity) q FROM stock_adjustments WHERE adjusted_at >= ? GROUP BY product_id`)
    .all(cut) as any[]).map(r => [r.pid, Number(r.q) || 0]));
  const shipCut = new Map((prepare(`SELECT si.product_id pid, SUM(COALESCE(si.received_qty, si.good_qty) + COALESCE(si.defect_qty, 0)) q
      FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE substr(s.shipped_at, 1, 10) = ? GROUP BY si.product_id`)
    .all(cut) as any[]).map(r => [r.pid, Number(r.q) || 0]));
  const out = new Map<number, number>();
  for (const p of prepare(`SELECT id FROM products`).all() as any[]) {
    const st = openSt(p.id);
    const ready = Math.max(0, st.ready_raw - (adjAfterCut.get(p.id) || 0));
    out.set(p.id, Math.max(0, ready + st.with_members - (shipCut.get(p.id) || 0)));
  }
  return out;
}

/* ช่วงวันรับของของ "รอบเดือน" ในรายงาน Check & Balance (รวมปลายทั้งสองข้าง)
   วันรับของครั้งสุดท้ายของเดือน = จุดแบ่งรอบ (ดู CARRY_BASELINE ใน stockConfig.ts)
     • ตั้งแต่เดือนเริ่มนับ: หลังวันรับครั้งสุดท้ายของเดือนก่อน → สิ้นเดือน (เดือนเริ่มนับเริ่มที่ receiveFrom)
     • ก่อนเดือนเริ่มนับ: ตั้งแต่วันรับครั้งสุดท้ายของเดือนก่อน → ก่อนวันรับครั้งสุดท้ายของเดือนนั้น
       (ต่อกับเดือนเริ่มนับพอดี ใบรับ 30 ต.ค. อยู่ พ.ย. ที่เดียว) */
function receiveRound(m: string): { from: string; to: string } {
  const last = new Map((prepare(`SELECT substr(received_at,1,7) ym, MAX(substr(received_at,1,10)) d FROM receives GROUP BY ym`).all() as any[])
    .map(r => [r.ym, r.d as string]));
  const [y, mo] = m.split('-').map(Number);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const prevEnd = iso(new Date(Date.UTC(y, mo - 1, 0)));
  const monthEnd = iso(new Date(Date.UTC(y, mo, 0)));
  const prevSeam = last.get(prevEnd.slice(0, 7));
  const dayAfter = (d: string) => iso(new Date(Date.parse(d + 'T00:00:00Z') + 86400000));
  const dayBefore = (d: string) => iso(new Date(Date.parse(d + 'T00:00:00Z') - 86400000));
  if (m === CARRY_BASELINE.month) return { from: CARRY_BASELINE.receiveFrom, to: monthEnd };
  if (m > CARRY_BASELINE.month) return { from: dayAfter(prevSeam || prevEnd), to: monthEnd };
  const own = last.get(m);
  return { from: prevSeam || `${m}-01`, to: own ? dayBefore(own) : monthEnd };
}

/* ยอดโหมด "สะสมทั้งหมด" ของหน้า Check & Balance — นับตั้งแต่รอบ ก.ย. (STOCK_CUTOFF) ข้อมูลก่อนหน้าตัดจบ
   • unshipped (ยังไม่ได้ส่ง) = ยอดยกไปรายเดือนล่าสุด คิดจากจุดเริ่มนับเดียวกัน (CARRY_BASELINE) สองโหมดจึงตรงกันเสมอ
   • since_gap = unshipped − (รับเข้า − ส่งออก) = ของค้างจาก ส.ค. ที่ส่งใน ก.ย. (+) และยอดค้างเก่าที่ตัดจบ (−)
   เป็นฟิลด์เพิ่มเฉพาะหน้านี้ — ไม่แตะ available/stock_ready ที่หน้าอื่นและการคิดเงินใช้อยู่ */
function sinceSeptember() {
  const settings = prepare(`SELECT key, value FROM settings`).all() as any[];
  const shipFrom = monthCutoffRange('2026-09', settings).start;
  const baseShipFrom = monthCutoffRange(CARRY_BASELINE.month, settings).start;
  const sumBy = (sql: string, from: string) =>
    new Map((prepare(sql).all(from) as any[]).map(r => [r.pid, Number(r.v) || 0]));
  const recvSql = `SELECT product_id pid, SUM(quantity) v FROM receives WHERE substr(received_at,1,10) >= ? GROUP BY product_id`;
  const shipSql = `SELECT si.product_id pid, SUM(COALESCE(si.received_qty, si.good_qty) + COALESCE(si.defect_qty, 0)) v
    FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE s.shipped_at >= ? GROUP BY si.product_id`;
  const retSql = (col: string) => `SELECT i.product_id pid, SUM(COALESCE(r.${col}, 0)) v
    FROM returns r JOIN issues i ON r.issue_id = i.id WHERE r.returned_at >= ? GROUP BY i.product_id`;
  const recv = sumBy(recvSql, STOCK_CUTOFF), ship = sumBy(shipSql, shipFrom);
  const baseRecv = sumBy(recvSql, CARRY_BASELINE.receiveFrom), baseShip = sumBy(shipSql, baseShipFrom);
  const good = sumBy(retSql('good_qty'), shipFrom), defect = sumBy(retSql('defect_qty'), shipFrom), waste = sumBy(retSql('waste_qty'), shipFrom);
  const recvVar = varianceByProduct({ from: STOCK_CUTOFF }), baseVar = varianceByProduct({ from: CARRY_BASELINE.receiveFrom });
  return (pid: number) => {
    const since_received = (recv.get(pid) || 0) + (recvVar.get(pid) || 0);
    const since_shipped = ship.get(pid) || 0;
    const unshipped = (CARRY_BASELINE.opening[pid] || 0) + (baseRecv.get(pid) || 0) + (baseVar.get(pid) || 0) - (baseShip.get(pid) || 0);
    return { since_received, since_shipped, unshipped, since_gap: unshipped - (since_received - since_shipped),
      since_good: good.get(pid) || 0, since_defect: defect.get(pid) || 0, since_waste: waste.get(pid) || 0 };
  };
}

function computeStockFlow(m: string) {
  // "โหมดเดือน" ใช้รอบ Cut-off ที่ตั้งไว้ (Settings) แทนปฏิทิน 1-สิ้นเดือน ไม่งั้นยอด "ยกมา/ยกไป"
  // จะคาบเกี่ยวหรือขาดช่วงวันระหว่างวันสิ้นสุด Cut-off กับวันสิ้นเดือนปฏิทิน ทำให้ยอดคงเหลือดูงง
  const mSettings = m ? prepare(`SELECT key, value FROM settings`).all() as any[] : [];
  const mRange = m ? monthCutoffRange(m, mSettings) : { start: '', end: '' };
  // รับเข้า/เบิกออก ใช้ "รอบส่งของจริง" (ตรงกับหน้ารับของ/เบิกงาน) · ส่งออก/รับคืน ใช้รอบ Cut-off (ตรงกับหน้าส่งงาน)
  const recvWin = m ? receiveRound(m) : { from: '', to: '' };
  const hasCarry = !!m && m >= CARRY_BASELINE.month;
  const fRecv = m ? ` AND substr(received_at,1,10) >= '${recvWin.from}' AND substr(received_at,1,10) <= '${recvWin.to}'` : '';
  const fIss  = m ? ` AND substr(issued_at,1,10) >= '${recvWin.from}' AND substr(issued_at,1,10) <= '${recvWin.to}'` : '';
  const fRet  = m ? ` AND r.returned_at >= '${mRange.start}' AND r.returned_at <= '${mRange.end}'` : '';
  const fShip = m ? ` AND s.shipped_at >= '${mRange.start}' AND s.shipped_at <= '${mRange.end}'` : '';
  // ยอดยกมา = ยอดตั้งต้น (stockConfig.ts) + รับเข้า − ส่งออก ของรอบตั้งแต่เดือนเริ่มนับ จนถึงก่อนเดือนที่ดู
  const baseShipFrom = hasCarry ? monthCutoffRange(CARRY_BASELINE.month, mSettings).start : '';
  const carrySel = hasCarry ? `,
      COALESCE((SELECT SUM(quantity) FROM receives WHERE product_id = p.id AND substr(received_at,1,10) >= '${CARRY_BASELINE.receiveFrom}' AND substr(received_at,1,10) < '${recvWin.from}'), 0) as carry_recv,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty) + si.defect_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = p.id AND s.shipped_at >= '${baseShipFrom}' AND s.shipped_at < '${mRange.start}'), 0) as carry_ship` : '';

  const products = prepare(`
    SELECT p.id, p.code, p.name, p.unit, p.color, p.project,
      COALESCE((SELECT SUM(quantity)   FROM receives WHERE product_id = p.id${fRecv}), 0) as received,
      COALESCE((SELECT SUM(quantity)   FROM issues   WHERE product_id = p.id${fIss}), 0) as total_issued,
      COALESCE((SELECT SUM(r.good_qty)   FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_good,
      COALESCE((SELECT SUM(r.defect_qty) FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_defect,
      COALESCE((SELECT SUM(r.waste_qty)  FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_waste,
      COALESCE((SELECT SUM(r.ng_cut)     FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_ngcut,
      COALESCE((SELECT SUM(r.ng_factory) FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_ngfac,
      COALESCE((SELECT SUM(r.lost_qty)   FROM returns r JOIN issues i ON r.issue_id = i.id WHERE i.product_id = p.id${fRet}), 0) as ret_lost,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty) + si.defect_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = p.id${fShip}), 0) as shipped,
      COALESCE((SELECT SUM(si.good_qty + si.defect_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = p.id${fShip}), 0) as shipped_recorded,
      COALESCE((SELECT SUM(si.received_qty - si.good_qty) FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = p.id AND si.received_qty IS NOT NULL${fShip}), 0) as recv_diff,
      COALESCE((SELECT SUM(quantity) FROM stock_adjustments WHERE product_id = p.id), 0) as adj_total${carrySel}
    FROM products p WHERE p.active = 1
  `).all() as any[];

  const status = m ? null : computeStockStatus();
  const since = m ? null : sinceSeptember();
  const fOpen = m ? null : factoryOpening();
  // ส่วนต่าง "รับจริง − ใบส่งของ" ของช่วงที่กำลังดู และของยอดยกมา (ก่อนเริ่มเดือน)
  const flowVar = m ? varianceByProduct({ from: recvWin.from, to: recvWin.to }) : varianceByProduct();
  const carryVar = hasCarry ? varianceByProduct({ from: CARRY_BASELINE.receiveFrom, before: recvWin.from }) : new Map<number, number>();
  const rows = products.map(p0 => {
    const p = { ...p0,
      received: (p0.received || 0) + (flowVar.get(p0.id) || 0),
      carry_recv: p0.carry_recv === undefined ? undefined : (p0.carry_recv || 0) + (carryVar.get(p0.id) || 0),
      received_note: p0.received || 0 };
    if (m) {
      // โหมดเดือน: ยอดเคลื่อนไหว + งานคงค้างในระบบ (ยกมา/ยกไป)
      // ยอดคงเหลือ = ยกมา + รับเข้า − ส่งออก (เศษ/งานเสียเป็น byproduct ไม่หักจากยอดเส้น) · เดือนก่อนจุดเริ่มนับไม่มียกมา/ยกไป
      const carry_ready = hasCarry ? (CARRY_BASELINE.opening[p.id] || 0) + (p.carry_recv || 0) - (p.carry_ship || 0) : null;
      const closing_ready = carry_ready === null ? null : carry_ready + (p.received - p.shipped);
      // งานรอแจกจ่าย = รับเข้าเดือนนี้ − เบิกออกเดือนนี้ (ของที่รับเข้ามาในเดือนแต่ยังไม่ได้แจกให้สมาชิก)
      const wait_distribute = Math.max(0, (p.received || 0) - (p.total_issued || 0));
      return { ...p, in_warehouse: null, with_members: null, stock_ready: null, balance: null, ok: true, carry_ready, closing_ready, wait_distribute };
    }
    // ภาพรวมสะสม: ในคลัง / กับสมาชิก / พร้อมส่ง ใช้ชุดเดียวกับ "สถานะงาน ณ วันนี้" (computeStockStatus)
    // ทุกหน้าที่อ่านยอดเหล่านี้ (จัดลังส่งงาน, สต็อกสินค้า เข้า-ออก, สต็อค & ตรวจสอบ, ช่องคงคลังตอนเบิก) จะเห็นเลขเดียวกัน
    const st = status!(p.id);
    const in_warehouse = st.wait_distribute;   // รับเข้าแล้ว รอเบิกให้สมาชิก
    const with_members = st.with_members;      // เบิกไปแล้ว ยังคืนไม่ครบ
    const stock_ready  = st.ready;             // คืนแล้ว รอส่งโรงงาน
    // ของที่ยังอยู่ที่กลุ่มจริง = รับเข้าสะสม ± ยอดปรับสต็อก − ส่งออกสะสม − ของที่เศษ/หายไปแล้ว
    // (เศษ/หายเลิกใช้แล้ว เหลือแต่รายการเก่า — ถือว่าออกจากกลุ่มไปแล้วเหมือนส่งออก ไม่ต้องโชว์เป็นแถวแยก
    //  ผลรวม รอรับกลับ + รอแจกจ่าย + พร้อมส่ง จึงเท่ากับยอดนี้พอดี)
    const adj = p.adj_total || 0;
    // = รอแจกจ่าย + รอรับกลับ + พร้อมส่ง (ผลรวม 3 แถวที่โชว์ ตรงกันเสมอ)
    const available = in_warehouse + with_members + stock_ready;
    const balance = p.received + adj - in_warehouse - with_members - stock_ready - p.shipped - p.ret_waste - (p.ret_lost || 0);
    const sn = since!(p.id);
    const unshipped_ready = sn.unshipped - in_warehouse - with_members;   // พร้อมส่งของหน้า Check & Balance
    return { ...p, in_warehouse, with_members, stock_ready, available, balance, factory_open: fOpen!.get(p.id) || 0,
      wait_raw: st.wait_raw, ready_raw: st.ready_raw, ok: st.ready_raw >= 0, ...sn, unshipped_ready };
  });

  const incoming = prepare(`
    SELECT rv.received_at, rv.code, rv.factory_ref, rv.quantity,
      p.name as product_name, p.unit, p.code as product_code
    FROM receives rv JOIN products p ON rv.product_id = p.id
    ${m ? `WHERE rv.received_at >= '${mRange.start}' AND rv.received_at <= '${mRange.end}'` : ''}
    ORDER BY rv.received_at DESC, rv.id DESC LIMIT 200
  `).all();

  // เดือนที่มีข้อมูลจริง (สำหรับ dropdown filter)
  const months = (prepare(`
    SELECT DISTINCT ym FROM (
      SELECT substr(received_at,1,7) ym FROM receives
      UNION SELECT substr(issued_at,1,7) FROM issues
      UNION SELECT substr(returned_at,1,7) FROM returns
      UNION SELECT substr(shipped_at,1,7) FROM shipments
    ) WHERE ym IS NOT NULL AND ym != '' ORDER BY ym DESC
  `).all() as any[]).map(r => r.ym);

  // เดือนที่จบไปแล้ว หัวคอลัมน์ "งานรอส่งออก" บนหน้าเว็บ/Excel มีข้อความในวงเล็บต่อท้าย
  const carried_over = !!m && m < todayThai().slice(0, 7);
  return { products: rows, incoming, month: m || null, months, has_carry: hasCarry, carried_over };
}

router.get('/stock-flow', (req, res) => {
  const m = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)) ? req.query.month : '';
  res.json(computeStockFlow(m));
});

/* ── แตกยอด "สถานะงาน ณ วันนี้" เป็นรายสมาชิก (คลิกตัวเลขในบัตรสต็อก) ──────────────
   kind=with_members : รอรับกลับจากสมาชิก = ใบเบิกที่ยังคืนไม่ครบ แยกรายสมาชิก/รายใบ (สูตรเดียวกับ computeStockStatus → รวมเท่ายอดในบัตร)
   kind=ready        : พร้อมส่งโรงงาน = ของที่สมาชิกคืนแล้วรอส่ง — ยอดคืนสะสมไม่ได้ผูกกับสมาชิกตอนส่งออก จึงสมมติว่า
                       ส่งของเก่าก่อน (FIFO) ที่เหลืออยู่จึงเป็นของที่คืนล่าสุด ไล่จากล่าสุดย้อนหลังจนครบยอดพร้อมส่ง
                       ส่วนที่ยอดคืนไม่ครอบคลุม (ยอดยกมา/ปรับยอดสต็อก) แสดงแยกเป็น "ไม่ระบุสมาชิก" */
router.get('/stock-status-breakdown', (req, res) => {
  const pid = Number(req.query.product_id);
  const kind = req.query.kind === 'ready' ? 'ready' : 'with_members';
  const product = prepare(`SELECT id, code, name, unit, color FROM products WHERE id = ?`).get(pid) as any;
  if (!product) return res.status(404).json({ error: 'ไม่พบสินค้า' });
  const st = computeStockStatus()(pid);
  const byMember = new Map<number | string, any>();
  const member = (r: any) => {
    if (!byMember.has(r.mid)) byMember.set(r.mid, { member_id: r.mid, code: r.mcode, name: r.mname, nickname: r.mnick, qty: 0, items: [] as any[] });
    return byMember.get(r.mid);
  };

  let total = 0, unassigned = 0, totalRaw: number | null = null, stockReady: number | null = null, lastShip: string | null = null;
  const adjustments: { kind: string; label: string; qty: number; date?: string }[] = [];   // บรรทัดที่ไม่ใช่ของสมาชิก (พร้อมส่งเท่านั้น)
  if (kind === 'with_members') {
    const rows = prepare(`
      SELECT m.id mid, m.code mcode, m.name mname, m.nickname mnick, i.id iid, i.code icode, substr(i.issued_at, 1, 10) d,
        i.quantity q, COALESCE(rt.t, 0) ret
      FROM issues i JOIN members m ON i.member_id = m.id
      LEFT JOIN (SELECT issue_id, SUM(COALESCE(good_qty,0) + COALESCE(defect_qty,0) + COALESCE(waste_qty,0) + COALESCE(lost_qty,0)) t
                 FROM returns GROUP BY issue_id) rt ON rt.issue_id = i.id
      WHERE i.product_id = ? AND i.quantity > COALESCE(rt.t, 0)
      ORDER BY i.issued_at, i.id`).all(pid) as any[];
    for (const r of rows) {
      const left = Number(r.q) - Number(r.ret);
      const m = member(r);
      m.qty += left; total += left;
      m.items.push({ date: r.d, code: r.icode, issued: Number(r.q), returned: Number(r.ret), qty: left });
    }
    total = st.with_members;   // ตรงกับบัตรเสมอ (ผลรวมแถวด้านบนคำนวณด้วยสูตรเดียวกัน)
  } else {
    /* พร้อมส่งโรงงาน แยกตามคนที่คืน — ยอดรวม = เลขเดียวกับบัตรสต็อกเสมอ (กองของที่คืนแล้ว — readyPiles)
         รายชื่อ = งานที่คืนมาหลังส่งงานครั้งล่าสุด (เต็มจำนวน ไม่เดาตัดยอดครึ่งๆ)
         + บรรทัด "ค้างจากการส่งครั้งก่อน" = ของที่ส่งครั้งล่าสุดแล้วยังเหลือ (ส่งไม่หมด) — ไม่รู้ว่าของใคร
       ระบบไม่รู้ว่าแต่ละครั้งที่ส่งออกหยิบงานของใครไป จึงไม่แบ่งยอดที่ค้างให้ใครคนหนึ่ง */
    /* ไล่กองของพร้อมส่งทีละรายการคืน (กติกาเดียวกับ readyPiles — ผลรวมจึงเท่ายอดในบัตร)
         ส่งออก = หยิบของที่คืนมาก่อนออกไปก่อน (FIFO) → ของที่ยังเหลือในกอง = ของที่คืนล่าสุด รู้ได้ว่าของใคร คืนวันไหน
         • คืนหลังส่งงานครั้งล่าสุด  → section 'new'
         • คืนก่อน/วันส่งครั้งล่าสุด แต่ยังไม่ได้ส่ง (ส่งไม่หมด) → section 'carried' = พร้อมส่งรอบถัดไป ระบุตัวตนได้
         • ยอดยกมา ณ วันเริ่มนับ / ปรับยอดสต็อกเพิ่ม → ไม่ระบุว่าของใคร */
    const pile = readyPiles().get(pid) || { ready: 0, lastShip: null, leftover: 0, adjAfterShip: false };
    lastShip = pile.lastShip;
    const cut = String(STOCK_CUTOFF).slice(0, 10);
    const cutTH = cut.split('-').reverse().slice(0, 2).map(Number).join('/');
    type Ent = { d: string; t: number; q: number; r?: any; label?: string };
    const ev: Ent[] = [];
    for (const r of prepare(`
      SELECT m.id mid, m.code mcode, m.name mname, m.nickname mnick, r.id rid, r.code rcode, substr(r.returned_at, 1, 10) d,
        substr(i.issued_at, 1, 10) issued_d, i.code icode,
        COALESCE(r.good_qty,0) + COALESCE(r.defect_qty,0) q
      FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id
      WHERE i.product_id = ? AND r.returned_at >= ? AND COALESCE(r.good_qty,0) + COALESCE(r.defect_qty,0) > 0
      ORDER BY r.returned_at, r.id`).all(pid, cut) as any[]) ev.push({ d: r.d, t: 0, q: Number(r.q) || 0, r });
    for (const s of prepare(`SELECT substr(s.shipped_at, 1, 10) d, SUM(COALESCE(si.received_qty, si.good_qty) + COALESCE(si.defect_qty, 0)) q
        FROM shipment_items si JOIN shipments s ON si.shipment_id = s.id WHERE si.product_id = ? AND s.shipped_at >= ? GROUP BY d`).all(pid, cut) as any[])
      ev.push({ d: s.d, t: 1, q: Number(s.q) || 0 });
    let adjAfterCut = 0;
    for (const a of prepare(`SELECT substr(adjusted_at, 1, 10) d, SUM(quantity) q FROM stock_adjustments
        WHERE product_id = ? AND adjusted_at >= ? GROUP BY d`).all(pid, cut) as any[]) {
      ev.push({ d: a.d, t: 2, q: Number(a.q) || 0 }); adjAfterCut += Number(a.q) || 0;
    }
    ev.sort((a, b) => a.d.localeCompare(b.d) || a.t - b.t);
    const queue: { d: string; q: number; full: number; r?: any; label: string }[] = [];
    const take = (n: number) => {   // หยิบของเก่าสุดออกจากกองก่อน
      while (n > 0.0001 && queue.length) {
        const h = queue[0], k = Math.min(h.q, n);
        h.q -= k; n -= k;
        if (h.q <= 0.0001) queue.shift();
      }
    };
    const open0 = Math.max(0, computeStockStatus(cut)(pid).ready_raw - adjAfterCut);   // = ยอดตั้งต้นใน readyPiles
    if (open0 > 0) queue.push({ d: cut, q: open0, full: open0, label: `ยอดยกมา ณ ${cutTH}` });
    for (const e of ev) {
      if (e.t === 0) queue.push({ d: e.d, q: e.q, full: e.q, r: e.r, label: '' });
      else if (e.t === 1) take(e.q);
      else if (e.q > 0) queue.push({ d: e.d, q: e.q, full: e.q, label: 'ปรับยอดสต็อก (เพิ่ม)' });
      else take(-e.q);
    }
    const byKey = new Map<string, any>();
    for (const h of queue) {
      if (h.q <= 0.0001) continue;
      if (!h.r) { adjustments.push({ kind: 'leftover', qty: h.q, label: h.label, date: h.label.startsWith('ปรับ') ? h.d : undefined }); continue; }
      const section = lastShip && h.d <= lastShip ? 'carried' : 'new';
      const key = `${section}-${h.r.mid}`;
      if (!byKey.has(key)) byKey.set(key, { member_id: h.r.mid, section, code: h.r.mcode, name: h.r.mname, nickname: h.r.mnick, qty: 0, items: [] as any[] });
      const m = byKey.get(key);
      m.qty += h.q;
      m.items.push({ date: h.d, issued_date: h.r.issued_d, issue_code: h.r.icode, code: h.r.rcode, returned: h.full, qty: h.q, partial: h.q < h.full - 0.0001 });
    }
    for (const [k, m] of byKey) byMember.set(k, m);
    total = pile.ready;
    stockReady = pile.ready;
  }
  // พร้อมส่ง: คืนหลังส่งครั้งล่าสุดขึ้นก่อน แล้วตามด้วยของค้างจากรอบก่อน
  const secRank = (m: any) => (m.section === 'carried' ? 1 : 0);
  const members = [...byMember.values()].sort((a, b) => secRank(a) - secRank(b) || b.qty - a.qty || String(a.code).localeCompare(String(b.code)));
  res.json({ product, kind, total, total_raw: totalRaw, members, unassigned, adjustments,
    stock_ready: stockReady, last_ship: lastShip,   // พร้อมส่ง: ยอดในบัตรสต็อก + วันส่งงานครั้งล่าสุด (หน้าเว็บบอกส่วนต่างเป็นหมายเหตุ)
    note: null });
});

// Export ตารางตรวจสอบสต็อค (Check & Balance) เป็นไฟล์ Excel
router.post('/stock-flow-export', (req, res) => {
  const body = req.body || {};
  const m = typeof body.month === 'string' && /^\d{4}-\d{2}$/.test(body.month) ? body.month : '';
  const data = computeStockFlow(m);

  const root = process.cwd();
  const script = path.join(root, 'server', 'scripts', 'stock_export.py');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `stock-${m || 'all'}.xlsx`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(data), 'utf-8');

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], {
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="stock-${m || 'all'}.xlsx"`);
    const stream = fs.createReadStream(xlsxFile);
    stream.pipe(res);
    stream.on('close', cleanup);
  });
});

// Export "ตรวจสอบยอดงาน" (รับ-ส่งโรงงาน รายเดือน) — ตัวเลขคิดจากหน้าสต็อกเข้า-ออก ที่นี่แค่จัดไฟล์ Excel ไม่แตะฐานข้อมูล
router.post('/factory-check-export', (req, res) => {
  const body = req.body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.start || '')) || !Array.isArray(body.groups) || !Array.isArray(body.days)) {
    return res.status(400).json({ error: 'ข้อมูลส่งออกไม่ครบ' });
  }
  const root = process.cwd();
  const script = path.join(root, 'server', 'scripts', 'factory_check_export.py');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fcheck-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, 'factory-check.xlsx');
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(body), 'utf-8');

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="factory-check.xlsx"');
    const stream = fs.createReadStream(xlsxFile);
    stream.pipe(res);
    stream.on('close', cleanup);
  });
});

// ── Monthly payroll with deductions ────────────────────────────────────────
router.get('/payroll-monthly', (req, res) => {
  const { month } = req.query; // YYYY-MM
  if (!month) return res.status(400).json({ error: 'กรุณาระบุเดือน (YYYY-MM)' });

  const settings = prepare(`SELECT key, value FROM settings`).all() as any[];
  const cfg = Object.fromEntries((settings as any[]).map((s: any) => [s.key, s.value]));
  const groupDeductPct = parseFloat(cfg.group_deduction_percent || '0') / 100;
  const pol = loadWagePolicy(cfg);

  const rawMembers = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.staff_no as member_staff_no, m.name as member_name, m.nickname as member_nickname,
      m.bank_name, m.bank_account,
      COALESCE(SUM(${WAGE_SQL}), 0) as gross_wage,
      COALESCE(SUM(r.ng_cut), 0) as ng_cut_qty,
      COALESCE(SUM(r.ng_rope), 0) as ng_rope_qty,
      COALESCE(SUM(r.rework_qty), 0) as rework_qty
    FROM returns r
    JOIN issues i ON r.issue_id = i.id
    JOIN members m ON i.member_id = m.id
    JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle = ?
    GROUP BY m.id ORDER BY (m.staff_no IS NULL), m.staff_no, m.code
  `).all(...wageParams(pol), month) as any[];
  const penRows = computePenalties(pol, { cycle: String(month) });

  // จำนวนสายไฟแต่ละชนิดที่ตัด (งานดี + NG ที่ได้ค่าแรงเต็ม) ต่อสมาชิก ในรอบจ่ายนี้ — ใช้แสดงในตารางค่าแรง
  const productRows = prepare(`
    SELECT m.id as member_id, p.name as product_name, p.color, p.unit,
      COALESCE(SUM(r.good_qty + ${EXTRA_PAID_SQL}), 0) as qty
    FROM returns r
    JOIN issues i ON r.issue_id = i.id
    JOIN members m ON i.member_id = m.id
    JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle = ? AND (r.good_qty + ${EXTRA_PAID_SQL}) > 0
    GROUP BY m.id, p.id
    ORDER BY CASE WHEN p.name LIKE '%ป้ายขาวสั้น%' THEN 1 ELSE 0 END, p.name
  `).all(month) as any[];
  const productsByMember: Record<number, any[]> = {};
  for (const r of productRows) {
    (productsByMember[r.member_id] ??= []).push({ name: r.product_name, color: r.color, unit: r.unit, qty: r.qty });
  }

  const members = rawMembers.map((m: any) => {
    const mine = penRows.filter(p => p.member_id === m.member_id);
    const ng_deduction = mine.reduce((s, p) => s + p.amount, 0);   // ค่าปรับ NG ตามกติกาของรอบนั้น (wagePolicy.ts)
    const ng_excess_qty = mine.reduce((s, p) => s + p.legacy_excess, 0);
    // ค่าแรงสมาชิกปัดขึ้นเต็มบาท
    // NG ครั้งที่เท่าไหร่บ้างที่หักในรอบนี้ (นับสะสม) เช่น [2, 3]
    const ng_strikes = [...new Set(mine.filter(p => p.strike).map(p => p.strike as number))].sort((a, b) => a - b);
    return { ...m, ng_excess_qty, ng_strikes, ng_deduction, deductions: deductionLines(mine, pol),
      total_wage: Math.ceil(m.gross_wage - ng_deduction), products: productsByMember[m.member_id] || [] };
  });

  const total_wage = members.reduce((s: number, m: any) => s + m.total_wage, 0);
  const total_ng_deduction = members.reduce((s: number, m: any) => s + m.ng_deduction, 0);
  const group_deduction = total_wage * groupDeductPct;

  // รายได้ที่ได้รับจาก Amphenol ในเดือนนั้น (จากยอดส่งออก/รับจริง × ราคาที่โรงงานจ่าย)
  const monthRevenue = monthRevenueOf(String(month));   // หลังหักงาน NG ที่โรงงานแจ้ง (สูตรเดียวกับใบแจ้งหนี้)

  // ค่าตอบแทนผู้บริหาร — ใช้ค่ากำหนดรายเดือนถ้ามี ไม่งั้นคิดอัตโนมัติจากรายได้เดือนนั้น
  const managersWithComp = managerCompForMonth(String(month));
  const total_manager_comp = managersWithComp.reduce((s: number, m: any) => s + (m.computed || 0), 0);
  // เงินที่จ่ายสมาชิก = ค่าแรง − หักกองกลาง (ค่าตอบแทนผู้บริหารมาจากรายได้กลุ่ม ไม่หักจากค่าแรงสมาชิก)
  const net_payout = total_wage - group_deduction;

  res.json({
    month,
    // หน้าเว็บเลือกคอลัมน์ค่าปรับให้ตรงกติกาของรอบ (กติกาใหม่ = งานจากล็อตตั้งแต่ 28 ส.ค. 2569)
    ng_policy: penRows.some(p => !p.legacy) || String(month) >= '2026-09' ? 'tiered' : 'legacy',
    members,
    total_wage,
    month_revenue: monthRevenue,
    total_ng_deduction,
    group_deduction_pct: groupDeductPct * 100,
    group_deduction,
    managers: managersWithComp,
    total_manager_comp,
    net_payout,
  });
});

// ── รายงานเบิกงาน/ส่งงานรายบุคคล (PDF รวมทุกคนในไฟล์เดียว) ─────────────────
// รวมรายการรับคืนของแต่ละคนที่ถูกจ่ายค่าแรงในรอบนี้ (r.pay_cycle = month) เรียงตามวันที่
// พร้อมยอดที่คืนหลังเส้นตัดยอด (เส้นตาย) ของเดือนนี้ ซึ่งถูกยกไปจ่ายรอบเดือนถัดไปโดยอัตโนมัติ
function buildPayrollDetail(month: string) {
  const settings = prepare(`SELECT key, value FROM settings`).all() as any[];
  const cfg = Object.fromEntries(settings.map((s: any) => [s.key, s.value]));
  const pol = loadWagePolicy(cfg);
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(settings);
  const cutoff = computeCutoff(month, holidays, overrides, cutoffDay);
  const cutoffStart = payCycleWindow(month, holidays, overrides, cutoffDay).start;
  const nextM = nextMonth(month);

  const rawMembers = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.staff_no as member_staff_no, m.name as member_name, m.nickname as member_nickname,
      m.bank_name, m.bank_account,
      COALESCE(SUM(${WAGE_SQL}), 0) as gross_wage,
      COALESCE(SUM(r.ng_cut), 0) as ng_cut_qty
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle = ?
    GROUP BY m.id ORDER BY (m.staff_no IS NULL), m.staff_no, m.code
  `).all(...wageParams(pol), month) as any[];
  const penRows = computePenalties(pol, { cycle: month });

  const detailRowsStmt = prepare(`
    SELECT r.code as return_code, r.returned_at, i.code as issue_code, i.id as issue_id, i.quantity as issue_qty, ${firstQtySql('i')} as issue_first_qty,
      i.issued_at, i.lot_date,
      p.name as product_name, p.color, p.unit, p.wage_per_unit,
      r.good_qty, r.ng_cut, r.ng_factory, r.ng_rope, r.rework_qty, r.waste_qty, r.lost_qty, r.uncut_qty, r.notes, r.ng_note, r.kind
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND r.pay_cycle = ?
    ORDER BY i.issued_at, r.id
  `);
  const carryRowsStmt = prepare(`
    SELECT r.code as return_code, r.returned_at, i.code as issue_code, i.issued_at, i.lot_date,
      p.name as product_name, p.color, p.unit, p.wage_per_unit,
      r.good_qty, r.ng_cut, r.ng_factory, r.ng_rope, r.rework_qty, r.waste_qty, r.lost_qty
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND r.returned_at > ? AND r.returned_at LIKE ?
    ORDER BY i.issued_at, r.id
  `);

  // งานที่เบิกในรอบนี้ แต่คืนหลังวันตัดยอด → ค่าแรงไปอยู่รอบถัดไป (บอกสมาชิกสั้นๆ ในใบเสร็จว่าทำไมได้เท่านี้)
  // เฉพาะใบเบิกก่อน "วันรับของจากโรงงานครั้งสุดท้ายของเดือน" — งานรอบรับ-ส่งสุดท้าย (เช่น เบิก 30 ก.ย.)
  // เป็นของรอบหน้าอยู่แล้ว ไม่ต้องบอกว่ายกไป (เจ้าของขอ)
  const lastRecv = (prepare(`SELECT MAX(substr(received_at, 1, 10)) d FROM receives WHERE received_at LIKE ?`).get(`${month}%`) as any)?.d as string | null;
  const carryEnd = (() => {
    if (!lastRecv) return cutoff;
    const x = new Date(lastRecv + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1);
    const dayBefore = x.toISOString().slice(0, 10);
    return dayBefore < cutoff ? dayBefore : cutoff;
  })();
  // ฝั่งยกมา (*) ใช้กติกาเดียวกัน: งานรอบรับ-ส่งสุดท้ายของเดือนก่อน (ตั้งแต่วันรับของครั้งสุดท้ายของเดือนก่อน) เป็นของรอบนี้อยู่แล้ว
  const prevLastRecv = (prepare(`SELECT MAX(substr(received_at, 1, 10)) d FROM receives WHERE received_at LIKE ?`).get(`${prevMonth(month)}%`) as any)?.d as string | null;
  const carryInBefore = prevLastRecv && prevLastRecv < cutoffStart ? prevLastRecv : cutoffStart;
  const carryOutStmt = prepare(`
    SELECT substr(i.issued_at, 1, 10) as issued_at, i.lot_date, substr(r.returned_at, 1, 10) as returned_at, p.name as product_name, p.wage_per_unit, r.pay_cycle,
      r.good_qty, r.ng_cut, r.ng_factory, r.ng_rope, r.rework_qty, r.waste_qty, r.lost_qty, r.kind
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN products p ON i.product_id = p.id
    WHERE i.member_id = ? AND r.pay_cycle > ? AND substr(i.issued_at, 1, 10) BETWEEN ? AND ?
    ORDER BY i.issued_at, p.name
  `);

  const lineWage = (r: any) => returnWage(r, r.wage_per_unit, pol);

  const members = rawMembers.map((m: any) => {
    const mine = penRows.filter(p => p.member_id === m.member_id);
    const ng_deduction = mine.reduce((s, p) => s + p.amount, 0);
    const ng_excess_qty = mine.reduce((s, p) => s + p.legacy_excess, 0);
    // บรรทัดหัก/เตือนในใบเสร็จ — รอบเก่าเป็นบรรทัด "NG เกินเกณฑ์" แบบเดิม รอบใหม่แยก NG ตัดโดนสายไฟครั้งที่ 1/2/3, NG ดึงเชือก
    const deductions = deductionLines(mine, pol);
    const total_wage = Math.ceil(m.gross_wage - ng_deduction);
    // carried_in = งานเบิกก่อนรอบนี้ที่คืนหลังวันตัดยอดรอบก่อน จึงได้ค่าแรงในรอบนี้
    const rows = (detailRowsStmt.all(m.member_id, month) as any[])
      .map(r => ({ ...r, wage: lineWage(r), ng_paid_qty: extraPaidQty(r), carried_in: String(r.issued_at).slice(0, 10) < carryInBefore }));
    const carryOutAgg = new Map<string, any>();
    for (const r of carryOutStmt.all(m.member_id, month, cutoffStart, carryEnd) as any[]) {
      const k = `${r.issued_at}|${r.product_name}`;
      const e = carryOutAgg.get(k) || { issued_at: r.issued_at, product_name: r.product_name, pay_cycle: r.pay_cycle, qty: 0, wage: 0, returned: [] as string[] };
      e.qty += (Number(r.good_qty) || 0) + extraPaidQty(r); e.wage += lineWage(r);
      if (r.returned_at && !e.returned.includes(r.returned_at)) e.returned.push(r.returned_at);
      carryOutAgg.set(k, e);
    }
    const carry_out = [...carryOutAgg.values()].filter(e => e.qty > 0 || e.wage > 0);
    const carryRaw = (carryRowsStmt.all(m.member_id, cutoff, `${month}%`) as any[]).map(r => ({ ...r, wage: lineWage(r) }));
    const carry_subtotal = carryRaw.reduce((s, r) => s + r.wage, 0);
    // ยอดค่าแรง/จำนวนที่ตัด แยกตามชนิดสายไฟ (เฉพาะรอบจ่ายนี้) — ใช้แสดงเป็นคอลัมน์แยกในตารางสรุปรวม
    const productAgg: Record<string, { name: string; color: string; wage: number; qty: number }> = {};
    for (const r of rows) {
      if (!productAgg[r.product_name]) productAgg[r.product_name] = { name: r.product_name, color: r.color, wage: 0, qty: 0 };
      productAgg[r.product_name].wage += r.wage;
      productAgg[r.product_name].qty += r.good_qty + (r.ng_paid_qty || 0);
    }
    return {
      ...m, ng_excess_qty, ng_deduction, deductions, total_wage, rows,
      carry_rows: carryRaw, carry_subtotal, carry_out,
      product_wages: Object.values(productAgg),
    };
  });

  return {
    month, cutoff, cutoff_start: cutoffStart, next_month: nextM,
    org_name: cfg.bill_vender_name || 'วิสาหกิจชุมชนกลุ่มพัฒนาคุณภาพชีวิต ตำบลโคกม่วง',
    ng_penalty_rate: pol.legacyRate,
    // อัตราค่าปรับครั้งถัดไป — ใบแจ้งเตือนบอกสมาชิกว่าถ้าเกิดอีกจะโดนปรับเส้นละเท่าไร
    ng_rates: { group2: pol.groupRate2, group3: pol.groupRate3, rope: pol.ropeRate, late2: pol.lateRate2 },
    rework_pct: pol.reworkPct,   // งานแก้ไข หักค่าแรงกี่ส่วน (0.5 = 50%) — ใบเสร็จแสดงเป็นบรรทัดหักแยก
    members,
    total_wage: members.reduce((s: number, m: any) => s + m.total_wage, 0),
  };
}

// ── ตรวจสอบยอดรายบุคคล (กันโกง) ────────────────────────────────────────
// เช็คความผิดปกติของยอดคืนงานแต่ละคนในรอบจ่ายหนึ่งๆ: ยอดต่อวันสูงผิดปกติเทียบกับค่าเฉลี่ยของตัวเอง
// หมายเหตุ: ตรวจจับ "รูปแบบ" ที่น่าสงสัยเท่านั้น ไม่ได้พิสูจน์ยืนยันตัวตนจริง — ใช้ประกอบการตรวจสอบเพิ่มเติม (เช่น โทรสอบถามสมาชิก)
/* ── ความเร็วการตัดของสมาชิก (หน้า สมาชิก) ─────────────────────────────────────
   คิดเฉพาะใบเบิกที่ "คืนครบแล้ว" ในช่วงวันที่เบิกที่เลือก (ใบที่ยังคืนไม่ครบไม่เอามาคิด กันตัวเลขเพี้ยน)
   • ใช้เวลาคืนงาน = วันที่คืนครั้งสุดท้าย − วันที่เบิก (เฉลี่ยทุกใบ · คืนวันเดียวกัน = 0 วัน)
   • ความเร็ว (เส้น/วัน) = จำนวนที่ตัดแล้วของใบเหล่านั้น ÷ จำนวน "วันที่มีงานอยู่ในมือ"
       วันที่มีงานในมือของใบหนึ่ง = ตั้งแต่วันเบิก ถึงก่อนวันคืน (คืนวันเดียวกันนับ 1 วัน)
       ถือหลายใบพร้อมกันนับวันซ้ำครั้งเดียว — คนที่เบิกทีละหลายใบจึงไม่ถูกหารด้วยวันซ้ำๆ จนดูช้ากว่าจริง
   • จำนวนที่ตัดแล้ว = ดี + เสีย/NG + เศษ (ไม่นับที่คืนแบบยังไม่ได้ตัด / ของหาย)
   • นับเป็น "ชุด" ไม่ใช่เส้น: 1 ชุด = ครบทุกชนิดในโครงการเดียวกัน (COT091 ยาว+สั้น = 2 เส้น · COT102 สามสาย = 3 เส้น)
       ชุด = เส้น ÷ จำนวนชนิดในโครงการ — เบิกไม่ครบคู่ก็หารแบบเดียวกัน (เจ้าของกำหนด)
   • ความเร็วสูงสุด = รอบเบิกที่เร็วที่สุด: ใบเบิกวันเดียวกัน = 1 รอบ → ชุดของรอบนั้น ÷ จำนวนวันจนคืนครบทุกใบ (คืนวันเดียวกันนับ 1 วัน)
       คิดเฉพาะรอบที่คืนครบทุกใบแล้ว · speed (เฉลี่ย) = ชุดทั้งหมด ÷ วันที่มีงานในมือ (ตามข้างบน) */
router.get('/member-speed', (req, res) => {
  const iso = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
  const from = iso(req.query.from) || String(STOCK_CUTOFF).slice(0, 10);
  const to = iso(req.query.to) || todayThai();
  const rows = prepare(`
    SELECT m.id mid, m.code, m.name, m.nickname, m.status, i.id iid, substr(i.issued_at, 1, 10) d0, i.quantity q, p.project,
      COALESCE(rt.done, 0) done, COALESCE(rt.cut, 0) cut, rt.last d1
    FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    LEFT JOIN (SELECT issue_id,
        SUM(COALESCE(good_qty,0) + COALESCE(defect_qty,0) + COALESCE(waste_qty,0) + COALESCE(lost_qty,0)) done,
        SUM(COALESCE(good_qty,0) + COALESCE(defect_qty,0) + COALESCE(waste_qty,0)) cut,
        MAX(substr(returned_at, 1, 10)) last
      FROM returns GROUP BY issue_id) rt ON rt.issue_id = i.id
    WHERE substr(i.issued_at, 1, 10) BETWEEN ? AND ? AND i.quantity > 0
  `).all(from, to) as any[];
  const setSize = new Map<string, number>();
  for (const r of prepare(`SELECT project, COUNT(*) n FROM products WHERE project IS NOT NULL AND project != '' GROUP BY project`).all() as any[])
    setSize.set(String(r.project), Number(r.n) || 1);
  const dayMs = 86400000;
  const toDay = (d: string) => Math.round(Date.parse(d + 'T00:00:00Z') / dayMs);
  const by = new Map<number, any>();
  for (const r of rows) {
    const m = by.get(r.mid) || { member_id: r.mid, code: r.code, name: r.name, nickname: r.nickname, status: r.status,
      issues_done: 0, issues_open: 0, qty_done: 0, days_sum: 0, max_days: 0, days: new Set<number>(),
      batches: new Map<string, { sets: number; last: number; open: boolean }>() };
    by.set(r.mid, m);
    const complete = Number(r.done) >= Number(r.q) - 0.0001 && r.d1;
    const bt = m.batches.get(r.d0) || { sets: 0, last: toDay(r.d0), open: false };
    m.batches.set(r.d0, bt);
    if (!complete) { m.issues_open++; bt.open = true; continue; }
    const a = toDay(r.d0), b = Math.max(a, toDay(r.d1));
    const sets = (Number(r.cut) || 0) / (setSize.get(String(r.project)) || 1);   // เป็นชุด
    m.issues_done++; m.qty_done += sets;
    bt.sets += sets; bt.last = Math.max(bt.last, b);
    m.days_sum += b - a; m.max_days = Math.max(m.max_days, b - a);
    for (let x = a; x < Math.max(b, a + 1); x++) m.days.add(x);
  }
  const bestOf = (m: any) => {
    let best = 0, bestDate: string | null = null;
    for (const [d, bt] of m.batches) {
      if (bt.open || bt.sets <= 0) continue;
      const v = bt.sets / Math.max(1, bt.last - toDay(d));
      if (v > best) { best = v; bestDate = d; }
    }
    return { best, bestDate };
  };
  const members = [...by.values()].filter(m => m.issues_done > 0).map(m => ({
    ...(({ best, bestDate }) => ({ max_speed: best, max_speed_date: bestDate }))(bestOf(m)),
    member_id: m.member_id, code: m.code, name: m.name, nickname: m.nickname, status: m.status,
    issues_done: m.issues_done, issues_open: m.issues_open, qty_done: m.qty_done,
    avg_days: m.days_sum / m.issues_done, max_days: m.max_days, work_days: m.days.size,
    speed: m.days.size ? m.qty_done / m.days.size : 0,
  })).sort((a, b) => b.speed - a.speed);
  res.json({ from, to, members });
});

router.get('/member-reconcile', (req, res) => {
  const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
    ? req.query.month : new Date().toISOString().substring(0, 7);

  const pol = loadWagePolicy();

  const rows = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.name as member_name, m.nickname as member_nickname, m.phone,
      r.returned_at, r.good_qty, r.ng_cut, r.ng_factory, r.ng_rope, r.waste_qty, r.lost_qty,
      ${WAGE_SQL} as wage
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle = ?
    ORDER BY m.code, r.returned_at
  `).all(...wageParams(pol), month) as any[];

  const byMember: Record<number, any> = {};
  for (const r of rows) {
    const mm = (byMember[r.member_id] ??= {
      member_id: r.member_id, member_code: r.member_code, member_name: r.member_name,
      member_nickname: r.member_nickname, phone: r.phone,
      total_good: 0, total_ng: 0, total_waste: 0, total_lost: 0, total_wage: 0,
      days: {} as Record<string, number>,
    });
    mm.total_good += r.good_qty;
    mm.total_ng += r.ng_cut + r.ng_factory + (r.ng_rope || 0);
    mm.total_waste += r.waste_qty;
    mm.total_lost += r.lost_qty;
    mm.total_wage += r.wage;
    mm.days[r.returned_at] = (mm.days[r.returned_at] || 0) + r.good_qty;
  }

  const SPIKE_MULTIPLIER = 3;   // วันที่คืนงานมากกว่าค่าเฉลี่ยของตัวเองเกินกี่เท่าถึงจะถือว่าผิดปกติ
  const MIN_DAYS_FOR_FLAG = 3;  // ต้องมีข้อมูลอย่างน้อยกี่วันถึงจะเริ่มเช็ค (กันเคสข้อมูลน้อยเกินไปจนตีความผิด)

  const members = Object.values(byMember).map((mm: any) => {
    const dayEntries = Object.entries(mm.days) as [string, number][];
    const activeDays = dayEntries.length;
    const avgPerDay = activeDays ? mm.total_good / activeDays : 0;
    let maxDay = { date: '', qty: 0 };
    for (const [dt, qty] of dayEntries) if (qty > maxDay.qty) maxDay = { date: dt, qty };
    const spikeRatio = avgPerDay > 0 ? maxDay.qty / avgPerDay : 0;
    const flag_spike = activeDays >= MIN_DAYS_FOR_FLAG && spikeRatio >= SPIKE_MULTIPLIER;
    return {
      member_id: mm.member_id, member_code: mm.member_code, member_name: mm.member_name,
      member_nickname: mm.member_nickname, phone: mm.phone,
      total_good: mm.total_good, total_ng: mm.total_ng, total_waste: mm.total_waste, total_lost: mm.total_lost,
      total_wage: Math.ceil(mm.total_wage),
      active_days: activeDays, avg_per_day: avgPerDay,
      max_day_qty: maxDay.qty, max_day_date: maxDay.date, spike_ratio: spikeRatio, flag_spike,
    };
  }).sort((a: any, b: any) => (b.flag_spike ? 1 : 0) - (a.flag_spike ? 1 : 0) || a.member_code.localeCompare(b.member_code));

  res.json({ month, spike_multiplier: SPIKE_MULTIPLIER, members, flagged_count: members.filter((m: any) => m.flag_spike).length });
});

router.post('/payroll-detail-export', (req, res) => {
  const month = typeof req.body?.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month) ? req.body.month : '';
  if (!month) return res.status(400).json({ error: 'month required' });
  const wantPdf = req.query.format === 'pdf';
  const paperSize = req.body?.paper_size === 'A4' ? 'A4' : 'A5'; // default A5 ตามที่ขอ
  const data: any = buildPayrollDetail(month);
  data.paper_size = paperSize;
  // ต้นฉบับ/คู่ฉบับ เรียงหน้าต่อกัน เฉพาะตอนแปลงเป็น PDF เท่านั้น — ไฟล์ Excel ที่ดาวน์โหลดตรงยังคง 1 ชีต/คนเหมือนเดิม
  data.duplicate_for_pdf = wantPdf;
  // เต็มรูปแบบ (ต้นฉบับ+คู่ฉบับ) หรือตรวจทาน (ต้นฉบับอย่างเดียว) — ผู้ใช้เลือกได้เฉพาะตอน export PDF
  data.include_copy = req.body?.include_copy !== false;
  // ป้าย "REPRINT" มุมซ้ายบน — เลือกได้ทั้ง Excel และ PDF (เผื่อพิมพ์ซ้ำเอกสารที่หายหรือพิมพ์ผิดพลาด)
  data.reprint = req.body?.reprint === true;
  // เวอร์ชันขาวดำ — แปลงสีทุกจุดเป็นเฉดเทาในไฟล์เลย (ประหยัดหมึกสี/เครื่องพิมพ์ไม่มีสี) เลือกได้ทั้ง Excel และ PDF
  data.black_and_white = req.body?.black_and_white === true;
  const root = process.cwd();
  const script = path.join(root, 'server', 'scripts', 'payroll_detail_export.py');
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'payroll-detail-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `payroll-detail-${month}.xlsx`);
  const pdfFile = path.join(tmpDir, `payroll-detail-${month}.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(data), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    if (!wantPdf) return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `payroll-detail-${month}.xlsx`);

    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 120000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', () => {
      clearTimeout(killTimer);
      if (!fs.existsSync(pdfFile)) { cleanup(); return res.status(500).json({ error: 'pdf convert failed', detail: psErr }); }
      sendFile(pdfFile, 'application/pdf', `payroll-detail-${month}.pdf`);
    });
  });
});

// ── Cross-Check ค่าแรง & เงินกันข้ามเดือน ─────────────────────────────────
// กระทบยอดค่าแรง 2 วิธี (วางบิล/ส่งออก  vs  ใบเบิก/รับคืน) ให้ตรงกันเป๊ะ + คำนวณเงินกันข้ามเดือน
// รอบจ่ายแรกที่เงินกันข้ามเดือนคิดจากยอดพร้อมส่งจริง (ดู buildWageReconcile) — รอบก่อนหน้านี้คงสูตรเดิมตามที่ขอ
const RESERVE_READY_STOCK_FROM = '2026-09';

function buildWageReconcile(m: string) {
  const settingsRows = prepare(`SELECT key, value FROM settings`).all() as any[];
  const cfg = Object.fromEntries(settingsRows.map((s: any) => [s.key, s.value]));
  const pol = loadWagePolicy(cfg);
  const monthStart = `${m}-01`;
  const nextStart = `${nextMonth(m)}-01`;
  const mk = `${m}%`;

  // ช่วงของ "รอบจ่าย" (pay cycle) ตามเส้นตัดยอดที่ตั้งไว้ — ใช้เฉพาะคำนวณสต๊อก/เงินกันข้ามเดือน
  // (แยกจาก ret_good_cal/ship_good_cal ที่ต้องอิงเดือนปฏิทินล้วนๆ เพื่อให้ตรงใบแจ้งหนี้/สมการกระทบยอด)
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(settingsRows);
  const cycle = payCycleWindow(m, holidays, overrides, cutoffDay);
  const cycleEndExclusive = (() => { const d = new Date(cycle.end); d.setDate(d.getDate() + 1); return d.toISOString().split('T')[0]; })();

  const rows = prepare(`
    SELECT p.id, p.name, p.color, p.unit, p.wage_per_unit as wage,
      -- คืนงานดี ตามรอบจ่าย (payroll / pay_cycle)
      COALESCE((SELECT SUM(r.good_qty)   FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_good_cyc,
      COALESCE((SELECT SUM(r.ng_factory) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_ngfac_cyc,
      COALESCE((SELECT SUM(r.lost_qty)   FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_lost_cyc,
      COALESCE((SELECT SUM(r.ng_cut + r.ng_rope) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_ngcut_cyc,
      COALESCE((SELECT SUM(${NG_PAID_SQL}) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_ngpaid_cyc,
      COALESCE((SELECT SUM(r.rework_qty) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.pay_cycle=?),0) as ret_rework_cyc,
      -- คืนงานดี ตามวันปฏิทิน (physical, ใช้กระทบกับยอดวางบิล — ห้ามเปลี่ยนไปอิงเส้นตัดยอด)
      COALESCE((SELECT SUM(r.good_qty)   FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.returned_at>=? AND r.returned_at<?),0) as ret_good_cal,
      -- ส่งออกงานดี ตามเดือนปฏิทิน (billing) — ยอดโรงงานรับจริงถ้ามี
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at LIKE ?),0) as ship_good_cal,
      -- สต๊อกงานดี (คืนแล้วรอส่ง) ณ วันเริ่ม/วันตัดยอดของ "รอบจ่าย" นี้ — ใช้คำนวณเงินกันข้ามเดือน (เปลี่ยนตามเส้นตัดยอดที่ตั้งไว้)
      COALESCE((SELECT SUM(r.good_qty)   FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.returned_at<?),0) as ret_good_bef,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at<?),0) as ship_good_bef,
      COALESCE((SELECT SUM(r.good_qty)   FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id AND r.returned_at<?),0) as ret_good_upto,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id AND s.shipped_at<?),0) as ship_good_upto
    FROM products p WHERE p.active=1
  `).all(m, m, m, m, m, m, monthStart, nextStart, mk, cycle.start, cycle.start, cycleEndExclusive, cycleEndExclusive) as any[];

  /* เงินกันข้ามเดือน = สต็อกที่สมาชิกคืนแล้วรอส่งโรงงาน × ค่าแรง/หน่วย
     • ตั้งแต่รอบ ก.ย. 2569: ใช้ "ยอดพร้อมส่งจริง" ณ วันเริ่ม/วันปิดรอบจ่าย (ชุดเดียวกับหน้าสต็อกสินค้า/จัดลัง)
       ไม่มีติดลบ และรวมยอดปรับสต็อกด้วยมือแล้ว
     • รอบก่อนหน้า: คงสูตรเดิม (คืนงานดีสะสม − ส่งออกสะสม) ไม่แตะของอดีต
       สูตรเดิมพาความคลาดเคลื่อนของข้อมูลช่วงแรกติดมาด้วย เช่นป้ายชมพูติดลบ −2,868 ป้ายขาว 2,794 ทั้งที่ของจริงเป็น 0
       และรอบ ก.ย. ออกมาติดลบ −5,804 บาท */
  const readyBasis = m >= RESERVE_READY_STOCK_FROM;
  const openStock = readyBasis ? computeStockStatus(cycle.start) : null;
  const closeStock = readyBasis ? computeStockStatus(cycleEndExclusive) : null;

  const products = rows.map((p: any) => {
    const wage = p.wage || 0;
    const fg_open = openStock ? openStock(p.id).ready : p.ret_good_bef - p.ship_good_bef;    // สต๊อกงานดี ต้นรอบจ่าย
    const fg_close = closeStock ? closeStock(p.id).ready : p.ret_good_upto - p.ship_good_upto; // สต๊อกงานดี ปลายรอบจ่าย
    const dFG = (p.ret_good_cal - p.ship_good_cal);            // ใช้ตัวเลขปฏิทินล้วนๆ ให้สมการกระทบยอดตรงกับยอดวางบิลเป๊ะ (ไม่ผูกกับเส้นตัดยอด)
    const wage_billed = p.ship_good_cal * wage;               // A
    const wage_dFG = dFG * wage;                               // ΔFG
    const wage_timing = (p.ret_good_cyc - p.ret_good_cal) * wage;  // T (เหลื่อมรอบตัดยอด)
    // X — ส่วนที่ไม่ได้อยู่ใน "งานดี": NG โรงงาน/หาย (เต็ม) + NG ตัดโดนสายไฟ/ดึงเชือก (ตาม %) − ส่วนที่หักจากงานแก้ไข (งานแก้ไขนับอยู่ในงานดีแล้ว)
    // NG สมาชิก/ดึงเชือก: ล็อตตั้งแต่ 28 ส.ค. ได้ค่าแรงเต็ม (ret_ngpaid_cyc) · ที่เหลือตาม defect_wage_percent (late_ng = 0% อยู่แล้วตอนนี้)
    const wage_extra = (p.ret_ngfac_cyc + p.ret_lost_cyc) * wage + p.ret_ngpaid_cyc * wage
      + (p.ret_ngcut_cyc - p.ret_ngpaid_cyc) * wage * pol.defectPct - p.ret_rework_cyc * wage * pol.reworkPct;
    const wage_payroll = wage_billed + wage_dFG + wage_timing + wage_extra;  // B (gross)
    // ไม่ clamp ที่ 0 ต่อสินค้า — ถ้าสินค้าไหนส่งออกมากกว่าที่คืนงานสะสม (fg ติดลบ) ต้องปล่อยให้ติดลบจริง
    // เพื่อให้หักล้าง (net) กับสินค้าอื่นที่มีของค้างบวกอยู่ได้ถูกต้องตอนรวมยอด — ถ้า clamp ทีละตัวก่อนรวม ยอดรวมจะสูงเกินจริง
    const reserve_open = fg_open * wage;
    const reserve_close = fg_close * wage;                    // เงินกันข้ามเดือน (ต่อสินค้า) — เปลี่ยนตามเส้นตัดยอดที่ตั้งไว้
    return {
      id: p.id, name: p.name, color: p.color, unit: p.unit, wage,
      ret_good_cyc: p.ret_good_cyc, ship_good_cal: p.ship_good_cal,
      fg_open, fg_close, dFG,
      wage_billed, wage_dFG, wage_timing, wage_extra, wage_payroll,
      reserve_open, reserve_close,
    };
  });

  const sum = (k: string) => products.reduce((s, p: any) => s + (p[k] || 0), 0);
  const wage_payroll_gross = sum('wage_payroll');
  // ยอดสุทธิ (หักค่าปรับ NG-เกินเกณฑ์ + ปัดขึ้นเต็มบาทต่อคน) — ใช้สูตรเดียวกับหน้า "สรุปรายเดือน" เป๊ะ กันยอดไม่ตรงกัน
  const wage_payroll_net = payCycleWage(m);
  return {
    month: m,
    products,
    totals: {
      wage_billed: sum('wage_billed'),        // A — ค่าแรงตามยอดวางบิล/ส่งออก
      wage_dFG: sum('wage_dFG'),              // ΔFG — งานคืนแล้วยังไม่ส่ง (เปลี่ยนแปลง)
      wage_timing: sum('wage_timing'),        // T — เหลื่อมรอบตัดยอด
      wage_extra: sum('wage_extra'),          // X — งานเสียโรงงาน/หาย
      wage_payroll: wage_payroll_gross,       // B — ค่าแรงตามสมการกระทบยอด (gross ก่อนหัก NG-เกินเกณฑ์)
      total_ng_deduction: Math.max(0, wage_payroll_gross - wage_payroll_net),
      wage_payroll_net,                       // ค่าแรงสุทธิที่ต้องจ่ายสมาชิกรอบนี้ — ตรงกับหน้า "สรุปรายเดือน" เป๊ะ
      reserve_open: sum('reserve_open'),      // เงินกันยกมา
      reserve_close: sum('reserve_close'),    // เงินกันยกไป (ต้องถือข้ามเดือน)
      reserve_basis: readyBasis ? 'ready_stock' : 'legacy',   // ให้หน้าเว็บบอกได้ว่ารอบนี้คิดเงินกันจากอะไร
      outstanding_wage: outstandingWageValue(),  // ค่าแรงประมาณการ ถ้างานที่เบิกไปสมาชิกแล้วคืนครบทั้งหมด
    },
  };
}

router.get('/wage-reconcile', (req, res) => {
  const m = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month))
    ? req.query.month : new Date().toISOString().substring(0, 7);
  res.json(buildWageReconcile(m));
});

// ── วางแผนการส่งงาน (Shipment Planning) ────────────────────────────────
// แนะนำปริมาณ "อย่างน้อยที่สุด" ที่ควรส่งออกแต่ละชนิดสินค้า เพื่อให้รายรับเดือนนี้ครอบคลุม
// เงินกันยกมา (ค่าแรงที่จ่ายสมาชิกไปแล้วเดือนก่อน แต่งานยังไม่ถูกส่งออก/วางบิล)
router.get('/shipment-plan', (req, res) => {
  // ใช้เวลาไทย (Asia/Bangkok) เสมอ ไม่ใช่ new Date().toISOString() ตรงๆ (เป็น UTC) — ช่วงเที่ยงคืนถึงตี 7 เวลาไทย
  // จะได้ "เดือน/วันของเมื่อวาน" แทนของจริง ทำให้ currentMonth/is_current_month/today ผิดพลาดได้ในช่วงนั้น
  const todayStr = todayThai();
  const currentMonth = todayStr.substring(0, 7);
  const m = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month))
    ? req.query.month : currentMonth;
  const today = todayStr;
  // สต๊อกด้านล่างคือสต๊อก ณ "วันนี้จริงๆ" เสมอ (ของจริงที่ส่งได้ตอนนี้) — ตัวเลขนี้จะเทียบกับ
  // เงินกันยกมา/รายรับเดือนที่เลือกได้อย่างมีความหมาย ก็ต่อเมื่อเลือกดู "เดือนปัจจุบัน" เท่านั้น
  // ถ้าเลือกดูเดือนที่ปิดไปแล้ว เงินกันยกมาเป็นตัวเลขย้อนหลัง แต่สต๊อกเป็นของตอนนี้ คนละช่วงเวลากัน
  const is_current_month = m === currentMonth;

  const { reserve_open, outstanding_wage } = buildWageReconcile(m).totals;
  const shipped_revenue_mtd = monthRevenueOf(m);
  const overhead = monthlyOverhead(m);   // ค่าตอบแทนผู้บริหาร + ค่าบริหารจัดการ ตามที่ตั้งไว้ — ต้องมีรายรับมาคุมด้วย ไม่ใช่แค่ค่าแรงสมาชิก
  // ค่าแรงตัดสายไฟของ "รอบจ่ายเดือนนี้" — เฉพาะงานที่สมาชิกคืนและเจ้าหน้าที่ยืนยันแล้วเท่านั้น ตรงกับหน้าสรุปค่าแรง
  const current_cycle_wage = payCycleWage(m);
  // กรณีเลวร้ายสุด (worst case) สำหรับวางแผน: บวกค่าแรงของงานที่เบิกไปให้สมาชิกแล้วแต่ยังไม่คืนเข้ามาด้วย
  // (ถ้าสมาชิกคืนงานที่เบิกไปทั้งหมดในอนาคต จะต้องจ่ายเพิ่มอีกเท่านี้) — กันไม่ให้ประเมินกำไรสูงเกินจริงจากการนับแค่ที่คืนแล้ว
  const worst_case_wage = current_cycle_wage + outstanding_wage;
  const target_before_overhead = reserve_open; // เก็บไว้แยกแสดงผล
  const target_remaining = Math.max(0, reserve_open + worst_case_wage + overhead.total - shipped_revenue_mtd);
  const covered = target_remaining <= 0;
  const surplus = shipped_revenue_mtd - reserve_open - worst_case_wage - overhead.total; // ถ้า covered แล้ว เหลือเท่าไร (เป็นบวก)

  // เส้นตาย (cut-off) ของเดือนนี้ — ใช้เตือนว่าใกล้ "สัปดาห์สุดท้าย" หรือยัง
  const settings = prepare(`SELECT key, value FROM settings`).all() as any[];
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(settings);
  const cutoff = computeCutoff(m, holidays, overrides, cutoffDay);
  const daysToCutoff = Math.ceil((new Date(cutoff).getTime() - new Date(today).getTime()) / 86400000);
  // "ใกล้เส้นตาย" มีความหมายเฉพาะตอนดูเดือนปัจจุบันเท่านั้น — เดือนที่ปิดไปแล้ว เส้นตายผ่านไปแล้วเสมอ ไม่ใช่เรื่องเร่งด่วนอีกต่อไป
  const isLastWeek = is_current_month && daysToCutoff >= 0 && daysToCutoff <= 7;

  // สต๊อกงานดีค้าง (คืนแล้วยังไม่ส่ง) ของแต่ละสินค้า ณ ตอนนี้ — พร้อมมูลค่าตามราคาโรงงาน
  const stockRows = prepare(`
    SELECT p.id, p.name, p.color, p.unit, p.factory_price, p.wage_per_unit,
      COALESCE((SELECT SUM(good_qty) FROM returns r JOIN issues i ON r.issue_id=i.id WHERE i.product_id=p.id),0) as ret_good_all,
      COALESCE((SELECT SUM(COALESCE(si.received_qty, si.good_qty)) FROM shipment_items si JOIN shipments s ON si.shipment_id=s.id WHERE si.product_id=p.id),0) as ship_good_all
    FROM products p WHERE p.active=1
  `).all() as any[];
  const stock = stockRows
    .map((p: any) => ({
      id: p.id, name: p.name, color: p.color, unit: p.unit,
      factory_price: p.factory_price, wage_per_unit: p.wage_per_unit,
      stock_qty: Math.max(0, p.ret_good_all - p.ship_good_all),
    }))
    .filter((p: any) => p.stock_qty > 0)
    .map((p: any) => ({ ...p, stock_value: p.stock_qty * p.factory_price }))
    .sort((a: any, b: any) => b.stock_value - a.stock_value); // ตัดจากตัวที่มีมูลค่าค้างมากสุดก่อน (ใช้จำนวนชนิดน้อยที่สุดในการปิดเป้า)

  // จัดสรร suggestion: ไล่ตัดจากสต๊อกมูลค่าสูงสุดจนกว่าจะครบเป้า (ไม่บังคับให้ส่งทั้งหมดที่มี)
  let remaining = target_remaining;
  const suggestions = stock.map((p: any) => {
    if (remaining <= 0.005) return { ...p, suggested_qty: 0, suggested_value: 0 };
    const qtyForTarget = p.factory_price > 0 ? remaining / p.factory_price : 0;
    const suggested_qty = Math.min(p.stock_qty, Math.ceil(qtyForTarget));
    const suggested_value = suggested_qty * p.factory_price;
    remaining = Math.max(0, remaining - suggested_value);
    return { ...p, suggested_qty, suggested_value };
  });

  res.json({
    month: m, today, cutoff, days_to_cutoff: daysToCutoff, is_last_week: isLastWeek, is_current_month,
    reserve_open, current_cycle_wage, outstanding_wage, worst_case_wage, manager_comp_month: overhead.manager_comp,
    manager_comp_auto: overhead.manager_comp_auto, manager_comp_extra: overhead.manager_comp_extra,
    general_expenses_month: overhead.general_expenses,
    overhead_total: overhead.total, target_before_overhead,
    shipped_revenue_mtd, target_remaining, covered, surplus,
    stock, suggestions,
    total_stock_value: stock.reduce((s: number, p: any) => s + p.stock_value, 0),
    total_suggested_value: suggestions.reduce((s: number, p: any) => s + p.suggested_value, 0),
  });
});

// กำหนดค่าตอบแทนผู้บริหารรายเดือน (override) — ส่ง amount=null/'' เพื่อกลับไปใช้ค่าอัตโนมัติ
router.put('/manager-month', (req, res) => {
  const { month, manager_id, amount } = req.body || {};
  if (!month || !/^\d{4}-\d{2}$/.test(month) || !manager_id) return res.status(400).json({ error: 'month/manager_id ไม่ถูกต้อง' });
  if (amount === null || amount === '' || amount === undefined) {
    prepare(`DELETE FROM manager_month WHERE month = ? AND manager_id = ?`).run(month, Number(manager_id));
    return res.json({ ok: true, cleared: true });
  }
  prepare(`DELETE FROM manager_month WHERE month = ? AND manager_id = ?`).run(month, Number(manager_id));
  prepare(`INSERT INTO manager_month (month, manager_id, amount) VALUES (?, ?, ?)`).run(month, Number(manager_id), Number(amount));
  res.json({ ok: true });
});

// ── Cumulative payroll per member (month-by-month) ─────────────────────────
router.get('/payroll-cumulative', (req, res) => {
  const pol = loadWagePolicy();
  const pen = sumPenalties(computePenalties(pol), r => `${r.member_id}|${r.pay_cycle}`);

  // Monthly wage per member (net = ค่าแรง − ค่าปรับ NG ตามกติกาของรอบนั้น)
  const rows = prepare(`
    SELECT m.id as member_id, m.code as member_code, m.staff_no as member_staff_no, m.name as member_name, m.nickname as member_nickname,
      r.pay_cycle as month,
      COALESCE(SUM(${WAGE_SQL}), 0) as gross_wage
    FROM returns r
    JOIN issues i ON r.issue_id = i.id
    JOIN members m ON i.member_id = m.id
    JOIN products p ON i.product_id = p.id
    GROUP BY m.id, r.pay_cycle
    ORDER BY (m.staff_no IS NULL), m.staff_no, m.code, month
  `).all(...wageParams(pol)) as any[];

  // Group by member
  const memberMap: Record<number, any> = {};
  for (const row of rows) {
    if (!memberMap[row.member_id]) {
      memberMap[row.member_id] = {
        member_id: row.member_id,
        member_code: row.member_code,
        member_staff_no: row.member_staff_no,
        member_name: row.member_name,
        member_nickname: row.member_nickname,
        total_wage: 0,
        months: []
      };
    }
    const wage = Math.ceil(row.gross_wage - (pen.get(`${row.member_id}|${row.month}`) || 0));   // ปัดขึ้นเต็มบาท
    memberMap[row.member_id].months.push({ month: row.month, wage });
    memberMap[row.member_id].total_wage += wage;
  }

  // All distinct months
  const allMonths = [...new Set(rows.map((r: any) => r.month))].sort();

  res.json({ members: Object.values(memberMap), all_months: allMonths });
});

// สรุปรายรับรายจ่าย (P&L) ของเดือน — สำหรับ export เป็นรายงาน Excel
function buildPL(month: string) {
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));
  const taxRate = parseFloat(cfg.withholding_tax_percent || '3') / 100;
  const revenue = monthRevenueOf(month);
  const wage = payCycleWage(month);
  const gross = revenue - wage;
  const tax = revenue * taxRate;
  const managerLines = managerCompForMonth(month).map((m: any) => ({ name: m.name, role: m.role || '', computed: m.computed || 0 }));
  const managerBase = managerLines.reduce((s, m) => s + m.computed, 0);
  const compExpLines = prepare(`SELECT description, paid_to_type, paid_to_name, amount FROM expenses WHERE month = ? AND paid_to_type IN ('member','manager') ORDER BY id`).all(month) as any[];
  const compExpTotal = compExpLines.reduce((s, e) => s + (e.amount || 0), 0);
  const generalExpLines = [
    ...prepare(`SELECT description, amount FROM expenses WHERE month = ? AND (paid_to_type IS NULL OR paid_to_type='general') ORDER BY id`).all(month) as any[],
    ...recurringExpenseLines(month).map(l => ({ description: l.description, amount: l.amount })),   // ค่าใช้จ่ายประจำ
  ];
  const generalExpTotal = generalExpLines.reduce((s, e) => s + (e.amount || 0), 0);
  const managerComp = managerBase + compExpTotal;
  const net = revenue - tax - wage - managerComp - generalExpTotal;
  return {
    month, tax_pct: parseFloat(cfg.withholding_tax_percent || '3'),
    revenue, wage, gross, tax,
    manager_base: managerBase, manager_lines: managerLines,
    comp_exp_total: compExpTotal, comp_exp_lines: compExpLines,
    manager_comp: managerComp,
    general_exp_total: generalExpTotal, general_exp_lines: generalExpLines,
    net,
    org_name: cfg.bill_vender_name || 'วิสาหกิจชุมชนกลุ่มพัฒนาคุณภาพชีวิต ตำบลโคกม่วง',
  };
}

router.post('/pl-export', (req, res) => {
  const month = typeof req.body?.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month) ? req.body.month : '';
  if (!month) return res.status(400).json({ error: 'month required' });
  const wantPdf = req.query.format === 'pdf';
  const data = buildPL(month);
  const root = process.cwd();
  const script = path.join(root, 'server', 'scripts', 'pl_export.py');
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `pl-${month}.xlsx`);
  const pdfFile = path.join(tmpDir, `pl-${month}.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(data), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    if (!wantPdf) return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `pl-${month}.xlsx`);

    // แปลง xlsx -> pdf (Windows: Excel COM / Linux cloud: LibreOffice headless)
    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 90000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', () => {
      clearTimeout(killTimer);
      if (!fs.existsSync(pdfFile)) { cleanup(); return res.status(500).json({ error: 'pdf convert failed', detail: psErr }); }
      sendFile(pdfFile, 'application/pdf', `pl-${month}.pdf`);
    });
  });
});

// ── ข้อมูลประกอบหน้า "วางแผนแจกงาน" ─────────────────────────────────────────
// สินค้า (ขนาดชุดต่อโครงการ) · สมาชิกที่ใช้งาน (ตำแหน่งแอดมิน) · รายชื่อผู้รับงานของวันเบิกล่าสุด
// · ชมพูเดิม/ชมพูใหม่ที่แต่ละคนรับล่าสุด (ให้ได้งานเดิมต่อเนื่อง) · สัดส่วนงานหนัก (3 สาย) ที่แต่ละคนรับใน 30 วัน (ไว้หมุนเวียนให้เป็นธรรม)
router.get('/distribution-context', (_req, res) => {
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));
  const products = prepare(`SELECT id, code, name, project, color, unit, wage_per_unit AS wage, units_per_box FROM products WHERE active = 1 ORDER BY project, id`).all() as any[];
  const members = prepare(`SELECT id, code, name, nickname, admin_role FROM members WHERE status = 'active' ORDER BY code`).all() as any[];
  const dates = (prepare(`SELECT substr(issued_at, 1, 10) d, COUNT(DISTINCT member_id) n FROM issues GROUP BY d ORDER BY d DESC LIMIT 10`).all() as any[]);
  const recent_dates = dates.map(r => ({
    date: r.d, count: r.n,
    member_ids: (prepare(`SELECT DISTINCT member_id FROM issues WHERE substr(issued_at, 1, 10) = ?`).all(r.d) as any[]).map(x => x.member_id),
  }));
  const exclusive = String(cfg.plan_exclusive_projects || 'COT092,COT109').split(',').map(s => s.trim()).filter(Boolean);
  const heavy = String(cfg.plan_heavy_project || 'COT102').trim();
  const pinkPref: Record<number, string> = {};
  if (exclusive.length >= 2) {
    for (const r of prepare(`
      SELECT i.member_id, p.project FROM issues i JOIN products p ON p.id = i.product_id
      WHERE p.project IN (${exclusive.map(() => '?').join(',')}) ORDER BY i.issued_at ASC, i.id ASC`).all(...exclusive) as any[]) pinkPref[r.member_id] = r.project;
  }
  const since = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const setSize = new Map<string, number>();
  for (const r of prepare(`SELECT project, COUNT(*) n FROM products WHERE project IS NOT NULL AND project != '' GROUP BY project`).all() as any[]) setSize.set(String(r.project), Number(r.n) || 1);
  const load: Record<number, { sets: number; heavy: number }> = {};
  for (const r of prepare(`
    SELECT i.member_id, p.project, SUM(i.quantity) q FROM issues i JOIN products p ON p.id = i.product_id
    WHERE substr(i.issued_at, 1, 10) >= ? GROUP BY i.member_id, p.project`).all(since) as any[]) {
    const sets = (Number(r.q) || 0) / (setSize.get(String(r.project)) || 1);
    const l = load[r.member_id] || (load[r.member_id] = { sets: 0, heavy: 0 });
    l.sets += sets; if (r.project === heavy) l.heavy += sets;
  }
  res.json({
    products, members, recent_dates, pink_pref: pinkPref, load_30d: load,
    settings: {
      lifter_min: parseFloat(cfg.plan_lifter_min || '750'), lifter_max: parseFloat(cfg.plan_lifter_max || '1000'),
      lifter_weight: parseFloat(cfg.plan_lifter_weight || '3.5'), admin_weight: parseFloat(cfg.plan_admin_weight || '1.5'),
      step: parseFloat(cfg.plan_round_step || '50'), exclusive, heavy,
    },
  });
});

router.get('/settings', (_req, res) => {
  const rows = prepare(`SELECT key, value FROM settings`).all() as any[];
  res.json(Object.fromEntries(rows.map(r => [r.key, r.value])));
});

// ตารางรอบจ่าย (cut-off) รายเดือน — วันเริ่ม/สิ้นสุดของแต่ละเดือน (ยาวไม่เท่ากันได้ถ้ากำหนดเอง)
// วันเริ่มของแต่ละเดือน = วันถัดจากวันสิ้นสุดของเดือนก่อนหน้าเสมอ (กันช่วงวันตกหล่น/ทับซ้อนกัน)
router.get('/cutoff-schedule', (req, res) => {
  const cfg = prepare(`SELECT key, value FROM settings`).all() as any[];
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(cfg);
  const monthsBack = 4, monthsFwd = 2;
  const now = new Date();
  const months: string[] = [];
  for (let i = -monthsBack; i <= monthsFwd; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  const schedule = months.map(m => {
    const end = computeCutoff(m, holidays, overrides, cutoffDay);
    const { start } = payCycleWindow(m, holidays, overrides, cutoffDay);
    return { month: m, start, end, overridden: !!overrides[m] };
  });
  res.json({ schedule, default_cutoff_day: cutoffDay ?? null });
});

// คำนวณ pay_cycle ของทุกรายการรับคืนใหม่ ตามตั้งค่าปัจจุบัน (เรียกหลังแก้วัน cut-off)
function recomputeAllPayCycles() {
  const cfg = prepare(`SELECT key, value FROM settings`).all() as any[];
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(cfg);
  const rets = prepare(`SELECT id, returned_at FROM returns WHERE returned_at IS NOT NULL AND returned_at != ''`).all() as any[];
  let n = 0;
  for (const r of rets) {
    const pc = computePayCycle(String(r.returned_at), holidays, overrides, cutoffDay);
    prepare(`UPDATE returns SET pay_cycle = ? WHERE id = ?`).run(pc, r.id);
    n++;
  }
  return n;
}

router.put('/settings', (req, res) => {
  const affectsCutoff = Object.keys(req.body).some(k => k === 'pay_cutoff_day' || k === 'holidays' || k.startsWith('cutoff_'));
  for (const [key, value] of Object.entries(req.body)) {
    prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)`).run(key, String(value));
  }
  let recomputed = 0;
  if (affectsCutoff) recomputed = recomputeAllPayCycles();
  res.json({ ok: true, recomputed });
});

router.post('/recompute-paycycles', (_req, res) => {
  res.json({ ok: true, recomputed: recomputeAllPayCycles() });
});

// ── งบการเงิน (Financial Statements) — งบกำไรขาดทุนแบบ "จับคู่ต้นทุน-รายรับ" ─────
// แยกต่างหากจาก buildPL()/{/pl-export} เดิมโดยสิ้นเชิง (ไม่ใช้ร่วมกัน ไม่แก้ของเดิม) กันกระทบหน้า "ภาพรวม" เดิม
// จุดต่างจาก buildPL(): ใช้ wage_billed (= ปริมาณที่ "ส่งออกจริงเดือนนี้" x ค่าแรงต่อหน่วย) เป็นต้นทุนขาย
// แทน payCycleWage (ค่าแรงที่จ่ายจริงตามรอบตัด) เพื่อให้ต้นทุนกับรายรับอยู่คนละเดือนตรงกันตามหลักการจับคู่ (matching principle)
// ยอดเงินทดรองจ่าย (ยืม) จากกองทุนวิสาหกิจ — สะสมย้อนหลังตั้งแต่เดือนแรกที่มีข้อมูลในระบบ
// ที่มา: รอบจ่ายค่าแรง (ตัดงาน) กับรอบรับรู้รายได้ (ส่งของ) คนละช่วงเวลากัน — เดือนไหนจ่ายค่าแรงมากกว่าต้นทุนขายที่จับคู่ได้
// (คือตัดงานเก็บสต๊อกไว้มากกว่าที่ส่งออกเดือนนั้น) กลุ่มต้องยืมเงินกองทุนมาจ่ายส่วนเกินไปก่อน แล้วเดือนที่ส่งของออกมากกว่าที่ตัดใหม่
// (เบิกสต๊อกเก่ามาส่ง) จะมีกำไรส่วนเกินไปคืนกองทุนได้ — ยอดคงเหลือจึงไม่มีวันติดลบ (คืนได้มากสุดเท่าที่ค้างยืมอยู่ ส่วนเกินกลายเป็นกำไรจริง ไม่ใช่เครดิตยกไป)
function fundLoanBalance(uptoMonth: string): { open: number; close: number; earliest_month: string | null } {
  const earliestRow = prepare(`
    SELECT MIN(m) as m FROM (
      SELECT MIN(pay_cycle) as m FROM returns WHERE pay_cycle IS NOT NULL AND pay_cycle != ''
      UNION ALL
      SELECT MIN(SUBSTR(shipped_at,1,7)) as m FROM shipments
    )
  `).get() as any;
  const earliest = earliestRow?.m || null;
  if (!earliest || earliest > uptoMonth) return { open: 0, close: 0, earliest_month: earliest };

  let loan = 0;
  let m = earliest;
  while (m < uptoMonth) {
    const cashWage = payCycleWage(m);
    const cogsM = buildWageReconcile(m).totals.wage_billed;
    loan = Math.max(0, loan + (cashWage - cogsM));
    m = nextMonth(m);
  }
  const open = loan;
  const cashWageTarget = payCycleWage(uptoMonth);
  const cogsTarget = buildWageReconcile(uptoMonth).totals.wage_billed;
  const close = Math.max(0, loan + (cashWageTarget - cogsTarget));
  return { open, close, earliest_month: earliest };
}

/* ค่าแรงที่ยังค้างจ่ายสมาชิก ณ สิ้นเดือนปฏิทิน m (งานที่คืนแล้ว ได้ค่าแรงแล้ว แต่ยังไม่ถึงวันจ่าย)
   (ก) ค่าแรงรอบจ่าย m ทั้งรอบ — สุทธิหลังหักค่าปรับ + ปัดขึ้นเต็มบาทต่อคน (สูตรเดียวกับ payCycleWage) · จ่ายวันที่ 25 เดือนถัดไป
   (ข) งานที่คืนหลังวันตัดยอดจนถึงสิ้นเดือน — ถูกยกไปรวมรอบถัดไป · ค่าแรงก่อนปัดเศษ หักค่าปรับ NG ของรายการนั้นแล้ว
   รอบก่อนหน้า (m−1) จ่ายไปแล้ววันที่ 25 ของเดือน m จึงไม่ค้าง */
function wagesOwedAtMonthEnd(m: string) {
  const settingsRows = prepare(`SELECT key, value FROM settings`).all() as any[];
  const pol = loadWagePolicy(Object.fromEntries(settingsRows.map((s: any) => [s.key, s.value])));
  const { holidays, overrides, cutoffDay } = loadCutoffConfig(settingsRows);
  const cycle = payCycleWindow(m, holidays, overrides, cutoffDay);
  const nextStart = `${nextMonth(m)}-01`;
  const asOf = new Date(Date.parse(`${nextStart}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const afterFrom = new Date(Date.parse(`${cycle.end}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

  const members = new Map<number, any>();
  const memberOf = (id: number, r: any) => {
    if (!members.has(id)) members.set(id, { member_id: id, code: r.code, name: r.name, nickname: r.nickname || '', cycle: 0, after: 0, after_penalty: 0 });
    return members.get(id);
  };

  const cycRows = prepare(`
    SELECT m.id, m.code, m.name, m.nickname, COALESCE(SUM(${WAGE_SQL}), 0) as gross
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle = ? GROUP BY m.id
  `).all(...wageParams(pol), m) as any[];
  const cycPen = sumPenalties(computePenalties(pol, { cycle: m }), r => r.member_id);
  for (const r of cycRows) memberOf(r.id, r).cycle = Math.ceil((r.gross || 0) - (cycPen.get(r.id) || 0));

  const aftRows = prepare(`
    SELECT r.id, i.member_id, i.lot_date, i.issued_at, m.code, m.name, m.nickname, p.id pid, p.name pname, p.color, p.unit, p.wage_per_unit wage,
      r.good_qty, r.ng_factory, r.lost_qty, r.ng_cut, COALESCE(r.ng_rope, 0) ng_rope, r.rework_qty, r.kind, r.pay_cycle
    FROM returns r JOIN issues i ON r.issue_id = i.id JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id
    WHERE r.pay_cycle > ? AND r.returned_at < ?
  `).all(m, nextStart) as any[];
  const aftIds = new Set(aftRows.map(r => r.id));
  const aftPenById = sumPenalties(computePenalties(pol).filter(p => aftIds.has(p.id)), p => p.id);
  const prods = new Map<number, any>();
  let afterCycle: string | null = null;
  for (const r of aftRows) {
    const w = returnWage(r, r.wage, pol);
    const pen = aftPenById.get(r.id) || 0;
    const mm = memberOf(r.member_id, r);
    mm.after += w - pen; mm.after_penalty += pen;
    const p = prods.get(r.pid) || { id: r.pid, name: r.pname, color: r.color, unit: r.unit, wage: r.wage, qty: 0, amount: 0 };
    p.qty += (r.good_qty || 0) + (r.ng_factory || 0) + (r.lost_qty || 0);
    p.amount += w;
    prods.set(r.pid, p);
    if (!afterCycle || r.pay_cycle < afterCycle) afterCycle = r.pay_cycle;
  }
  const list = [...members.values()]
    .map(x => ({ ...x, after: Math.round(x.after * 100) / 100, total: x.cycle + Math.round(x.after * 100) / 100 }))
    .filter(x => Math.abs(x.total) > 0.005)
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  const cycle_total = list.reduce((s, x) => s + x.cycle, 0);
  const after_total = list.reduce((s, x) => s + x.after, 0);
  const after_penalty = list.reduce((s, x) => s + x.after_penalty, 0);
  const ac = afterCycle || nextMonth(m);
  return {
    as_of: asOf,
    cycle: m, cycle_start: cycle.start, cycle_end: cycle.end, cycle_pay_date: `${nextMonth(m)}-25`,
    after_from: afterFrom, after_cycle: ac, after_pay_date: `${nextMonth(ac)}-25`,
    cycle_total, after_total, after_penalty, total: cycle_total + after_total,
    members: list,
    after_products: [...prods.values()].filter(p => p.qty || p.amount).sort((a, b) => b.amount - a.amount),
  };
}

function buildMatchedPL(month: string) {
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));
  const taxRate = parseFloat(cfg.withholding_tax_percent || '3') / 100;
  const revenue = monthRevenueOf(month);
  const reconcile = buildWageReconcile(month);
  const cogs = reconcile.totals.wage_billed;              // ต้นทุนค่าแรงของ "ของที่ส่งออกจริง" เดือนนี้เท่านั้น
  const cashBasisWage = reconcile.totals.wage_payroll_net; // ยอดที่จ่ายจริงตามรอบตัด (วิธีเดิมที่หน้าภาพรวมใช้อยู่)
  const gross = revenue - cogs;
  const tax = revenue * taxRate;
  const managerLines = managerCompForMonth(month).map((m: any) => ({ name: m.name, role: m.role || '', computed: m.computed || 0 }));
  const managerBase = managerLines.reduce((s, m) => s + m.computed, 0);
  const compExpLines = prepare(`SELECT description, paid_to_type, paid_to_name, amount FROM expenses WHERE month = ? AND paid_to_type IN ('member','manager') ORDER BY id`).all(month) as any[];
  const compExpTotal = compExpLines.reduce((s, e) => s + (e.amount || 0), 0);
  const generalExpLines = [
    ...prepare(`SELECT description, amount FROM expenses WHERE month = ? AND (paid_to_type IS NULL OR paid_to_type='general') ORDER BY id`).all(month) as any[],
    ...recurringExpenseLines(month).map(l => ({ description: l.description, amount: l.amount })),   // ค่าใช้จ่ายประจำ
  ];
  const generalExpTotal = generalExpLines.reduce((s, e) => s + (e.amount || 0), 0);
  const managerComp = managerBase + compExpTotal;
  const netMatched = revenue - tax - cogs - managerComp - generalExpTotal;
  const netCashBasis = revenue - tax - cashBasisWage - managerComp - generalExpTotal;
  const fundLoan = fundLoanBalance(month);

  /* ค่าแรงในงบ = ค่าแรงที่จ่ายจริง (รอบจ่ายของเดือนนี้) แบ่ง 2 ชั้น
     ① ตามปริมาณงานที่ส่งออกโรงงานเดือนนี้ (= cogs เดิม)  ② ส่วนเกินที่สำรองจ่ายสมาชิก (= จ่ายจริง − ①; ติดลบ = ส่งออกของที่สำรองจ่ายไว้เดือนก่อน)
     ที่มาของ ②: งานคืนแล้วยังไม่ส่ง (ΔFG) + เหลื่อมรอบตัดยอด + NG โรงงาน/หาย/NG สมาชิก − งานแก้ + ค่าปรับ/ปัดเศษ */
  const t = reconcile.totals;
  const wageExcess = cashBasisWage - cogs;
  const excessParts = {
    dFG: t.wage_dFG, timing: t.wage_timing, extra: t.wage_extra,
    adjust: wageExcess - t.wage_dFG - t.wage_timing - t.wage_extra,   // ค่าปรับ NG + ปัดเศษ + อื่นๆ (ให้ยอดรวมตรงกับที่จ่ายจริงเป๊ะ)
  };
  const layerProducts = reconcile.products
    .map((p: any) => ({ id: p.id, name: p.name, color: p.color, unit: p.unit, wage: p.wage,
      ship_qty: p.ship_good_cal, ret_qty: p.ret_good_cyc, matched: p.wage_billed, paid_gross: p.wage_payroll, excess: p.wage_payroll - p.wage_billed }))
    .filter(p => Math.abs(p.matched) > 0.005 || Math.abs(p.paid_gross) > 0.005);
  const owed = wagesOwedAtMonthEnd(month);

  return {
    month, tax_pct: parseFloat(cfg.withholding_tax_percent || '3'),
    revenue, cogs, gross, tax,
    // ค่าแรงตัดก่อนหักค่าปรับ / ค่าปรับ NG / สุทธิ (= wage_paid) — ส่วนปัดเศษขึ้นเต็มบาทรวมไว้ในค่าแรงตัดเลย (เจ้าของขอ) → ก่อนหัก − ค่าปรับ = สุทธิ พอดี
    wage_breakdown: (() => { const b = payCycleBreakdown(month); return { gross: b.net + b.penalty, penalty: b.penalty, net: b.net }; })(),
    wage_paid: cashBasisWage, wage_matched: cogs, wage_excess: wageExcess, excess_parts: excessParts, layer_products: layerProducts,
    gross_paid: revenue - cashBasisWage, net_paid: netCashBasis,
    wages_owed: owed,
    manager_base: managerBase, manager_lines: managerLines,
    comp_exp_total: compExpTotal, comp_exp_lines: compExpLines,
    manager_comp: managerComp,
    general_exp_total: generalExpTotal, general_exp_lines: generalExpLines,
    net_matched: netMatched,
    // เทียบกับวิธีคิดแบบเดิม (ตามรอบจ่ายค่าแรง) — ให้เห็นที่มาของส่วนต่าง
    cash_basis_wage: cashBasisWage,
    net_cash_basis: netCashBasis,
    variance: netCashBasis - netMatched,
    // เงินทดรองจ่ายจากกองทุนวิสาหกิจ — บวก = เดือนนี้ต้องยืมกองทุนเพิ่ม (ตัดงานเก็บสต๊อกมากกว่าที่ส่งออก)
    // ลบ = เดือนนี้มีกำไรส่วนเกินคืนกองทุนได้ (ส่งของออกมากกว่าที่ตัดใหม่ คือเบิกสต๊อกเก่ามาขาย)
    advance_needed: cashBasisWage - cogs,
    fund_loan_open: fundLoan.open,
    fund_loan_close: fundLoan.close,
    fund_loan_earliest_month: fundLoan.earliest_month,
    // สรุปสินทรัพย์/หนี้สินที่เกี่ยวข้องกับงานตัดสายไฟ ณ สิ้นเดือน (ไม่ใช่งบดุลฉบับเต็ม — ไม่รวมเงินสด/ทุน)
    inventory_open: reconcile.totals.reserve_open,
    inventory_close: reconcile.totals.reserve_close,
    accrued_wages_payable: owed.total,
    org_name: cfg.bill_vender_name || 'วิสาหกิจชุมชนกลุ่มพัฒนาคุณภาพชีวิต ตำบลโคกม่วง',
  };
}

router.get('/financial-statement', (req, res) => {
  const month = (typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month))
    ? req.query.month : new Date().toISOString().substring(0, 7);
  res.json(buildMatchedPL(month));
});

router.post('/financial-statement-export', (req, res) => {
  const month = typeof req.body?.month === 'string' && /^\d{4}-\d{2}$/.test(req.body.month) ? req.body.month : '';
  if (!month) return res.status(400).json({ error: 'month required' });
  const wantPdf = req.query.format === 'pdf';
  const data = buildMatchedPL(month);
  const root = process.cwd();
  const script = path.join(root, 'server', 'scripts', 'matched_pl_export.py');
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `financial-statement-${month}.xlsx`);
  const pdfFile = path.join(tmpDir, `financial-statement-${month}.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(data), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    if (!wantPdf) return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `financial-statement-${month}.xlsx`);

    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 90000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', () => {
      clearTimeout(killTimer);
      if (!fs.existsSync(pdfFile)) { cleanup(); return res.status(500).json({ error: 'pdf convert failed', detail: psErr }); }
      sendFile(pdfFile, 'application/pdf', `financial-statement-${month}.pdf`);
    });
  });
});

// ── รายงานใบเบิกงานรายวัน (Issue Daily) — matrix: แถว=สมาชิก, คอลัมน์=ชนิดสินค้า, 1 หน้า/วัน ─────
// แยกต่างหากจาก ExportExcelButton เดิมในหน้า "เบิกงาน" โดยสิ้นเชิง (ปุ่ม Excel เดิมยังอยู่ ไม่แตะ)
function buildIssueDaily(filters: { date?: string; from?: string; to?: string; status?: string; dates?: string[] }) {
  // dates = เลือกเฉพาะบางวัน (จากหน้าต่างเลือกวันก่อน export) — ไม่ส่งมา = ทุกวันในช่วง
  const pick = (filters.dates || []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const pickSql = (col: string) => (pick.length ? ` AND substr(${col}, 1, 10) IN (${pick.map(() => '?').join(',')})` : '');
  const cfg = Object.fromEntries((prepare(`SELECT key, value FROM settings`).all() as any[]).map((s: any) => [s.key, s.value]));

  let sql = `SELECT i.id, i.code, i.issued_at, i.quantity, m.code as member_code, m.name as member_name, m.nickname as member_nickname,
    p.name as product_name, p.color, p.unit
    FROM issues i JOIN members m ON i.member_id = m.id JOIN products p ON i.product_id = p.id WHERE 1=1`;
  const params: any[] = [];
  if (filters.status) { sql += ` AND i.status = ?`; params.push(filters.status); }
  if (filters.date) { sql += ` AND i.issued_at LIKE ?`; params.push(`${filters.date}%`); }
  if (filters.from) { sql += ` AND i.issued_at >= ?`; params.push(filters.from); }
  if (filters.to) { sql += ` AND i.issued_at <= ?`; params.push(filters.to); }
  sql += pickSql('i.issued_at'); params.push(...pick);
  // เรียงตามเลขที่พนักงาน (คนที่ยังไม่มีเลขต่อท้าย เรียงตามรหัส) — ลำดับนี้ใช้ทั้งไฟล์ Excel และ PDF ใบคุมเบิก-คืน
  sql += ` ORDER BY i.issued_at, (m.staff_no IS NULL), m.staff_no, m.code`;
  const issueRows = prepare(sql).all(...params) as any[];

  let rsql = `SELECT r.received_at, r.quantity, p.name as product_name, p.color, p.unit
    FROM receives r JOIN products p ON r.product_id = p.id WHERE 1=1`;
  const rparams: any[] = [];
  if (filters.date) { rsql += ` AND r.received_at LIKE ?`; rparams.push(`${filters.date}%`); }
  if (filters.from) { rsql += ` AND r.received_at >= ?`; rparams.push(filters.from); }
  if (filters.to) { rsql += ` AND r.received_at <= ?`; rparams.push(filters.to); }
  rsql += pickSql('r.received_at'); rparams.push(...pick);
  rsql += ` ORDER BY r.received_at`;
  const receiveRows = prepare(rsql).all(...rparams) as any[];

  // คอลัมน์สินค้าใช้ "สินค้าที่เปิดใช้งานอยู่ทั้งหมด" เสมอ ไม่ใช่แค่ที่มีความเคลื่อนไหวในช่วงที่กรอง —
  // เพื่อให้ตารางของทุกวัน/ทุกรายงานมีคอลัมน์ตรงกันเป๊ะ พิมพ์ออกมาหน้าตาเหมือนกันทุกใบ เทียบกันง่าย
  const products: Record<string, { color: string; unit: string }> = Object.fromEntries(
    (prepare(`SELECT name, color, unit FROM products WHERE active = 1`).all() as any[]).map((p: any) => [p.name, { color: p.color, unit: p.unit }])
  );
  const dayMap: Record<string, { date: string; memberMap: Record<string, any> }> = {};
  for (const r of issueRows) {
    products[r.product_name] ??= { color: r.color, unit: r.unit };
    const day = (dayMap[r.issued_at] ??= { date: r.issued_at, memberMap: {} });
    const mm = (day.memberMap[r.member_code] ??= {
      member_code: r.member_code, member_name: r.member_name, member_nickname: r.member_nickname,
      qty: {} as Record<string, number>, total: 0,
    });
    mm.qty[r.product_name] = (mm.qty[r.product_name] || 0) + r.quantity;
    mm.total += r.quantity;
  }

  const receiveByDay: Record<string, Record<string, number>> = {};
  for (const r of receiveRows) {
    products[r.product_name] ??= { color: r.color, unit: r.unit };
    const day = (receiveByDay[r.received_at] ??= {});
    day[r.product_name] = (day[r.product_name] || 0) + r.quantity;
  }

  // รายการทีละใบ + การคืนงาน (แยกตามวันที่คืน) — ใช้กับ PDF ใบคุมเบิก-คืนงาน (A4 แนวตั้ง) ช่องคืนครั้งที่ 1/2
  const retByIssue = new Map<number, { date: string; qty: number; ng_factory: number; ng_group: number }[]>();
  const ids = issueRows.map(r => r.id);
  for (let k = 0; k < ids.length; k += 500) {
    const chunk = ids.slice(k, k + 500);
    for (const r of prepare(`SELECT issue_id, substr(returned_at, 1, 10) d,
        SUM(COALESCE(good_qty,0) + COALESCE(defect_qty,0) + COALESCE(waste_qty,0) + COALESCE(lost_qty,0)) q,
        SUM(COALESCE(ng_factory,0)) ngf, SUM(COALESCE(ng_cut,0) + COALESCE(ng_rope,0)) ngg
        FROM returns WHERE issue_id IN (${chunk.map(() => '?').join(',')}) GROUP BY issue_id, d ORDER BY d`).all(...chunk) as any[]) {
      if (!retByIssue.has(r.issue_id)) retByIssue.set(r.issue_id, []);
      retByIssue.get(r.issue_id)!.push({ date: r.d, qty: Number(r.q) || 0, ng_factory: Number(r.ngf) || 0, ng_group: Number(r.ngg) || 0 });
    }
  }
  const linesByDay: Record<string, any[]> = {};
  for (const r of issueRows) {
    (linesByDay[r.issued_at] ??= []).push({
      code: r.code, member_code: r.member_code, member_name: r.member_name, member_nickname: r.member_nickname,
      product_name: r.product_name, color: r.color, quantity: r.quantity, returns: retByIssue.get(r.id) || [],
    });
  }

  const days = Object.keys(dayMap).sort().map(dt => {
    // ลำดับคนตามที่ query เรียงมาแล้ว (memberMap คงลำดับที่ใส่)
    const members = Object.values(dayMap[dt].memberMap);
    return { date: dt, members, member_count: members.length, receives: receiveByDay[dt] || {}, lines: linesByDay[dt] || [] };
  });

  return {
    org_name: cfg.bill_vender_name || 'วิสาหกิจชุมชนกลุ่มพัฒนาคุณภาพชีวิต ตำบลโคกม่วง',
    products, days,
  };
}

router.post('/issue-daily-export', (req, res) => {
  const filters = {
    date: typeof req.body?.date === 'string' ? req.body.date : undefined,
    from: typeof req.body?.from === 'string' ? req.body.from : undefined,
    to: typeof req.body?.to === 'string' ? req.body.to : undefined,
    status: typeof req.body?.status === 'string' ? req.body.status : undefined,
    dates: Array.isArray(req.body?.dates) ? req.body.dates.map(String) : undefined,
  };
  const wantPdf = req.query.format === 'pdf';
  const data = buildIssueDaily(filters);
  if (data.days.length === 0) return res.status(400).json({ error: 'ไม่มีข้อมูลใบเบิกในช่วงที่เลือก' });
  const root = process.cwd();
  // PDF = ใบคุมเบิก-คืนงานสำหรับพิมพ์ (A4 แนวตั้ง มีช่องเขียนวันที่คืน) · Excel = ตารางสรุปรายวันแบบเดิม
  const script = path.join(root, 'server', 'scripts', wantPdf ? 'issue_daily_print.py' : 'issue_daily_export.py');
  const pdfScript = path.join(root, 'server', 'scripts', 'xlsx_to_pdf.ps1');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'issue-daily-'));
  const dataFile = path.join(tmpDir, 'data.json');
  const xlsxFile = path.join(tmpDir, `issue-daily.xlsx`);
  const pdfFile = path.join(tmpDir, `issue-daily.pdf`);
  const cleanup = () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} };
  fs.writeFileSync(dataFile, JSON.stringify(data), 'utf-8');

  const sendFile = (file: string, type: string, name: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    const stream = fs.createReadStream(file);
    stream.pipe(res);
    stream.on('close', cleanup);
  };

  const py = spawn(PYTHON, [script, dataFile, xlsxFile], { env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' } });
  let errOut = '';
  py.stderr.on('data', (c) => { errOut += c.toString(); });
  py.on('error', (e) => { cleanup(); res.status(500).json({ error: 'python spawn failed: ' + e.message }); });
  py.on('close', (code) => {
    if (code !== 0 || !fs.existsSync(xlsxFile)) { cleanup(); return res.status(500).json({ error: 'export failed', detail: errOut }); }
    if (!wantPdf) return sendFile(xlsxFile, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `issue-daily.xlsx`);

    const isWin = process.platform === 'win32';
    const ps = isWin
      ? spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', pdfScript, '-In', xlsxFile, '-Out', pdfFile])
      : spawn('libreoffice', ['--headless', '--calc', '--convert-to', 'pdf', '--outdir', tmpDir, xlsxFile]);
    let psErr = '';
    const killTimer = setTimeout(() => { try { ps.kill(); } catch {} }, 120000);
    ps.stderr.on('data', (c) => { psErr += c.toString(); });
    ps.on('error', (e) => { clearTimeout(killTimer); cleanup(); res.status(500).json({ error: 'pdf convert spawn failed: ' + e.message }); });
    ps.on('close', () => {
      clearTimeout(killTimer);
      if (!fs.existsSync(pdfFile)) { cleanup(); return res.status(500).json({ error: 'pdf convert failed', detail: psErr }); }
      sendFile(pdfFile, 'application/pdf', `issue-daily.pdf`);
    });
  });
});

// ── Stock ledger (bin card) — cross-check รับเข้า vs เบิก รายวัน ทีละสินค้า ──────
// ตารางแบบ "บัตรคุมสต็อก" มาตรฐาน: วันที่ / รับเข้า / เบิก / คงเหลือสะสม — ให้เห็นชัดว่าแต่ละวันรับเข้าเท่าไร
// เบิกออกเท่าไร และยอดคงเหลือสะสมเดินไปทางไหน (ถ้าติดลบเมื่อไรคือเบิกเกินยอดรับเข้าสะสม ณ ตอนนั้นจริง — ผิดปกติแน่นอน)
function buildStockLedger(productId: number, filters: { date?: string; from?: string; to?: string }) {
  const product = prepare(`SELECT id, name, color, unit FROM products WHERE id = ?`).get(productId) as any;
  if (!product) return null;

  // รับเข้ารายวันใช้ "ยอดรับจริง" (ใบส่งของ + ส่วนต่างที่นับได้/สมาชิกแจ้ง) ยอดคงเหลือสะสมจะได้ตรงกับหน้าสต็อก
  const lotVar = lotVariances();
  const recvDaily = (prepare(`SELECT received_at as d, SUM(quantity) as q FROM receives WHERE product_id=? GROUP BY received_at ORDER BY received_at`).all(productId) as any[])
    .map(r => ({ ...r, q: (Number(r.q) || 0) + (lotVar.get(lotKey(productId, r.d)) || 0) }));
  const issDaily = prepare(`SELECT issued_at as d, SUM(quantity) as q FROM issues WHERE product_id=? GROUP BY issued_at ORDER BY issued_at`).all(productId) as any[];
  const recvMap = Object.fromEntries(recvDaily.map((r: any) => [r.d, r.q]));
  const issMap = Object.fromEntries(issDaily.map((r: any) => [r.d, r.q]));
  const allDates = [...new Set([...recvDaily.map((r: any) => r.d), ...issDaily.map((r: any) => r.d)])].sort();

  let running = 0;
  const allRows = allDates.map(d => {
    const received = recvMap[d] || 0;
    const issued = issMap[d] || 0;
    running += received - issued;
    return { date: d, received, issued, balance: running };
  });

  const fromD = filters.date || filters.from || null;
  const toD = filters.date || filters.to || null;
  const openingBalance = fromD ? (allRows.filter(r => r.date < fromD).slice(-1)[0]?.balance ?? 0) : 0;
  const rows = allRows.filter(r => (!fromD || r.date >= fromD) && (!toD || r.date <= toD));

  return {
    product_id: product.id, product_name: product.name, color: product.color, unit: product.unit,
    opening_balance: openingBalance,
    rows,
    closing_balance: rows.length ? rows[rows.length - 1].balance : openingBalance,
    has_over_issue: openingBalance < 0 || rows.some(r => r.balance < 0),
  };
}

router.get('/stock-ledger', (req, res) => {
  const productId = parseInt(req.query.product_id as string, 10);
  if (!productId) return res.status(400).json({ error: 'product_id required' });
  const filters = {
    date: typeof req.query.date === 'string' ? req.query.date : undefined,
    from: typeof req.query.from === 'string' ? req.query.from : undefined,
    to: typeof req.query.to === 'string' ? req.query.to : undefined,
  };
  const ledger = buildStockLedger(productId, filters);
  if (!ledger) return res.status(404).json({ error: 'ไม่พบสินค้า' });
  res.json(ledger);
});

export default router;
