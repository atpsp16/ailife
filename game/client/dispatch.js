// ทางเดียวที่ UI ใช้ส่งคำสั่งเกม (ห้าม UI เรียก executeCommand ตรงๆ)
// - โหมดคนเดียว (local): เอนจิ้นรันในเบราว์เซอร์ → executeCommand ในเครื่อง
// - โหมดออนไลน์ (online): ส่งคำสั่งไป game server ผ่าน WebSocket แล้วรอผล (server ตรวจสิทธิ์และรันเอง)
//   ระหว่างยังต่อไม่ติด (กำลังเชื่อมต่อ / ต่อใหม่ / ยังไม่ล็อกอิน) ห้ามรันในเครื่อง → ปฏิเสธคำสั่ง
// คืน Promise เสมอ UI จึงเขียนแบบเดียวได้ทั้งสองโหมด
import { gameState } from '@/game/core/state';
import { executeCommand } from '@/game/commands';
import { emit, EVENTS } from '@/game/core/events';

/** คำสั่งที่ไม่ถึง server (ยังไม่ต่อ/ยังไม่เลือกเมือง/server ไม่ตอบ) → แจ้งผู้เล่นเอง เพราะไม่มี toast จาก server */
export function rejectLocally(reason) {
  emit(EVENTS.TOAST, { message: `⚠️ ${reason}`, tone: 'warn' });
  return { ok: false, reason };
}

let transport = null; // { send(type, params) → Promise<result>, kingdomId } ตอนต่อ server ติด
let onlineMode = false; // หน้านี้เปิดแบบออนไลน์ (?mode=online) ตั้งแต่ก่อนต่อติดจนปิดหน้า

/** โหมดออนไลน์ตั้ง transport (game/client/net.js) | null = ยังไม่ได้ต่อ / หลุด */
export function setTransport(next) {
  transport = next;
}

/** game/index.js ตั้งตอนเริ่มหน้าแบบออนไลน์ ก่อนเริ่มเชื่อมต่อ */
export function setOnlineMode(value) {
  onlineMode = Boolean(value);
}

/** หน้านี้อยู่ในโหมดออนไลน์หรือไม่ (ต่อติดแล้วหรือยังก็ตาม) — loop ใช้ตัดสินว่าห้ามเดินเวลาในเครื่อง */
export const isOnline = () => onlineMode || transport !== null;

/** ต่อ game server ติดและได้ข้อมูลโลกแล้ว */
export const isConnected = () => transport !== null;

/** อาณาจักรที่ผู้เล่นคุม: ออนไลน์ = ของบัญชีนี้ (ยังไม่ต่อ/ยังไม่เลือก = null) | คนเดียว = ที่เลือกอยู่ */
export const myKingdomId = () => {
  if (transport) return transport.kingdomId ?? null;
  return onlineMode ? null : gameState.activeKingdom;
};

/**
 * @param {string} type ชื่อคำสั่ง (docs/ENGINE.md §6)
 * @param {object} [params]
 * @param {{ kingdomId?: string }} [options] kingdomId ใช้ได้เฉพาะโหมดคนเดียว (เช่น หน้าตั้งค่าแก้ได้ทุกเมือง)
 *   ตอนออนไลน์ server ใช้อาณาจักรของบัญชีนี้เสมอ ค่านี้จึงถูกเมิน
 * @returns {Promise<{ ok: boolean, reason?: string, message?: string, data?: any }>}
 */
export function dispatchCommand(type, params = {}, options = {}) {
  if (transport) return transport.send(type, params);
  if (onlineMode) return Promise.resolve(rejectLocally('ยังไม่ได้เชื่อมต่อโลกออนไลน์ (รอเชื่อมต่อ หรือเข้าสู่ระบบก่อน)'));
  const kingdomId = options.kingdomId && gameState.kingdoms[options.kingdomId] ? options.kingdomId : gameState.activeKingdom;
  return Promise.resolve(executeCommand(kingdomId, type, params, { source: 'player' }));
}
