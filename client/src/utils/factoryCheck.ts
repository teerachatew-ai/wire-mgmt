/* ข้อมูลของไฟล์ "ตรวจสอบยอดงาน" (server/scripts/factory_check_export.py)
   รอบเดือน = เริ่มที่วันโรงงานส่งของครั้งสุดท้ายของเดือนก่อน ถึงวันส่งครั้งสุดท้ายของเดือน
   • ยอดยกไป <วันเริ่มรอบ> = ของที่โรงงานส่งมาวันนั้น · งานค้างส่งข้ามเดือน = ของที่ค้างอยู่ก่อนหน้านั้น
   • แต่ละวัน: "กลุ่มส่ง" แล้วต่อด้วย "รง.ส่ง" · รง.ส่งของวันปิดรอบ = ยกไปเดือนถัดไป (นับรวมในไฟล์นี้) */
type Moves = Map<string, { in: Record<number, number>; ship: Record<number, number> }>;

const SIZE_WORDS = ['สั้น', 'กลาง', 'อ้วน', 'ยาว'];
// "MA020-676_A (ป้ายขาวยาว)" → "676 ยาว"
function shortName(name: string) {
  const num = /-(\d+)/.exec(name)?.[1] || '';
  const word = SIZE_WORDS.find(w => name.includes(w)) || '';
  return `${num} ${word}`.trim() || name;
}
const rank = (name: string) => (name.includes('สั้น') && !name.includes('กลาง') ? 1 : 0);
const numOf = (name: string) => Number(/-(\d+)/.exec(name)?.[1] || 0);

export function buildFactoryCheck({ groups, moves, ledger, start, end, closed, startShipBelongsToPrev }: {
  groups: { key: string; items: any[] }[];
  moves: Moves;
  ledger: { rows: Map<string, any[]>; closing: Record<number, number> };
  start: string; end: string; closed: boolean; startShipBelongsToPrev: boolean;
}) {
  const dates = [...moves.keys()].filter(d => d >= start && d <= end).sort();
  const sum = (g: string, pid: number, k: 'in' | 'out') => (ledger.rows.get(g) || []).reduce((a, r) => a + (r[k][pid] || 0), 0);
  // ค้างส่งข้ามเดือน = ยอดท้ายช่วงบนหน้าเว็บ ย้อนกลับด้วยรับเข้า/ส่งออกในช่วง
  const carryOf = (g: string, pid: number) => (ledger.closing[pid] || 0) - sum(g, pid, 'in') + sum(g, pid, 'out');

  const shown = [...groups]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(g => ({
      key: g.key,
      items: [...g.items].sort((a, b) => rank(a.name) - rank(b.name) || numOf(a.name) - numOf(b.name)),
    }))
    .filter(g => g.items.some(p => carryOf(g.key, p.id) || dates.some(d => moves.get(d)!.in[p.id] || moves.get(d)!.ship[p.id])));

  const products = shown.flatMap(g => g.items.map(p => ({ id: p.id as number, group: g.key })));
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
    carry: products.map(p => Math.round(carryOf(p.group, p.id) * 100) / 100),
    days,
  };
}
