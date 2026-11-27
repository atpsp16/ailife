import { DEFAULT_STATE } from '@/game/core/defaults';

/** สำเนาใหม่ของ state ตั้งต้น */
export const cloneDefaultState = () => structuredClone(DEFAULT_STATE);

export let gameState = cloneDefaultState();

// ตั้งค่าที่จำข้ามการรีโหลด (localStorage อาจพัง/ถูกบล็อก ต้องไม่ทำให้เกมเริ่มไม่ได้)
const CONFIG_KEY = 'ailife_config_v5';
export const AI_INTERVAL_OPTIONS = [0.25, 0.5, 1, 2];
const DEFAULT_AI_CONFIG = { decisionInterval: 0.5 };

// เฉพาะในเบราว์เซอร์ (Node 26 มี localStorage แบบทดลองที่เตือนทุกครั้งที่แตะ จึงไม่ใช้บน server/เทสต์)
const browserStorage = () => (typeof window !== 'undefined' ? window.localStorage : null);

function readAiConfig() {
  try {
    const raw = browserStorage()?.getItem(CONFIG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    const interval = Number(parsed?.decisionInterval);
    return { decisionInterval: AI_INTERVAL_OPTIONS.includes(interval) ? interval : DEFAULT_AI_CONFIG.decisionInterval };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

/** { decisionInterval: วันในเกมระหว่างการคิดอัตโนมัติของ AI แต่ละเมือง } */
export let aiConfig = readAiConfig();

// ES module เขียนค่าใหม่ให้ binding ที่ import ไปไม่ได้ โมดูลอื่นต้องเรียก setter นี้ (การอ่านยังเป็น live binding)
export function setGameState(next) {
  gameState = next;
}

export function setAiConfig(next) {
  const interval = Number(next?.decisionInterval);
  aiConfig = { decisionInterval: AI_INTERVAL_OPTIONS.includes(interval) ? interval : aiConfig.decisionInterval };
  try {
    browserStorage()?.setItem(CONFIG_KEY, JSON.stringify(aiConfig));
  } catch {
    // บันทึกไม่ได้ (เช่นถูกบล็อก) ก็ใช้ค่าในหน่วยความจำต่อ
  }
}
