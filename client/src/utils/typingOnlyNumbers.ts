// ช่องตัวเลขทุกช่องให้เปลี่ยนค่าได้ด้วยการพิมพ์อย่างเดียว (คู่กับ CSS ซ่อนลูกศรใน index.css)
// ติดตั้งครั้งเดียวที่ระดับ document จึงครอบคลุมทุกหน้า รวมช่องที่เพิ่มใหม่ภายหลัง
const isNumberInput = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'number';

export function typingOnlyNumbers() {
  // ลูกกลิ้งเมาส์/แทร็กแพดบนช่องที่กำลังพิมพ์ จะเปลี่ยนค่าเอง → ถอนโฟกัสก่อน (หน้ายังเลื่อนได้ตามปกติ)
  document.addEventListener('wheel', e => {
    if (isNumberInput(e.target) && document.activeElement === e.target) e.target.blur();
  }, { capture: true, passive: true });
  // ปุ่มลูกศรขึ้น/ลงบนคีย์บอร์ด ก็เพิ่ม/ลดค่าเอง → ปิด
  document.addEventListener('keydown', e => {
    if (isNumberInput(e.target) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) e.preventDefault();
  }, { capture: true });
}
