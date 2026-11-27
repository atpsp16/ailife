// ผู้ดูแล: ผู้ช้วย6 — โหมด AI ต่อเมือง + สิทธิ์ที่ผู้เล่นตั้งเอง (docs/ENGINE.md §19)
// kingdom.ai.mode: auto = AI เล่นเองทั้งหมด | advisor = เมืองผู้เล่น (AI ทำงานจุกจิก + เสนอเรื่องใหญ่) | off = AI ไม่ทำอะไร
// kingdom.ai.manual = { tax, ration, labor, hunt }: ผู้เล่นสั่งเองแล้ว AI ไม่ทับ (ทั้ง auto และ advisor) จนกว่าจะคืนสิทธิ์
// อ่านอย่างเดียว ไม่ import ระบบเกม → ใช้ได้ทุกชั้น (sim/ai/commands/UI) โดยไม่ import วน
import { AI_MODES } from '@/game/core/defaults';

export const MANUAL_KEYS = Object.freeze(['tax', 'ration', 'labor', 'hunt']);

/** คำสั่งของผู้เล่น → ช่องใน ai.manual ที่ถือว่าผู้เล่นคุมเองแล้ว */
export const MANUAL_COMMANDS = Object.freeze({ setTax: 'tax', setRation: 'ration', setLaborFocus: 'labor', toggleHunt: 'hunt' });

/** โหมด AI ของเมือง (เซฟเก่าที่ยังไม่มี mode: enabled false → off, อื่นๆ → auto) */
export function aiModeOf(kingdom) {
  const ai = kingdom?.ai;
  if (!ai || typeof ai !== 'object') return 'auto';
  if (AI_MODES.includes(ai.mode)) return ai.mode;
  return ai.enabled === false ? 'off' : 'auto';
}

/** AI เล่นเมืองนี้เองทั้งหมด (เมืองคู่แข่ง / เมืองออนไลน์ที่ไม่มีเจ้าของ) */
export const isAutoAi = (kingdom) => aiModeOf(kingdom) === 'auto';

/** สิทธิ์ที่ผู้เล่นตั้งเอง { tax, ration, labor, hunt } (เซฟเก่า: manualPolicy = ภาษี + ปันส่วน) */
export function manualOf(kingdom) {
  const ai = kingdom?.ai;
  const m = ai?.manual;
  if (m && typeof m === 'object') return Object.fromEntries(MANUAL_KEYS.map((key) => [key, m[key] === true]));
  const legacy = ai?.manualPolicy === true;
  return { tax: legacy, ration: legacy, labor: false, hunt: false };
}

/**
 * สงครามที่ผู้เล่นประกาศเอง (ENGINE §21) → ai.memory.playerWars[warId] = true
 * AI ห้ามถอนสงครามนี้แทนผู้เล่น แม้ภายหลังเมืองกลับเป็นโหมด auto (เช่น เจ้าของออฟไลน์ + AI ดูแลตอนออฟไลน์)
 */
export function markPlayerWar(kingdom, warId) {
  if (!kingdom?.ai || typeof kingdom.ai !== 'object' || typeof warId !== 'string') return;
  if (!kingdom.ai.memory || typeof kingdom.ai.memory !== 'object') kingdom.ai.memory = {};
  const mem = kingdom.ai.memory;
  const prev = mem.playerWars && typeof mem.playerWars === 'object' && !Array.isArray(mem.playerWars) ? mem.playerWars : {};
  mem.playerWars = { ...prev, [warId]: true };
}

/** สงครามนี้ผู้เล่นประกาศเองไหม */
export const isPlayerWar = (kingdom, warId) => kingdom?.ai?.memory?.playerWars?.[warId] === true;

/** ล้างเครื่องหมายเมื่อสงครามจบ */
export function clearPlayerWar(kingdom, warId) {
  const wars = kingdom?.ai?.memory?.playerWars;
  if (wars && typeof wars === 'object' && warId in wars) delete wars[warId];
}

/** ผู้เล่นสั่ง setTax/setRation/setLaborFocus/toggleHunt เอง → จำว่าเรื่องนั้นผู้เล่นคุม | คืน true ถ้าเป็นคำสั่งกลุ่มนี้ */
export function markManual(kingdom, commandType) {
  const key = MANUAL_COMMANDS[commandType];
  if (!key || !kingdom?.ai || typeof kingdom.ai !== 'object') return false;
  kingdom.ai.manual = { ...manualOf(kingdom), [key]: true };
  return true;
}
