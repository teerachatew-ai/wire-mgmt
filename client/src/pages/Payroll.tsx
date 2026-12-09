import React, { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { reportApi } from '../api';
import {
  DollarSign, Users, TrendingUp,
  ChevronDown, ChevronUp, Loader2,
  Wallet, Building2, FileText, RotateCcw, Save, X, Eye, Scale, PiggyBank, ShieldAlert, Phone
} from 'lucide-react';
import ExportExcelButton from '../components/ExportExcelButton';
import PayReceipt from '../components/PayReceipt';
import { IssueHistoryDialog } from '../components/IssueTimeline';
import { downloadBlob, openDownloadTab } from '../utils/downloadBlob';

// เลขที่พนักงานนำหน้าชื่อ — แบบเดียวกับตารางหน้าเบิกงาน
const StaffNo = ({ no }: { no?: number | null }) =>
  no == null ? null : <span className="inline-block min-w-[1.5rem] mr-1 font-bold tabular-nums text-gray-800">{no}.</span>;

const fmtQty = (n: number) => Number(n || 0).toLocaleString();

// วันที่แบบสั้น dd/mm/yyyy (พ.ศ.)
function fmtDate(s: string) {
  if (!s) return '';
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear() + 543}`;
}

// รายละเอียดงานของสมาชิกใน "รอบจ่าย" (ตาม cut-off) — ยอดตรงกับค่าแรงที่แสดง
function MemberBreakdown({ member, month, onClose }: { member: any; month: string; onClose: () => void }) {
  const [historyId, setHistoryId] = useState<number | null>(null);   // หน้าต่างประวัติยอดเบิก–คืนของใบเบิก
  const { data, isLoading: loadingRows } = useQuery({
    queryKey: ['member-paycycle', member.member_id, month],
    queryFn: () => reportApi.memberPayCycle(member.member_id, month),
  });
  const { data: receipt, isLoading: loadingReceipt, isError } = useQuery({
    queryKey: ['member-receipt', member.member_id, month],
    queryFn: () => reportApi.memberReceipt(member.member_id, month),
  });
  const isLoading = loadingRows || loadingReceipt;
  const rows: any[] = data?.rows || [];
  const totGood = rows.reduce((s, r) => s + (Number(r.good_qty) || 0), 0);
  const totWage = rows.reduce((s, r) => s + (Number(r.wage) || 0), 0);
  // จำนวนใบเบิกที่ยอดเบิกถูกแก้ (นับใบละครั้ง)
  const adjustedIssues = new Set(rows.filter(r => r.issue_first_qty != null && Math.abs(Number(r.issue_qty) - Number(r.issue_first_qty)) > 0.0001).map(r => r.issue_id)).size;
  // สรุปงานเสีย/งานแก้ไขของแถว — แสดงเฉพาะชนิดที่มี
  const ngParts = (r: any) => [
    r.ng_strike && `NG ครั้งที่ ${r.ng_strike}`,
    r.ng_cut > 0 && `NG สมาชิก ${fmtQty(r.ng_cut)}`,
    r.ng_rope > 0 && `ดึงเชือก ${fmtQty(r.ng_rope)}`,
    r.ng_factory > 0 && `โรงงาน ${fmtQty(r.ng_factory)}`,
    r.rework_qty > 0 && `แก้ไข ${fmtQty(r.rework_qty)}`,
  ].filter(Boolean) as string[];

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-5xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b shrink-0">
          <div>
            <h3 className="font-semibold text-gray-800"><StaffNo no={member.member_staff_no} />{member.member_name}{member.member_nickname && <span className="text-gray-400 font-normal"> ({member.member_nickname})</span>}</h3>
            <p className="text-xs text-gray-500 mt-0.5">รอบจ่าย {monthLabel(month)} (ตามวัน cut-off)</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto flex-1 p-4 space-y-4">
          {isLoading ? (
            <div className="py-10 text-center text-gray-400"><Loader2 size={22} className="animate-spin mx-auto" /></div>
          ) : isError ? (
            <div className="py-10 text-center text-rose-500">โหลดข้อมูลไม่สำเร็จ ลองปิดแล้วเปิดใหม่</div>
          ) : !receipt?.member ? (
            <div className="py-10 text-center text-gray-400">ไม่มีงานในรอบจ่ายนี้</div>
          ) : (
            <>
              <PayReceipt receipt={receipt} />
              <details className="border rounded-lg">
                <summary className="cursor-pointer select-none px-3 py-2 text-sm text-gray-600">
                  ดูรายการรับคืนทีละใบ ({rows.length} ครั้ง) · กดเลขใบเบิกเพื่อดูประวัติเบิก–คืน
                  {adjustedIssues > 0 && <span className="ml-1.5 rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[11px] font-semibold">ยอดเบิกถูกแก้ {adjustedIssues} ใบ</span>}
                </summary>
                <div className="overflow-x-auto border-t">
              {/* รายการรับคืนแต่ละครั้ง */}
              <table className="w-full text-sm">
                <thead className="border-b text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">วันที่เบิก</th>
                    <th className="px-3 py-2 text-left font-medium">เบิก / คืน</th>
                    <th className="px-3 py-2 text-left font-medium">ประเภทงาน</th>
                    <th className="px-3 py-2 text-right font-medium text-green-600">งานดี</th>
                    <th className="px-3 py-2 text-right font-medium text-rose-500">NG / แก้ไข</th>
                    <th className="px-3 py-2 text-right font-medium text-green-700">ค่าแรง (บาท)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r: any) => (
                    <tr key={r.id} className="border-b border-gray-50">
                      <td className="px-3 py-2 text-gray-700">{String(r.issued_at || '').slice(0, 10)}</td>
                      <td className="px-3 py-2 text-xs text-gray-500">
                        <button type="button" className="font-mono text-blue-600 underline decoration-dotted hover:text-blue-800" title="ดูประวัติเบิก–คืนของใบนี้"
                          onClick={() => setHistoryId(r.issue_id)}>{r.issue_code}</button>
                        {r.issue_first_qty != null && Math.abs(Number(r.issue_qty) - Number(r.issue_first_qty)) > 0.0001 && (
                          <span className="ml-1.5 rounded-full bg-amber-100 text-amber-800 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums whitespace-nowrap">
                            เบิก {fmtQty(r.issue_first_qty)} → {fmtQty(r.issue_qty)}
                          </span>
                        )}
                        {r.returned_at && <span className="block text-gray-400">คืน {String(r.returned_at).slice(0, 10)}</span>}
                      </td>
                      <td className="px-3 py-2 text-gray-700 inline-flex items-center gap-1.5">
                        {r.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300" style={{ backgroundColor: r.color }} />}{r.product_name}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-600">{fmtQty(r.good_qty)}</td>
                      <td className="px-3 py-2 text-right text-xs text-rose-500">
                        {ngParts(r).length ? ngParts(r).map(t => <span key={t} className="block whitespace-nowrap">{t}</span>) : '-'}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums font-semibold text-green-700">{fmt(r.wage)}</td>
                    </tr>
                  ))}
                  <tr className="bg-gray-50 font-semibold">
                    <td colSpan={3} className="px-3 py-2 text-gray-700">รวม ({rows.length} ครั้ง)</td>
                    <td className="px-3 py-2 text-right tabular-nums text-green-700">{fmtQty(totGood)}</td>
                    <td></td>
                    <td className="px-3 py-2 text-right tabular-nums text-green-800">{fmt(totWage)}</td>
                  </tr>
                </tbody>
              </table>
                </div>
                <p className="text-[11px] text-gray-400 px-3 py-2">* ค่าแรงรายแถวยังไม่หักค่าปรับ NG (งานแก้ไขหักตาม % แล้ว)</p>
              </details>
            </>
          )}
        </div>
      </div>
      {historyId != null && <IssueHistoryDialog issueId={historyId} title="ประวัติเบิก–คืน ของใบเบิก" onClose={() => setHistoryId(null)} />}
    </div>
  );
}

// ช่องกรอกค่าตอบแทนผู้บริหารรายเดือน (กำหนดเอง / ใช้อัตโนมัติ)
function MgrCompInput({ mg, month, onSaved }: { mg: any; month: string; onSaved: () => void }) {
  const isPercent = mg.compensation_type === 'percent';
  // แบบ % ของรายรับ: กรอก/แสดงเป็น "%" เฉพาะเดือนนี้ (ค่าเริ่มต้น = % ปกติของผู้บริหารคนนี้ ถ้ายังไม่เคยกำหนดเอง)
  // แบบจำนวนคงที่: กรอก/แสดงเป็นบาทเหมือนเดิม
  const defaultVal = () => isPercent
    ? String(mg.overridden ? mg.override_value : mg.amount)
    : String(Math.round((mg.computed || 0) * 100) / 100);
  const [val, setVal] = useState<string>(defaultVal());
  const [saving, setSaving] = useState(false);
  useEffect(() => { setVal(defaultVal()); }, [mg.computed, mg.override_value, mg.amount, month]);
  const changed = Number(val || 0) !== Number(defaultVal() || 0);
  const save = async () => { setSaving(true); try { await reportApi.setManagerMonth({ month, manager_id: mg.id, amount: val === '' ? null : Number(val) }); onSaved(); } finally { setSaving(false); } };
  const reset = async () => { setSaving(true); try { await reportApi.setManagerMonth({ month, manager_id: mg.id, amount: null }); onSaved(); } finally { setSaving(false); } };
  return (
    <div className="flex flex-col items-end gap-0.5">
      <div className="flex items-center justify-end gap-1.5">
        {mg.overridden ? <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">กำหนดเอง</span>
          : <span className="text-[10px] px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">อัตโนมัติ</span>}
        <div className="flex items-center gap-1">
          <input type="number" step="0.01" className="input !min-h-[34px] !py-1 !px-2 text-sm w-24 text-right" value={val} onChange={e => setVal(e.target.value)} />
          <span className="text-xs text-gray-400 w-4">{isPercent ? '%' : 'บ.'}</span>
        </div>
        {changed && <button className="text-blue-600 hover:text-blue-800" title="บันทึกเดือนนี้" onClick={save} disabled={saving}><Save size={15} /></button>}
        {mg.overridden && !changed && <button className="text-gray-400 hover:text-gray-600" title="กลับไปใช้อัตโนมัติ" onClick={reset} disabled={saving}><RotateCcw size={14} /></button>}
      </div>
      {isPercent && <span className="text-[10px] text-gray-400">= ฿{fmt(mg.computed)}</span>}
    </div>
  );
}

/* ─── helpers ─────────────────────────────────────────────── */
const fmt = (n: number) => Number(n || 0).toLocaleString('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

const monthLabel = (m: string) => {
  if (!m) return '';
  const [y, mo] = m.split('-');
  const names = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  return `${names[parseInt(mo) - 1]} ${parseInt(y) + 543}`;
};
/* เปิดหน้าใบเซ็นรับเงิน (พิมพ์เป็น PDF ได้) */
function openPayrollSignSheet(data: any, monthName: string) {
  const members = data.members || [];
  const multiPage = members.length > 13;   // เกิน 1 หน้า A4 -> ไม่แสดงยอดรวมสมาชิก
  const rows = members.map((m: any) => `
    <tr>
      <td class="c">${m.member_staff_no ?? '-'}</td>
      <td>${m.member_name}${m.member_nickname ? ` (${m.member_nickname})` : ''}</td>
      <td class="r">${fmt(m.total_wage)}</td>
      <td></td>
      <td></td>
    </tr>`).join('');
  const html = `<!DOCTYPE html><html lang="th"><head><meta charset="UTF-8"/>
    <link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600&display=swap" rel="stylesheet"/>
    <style>
      *{box-sizing:border-box;margin:0;padding:0;font-family:'Sarabun',sans-serif;}
      @page{size:A4;margin:14mm;}
      body{color:#1f2937;font-size:14px;}
      h1{font-size:18px;font-weight:600;}
      .sub{color:#6b7280;font-size:13px;margin:2px 0 14px;}
      table{width:100%;border-collapse:collapse;}
      th,td{border:1px solid #999;padding:8px 10px;font-size:13px;vertical-align:middle;}
      th{background:#f1f3f5;font-weight:600;text-align:left;}
      td.c,th.c{text-align:center;width:42px;}
      td.r,th.r{text-align:right;}
      .sig{width:170px;} .note{width:150px;}
      tr{height:40px;}
      tfoot td{font-weight:600;background:#f8f9fa;}
      .signline{margin-top:36px;display:flex;justify-content:space-between;font-size:13px;}
      .signline div{text-align:center;width:45%;}
      .dot{border-top:1px dotted #555;margin-bottom:5px;height:1px;}
      @media print{.no-print{display:none!important;}}
      @media screen{body{background:#e5e7eb;padding:20px;}.sheet{background:#fff;max-width:210mm;margin:0 auto;padding:14mm;box-shadow:0 2px 12px rgba(0,0,0,.15);}}
    </style></head><body>
    <div class="no-print" style="max-width:210mm;margin:0 auto 12px;display:flex;gap:8px;">
      <button onclick="window.print()" style="background:#2563eb;color:#fff;border:0;padding:8px 18px;border-radius:6px;cursor:pointer;font-family:Sarabun;font-weight:600;">🖨️ พิมพ์ / บันทึก PDF</button>
      <button onclick="window.close()" style="background:#fff;border:1px solid #bbb;padding:8px 18px;border-radius:6px;cursor:pointer;font-family:Sarabun;">ปิด</button>
    </div>
    <div class="sheet">
      <h1>ใบเซ็นรับเงินค่าแรง — รอบจ่าย ${monthName}</h1>
      <p class="sub">วิสาหกิจชุมชนตัดสายไฟ · จำนวนสมาชิก ${members.length} คน${multiPage ? '' : ` · ยอดรวม ${fmt(data.total_wage)} บาท`}</p>
      <table>
        <thead><tr>
          <th class="c">เลขที่</th>
          <th>รายชื่อพนักงาน</th>
          <th class="r">จำนวนเงินที่ได้รับ (บาท)</th>
          <th class="sig">ลายเซ็นรับเงิน</th>
          <th class="note">หมายเหตุ</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        ${multiPage ? '' : `<tfoot><tr><td class="c"></td><td>รวมทั้งหมด</td><td class="r">${fmt(data.total_wage)}</td><td></td><td></td></tr></tfoot>`}
      </table>
      <div class="signline">
        <div><div class="dot"></div>ผู้จ่ายเงิน</div>
        <div><div class="dot"></div>ผู้ตรวจสอบ</div>
      </div>
    </div>
    <script>setTimeout(function(){window.print();},700);</script>
  </body></html>`;
  const w = window.open('', '_blank', 'width=900,height=700,scrollbars=yes');
  if (w) { w.document.write(html); w.document.close(); }
}

/* ─── Summary cards ───────────────────────────────────────── */
function SummaryCards({ data }: { data: any }) {
  const cards = [
    { label: 'รายได้จาก Amphenol', value: data.month_revenue ?? 0, color: 'blue', icon: DollarSign, note: 'เดือนนี้ (ฐานคิดค่าตอบแทน)' },
    { label: 'ค่าแรงสมาชิกรวม', value: data.total_wage, color: 'orange', icon: Building2, note: `${data.members?.length || 0} คน` },
    { label: 'ค่าตอบแทนผู้บริหาร', value: data.total_manager_comp, color: 'purple', icon: Users, note: `% ของรายได้ · ${data.managers?.length || 0} คน` },
    { label: 'จ่ายสุทธิให้สมาชิก', value: data.net_payout, color: 'green', icon: Wallet, note: 'ค่าแรง − กองกลาง' },
  ];
  // การ์ดสีทึบชุดเดียวกับหน้าภาพรวม
  const colorMap: any = {
    blue:   { box: 'bg-forest text-white',  soft: 'text-white/85' },
    orange: { box: 'bg-mustard text-ink',   soft: 'text-ink/75' },
    purple: { box: 'bg-rust text-white',    soft: 'text-white/85' },
    green:  { box: 'bg-ink text-white',     soft: 'text-white/75' },
  };
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {cards.map(c => {
        const t = colorMap[c.color];
        const Icon = c.icon;
        return (
          <div key={c.label} className={`rounded-3xl p-4 shadow-lg shadow-stone-900/10 ${t.box}`}>
            <div className={`flex items-center gap-2 mb-2 ${t.soft}`}>
              <Icon size={16} />
              <span className="text-xs">{c.label}</span>
            </div>
            <p className="text-2xl font-bold tabular-nums">{fmt(c.value)}</p>
            <p className={`text-xs mt-1 ${t.soft}`}>{c.note}</p>
          </div>
        );
      })}
    </div>
  );
}

/* ─── Top 10 สมาชิกที่ได้เงินมากสุดของเดือน ─────────────────── */
function Top5Earners({ members, month, onPick }: { members: any[]; month: string; onPick: (m: any) => void }) {
  const top = [...(members || [])].sort((a, b) => (b.total_wage || 0) - (a.total_wage || 0)).slice(0, 10);
  if (top.length === 0) return null;
  const max = top[0].total_wage || 1;
  const medal = ['🥇', '🥈', '🥉'];   // อันดับ 4 ขึ้นไปแสดงเป็นตัวเลข
  return (
    <div className="card p-0 overflow-hidden">
      <div className="px-4 py-3 border-b bg-amber-50 flex items-center gap-2">
        <TrendingUp size={15} className="text-amber-600" />
        <h2 className="font-semibold text-amber-800 text-sm">Top 10 ค่าแรงสูงสุด — {monthLabel(month)}</h2>
      </div>
      <div className="p-4 space-y-2.5">
        {top.map((m: any, i: number) => (
          <button key={m.member_id} type="button" onClick={() => onPick(m)}
            className="w-full flex items-center gap-3 text-left hover:bg-gray-50 rounded-lg px-2 py-1 -mx-2 transition-colors">
            <span className="w-7 text-center text-sm shrink-0 tabular-nums text-gray-500">{medal[i] ?? `${i + 1}.`}</span>
            <span className="w-40 shrink-0 truncate text-sm font-medium text-gray-800">
              {m.member_name}{m.member_nickname && <span className="text-gray-400 font-normal"> ({m.member_nickname})</span>}
            </span>
            <span className="flex-1 h-4 bg-gray-100 rounded-full overflow-hidden">
              <span className="block h-full bg-gradient-to-r from-amber-400 to-orange-500 rounded-full"
                style={{ width: `${Math.max(6, ((m.total_wage || 0) / max) * 100)}%` }} />
            </span>
            <span className="w-24 text-right text-sm font-bold text-green-700 shrink-0">{fmt(m.total_wage)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ─── Tab 1: รายเดือน ─────────────────────────────────────── */
function MonthlyTab() {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [month, setMonth] = useState(defaultMonth);
  const [fetching, setFetching] = useState(false);
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [viewMember, setViewMember] = useState<any>(null);   // ดูรายละเอียดการรับงานรายคน
  const [detailBusy, setDetailBusy] = useState('');
  const [includeCopy, setIncludeCopy] = useState(true);   // เต็มรูปแบบ (ต้นฉบับ+คู่ฉบับ) หรือตรวจทาน (ต้นฉบับอย่างเดียว) — มีผลเฉพาะ PDF
  const [reprint, setReprint] = useState(false);   // ติดป้าย "REPRINT" มุมซ้ายบน — ใช้ตอนพิมพ์ซ้ำเอกสารที่หายหรือพิมพ์ผิด (ทั้ง Excel และ PDF)
  const [blackAndWhite, setBlackAndWhite] = useState(false);   // เวอร์ชันขาวดำ — แปลงสีทุกจุดเป็นเฉดเทา (ทั้ง Excel และ PDF)

  const load = async () => {
    setFetching(true);
    try { setData(await reportApi.payrollMonthly(month)); }
    finally { setFetching(false); }
  };

  // 1 ปุ่ม = 1 ไฟล์: ใบเสร็จรับเงิน (A4 แนวตั้ง) · ใบหักเงิน/ใบเตือน NG (A5) — ขอทีละไฟล์ (ขอพร้อมกันแล้วตัวแปลง PDF ชนกันจนสร้างไม่สำเร็จ)
  const downloadPayrollDetail = async (format: 'pdf' | 'xlsx', doc: 'receipt' | 'deduction') => {
    const tab = openDownloadTab();
    setDetailBusy(`${doc}-${format}`);
    try {
      const blob = await reportApi.payrollDetailExport(month, format === 'pdf' ? 'pdf' : undefined, doc === 'receipt' ? 'A4' : 'A5', includeCopy, reprint, blackAndWhite, doc);
      downloadBlob(blob, `${doc === 'receipt' ? 'ใบเสร็จรับเงิน' : 'ใบหักเงิน-NG'}-${month}.${format}`, tab);
    } catch (e: any) {
      tab?.close();
      if (e?.response?.status === 404) alert('เดือนนี้ไม่มีสมาชิกที่ถูกหักเงินหรือถูกเตือน NG');
      else alert(doc === 'receipt' ? 'สร้างใบเสร็จรับเงินไม่สำเร็จ' : 'สร้างใบหักเงิน NG ไม่สำเร็จ');
    } finally { setDetailBusy(''); }
  };

  const matchMember = (m: any) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return m.member_name.toLowerCase().includes(q)
      || (m.member_nickname ?? '').toLowerCase().includes(q)
      || m.member_code.toLowerCase().includes(q);
  };

  return (
    <div className="space-y-4">
      {/* Filter */}
      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">รอบจ่าย (เดือน)</label>
          <input type="month" className="input" value={month} onChange={e => setMonth(e.target.value)} />
        </div>
        <button className="btn-primary flex items-center gap-2" onClick={load} disabled={fetching}>
          {fetching ? <><Loader2 size={14} className="animate-spin" /> กำลังคำนวณ...</> : 'คำนวณ'}
        </button>
        {data?.members?.length > 0 && (
          <ExportExcelButton filename={`ค่าแรงรายเดือน-${data.month}`} label="Export Excel" rows={data.members.map((m: any) => ({
            'เดือน': data.month, 'เลขที่': m.member_staff_no ?? '', 'รหัส': m.member_code, 'ชื่อ': m.member_name, 'ชื่อเล่น': m.member_nickname || '',
            'ธนาคาร': m.bank_name || '', 'เลขบัญชี': m.bank_account || '',
            'จำนวนที่ตัด (แยกชนิด)': (m.products || []).map((p: any) => `${p.name} ${fmtQty(p.qty)}`).join(' / '),
            'NG ตัด': m.ng_cut_qty, 'เกินเกณฑ์': m.ng_excess_qty, 'ถูกหัก(บาท)': m.ng_deduction,
            'ค่าแรงสุทธิ(บาท)': m.total_wage,
          }))} />
        )}
        {data?.members?.length > 0 && (
          <button className="btn-secondary flex items-center gap-2"
            onClick={() => openPayrollSignSheet(data, monthLabel(data.month))}>
            <FileText size={14} /> พิมพ์ใบเซ็นรับเงิน (PDF)
          </button>
        )}
        {data?.members?.length > 0 && (
          <div>
            <label className="label">รูปแบบพิมพ์ (PDF)</label>
            <select className="input" value={includeCopy ? 'full' : 'review'} onChange={e => setIncludeCopy(e.target.value === 'full')}>
              <option value="full">เต็มรูปแบบ (ต้นฉบับ+คู่ฉบับ)</option>
              <option value="review">ตรวจทาน (ต้นฉบับอย่างเดียว)</option>
            </select>
          </div>
        )}
        {data?.members?.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none pb-2.5" title="ติดป้าย REPRINT สีแดงตัวหนามุมซ้ายบนของทุกใบ ใช้ตอนพิมพ์ซ้ำเอกสารที่หายหรือพิมพ์ผิดพลาด">
            <input type="checkbox" className="w-4 h-4" checked={reprint} onChange={e => setReprint(e.target.checked)} />
            ทำเครื่องหมาย REPRINT
          </label>
        )}
        {data?.members?.length > 0 && (
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none pb-2.5" title="แปลงสีทั้งหมด (พื้นหลังหัวตาราง/สีป้ายสินค้า) เป็นเฉดเทา ประหยัดหมึกสี/พิมพ์ด้วยเครื่องขาวดำ">
            <input type="checkbox" className="w-4 h-4" checked={blackAndWhite} onChange={e => setBlackAndWhite(e.target.checked)} />
            เวอร์ชันขาวดำ
          </label>
        )}
        {data?.members?.length > 0 && (
          <button className="btn-secondary flex items-center gap-2" disabled={!!detailBusy} onClick={() => downloadPayrollDetail('pdf', 'receipt')}>
            {detailBusy === 'receipt-pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} ใบเสร็จรับเงิน A4 (PDF)
          </button>
        )}
        {data?.members?.length > 0 && (
          <button className="btn-secondary flex items-center gap-2" disabled={!!detailBusy} onClick={() => downloadPayrollDetail('xlsx', 'receipt')}>
            {detailBusy === 'receipt-xlsx' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} ใบเสร็จรับเงิน A4 (Excel)
          </button>
        )}
        {data?.members?.length > 0 && (
          <button className="btn-secondary flex items-center gap-2" disabled={!!detailBusy} onClick={() => downloadPayrollDetail('pdf', 'deduction')}>
            {detailBusy === 'deduction-pdf' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} ใบหักเงิน NG A5 (PDF)
          </button>
        )}
        {data?.members?.length > 0 && (
          <button className="btn-secondary flex items-center gap-2" disabled={!!detailBusy} onClick={() => downloadPayrollDetail('xlsx', 'deduction')}>
            {detailBusy === 'deduction-xlsx' ? <Loader2 size={14} className="animate-spin" /> : <FileText size={14} />} ใบหักเงิน NG A5 (Excel)
          </button>
        )}
        <p className="w-full text-xs text-gray-400 mt-1">
          แสดงค่าแรงตาม “รอบจ่าย” (จ่ายจริงวันที่ 25 ของเดือนถัดไป) — งานที่รับคืนหลังเส้นตาย (วันทำการก่อนวันสุดท้าย) จะถูกเลื่อนไปรอบเดือนถัดไปโดยอัตโนมัติ
        </p>
      </div>

      {data && (
        <>
          <SummaryCards data={data} />

          <Top5Earners members={data.members || []} month={data.month} onPick={setViewMember} />

          {/* Manager compensation breakdown */}
          {data.managers?.length > 0 && (
            <div className="card p-0 overflow-hidden">
              <div className="px-4 py-3 border-b bg-purple-50 flex items-center gap-2">
                <Users size={15} className="text-purple-600" />
                <h2 className="font-semibold text-purple-800 text-sm">ค่าตอบแทนผู้บริหาร</h2>
              </div>
              <table className="w-full text-sm">
                <thead className="border-b bg-gray-50">
                  <tr className="text-left text-xs text-gray-500">
                    <th className="px-4 py-2.5 font-medium">ลำดับ</th>
                    <th className="px-4 py-2.5 font-medium">ชื่อ-ตำแหน่ง</th>
                    <th className="px-4 py-2.5 font-medium">รูปแบบ</th>
                    <th className="px-4 py-2.5 font-medium text-right">อัตรา</th>
                    <th className="px-4 py-2.5 font-medium text-right">ค่าตอบแทนเดือนนี้</th>
                  </tr>
                </thead>
                <tbody>
                  {data.managers.map((mg: any, i: number) => (
                    <tr key={mg.id} className="border-b border-gray-50 hover:bg-gray-50">
                      <td className="px-4 py-2.5 text-gray-400 text-xs">คนที่ {i + 1}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-gray-800">{mg.name}</p>
                        {mg.role && <p className="text-xs text-gray-400">{mg.role}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-xs">
                        <span className={`px-2 py-0.5 rounded-full ${mg.compensation_type === 'percent' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                          {mg.compensation_type === 'percent' ? `% ของรายได้` : 'ตายตัว'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-gray-600">
                        {mg.compensation_type === 'percent' ? `${mg.amount}%` : `${fmt(mg.amount)} บาท`}
                      </td>
                      <td className="px-4 py-2.5"><MgrCompInput mg={mg} month={month} onSaved={load} /></td>
                    </tr>
                  ))}
                  <tr className="bg-purple-50 border-t">
                    <td colSpan={4} className="px-4 py-2.5 text-sm font-semibold text-purple-800">รวมค่าตอบแทนผู้บริหาร</td>
                    <td className="px-4 py-2.5 text-right font-bold text-purple-800">{fmt(data.total_manager_comp)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          {/* Member wages */}
          <div className="card p-0 overflow-hidden">
            <div className="px-4 py-3 border-b bg-gray-50 flex flex-wrap items-center gap-2">
              <DollarSign size={15} className="text-green-600" />
              <h2 className="font-semibold text-gray-700 text-sm">ค่าแรงรายคน เดือน {month}</h2>
              <input
                className="input ml-auto max-w-xs !min-h-[40px] !py-2"
                placeholder="ค้นหาชื่อ-สกุล หรือชื่อเล่น..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead className="border-b">
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-4 py-3 font-medium">รหัส</th>
                  <th className="px-4 py-3 font-medium">ชื่อ</th>
                  <th className="px-4 py-3 font-medium">ธนาคาร / เลขบัญชี</th>
                  <th className="px-4 py-3 font-medium">จำนวนที่ตัด (แยกชนิด)</th>
                  {data.ng_policy === 'tiered' ? (<>
                    <th className="px-4 py-3 font-medium text-right text-gray-400">NG โดยสมาชิก (เส้น)</th>
                    <th className="px-4 py-3 font-medium text-right text-rose-500">ครั้ง / ดึงเชือก</th>
                  </>) : (<>
                    <th className="px-4 py-3 font-medium text-right text-gray-400">NG ตัด (เส้น)</th>
                    <th className="px-4 py-3 font-medium text-right text-rose-500">เกินเกณฑ์ (เส้น)</th>
                  </>)}
                  <th className="px-4 py-3 font-medium text-right text-rose-500">ถูกหัก (บาท)</th>
                  <th className="px-4 py-3 font-medium text-right">ค่าแรงสุทธิ (บาท)</th>
                </tr>
              </thead>
              <tbody>
                {data.members.length === 0 && (
                  <tr><td colSpan={8} className="py-8 text-center text-gray-400">ไม่มีข้อมูลในเดือนนี้</td></tr>
                )}
                {data.members.length > 0 && data.members.filter(matchMember).length === 0 && (
                  <tr><td colSpan={8} className="py-8 text-center text-gray-400">ไม่พบสมาชิกที่ค้นหา</td></tr>
                )}
                {data.members.filter(matchMember).map((m: any) => (
                  <tr key={m.member_id} className="border-b border-gray-50 hover:bg-blue-50/40 cursor-pointer" onClick={() => setViewMember(m)} title="คลิกดูรายละเอียดการรับงานของเดือนนี้">
                    <td className="px-4 py-3 font-mono text-xs text-blue-600 font-semibold">{m.member_code}</td>
                    <td className="px-4 py-3 font-medium text-gray-800">
                      <span className="inline-flex items-center gap-1.5">
                        <StaffNo no={m.member_staff_no} />
                        {m.member_name}
                        {m.member_nickname && <span className="text-xs text-gray-400">({m.member_nickname})</span>}
                        <Eye size={13} className="text-gray-300" />
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{m.bank_name || '-'}{m.bank_account ? ` / ${m.bank_account}` : ''}</td>
                    <td className="px-4 py-3">
                      {(m.products || []).length === 0 ? <span className="text-gray-300 text-xs">-</span> : (
                        <div className="flex flex-wrap gap-1">
                          {m.products.map((p: any) => (
                            <span key={p.name} className="inline-flex items-center gap-1 bg-gray-50 border border-gray-200 rounded-full px-2 py-0.5 text-xs whitespace-nowrap">
                              {p.color && <span className="w-2 h-2 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: p.color }} />}
                              <span className="text-gray-600">{p.name}</span>
                              <b className="text-gray-800">{fmtQty(p.qty)}</b>
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-gray-400">{m.ng_cut_qty > 0 ? m.ng_cut_qty.toLocaleString() : '-'}</td>
                    {data.ng_policy === 'tiered' ? (
                      <td className="px-4 py-3 text-right text-xs whitespace-nowrap">
                        {(m.ng_strikes || []).length > 0 && (() => {
                          const top = Math.max(...m.ng_strikes);
                          return (
                            <span className={`inline-block rounded-full px-2 py-0.5 font-medium ${top >= 3 ? 'bg-rose-100 text-rose-700' : top === 2 ? 'bg-orange-100 text-orange-700' : 'bg-amber-50 text-amber-700'}`}
                              title="NG ครั้งที่ (นับสะสมตั้งแต่ล็อต 28 ส.ค. 2569 · 1 วันที่เบิก = 1 ครั้ง)">
                              {m.ng_strikes.length === 1 && top === 1 ? 'ครั้งที่ 1 · เตือน' : `ครั้งที่ ${m.ng_strikes.join(', ')}`}
                            </span>
                          );
                        })()}
                        {m.ng_rope_qty > 0 && <span className="ml-1 text-rose-500">ดึงเชือก {m.ng_rope_qty.toLocaleString()}</span>}
                        {!((m.ng_strikes || []).length > 0) && !(m.ng_rope_qty > 0) && <span className="text-gray-300">-</span>}
                      </td>
                    ) : (
                      <td className="px-4 py-3 text-right tabular-nums text-rose-500 font-medium">{m.ng_excess_qty > 0 ? m.ng_excess_qty.toLocaleString() : '-'}</td>
                    )}
                    <td className="px-4 py-3 text-right tabular-nums text-rose-500"
                      title={(m.deductions || []).map((d: any) => d.label).join('\n') || undefined}>
                      {m.ng_deduction > 0 ? `-${fmt(m.ng_deduction)}` : '-'}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-green-700">{fmt(m.total_wage)}</td>
                  </tr>
                ))}
                {data.members.length > 0 && (() => {
                  const visible = data.members.filter(matchMember);
                  // รวมจำนวนที่ตัดแต่ละชนิด ของทุกคนที่แสดงอยู่ ในรอบ cut-off นี้
                  const totalsByProduct: Record<string, any> = {};
                  for (const m of visible) {
                    for (const p of (m.products || [])) {
                      (totalsByProduct[p.name] ??= { name: p.name, color: p.color, unit: p.unit, qty: 0 }).qty += p.qty;
                    }
                  }
                  const totalProducts = Object.values(totalsByProduct);
                  return (
                    <tr className="bg-green-50 border-t font-semibold">
                      <td colSpan={3} className="px-4 py-3 text-green-800">รวมทั้งหมด ({data.members.length} คน){search && ` — แสดง ${visible.length} คน`}</td>
                      <td className="px-4 py-3">
                        {totalProducts.length === 0 ? null : (
                          <div className="flex flex-wrap gap-1">
                            {totalProducts.map((p: any) => (
                              <span key={p.name} className="inline-flex items-center gap-1 bg-white border border-green-200 rounded-full px-2 py-0.5 text-xs whitespace-nowrap">
                                {p.color && <span className="w-2 h-2 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: p.color }} />}
                                <span className="text-green-700">{p.name}</span>
                                <b className="text-green-900">{fmtQty(p.qty)}</b>
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3"></td>
                      <td className="px-4 py-3"></td>
                      <td className="px-4 py-3 text-right text-rose-600">{data.total_ng_deduction > 0 ? `-${fmt(data.total_ng_deduction)}` : '-'}</td>
                      <td className="px-4 py-3 text-right text-green-800">{fmt(data.total_wage)}</td>
                    </tr>
                  );
                })()}
              </tbody>
            </table>
            </div>
            {data.total_ng_deduction > 0 && (
              <div className="px-4 py-2.5 text-xs text-gray-500 border-t bg-rose-50/40">
                {data.ng_policy === 'tiered'
                  ? <>💡 ค่าปรับ NG (นับครั้งสะสม รวม NG โดยสมาชิก + ดึงเชือก · 1 วันที่เบิก = 1 ครั้ง · ครั้งที่ 1: NG สมาชิกตักเตือน แต่ดึงเชือกหักเลย · ครั้งที่ 2 ขึ้นไปตามอัตราในหน้าตั้งค่า) — รวม </>
                  : <>💡 ค่าปรับงานเสียจากการตัด เฉพาะส่วนที่เกินเกณฑ์ % ยอมรับได้ของแต่ละรุ่น — รวม </>}
                <strong className="text-rose-600">{fmt(data.total_ng_deduction)}</strong> บาท ถือเป็นรายได้เข้ากลุ่ม
              </div>
            )}
          </div>
        </>
      )}
      {viewMember && <MemberBreakdown member={viewMember} month={month} onClose={() => setViewMember(null)} />}
    </div>
  );
}

/* ─── Tab 2: สะสมรายบุคคล ─────────────────────────────────── */
function CumulativeTab() {
  const [expanded, setExpanded] = useState<number | null>(null);
  const [search, setSearch] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['payroll-cumulative'],
    queryFn: reportApi.payrollCumulative,
  });

  if (isLoading) return <div className="py-12 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>;

  const allMembers: any[] = data?.members || [];
  const allMonths: string[] = data?.all_months || [];
  const q = search.trim().toLowerCase();
  const members = q
    ? allMembers.filter(m =>
        m.member_name.toLowerCase().includes(q) ||
        (m.member_nickname ?? '').toLowerCase().includes(q) ||
        m.member_code.toLowerCase().includes(q))
    : allMembers;

  const cumulativeRows = allMembers.map((m: any) => {
    const monthMap = Object.fromEntries(m.months.map((x: any) => [x.month, x.wage]));
    const row: any = { 'เลขที่': m.member_staff_no ?? '', 'รหัส': m.member_code, 'ชื่อ': m.member_name };
    for (const mo of allMonths) row[mo] = Number((monthMap[mo] || 0).toFixed(2));
    row['รวมทั้งหมด'] = Number(m.total_wage.toFixed(2));
    return row;
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 justify-between">
        <p className="text-sm text-gray-500">ยอดสะสมตั้งแต่เริ่มต้น — {allMembers.length} คน | {allMonths.length} เดือน{q && ` (แสดง ${members.length} คน)`}</p>
        <div className="flex items-center gap-2 ml-auto">
          <input
            className="input max-w-xs !min-h-[40px] !py-2"
            placeholder="ค้นหาชื่อ-สกุล หรือชื่อเล่น..."
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {allMembers.length > 0 && (
            <ExportExcelButton filename="ค่าแรงสะสม" label="Export Excel" rows={cumulativeRows} />
          )}
        </div>
      </div>

      {allMembers.length === 0 && <div className="py-12 text-center text-gray-400">ยังไม่มีข้อมูลค่าแรง</div>}
      {allMembers.length > 0 && members.length === 0 && <div className="py-8 text-center text-gray-400">ไม่พบสมาชิกที่ค้นหา</div>}

      <div className="card p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="bg-gray-50 border-b">
              <tr className="text-left text-xs text-gray-500">
                <th className="px-4 py-3 font-medium sticky left-0 bg-gray-50 z-10">รหัส</th>
                <th className="px-4 py-3 font-medium sticky left-14 bg-gray-50 z-10">ชื่อ</th>
                {allMonths.map(mo => <th key={mo} className="px-3 py-3 font-medium text-right">{mo}</th>)}
                <th className="px-4 py-3 font-medium text-right bg-green-50 text-green-700">รวมสะสม</th>
                <th className="px-3 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {members.map((m: any) => {
                const monthMap = Object.fromEntries(m.months.map((x: any) => [x.month, x.wage]));
                const isOpen = expanded === m.member_id;
                return (
                  <React.Fragment key={m.member_id}>
                    <tr className="border-b hover:bg-gray-50">
                      <td className="px-4 py-3 font-mono text-xs text-blue-600 font-semibold sticky left-0 bg-white">{m.member_code}</td>
                      <td className="px-4 py-3 font-medium text-gray-800 sticky left-14 bg-white">
                        <StaffNo no={m.member_staff_no} />
                        {m.member_name}
                        {m.member_nickname && <span className="ml-1.5 text-xs text-gray-400">({m.member_nickname})</span>}
                      </td>
                      {allMonths.map(mo => (
                        <td key={mo} className={`px-3 py-3 text-right text-xs ${monthMap[mo] ? 'text-gray-700' : 'text-gray-200'}`}>
                          {monthMap[mo] ? fmt(monthMap[mo]) : '—'}
                        </td>
                      ))}
                      <td className="px-4 py-3 text-right font-bold text-green-700 bg-green-50">{fmt(m.total_wage)}</td>
                      <td className="px-3 py-3">
                        <button className="text-gray-400 hover:text-gray-600" onClick={() => setExpanded(isOpen ? null : m.member_id)}>
                          {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-blue-50">
                        <td colSpan={allMonths.length + 4} className="px-6 py-3">
                          <p className="text-xs font-semibold text-blue-700 mb-2">รายละเอียดรายเดือน — {m.member_name}</p>
                          <div className="flex flex-wrap gap-2">
                            {m.months.map((x: any) => (
                              <div key={x.month} className="bg-white border border-blue-200 rounded-lg px-3 py-2 text-center min-w-[90px]">
                                <p className="text-xs text-gray-500">{x.month}</p>
                                <p className="text-sm font-bold text-blue-700">{fmt(x.wage)}</p>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            {members.length > 0 && (
              <tfoot className="bg-green-50 border-t-2 border-green-200">
                <tr>
                  <td colSpan={2} className="px-4 py-3 text-sm font-semibold text-green-800 sticky left-0 bg-green-50">รวมทุกคน</td>
                  {allMonths.map(mo => {
                    const total = members.reduce((s: number, m: any) => {
                      const mw = m.months.find((x: any) => x.month === mo);
                      return s + (mw?.wage || 0);
                    }, 0);
                    return <td key={mo} className="px-3 py-3 text-right text-xs font-semibold text-green-700">{total > 0 ? fmt(total) : '—'}</td>;
                  })}
                  <td className="px-4 py-3 text-right font-bold text-green-800">{fmt(members.reduce((s: number, m: any) => s + m.total_wage, 0))}</td>
                  <td></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

/* ─── Tab 3: Cross-Check ค่าแรง & เงินกันข้ามเดือน ─────────── */
function WageReconcileTab() {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [month, setMonth] = useState(defaultMonth);
  const { data, isLoading } = useQuery({ queryKey: ['wage-reconcile', month], queryFn: () => reportApi.wageReconcile(month) });
  const t = data?.totals;
  const money = (n: number) => `฿${fmt(n || 0)}`;
  // มีเครื่องหมาย + / − นำหน้าเสมอ (0 ไม่ใส่) — ใช้กับยอดส่วนต่าง
  const signed = (n: number) => `${n > 0.005 ? '+' : n < -0.005 ? '−' : ''}${money(Math.abs(n))}`;
  const signCls = (n: number) => (n > 0.005 ? 'text-green-700' : n < -0.005 ? 'text-rose-600' : 'text-gray-400');

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">รอบจ่าย (เดือน)</label>
          <input type="month" className="input" value={month} onChange={e => setMonth(e.target.value)} />
        </div>
        <p className="text-xs text-gray-500 pb-2 max-w-md">
          กระทบยอดค่าแรง 2 วิธี — คิดจาก "ยอดส่งออก/วางบิล" เทียบกับ "ยอดคืนงานของสมาชิก" ให้ตรงกันเป๊ะ
          และดู<b>ส่วนต่างระหว่างค่าแรงของสายไฟที่ส่งออกโรงงาน กับค่าแรงตัดที่จ่ายสมาชิก</b>
        </p>
      </div>

      {isLoading || !t ? (
        <div className="py-12 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>
      ) : (
        <>
          {/* ส่วนต่างค่าแรงเดือนนี้ = ค่าแรงของงานที่ส่งออกโรงงาน − ค่าแรงตัดที่จ่ายสมาชิก (สุทธิ)
              บวก = ส่งของได้มากกว่าที่จ่ายค่าแรง มีเงินเหลือ · ลบ = จ่ายค่าแรงไปก่อน ของยังไม่ได้ส่งขาย ต้องกันเงินไว้ */}
          {(() => {
            const diff = t.wage_billed - t.wage_payroll_net;
            const surplus = diff > 0.005;
            const deficit = diff < -0.005;
            return (
              <div className={`rounded-2xl border-2 p-5 ${surplus ? 'border-green-200 bg-gradient-to-br from-green-50 to-emerald-50'
                : deficit ? 'border-rose-200 bg-gradient-to-br from-rose-50 to-orange-50' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-2 mb-1">
                  <span className={`p-2 rounded-xl ${surplus ? 'bg-green-100 text-green-600' : deficit ? 'bg-rose-100 text-rose-600' : 'bg-slate-100 text-slate-500'}`}><PiggyBank size={18} /></span>
                  <span className="text-sm font-semibold text-slate-700">ส่วนต่างค่าแรงเดือนนี้ (ส่งออกโรงงาน − ค่าแรงตัดที่จ่ายสมาชิก)</span>
                </div>
                <p className={`text-3xl md:text-[34px] font-bold tabular-nums leading-none ${signCls(diff)}`}>{signed(diff)}</p>
                <p className="text-xs text-slate-500 mt-2 tabular-nums">
                  = ค่าแรงของงานที่ส่งออกโรงงาน <b className="text-slate-700">{money(t.wage_billed)}</b>
                  {' '}− ค่าแรงสุทธิที่จ่ายสมาชิก <b className="text-slate-700">{money(t.wage_payroll_net)}</b>
                </p>

                <div className={`mt-3 rounded-xl p-3 text-xs leading-relaxed ${
                  surplus ? 'bg-white/70 border border-green-200 text-green-800'
                  : deficit ? 'bg-white/70 border border-rose-200 text-rose-800'
                  : 'bg-white/70 border border-slate-200 text-slate-600'
                }`}>
                  {surplus && (
                    <>
                      <b>✅ มีเงินเหลือคืนงบผู้บริหาร/กำไรได้ {money(diff)}</b><br />
                      เดือนนี้<b>ส่งของให้โรงงานได้มากกว่าค่าแรงที่จ่ายสมาชิก</b> — ส่วนเกินคือค่าแรงของงานที่จ่ายล่วงหน้าไปแล้วในเดือนก่อนๆ
                      ตอนนี้ส่งขายและเก็บเงินได้แล้ว จึงนำกลับมาเป็นกำไร/งบผู้บริหารได้ตามปกติ
                    </>
                  )}
                  {deficit && (
                    <>
                      <b>🔒 ต้องกันเงินไว้ {money(Math.abs(diff))}</b><br />
                      เดือนนี้<b>จ่ายค่าแรงให้สมาชิกมากกว่ามูลค่าของที่ส่งให้โรงงาน</b> (ของตัดเสร็จแล้วยังไม่ได้ส่งขาย)
                      ส่วนนี้ยังไม่ใช่กำไร — ห้ามนำไปจ่ายผู้บริหารหรือปันผล ต้องกันไว้จนกว่าจะส่งของเก็บเงินได้
                    </>
                  )}
                  {!surplus && !deficit && (
                    <>ค่าแรงของที่ส่งออกกับค่าแรงที่จ่ายสมาชิกเท่ากันพอดี — ไม่ต้องกันเพิ่ม/คืนงบ</>
                  )}
                </div>
              </div>
            );
          })()}

          {/* สมการกระทบยอด */}
          <div className="card p-0 overflow-hidden">
            <div className="px-4 py-3 border-b bg-slate-50 flex items-center gap-2">
              <Scale size={15} className="text-slate-600" />
              <span className="font-semibold text-slate-700 text-sm">กระทบยอดค่าแรง — {monthLabel(month)}</span>
            </div>
            <div className="p-4 space-y-1.5 text-sm">
              {[
                ['ค่าแรงของงานที่ส่งขายให้โรงงานแล้ว', t.wage_billed, 'text-green-700', 'คิดจากจำนวนที่ส่งออกจริงเดือนนี้ × ค่าแรง/หน่วย — เป็นยอดที่โรงงานจ่ายเงินให้เราจริง'],
                ['+ งานที่สมาชิกตัดคืนมาแล้ว แต่ยังไม่ได้ส่งขาย', t.wage_dFG, 'text-amber-700', 'จ่ายค่าแรงให้สมาชิกไปแล้วตามที่คืนงาน แต่ของยังกองอยู่ในสต๊อก รอส่งขายรอบหน้า'],
                ['+ ผลจากวันตัดยอดจ่ายค่าแรง', t.wage_timing, 'text-blue-700', 'งานที่คืนใกล้ปลายเดือน ถูกเลื่อนไปนับในรอบจ่ายเดือนถัดไปแทน ตามวันตัดยอดที่ตั้งไว้'],
                ['+ ค่าแรงงานเสียจากโรงงาน/งานสูญหาย', t.wage_extra, 'text-violet-700', 'จ่ายค่าแรงให้สมาชิกตามปกติ (ไม่ใช่ความผิดสมาชิก) แต่ไม่มีของส่งขายจริงมารองรับยอดนี้'],
              ].map(([label, val, color, note]: any) => (
                <div key={label} className="flex items-center justify-between gap-2 py-1">
                  <div className="min-w-0">
                    <span className="text-gray-700">{label}</span>
                    <span className="block text-[11px] text-gray-400">{note}</span>
                  </div>
                  <span className={`tabular-nums font-semibold shrink-0 ${color}`}>{val < 0 ? '−' : ''}{money(Math.abs(val))}</span>
                </div>
              ))}
              <div className="flex items-center justify-between gap-2 py-1 border-t border-dashed border-slate-200 mt-1 pt-2">
                <div className="min-w-0">
                  <span className="text-gray-700">= ค่าแรงรวม (ก่อนหักค่าปรับ NG)</span>
                </div>
                <span className="tabular-nums font-semibold shrink-0 text-slate-600">{money(t.wage_payroll)}</span>
              </div>
              {t.total_ng_deduction > 0 && (
                <div className="flex items-center justify-between gap-2 py-1">
                  <div className="min-w-0">
                    <span className="text-gray-700">− หักค่าปรับ NG</span>
                    <span className="block text-[11px] text-gray-400">งานเสียจากการตัดเกินเกณฑ์ที่ยอมรับได้ (ปรับต่อคน)</span>
                  </div>
                  <span className="tabular-nums font-semibold shrink-0 text-rose-600">−{money(t.total_ng_deduction)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 pt-2.5 mt-1.5 border-t-2 border-slate-200">
                <span className="font-bold text-slate-800">= ค่าแรงสุทธิที่ต้องจ่ายสมาชิกรอบนี้</span>
                <span className="tabular-nums font-bold text-slate-900 text-lg">{money(t.wage_payroll_net)}</span>
              </div>
              <p className="text-[11px] text-gray-400 pt-1">* ยอดนี้ตรงกับหน้า "สรุปรายเดือน" เป๊ะ (หักค่าปรับ NG-เกินเกณฑ์ + ปัดขึ้นเต็มบาทต่อคนแล้ว)</p>
              {t.outstanding_wage > 0 && (
                <p className="text-[11px] text-gray-400 pt-1.5 border-t border-dashed border-slate-200 mt-1.5">
                  + ถ้ารวม<b>งานที่เบิกไปสมาชิกแล้ว แต่ยังตัด/คืนไม่ครบ</b> เข้ามาด้วย จะมีค่าแรงเพิ่มอีกประมาณ {money(t.outstanding_wage)}
                  {' '}(รวมประมาณการทั้งหมด {money(t.wage_payroll_net + t.outstanding_wage)})
                </p>
              )}
            </div>
          </div>

          {/* ตารางแยกตามสินค้า — ส่วนต่าง = ค่าแรงของที่ส่งออก (A) − ค่าแรงตัดที่จ่ายสมาชิก (B) รายสายไฟ
              รวมทุกสายไฟแล้วเท่ากับ "ค่าแรงของงานที่ส่งขาย − ค่าแรงรวมก่อนหัก NG" ในสมการกระทบยอดด้านบนเป๊ะ */}
          {(() => {
            const rows = (data.products as any[]).filter((p: any) => p.wage_billed || p.wage_payroll);
            const sumA = t.wage_billed;
            const sumB = t.wage_payroll;
            // ค่าปรับ NG-เกินเกณฑ์ + ปัดขึ้นเต็มบาท คิดรายคน แยกรายสายไฟไม่ได้ — แสดงเป็นบรรทัดปรับยอดรวม
            const adjB = t.wage_payroll_net - t.wage_payroll;
            return (
              <div className="card p-0 overflow-x-auto">
                <div className="px-4 py-3 border-b bg-gray-50 flex items-center gap-2">
                  <span className="font-semibold text-gray-700 text-sm">แยกตามชนิดสายไฟ — ส่วนต่างค่าแรง (ส่งออกโรงงาน − ค่าแรงตัดที่จ่าย)</span>
                </div>
                <table className="w-full text-sm whitespace-nowrap">
                  <thead className="border-b bg-gray-50 text-xs text-gray-500">
                    <tr>
                      <th className="px-3 py-2.5 text-left font-medium">สายไฟ</th>
                      <th className="px-3 py-2.5 text-right font-medium text-amber-700">ส่งออก (เดือนนี้)</th>
                      <th className="px-3 py-2.5 text-right font-medium text-green-600">คืนงานดี (รอบนี้)</th>
                      <th className="px-3 py-2.5 text-right font-medium">ค่าแรง/หน่วย</th>
                      <th className="px-3 py-2.5 text-right font-medium text-amber-700 whitespace-normal leading-tight">ค่าแรงของ<br />ที่ส่งออก (A)</th>
                      <th className="px-3 py-2.5 text-right font-medium text-green-700 whitespace-normal leading-tight">ค่าแรงตัด<br />ที่จ่ายสมาชิก (B)</th>
                      <th className="px-3 py-2.5 text-right font-medium text-slate-700 whitespace-normal leading-tight">ส่วนต่าง<br />(A − B)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p: any) => {
                      const d = p.wage_billed - p.wage_payroll;
                      return (
                        <tr key={p.id} className="border-b border-gray-50 hover:bg-gray-50">
                          <td className="px-3 py-2.5">
                            <span className="inline-flex items-center gap-1.5">
                              {p.color && <span className="w-2.5 h-2.5 rounded-full border border-gray-300 shrink-0" style={{ backgroundColor: p.color }} />}
                              <span className="text-gray-800">{p.name}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-amber-700">{fmtQty(p.ship_good_cal)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-green-700">{fmtQty(p.ret_good_cyc)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{p.wage}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(p.wage_billed)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{money(p.wage_payroll)}</td>
                          <td className={`px-3 py-2.5 text-right tabular-nums font-bold ${signCls(d)}`}>{signed(d)}</td>
                        </tr>
                      );
                    })}
                    <tr className="bg-gray-50 border-t font-semibold">
                      <td className="px-3 py-2.5 text-gray-700" colSpan={4}>รวม (ก่อนหักค่าปรับ NG)</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{money(sumA)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{money(sumB)}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${signCls(sumA - sumB)}`}>{signed(sumA - sumB)}</td>
                    </tr>
                    {Math.abs(adjB) > 0.005 && (
                      <tr className="text-xs text-gray-500">
                        <td className="px-3 py-2" colSpan={5}>ปรับยอดจากค่าปรับ NG + ปัดค่าแรงขึ้นเต็มบาทรายคน (คิดรายคน แยกรายสายไฟไม่ได้)</td>
                        <td className="px-3 py-2 text-right tabular-nums">{adjB > 0 ? '+' : '−'}{money(Math.abs(adjB))}</td>
                        <td className={`px-3 py-2 text-right tabular-nums ${signCls(-adjB)}`}>{signed(-adjB)}</td>
                      </tr>
                    )}
                    <tr className={`border-t-2 font-bold ${sumA - t.wage_payroll_net < -0.005 ? 'bg-rose-50' : 'bg-green-50'}`}>
                      <td className="px-3 py-3 text-slate-800" colSpan={4}>ส่วนต่างสุทธิ</td>
                      <td className="px-3 py-3 text-right tabular-nums">{money(sumA)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{money(t.wage_payroll_net)}</td>
                      <td className={`px-3 py-3 text-right tabular-nums text-base ${signCls(sumA - t.wage_payroll_net)}`}>{signed(sumA - t.wage_payroll_net)}</td>
                    </tr>
                  </tbody>
                </table>
                <p className="px-4 py-2 text-[11px] text-gray-400 border-t whitespace-normal">
                  <span className="text-green-700 font-semibold">+ บวก</span> = ส่งของให้โรงงานได้มากกว่าค่าแรงที่จ่าย (มีเงินเหลือ) ·{' '}
                  <span className="text-rose-600 font-semibold">− ลบ</span> = จ่ายค่าแรงสมาชิกไปก่อน ของยังไม่ได้ส่งขาย (ต้องกันเงินไว้)
                  · ค่าแรงตัด (B) รวมงานเสียจากโรงงาน/งานหาย และงานเสียจากการตัดตามอัตราที่ตั้งไว้แล้ว
                </p>
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}

/* ─── Tab 4: ตรวจสอบยอดรายบุคคล (กันโกง) ───────────────────── */
function MemberCheckTab() {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [month, setMonth] = useState(defaultMonth);
  const { data, isLoading } = useQuery({ queryKey: ['member-reconcile', month], queryFn: () => reportApi.memberReconcile(month) });
  const members: any[] = data?.members || [];

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-end gap-4">
        <div>
          <label className="label">รอบจ่าย (เดือน)</label>
          <input type="month" className="input" value={month} onChange={e => setMonth(e.target.value)} />
        </div>
        <p className="text-xs text-gray-500 pb-2 max-w-lg">
          เช็คยอดคืนงานรายวันของแต่ละคน เทียบกับค่าเฉลี่ยของตัวเอง — ถ้าวันไหนคืนมากผิดปกติ (เกิน {data?.spike_multiplier || 3} เท่าของค่าเฉลี่ย)
          จะติดธง ⚠️ ให้ตรวจสอบเพิ่มเติม (เช่น โทรสอบถามสมาชิกโดยตรงตามเบอร์ที่ลงทะเบียนไว้) — เป็นการช่วยจับความผิดปกติเบื้องต้น ไม่ได้ยืนยันตัวตน 100%
        </p>
      </div>

      {isLoading ? (
        <div className="py-12 text-center text-gray-400"><Loader2 size={24} className="animate-spin mx-auto" /></div>
      ) : members.length === 0 ? (
        <div className="py-12 text-center text-gray-400">ยังไม่มีข้อมูลค่าแรงรอบนี้</div>
      ) : (
        <>
          {data.flagged_count > 0 && (
            <div className="rounded-2xl border-2 border-rose-200 bg-rose-50 p-4 flex items-center gap-3">
              <span className="p-2 rounded-xl bg-rose-100 text-rose-600 shrink-0"><ShieldAlert size={18} /></span>
              <p className="text-sm text-rose-800">
                พบ <b>{data.flagged_count} คน</b> ที่มีวันคืนงานสูงผิดปกติเทียบกับค่าเฉลี่ยของตัวเอง — ดูแถวที่มีเครื่องหมาย ⚠️ ด้านล่าง
              </p>
            </div>
          )}

          <div className="card p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm whitespace-nowrap">
                <thead className="bg-gray-50 border-b text-xs text-gray-500">
                  <tr className="text-left">
                    <th className="px-3 py-2.5"></th>
                    <th className="px-3 py-2.5">รหัส</th>
                    <th className="px-3 py-2.5">ชื่อ-สกุล</th>
                    <th className="px-3 py-2.5">เบอร์โทร</th>
                    <th className="px-3 py-2.5 text-right">จำนวนวันที่คืนงาน</th>
                    <th className="px-3 py-2.5 text-right">เฉลี่ย/วัน</th>
                    <th className="px-3 py-2.5 text-right">มากสุด/วัน</th>
                    <th className="px-3 py-2.5">วันที่มากสุด</th>
                    <th className="px-3 py-2.5 text-right">เทียบเฉลี่ย</th>
                    <th className="px-3 py-2.5 text-right">ค่าแรงรวม</th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((m: any) => (
                    <tr key={m.member_id} className={`border-b border-gray-50 ${m.flag_spike ? 'bg-rose-50/60' : ''}`}>
                      <td className="px-3 py-2.5">{m.flag_spike && <ShieldAlert size={15} className="text-rose-600" />}</td>
                      <td className="px-3 py-2.5 text-gray-500">{m.member_code}</td>
                      <td className="px-3 py-2.5 font-medium text-gray-800">
                        {m.member_name}{m.member_nickname && <span className="text-gray-400 font-normal"> ({m.member_nickname})</span>}
                      </td>
                      <td className="px-3 py-2.5 text-gray-500">
                        {m.phone ? <span className="inline-flex items-center gap-1"><Phone size={12} />{m.phone}</span> : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{m.active_days}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{fmtQty(Math.round(m.avg_per_day))}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${m.flag_spike ? 'text-rose-600' : ''}`}>{fmtQty(m.max_day_qty)}</td>
                      <td className="px-3 py-2.5 text-gray-500">{m.max_day_date ? fmtDate(m.max_day_date) : '-'}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums ${m.flag_spike ? 'text-rose-600 font-bold' : 'text-gray-400'}`}>
                        {m.spike_ratio > 0 ? `${m.spike_ratio.toFixed(1)}×` : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-green-700">{fmt(m.total_wage)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ─── Main page ───────────────────────────────────────────── */
export default function Payroll() {
  const [tab, setTab] = useState<'monthly' | 'cumulative' | 'reconcile' | 'membercheck'>('monthly');

  const tabs = [
    { key: 'monthly', label: 'สรุปรายเดือน', icon: DollarSign },
    { key: 'cumulative', label: 'ยอดสะสมรายบุคคล', icon: TrendingUp },
    { key: 'reconcile', label: 'กระทบยอด & เงินกัน', icon: Scale },
    { key: 'membercheck', label: 'ตรวจสอบรายบุคคล', icon: ShieldAlert },
  ] as const;

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center gap-2">
        <DollarSign size={22} className="text-green-600" />
        <h1 className="text-xl font-bold text-gray-800">ค่าตอบแทนและรายได้</h1>
      </div>

      {/* Tab bar */}
      <div className="flex gap-1 border-b">
        {tabs.map(t => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                tab === t.key
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              <Icon size={15} /> {t.label}
            </button>
          );
        })}
      </div>

      <div>
        {tab === 'monthly' && <MonthlyTab />}
        {tab === 'cumulative' && <CumulativeTab />}
        {tab === 'reconcile' && <WageReconcileTab />}
        {tab === 'membercheck' && <MemberCheckTab />}
      </div>
    </div>
  );
}
