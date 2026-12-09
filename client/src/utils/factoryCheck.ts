/* ข้อมูลของไฟล์ "ตรวจสอบยอดงาน" (server/scripts/factory_check_export.py)
   รอบเดือน = เริ่มที่วันโรงงานส่งของครั้งสุดท้ายของเดือนก่อน ถึงวันส่งครั้งสุดท้ายของเดือน
   • ยอดยกไป <วันเริ่มรอบ> = ของที่โรงงานส่งมาวันนั้น
   • งานค้างส่งข้ามเดือน = คิดจากใบเบิกของสมาชิก: ใบที่เบิกก่อนวันเริ่มรอบ แล้ว ณ วันดึงข้อมูลยังไม่คืน
     หรือคืนหลังวันส่งงานวันสุดท้ายของเดือนก่อน (= วันเริ่มรอบ)
   • แต่ละวัน: "กลุ่มส่ง" แล้วต่อด้วย "รง.ส่ง" · รง.ส่งของวันปิดรอบ = ยกไปเดือนถัดไป (นับรวมในไฟล์นี้) */
type Moves = Map<string, { in: Record<number, number>; ship: Record<number, number> }>;

/* ยอดค้างส่งข้ามเดือนต่อรุ่น = จำนวนเบิก − จำนวนที่คืนภายในวันเริ่มรอบ (คืนวันนั้นยังทันส่ง)
   return_log จาก server: "วันที่|จำนวนที่คืน|...;..." · ใบที่เบิกวันเริ่มรอบเป็นของรอบใหม่ ไม่นับ */
export function carryByProduct(issues: any[], start: string, countFrom: string) {
  const carry: Record<number, number> = {};
  for (const i of issues) {
    const issued = String(i.issued_at).slice(0, 10);
    if (issued < countFrom || issued >= start) continue;
    let onTime = 0;
    for (const e of String(i.return_log || '').split(';')) {
      const [date, qty] = e.split('|');
      if (date && date <= start) onTime += Number(qty) || 0;
    }
    const left = (Number(i.quantity) || 0) - onTime;
    if (left > 0) carry[i.product_id] = (carry[i.product_id] || 0) + left;
  }
  return carry;
}

const SIZE_WORDS = ['สั้น', 'กลาง', 'อ้วน', 'ยาว'];
// "MA020-676_A (ป้ายขาวยาว)" → "676 ยาว"
function shortName(name: string) {
  const num = /-(\d+)/.exec(name)?.[1] || '';
  const word = SIZE_WORDS.find(w => name.includes(w)) || '';
  return `${num} ${word}`.trim() || name;
}
const rank = (name: string) => (name.includes('สั้น') && !name.includes('กลาง') ? 1 : 0);
const numOf = (name: string) => Number(/-(\d+)/.exec(name)?.[1] || 0);

export function buildFactoryCheck({ groups, moves, carry, start, end, closed, startShipBelongsToPrev }: {
  groups: { key: string; items: any[] }[];
  moves: Moves;
  carry: Record<number, number>;
  start: string; end: string; closed: boolean; startShipBelongsToPrev: boolean;
}) {
  const dates = [...moves.keys()].filter(d => d >= start && d <= end).sort();
  const shown = [...groups]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(g => ({
      key: g.key,
      items: [...g.items].sort((a, b) => rank(a.name) - rank(b.name) || numOf(a.name) - numOf(b.name)),
    }))
    .filter(g => g.items.some(p => carry[p.id] || dates.some(d => moves.get(d)!.in[p.id] || moves.get(d)!.ship[p.id])));

  const products = shown.flatMap(g => g.items.map(p => ({ id: p.id as number })));
  const pick = (rec: Record<number, number> | undefined) => products.map(p => Math.round((rec?.[p.id] || 0) * 100) / 100);
  const has = (rec: Record<number, number> | undefined) => products.some(p => rec?.[p.id]);

  const days: { date: string; send: number[] | null; recv: number[] | null }[] = [];
  for (const d of dates) {
    const mv = moves.get(d)!;
    if (d === start) {
      // ของที่ส่งกลับวันเริ่มรอบ ปกติเป็นของรอบก่อน
      if (!startShipBelongsToPrev && has(mv.ship)) days.push({ date: d, send: pick(mv.ship), recv: null });
      continue;
    }
    if (has(mv.ship) || has(mv.in)) days.push({ date: d, send: pick(mv.ship), recv: pick(mv.in) });
  }

  return {
    start, closed,
    groups: shown.map(g => ({ key: g.key, cols: g.items.map(p => shortName(p.name)) })),
    opening_receive: pick(moves.get(start)?.in),
    carry: pick(carry),
    days,
  };
}
