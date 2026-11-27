// ผู้ดูแล: ผู้ช่วย1 — หยุดเวลาอัตโนมัติขณะเปิดลิ้นชัก/หน้าต่าง (เล่นคนเดียวเท่านั้น — ออนไลน์เวลาเป็นของ server)
// สถานะล้วน (ไม่แตะ DOM/เวลาเกมเอง): game/ui/events.js เป็นคนสั่งหยุด/เดินต่อ | game/ui/hud.js อ่านไปแสดงป้าย
// ตัวเลือกเปิด/ปิด = ค่าส่วนตัวของผู้เล่นในเบราว์เซอร์นี้ (localStorage, ค่าเริ่มต้นเปิด)

const STORAGE_KEY = 'ailife.autoPauseMenus';

/** ความเร็วก่อนหยุดอัตโนมัติ (null = ไม่ได้หยุดอยู่) */
let pausedFrom = null;

export function autoPauseEnabled() {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoPauseEnabled(on) {
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? '1' : '0');
  } catch {
    // เบราว์เซอร์ห้ามเก็บค่า: ใช้ค่าเริ่มต้นต่อไป
  }
}

/** กำลังหยุดอัตโนมัติอยู่ไหม (hud.js: ป้าย "⏸ หยุด (เมนู)") */
export const isAutoPaused = () => pausedFrom !== null;

/** จำความเร็วเดิมตอนเริ่มหยุด */
export function markAutoPaused(speed) {
  pausedFrom = speed;
}

/** เลิกหยุด → คืนความเร็วเดิม (null = ไม่ได้หยุดอยู่) */
export function takeAutoPaused() {
  const v = pausedFrom;
  pausedFrom = null;
  return v;
}
