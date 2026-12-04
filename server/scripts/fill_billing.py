# -*- coding: utf-8 -*-
# Fills the real billing template (server/templates/billing-template.xlsx) with data.
# Produces a 2-page billing note:
#   Page 1 = "สรุป Summary"  → รวมยอดต่อประเภทสินค้า (group เหมือนใบแจ้งหนี้)
#   Page 2 = "รายวัน Detail" → เรียงตามวันที่ (รายการละเอียดเหมือนเดิม)
# Usage: python fill_billing.py <template.xlsx> <data.json> <out.xlsx> [pdf]
import sys, json, datetime, warnings
from copy import copy
warnings.simplefilter("ignore")
from openpyxl import load_workbook
from openpyxl.styles import Alignment, Font
from openpyxl.utils import range_boundaries
from openpyxl.worksheet.properties import PageSetupProperties

tpl, dataf, out = sys.argv[1], sys.argv[2], sys.argv[3]
mode = sys.argv[4] if len(sys.argv) > 4 else ""   # "pdf" = เหลือเฉพาะชีตฟอร์ม
d = json.load(open(dataf, encoding="utf-8-sig"))

wb = load_workbook(tpl)
FORM_SHEET = "สำหรับกรอกข้อมูล Form "
SUMMARY_TITLE = "สรุป Summary"
DETAIL_TITLE  = "รายวัน Detail"

month = d.get("month", "")  # 'YYYY-MM'
sup = d.get("supplier", {})
wht_rate = d.get("wht_rate", 0.03)
lines = d.get("lines", [])
round_money = bool(d.get("round_money"))
MONEY_FMT = '_(* #,##0.00_);_(* \\(#,##0.00\\);_(* "-"??_);_(@_)'

TH = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"]
EN = ["January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"]

BASE = 17          # first data row
CAP = 26           # template provides rows 17..42
MINROWS = 40       # จำนวนแถวมาตรฐานในฟอร์ม
NG_SUFFIX = " (งาน NG)"


# ── แตกรายการที่มี NG เป็น 2 บรรทัด: บรรทัดแรก = งานดี (คิดเงิน) · บรรทัดต่อมา = งาน NG (ไม่คิดเงิน) ──
# หน้าวางบิลส่งมา: quantity = จำนวนคิดเงินเต็มราคา, ng_qty = จำนวน NG, ng_price = ราคาต่อชิ้นของ NG
# (อัตราหัก NG 100% -> ng_price = 0 -> บรรทัด NG แสดง "-" ในช่องราคา/จำนวนเงิน)
def expand_ng(rows):
    out = []
    for l in rows:
        ng = float(l.get("ng_qty") or 0)
        if ng <= 0:
            out.append(l)
            continue
        if (l.get("quantity") or 0) > 0:
            out.append(l)
        out.append({**l, "part_number": (l.get("part_number") or "") + NG_SUFFIX, "quantity": ng,
                    "price": float(l.get("ng_price") or 0), "is_ng": True})
    return out


# ── สรุปรวมต่อประเภทสินค้า (group by project+part+description+price) ─────────
def summarize(rows):
    groups = {}
    order = []
    for l in rows:
        key = (l.get("project") or "", l.get("part_number") or "", l.get("description") or "", l.get("price") or 0, bool(l.get("is_ng")))
        if key not in groups:
            groups[key] = {"project": l.get("project"), "part_number": l.get("part_number"),
                           "description": l.get("description"), "price": l.get("price"),
                           "quantity": 0, "deliveryDate": None, "is_ng": bool(l.get("is_ng"))}
            order.append(key)
        groups[key]["quantity"] += (l.get("quantity") or 0)
    out_rows = [groups[k] for k in order]
    # งาน NG อยู่ต่อจากงานดีของรุ่นเดียวกัน (เทียบชื่อรุ่นโดยตัดคำว่า "(งาน NG)" ออก)
    out_rows.sort(key=lambda r: (str(r.get("project") or ""), 1 if "ป้ายขาวสั้น" in str(r.get("part_number") or "") else 0, str(r.get("part_number") or "").replace(NG_SUFFIX, ""), r.get("is_ng", False)))   # ป้ายขาว: ยาวก่อนสั้น
    return out_rows


# ── กรอกข้อมูลลงชีตฟอร์มหนึ่งชีต (header + supplier + rows + footer + page) ──
def fill_form(ws, rows, compact=False):
    # compact = ชีตสรุป: แถวว่างใต้รายการเหลือแค่ 1 แถว (ไม่ต้องเติมให้ครบ 40 แถวแบบฟอร์มรายวัน)
    # หัวคอลัมน์ C: PO -> ชื่อโครงการ
    ws["C15"] = "ชื่อโครงการ"
    ws["C16"] = "Project"

    if month:
        y, m = month.split("-")
        ws["F5"] = f"{TH[int(m)-1]} {EN[int(m)-1]}"
        ws["I5"] = int(y)

    if sup.get("name"):    ws["D8"]  = sup["name"]
    if sup.get("code"):
        ws["H8"] = sup["code"]
        _a = ws["H8"].alignment
        ws["H8"].alignment = Alignment(horizontal="center", vertical=_a.vertical or "center")
    if sup.get("address"): ws["D10"] = sup["address"]
    if sup.get("contact"): ws["D12"] = sup["contact"]
    if sup.get("tel"):     ws["H12"] = sup["tel"]

    # วันที่บนใบวางบิล = วันที่ export (วันนี้) — เขียนก่อน insert เพื่อให้เลื่อนตาม
    ws["C50"] = datetime.datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)

    # ป้าย "ผู้วางบิล"/"ผู้รับวางบิล" ล้นชนช่องเซ็น -> หดให้พอดี
    for coord in ("B48", "G48"):
        c = ws[coord]
        a = c.alignment
        c.alignment = Alignment(horizontal=a.horizontal, vertical=a.vertical, shrink_to_fit=True)

    n = len(rows)
    target = (n + 1) if compact else max(MINROWS, n)

    def copy_row_style(src, dst):
        for col in range(1, 13):  # A..L
            s = ws.cell(row=src, column=col)
            t = ws.cell(row=dst, column=col)
            t._style = copy(s._style)

    DATA_H = ws.row_dimensions[17].height or 19.5

    def shift_footer(delta, op):
        # ย้ายส่วนท้าย (ยอดรวม/ลายเซ็น/หมายเหตุ ตั้งแต่แถว 43) — openpyxl ไม่ย้าย merge กับความสูงแถวให้เอง
        foot_merges = [str(mm) for mm in ws.merged_cells.ranges if mm.min_row >= 43]
        foot_heights = {r: ws.row_dimensions[r].height for r in range(43, 70) if ws.row_dimensions[r].height is not None}
        for rng in foot_merges:
            ws.unmerge_cells(rng)
        op()
        for r in range(43 + min(0, delta), 70 + max(0, delta)):
            ws.row_dimensions[r].height = None
        for rng in foot_merges:
            c1, r1, c2, r2 = range_boundaries(rng)
            ws.merge_cells(start_row=r1 + delta, end_row=r2 + delta, start_column=c1, end_column=c2)
        for r, h in foot_heights.items():
            ws.row_dimensions[r + delta].height = h

    if target < CAP:
        shrink = CAP - target
        shift_footer(-shrink, lambda: ws.delete_rows(BASE + target, shrink))

    if target > CAP:
        extra = target - CAP
        foot_merges = [str(mm) for mm in ws.merged_cells.ranges if mm.min_row >= 43]
        foot_heights = {r: ws.row_dimensions[r].height for r in range(43, 70) if ws.row_dimensions[r].height is not None}
        for rng in foot_merges:
            ws.unmerge_cells(rng)
        ws.insert_rows(43, extra)
        for rng in foot_merges:
            c1, r1, c2, r2 = range_boundaries(rng)
            ws.merge_cells(start_row=r1 + extra, end_row=r2 + extra, start_column=c1, end_column=c2)
        for r, h in foot_heights.items():
            ws.row_dimensions[r + extra].height = h
        for i in range(extra):
            r = 42 + 1 + i
            copy_row_style(17, r)
            ws.cell(row=r, column=2).value = "=ROW()-16"
            ws.cell(row=r, column=9).value  = f'=IF(F{r}*H{r}=0,"",F{r}*H{r})'
            ws.cell(row=r, column=10).value = f'=IF(I{r}="","",I{r}*K{r})'
            ws.cell(row=r, column=11).value = 0.03

    tr = BASE + target
    last = tr - 1
    base_styles = {col: copy(ws.cell(row=BASE, column=col)._style) for col in range(1, 13)}
    RED = "FF0000"

    for idx in range(BASE, last + 1):
        li = idx - BASE
        for col in range(1, 13):   # สไตล์จากแถวต้นแบบ (เก็บไว้ก่อน เพราะแถว NG จะเปลี่ยนสีแถวนั้นเป็นแดง)
            ws.cell(row=idx, column=col)._style = copy(base_styles[col])
        ws.row_dimensions[idx].height = DATA_H
        ws.cell(row=idx, column=2).value  = "=ROW()-16"
        ws.cell(row=idx, column=9).value  = f'=IF(F{idx}*H{idx}=0,"",F{idx}*H{idx})'
        ws.cell(row=idx, column=10).value = f'=IF(I{idx}="","",I{idx}*K{idx})'
        if li < n:
            l = rows[li]
            ws.cell(row=idx, column=3).value = l.get("project") or None
            ws.cell(row=idx, column=4).value = l.get("part_number") or None
            ws.cell(row=idx, column=5).value = l.get("description") or None
            ws.cell(row=idx, column=6).value = l.get("quantity") or None
            dt = l.get("deliveryDate")
            if dt:
                try:
                    ws.cell(row=idx, column=7).value = datetime.datetime.strptime(dt[:10], "%Y-%m-%d")
                except Exception:
                    ws.cell(row=idx, column=7).value = dt
            else:
                ws.cell(row=idx, column=7).value = None
            ws.cell(row=idx, column=8).value = l.get("price") or None
            ws.cell(row=idx, column=11).value = wht_rate
            if l.get("is_ng"):
                if not l.get("price"):
                    # งาน NG ไม่คิดเงิน -> ราคา/จำนวนเงิน/ภาษี/อัตราภาษี เป็น "-" (SUM ข้ามข้อความเอง ยอดรวมไม่เพี้ยน)
                    for col in (8, 9, 10, 11):
                        c = ws.cell(row=idx, column=col)
                        c.value = "-"
                        a = c.alignment
                        c.alignment = Alignment(horizontal="center", vertical=a.vertical or "center")
                # ทั้งแถว NG ตัวอักษรสีแดง (เหมือนที่ใช้ในฟอร์มจริง)
                for col in range(2, 12):
                    c = ws.cell(row=idx, column=col)
                    f = copy(c.font)
                    c.font = Font(name=f.name, size=f.size, bold=f.bold, italic=f.italic, underline=f.underline, color=RED)
        else:
            for col in (3, 4, 5, 6, 7, 8, 11):
                ws.cell(row=idx, column=col).value = None

    ws.cell(row=tr, column=6).value  = f'=IF(SUMIF(F{BASE}:F{last},"<>")=0,"",SUMIF(F{BASE}:F{last},"<>"))'
    ws.cell(row=tr, column=9).value  = f'=IF(SUM(I{BASE}:I{last})="","",SUM(I{BASE}:I{last}))'
    ws.cell(row=tr, column=10).value = f'=IF(SUM(J{BASE}:J{last})="","",SUM(J{BASE}:J{last}))'

    nr = tr + 2
    ws.cell(row=nr, column=10).value = f'=IF(J{tr}="","",I{tr}-J{tr})'

    if round_money:
        # ปัดเศษเป็นสตางค์ทุกบรรทัด · ภาษีหัก ณ ที่จ่ายคิดจากยอดรวมแล้วปัดครั้งเดียว (ให้ตรงกับใบแจ้งหนี้/ใบเสร็จ)
        for idx in range(BASE, last + 1):
            if ws.cell(row=idx, column=9).value != "-":
                ws.cell(row=idx, column=9).value = f'=IF(F{idx}*H{idx}=0,"",ROUND(F{idx}*H{idx},2))'
                ws.cell(row=idx, column=10).value = f'=IF(I{idx}="","",ROUND(I{idx}*K{idx},2))'
        ws.cell(row=tr, column=9).value  = f'=IF(SUM(I{BASE}:I{last})=0,"",ROUND(SUM(I{BASE}:I{last}),2))'
        ws.cell(row=tr, column=10).value = f'=IF(I{tr}="","",ROUND(I{tr}*{wht_rate},2))'
        ws.cell(row=nr, column=10).value = f'=IF(J{tr}="","",ROUND(I{tr}-J{tr},2))'
        for idx in list(range(BASE, last + 1)) + [tr]:
            for col in (9, 10):
                ws.cell(row=idx, column=col).number_format = MONEY_FMT

    footer_last = 63 + (target - CAP)   # ส่วนท้ายเลื่อนตามจำนวนแถวที่เพิ่ม/ลด
    if ws.sheet_properties.pageSetUpPr is None:
        ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    else:
        ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    ws.page_setup.scale = None
    ws.print_area = f"A1:L{footer_last}"
    ws.print_title_rows = None


# ── สร้าง 2 ชีต: สรุป (หน้า 1) + รายวัน (หน้า 2) ────────────────────────────
ws_detail = wb[FORM_SHEET]
ws_summary = wb.copy_worksheet(ws_detail)   # คัดลอกจากเทมเพลตต้นฉบับ (ยังไม่แก้)
ws_summary.title = SUMMARY_TITLE
ws_detail.title = DETAIL_TITLE

# กรอกข้อมูล — แตกบรรทัด NG ก่อน (ทั้งสรุปและรายวัน)
lines = expand_ng(lines)
fill_form(ws_summary, summarize(lines), compact=True)
fill_form(ws_detail, lines)

# ยอดรวมหน้ารายวันใช้ยอดเดียวกับหน้าสรุป (= ใบแจ้งหนี้/ใบเสร็จ ที่ปัดตามรุ่น) กันต่างกันระดับสตางค์
if round_money:
    def total_row(ws):
        for r in range(BASE, ws.max_row + 1):
            if str(ws.cell(row=r, column=9).value or "").startswith("=IF(SUM("):
                return r
    rs, rd = total_row(ws_summary), total_row(ws_detail)
    if rs and rd:
        ws_detail.cell(row=rd, column=9).value = f"='{SUMMARY_TITLE}'!I{rs}"

# จัดลำดับ: สรุปไว้หน้าแรก, รายวันหน้าถัดไป
wb.move_sheet(ws_summary, -(wb.index(ws_summary)))              # ย้ายสรุปไปตำแหน่งแรกสุด
idx_sum = wb.index(ws_summary)
wb.move_sheet(ws_detail, (idx_sum + 1) - wb.index(ws_detail))  # รายวันต่อจากสรุป

# โหมด PDF: เหลือเฉพาะ 2 ชีตฟอร์ม (ตัดหน้าตัวอย่าง/เดือน ออก)
if mode == "pdf":
    for sn in list(wb.sheetnames):
        if sn not in (SUMMARY_TITLE, DETAIL_TITLE):
            del wb[sn]

wb.active = wb.index(ws_summary)
# เลือกไว้แค่ชีตเดียว — ชีตที่คัดลอกมาจากเทมเพลตติดสถานะ "ถูกเลือก" มาด้วย ทำให้ Excel เปิดมาเป็นโหมด [Group]
# (แก้ชีตหนึ่งแล้วไปแก้อีกชีตด้วย) จึงปลดทุกชีตยกเว้นชีตสรุป
for _ws in wb.worksheets:
    _ws.sheet_view.tabSelected = (_ws is ws_summary)
wb.save(out)
print(out)
