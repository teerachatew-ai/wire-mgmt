// ใบเสร็จค่าแรงบนหน้าจอ — จัดตารางและคิดยอดแบบเดียวกับไฟล์ใบเสร็จ (server/scripts/payroll_detail_export.py)
// แก้หน้าตา/สูตรในไฟล์นั้นแล้วต้องแก้ที่นี่ด้วย
import { useState } from 'react';
import { IssueHistoryDialog } from './IssueTimeline';

const TH_MONTH = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const TH_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

const num = (v: any) => Number(v) || 0;
const fmtQty = (n: number) => (Math.round(n) === 0 ? '-' : Math.round(n).toLocaleString('en-US'));
const fmtMoney = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateShort = (iso: string) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${String(Number(y) + 543).slice(2)}`;
};
const dayMonth = (iso: string) => {
  const [, m, d] = String(iso).slice(0, 10).split('-');
  return `${Number(d)}/${Number(m)}`;
};
const roundUp = (n: number) => Math.ceil(n - 1e-9);

/* หัวคอลัมน์ชนิดงาน: ชื่อ / รหัส และลำดับคอลัมน์ ขาว → ชมพู/แดง → อื่นๆ → เขียว */
const stripNoise = (s: string) => s.replace(/ป้าย|เส้น|สาย|\s+/g, '');
const shortLabel = (name: string) => name.match(/\(([^)]+)\)/)?.[1] ?? name;
const codeNum = (name: string) => {
  const prefix = name.split(' (')[0].trim();
  return (prefix.match(/-(\d+)/) || prefix.match(/(\d+)/))?.[1] ?? '';
};
const hexOf = (c?: string) => {
  let h = String(c || '').replace('#', '').trim();
  if (h.length === 3) h = h.split('').map(x => x + x).join('');
  return /^[0-9a-f]{6}$/i.test(h) ? h.toUpperCase() : '';
};
const rgb = (h: string) => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
const colorRank = (h: string) => {
  if (!h) return 9;
  const [r, g, b] = rgb(h);
  if (r > 200 && g > 200 && b > 200) return 0;
  if (g > r && g > b) return 2;
  if (r >= g && r >= b) return 1;
  return 3;
};
const textOn = (h: string) => {
  const [r, g, b] = rgb(h);
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? '#111827' : '#FFFFFF';
};

function columns(products: { name: string; color: string }[]) {
  const baseOf = (n: string) => `${stripNoise(shortLabel(n))} ${codeNum(n)}`.trim();
  const freq: Record<string, number> = {};
  products.forEach(p => { freq[baseOf(p.name)] = (freq[baseOf(p.name)] || 0) + 1; });
  const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...products]
    .sort((a, b) => colorRank(hexOf(a.color)) - colorRank(hexOf(b.color))
      || (a.name.includes('ป้ายขาวสั้น') ? 1 : 0) - (b.name.includes('ป้ายขาวสั้น') ? 1 : 0)   // ป้ายขาว: ยาวก่อนสั้น
      || cmp(hexOf(a.color) || 'ZZZZZZ', hexOf(b.color) || 'ZZZZZZ')
      || cmp(codeNum(a.name), codeNum(b.name)) || cmp(a.name, b.name))
    .map(p => {
      let label = stripNoise(shortLabel(p.name));
      if (freq[baseOf(p.name)] > 1) label += ` (${stripNoise(p.name.split(' (')[0].trim())})`;
      return { name: p.name, hex: hexOf(p.color) || '9CA3AF', label, code: codeNum(p.name) };
    });
}

const cell = 'border border-slate-300 px-1 sm:px-1.5 py-1.5';

export default function PayReceipt({ receipt }: { receipt: any }) {
  const [historyIds, setHistoryIds] = useState<number[] | null>(null);   // ใบเบิกที่กำลังดูประวัติ (กดจากช่องในตาราง)
  const m = receipt.member;
  const cols = columns(receipt.products);
  const reworkPct = num(receipt.rework_pct);
  const reworkCut = (r: any) => num(r.rework_qty) * num(r.wage_per_unit) * reworkPct;
  const uncutWage = (r: any) => (r.kind === 'late_ng' ? 0 : num(r.uncut_qty) * num(r.wage_per_unit));
  const mainRows: any[] = m.rows.filter((r: any) => r.kind !== 'late_ng');

  // 1 แถวต่อวันที่เบิก — จำนวน = ชิ้นที่ได้ค่าแรงเต็ม, ค่าแรง = ค่าแรงเต็มก่อนหักรายการใดๆ
  const days: Record<string, { qty: Record<string, number>; wage: number; carried: boolean; ids: Record<string, number[]>; adjusted: Record<string, boolean> }> = {};
  const qtyTotal: Record<string, number> = {};
  const wageTotal: Record<string, number> = {};
  for (const r of mainRows) {
    const day = (days[r.issued_at] ??= { qty: {}, wage: 0, carried: false, ids: {}, adjusted: {} });
    const qty = num(r.good_qty) + num(r.ng_paid_qty) + num(r.uncut_qty);
    const wage = num(r.wage) + reworkCut(r) + uncutWage(r);
    day.carried ||= !!r.carried_in;
    day.qty[r.product_name] = (day.qty[r.product_name] || 0) + qty;
    // ใบเบิกที่อยู่ในช่องนี้ (วันที่เบิก × ชนิดงาน) — กดช่องเพื่อดูประวัติเบิก–คืน
    if (r.issue_id != null) {
      const ids = (day.ids[r.product_name] ??= []);
      if (!ids.includes(r.issue_id)) ids.push(r.issue_id);
      if (r.issue_first_qty != null && Math.abs(num(r.issue_qty) - num(r.issue_first_qty)) > 0.0001) day.adjusted[r.product_name] = true;
    }
    day.wage += wage;
    qtyTotal[r.product_name] = (qtyTotal[r.product_name] || 0) + qty;
    wageTotal[r.product_name] = (wageTotal[r.product_name] || 0) + wage;
  }
  const dayKeys = Object.keys(days).sort();
  const gross = roundUp(Object.values(wageTotal).reduce((s, v) => s + v, 0));

  // งานยกไปรอบถัดไป: แสดงเฉพาะจำนวน
  const carry: Record<string, { qty: Record<string, number>; returned: Set<string> }> = {};
  let nextCycle = '';
  for (const e of m.carry_out || []) {
    const c = (carry[e.issued_at] ??= { qty: {}, returned: new Set<string>() });
    c.qty[e.product_name] = (c.qty[e.product_name] || 0) + num(e.qty);
    (e.returned || []).forEach((x: string) => c.returned.add(x));
    if (e.pay_cycle > nextCycle) nextCycle = e.pay_cycle;
  }

  // รายการหัก (ในไฟล์อยู่ใน "ใบแจ้งหักเงิน" แยกจากใบเสร็จ)
  const cuts: { text: string; amount: number }[] = [];
  const warnings: string[] = [];
  const colOf = (name: string) => { const c = cols.find(x => x.name === name); return c ? `${c.label} ${c.code}`.trim() : name; };
  const rework: Record<string, { at: string; name: string; qty: number; amount: number }> = {};
  for (const r of m.rows) {
    if (num(r.rework_qty) <= 0 || reworkPct <= 0) continue;
    const e = (rework[`${r.issued_at}|${r.product_name}`] ??= { at: r.issued_at, name: r.product_name, qty: 0, amount: 0 });
    e.qty += num(r.rework_qty);
    e.amount += reworkCut(r);
  }
  Object.values(rework).forEach(e => cuts.push({
    text: `งานแก้ไข (${+(reworkPct * 100).toFixed(2)}%) · งานเบิก ${dayMonth(e.at)} · ${colOf(e.name)} ${e.qty.toLocaleString()} เส้น`,
    amount: e.amount,
  }));
  mainRows.filter(r => uncutWage(r) > 0).forEach(r => cuts.push({
    text: `งานไม่ได้ตัด · งานเบิก ${dayMonth(r.issued_at)} · ${colOf(r.product_name)} ${num(r.uncut_qty).toLocaleString()} เส้น`,
    amount: uncutWage(r),
  }));
  m.rows.filter((r: any) => r.kind === 'late_ng' && num(r.uncut_qty) > 0 && num(r.wage) < 0).forEach((r: any) => cuts.push({
    text: `งานไม่ได้ตัด (โรงงานแจ้ง ${dayMonth(r.returned_at)}) · งานเบิก ${dayMonth(r.issued_at)} · ${colOf(r.product_name)} ${num(r.uncut_qty).toLocaleString()} เส้น`,
    amount: -num(r.wage),
  }));
  for (const d of m.deductions || []) {
    if (d.note === 'warn') warnings.push(d.label);
    else if (num(d.amount) > 0) cuts.push({ text: d.label, amount: num(d.amount) });
  }
  const net = num(m.total_wage);
  const totalCut = gross - net;
  const rounding = totalCut - cuts.reduce((s, c) => s + c.amount, 0);

  const [year, month] = String(receipt.month).split('-').map(Number);

  return (
    <div className="space-y-3">
      {historyIds && <IssueHistoryDialog issueId={historyIds[0]} issueIds={historyIds} title="ประวัติเบิก–คืน" onClose={() => setHistoryIds(null)} />}
      <div className="border border-slate-300 rounded-lg p-2 sm:p-3 text-gray-900">
        <h4 className="text-center text-xl font-bold">ใบเสร็จรับเงิน</h4>
        <p className="text-center text-xs text-gray-500">{receipt.org_name} — รอบจ่ายค่าแรงเดือน {TH_MONTH[month - 1]} {year + 543}</p>
        <p className="mt-3 text-lg font-bold">{m.member_code}&nbsp;&nbsp; {m.member_name}{m.member_nickname && `  (${m.member_nickname})`}</p>
        <p className="text-xs text-gray-500">ธนาคาร: {m.bank_name || '-'}&nbsp;&nbsp; เลขบัญชี: {m.bank_account || '-'}</p>

        <div className="overflow-x-auto mt-3">
          <table className="w-full border-collapse text-sm font-bold tabular-nums">
            <thead>
              <tr className="text-xs">
                <th className={`${cell} bg-[#1E3A5F] text-white`}>วันที่เบิก</th>
                {cols.map(c => (
                  <th key={c.name} className={cell} style={{ backgroundColor: `#${c.hex}`, color: textOn(c.hex) }}>
                    <span className="block">{c.label}</span><span className="block">{c.code}</span>
                  </th>
                ))}
                <th className={`${cell} bg-[#1E3A5F] text-white`}>ค่าแรง (บาท)</th>
              </tr>
            </thead>
            <tbody>
              {dayKeys.map(d => (
                <tr key={d}>
                  <td className={`${cell} text-center text-xs whitespace-nowrap`}>{dateShort(d)}{days[d].carried && ' *'}</td>
                  {cols.map(c => {
                    const ids = days[d].ids[c.name];
                    if (!ids?.length) return <td key={c.name} className={`${cell} text-right`}>{fmtQty(days[d].qty[c.name] || 0)}</td>;
                    const adj = days[d].adjusted[c.name];
                    return (
                      <td key={c.name} onClick={() => setHistoryIds(ids)} role="button" tabIndex={0}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setHistoryIds(ids); }}
                        title={adj ? 'ยอดเบิกของใบนี้ถูกแก้ — กดดูประวัติเบิก–คืน' : 'กดดูประวัติเบิก–คืน'}
                        className={`${cell} text-right cursor-pointer hover:bg-blue-50 ${adj ? 'bg-amber-50 text-amber-800 underline decoration-dotted decoration-amber-500 underline-offset-4' : ''}`}>
                        {fmtQty(days[d].qty[c.name] || 0)}
                      </td>
                    );
                  })}
                  <td className={`${cell} text-right`}>{fmtMoney(days[d].wage)}</td>
                </tr>
              ))}
              <tr>
                <td className={`${cell} text-right`}>รวม</td>
                {cols.map(c => <td key={c.name} className={`${cell} text-right`}>{fmtQty(qtyTotal[c.name] || 0)}</td>)}
                <td className={cell}></td>
              </tr>
              <tr className="bg-[#DCFCE7] text-[#0B7A3B]">
                <td className={`${cell} text-right`}>ค่าแรง</td>
                {cols.map(c => <td key={c.name} className={`${cell} text-right`}>{wageTotal[c.name] ? fmtMoney(wageTotal[c.name]) : '-'}</td>)}
                <td className={`${cell} text-right`}>{fmtMoney(Object.values(wageTotal).reduce((s, v) => s + v, 0))}</td>
              </tr>
              <tr className="bg-[#0B7A3B] text-white text-base">
                <td className={`${cell} text-right`} colSpan={cols.length + 1}>ค่าแรงรอบนี้</td>
                <td className={`${cell} text-right`}>{fmtMoney(gross)}</td>
              </tr>
              {Object.keys(carry).sort().map(d => {
                // รวมช่องชนิดงานที่ว่างท้ายแถวเข้ากับช่องเหตุผล
                let used = 0;
                cols.forEach((c, i) => { if (carry[d].qty[c.name]) used = i + 1; });
                const returned = [...carry[d].returned].sort().map(dayMonth).join(', ');
                return (
                  <tr key={`carry-${d}`} className="bg-[#FEF3C7] text-[#B45309]">
                    <td className={`${cell} text-center text-xs whitespace-nowrap`}>{dateShort(d)}</td>
                    {cols.slice(0, used).map(c => <td key={c.name} className={`${cell} text-right`}>{fmtQty(carry[d].qty[c.name] || 0)}</td>)}
                    <td className={`${cell} text-center text-xs`} colSpan={cols.length - used + 1}>
                      ยกไป {TH_SHORT[Number(nextCycle.slice(5, 7)) - 1]} · คืนหลังวันตัดยอด{returned && ` (คืน ${returned})`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-gray-400 mt-1">กดตัวเลขในช่องเพื่อดูประวัติเบิก–คืนของใบเบิกนั้น · <span className="bg-amber-50 text-amber-800 px-1 rounded">แถบเหลือง</span> = ยอดเบิกเคยถูกแก้</p>
        {mainRows.some(r => r.carried_in) && (
          <p className="text-xs text-[#B45309] mt-1">* งานเบิกก่อนรอบนี้ ที่คืนหลังวันตัดยอดของรอบก่อน จึงได้ค่าแรงในรอบนี้</p>
        )}
      </div>

      {(cuts.length > 0 || warnings.length > 0 || Math.abs(totalCut) > 0.005) && (
        <div className="border rounded-lg text-sm overflow-hidden">
          <p className="px-3 py-2 bg-gray-50 text-xs text-gray-500">รายการหักเงิน / แจ้งเตือน (ไม่แสดงในใบเสร็จ)</p>
          {warnings.map((w, i) => <p key={`w${i}`} className="px-3 py-2 border-t bg-amber-50 text-amber-800">{w}</p>)}
          {cuts.map((c, i) => (
            <div key={i} className="flex justify-between gap-3 px-3 py-2 border-t text-rose-700">
              <span>{c.text}</span><span className="tabular-nums font-semibold shrink-0">-{fmtMoney(c.amount)}</span>
            </div>
          ))}
          {Math.abs(rounding) > 0.005 && (
            <div className="flex justify-between gap-3 px-3 py-2 border-t text-gray-500">
              <span>ปัดเศษเป็นบาทเต็ม</span><span className="tabular-nums shrink-0">{rounding > 0 ? '-' : '+'}{fmtMoney(Math.abs(rounding))}</span>
            </div>
          )}
          <div className="flex justify-between gap-3 px-3 py-2 border-t bg-green-50 font-bold text-green-800">
            <span>ค่าแรงสุทธิรอบนี้</span><span className="tabular-nums">{fmtMoney(net)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
