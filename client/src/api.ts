import axios from 'axios';

const api = axios.create({ baseURL: '/api' });

// แนบชื่อผู้ใช้ปัจจุบันไปกับทุก request (ให้ backend บันทึกว่าใครเป็นคนกรอก)
api.interceptors.request.use((cfg) => {
  try {
    const u = JSON.parse(localStorage.getItem('wire_user') || 'null');
    if (u?.name) cfg.headers['X-User'] = encodeURIComponent(u.name);
  } catch {}
  return cfg;
});

export const memberApi = {
  list: (params?: any) => api.get('/members', { params }).then(r => r.data),
  get: (id: number) => api.get(`/members/${id}`).then(r => r.data),
  create: (data: any) => api.post('/members', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/members/${id}`, data).then(r => r.data),
  delete: (id: number, force = false) => api.delete(`/members/${id}${force ? '?force=1' : ''}`).then(r => r.data),
  assignStaffNo: (id: number) => api.post(`/members/${id}/staff-no`).then(r => r.data),
  setRole: (id: number, admin_role: 'lifter' | 'admin' | null) => api.patch(`/members/${id}/role`, { admin_role }).then(r => r.data),
};

export const productApi = {
  list: () => api.get('/products').then(r => r.data),
  create: (data: any) => api.post('/products', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/products/${id}`, data).then(r => r.data),
  delete: (id: number, force = false) => api.delete(`/products/${id}${force ? '?force=1' : ''}`).then(r => r.data),
};

export const receiveApi = {
  list: (params?: any) => api.get('/receives', { params }).then(r => r.data),
  create: (data: any) => api.post('/receives', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/receives/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/receives/${id}`).then(r => r.data),
  // ยอดที่นับได้จริงตอนของลงจากรถ (null = ล้างค่า กลับไปใช้ยอดที่คำนวณจากที่สมาชิกแจ้ง)
  setCounted: (id: number, counted_qty: number | null, note?: string) =>
    api.patch(`/receives/${id}/counted`, { counted_qty, note }).then(r => r.data),
  // นับของที่ยังไม่ได้แจกหน้างานแล้วกรอกยอดที่นับได้ — ระบบไล่แก้ยอดรับจริงของล็อตให้เอง
  countWaiting: (product_id: number, counted_qty: number, note?: string) =>
    api.post('/receives/count-waiting', { product_id, counted_qty, note }).then(r => r.data),
  // ล็อตรับเข้าของสินค้าหนึ่ง แยกตามวันที่ พร้อมยอดคงเหลือที่ยังไม่ได้แจก (ใช้ตอนเลือกล็อตในหน้าเบิกงาน)
  lots: (productId?: number) => api.get('/receives/lots', { params: productId ? { product_id: productId } : {} }).then(r => r.data),
  // ที่มาของส่วนต่างรับจริง − ใบส่งของ ของล็อตหนึ่ง + ล้างกลับเป็นยอดตามใบส่งของ
  // ยกมา / รับเข้า / เบิกออก / คงเหลือ ต่อชนิดงาน ของช่วงวันที่ (ตารางเทียบรับเข้า-เบิกออก)
  balance: (params: any) => api.get('/receives/balance', { params }).then(r => r.data),
  lotDetail: (productId: number, lotDate: string) => api.get('/receives/lot-detail', { params: { product_id: productId, lot_date: lotDate } }).then(r => r.data),
  // กำหนดยอดรับจริงของล็อตเอง (นับแล้ว) — ล็อตนี้ระบบจะไม่ปรับอัตโนมัติทับ
  lotSetActual: (productId: number, lotDate: string, actual: number) =>
    api.post('/receives/lot-set-actual', { product_id: productId, lot_date: lotDate, actual }).then(r => r.data),
  // ลบรายการปรับยอดรอแจกจ่าย (ส่วนต่างจากการนับของหน้างาน)
  deleteWaitingAdj: (id: number) => api.delete(`/receives/waiting-adjustments/${id}`).then(r => r.data),
  lotReset: (productId: number, lotDate: string, issueIds: number[], clearCounted: boolean) =>
    api.post('/receives/lot-reset', { product_id: productId, lot_date: lotDate, issue_ids: issueIds, clear_counted: clearCounted }).then(r => r.data),
};

export const issueApi = {
  list: (params?: any) => api.get('/issues', { params }).then(r => r.data),
  get: (id: number) => api.get(`/issues/${id}`).then(r => r.data),
  // ประวัติยอดเบิก: เบิกครั้งแรก → รับคืนแต่ละครั้ง → การแก้ยอดเบิก
  history: (id: number) => api.get(`/issues/${id}/history`).then(r => r.data),
  create: (data: any) => api.post('/issues', data).then(r => r.data),
  // สร้างหลายรุ่นให้คนเดียวในรอบเดียว — เร็วกว่ายิงทีละรุ่นมาก (ดู server/routes/issues.ts /batch)
  createBatch: (data: any) => api.post('/issues/batch', data).then(r => r.data),
  // ย้ายล็อตของใบเบิก (แก้แค่ lot_date)
  moveLot: (id: number, lot_date: string) => api.patch(`/issues/${id}/lot`, { lot_date }).then(r => r.data),
  update: (id: number, data: any) => api.put(`/issues/${id}`, data).then(r => r.data),
  // แก้เฉพาะจำนวนเบิก (ตารางสรุปรายวัน) — force = ยืนยันแล้วว่าแก้ให้น้อยกว่าที่คืนไปแล้วได้
  // adjustReturns = ให้ตัดยอดรับคืนลงมาให้เท่ากับจำนวนเบิกใหม่ด้วยเลย (ไม่ต้องไปแก้ยอดคืนแยกต่างหาก)
  // why.reason: 'typo' (ลงผิด → ปรับยอดล็อต) | 'count' (นับในมัดไม่ตรง → ปรับยอดล็อต) | 'correction' (ไม่กระทบยอดโรงงาน ต้องมี note + recorder)
  updateQuantity: (id: number, quantity: number, force = false, adjustReturns = false,
    why: { reason: 'typo' | 'count' | 'correction'; note?: string; recorder?: string } = { reason: 'typo' }) =>
    api.patch(`/issues/${id}/quantity`, { quantity, force, adjust_returns: adjustReturns, ...why }).then(r => r.data),
  // โอนงานที่ยังไม่คืนให้สมาชิกคนอื่น (ไม่กระทบยอดรับจากโรงงาน)
  transfer: (toMemberId: number, lines: { issue_id: number; quantity: number }[], issuedAt?: string) =>
    api.post('/issues/transfer', { to_member_id: toMemberId, lines, issued_at: issuedAt }).then(r => r.data),
  delete: (id: number, force = false) => api.delete(`/issues/${id}${force ? '?force=1' : ''}`).then(r => r.data),
};

export const returnApi = {
  list: (params?: any) => api.get('/returns', { params }).then(r => r.data),
  create: (data: any) => api.post('/returns', data).then(r => r.data),
  // รับคืนหลายใบในรอบเดียว — เร็วกว่ายิงทีละใบมาก (ดู server/routes/returns.ts /batch)
  createBatch: (data: any) => api.post('/returns/batch', data).then(r => r.data),
  // พรีวิว "NG ครั้งที่" + ค่าปรับ ก่อนกดยืนยันรับคืน (components/NgWarning.tsx)
  ngPreview: (data: any) => api.post('/returns/ng-preview', data).then(r => r.data),
  // NG แจ้งภายหลัง (โรงงานเจองานเสียหลังรับคืนแล้ว) — หักค่าแรงในรอบของวันที่แจ้ง
  lateNg: (data: { reported_at: string; ng_note?: string; lines: { issue_id: number; ng_cut: number; ng_rope: number; uncut_qty: number }[] }) =>
    api.post('/returns/late-ng', data).then(r => r.data),
  // ล็อตโรงงานของใบเบิก (id -> YYYY-MM-DD | null) ใช้บอกในหน้าต่างยืนยันแก้ยอดเบิก
  issueLots: (ids: number[]) => api.post('/returns/issue-lots', { ids }).then(r => r.data),
  update: (id: number, data: any) => api.put(`/returns/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/returns/${id}`).then(r => r.data),
};

export const shipmentApi = {
  list: (params?: any) => api.get('/shipments', { params }).then(r => r.data),
  create: (data: any) => api.post('/shipments', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/shipments/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/shipments/${id}`).then(r => r.data),
  getDraft: () => api.get('/shipments/delivery-note-draft').then(r => r.data.draft),
  saveDraft: (data: any) => api.put('/shipments/delivery-note-draft', data).then(r => r.data.draft),
  deleteDraft: () => api.delete('/shipments/delivery-note-draft').then(r => r.data),
  deliveryNotePdf: (data: any) => api.post('/shipments/delivery-note-pdf', data, { responseType: 'blob', timeout: 60000 }).then(r => r.data),
};

export const managerApi = {
  list: () => api.get('/managers').then(r => r.data),
  create: (data: any) => api.post('/managers', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/managers/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/managers/${id}`).then(r => r.data),
};

export const reportApi = {
  dashboard: () => api.get('/reports/dashboard').then(r => r.data),
  performance: (month?: string) => api.get('/reports/performance', { params: month ? { month } : {} }).then(r => r.data),
  // ความเร็วการตัดของสมาชิก (ใบเบิกที่คืนครบ) — หน้า สมาชิก
  memberSpeed: (params: { from?: string; to?: string } = {}) => api.get('/reports/member-speed', { params }).then(r => r.data),
  distributionContext: () => api.get('/reports/distribution-context').then(r => r.data),
  outstanding: () => api.get('/reports/outstanding').then(r => r.data),
  payroll: (from: string, to: string) => api.get('/reports/payroll', { params: { from, to } }).then(r => r.data),
  payrollMonthly: (month: string) => api.get('/reports/payroll-monthly', { params: { month } }).then(r => r.data),
  payrollCumulative: () => api.get('/reports/payroll-cumulative').then(r => r.data),
  setManagerMonth: (data: any) => api.put('/reports/manager-month', data).then(r => r.data),
  // แตกยอดสถานะงานเป็นรายสมาชิก (kind: with_members | ready)
  stockStatusBreakdown: (productId: number, kind: 'with_members' | 'ready') => api.get('/reports/stock-status-breakdown', { params: { product_id: productId, kind } }).then(r => r.data),
  stockFlow: (month?: string) => api.get('/reports/stock-flow', { params: month ? { month } : {} }).then(r => r.data),
  factoryCheckExport: (data: any) => api.post('/reports/factory-check-export', data, { responseType: 'blob', timeout: 60000 }).then(r => r.data),
  stockFlowExport: (month?: string) => api.post('/reports/stock-flow-export', month ? { month } : {}, { responseType: 'blob', timeout: 60000 }).then(r => r.data),
  billing: (month?: string) => api.get('/reports/billing', { params: month ? { month } : {} }).then(r => r.data),
  billingSync: (items: any[]) => api.put('/reports/billing-sync', { items }).then(r => r.data),
  billingExport: (data: any, format?: 'pdf') => api.post('/reports/billing-export', data, { params: format ? { format } : {}, responseType: 'blob', timeout: 60000 }).then(r => r.data),
  invoiceExport: (data: any, format?: 'pdf') => api.post('/reports/invoice-export', data, { params: format ? { format } : {}, responseType: 'blob', timeout: 60000 }).then(r => r.data),
  receiptExport: (data: any, format?: 'pdf') => api.post('/reports/invoice-export', data, { params: { doc: 'receipt', ...(format ? { format } : {}) }, responseType: 'blob', timeout: 60000 }).then(r => r.data),
  incomeChart: (months?: number) => api.get('/reports/income-chart', { params: { months } }).then(r => r.data),
  memberHistory: (memberId: number) => api.get(`/reports/member-history/${memberId}`).then(r => r.data),
  memberReceipt: (memberId: number, cycle: string) => api.get(`/reports/member-receipt/${memberId}`, { params: { cycle } }).then(r => r.data),
  memberPayCycle: (memberId: number, cycle: string) => api.get(`/reports/member-paycycle/${memberId}`, { params: { cycle } }).then(r => r.data),
  stockReconcile: () => api.get('/reports/stock-reconcile').then(r => r.data),
  plExport: (month: string, format?: 'pdf') => api.post('/reports/pl-export', { month }, { params: format ? { format } : {}, responseType: 'blob', timeout: 60000 }).then(r => r.data),
  payrollDetailExport: (month: string, format?: 'pdf', paperSize?: 'A4' | 'A5', includeCopy?: boolean, reprint?: boolean, blackAndWhite?: boolean, doc?: 'receipt' | 'deduction') =>
    api.post('/reports/payroll-detail-export', { month, doc, paper_size: paperSize || 'A5', include_copy: includeCopy !== false, reprint: !!reprint, black_and_white: !!blackAndWhite },
      { params: format ? { format } : {}, responseType: 'blob', timeout: 90000 }).then(r => r.data),
  getSettings: () => api.get('/reports/settings').then(r => r.data),
  saveSettings: (data: any) => api.put('/reports/settings', data).then(r => r.data),
  cutoffSchedule: () => api.get('/reports/cutoff-schedule').then(r => r.data),
  wageReconcile: (month: string) => api.get('/reports/wage-reconcile', { params: { month } }).then(r => r.data),
  memberReconcile: (month: string) => api.get('/reports/member-reconcile', { params: { month } }).then(r => r.data),
  financeSimulate: (month: string) => api.get('/reports/finance-simulate', { params: { month } }).then(r => r.data),
  shipmentPlan: (month: string) => api.get('/reports/shipment-plan', { params: { month } }).then(r => r.data),
  financialStatement: (month: string) => api.get('/reports/financial-statement', { params: { month } }).then(r => r.data),
  financialStatementExport: (month: string, format?: 'pdf') => api.post('/reports/financial-statement-export', { month }, { params: format ? { format } : {}, responseType: 'blob', timeout: 60000 }).then(r => r.data),
  issueDailyExport: (filters: { date?: string; from?: string; to?: string; status?: string; dates?: string[] }, format?: 'pdf') =>
    api.post('/reports/issue-daily-export', filters, { params: format ? { format } : {}, responseType: 'blob', timeout: 120000 }).then(r => r.data),
  stockLedger: (productId: number, filters: { date?: string; from?: string; to?: string }) =>
    api.get('/reports/stock-ledger', { params: { product_id: productId, ...filters } }).then(r => r.data),
};

export const ocrApi = {
  // อ่านใบรายชื่อผู้รับสายไฟรายวัน (รูป/PDF หรือ CSV จาก Excel) → ร่างใบเบิกหลายคน (ไม่บันทึก)
  saveIssueAliases: (pairs: { alias: string; member_id: number | null }[]) => api.post('/ocr/issue-aliases', { pairs }).then(r => r.data),
  readIssueSheet: ({ file, csv, parsed }: { file?: File; csv?: string; parsed?: any }) => {
    if (parsed) return api.post('/ocr/read-issue-sheet', { parsed }, { timeout: 180000 }).then(r => r.data);
    if (file) {
      const fd = new FormData();
      fd.append('file', file);
      return api.post('/ocr/read-issue-sheet', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 180000 }).then(r => r.data);
    }
    return api.post('/ocr/read-issue-sheet', { csv }, { timeout: 180000 }).then(r => r.data);
  },
  readForm: (file: File) => {
    const fd = new FormData();
    fd.append('image', file);
    return api.post('/ocr/read-form', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data);
  },
  readIdCard: (file: File) => {
    const fd = new FormData();
    fd.append('image', file);
    return api.post('/ocr/read-id-card', fd, { headers: { 'Content-Type': 'multipart/form-data' } }).then(r => r.data);
  },
  readShipment: (files: File | File[]) => {
    const fd = new FormData();
    const arr = Array.isArray(files) ? files : [files];
    arr.forEach(f => fd.append('images', f));
    return api.post('/ocr/read-shipment', fd, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120000 }).then(r => r.data);
  }
};

export const smartcardApi = {
  // อ่านบัตร: ลอง "ตัวช่วยอ่านบัตร" ในเครื่องผู้ใช้ก่อน (localhost) -> ถ้าไม่มีค่อยลองเครื่องอ่านบนเซิร์ฟเวอร์ (ใช้ได้เฉพาะกรณีรันเซิร์ฟเวอร์เองในเครื่องที่มีเครื่องอ่านบัตรต่ออยู่)
  read: async () => {
    try {
      const r = await axios.get('http://127.0.0.1:47011/read', { timeout: 18000 });
      return r.data;
    } catch (e: any) {
      // ตัวช่วยตอบกลับมาพร้อม error (เช่นไม่พบบัตร) -> แสดง error นั้นเลย
      if (e?.response) throw e;
      // ตัวช่วยไม่ได้เปิด/ติดต่อไม่ได้ในเครื่องนี้ -> ลองเซิร์ฟเวอร์กลางเผื่อรันในเครื่องที่มีเครื่องอ่านบัตรจริง
      try {
        const r = await api.get('/smartcard/read', { timeout: 16000 });
        return r.data;
      } catch {
        // ทั้งสองทางไม่สำเร็จ -> สาเหตุที่พบบ่อยที่สุดคือเครื่องนี้ยังไม่เคยติดตั้งตัวช่วยอ่านบัตร ไม่ใช่ปัญหาไดรเวอร์/ฮาร์ดแวร์
        throw { response: { data: { error: 'เครื่องนี้ยังไม่ได้ติดตั้งตัวช่วยอ่านบัตร — ดับเบิลคลิกไฟล์ "0-ติดตั้ง (ทำครั้งเดียว).bat" ในโฟลเดอร์ card-reader-helper (ต้องเป็นเครื่องที่เสียบเครื่องอ่านบัตรอยู่จริง) ทำครั้งเดียวจบ ไม่ต้องทำซ้ำอีก แล้วกดลองใหม่' } } };
      }
    }
  },
};

export const assetApi = {
  list: () => api.get('/assets').then(r => r.data),
  create: (data: any) => api.post('/assets', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/assets/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/assets/${id}`).then(r => r.data),
  repayments: (id: number) => api.get(`/assets/${id}/repayments`).then(r => r.data),
  addRepayment: (id: number, data: any) => api.post(`/assets/${id}/repayments`, data).then(r => r.data),
  deleteRepayment: (rid: number) => api.delete(`/assets/repayments/${rid}`).then(r => r.data),
};

export const expenseApi = {
  list: (month?: string) => api.get('/expenses', { params: month ? { month } : {} }).then(r => r.data),
  create: (data: any) => api.post('/expenses', data).then(r => r.data),
  update: (id: number, data: any) => api.put(`/expenses/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/expenses/${id}`).then(r => r.data),
  // ค่าใช้จ่ายประจำ (หักทุกเดือนอัตโนมัติ) — บาท/เดือน หรือ % ของรายได้
  recurringList: () => api.get('/expenses/recurring').then(r => r.data),
  recurringCreate: (data: any) => api.post('/expenses/recurring', data).then(r => r.data),
  recurringUpdate: (id: number, data: any) => api.put(`/expenses/recurring/${id}`, data).then(r => r.data),
  recurringDelete: (id: number) => api.delete(`/expenses/recurring/${id}`).then(r => r.data),
};

// ประวัติการแก้ไข (audit log) — วันที่เป็นเวลาไทย
export const auditApi = {
  list: (params: { from?: string; to?: string; user?: string; category?: string; q?: string; limit?: number }) =>
    api.get('/audit', { params }).then(r => r.data),
  meta: () => api.get('/audit/meta').then(r => r.data),
  // ย้อนการกระทำ — 409 + conflicts = มีข้อมูลถูกแก้ต่อหลังจากรายการนี้ (ไม่ย้อนเลยสักแถว)
  revert: (id: number) => api.post(`/audit/${id}/revert`).then(r => r.data),
};

export const stockAdjustmentApi = {
  list: (productId?: number) => api.get('/stock-adjustments', { params: productId ? { product_id: productId } : {} }).then(r => r.data),
  create: (data: any) => api.post('/stock-adjustments', data).then(r => r.data),
  delete: (id: number) => api.delete(`/stock-adjustments/${id}`).then(r => r.data),
};

// พอร์ทัลส่วนตัวของสมาชิก — เข้าผ่านลิงก์/QR โทเคน ไม่ต้อง login
export const portalApi = {
  get: (token: string) => api.get(`/portal/${token}`).then(r => r.data),
  submitReturn: (token: string, data: any) => api.post(`/portal/${token}/return-request`, data).then(r => r.data),
  submitIssue: (token: string, data: any) => api.post(`/portal/${token}/issue-request`, data).then(r => r.data),
  cuttingSummary: (token: string) => api.get(`/portal/${token}/cutting-summary`).then(r => r.data),
};

// คำขอคืนงานที่สมาชิกส่งเอง — ฝั่งเจ้าหน้าที่ตรวจ/ยืนยัน/ปฏิเสธ
export const returnRequestApi = {
  list: (status?: string) => api.get('/return-requests', { params: status ? { status } : {} }).then(r => r.data),
  confirm: (id: number, data?: any) => api.post(`/return-requests/${id}/confirm`, data || {}).then(r => r.data),
  reject: (id: number, reason?: string) => api.post(`/return-requests/${id}/reject`, { reason }).then(r => r.data),
};

// คำขอเบิกงานที่สมาชิกส่งเอง — ฝั่งเจ้าหน้าที่ตรวจ/ยืนยัน/ปฏิเสธ
export const issueRequestApi = {
  list: (status?: string) => api.get('/issue-requests', { params: status ? { status } : {} }).then(r => r.data),
  confirm: (id: number, data?: any) => api.post(`/issue-requests/${id}/confirm`, data || {}).then(r => r.data),
  reject: (id: number, reason?: string) => api.post(`/issue-requests/${id}/reject`, { reason }).then(r => r.data),
};

// อัลบั้มรูปงาน NG จากกลุ่มไลน์ + บัญชี LINE ที่ผูกกับสมาชิก (ดู server/routes/ngPhotos.ts)
export const ngPhotoApi = {
  list: (params?: any) => api.get('/ng-photos', { params }).then(r => r.data),
  update: (id: number, data: any) => api.put(`/ng-photos/${id}`, data).then(r => r.data),
  delete: (id: number) => api.delete(`/ng-photos/${id}`).then(r => r.data),
  imageUrl: (p: { image_key: string; updated_at?: string }, kind?: 'o') =>
    `/api/ng-photos/image/${p.image_key}?v=${encodeURIComponent(p.updated_at || '')}${kind ? `&kind=${kind}` : ''}`,
  lineUsers: () => api.get('/ng-photos/line-users').then(r => r.data),
  linkLineUser: (userId: string, member_id: number | null) => api.put(`/ng-photos/line-users/${encodeURIComponent(userId)}`, { member_id }).then(r => r.data),
};

export default api;
