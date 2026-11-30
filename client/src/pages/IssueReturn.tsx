// หน้า "เบิก-คืนงานของสมาชิก" — รวมหน้าเบิกงานกับหน้ารับคืนงานไว้ที่เดียว สลับด้วยแท็บ
// แท็บเก็บไว้ใน URL (?tab=returns) กดย้อนกลับ/ส่งลิงก์แล้วได้แท็บเดิม
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpFromLine, RotateCcw } from 'lucide-react';
import { returnRequestApi } from '../api';
import Issues from './Issues';
import Returns from './Returns';

export default function IssueReturn() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'returns' ? 'returns' : 'issues';
  // คำขอคืนงานจากสมาชิกที่รอยืนยัน — ติดตัวเลขไว้ที่แท็บ จะได้เห็นแม้อยู่ฝั่งเบิกงาน
  const { data: pending = [] } = useQuery({
    queryKey: ['return-requests', 'pending'],
    queryFn: () => returnRequestApi.list('pending'),
    refetchInterval: 20000,
  });
  const waiting = (pending as any[]).length;

  return (
    <div>
      <div className="px-4 md:px-6 pt-4 md:pt-6 flex items-end justify-between flex-wrap gap-3">
        <h1 className="text-3xl md:text-[40px] leading-tight font-bold text-ink">เบิก-คืนงาน<br />ของสมาชิก</h1>
        <div className="inline-flex rounded-full bg-black/[0.06] p-1" role="tablist" aria-label="เบิกงานหรือรับคืนงาน">
          {([['issues', 'เบิกงาน', ArrowUpFromLine], ['returns', 'รับคืนงาน', RotateCcw]] as const).map(([key, label, Icon]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key}
              onClick={() => setParams(key === 'returns' ? { tab: key } : {}, { replace: true })}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-[15px] font-semibold transition-all ${tab === key ? 'bg-ink text-white shadow' : 'text-stone-700 hover:text-ink'}`}>
              <Icon size={17} /> {label}
              {key === 'returns' && waiting > 0 && (
                <span className="rounded-full bg-rust text-white text-[11px] leading-5 min-w-5 px-1.5" title="คำขอคืนงานรอยืนยัน">{waiting}</span>
              )}
            </button>
          ))}
        </div>
      </div>
      {tab === 'returns' ? <Returns /> : <Issues />}
    </div>
  );
}
