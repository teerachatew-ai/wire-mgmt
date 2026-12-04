// การปัดเศษเงินในหน้าวางบิล — ต้องตรงกับสูตร ROUND ในใบวางบิล/ใบแจ้งหนี้/ใบเสร็จ (server/scripts/fill_*.py)
export const MONEY_ROUND_FROM = '2026-11'; // ค่าเดียวกับ server/routes/reports.ts

// ปัดครึ่งขึ้นแบบ ROUND ของ Excel (กันทศนิยมลอย เช่น 1.005)
export const round2 = (x: number) => Math.round(Math.round(x * 1e6) / 1e4) / 100;

type MoneyLine = { project?: string; part_number?: string; price: number; bill: number };

// ยอดรวมแบบใบแจ้งหนี้: รวมจำนวนต่อรุ่น → ปัดเป็นสตางค์ทีละรุ่น → บวกกัน
export function totalByProduct(lines: MoneyLine[]) {
  const qty = new Map<string, { q: number; price: number }>();
  for (const l of lines) {
    const key = `${l.project || ''}|${l.part_number || ''}|${l.price || 0}`;
    const g = qty.get(key) || { q: 0, price: l.price || 0 };
    g.q += round2(l.bill);
    qty.set(key, g);
  }
  return round2([...qty.values()].reduce((s, g) => s + round2(g.q * g.price), 0));
}
