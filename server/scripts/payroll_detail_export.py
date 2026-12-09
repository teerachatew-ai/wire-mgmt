# -*- coding: utf-8 -*-
# รายงานเบิกงาน/ส่งงานรายบุคคล ประจำรอบจ่ายค่าแรง — 1 คน = 1 ชีต, รวมทุกคนในไฟล์เดียว
# แปลงเป็น PDF แล้วแต่ละชีตจะกลายเป็นหน้าเรียงต่อกันตามลำดับโดยอัตโนมัติ
# Usage: python payroll_detail_export.py <data.json> <out.xlsx>
import sys, json, re, math, warnings
warnings.simplefilter("ignore")
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter, column_index_from_string
from openpyxl.formula.translate import Translator
from openpyxl.worksheet.cell_range import CellRange
from openpyxl.worksheet.pagebreak import Break

dataf, out = sys.argv[1], sys.argv[2]
d = json.load(open(dataf, encoding="utf-8-sig"))

# ขนาดกระดาษเลือกได้ A4/A5 — A5 บังคับแนวนอน + เต็มหน้า + กึ่งกลาง (พิมพ์ใบเล็กแล้วยังอ่านง่าย)
PAPER_SIZE_CODE = {"A4": "9", "A5": "11"}
paper_size = d.get("paper_size") if d.get("paper_size") in PAPER_SIZE_CODE else "A4"
# doc: receipt = ใบเสร็จรับเงิน (+สรุปรวม) · deduction = ใบแจ้งหักเงิน/ใบเตือน NG · อื่นๆ = ทั้งสองอย่างในไฟล์เดียว (แบบเดิม)
# ใบเสร็จ = A4 แนวตั้งเสมอ · ใบหักเงิน = A5 (แนวนอน 1 ใบ/หน้า) เสมอ (เจ้าของสั่ง 9 ธ.ค. 69) — ไม่ขึ้นกับ paper_size
doc = d.get("doc") if d.get("doc") in ("receipt", "deduction") else "all"
if doc != "all":
    paper_size = "A4"
duplicate_for_pdf = bool(d.get("duplicate_for_pdf"))
# print เต็มรูปแบบ (ต้นฉบับ+คู่ฉบับ) หรือแค่ตรวจทาน (ต้นฉบับอย่างเดียว) — มีผลเฉพาะตอน duplicate_for_pdf เท่านั้น
include_copy = bool(d.get("include_copy", True))
# ป้าย "REPRINT" มุมซ้ายบน — ใช้ตอนพิมพ์ซ้ำ (เอกสารตัวจริงหายหรือพิมพ์ผิดพลาด) กันสับสนกับใบต้นฉบับจริง
reprint = bool(d.get("reprint"))
# เวอร์ชันขาวดำ — แปลงสีทุกจุด (ตัวหนังสือ+พื้นหลัง) เป็นเฉดเทาตามความสว่างเดิม หลังสร้างชีตเสร็จทั้งไฟล์
# (ไม่ใช่แค่ตั้งค่า "พิมพ์ขาวดำ" ของ Excel เพราะตัวแปลง PDF บน production เป็น LibreOffice ซึ่งอาจไม่รองรับ
# ค่านั้น — แปลงสีจริงในไฟล์แทนจึงได้ผลแน่นอนไม่ว่าจะเปิดดู/พิมพ์/แปลง PDF ด้วยโปรแกรมไหน)
black_and_white = bool(d.get("black_and_white"))

TH = ["", "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"]

def month_th(ym):
    y, m = ym.split("-")
    return f"{TH[int(m)]} {int(y) + 543}"

def date_th(iso):
    if not iso:
        return "-"
    s = str(iso)[:10]
    parts = s.split("-")
    if len(parts) != 3:
        return s
    y, m, dd = parts
    return f"{dd}/{m}/{int(y) + 543}"

def date_th_short(iso):
    # วันที่แบบสั้น (พ.ศ. 2 หลัก) สำหรับคอลัมน์ "วันที่เบิก" ในใบเสร็จ — บีบคอลัมน์ให้แคบที่สุด
    # เอาพื้นที่ที่เหลือไปขยายตัวเลขจำนวนให้ใหญ่ขึ้น (เจ้าของขอ — สมาชิกสูงอายุอ่านตัวเลขไม่ชัด)
    s = date_th(iso)
    parts = s.split("/")
    if len(parts) == 3 and len(parts[2]) == 4:
        parts[2] = parts[2][2:]
        return "/".join(parts)
    return s

def hexcolor(c):
    if not c:
        return None
    c = str(c).lstrip("#").strip()
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    if len(c) == 6 and all(ch in "0123456789abcdefABCDEF" for ch in c):
        return c.upper()
    return None

def contrast_text(hexc):
    if not hexc:
        return "111827"
    r, g, b = int(hexc[0:2], 16), int(hexc[2:4], 16), int(hexc[4:6], 16)
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    return "111827" if lum > 160 else "FFFFFF"

def short_label(name):
    mm = re.search(r"\(([^)]+)\)", name or "")
    return mm.group(1) if mm else (name or "-")

FONT = "TH SarabunPSK"
BASE_FONT_SCALE = 1.40  # สเกลของชีตสรุปรวม (หน้าแรก) — ชีตใบเสร็จรายคนคิดสเกลของตัวเองต่างหาก
_scale_state = {"v": BASE_FONT_SCALE}
def FS(size):
    return round(size * _scale_state["v"], 2)
def RH(height):  # ขยายความสูงแถวตามสัดส่วนฟอนต์ ป้องกันตัวหนังสือถูกตัด
    return round(height * _scale_state["v"], 1)

# ── ขนาดฟอนต์ (หน่วยก่อนคูณสเกล) ของใบเสร็จรายคน ──────────────────────────
# ทุกอย่าง "ในตาราง" ใช้ขนาดเดียวกันหมด (F_TABLE) ทั้งหัวคอลัมน์ วันที่เบิก ตัวเลขจำนวน ค่าแรง
# และแถวรวม — สมาชิกสูงอายุอ่านง่ายกว่าตัวใหญ่บ้างเล็กบ้าง ส่วนหัวเรื่อง/ข้อความยืนยันนอกตาราง
# เล็กลงได้ เพราะไม่ใช่ตัวเลขที่ต้องเพ่งอ่านทุกบรรทัด
F_TABLE = 17.25   # ทุกอย่างในตาราง +15% (15 → 17.25) — ขอ 20 ต.ค. 69
# ชื่อสมาชิกใหญ่ที่สุดในใบ — สมาชิกหยิบใบเสร็จมาดูว่าใช่ของตัวเองไหมก่อนเป็นอย่างแรก
# ใบเสร็จรับเงิน +10% (16.5 → 18.15) · บรรทัดชื่อกลุ่ม/รอบจ่าย เล็กกว่าหัวเรื่องแค่ 1 ขั้น (16) · ข้อความยืนยัน = ขนาดเดียวกับ "ลงชื่อ"
F_TITLE, F_REPRINT, F_SUB, F_NAME, F_BANK = 22, 18.15, 19.36, 19.36, 10.3   # นอกตาราง +10% อีกรอบ (ขอ 19 ต.ค. 69)
F_LABEL = 16.5   # ป้าย "ยกไป ต.ค." นอกตารางซ้าย (ตาราง 15 +10%)
F_HEAD = F_DATE = F_DATA = F_TOTAL = F_WAGEROW = F_TABLE
F_NUM = F_TABLE   # ตัวเลขในตาราง = ขนาดเดียวกับข้อความในตาราง
# ค่าแรงสุทธิรอบนี้ = ส่วนหนึ่งของตาราง จึงใช้ขนาดเดียวกับตัวเลขในตาราง
# ข้อความยืนยันการรับเงินขยายอีก 10% จากเดิม (เจ้าของขอ — เป็นข้อความที่สมาชิกต้องอ่านก่อนเซ็น)
F_NG, F_NET, F_SIGN = 11.5, F_TABLE, 16.94   # ลงชื่อ/วันที่ (11.55 → 12.7 → 14 → 15.4 → 16.94)
F_CONFIRM = F_SIGN
# บรรทัด "NG ครั้งที่" (กติกาใหม่) — ตัวใหญ่กว่าบรรทัด NG เดิมให้ผู้สูงอายุอ่านได้ · 2 บรรทัดต่อครั้ง ความสูงตายตัว
F_NGLINE, H_NGLINE2 = 13.8, 23   # บรรทัดหักเงินในตาราง +15%
F_NOTE, H_NOTE = 14.5, 22   # หมายเหตุค่าแรงยกมา/ยกไป ใต้ยอดสุทธิ (ตัวเล็ก กินที่น้อย)
# ── ความสูงแถว (หน่วยก่อนคูณสเกล) ของใบเสร็จรายคน — ตั้งครบทุกแถว รวมแถวว่าง ──
# (แถวที่ไม่ได้ตั้งความสูงจะคงที่ 15pt ไม่ย่อ/ขยายตามฟอนต์ ทำให้สัดส่วนหน้าเพี้ยน)
# แถวที่มีตัวหนังสือไทย (มีสระบน/ล่าง) ต้องสูงอย่างน้อย ~1.35 เท่าของฟอนต์ ไม่งั้นโดนตัดหัว/หาง
H_TITLE, H_SUB, H_NAME, H_BANK, H_GAP = 32, 27, 27, 15, 6
H_DATA, H_TOTAL, H_WAGEROW, H_NG, H_NET = 20, 24, 24, 18, 24
H_CONFIRM, H_SIGNGAP, H_SIGN, H_SIGSPACE, H_DATEROW = 24, 15, 24, 18, 24
LINE_H = 1.35  # ความสูงต่อบรรทัดของ TH SarabunPSK เทียบกับขนาดฟอนต์

# ── ขนาดตัวหนังสือบนกระดาษ: ปล่อยให้ตัวแปลง PDF เป็นคนย่อให้พอดี 1 หน้า ──────────
# เดิมสคริปต์คำนวณเองว่าต้องย่อเท่าไร โดยเดาความกว้างคอลัมน์เป็นจุด ซึ่งขึ้นกับฟอนต์เริ่มต้นของ
# โปรแกรมที่แปลง — Excel (เครื่อง Windows) กับ LibreOffice (เครื่อง production) คิดไม่เท่ากัน
# ผลคือใบเสร็จจาก production ตัวเล็กกว่าที่ควร เหลือที่ว่างท้ายหน้าเปล่าๆ ตั้งเยอะ
#
# วิธีใหม่: ตั้งฟอนต์ใหญ่คงที่ทุกคน แล้วสั่ง fitToWidth=1 + fitToHeight=1 ให้ตัวแปลงย่อเอง
# ตัวแปลงย่อด้วยอัตรา min(พอดีความกว้าง, พอดีความสูง) ซึ่งคือขนาดใหญ่สุดที่จบใน 1 หน้าพอดี
# คนที่มีหลายวัน ความสูงเป็นตัวกำหนด -> ได้ขนาดเท่ากันทุกโปรแกรมแปลง ไม่ต้องเดาหน่วยความกว้างเลย
# คนที่มีไม่กี่วัน ความกว้างเป็นตัวกำหนด -> ได้ใหญ่สุดเท่าที่ตัวเลขยังไม่ล้นช่อง (ดูเพดานด้านล่าง)
MEMBER_FONT_SCALE = 1.45  # เพดาน — สูงกว่านี้ตัวเลขเริ่มล้นความกว้างคอลัมน์จนขึ้น #### (ทดสอบถึงเลขหลักหมื่น)

NAVY = "1E3A5F"; GREEN = "0B7A3B"; RED = "B42318"; GREY = "6B7280"; AMBER = "B45309"
NUM = '#,##0'
NUM_Z = '#,##0;-#,##0;"-"'
MONEY = '#,##0.00;[Red](#,##0.00)'
MONEY_Z = '#,##0.00;[Red](#,##0.00);"-"'
thin = Side(style="thin", color="D8DEE9")
box = Border(left=thin, right=thin, top=thin, bottom=thin)

wb = Workbook()
wb.remove(wb.active)

def safe_sheet_name(name, used):
    name = re.sub(r'[\\/*?:\[\]]', ' ', name)[:28].strip() or "sheet"
    base, i = name, 2
    while name in used:
        name = f"{base}-{i}"; i += 1
    used.add(name)
    return name

def cell(ws, coord, val, *, font=None, fill=None, align=None, fmt=None, border=None):
    c = ws[coord]; c.value = val
    if font: c.font = font
    if fill: c.fill = PatternFill("solid", fgColor=fill)
    if align: c.alignment = align
    if fmt: c.number_format = fmt
    if border: c.border = border
    return c

R = Alignment(horizontal="right", vertical="center")
L = Alignment(horizontal="left", vertical="center")
C = Alignment(horizontal="center", vertical="center")
CW = Alignment(horizontal="center", vertical="center", wrap_text=True)
LW = Alignment(horizontal="left", vertical="center", wrap_text=True)
RW = Alignment(horizontal="right", vertical="center", wrap_text=True)

used_names = set()

def code_num(name):
    prefix = (name or "").split(" (")[0].strip()
    mm = re.search(r'-(\d+)', prefix)
    if mm:
        return mm.group(1)
    mm = re.search(r'(\d+)', prefix)
    return mm.group(1) if mm else ""

# ── รวบรวมรายชื่อสินค้าทั้งหมด จัดกลุ่มตามสี (สีเดียวกันอยู่ติดกัน) แล้วเรียงตามรหัสในกลุ่มนั้น ──
distinct_products = {}
for m in d["members"]:
    for pw in m.get("product_wages", []):
        distinct_products.setdefault(pw["name"], pw.get("color"))

def color_priority(hexc):
    # ลำดับที่ต้องการ: ขาวก่อน -> ชมพู/แดง -> เขียวไว้ขวาสุด -> สีอื่นๆ
    if not hexc:
        return 9
    r, g, b = int(hexc[0:2], 16), int(hexc[2:4], 16), int(hexc[4:6], 16)
    if r > 200 and g > 200 and b > 200:
        return 0
    if g > r and g > b:
        return 2
    if r >= g and r >= b:
        return 1
    return 3

def color_sort_key(name):
    hexc = hexcolor(distinct_products[name])
    return (color_priority(hexc), 1 if "ป้ายขาวสั้น" in name else 0, hexc or "ZZZZZZ", code_num(name), name)   # ป้ายขาว: ยาวก่อนสั้น

product_order = sorted(distinct_products.keys(), key=color_sort_key)

# ตัดคำว่า "ป้าย"/"เส้น"/"สาย" ออกจากหัวคอลัมน์ — คำเหล่านี้มีทุกชื่อสินค้าอยู่แล้วไม่ช่วยแยกแยะ
# แต่ทำให้ข้อความยาวจนล้นช่องตาราง (ไม่ลดขนาดฟอนต์ ตัดคำแทน)
# ตัดช่องว่างในชื่อออกด้วย เช่น "สายยาว ชมพูใหม่" -> "ยาวชมพูใหม่" (ชื่อสั้นลง หัวคอลัมน์ไม่ต้องตกบรรทัด)
def strip_noise_words(s):
    return re.sub(r"\s+", "", s.replace("ป้าย", "").replace("เส้น", "").replace("สาย", "")).strip()

def base_label(name):
    lbl = strip_noise_words(short_label(name))
    code = code_num(name)
    return f"{lbl} {code}".strip() if code else lbl

label_freq = {}
for name in product_order:
    lbl = base_label(name)
    label_freq[lbl] = label_freq.get(lbl, 0) + 1
# หัวคอลัมน์แยก 2 บรรทัด: ชื่อ / รหัส — ตัวหนังสือหัวตารางใหญ่เท่าตัวเลขในตาราง (เจ้าของขอ)
# ชื่อกับรหัสจึงไม่พอในบรรทัดเดียว ตัดขึ้นบรรทัดใหม่เองตรงนี้ให้ทุกคอลัมน์หน้าตาเหมือนกัน
# (ถ้าปล่อยให้โปรแกรมตัดเอง แต่ละเครื่อง/แต่ละตัวแปลง PDF ตัดไม่เหมือนกัน ความสูงหัวตารางเดาไม่ได้)
product_label = {}
for name in product_order:
    lbl = strip_noise_words(short_label(name))
    if label_freq[base_label(name)] > 1:
        lbl = f"{lbl} ({strip_noise_words(name.split(' (')[0].strip())})"
    code = code_num(name)
    product_label[name] = lbl + "\n" + code if code else lbl

n_prod = len(product_order)

# ── ความกว้างข้อความโดยประมาณ (หน่วย em) — ใช้ตั้งความกว้างคอลัมน์/ความสูงหัวตาราง ──
# ค่าต่อตัวอักษรวัดจาก PDF ที่ระบบออกจริง (TH SarabunPSK): ไทย 0.38, ตัวเลข 0.376,
# จุด/จุลภาค 0.19, ทับ 0.28, ช่องว่าง/วงเล็บ 0.22 — สระบน/ล่าง/วรรณยุกต์ลอยอยู่บน-ล่าง ไม่กินความกว้าง
def text_em(t):
    w = 0.0
    for ch in t:
        o = ord(ch)
        # สระบน/ล่าง + วรรณยุกต์ (ไม่รวม า/ำ ซึ่งกินความกว้างเต็มตัว)
        if o == 0x0E31 or 0x0E34 <= o <= 0x0E3A or 0x0E47 <= o <= 0x0E4E:
            continue
        if ch.isdigit():
            w += 0.376
        elif ch in ".,":
            w += 0.19
        elif ch == "/":
            w += 0.28
        elif ch in " ()":
            w += 0.22
        else:
            w += 0.38
    return w

def text_pt(t, fs=None):  # ความกว้างข้อความบนชีตจริง (ฟอนต์ในตารางถูกคูณสเกลไว้แล้ว)
    return text_em(t) * (fs or F_TABLE) * MEMBER_FONT_SCALE

def col_pt(width_units):  # ความกว้างคอลัมน์ (หน่วย Excel) -> จุด (หักขอบในช่อง 4 จุด)
    return (round(width_units * 7) + 5) * 0.75 - 4

# ความกว้างคอลัมน์คิดจากข้อความที่ยาวที่สุดที่จะไปโผล่ในคอลัมน์นั้นจริงๆ (ไม่ใช่ตั้งค่าคงที่เดา)
# แคบไปแล้ว Excel จะขึ้น ###### แทนตัวเลข กว้างไปก็เปลืองหน้ากระดาษจนตัวหนังสือถูกย่อเล็กลง
def width_for(texts, min_units=9.0, max_units=17.0, fs=None):
    need = max([text_pt(t, fs) for t in texts] or [0]) * 1.04 + 4
    units = (need / 0.75 - 5) / 7
    units = min(max(units, min_units), max_units)
    return math.ceil(units * 2) / 2  # ปัดขึ้นเป็นครึ่งหน่วย — ปัดลงแล้วเสี่ยงขาดไปนิดเดียวจนขึ้น ######

# รวบรวมข้อความจริงของแต่ละคอลัมน์จากข้อมูลทั้งไฟล์ (ทุกคนใช้ความกว้างชุดเดียวกัน หน้าตาจะได้เหมือนกัน)
_date_texts, _wage_texts = ["วันที่เบิก", "รวม", "ค่าแรง"], ["ค่าแรง", "(บาท)"]
_qty_texts = []
for m in d["members"]:
    per_day = {}
    per_prod_qty, per_prod_wage = {}, {}
    for r in m.get("rows", []):
        _date_texts.append(date_th_short(r["issued_at"]))
        k = r["issued_at"]
        per_day[k] = per_day.get(k, 0) + r["wage"]
        per_prod_qty[r["product_name"]] = per_prod_qty.get(r["product_name"], 0) + r["good_qty"]
        per_prod_wage[r["product_name"]] = per_prod_wage.get(r["product_name"], 0) + r["wage"]
        _qty_texts.append(f'{r["good_qty"]:,.0f}')
    _wage_texts += [f"{v:,.2f}" for v in per_day.values()]
    _wage_texts.append(f'{m.get("total_wage", 0):,.2f}')
    _qty_texts += [f"{v:,.0f}" for v in per_prod_qty.values()]
    _qty_texts += [f"{v:,.2f}" for v in per_prod_wage.values()]  # แถวค่าแรงแยกตามชนิด (มีทศนิยม)

W_DATE = width_for(_date_texts)
# ความกว้างคอลัมน์สินค้าคิดจาก "ตัวเลข" อย่างเดียว — ชื่อสินค้าที่ยาวกว่าช่องปล่อยให้ตกบรรทัดในหัวตาราง
# (ขยายคอลัมน์ตามชื่อจะทำให้ตารางกว้างจนถูกย่อทั้งใบ ตัวเลขเลยเล็กลงทั้งที่ไม่จำเป็น)
# ขั้นต่ำ 13 หน่วย ให้ตารางกว้างเต็มหน้าพอสมควร (ขนาดตัวหนังสือเท่าเดิม เพราะความสูงเป็นตัวกำหนด
# อยู่แล้ว แต่ตารางแคบเกินไปจะเหลือขอบซ้าย-ขวาว่างเยอะโดยเปล่าประโยชน์)
W_PROD = width_for(_qty_texts + [code_num(n) for n in product_order], min_units=13.0, max_units=20.0, fs=F_NUM)
W_WAGE = width_for(_wage_texts, max_units=20.0, fs=F_NUM)
# โหมด REPRINT ใช้คอลัมน์แรกวางป้ายตัวแดงตัวใหญ่ จึงกว้างกว่าปกติ
W_DATE_EFF = max(18.0, W_DATE) if reprint else W_DATE

def head_lines(text, width_units):  # จำนวนบรรทัดที่หัวคอลัมน์นี้ต้องใช้จริง (เผื่อคลาดเคลื่อน 3%)
    avail = col_pt(width_units) * 0.97
    n = 0
    for part in str(text).split("\n"):
        n += max(1, -(-round(text_pt(part), 2) // avail))
    return int(n)

# ความสูงหัวตาราง = จำนวนบรรทัดมากสุดในบรรดาหัวคอลัมน์ทั้งหมด (กันตัวหนังสือถูกตัด)
H_HEAD = max(
    head_lines("วันที่เบิก", W_DATE_EFF),
    head_lines("ค่าแรง (บาท)", W_WAGE),
    max([head_lines(product_label[n], W_PROD) for n in product_order] or [2]),
) * LINE_H * F_HEAD + 3

# ── ตารางแบบ pivot (ชีตรายบุคคล): วันที่เบิก + คอลัมน์แต่ละชนิดสายไฟ (จำนวน) + ค่าแรงรวมของวันนั้น ──
# แถวรวมท้ายตารางใช้สูตร =SUM(...) อ้างอิงแถวข้อมูลจริง ไม่ใช่ตัวเลขคงที่ — แก้ตัวเลขในแถวไหนใน Excel
# แล้วยอดรวม/ค่าแรงสุทธิท้ายชีตจะคำนวณตามให้อัตโนมัติ
REWORK_PCT = float(d.get("rework_pct") or 0)
def rework_deduct(r):  # ค่าแรงที่หักจากงานแก้ไขของรายการรับคืนนี้ (บาท)
    return float(r.get("rework_qty") or 0) * float(r.get("wage_per_unit") or 0) * REWORK_PCT

def uncut_wage(r):  # งานที่คืนมาแบบยังไม่ได้ตัด (รับคืนปกติ): ใบเสร็จนับเต็มยอดเบิก แล้วไปหักในใบหักเงิน (เจ้าของขอ 23 พ.ย. 69)
    if r.get("kind") == "late_ng": return 0.0
    return float(r.get("uncut_qty") or 0) * float(r.get("wage_per_unit") or 0)

def receipt_gross(m):
    """ค่าแรงรอบนี้ตามใบเสร็จ = ค่าแรงเต็มตามยอดเบิก (รวมงานที่ไม่ได้ตัด · ไม่รวมรายการหักคืน late_ng · ก่อนหักงานแก้ไข) ปัดขึ้นเต็มบาท"""
    t = sum(float(r.get("wage") or 0) + rework_deduct(r) + uncut_wage(r) for r in m["rows"] if r.get("kind") != "late_ng")
    return math.ceil(t - 1e-9)

def write_pivot_table(ws, row, rows_list):
    headers = ["วันที่เบิก"] + [(product_label[n] if n else "") for n in product_order] + ["ค่าแรง (บาท)"]
    widths = [W_DATE_EFF] + [W_PROD] * n_prod + [W_WAGE]
    for ci, (h, w) in enumerate(zip(headers, widths), start=1):
        col = get_column_letter(ci)
        ws.column_dimensions[col].width = w
        is_prod_col = 2 <= ci <= 1 + n_prod
        if is_prod_col and product_order[ci - 2] is None:   # คอลัมน์เติมให้ตารางที่ 2 กว้างเท่าตารางที่ 1 — ไม่แสดงอะไร
            cell(ws, f"{col}{row}", None)
            continue
        if is_prod_col:
            pname = product_order[ci - 2]
            hexc = hexcolor(distinct_products[pname]) or "9CA3AF"
            fill, txt = hexc, contrast_text(hexc)
        else:
            fill, txt = NAVY, "FFFFFF"
        # wrap_text กันหัวคอลัมน์ยาวล้นออกไปทับคอลัมน์ข้างๆ ตอนคอลัมน์แคบลง (ตัดขึ้นบรรทัดใหม่แทน)
        # หัวคอลัมน์เล็กกว่าตัวเลขในตาราง — อ่านครั้งเดียวก็รู้ว่าคอลัมน์อะไร แต่ตัวเลขต้องอ่านทุกบรรทัด
        cell(ws, f"{col}{row}", h, font=Font(name=FONT, size=FS(F_HEAD), bold=True, color=txt), fill=fill, align=CW, border=box)
    ws.row_dimensions[row].height = RH(H_HEAD)
    row += 1

    # คอลัมน์ซ่อนไว้ทางขวาของตาราง เก็บค่าแรงแยกตามชนิด x วันที่ — เป็นแหล่งอ้างอิงของสูตร SUM แนวตั้ง
    # ของแถว "ค่าแรงตัด (บาท)" ด้านล่าง (ตัวเลขค่าแรงต่อวันในคอลัมน์ที่มองเห็นเป็นยอดรวมทุกชนิดของวันนั้น
    # จึงต้องมีคอลัมน์แยกตามชนิดไว้ต่างหากเพื่อให้ SUM ตามชนิดได้ถูกต้อง)
    hidden_cols = {n: get_column_letter(LAST_P + 1 + i) for i, n in enumerate(product_order)}
    for col in hidden_cols.values():
        ws.column_dimensions[col].hidden = True

    # อัตราค่าแรง/หน่วยของแต่ละชนิด (คงที่ต่อสินค้า) — ใช้ผูกเป็นสูตร qty*rate ในคอลัมน์ที่ซ่อนไว้
    rates = {}
    date_agg = {}
    for r in rows_list:
        dt = r["issued_at"]
        pname = r["product_name"]
        e = date_agg.setdefault(dt, {"qty": {}, "wage": 0.0, "wage_by_prod": {}, "carried": False})
        e["carried"] = e["carried"] or bool(r.get("carried_in"))
        e["qty"][pname] = e["qty"].get(pname, 0) + r["good_qty"] + float(r.get("ng_paid_qty") or 0) + float(r.get("uncut_qty") or 0)   # ชิ้นที่ได้ค่าแรงเต็มนอกจากงานดี (NG โรงงาน/ของหาย/NG สมาชิก) นับรวมในจำนวน
        # ตารางแสดงค่าแรงเต็ม (ก่อนหักงานแก้ไข) — ส่วนที่หักแสดงเป็นบรรทัดแยกใต้ตาราง ให้สมาชิกเห็นว่าโดนหักตรงไหน
        gross = r["wage"] + rework_deduct(r) + uncut_wage(r)   # + งานไม่ได้ตัด (หักในใบหักเงิน)
        e["wage"] += gross
        e["wage_by_prod"][pname] = e["wage_by_prod"].get(pname, 0) + gross
        if pname not in rates:
            rates[pname] = r.get("wage_per_unit") or 0

    first_data_row = row
    for dt in sorted(date_agg.keys()):
        e = date_agg[dt]
        # * = งานเบิกก่อนรอบนี้ ที่คืนหลังวันตัดยอดรอบก่อน (อธิบายไว้ใต้ตาราง)
        vals = [date_th_short(dt) + (" *" if e["carried"] else "")] + [e["qty"].get(n, 0) for n in product_order] + [e["wage"]]
        for ci, v in enumerate(vals, start=1):
            col = get_column_letter(ci)
            is_prod_col = 2 <= ci <= 1 + n_prod
            is_wage_col = ci == 2 + n_prod
            fmt = NUM_Z if is_prod_col else (MONEY if is_wage_col else None)
            # ตัวเลขจำนวน/ค่าแรง = ตัวใหญ่สุดในตาราง ส่วนวันที่เล็กกว่า (คอลัมน์แคบ + ไม่ใช่ตัวเลขที่ต้องเพ่ง)
            fsize = FS(F_NUM) if (is_prod_col or is_wage_col) else FS(F_DATE)
            cell(ws, f"{col}{row}", v, font=Font(name=FONT, size=fsize, bold=True, color="111827"),
                 align=(R if (is_prod_col or is_wage_col) else C), border=box, fmt=fmt)
        # สูตร = จำนวน(อ้างอิงช่องที่มองเห็น) x อัตราค่าแรง/หน่วย — แก้จำนวนในตารางแล้วค่าแรงเปลี่ยนตามจริง
        # ส่วนต่างเล็กน้อยจากงานเสีย/หาย (ซึ่งไม่ได้แสดงแยกในตารางนี้) บวกเพิ่มเป็นค่าคงที่ต่อท้าย เพื่อให้ยอดรวมยังตรงเป๊ะ
        for ci, n in enumerate(product_order, start=2):
            qcol = get_column_letter(ci)
            hcol = hidden_cols[n]
            qty = e["qty"].get(n, 0)
            wage = e["wage_by_prod"].get(n, 0)
            rate = rates.get(n, 0)
            adj = wage - qty * rate
            # เก็บส่วนต่างแบบไม่ปัดเศษ (ปัดครั้งเดียวตอนท้ายที่ "ค่าแรงสุทธิ" เท่านั้น) — ช่องแสดงผลยังโชว์ 2 ตำแหน่งตามรูปแบบตัวเลข
            formula = f"={qcol}{row}*{rate:g}" if abs(adj) < 1e-9 else f"={qcol}{row}*{rate:g}+{adj:.10g}"
            cell(ws, f"{hcol}{row}", formula, fmt=MONEY)
        ws.row_dimensions[row].height = RH(H_DATA)
        row += 1
    last_data_row = row - 1

    # ── บรรทัดรวม (subtotal) ต่อคอลัมน์ — สูตร SUM อ้างอิงแถวข้อมูลด้านบน ──
    # ช่องค่าแรงรวมท้ายแถวนี้ไม่ต้องใส่ตัวเลขซ้ำ (ปล่อยว่างไว้) เพราะแถว "ค่าแรงตัด" ถัดไปมีสรุปยอดเดียวกันอยู่แล้ว
    col_totals = {n: 0 for n in product_order}
    wage_total = 0.0
    cell(ws, f"A{row}", "รวม", font=Font(name=FONT, size=FS(F_TOTAL), bold=True), align=R, border=box)
    if last_data_row >= first_data_row:
        for ci, n in enumerate(product_order, start=2):
            col = get_column_letter(ci)
            col_totals[n] = sum(date_agg[dt]["qty"].get(n, 0) for dt in date_agg)
            cell(ws, f"{col}{row}", f"=SUM({col}{first_data_row}:{col}{last_data_row})",
                 font=Font(name=FONT, size=FS(F_NUM), bold=True), align=R, border=box, fmt=NUM_Z)
        wage_total = sum(e["wage"] for e in date_agg.values())
    cell(ws, f"{LAST_P_LETTER}{row}", None, font=Font(name=FONT, size=FS(F_TOTAL), bold=True), align=R, border=box)
    ws.row_dimensions[row].height = RH(H_TOTAL)
    row += 1

    # ── แถบสีเขียวอ่อน: ค่าแรงตัด (บาท) แยกตามชนิด — เป็นแหล่งอ้างอิงยอดค่าแรงรวมเพียงจุดเดียว (ไม่ซ้ำกับแถว "รวม" ด้านบน) ──
    # แนวตั้ง: แต่ละช่อง = SUM คอลัมน์ที่ซ่อนไว้ของชนิดนั้น (first_data_row:last_data_row)
    # แนวนอน: ช่องรวมท้ายแถว = SUM ของทุกช่องชนิดในแถวนี้เอง
    LIGHT_GREEN = "DCFCE7"
    # ป้ายแถวนี้ต้องสั้นพอใส่คอลัมน์วันที่ที่บีบให้แคบแล้ว (หน่วยเป็นบาทอยู่ในหัวคอลัมน์ขวาสุดแล้ว)
    cell(ws, f"A{row}", "ค่าแรง", font=Font(name=FONT, size=FS(F_WAGEROW), bold=True, color=GREEN), fill=LIGHT_GREEN, align=R, border=box)
    if last_data_row >= first_data_row:
        for ci, n in enumerate(product_order, start=2):
            col = get_column_letter(ci)
            hcol = hidden_cols[n]
            cell(ws, f"{col}{row}", f"=SUM({hcol}{first_data_row}:{hcol}{last_data_row})",
                 font=Font(name=FONT, size=FS(F_NUM), bold=True, color=GREEN), fill=LIGHT_GREEN, align=R, border=box, fmt=MONEY_Z)
        cell(ws, f"{LAST_P_LETTER}{row}", f"=SUM(B{row}:{LABEL_END_LETTER}{row})",
             font=Font(name=FONT, size=FS(F_NUM), bold=True, color=GREEN), fill=LIGHT_GREEN, align=R, border=box, fmt=MONEY)
    else:
        cell(ws, f"{LAST_P_LETTER}{row}", 0, font=Font(name=FONT, size=FS(F_NUM), bold=True, color=GREEN), fill=LIGHT_GREEN, align=R, border=box, fmt=MONEY)
    wage_total_ref = f"{LAST_P_LETTER}{row}"
    ws.row_dimensions[row].height = RH(H_WAGEROW)
    row += 1

    return row, col_totals, wage_total, wage_total_ref

LAST_P = n_prod + 2  # วันที่เบิก + สินค้าแต่ละชนิด + ค่าแรง
LAST_P_LETTER = get_column_letter(LAST_P)
LABEL_END_LETTER = get_column_letter(LAST_P - 1)

# ── ชีตสรุปรวม (หน้าแรก) — รหัส/ชื่อ + แยกยอดค่าแรงตามชนิดสายไฟ + รวมสุทธิ ──
ws0 = wb.create_sheet(safe_sheet_name("สรุปรวม", used_names))
ws0.sheet_view.showGridLines = False
n_prod = len(product_order)
FIXED_COLS0 = 3  # รหัส, ชื่อ-สกุล, ชื่อเล่น
MONEY_COLS0 = 3  # ค่าแรงก่อนหัก, ยอดเงินหัก (ทุกประเภท), ค่าแรงสุทธิ
last_col = FIXED_COLS0 + n_prod + MONEY_COLS0  # + สินค้าแต่ละชนิด + ช่องเงิน
first_money_col = FIXED_COLS0 + n_prod + 1
last_col_letter = get_column_letter(last_col)
ws0.merge_cells(f"A1:{last_col_letter}1")
# หน้าสรุปรวม: ตัวหนังสือ +20% (S0) และคอลัมน์ตัวเลขแคบลง — ขอ 20 ต.ค. 69
S0 = 1.2
LS = Alignment(horizontal="left", vertical="center", shrink_to_fit=True)   # ชื่อ/ชื่อเล่นยาว → ย่อให้เต็มช่อง ไม่ถูกตัด
cell(ws0, "A1", d.get("org_name", ""), font=Font(name=FONT, size=FS(13 * S0), bold=True, color=NAVY), align=CW)
ws0.merge_cells(f"A2:{last_col_letter}2")
cell(ws0, "A2", f"สรุปรายงานเบิกงาน/ส่งงาน — รอบจ่ายค่าแรงเดือน {month_th(d['month'])}", font=Font(name=FONT, size=FS(11 * S0), color=GREY), align=CW)
# ไม่บอกวันตัดยอด/งานที่ยกไปเดือนหน้า — บอกแค่เดือน เหมือนใบเสร็จรายคน (แถว 3 เว้นว่างไว้เป็นช่องไฟ)
ws0.row_dimensions[1].height = RH(34)
ws0.row_dimensions[2].height = RH(30)
ws0.row_dimensions[3].height = RH(10)

hdr_row = 5
headers0 = ["รหัส", "ชื่อ-สกุล", "ชื่อเล่น"] + [product_label[n] for n in product_order] + ["ค่าแรงก่อนหัก (บาท)", "ยอดเงินหัก (บาท)", "ค่าแรงสุทธิรอบนี้ (บาท)"]
# ชื่อ/ชื่อเล่นบีบให้แคบลง (ย่อตัวอักษรอัตโนมัติด้วย shrink_to_fit) เพื่อเว้นที่ให้ช่องเงินเพิ่ม 2 ช่อง
widths0 = [7, 27, 15] + [9.5] * n_prod + [13, 10.5, 13]
for ci, (h, w) in enumerate(zip(headers0, widths0), start=1):
    col = get_column_letter(ci)
    ws0.column_dimensions[col].width = w
    is_prod_col = FIXED_COLS0 + 1 <= ci <= FIXED_COLS0 + n_prod
    if is_prod_col:
        pname = product_order[ci - FIXED_COLS0 - 1]
        hexc = hexcolor(distinct_products[pname]) or "9CA3AF"
        fill, txt = hexc, contrast_text(hexc)
    elif ci == first_money_col + 1:
        fill, txt = "B91C1C", "FFFFFF"   # ค่าปรับ = แดง
    else:
        fill, txt = NAVY, "FFFFFF"
    # wrap_text กันหัวคอลัมน์ยาวล้นออกไปทับคอลัมน์ข้างๆ หรือหลุดขอบหน้ากระดาษ
    cell(ws0, f"{col}{hdr_row}", h, font=Font(name=FONT, size=FS(9 * S0), bold=True, color=txt), fill=fill, align=CW, border=box)
ws0.row_dimensions[hdr_row].height = RH(44)   # หัวคอลัมน์แคบ ชื่อชนิดงานตัดได้ 2 บรรทัด + รหัส

row = hdr_row + 1
first_member_row = row
grand_qty = {n: 0 for n in product_order}
for m in d["members"]:
    pw_map = {pw["name"]: pw for pw in m.get("product_wages", [])}
    no = m.get("member_staff_no")   # เลขที่พนักงาน นำหน้าชื่อเหมือนหน้าเบิกงาน (คนที่ยังไม่มีเลขอยู่ท้าย)
    vals = [m["member_code"], f'{no}. {m["member_name"]}' if no is not None else m["member_name"], m.get("member_nickname") or "-"]
    vals += [pw_map.get(n, {}).get("qty", 0) for n in product_order]
    # ค่าแรงก่อนหัก = "ค่าแรงรอบนี้" ในใบเสร็จ · ยอดเงินหัก = หักทุกประเภท (งานแก้ไข 50% + งานไม่ได้ตัด + ค่าปรับ NG)
    # = ยอด "หัก" ในใบแจ้งหักเงิน · ก่อนหัก − หัก = สุทธิพอดี (ส่วนปัดเศษรวมอยู่ในยอดหักแล้ว)
    g0 = receipt_gross(m)
    vals += [g0, g0 - float(m["total_wage"]), m["total_wage"]]
    for ci, v in enumerate(vals, start=1):
        col = get_column_letter(ci)
        is_prod_col = FIXED_COLS0 + 1 <= ci <= FIXED_COLS0 + n_prod
        is_money_col = ci >= first_money_col
        is_pen_col = ci == first_money_col + 1
        fmt = NUM_Z if is_prod_col else (MONEY_Z if is_money_col else None)
        cell(ws0, f"{col}{row}", v, font=Font(name=FONT, size=FS(9.5 * S0), bold=True, color=("B91C1C" if is_pen_col else "111827")),
             align=(R if (is_prod_col or is_money_col) else (LS if ci in (2, 3) else L)), border=box, fmt=fmt)
    for n in product_order:
        grand_qty[n] += pw_map.get(n, {}).get("qty", 0)
    ws0.row_dimensions[row].height = RH(20)
    row += 1
last_member_row = row - 1

# ── บรรทัดรวม (subtotal) ต่อคอลัมน์ — สูตร SUM อ้างอิงแถวสมาชิกด้านบน ──
ws0.merge_cells(f"A{row}:C{row}")
cell(ws0, f"A{row}", "รวมทั้งหมด", font=Font(name=FONT, size=FS(10 * S0), bold=True, color="FFFFFF"), fill=GREEN, align=R, border=box)
has_members = last_member_row >= first_member_row
for ci, n in enumerate(product_order, start=FIXED_COLS0 + 1):
    col = get_column_letter(ci)
    v = f"=SUM({col}{first_member_row}:{col}{last_member_row})" if has_members else 0
    cell(ws0, f"{col}{row}", v, font=Font(name=FONT, size=FS(10 * S0), bold=True, color="FFFFFF"), fill=GREEN, align=R, fmt=NUM_Z, border=box)
for ci in range(first_money_col, last_col + 1):   # ผลรวมช่องเงินทั้ง 3 ช่อง
    col = get_column_letter(ci)
    v = f"=SUM({col}{first_member_row}:{col}{last_member_row})" if has_members else 0
    cell(ws0, f"{col}{row}", v, font=Font(name=FONT, size=FS(10 * S0), bold=True, color="FFFFFF"), fill=GREEN, align=R, fmt=MONEY, border=box)
ws0.row_dimensions[row].height = RH(24)


ws0.print_area = f"A1:{last_col_letter}{row}"
ws0.print_title_rows = f"{hdr_row}:{hdr_row}"   # หัวคอลัมน์ซ้ำทุกหน้าเมื่อสมาชิกยาวเกิน 1 หน้า
ws0.page_setup.paperSize = PAPER_SIZE_CODE[paper_size]
ws0.page_setup.orientation = "portrait" if doc == "receipt" else "landscape"   # ไฟล์ใบเสร็จ: ทุกหน้า A4 แนวตั้ง รวมหน้าสรุปรวม
ws0.page_setup.fitToWidth = 1
ws0.page_setup.fitToHeight = 0
ws0.sheet_properties.pageSetUpPr.fitToPage = True
ws0.print_options.horizontalCentered = True
ws0.page_margins.left = ws0.page_margins.right = 0.35

# ── ชีตรายบุคคล — พยายามอัดให้พอดี 1 หน้ากระดาษ/คน ──
CONFIRM_TEXT = "ข้าพเจ้าขอยืนยันว่ารายการและจำนวนเงินดังกล่าวข้างต้นมีความถูกต้องครบถ้วนทุกประการ และได้รับเงินเรียบร้อยแล้ว"

def write_member_sheet(m, label=None):
    global product_order, n_prod, LAST_P, LAST_P_LETTER, LABEL_END_LETTER
    _scale_state["v"] = MEMBER_FONT_SCALE
    saved_geom = (product_order, n_prod, LAST_P, LAST_P_LETTER, LABEL_END_LETTER)
    # ใบเสร็จ A4 แนวตั้ง: แบ่งชนิดงานเป็น 2 ตารางซ้อนกัน (ครึ่งละเท่าๆ กัน) — คอลัมน์น้อยลงครึ่งหนึ่ง ตัวหนังสือพิมพ์ออกมาใหญ่ขึ้น
    # (เจ้าของขอ 9 ธ.ค. 69 — ใบเสร็จนี้ให้ผู้สูงอายุอ่าน) · ตารางที่ 2 เติมคอลัมน์ว่างให้กว้างเท่าตารางที่ 1
    if doc == "receipt":
        k = -(-len(saved_geom[0]) // 2)
        groups = [list(saved_geom[0][:k]), list(saved_geom[0][k:])]
        groups = [g + [None] * (k - len(g)) for g in groups if g]
        n_prod = k
        LAST_P = k + 2
        LAST_P_LETTER = get_column_letter(LAST_P)
        LABEL_END_LETTER = get_column_letter(LAST_P - 1)
    else:
        groups = [list(product_order)]
    live_groups = [g for g in groups if any(r["product_name"] in g for r in m["rows"] if r.get("kind") != "late_ng")] or groups[:1]

    sheet_label = f'{m["member_code"]} {m["member_name"]}' + (f' {label}' if label else '')
    ws = wb.create_sheet(safe_sheet_name(sheet_label, used_names))
    ws.sheet_view.showGridLines = False

    # หัวชีต — ถ้ามี label (ต้นฉบับ/คู่ฉบับ) กันคอลัมน์ขวาสุดไว้เป็นป้ายมุมขวาบน ให้เห็นชัดแยกจากหัวเรื่องหลัก
    # รวม cut-off ไว้บรรทัดเดียวกับชื่อเดือน
    # บรรทัดบนสุด = ชื่อเอกสาร "ใบเสร็จรับเงิน" ตัวใหญ่เด่นชัด (เดิมเป็นชื่อกลุ่มวิสาหกิจ)
    if reprint:
        # กันคอลัมน์ A ไว้เป็นป้าย REPRINT แยกจากหัวเรื่องหลัก (merge เริ่มที่ B แทน A)
        # ตัวใหญ่เกือบเท่าหัวเรื่องหลักให้เห็นชัดจริงๆ — ขยายความกว้างคอลัมน์ A ทีหลัง (หลัง write_pivot_table
        # ซึ่งจะตั้งความกว้างคอลัมน์ A ทับเป็น 13 อีกที) ไม่งั้นตัวหนังสือใหญ่จะถูกคอลัมน์แคบบังคับให้แสดงไม่เต็ม
        ws.merge_cells(f"B1:{LAST_P_LETTER}1")
        cell(ws, "A1", "REPRINT", font=Font(name=FONT, size=FS(F_REPRINT), bold=True, color="DC2626"), align=L)
        cell(ws, "B1", "ใบเสร็จรับเงิน", font=Font(name=FONT, size=FS(F_TITLE), bold=True, color="111827"), align=C)
    else:
        ws.merge_cells(f"A1:{LAST_P_LETTER}1")
        cell(ws, "A1", "ใบเสร็จรับเงิน", font=Font(name=FONT, size=FS(F_TITLE), bold=True, color="111827"), align=C)
    # ชื่อกลุ่มวิสาหกิจย้ายลงมาบรรทัดที่ 2 ต่อกับรอบจ่าย — ยังต้องมีอยู่ในเอกสาร
    # เพราะเป็นชื่อผู้ออกใบเสร็จ (ถ้าตัดทิ้งใบเสร็จจะใช้อ้างอิงไม่ได้)
    # บอกแค่เดือน ไม่ต้องบอกช่วงวันตัดยอด (เจ้าของขอ — สมาชิกดูแล้วงง)
    ws.merge_cells(f"A2:{LAST_P_LETTER}2")
    subtitle = f"{d.get('org_name', '')} — รอบจ่ายค่าแรงเดือน {month_th(d['month'])}"
    # ข้อความยาว -> shrink_to_fit แทน wrap_text กันตกบรรทัด/ถูกตัดท้าย
    # (wrap_text + auto-height ไม่เสถียรกับชีตที่สร้างจาก openpyxl ล้วนตอนแปลง PDF ผ่าน Excel COM)
    cell(ws, "A2", subtitle, font=Font(name=FONT, size=FS(F_SUB), color=GREY),
         align=Alignment(horizontal="center", vertical="center", shrink_to_fit=True))
    ws.row_dimensions[1].height = RH(H_TITLE)
    ws.row_dimensions[2].height = RH(H_SUB)

    ws.merge_cells(f"A3:{LAST_P_LETTER}3")
    cell(ws, "A3", f'{m["member_code"]}   {m["member_name"]}' + (f'  ({m["member_nickname"]})' if m.get("member_nickname") else ''),
         font=Font(name=FONT, size=FS(F_NAME), bold=True, color="111827"), align=LW)
    ws.row_dimensions[3].height = RH(H_NAME)

    ws.merge_cells(f"A4:{LAST_P_LETTER}4")
    cell(ws, "A4", f'ธนาคาร: {m.get("bank_name") or "-"}   เลขบัญชี: {m.get("bank_account") or "-"}',
         font=Font(name=FONT, size=FS(F_BANK), color=GREY), align=L)
    ws.row_dimensions[4].height = RH(H_BANK)
    ws.row_dimensions[5].height = RH(H_GAP)  # ช่องไฟก่อนตาราง (ตั้งความสูงไว้ให้โมเดลคำนวณหน้าตรงกับของจริง)

    row = 6
    # NG แจ้งภายหลัง (kind=late_ng) ไม่อยู่ในตาราง — แสดงเป็นบรรทัดหักแยกด้านล่าง
    late_rows = [r for r in m["rows"] if r.get("kind") == "late_ng"]
    net_formula_parts = []
    for gi, g in enumerate(live_groups):
        product_order = g
        if gi:
            ws.row_dimensions[row].height = RH(H_GAP * 2)   # ช่องไฟคั่นระหว่าง 2 ตาราง
            row += 1
        g_rows = [r for r in m["rows"] if r.get("kind") != "late_ng" and (len(live_groups) == 1 or r["product_name"] in g)]
        row, _col_totals, _wage_total, wage_total_ref = write_pivot_table(ws, row, g_rows)
        net_formula_parts.append(wage_total_ref)
    # รายการหักทุกชนิด (งานแก้ไข · งานไม่ได้ตัดที่โรงงานแจ้ง · ค่าปรับ NG) ไม่แสดงในใบเสร็จ (เจ้าของขอ 21 พ.ย. 69)
    # ย้ายไปอยู่ใน "ใบแจ้งหักเงินค่าแรง" แยกอีกหน้า (write_deduction_sheet) — ใบเสร็จจบที่ค่าแรงเต็มของงานที่ตัด
    # "ค่าแรงรอบนี้" = ค่าแรงตามตารางด้านบน (ก่อนหักรายการใดๆ) ปัดขึ้นเต็มบาท

    ws.merge_cells(f"A{row}:{LABEL_END_LETTER}{row}")
    cell(ws, f"A{row}", "ค่าแรงรอบนี้", font=Font(name=FONT, size=FS(F_NET), bold=True, color="FFFFFF"), fill=GREEN, align=R, border=box)
    # ปัดขึ้นเต็มบาทเหมือนสูตรฝั่งระบบ (Math.ceil) — ใช้ ROUNDUP แทน (ค่าแรงเป็นบวกเสมอ ผลเหมือนกัน)
    net_formula = f"=ROUNDUP({'+'.join(net_formula_parts)},0)"
    cell(ws, f"{LAST_P_LETTER}{row}", net_formula, font=Font(name=FONT, size=FS(F_NUM), bold=True, color="FFFFFF"), fill=GREEN, align=R, fmt=MONEY, border=box)
    ws.row_dimensions[row].height = RH(H_NET)
    row += 1

    # ── งานยกไปรอบถัดไป = แถวท้ายตาราง 1 แถวต่อวันที่เบิก (สีส้มอ่อน แยกจากยอดที่จ่าย) ──
    #   งานที่เบิกในรอบนี้ (ก่อนรอบรับ-ส่งสุดท้ายของเดือน) แต่คืนหลังวันตัดยอด → ค่าแรงไปจ่ายรอบถัดไป
    #   แสดงแค่จำนวนชิ้นแต่ละชนิด (ไม่แสดงเงิน) + เหตุผลในช่องขวาสุด · ป้าย "ยกไป ต.ค." อยู่นอกตารางด้านซ้าย
    #   * ที่วันที่เบิก = งานเบิกก่อนรอบนี้ ที่คืนหลังวันตัดยอดรอบก่อน จึงได้ค่าแรงรอบนี้
    TH_SHORT = ["", "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."]
    notes = []
    carry_rows = None
    co = m.get("carry_out") or []
    if co:
        AMBER_BG = "FEF3C7"
        nxt = max(e["pay_cycle"] for e in co)
        by_date = {}
        ret_by_date = {}
        for e in co:
            q = by_date.setdefault(e["issued_at"], {})
            q[e["product_name"]] = q.get(e["product_name"], 0) + float(e["qty"])
            ret_by_date.setdefault(e["issued_at"], set()).update(e.get("returned") or [])
        def dm(iso):
            y, mo, dd = str(iso)[:10].split("-")
            return f"{int(dd)}/{int(mo)}"
        fnt = Font(name=FONT, size=FS(F_NUM), bold=True, color=AMBER)
        first_carry = row
        for g in live_groups:
          product_order = g
          for dt in sorted(by_date):
            if not any(by_date[dt].get(n, 0) for n in g if n):
                continue
            cell(ws, f"A{row}", date_th_short(dt), font=Font(name=FONT, size=FS(F_DATE), bold=True, color=AMBER), fill=AMBER_BG, align=C, border=box)
            # เหตุผลบรรทัดเดียว: รวมช่องชนิดงานที่ว่างต่อท้ายแถว (ไม่มีงานยกไป) เข้ากับช่องขวาสุด
            # ถ้าชนิดสุดท้ายมีงานยกไป (ไม่มีช่องว่างให้รวม) ใส่ในช่องขวาสุดช่องเดียว (ย่อตัวอักษร)
            last_used = max([ci for ci, n in enumerate(product_order, start=2) if by_date[dt].get(n, 0)] or [1])
            reason_from = last_used + 1
            for ci, n in enumerate(product_order, start=2):
                if ci >= reason_from: continue
                cell(ws, f"{get_column_letter(ci)}{row}", by_date[dt].get(n, 0), font=fnt, fill=AMBER_BG, align=R, border=box, fmt=NUM_Z)
            one_line = reason_from < LAST_P
            if one_line:
                for ci in range(reason_from, LAST_P + 1):
                    cell(ws, f"{get_column_letter(ci)}{row}", None, fill=AMBER_BG, border=box)
                ws.merge_cells(f"{get_column_letter(reason_from)}{row}:{LAST_P_LETTER}{row}")
            # เหตุผล + (วันที่คืนจริง) บรรทัดเดียวเสมอ — ยาวเกินช่องให้ย่อตัวอักษรเอง ไม่ตัดบรรทัด
            rets = sorted(ret_by_date.get(dt) or [])
            reason = "คืนหลังวันตัดยอด" + (f" (คืน {', '.join(dm(x) for x in rets)})" if rets else "")
            cell(ws, f"{get_column_letter(reason_from)}{row}", reason,
                 font=Font(name=FONT, size=FS(F_DATA if one_line else F_NOTE), bold=True, color=AMBER), fill=AMBER_BG,
                 align=Alignment(horizontal="center", vertical="center", shrink_to_fit=True), border=box)
            ws.row_dimensions[row].height = RH(H_DATA)
            row += 1
        carry_rows = None if row == first_carry else (first_carry, row - 1, f"ยกไป {TH_SHORT[int(nxt[5:7])]}")
    if any(r.get("carried_in") and r.get("kind") != "late_ng" for r in m["rows"]):
        notes.append("* งานเบิกก่อนรอบนี้ ที่คืนหลังวันตัดยอดของรอบก่อน จึงได้ค่าแรงในรอบนี้")
    for t in notes:
        ws.merge_cells(f"A{row}:{LAST_P_LETTER}{row}")
        cell(ws, f"A{row}", t, font=Font(name=FONT, size=FS(F_NOTE), color=AMBER),
             align=Alignment(horizontal="left", vertical="center", shrink_to_fit=True))
        ws.row_dimensions[row].height = RH(H_NOTE)
        row += 1

    # ── ช่องเซ็นรับเงิน (ระยะห่างกระชับ กันเนื้อหาล้นไปหน้าถัดไปตอนมีหลายแถว) ──
    # ข้อความยืนยันชิดขวา แต่หยุดก่อนคอลัมน์สุดท้าย 1 ช่อง — เลื่อนทั้งบรรทัดมาทางซ้าย
    # ให้คำว่า "ข้าพเจ้า" เริ่มราวๆ กึ่งกลางหน้ากระดาษ (เดิมเริ่มเลยกึ่งกลางไปทางขวา)
    ws.merge_cells(f"A{row}:{LABEL_END_LETTER}{row}")
    cell(ws, f"A{row}", CONFIRM_TEXT, font=Font(name=FONT, size=FS(F_CONFIRM), italic=True, color="111827"),
         align=Alignment(horizontal="right", vertical="center", shrink_to_fit=True))
    ws.row_dimensions[row].height = RH(H_CONFIRM)
    row += 1
    ws.row_dimensions[row].height = RH(H_SIGNGAP)  # ที่ว่างไว้เซ็นชื่อจริง
    row += 1
    # เดิม "ลงชื่อ"/"วันที่" ชิดขวาแยกกัน (ตามความยาวข้อความ) ทำให้บรรทัดวันที่ดูเบ้ไปทางขวามากกว่า
    # บรรทัดลงชื่อ — เปลี่ยนมา merge แค่ครึ่งขวาของแถว แล้วจัดกึ่งกลาง "ภายในครึ่งขวา" เดียวกันทั้งสองบรรทัด
    # ผลคือยังอยู่ชิดฝั่งขวาของหน้าเหมือนเดิม แต่สองบรรทัดจะอยู่กึ่งกลางตรงกันพอดี ไม่เบ้
    half_col = get_column_letter(max(2, LAST_P // 2))
    ws.merge_cells(f"{half_col}{row}:{LAST_P_LETTER}{row}")
    cell(ws, f"{half_col}{row}", "ลงชื่อ .......................................................... ผู้รับเงิน",
         font=Font(name=FONT, size=FS(F_SIGN)), align=C)
    ws.row_dimensions[row].height = RH(H_SIGN)
    row += 1
    ws.row_dimensions[row].height = RH(H_SIGSPACE)  # บรรทัดว่างคั่นก่อนถึงวันที่ (นับรวมในโมเดลหน้ากระดาษแล้ว)
    row += 1
    ws.merge_cells(f"{half_col}{row}:{LAST_P_LETTER}{row}")
    cell(ws, f"{half_col}{row}", "วันที่ ............ / ............ / ............",
         font=Font(name=FONT, size=FS(F_SIGN)), align=C)
    ws.row_dimensions[row].height = RH(H_DATEROW)
    row += 1

    ws.print_area = f"A1:{LAST_P_LETTER}{row}"
    ws.page_setup.paperSize = PAPER_SIZE_CODE[paper_size]
    if doc != "all" or paper_size != "A5":   # ใบเสร็จ A4 แนวตั้งเสมอ (คอลัมน์เยอะก็ย่อตามความกว้าง)
        ws.page_setup.orientation = "portrait"
    else:
        ws.page_setup.orientation = "landscape"
    # fitToHeight=0 (ไม่จำกัดจำนวนหน้าตามความสูง) — บังคับให้ scale คำนวณจาก "ความกว้าง" เพียงอย่างเดียว
    # เสมอ ไม่ว่าคนนั้นจะมีกี่แถว/กี่วัน กันปัญหาคนที่มีข้อมูลน้อย (แถวสั้น) โดน scale ขยายเกินจนล้นขอบขวา
    # (คนที่มีข้อมูลเยอะจะขึ้นหน้าที่ 2 ต่อแทน ด้วยขนาดตัวหนังสือเท่ากันทุกคน ไม่บีบเล็กลงเป็นพิเศษ)
    ws.page_setup.fitToWidth = 1
    # fitToHeight=1 เป็นตัวกันพลาดชั้นสุดท้าย: ขนาดฟอนต์คำนวณมาให้พอดี 1 หน้าอยู่แล้ว (scale_for_member)
    # ถ้าคลาดไปนิดหน่อย Excel จะย่อให้เองแทนที่จะดันบรรทัดลงชื่อ/วันที่หลุดไปหน้า 2
    ws.page_setup.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_options.horizontalCentered = True
    ws.print_options.verticalCentered = False
    ws.page_margins.left = ws.page_margins.right = 0.25
    ws.page_margins.top = ws.page_margins.bottom = 0.4
    if carry_rows:
        add_left_label(ws, row, *carry_rows)
    if doc == "receipt":
        stretch_to_page(ws)
    product_order, n_prod, LAST_P, LAST_P_LETTER, LABEL_END_LETTER = saved_geom   # คืนค่ากลับ (ชีตถัดไปใช้ชุดเต็ม)

def stretch_to_page(ws):
    """ใบเสร็จ A4 แนวตั้ง: ขยายความสูงแถวให้ตารางเต็มหน้า (เดิมกว้างเต็มหน้าแต่สูงแค่ครึ่งบน)
    ตัวแปลงย่อตามความกว้างก่อน -> หาความสูงที่เหลือแล้วคูณความสูงทุกแถวด้วยตัวคูณเท่ากัน (ฟอนต์ไม่เปลี่ยน)"""
    width_pt = sum((ws.column_dimensions[get_column_letter(c)].width or 8.43) * 7.22
                   for c in range(1, ws.max_column + 1)
                   if not ws.column_dimensions[get_column_letter(c)].hidden)
    fit = min(1.0, (595.3 - 2 * 0.25 * 72) / width_pt)
    avail = (841.9 - 2 * 0.4 * 72) / fit                      # ความสูงที่ใช้ได้ (หน่วยก่อนย่อ)
    last = ws.max_row   # ชีตมีแต่แถวของใบเสร็จนี้ (print_area คืนค่าต่างกันตามเวอร์ชัน openpyxl จึงไม่ใช้)
    total = sum((ws.row_dimensions[r].height or 15) for r in range(1, last + 1))
    k = min(1.9, avail / total * 0.95)                         # เผื่อ 5% กันล้นไปหน้า 2 · เพดาน 1.9 เท่า กันแถวโปร่งเกิน
    if k <= 1.02:
        return
    for r in range(1, last + 1):
        ws.row_dimensions[r].height = round((ws.row_dimensions[r].height or 15) * k, 1)

def _dm(iso):
    y, mo, dd = str(iso)[:10].split("-"); return f"{int(dd)}/{int(mo)}"

def deduction_items(m):
    """รายการหักเงินทั้งหมด -> [(หัวข้อ, รายละเอียด, บาท, อัตรา/เส้น)] เรียง: งานแก้ไข · งานไม่ได้ตัด · ค่าปรับ NG (ไม่รวมตักเตือน)"""
    out = []
    # งานแก้ไข: หักค่าแรง X% — 1 บรรทัดต่อ วันที่เบิก+ชนิดงาน พร้อมเหตุผล
    rw = {}
    for r in m["rows"]:
        q = float(r.get("rework_qty") or 0)
        if q <= 0 or REWORK_PCT <= 0: continue
        k = (str(r["issued_at"])[:10], r["product_name"])
        e = rw.setdefault(k, {"qty": 0.0, "amt": 0.0, "ret": set(), "why": []})
        e["qty"] += q; e["amt"] += rework_deduct(r); e["ret"].add(str(r["returned_at"])[:10])
        why = (r.get("notes") or r.get("ng_note") or "").strip()
        if why and why not in e["why"]: e["why"].append(why)
    for (dt, pname), e in sorted(rw.items()):
        lbl = (product_label.get(pname) or short_label(pname)).replace("\n", " ")
        why = " · ".join(e["why"]) or "งานต้องนำกลับมาแก้ไขก่อนส่งโรงงาน"
        out.append((f"งานแก้ไข ({REWORK_PCT * 100:g}%)",
                    f"งานเบิก {_dm(dt)} · {lbl} {e['qty']:,.0f} เส้น (คืน {', '.join(_dm(x) for x in sorted(e['ret']))}) — {why}",
                    e["amt"], e["amt"] / e["qty"]))
    # งานที่คืนมาแบบยังไม่ได้ตัด (รับคืนปกติ) — ใบเสร็จนับเต็มยอดเบิก จึงหักค่าแรงส่วนนี้ที่นี่ (ไม่จ่ายเงิน)
    for r in sorted([x for x in m["rows"] if x.get("kind") != "late_ng" and float(x.get("uncut_qty") or 0) > 0],
                    key=lambda x: (str(x["issued_at"]), x["product_name"])):
        uq = float(r["uncut_qty"]); amt = uncut_wage(r)
        if amt <= 0: continue
        lbl = (product_label.get(r["product_name"]) or short_label(r["product_name"])).replace("\n", " ")
        out.append(("งานไม่ได้ตัด", f"งานเบิก {_dm(r['issued_at'])} · {lbl} {uq:,.0f} เส้น (คืน {_dm(r['returned_at'])}) · ไม่จ่ายค่าแรง",
                    amt, float(r.get("wage_per_unit") or 0)))
    # งานไม่ได้ตัดที่โรงงานแจ้งภายหลัง — หักค่าแรงที่จ่ายไปแล้วคืน
    for r in sorted([x for x in m["rows"] if x.get("kind") == "late_ng"], key=lambda x: (str(x["issued_at"]), x["product_name"])):
        uq = float(r.get("uncut_qty") or 0); amt = -float(r.get("wage") or 0)
        if uq <= 0 or amt <= 0: continue
        lbl = (product_label.get(r["product_name"]) or short_label(r["product_name"])).replace("\n", " ")
        why = (r.get("ng_note") or "").strip()
        out.append(("งานไม่ได้ตัด", f"โรงงานแจ้ง {_dm(r['returned_at'])} · งานเบิก {_dm(r['issued_at'])} · {lbl} {uq:,.0f} เส้น — หักค่าแรงคืน" + (f" · {why}" if why else ""), amt, amt / uq))
    # ค่าปรับ NG
    for ln in (m.get("deductions") or []):
        amt = float(ln.get("amount") or 0)
        if ln.get("note") == "warn" or amt <= 0:
            continue
        title = (ln.get("title") or "").strip()
        detail = (ln.get("detail") or "").strip()
        if title and " · " in title:
            head, rest = title.split(" · ", 1)
            detail = f"{rest} · {detail}" if detail else rest
        elif title:
            head = title
        else:
            head, detail = "ค่าปรับ NG", (ln.get("label") or "").strip()
        mm = re.search(r"(?:ปรับ|ไม่จ่ายค่าแรง)\s*([\d,.]+)\s*เส้น\s*×\s*([\d,.]+)\s*บาท", detail)
        rate = float(mm.group(2).replace(",", "")) if mm else None
        out.append((head.replace("NG ที่โรงงานแจ้ง ", "NG โรงงานแจ้ง "), detail, amt, rate))
    if "deductions" not in m and m.get("ng_excess_qty") and m.get("ng_deduction"):
        rate = float(d.get("ng_penalty_rate", 20) or 0)
        out.append(("NG เกินเกณฑ์", f'{float(m["ng_excess_qty"]):g} เส้น', float(m["ng_deduction"]), rate))
    return out

def warning_items(m):
    """NG ที่ตักเตือน (ไม่หักเงิน) -> [(หัวข้อ, รายละเอียด, ครั้งต่อไปปรับ)] — ครั้งต่อไป = อัตราของครั้งถัดไปจากหน้าตั้งค่า"""
    rates = d.get("ng_rates") or {}
    out = []
    for ln in (m.get("deductions") or []):
        if ln.get("note") != "warn":
            continue
        title = (ln.get("title") or "").strip()
        detail = (ln.get("detail") or ln.get("label") or "").strip()
        for junk in (" — ตักเตือน (ไม่หักเงิน)", "— ตักเตือน (ไม่หักเงิน)", " ตักเตือน (ไม่หักเงิน)"):
            detail = detail.replace(junk, "")
        if title and " · " in title:
            head, rest = title.split(" · ", 1)
            detail = f"{rest} · {detail}" if detail else rest
        else:
            head = title or "NG ตักเตือน"
        late = "โรงงานแจ้ง" in title
        strike = int(ln.get("strike") or 1)
        nxt = float((rates.get("late2") if late else (rates.get("group2") if strike <= 1 else rates.get("group3"))) or 0)
        out.append((head, detail.strip(" ·"), f"ปรับเส้นละ {nxt:g} บาท" if nxt > 0 else "ตักเตือนอีกครั้ง"))
    return out

def write_deduction_sheet(m):
    items = deduction_items(m)
    warns = warning_items(m)
    if not items and not warns:
        return
    warn_only = not items   # ตักเตือนอย่างเดียว -> "ใบแจ้งเตือนงาน NG" (ไม่มีกล่องเงิน)
    pen = sum(it[2] for it in items)   # หักรวมทุกรายการ (งานแก้ไข + ไม่ได้ตัด + ค่าปรับ NG)
    _scale_state["v"] = 1.0
    SL = 1.3   # ใบหักเงิน/ใบเตือน ตัวหนังสือ + ความสูงแถว ใหญ่ขึ้น 30% (เจ้าของขอ 21 พ.ย. 69)
    ws = wb.create_sheet(safe_sheet_name(f'{m["member_code"]} {"ใบเตือน" if warn_only else "ใบหักเงิน"}', used_names))
    ws.sheet_view.showGridLines = False
    SLIP_W = (18, 46, 11, 15)   # รายการ · รายละเอียด · บาท/เส้น · หักเงิน — รวม 90 พิมพ์จริงกว้าง ~515pt พอดี A4 แนวตั้ง
    for col, w in zip("ABCD", SLIP_W):
        ws.column_dimensions[col].width = w
    net = float(m["total_wage"])
    # ยอดเดียวกับ "ค่าแรงรอบนี้" ในใบเสร็จ = ค่าแรงเต็มตามตาราง (งานที่ไม่ใช่ late_ng · รวมงานไม่ได้ตัด · ก่อนหักงานแก้ไข) ปัดขึ้นเต็มบาท
    gross_receipt = receipt_gross(m)
    # หักรวม = ค่าแรงตามใบเสร็จ − ค่าแรงที่ได้รับจริง (สรุปลบกันได้พอดี) · ส่วนต่างจากผลรวมรายการ = ปัดเศษเป็นบาทเต็ม (ปกติ 0)
    total_cut = gross_receipt - net
    rounding = total_cut - pen
    name = f'{m["member_code"]}   {m["member_name"]}' + (f'  ({m["member_nickname"]})' if m.get("member_nickname") else '')
    thin_b = Side(style="thin", color="CBD5E1")
    line_box = Border(bottom=thin_b)
    RED_BG, GREEN_BG, SOFT = "FEF2F2", "ECFDF5", "F8FAFC"
    AMB, AMB_BG, AMB_HEAD = "B45309", "FFFBEB", "F59E0B"

    # ข้อความรายละเอียดแบบสั้น (หัวแถวบอกว่าเป็น NG อยู่แล้ว) — 1 รายการ = 1 บรรทัด อ่านง่าย ไม่กินที่
    def short(t):
        t = t.replace("NG สมาชิก ", "")
        t = re.sub(r"\s*—\s*ปรับ\s*[\d,.]+\s*เส้น\s*×\s*[\d,.]+\s*บาท", "", t)
        t = re.sub(r"\s*—\s*ไม่จ่ายค่าแรง\s*[\d,.]+\s*เส้น\s*×\s*[\d,.]+\s*บาท", " · ไม่จ่ายค่าแรง", t)
        return t.strip(" ·")
    ONE = lambda h: Alignment(horizontal=h, vertical="center", shrink_to_fit=True)

    def warn_block(row):
        # กล่องแจ้งเตือน (ไม่หักเงิน): หัวสีเหลือง + รายการ — ไม่เขียน "ถ้าเกิดอีกครั้ง" (เจ้าของขอ 21 พ.ย. 69) รายละเอียดกินช่อง B:D
        for col, txt, al in (("A", "แจ้งเตือน", "center"), ("B", "รายละเอียด (ไม่หักเงิน)", "left")):
            cell(ws, f"{col}{row}", txt, font=Font(name=FONT, size=11 * SL, bold=True, color="FFFFFF"), fill=AMB_HEAD, align=ONE(al), border=box)
        ws.merge_cells(f"B{row}:D{row}"); ws[f"C{row}"].border = ws[f"D{row}"].border = box
        ws.row_dimensions[row].height = 22; row += 1
        for head, detail, _nxt in warns:
            cell(ws, f"A{row}", head, font=Font(name=FONT, size=11.5 * SL, bold=True, color=AMB), fill=AMB_BG, align=ONE("center"), border=box)
            cell(ws, f"B{row}", short(detail), font=Font(name=FONT, size=11.5 * SL, color="111827"), fill=AMB_BG, align=ONE("left"), border=box)
            ws.merge_cells(f"B{row}:D{row}"); ws[f"C{row}"].border = ws[f"D{row}"].border = box
            ws.row_dimensions[row].height = 22; row += 1
        return row

    # ── แบ่งครึ่งหน้ากระดาษบน/ล่างเท่ากัน: แต่ละส่วนสูง = ครึ่งหนึ่งของพื้นที่พิมพ์ (หลังย่อให้พอดีความกว้าง)
    #    ลายเซ็นอยู่ท้ายส่วนของตัวเองเสมอ (ช่องว่างยืดหยุ่นคั่นก่อนลายเซ็น) · รอยตัดอยู่กึ่งกลางหน้าพอดี
    #    รายการเยอะจนเกินครึ่งหน้า -> ทั้งหน้าถูกย่อเท่ากัน (2 ส่วนยังเท่ากัน รอยตัดยังอยู่กลาง)
    # ใบหักเงิน = A5 แนวนอน: 1 ส่วน (สำหรับสมาชิก / สำหรับกลุ่ม) ต่อ 1 หน้า คั่นด้วย page break (ไม่ต้องตัด)
    PAGE_PT = (595.3, 419.5)
    MARGIN_LR, MARGIN_TB = 0.5 * 72, 0.4 * 72
    # ความกว้างจริงตอนพิมพ์: LibreOffice (เครื่อง production) 1 หน่วยคอลัมน์ ≈ 7.22pt (วัดจาก PDF จริง) — กว้างกว่า Excel
    # คิดครึ่งหน้าจากค่านี้ ให้ความสูงพอดีกับการย่อตามความกว้าง -> เต็มหน้าบน-ล่าง รอยตัดอยู่กลางหน้าพอดี
    # (Excel บนเครื่อง local ย่อน้อยกว่า จึงถูกจำกัดด้วยความสูงแทน ผลเหมือนกัน: 2 ส่วนเท่ากัน รอยตัดกลางหน้า)
    col_pt = sum(SLIP_W) * 7.22
    fit = min(1.0, (PAGE_PT[0] - 2 * MARGIN_LR) / col_pt)
    HALF = (PAGE_PT[1] - 2 * MARGIN_TB) / fit * 0.985   # เผื่อ 1.5% กันล้นเป็น 2 หน้า

    def sign_off(row, start, reserve):
        # ลายเซ็นอยู่ใต้ตารางเลย (เว้นระยะคงที่) — ช่องว่างยืดหยุ่นย้ายไปอยู่หลังลายเซ็น ส่วนนี้ยังสูงครบครึ่งหน้า รอยตัดยังอยู่กลางหน้า
        ws.row_dimensions[row].height = 34; row += 1
        ws.merge_cells(f"A{row}:D{row}")
        cell(ws, f"A{row}", "ลงชื่อ ....................................................... ผู้รับทราบ (สมาชิก)        วันที่ ......... / ......... / .........",
             font=Font(name=FONT, size=12 * SL, color="111827"), align=ONE("center"))
        ws.row_dimensions[row].height = 28; row += 1
        used = sum((ws.row_dimensions[r].height or 15) for r in range(start, row))
        ws.row_dimensions[row].height = max(4, HALF - used - reserve); row += 1
        return row

    def part(row, who, reserve=0):
        start = row
        # หัวเอกสาร + ป้ายสำเนา
        ws.merge_cells(f"A{row}:C{row}")
        cell(ws, f"A{row}", "ใบแจ้งเตือนงาน NG" if warn_only else "ใบแจ้งหักเงินค่าแรง",
             font=Font(name=FONT, size=20 * SL, bold=True, color=AMB if warn_only else "111827"), align=L)
        cell(ws, f"D{row}", who, font=Font(name=FONT, size=11 * SL, bold=True, color=AMB if warn_only else NAVY),
             fill="FEF3C7" if warn_only else "E0E7FF", align=ONE("center"))
        ws.row_dimensions[row].height = 34; row += 1
        ws.merge_cells(f"A{row}:D{row}")
        cell(ws, f"A{row}", f"{d.get('org_name', '')} — รอบจ่ายค่าแรงเดือน {month_th(d['month'])}",
             font=Font(name=FONT, size=10 * SL, color=GREY), align=ONE("left"))
        ws.row_dimensions[row].height = 18; row += 1
        ws.merge_cells(f"A{row}:D{row}")
        cell(ws, f"A{row}", name, font=Font(name=FONT, size=15 * SL, bold=True, color="111827"), align=ONE("left"), border=line_box)
        for c in ("B", "C", "D"): ws[f"{c}{row}"].border = line_box
        ws.row_dimensions[row].height = 27; row += 1
        ws.row_dimensions[row].height = 5; row += 1

        if warn_only:
            ws.merge_cells(f"A{row}:D{row}")
            cell(ws, f"A{row}", "รอบนี้ไม่หักเงิน — แจ้งเตือนให้ระวังงาน NG",
                 font=Font(name=FONT, size=13 * SL, bold=True, color=AMB), fill=AMB_BG, align=ONE("left"))
            ws.row_dimensions[row].height = 28; row += 1
            ws.row_dimensions[row].height = 6; row += 1
            row = warn_block(row)
            return sign_off(row, start, reserve)

        # สรุปยอด 3 บรรทัด: ค่าแรงตามใบเสร็จ − หัก = ได้รับจริง
        def money_row(label, val, *, color="111827", fill=None, bold=False, size=13 * SL, h=24):
            nonlocal row
            ws.merge_cells(f"A{row}:C{row}")
            cell(ws, f"A{row}", label, font=Font(name=FONT, size=size, bold=bold, color=color), fill=fill, align=ONE("left"))
            cell(ws, f"D{row}", val, font=Font(name=FONT, size=size, bold=bold, color=color), fill=fill, align=R, fmt=MONEY)
            ws.row_dimensions[row].height = h; row += 1
        money_row("ค่าแรงรอบนี้ (ตามใบเสร็จรับเงิน)", gross_receipt, fill=SOFT)
        money_row("หัก รายการตามรายละเอียดด้านล่าง", -total_cut, color=RED, fill=RED_BG, bold=True)
        money_row("ค่าแรงที่ได้รับจริง", net, color="FFFFFF", fill=GREEN, bold=True, size=15 * SL, h=28)
        ws.row_dimensions[row].height = 6; row += 1
        if warns:   # ตักเตือน (ครั้งแรก) ก่อน แล้วค่อยรายการที่หักเงินจริง — อ่านตามลำดับเหตุการณ์
            row = warn_block(row)
            ws.row_dimensions[row].height = 6; row += 1

        # รายละเอียดรายการหัก — 1 รายการ = 1 บรรทัด
        for col, txt, al in (("A", "รายการ", "center"), ("B", "รายละเอียด", "left"), ("C", "บาท/เส้น", "center"), ("D", "หักเงิน (บาท)", "right")):
            cell(ws, f"{col}{row}", txt, font=Font(name=FONT, size=11 * SL, bold=True, color="FFFFFF"), fill=NAVY, align=ONE(al), border=box)
        ws.row_dimensions[row].height = 22; row += 1
        for head, detail, amt, rate in items:
            cell(ws, f"A{row}", head, font=Font(name=FONT, size=11.5 * SL, bold=True, color=RED), align=ONE("center"), border=box)
            cell(ws, f"B{row}", short(detail), font=Font(name=FONT, size=11.5 * SL, color="111827"), align=ONE("left"), border=box)
            cell(ws, f"C{row}", rate if rate else None, font=Font(name=FONT, size=11.5 * SL, color="111827"), align=ONE("center"),
                 fmt="#,##0.00##", border=box)
            cell(ws, f"D{row}", -amt, font=Font(name=FONT, size=12 * SL, bold=True, color=RED), align=R, fmt=MONEY, border=box)
            ws.row_dimensions[row].height = 22; row += 1
        if abs(rounding) >= 0.005:   # เศษสตางค์จากการปัดค่าแรงสุทธิเป็นบาทเต็ม (ตัวเล็กสีเทา)
            cell(ws, f"A{row}", "ปัดเศษ", font=Font(name=FONT, size=10 * SL, color=GREY), align=ONE("center"), border=box)
            cell(ws, f"B{row}", "ปัดยอดที่ได้รับขึ้นเป็นบาทเต็ม (คืนเศษสตางค์ให้)" if rounding < 0 else "ปัดยอดที่ได้รับเป็นบาทเต็ม",
                 font=Font(name=FONT, size=10 * SL, color=GREY), align=ONE("left"), border=box)
            ws[f"C{row}"].border = box
            cell(ws, f"D{row}", -rounding, font=Font(name=FONT, size=10 * SL, color=GREY), align=R, fmt=MONEY, border=box)
            ws.row_dimensions[row].height = 19; row += 1
        ws.merge_cells(f"A{row}:C{row}")
        cell(ws, f"A{row}", "รวมหักเงิน", font=Font(name=FONT, size=12 * SL, bold=True, color=RED), fill=RED_BG, align=R, border=box)
        ws[f"B{row}"].border = ws[f"C{row}"].border = box
        cell(ws, f"D{row}", -total_cut, font=Font(name=FONT, size=12 * SL, bold=True, color=RED), fill=RED_BG, align=R, fmt=MONEY, border=box)
        ws.row_dimensions[row].height = 24; row += 1

        # รับทราบ (ท้ายครึ่งหน้า)
        return sign_off(row, start, reserve)

    row = part(1, "สำหรับสมาชิก")   # ใบเดียวต่อคน (เจ้าของสั่ง 9 ธ.ค. 69 — ไม่ต้องทำฉบับของกลุ่ม)

    ws.print_area = f"A1:D{row - 1}"
    ws.page_setup.paperSize = PAPER_SIZE_CODE["A5"]
    ws.page_setup.orientation = "landscape"
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.print_options.horizontalCentered = True
    ws.page_margins.left = ws.page_margins.right = 0.5
    ws.page_margins.top = ws.page_margins.bottom = 0.4
    ws.page_margins.header = ws.page_margins.footer = 0.2

# ป้าย "ยกไป ต.ค." นอกตารางด้านซ้าย: เลื่อนทั้งชีตไปขวา 1 คอลัมน์ (เฉพาะคนที่มีงานยกไป) แล้วใส่ป้ายในคอลัมน์ A
# insert_cols ไม่ขยับ merge/สูตร/ความกว้างคอลัมน์ให้ — ทำเองทั้งหมด
def add_left_label(ws, last_row, r1, r2, text):
    merges = [rng.coord for rng in ws.merged_cells.ranges]
    for mc in merges:
        ws.unmerge_cells(mc)
    dims = {}
    for letter, dim in list(ws.column_dimensions.items()):
        dims[column_index_from_string(letter)] = (dim.width, dim.hidden)
    ws.insert_cols(1)
    for row_cells in ws.iter_rows():
        for c in row_cells:
            if isinstance(c.value, str) and c.value.startswith("="):
                origin = f"{get_column_letter(c.column - 1)}{c.row}"
                c.value = Translator(c.value, origin=origin).translate_formula(c.coordinate)
    for mc in merges:
        rng = CellRange(mc); rng.shift(col_shift=1)
        ws.merge_cells(rng.coord)
    for idx in sorted(dims, reverse=True):
        w, h = dims[idx]
        nd = ws.column_dimensions[get_column_letter(idx + 1)]
        if w: nd.width = w
        nd.hidden = h
    ws.column_dimensions["A"].width = 15
    ws.column_dimensions["A"].hidden = False
    if r2 > r1:
        ws.merge_cells(f"A{r1}:A{r2}")
    cell(ws, f"A{r1}", text, font=Font(name=FONT, size=FS(F_LABEL), bold=True, color=AMBER),
         align=Alignment(horizontal="right", vertical="center", shrink_to_fit=True))
    # คอลัมน์ป้ายด้านซ้ายทำให้ตารางเยื้องขวาตอนจัดกึ่งกลางหน้า → ใส่คอลัมน์ว่างกว้างเท่ากันด้านขวาให้สมดุล
    # (คอลัมน์ซ่อนที่คั่นอยู่ไม่กินที่บนกระดาษ) — ตารางจึงอยู่กึ่งกลางหน้าพอดี
    pad = get_column_letter(LAST_P + 2 + n_prod)
    ws.column_dimensions[pad].width = ws.column_dimensions["A"].width
    ws.column_dimensions[pad].hidden = False
    ws.print_area = f"A1:{pad}{last_row}"

for m in d["members"]:
    if doc != "deduction":
        if duplicate_for_pdf:
            write_member_sheet(m, label="ต้นฉบับ")
            if include_copy:
                write_member_sheet(m, label="คู่ฉบับ")
        else:
            write_member_sheet(m)
    if doc != "receipt":
        write_deduction_sheet(m)   # ใบแจ้งหักเงิน (เฉพาะคนที่ถูกหักค่าปรับ) ต่อท้ายใบเสร็จของคนนั้น

if black_and_white:
    def to_gray6(argb):
        hexpart = (argb or "000000")[-6:]
        try:
            r, g, b = int(hexpart[0:2], 16), int(hexpart[2:4], 16), int(hexpart[4:6], 16)
        except ValueError:
            return hexpart
        lum = round(0.299 * r + 0.587 * g + 0.114 * b)
        return f"{lum:02X}{lum:02X}{lum:02X}"

    for wsx in wb.worksheets:
        for row_cells in wsx.iter_rows():
            for c in row_cells:
                f = c.font
                if f and f.color is not None and isinstance(getattr(f.color, "rgb", None), str):
                    c.font = Font(name=f.name, size=f.size, bold=f.bold, italic=f.italic,
                                  underline=f.underline, strike=f.strike, color=to_gray6(f.color.rgb))
                fl = c.fill
                if fl and fl.patternType == "solid" and isinstance(getattr(fl.fgColor, "rgb", None), str):
                    c.fill = PatternFill("solid", fgColor=to_gray6(fl.fgColor.rgb))

if doc == "deduction":
    wb.remove(ws0)   # ไฟล์ใบหักเงินไม่มีชีตสรุปรวม
    if not wb.worksheets:
        print("EMPTY")
        sys.exit(3)   # เดือนนี้ไม่มีใครถูกหัก/เตือน
wb.save(out)
print(out)
