// ช่องทางสื่อสารจาก sim/ai/commands ไปหา UI โดยไม่ต้อง import UI (แกนเกมจึงรันใน Node/เทสต์ได้)
// UI สมัครฟังใน game/index.js เช่น toast → showToast, sfx → playSfx

export const EVENTS = Object.freeze({
  TOAST: 'toast',             // { message, tone?: 'ok'|'warn'|'info', kingdomId? } แสดงให้ผู้เล่นเห็น
  LOG: 'log',                 // { text, kingdomId? } บันทึกเหตุการณ์ (เก็บลง gameState.eventLogs แล้ว)
  SFX: 'sfx',                 // { kind: 'build'|'ai'|'click'|... }
  CHAT: 'chat',               // { entry } ข้อความแชทใหม่ (เก็บลง gameState.aiChatLogs แล้ว)
  AI_DECISION: 'ai:decision', // { kingdomId, entry } ผลการคิดของ AI (เก็บลง gameState.aiLogs แล้ว)
  WORLD_RESET: 'world:reset', // {} สร้างโลกใหม่/โหลดเซฟเสร็จ
  KINGDOM_LOG: 'kingdom:log', // { entry } บันทึกที่เข้าเฉพาะบันทึกของอาณาจักรนั้น (ไม่อยู่ในบันทึกรวมทั้งโลก)
  WORLD_TICK: 'world:tick',   // { minutes } (ออนไลน์เท่านั้น) client รับ tick จาก server แล้วใส่ลง gameState/world เสร็จ
  SEASON: 'season',           // ออนไลน์: { phase: 'ending'|'new', winner?, kind?, day?, endsAt?, season } จบซีซั่น/เริ่มโลกใหม่ (§21, server/index.ts)
  QUEST: 'quest',             // { kingdomId, questId, kind: 'start'|'done' } ภารกิจของเมืองผู้เล่นเริ่ม/สำเร็จ (§19, game/sim/systems/quests.js)
  VICTORY: 'victory',         // { kingdomId, kind, day, title, text } มีผู้ชนะของโลก (ครั้งเดียว — §21, game/sim/systems/victory.js) gameState.victory ตั้งแล้ว
});

const listeners = new Map();

/** สมัครฟัง event คืนฟังก์ชันยกเลิก */
export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, new Set());
  listeners.get(type).add(fn);
  return () => listeners.get(type)?.delete(fn);
}

export function emit(type, payload = {}) {
  const set = listeners.get(type);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`event "${type}" listener error`, err);
    }
  }
}

/** ล้าง listener ทั้งหมด (ใช้ในเทสต์) */
export function clearListeners() {
  listeners.clear();
}
