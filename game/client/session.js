// สถานะการเล่นที่ UI อ่านได้: โหมดคนเดียว หรือออนไลน์ (สถานะการเชื่อมต่อ, อาณาจักรว่าง, ปุ่มจอง)
// game/index.js เป็นคนตั้งค่า UI แค่อ่านและเรียกฟังก์ชันด้านล่าง

/** @type {{ mode: 'local'|'online', status: string, message?: string, you?: object|null, freeKingdoms?: string[], worldInfo?: object }} */
let session = { mode: 'local', status: 'local' };
let controls = null;
const listeners = new Set();

export const getSession = () => session;

/** สมัครฟังการเปลี่ยนสถานะ คืนฟังก์ชันยกเลิก */
export function subscribeSession(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function setSession(next) {
  session = { ...session, ...next };
  for (const fn of [...listeners]) fn(session);
}

export function setSessionControls(next) {
  controls = next;
}

/** จองอาณาจักร (ออนไลน์) */
export const claimKingdom = (kingdomId) => controls?.claim(kingdomId);
/** ให้ AI ดูแลเมืองตอนออฟไลน์หรือไม่ (ออนไลน์) */
export const setAiWhenOffline = (value) => controls?.setAiWhenOffline(value);
/** บัญชีนี้เป็นผู้ดูแลโลกออนไลน์หรือไม่ (คนแรกที่ครอบครองเมืองในโลกนั้น) */
export const isWorldAdmin = () => session.mode === 'online' && session.you?.role === 'admin';
/** ปรับความเร็วโลกออนไลน์ 0 (หยุด)/1/2/4 — ใช้ได้เฉพาะผู้ดูแลโลก คนอื่น server ตอบ error เป็น toast */
export const setWorldSpeed = (value) => controls?.setSpeed?.(value);
