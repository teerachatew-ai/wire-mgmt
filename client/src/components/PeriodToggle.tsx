// ปุ่มสลับ "รายเดือน / สะสมทั้งหมด" แบบเดียวกับหน้าภาพรวม — ใช้คู่กับ DateRangeFilter (ค่าตัวกรองชุดเดียวกัน)
import { DateFilterValue, dateFilterLabel } from './DateRangeFilter';

export default function PeriodToggle({ value, month, onChange }: {
  value: DateFilterValue;
  month: string;   // เดือนที่ปุ่ม "เดือน ..." จะพาไป (YYYY-MM)
  onChange: (v: DateFilterValue) => void;
}) {
  const isAll = !value.date && !value.from && !value.to;
  const isMonth = value.date?.length === 7;
  const options: [boolean, string, DateFilterValue][] = [
    [isMonth, `เดือน ${dateFilterLabel({ date: month })}`, { date: month }],
    [isAll, 'สะสมทั้งหมด', {}],
  ];
  return (
    <div className="inline-flex rounded-full bg-black/[0.06] p-1 text-sm" role="group" aria-label="ช่วงยอดที่แสดง">
      {options.map(([active, label, next]) => (
        <button key={label} type="button" aria-pressed={active} onClick={() => onChange(next)}
          className={`px-4 py-1.5 rounded-full font-medium transition-all ${active ? 'bg-white text-ink shadow-sm' : 'text-stone-600 hover:text-ink'}`}>
          {label}
        </button>
      ))}
    </div>
  );
}
