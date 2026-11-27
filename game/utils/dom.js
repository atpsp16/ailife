// ข้อความจาก AI, ชื่อเมือง และไฟล์เซฟ ต้องผ่านฟังก์ชันนี้ก่อนใส่ใน innerHTML เสมอ
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

export const lastHtmlByElement = new WeakMap();
export function setHtmlIfChanged(el, html) {
  if (lastHtmlByElement.get(el) === html) return;
  lastHtmlByElement.set(el, html);
  el.innerHTML = html;
}


// สร้าง attribute ให้ระบบ data-action (game/ui/actions.js) แทน onclick/onchange/onmousedown ในสตริง HTML
// อาร์กิวเมนต์ถูกเก็บเป็น JSON แล้ว escape จึงใส่รหัสจากไฟล์เซฟหรือ AI ได้โดยไม่หลุดออกนอก attribute
function argsAttr(args) {
  return `data-args="${escapeHtml(JSON.stringify(args))}"`;
}
export function actionAttr(name, ...args) {
  return `data-action="${escapeHtml(name)}" ${argsAttr(args)}`;
}
export function changeAttr(name, ...args) {
  return `data-change="${escapeHtml(name)}" ${argsAttr(args)}`;
}
export function pressAttr(name, ...args) {
  return `data-mousedown="${escapeHtml(name)}" ${argsAttr(args)}`;
}

// สีเมืองมาจากไฟล์เซฟได้ จึงรับเฉพาะ hex ก่อนใส่ลงใน style (กันแทรก CSS อื่นต่อท้าย)
export function cssColor(value, fallback = '#94a3b8') {
  const v = String(value ?? '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : fallback;
}
export function kColorStyle(value) {
  return `style="--k-color:${escapeHtml(cssColor(value))}"`;
}

// สลับโทนสีของสถานะ: element ที่เป็น .pill ใช้ pill-*, ที่เหลือใช้ text-* (ล้าง style.color เดิมด้วย)
const TONES = ['ok', 'warn', 'danger', 'muted', 'info'];
export function setTone(el, tone) {
  if (!el) return;
  const prefix = el.classList.contains('pill') ? 'pill-' : 'text-';
  el.classList.remove(...TONES.map(t => `pill-${t}`), ...TONES.map(t => `text-${t}`));
  el.classList.add(prefix + tone);
  el.style.color = '';
}

// ปุ่มที่มีไอคอน: เขียนข้อความลงใน .btn-label ถ้ามี (ใช้ labelText ที่ไม่มีลูกศร เพราะไอคอนอยู่นอก label)
// ถ้าไม่มี .btn-label จะเขียน text ทับทั้งปุ่มแบบเดิม
export function setButtonLabel(btn, text, labelText = text) {
  const label = btn.querySelector('.btn-label');
  if (label) label.textContent = labelText;
  else btn.textContent = text;
}
