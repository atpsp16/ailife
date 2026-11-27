// บันทึกต่างๆ ใน gameState (มีเพดานจำนวน) + แจ้ง UI ผ่าน events
// ข้อความทั้งหมดเป็นข้อความล้วน ห้ามใส่ HTML (UI จะ escapeHtml ก่อนแสดงเสมอ)
import { gameState } from '@/game/core/state';
import { emit, EVENTS } from '@/game/core/events';

export const LOG_LIMITS = Object.freeze({ eventLogs: 60, aiLogs: 60, aiChatLogs: 50, kingdomLogs: 40 });

function pushCapped(list, entry, limit) {
  list.unshift(entry);
  if (list.length > limit) list.length = limit;
}

const stamp = () => ({ day: Number(gameState.day.toFixed(1)), minutes: gameState.minutes });

// ข้อความจากผู้เล่น: ตัดอักขระควบคุม/ตัวสลับทิศทาง ช่องว่างซ้ำ และความยาว (นับตามตัวอักษร)
const cleanText = (value, max) =>
  [...String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()]
    .slice(0, max)
    .join('');

/** เก็บเหตุการณ์ของอาณาจักรเดียวไว้แยก: บันทึกรวมทั้งโลก 60 รายการหมดเร็ว (โลกออนไลน์ ~20 นาทีจริง)
 *  ผู้เล่นที่ออฟไลน์นานจึงยังเห็นว่าเมืองตัวเองถูกบุก/สภาเมืองตัดสินอะไรไป */
export function appendKingdomLog(entry) {
  const id = entry?.kingdomId;
  if (!id || !gameState.kingdoms?.[id]) return false;
  if (!gameState.kingdomLogs || typeof gameState.kingdomLogs !== 'object') gameState.kingdomLogs = {};
  const list = (gameState.kingdomLogs[id] ??= []);
  pushCapped(list, entry, LOG_LIMITS.kingdomLogs);
  return true;
}

/** เหตุการณ์ที่สำคัญกับอาณาจักรเดียว ไม่ต้องขึ้นบันทึกรวมทั้งโลก (เช่น ฝั่งผู้รับของขวัญ)
 *  ระบบเกมใช้ตัวนี้ ห้ามเรียก appendKingdomLog ตรง — ตัวนี้ส่ง event ให้ server ส่งต่อไปเบราว์เซอร์ทันที */
export function pushKingdomLog(text, kingdomId) {
  const entry = { ...stamp(), text: String(text), kingdomId };
  if (appendKingdomLog(entry)) emit(EVENTS.KINGDOM_LOG, { entry });
  return entry;
}

/** บันทึกเหตุการณ์ในโลก (แสดงในหน้าต่าง "เหตุการณ์") — มี kingdomId = เก็บในบันทึกของอาณาจักรนั้นด้วย */
export function pushEventLog(text, kingdomId = null) {
  const entry = { ...stamp(), text: String(text), kingdomId };
  pushCapped(gameState.eventLogs, entry, LOG_LIMITS.eventLogs);
  appendKingdomLog(entry);
  emit(EVENTS.LOG, entry);
  return entry;
}

/**
 * บันทึกการตัดสินใจของ AI (หน้าต่าง "บันทึก AI")
 * @param {{ kingdomId: string, thought: string, action: string }} entry action = ข้อความไทยที่อ่านรู้เรื่อง ไม่ใช่ชื่อคำสั่งดิบ
 */
export function pushAiLog({ kingdomId, thought, action }) {
  const k = gameState.kingdoms[kingdomId];
  const entry = { ...stamp(), kingdomId, kingdom: k?.name ?? kingdomId, personality: k?.personality, thought: String(thought), action: String(action) };
  pushCapped(gameState.aiLogs, entry, LOG_LIMITS.aiLogs);
  emit(EVENTS.AI_DECISION, { kingdomId, entry });
  return entry;
}

/**
 * ข้อความแชทของ AI (แผงแชทสด + ห้องแชท)
 * @param {{ kingdomId: string, message: string, intent?: string, replyTo?: string|null }} entry
 */
export function pushChat({ kingdomId, message, intent = 'chat', replyTo = null, fromPlayer, author, to }) {
  const k = gameState.kingdoms[kingdomId];
  const entry = {
    ...stamp(),
    id: `c${gameState.minutes}_${kingdomId}_${gameState.aiChatLogs.length}`,
    kingdomId,
    sender: k?.name ?? kingdomId,
    color: k?.hex ?? '#94a3b8',
    message: String(message),
    intent,
    replyTo,
  };
  // แชทผู้เล่น (คำสั่ง say): ใส่เฉพาะเมื่อส่งมา แชท AI เดิมจึงหน้าตาเหมือนเดิม
  if (fromPlayer === true) entry.fromPlayer = true;
  if (typeof author === 'string' && author) entry.author = cleanText(author, 40);
  if (typeof to === 'string' && gameState.kingdoms[to]) entry.to = to;
  pushCapped(gameState.aiChatLogs, entry, LOG_LIMITS.aiChatLogs);
  emit(EVENTS.CHAT, { entry });
  return entry;
}
