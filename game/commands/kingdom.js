// คำสั่งตั้งค่าอาณาจักร (หน้าตั้งค่า): ชื่อ, บุคลิกของ AI, โหมด AI ของเมือง, คืนสิทธิ์นโยบายให้ AI
// ใช้ได้กับเมืองของผู้เล่นเท่านั้น (dispatchCommand / server ส่งเข้าเมืองของผู้สั่งเสมอ — docs/ENGINE.md §19)
import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { AI_MODES, MAX_KINGDOM_NAME } from '@/game/core/defaults';

export const AI_MODE_LABELS = Object.freeze({ advisor: 'ที่ปรึกษา (AI ช่วยงานจุกจิกและเสนอเรื่องใหญ่)', off: 'เล่นเองทั้งหมด', auto: 'ให้ AI เล่นแทน' });

const MANUAL_KEYS = ['tax', 'ration', 'labor', 'hunt'];

/** ตั้งโหมด AI ของเมือง + ฟิลด์เดิมให้ตรงกัน (enabled = mode === 'auto') — server ใช้ตอนเจ้าของเข้า/ออก */
export function applyAiMode(kingdom, mode) {
  if (!kingdom?.ai || !AI_MODES.includes(mode)) return false;
  kingdom.ai.mode = mode;
  kingdom.ai.enabled = mode === 'auto';
  return true;
}

/** คืนสิทธิ์ภาษี/ปันส่วน/แรงงาน/ล่ามอนให้ AI */
export function resetManual(kingdom) {
  if (!kingdom?.ai) return;
  kingdom.ai.manual = Object.fromEntries(MANUAL_KEYS.map((k) => [k, false]));
  kingdom.ai.manualPolicy = false;
}

const hasManual = (ai) => Boolean(ai?.manualPolicy) || MANUAL_KEYS.some((k) => ai?.manual?.[k]);

/** บุคลิกที่เลือกได้ → ป้ายระบอบภาษาไทย */
export const PERSONALITY_REGIMES = Object.fromEntries(Object.values(KINGDOM_PALETTES).map((p) => [p.personality, p.regime]));

// ตัดอักขระควบคุมและตัวสลับทิศทางข้อความ (กันชื่อที่ทำให้หน้าจอเพี้ยน)
const cleanName = (value) =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function configureKingdom(ctx, params) {
  const { kingdom } = ctx;
  const changes = {};

  if (params.name !== undefined) {
    const name = cleanName(params.name);
    if (!name) return { ok: false, reason: 'ชื่ออาณาจักรต้องไม่ว่าง' };
    if ([...name].length > MAX_KINGDOM_NAME) return { ok: false, reason: `ชื่ออาณาจักรยาวได้ไม่เกิน ${MAX_KINGDOM_NAME} ตัวอักษร` };
    if (name !== kingdom.name) changes.name = name;
  }
  if (params.personality !== undefined) {
    if (!PERSONALITY_REGIMES[params.personality]) return { ok: false, reason: 'ไม่รู้จักระบอบการปกครองนี้' };
    if (params.personality !== kingdom.personality) changes.personality = params.personality;
  }
  // aiEnabled = ค่าเดิมก่อน §19 (true → ที่ปรึกษา, false → เล่นเองทั้งหมด)
  let aiMode = params.aiMode;
  if (aiMode === undefined && params.aiEnabled !== undefined) {
    if (typeof params.aiEnabled !== 'boolean') return { ok: false, reason: 'ค่าเปิด/ปิด AI ไม่ถูกต้อง' };
    aiMode = params.aiEnabled ? 'advisor' : 'off';
  }
  if (aiMode !== undefined) {
    if (!AI_MODES.includes(aiMode)) return { ok: false, reason: 'ไม่รู้จักโหมด AI นี้' };
    if (aiMode !== kingdom.ai?.mode) changes.aiMode = aiMode;
  }
  // manualPolicy: false = ค่าเดิมของ "คืนสิทธิ์ให้ AI"
  const wantsReset = params.resetManual === true || params.manualPolicy === false;
  if (params.resetManual !== undefined && params.resetManual !== true) return { ok: false, reason: 'ค่าคืนสิทธิ์ให้ AI ไม่ถูกต้อง' };
  if (params.manualPolicy !== undefined && params.manualPolicy !== false) return { ok: false, reason: 'ที่นี่คืนสิทธิ์ให้ AI ได้อย่างเดียว (ถ้าจะคุมเอง ให้ตั้งภาษีหรือปันส่วนที่แผงการปกครอง)' };
  if (wantsReset && hasManual(kingdom.ai)) changes.resetManual = true;

  if (!Object.keys(changes).length) return { ok: false, reason: 'ไม่มีค่าที่เปลี่ยน' };
  if (ctx.dryRun) return { ok: true };

  const oldName = kingdom.name;
  if (changes.name) kingdom.name = changes.name;
  if (changes.personality) {
    kingdom.personality = changes.personality;
    kingdom.regime = PERSONALITY_REGIMES[changes.personality];
  }
  if (changes.aiMode) {
    applyAiMode(kingdom, changes.aiMode);
    // โหมดที่ผู้เล่นเลือกเอง (ออนไลน์: server ใช้ตอนเจ้าของกลับมาออนไลน์ — ไม่จำ auto)
    if (changes.aiMode !== 'auto') kingdom.ai.playerMode = changes.aiMode;
  }
  if (changes.resetManual) resetManual(kingdom);

  const parts = [];
  if (changes.name) parts.push(`เปลี่ยนชื่อจาก ${oldName} เป็น ${changes.name}`);
  if (changes.personality) parts.push(`เปลี่ยนเป็นระบอบ${kingdom.regime}`);
  if (changes.aiMode) parts.push(`โหมด AI: ${AI_MODE_LABELS[changes.aiMode]}`);
  if (changes.resetManual) parts.push('คืนสิทธิ์ภาษี/ปันส่วน/แรงงาน/ล่ามอนให้ AI');
  return { ok: true, message: `⚙️ [${kingdom.name}] ${parts.join(' · ')}`, data: changes };
}

export const kingdomCommands = { configureKingdom };
