// คำสั่งตั้งค่าอาณาจักร (หน้าตั้งค่า): ชื่อ, บุคลิกของ AI, เปิด/ปิด AI, คืนสิทธิ์นโยบายให้ AI
// ออนไลน์: server ส่งคำสั่งนี้เข้าอาณาจักรของบัญชีนั้นเท่านั้น
import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { MAX_KINGDOM_NAME } from '@/game/core/defaults';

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
  if (params.aiEnabled !== undefined) {
    if (typeof params.aiEnabled !== 'boolean') return { ok: false, reason: 'ค่าเปิด/ปิด AI ไม่ถูกต้อง' };
    if (params.aiEnabled !== kingdom.ai?.enabled) changes.aiEnabled = params.aiEnabled;
  }
  if (params.manualPolicy !== undefined) {
    if (params.manualPolicy !== false) return { ok: false, reason: 'ที่นี่คืนสิทธิ์ตั้งภาษี/ปันส่วนให้ AI ได้อย่างเดียว (ถ้าจะคุมเอง ให้ตั้งภาษีหรือปันส่วนที่หน้าบ้าน&อาคาร)' };
    if (kingdom.ai?.manualPolicy) changes.manualPolicy = false;
  }

  if (!Object.keys(changes).length) return { ok: false, reason: 'ไม่มีค่าที่เปลี่ยน' };
  if (ctx.dryRun) return { ok: true };

  const oldName = kingdom.name;
  if (changes.name) kingdom.name = changes.name;
  if (changes.personality) {
    kingdom.personality = changes.personality;
    kingdom.regime = PERSONALITY_REGIMES[changes.personality];
  }
  if (changes.aiEnabled !== undefined) kingdom.ai.enabled = changes.aiEnabled;
  if (changes.manualPolicy === false) kingdom.ai.manualPolicy = false;

  const parts = [];
  if (changes.name) parts.push(`เปลี่ยนชื่อจาก ${oldName} เป็น ${changes.name}`);
  if (changes.personality) parts.push(`เปลี่ยนเป็นระบอบ${kingdom.regime}`);
  if (changes.aiEnabled !== undefined) parts.push(changes.aiEnabled ? 'เปิดให้ AI บริหาร' : 'ปิด AI (ผู้เล่นบริหารเอง)');
  if (changes.manualPolicy === false) parts.push('คืนสิทธิ์ตั้งภาษี/ปันส่วนให้ AI');
  return { ok: true, message: `⚙️ [${kingdom.name}] ${parts.join(' · ')}`, data: changes };
}

export const kingdomCommands = { configureKingdom };
