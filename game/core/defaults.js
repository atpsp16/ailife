// รูปร่างของ state เวอร์ชัน 5 (ดู docs/ENGINE.md หัวข้อ "ข้อมูลเกม")
// ฟิลด์ระดับบนของอาณาจักรเป็นค่าที่ UI/AI อ่าน ระบบที่ดูแลมีหน้าที่อัปเดตให้ตรงกับของจริง
// ข้อมูลภายในของแต่ละระบบให้เก็บในกล่องของตัวเอง: econ (เศรษฐกิจ), society (ประชากร/สุขภาพ), diplo (การทูต), ai (สมอง AI)
import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { START_MINUTES, dayFloat } from '@/game/core/clock';

export const SAVE_VERSION = 6; // 6 = บ้านชนิดเดียวอัปเกรดได้ (house + level) — migrate v5→v6 ใน persistence/migrate.js
export const MAX_KINGDOM_NAME = 40;

export function createKingdomObject(kId, custom = {}) {
  const pal = KINGDOM_PALETTES[kId] || KINGDOM_PALETTES.K1;
  return {
    id: kId,
    name: String(custom.name || pal.defaultName).slice(0, MAX_KINGDOM_NAME),
    color: pal.emoji,
    hex: pal.color,
    regime: pal.regime,
    personality: custom.personality || pal.personality,
    /** เจ้าของในโหมดออนไลน์ { userId, name } | null = AI คุม (game server เป็นคนตั้ง) */
    owner: null,

    // ค่าสรุปที่ระบบคำนวณจากของจริง (pop = จำนวนชาวเมือง, beds = ผลรวมเตียงของอาคาร, sickCount = คนป่วย)
    pop: 0,
    beds: 0,
    sickCount: 0,
    happiness: 65,
    unrest: 10,

    // นโยบาย (ผู้เล่นตั้งแล้ว ai.manualPolicy = true AI จะไม่เขียนทับ)
    tax: 10,
    rationKey: 'frugal',
    ration: 'ประหยัด (คนละ 1 หน่วย/วัน)',

    resources: { food: 40, wood: 45, stone: 25, gold: 15, herbs: 5, ...(custom.resources || {}) },
    rates: { food: 0, wood: 0, stone: 0, gold: 0, herbs: 0 },
    techs: [],
    crystals: { small: 0, medium: 0, rare: 0 },
    guildExp: 0,
    huntMode: false,

    econ: {},
    society: {},
    diplo: {},
    ai: { enabled: custom.aiEnabled ?? true, manualPolicy: false, nextThinkAt: 0, memory: {} },

    // ข้อความที่ UI แสดงในแผงความคิด AI
    statusText: 'พร้อม',
    lastThought: 'กำลังสำรวจพื้นที่ เตรียมสร้างที่อยู่อาศัยและพัฒนาเศรษฐกิจของเมือง',
    lastAction: 'สำรวจพื้นที่รอบศาลากลาง',
  };
}

export const DEFAULT_STATE = {
  version: SAVE_VERSION,
  seed: 333913434,
  mapSize: 48,
  minutes: START_MINUTES,
  day: dayFloat(START_MINUTES),
  speed: 1,
  activeKingdom: 'K1',
  overlays: { territory: true, grid: true, fog: false, sfx: true },
  relations: {
    'K1-K2': 25,
    'K1-K3': 35,
    'K2-K3': 15,
  },
  kingdoms: {
    K1: createKingdomObject('K1'),
    K2: createKingdomObject('K2'),
    K3: createKingdomObject('K3'),
  },
  aiLogs: [],
  aiChatLogs: [],
  eventLogs: [],
  kingdomLogs: {}, // { [kingdomId]: บันทึกของอาณาจักรนั้น ใหม่สุดก่อน สูงสุด LOG_LIMITS.kingdomLogs }
  history: [],
  rngState: null,
  nextId: 1,
};
