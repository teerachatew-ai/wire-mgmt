// ประวัติของใบเบิก: เบิกครั้งแรกเท่าไร → รับคืนแต่ละครั้ง → ยอดเบิกถูกแก้เมื่อไร โดยใคร
// ใช้ได้ทั้งแทรกในหน้าต่างรายละเอียดใบเบิก (IssueTimeline) และเปิดเป็นหน้าต่างเดี่ยวจากหน้าค่าแรง (IssueHistoryDialog)
import { useQuery } from '@tanstack/react-query';
import { X, Loader2, PackageOpen, ArrowDownToLine, PencilLine } from 'lucide-react';
import { issueApi } from '../api';
import { useScrollLock } from '../utils/useScrollLock';

const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const dateTH = (d?: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
  return m ? `${Number(m[3])} ${TH_MONTH[Number(m[2]) - 1]} ${(Number(m[1]) + 543) % 100}` : d || '';
};
const timeOf = (atTh?: string) => (atTh || '').slice(11, 16);

// ยอดเบิกถูกแก้ไหม — ใช้โชว์ป้ายในรายการ (ส่วนต่างระหว่างยอดเบิกแรกกับยอดปัจจุบัน)
type QtyIssue = { quantity?: number; first_qty?: number | null; orig_quantity?: number | null };
export function qtyAdjustOf(issue: QtyIssue) {
  const first = issue.first_qty ?? issue.orig_quantity;
  if (first == null) return null;
  const diff = Number(issue.quantity) - Number(first);
  return Math.abs(diff) > 0.0001 ? { from: Number(first), to: Number(issue.quantity), diff } : null;
}

export function IssueTimeline({ issueId, heading }: { issueId: number; heading?: boolean }) {
  const { data, isLoading, isError } = useQuery({ queryKey: ['issue-history', issueId], queryFn: () => issueApi.history(issueId), staleTime: 0 });
  if (isLoading) return <div className="py-6 text-center text-gray-400"><Loader2 size={18} className="animate-spin inline" /></div>;
  if (isError || !data) return <p className="text-xs text-rose-600">โหลดประวัติไม่สำเร็จ</p>;
  const { summary, timeline, issue } = data as any;
  const unit = issue.unit || '';
  const diff = summary.current_qty - summary.first_qty;

  return (
    <div className="space-y-3">
      {heading && <p className="text-sm font-bold text-blue-700">{issue.code} <span className="font-normal text-gray-500">· {issue.product_name}</span></p>}
      {/* สรุป 1 บรรทัด: เบิกครั้งแรก → ยอดเบิกปัจจุบัน → คืนแล้ว */}
      <div className="grid grid-cols-3 gap-2 text-center bg-gray-50 rounded-xl p-2.5">
        <div><p className="text-[11px] text-gray-400">เบิกครั้งแรก</p><p className="font-bold tabular-nums">{fmt(summary.first_qty)}</p></div>
        <div>
          <p className="text-[11px] text-gray-400">ยอดเบิกตอนนี้</p>
          <p className={`font-bold tabular-nums ${summary.adjusted ? 'text-amber-700' : ''}`}>{fmt(summary.current_qty)}
            {summary.adjusted && <span className="text-[11px] font-semibold"> ({diff > 0 ? '+' : ''}{fmt(diff)})</span>}</p>
        </div>
        <div><p className="text-[11px] text-gray-400">คืนแล้วรวม</p><p className="font-bold text-green-600 tabular-nums">{fmt(summary.returned_total)}</p></div>
      </div>

      <ol className="relative ml-2 border-l-2 border-gray-200 space-y-3">
        {timeline.map((e: any, idx: number) => (
          <li key={idx} className="pl-4 relative">
            <span className={`absolute -left-[9px] top-1 w-4 h-4 rounded-full border-2 border-white flex items-center justify-center text-white
              ${e.type === 'issue' ? 'bg-blue-500' : e.type === 'return' ? 'bg-green-500' : 'bg-amber-500'}`}>
              {e.type === 'issue' ? <PackageOpen size={9} /> : e.type === 'return' ? <ArrowDownToLine size={9} /> : <PencilLine size={9} />}
            </span>

            {e.type === 'issue' && (
              <div className="text-sm">
                <p className="font-semibold text-gray-800">เบิกงาน <span className="tabular-nums">{fmt(e.qty)}</span> {unit}</p>
                <p className="text-xs text-gray-500">วันที่เบิก {dateTH(e.date)}{e.by && <> · บันทึกโดย {e.by}</>}{e.note && <> · {e.note}</>}</p>
              </div>
            )}

            {e.type === 'return' && (
              <div className="text-sm">
                <p className="font-semibold text-gray-800">
                  รับคืน <span className="tabular-nums">{fmt(e.total)}</span> {unit}
                  {e.kind === 'late_ng' && <span className="ml-1 text-xs text-rose-600 font-medium">โรงงานแจ้งภายหลัง</span>}
                </p>
                <p className="text-xs text-gray-500">
                  วันที่คืน {dateTH(e.date)} · บันทึกเมื่อ {dateTH(e.at_th)} {timeOf(e.at_th)}{e.by && <> โดย {e.by}</>}
                </p>
                <p className="text-xs text-gray-600 mt-0.5">
                  {[
                    e.good && `งานดี ${fmt(e.good)}`, e.ng_factory && `NG โรงงาน ${fmt(e.ng_factory)}`, e.ng_cut && `NG ตัดเสีย ${fmt(e.ng_cut)}`,
                    e.ng_rope && `NG ดึงเชือก ${fmt(e.ng_rope)}`, e.ng_other && `NG อื่นๆ ${fmt(e.ng_other)}`, e.waste && `เศษ ${fmt(e.waste)}`,
                    e.lost && `ของหาย ${fmt(e.lost)}`, e.uncut && `ไม่ได้ตัด ${fmt(e.uncut)}`, e.rework && `(งานแก้ ${fmt(e.rework)} นับอยู่ในงานดี)`,
                  ].filter(Boolean).join(' · ') || '—'}
                </p>
                {e.note && <p className="text-xs text-gray-400">หมายเหตุ: {e.note}</p>}
                {e.adjust && <AdjustLine a={e.adjust} unit={unit} nested />}
              </div>
            )}

            {e.type === 'adjust' && <AdjustLine a={e} unit={unit} />}
          </li>
        ))}
      </ol>
      {summary.since && (
        <p className="text-[11px] text-gray-400">
          ระบบเก็บประวัติการแก้ยอดเบิกแบบละเอียด (ใคร/เมื่อไร) ตั้งแต่ {dateTH(summary.since)} · รายการก่อนหน้าดึงจากประวัติการแก้ไขเท่าที่มี
        </p>
      )}
    </div>
  );
}

function AdjustLine({ a, unit, nested }: { a: any; unit: string; nested?: boolean }) {
  const changed = Math.abs(a.to - a.from) > 0.0001;
  return (
    <div className={`${nested ? 'mt-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2 py-1.5' : ''} text-sm`}>
      <p className={`font-semibold ${nested ? 'text-amber-800 text-xs' : 'text-gray-800'}`}>
        {a.label}
        {changed && <span className="tabular-nums"> : {fmt(a.from)} → <span className="text-amber-700">{fmt(a.to)}</span> {unit}</span>}
        {!changed && a.orig_from != null && a.orig_to != null && <span className="tabular-nums font-normal text-gray-500"> (ยอดฐานเดิม {fmt(a.orig_from)} → {fmt(a.orig_to)})</span>}
      </p>
      {!nested && <p className="text-xs text-gray-500">{a.date ? dateTH(a.date) : <>{dateTH(a.at_th)} {timeOf(a.at_th)}</>}{a.user && <> · โดย {a.user}</>}</p>}
      {nested && <p className="text-[11px] text-amber-700">{a.user ? `โดย ${a.user}` : ''}</p>}
      {(a.note || a.recorder) && (
        <p className="text-xs text-gray-600">เหตุผล: {a.note || '—'} · ผู้บันทึก: {a.recorder || '—'}</p>
      )}
      {a.approx && <p className="text-[11px] text-gray-400">{a.approx}</p>}
    </div>
  );
}

// ป้ายเล็กๆ ในรายการ — บอกว่าใบนี้ยอดเบิกถูกแก้ (กดเพื่อดูประวัติ)
export function QtyAdjustBadge({ issue, onClick }: { issue: QtyIssue; onClick?: () => void }) {
  const a = qtyAdjustOf(issue);
  if (!a) return null;
  return (
    <button type="button" onClick={onClick} title="ยอดเบิกถูกแก้ — กดดูประวัติ"
      className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums hover:bg-amber-200 whitespace-nowrap">
      <PencilLine size={9} /> เบิก {fmt(a.from)} → {fmt(a.to)}
    </button>
  );
}

export function IssueHistoryDialog({ issueId, issueIds, title, onClose }: { issueId: number; issueIds?: number[]; title?: string; onClose: () => void }) {
  const many = issueIds && issueIds.length > 1;
  useScrollLock();
  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4" onClick={e => { e.stopPropagation(); onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto" style={{ overscrollBehavior: 'contain' }} onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white rounded-t-2xl">
          <h3 className="font-semibold text-gray-800 text-base">{title || 'ประวัติใบเบิก'}</h3>
          <button onClick={onClose} className="p-1 rounded-lg hover:bg-gray-100"><X size={20} className="text-gray-400" /></button>
        </div>
        <div className="p-4 space-y-6">{many ? issueIds!.map(id => <IssueTimeline key={id} issueId={id} heading />) : <IssueTimeline issueId={issueId} />}</div>
      </div>
    </div>
  );
}
