# -*- coding: utf-8 -*-
# Export "ตรวจสอบยอดงาน <เดือน> <ปี>" (หน้า สต็อกสินค้า เข้า-ออก · มุมมองรับ-ส่งโรงงาน) — หน้าตาตามไฟล์ที่เจ้าของใช้
# ตัวเลขคำนวณจากหน้าเว็บแล้วส่งมา สคริปต์นี้จัดรูปแบบ + ใส่สูตรรวม
# Usage: python factory_check_export.py <data.json> <out.xlsx>
import sys, json, datetime
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.properties import PageSetupProperties

d = json.load(open(sys.argv[1], encoding="utf-8-sig"))
out = sys.argv[2]
groups = d["groups"]            # [{key, cols:[ชื่อคอลัมน์]}] — ตัวเลขทุกแถวเรียงตามคอลัมน์เหล่านี้ต่อกัน

FONT, SIZE, RED = "TH SarabunPSK", 18, "FF0000"
FILLS = {"COT091": None, "COT092": "FFCCFF", "COT102": "FFFFCC", "COT109": "CCECFF"}
SPARE = ["E2F0D9", "FCE4D6", "EDEDED"]
NUM = '_-* #,##0_-;\\-* #,##0_-;_-* "0"_-;_-@_-'
DATE_FMT = '[$-101041E]d\\ mmm\\ yy;@'
TH_SHORT = ["", "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."]

thin, thick, dbl = Side(style="thin"), Side(style="thick"), Side(style="double")
CENTER = Alignment(horizontal="center", vertical="center")
RIGHT = Alignment(horizontal="right", vertical="center")

wb = Workbook()
ws = wb.active
ws.title = "Sheet1"

# ตำแหน่งคอลัมน์: A วันที่ · B ผู้ส่ง · ต่อกลุ่มงาน = รง.ส่งมา n คอลัมน์ + กลุ่มส่งกลับ n คอลัมน์
fill_of, block_start, in_cols, out_cols = {}, set(), [], []
col, spare = 3, 0
layout = []
for g in groups:
    n = len(g["cols"])
    color = FILLS.get(g["key"], SPARE[spare % len(SPARE)])
    spare += g["key"] not in FILLS
    ins = list(range(col, col + n))
    outs = list(range(col + n, col + 2 * n))
    layout.append((g, ins, outs))
    for c in ins + outs:
        fill_of[c] = color
    if col > 3:
        block_start.add(col)
    block_start.add(col + n)
    in_cols += ins
    out_cols += outs
    col += 2 * n
last_col = col - 1


def put(r, c, value=None, *, bold=False, red=False, align=RIGHT, fmt=None, top=thin, bottom=thin):
    cell = ws.cell(row=r, column=c)
    cell.value = value
    cell.font = Font(name=FONT, size=SIZE, bold=bold, color=RED if red else "000000")
    cell.alignment = align
    if fmt:
        cell.number_format = fmt
    cell.border = Border(left=thick if c in block_start else thin, right=thick if c + 1 in block_start else thin, top=top, bottom=bottom)
    if fill_of.get(c):
        cell.fill = PatternFill("solid", fgColor=fill_of[c])
    return cell


def label_row(r, text, **kw):   # ป้ายที่กินช่อง A:B
    put(r, 1, text, align=CENTER, **kw)
    put(r, 2, None, **kw)
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)


# หัวตาราง
for r in (1, 2):
    for c in (1, 2):
        put(r, c, "Date วันที่" if (r, c) == (1, 1) else None, bold=True, align=CENTER)
ws.merge_cells("A1:B2")
for g, ins, outs in layout:
    for cols, title in ((ins, "รง.ส่งมา"), (outs, "กลุ่มส่งกลับ")):
        for i, c in enumerate(cols):
            put(1, c, title if i == 0 else None, bold=True, align=CENTER)
            put(2, c, g["cols"][i], bold=True, align=CENTER)
        if len(cols) > 1:
            ws.merge_cells(start_row=1, start_column=cols[0], end_row=1, end_column=cols[-1])


def values(r, recv, send, red=False):
    for i, c in enumerate(in_cols):
        put(r, c, recv[i] if recv else 0, red=red, fmt=NUM)
    for i, c in enumerate(out_cols):
        put(r, c, send[i] if send else 0, red=red, fmt=NUM)


y, m, day = (int(x) for x in d["start"].split("-"))
label_row(3, f"ยอดยกไป {day} {TH_SHORT[m]}", red=True)
values(3, d["opening_receive"], None, red=True)
label_row(4, "งานค้างส่งข้ามเดือน", red=True)
values(4, d["carry"], None, red=True)

r = 5
days = d["days"]
for idx, x in enumerate(days):
    last = idx == len(days) - 1
    if x.get("send") is not None:
        put(r, 1, datetime.datetime.strptime(x["date"], "%Y-%m-%d"), bold=True, align=CENTER, fmt=DATE_FMT)
        put(r, 2, "กลุ่มส่ง", align=CENTER)
        values(r, None, x["send"])
        r += 1
    if x.get("recv") is not None:
        first_line = x.get("send") is None
        if last and d.get("closed"):
            put(r, 1, "ยกไปเดือนถัดไป", bold=True, align=CENTER)
        elif first_line:
            put(r, 1, datetime.datetime.strptime(x["date"], "%Y-%m-%d"), bold=True, align=CENTER, fmt=DATE_FMT)
        else:
            put(r, 1, None)
        put(r, 2, "รง.ส่ง", bold=True, red=True, align=CENTER)
        values(r, x["recv"], None)
        r += 1

total = r
put(total, 1, None, bottom=dbl)
put(total, 2, None, bottom=dbl)
for c in in_cols + out_cols:
    L = get_column_letter(c)
    put(total, c, f"=SUM({L}3:{L}{total - 1})", fmt=NUM, bottom=dbl)
rest = total + 1
label_row(rest, "ยอดคงค้างอยู่ที่กลุ่ม", red=True, top=dbl)
for g, ins, outs in layout:
    for c in ins:
        put(rest, c, None, top=dbl)
    for i, c in enumerate(outs):
        put(rest, c, f"={get_column_letter(ins[i])}{total}-{get_column_letter(c)}{total}", fmt=NUM, top=dbl)

ws.column_dimensions["A"].width = 23
ws.column_dimensions["B"].width = 11
for c in range(3, last_col + 1):
    ws.column_dimensions[get_column_letter(c)].width = 12.5
for i in range(1, rest + 1):
    ws.row_dimensions[i].height = 28

ws.freeze_panes = "C3"
ws.print_title_rows = "1:2"
ws.page_setup.paperSize = ws.PAPERSIZE_A4
ws.page_setup.orientation = "landscape"
ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
ws.page_setup.fitToWidth = 1
ws.page_setup.fitToHeight = 1
ws.page_margins.left = ws.page_margins.right = 0.25
ws.page_margins.top = ws.page_margins.bottom = 0.5
wb.save(out)
print(out)
