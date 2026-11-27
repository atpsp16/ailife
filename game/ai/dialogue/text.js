// ผู้ดูแล: ผู้ช่วย2 — ตัวช่วยของระบบบทพูด: เติมช่องว่างในเทมเพลต, คำเรียกตามบุคลิก, ชื่อไทยของทรัพยากร/อาคาร/เทค,
// และการเลือกประโยคที่ไม่ซ้ำกับที่เมืองนั้นเพิ่งพูด (ดูจาก state.aiChatLogs / state.aiLogs จึงไม่ต้องเก็บ state เพิ่ม)
// สุ่มผ่าน ctx.rng เท่านั้น | ผลลัพธ์เป็นข้อความล้วน (UI escapeHtml เอง)
import { TECH_TREE } from '@/game/config/buildings';
import { buildingName as configBuildingName } from '@/game/config/buildingNames';
import { PROFESSIONS } from '@/game/config/professions';

export const PERSONALITY_IDS = ['monarchy', 'republic', 'federation', 'merchant', 'empire'];
export const MAX_TEXT = 300;
const MAX_NAME = 40;

// คำที่เมืองใช้เรียกตัวเอง (self) และเรียกเมืองอื่น (addr) ตามบุคลิก
export const PERSONAS = {
  monarchy:   { self: ['ราชอาณาจักร {me}', 'ราชสำนัก {me}'],          addr: ['ท่าน {target}', 'อาณาจักร {target}'] },
  republic:   { self: ['สาธารณรัฐ {me}', 'สภาประชาชน {me}'],          addr: ['เพื่อนบ้าน {target}', 'ชาว {target}'] },
  federation: { self: ['สหพันธรัฐ {me}', 'สภาสหพันธ์ {me}'],          addr: ['สหาย {target}', 'มิตรสหาย {target}'] },
  merchant:   { self: ['นครการค้า {me}', 'สมาคมพ่อค้าแห่ง {me}'],      addr: ['คู่ค้า {target}', 'ท่าน {target}'] },
  empire:     { self: ['จักรวรรดิ {me}', 'ราชบัลลังก์แห่ง {me}'],       addr: ['{target}', 'แคว้น {target}'] },
};

export const RESOURCE_TH = { food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' };
export const RATION_TH = { frugal: 'ประหยัด', normal: 'ปกติ', generous: 'อิ่มหนำ' };

const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f​‎‏‪-‮⁦-⁩﻿]/g;

/** ข้อความล้วนบรรทัดเดียว ตัดตามจำนวนตัวอักษร (ไม่ตัดอีโมจิครึ่งตัว) */
export function cleanText(value, max = MAX_TEXT) {
  const s = String(value ?? '').replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

export const personalityOf = (kingdom) => (PERSONALITY_IDS.includes(kingdom?.personality) ? kingdom.personality : 'monarchy');

/** ชื่อเมืองจากรหัส (ถ้าส่งชื่อมาก็ใช้ชื่อนั้น) */
export function kingdomName(state, idOrName) {
  if (idOrName == null || idOrName === '') return undefined;
  const k = state?.kingdoms?.[idOrName];
  return cleanText(k ? k.name : idOrName, MAX_NAME) || undefined;
}

// ชื่ออาคารล้วน (ไม่มีอีโมจิ) จากตัวกลาง game/config/buildingNames.js เช่น "กระท่อมไม้" — ใช้ในประโยค
// (ไฟล์อื่น import ชื่อนี้จากที่นี่อยู่ จึงคง export ไว้ ป้ายบนจอที่มีไอคอนให้ใช้ buildingLabel ของ config)
// ชื่อสำรองเมื่อ config ยังไม่มีชนิดนั้น (กันชื่อรหัสภาษาอังกฤษหลุดเข้าประโยค)
const FALLBACK_BUILDING_NAMES = { house: 'บ้าน', townhall: 'ศาลากลาง' };

export function buildingName(type) {
  if (!type) return undefined;
  const name = configBuildingName(type);
  const resolved = name === String(type) && FALLBACK_BUILDING_NAMES[type] ? FALLBACK_BUILDING_NAMES[type] : name;
  return cleanText(resolved, MAX_NAME) || undefined;
}

export const techName = (id) => (id ? cleanText(TECH_TREE.find((t) => t.id === id)?.name ?? id, MAX_NAME) || undefined : undefined);
export const professionName = (id) => (id ? cleanText(PROFESSIONS[id]?.title ?? id, MAX_NAME) || undefined : undefined);
export const resourceName = (key) => (key ? RESOURCE_TH[key] ?? (cleanText(key, 20) || undefined) : undefined);

/** ตัวเลขสำหรับแสดง (จำนวนเต็ม) — undefined ถ้าไม่ใช่ตัวเลข */
export const amountText = (n) => (typeof n === 'number' && Number.isFinite(n) ? String(Math.round(n)) : undefined);

/** นาทีเกม → "อีก 1 วัน 3 ชม." / "อีก 5 ชม." (รูปแบบเดียวกับ formatWait ของระบบการทูต) — undefined ถ้าไม่ใช่ตัวเลข */
export function waitText(minutes) {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes)) return undefined;
  const m = Math.max(0, Math.ceil(minutes));
  let days = Math.floor(m / 1440);
  let hours = Math.ceil((m % 1440) / 60);
  if (hours >= 24) {
    days++;
    hours = 0;
  }
  if (days > 0) return hours > 0 ? `อีก ${days} วัน ${hours} ชม.` : `อีก ${days} วัน`;
  return `อีก ${Math.max(1, hours)} ชม.`;
}

/** "ทอง 12 และอาหาร 8" */
export function lootText(loot) {
  if (!loot || typeof loot !== 'object') return undefined;
  const parts = Object.entries(loot)
    .filter(([, v]) => typeof v === 'number' && v > 0)
    .map(([k, v]) => `${RESOURCE_TH[k] ?? k} ${Math.round(v)}`);
  if (!parts.length) return undefined;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} และ${parts.at(-1)}`;
}

/** rng สำรองเมื่อผู้เรียกไม่ได้ส่ง ctx.rng มา (ไม่สุ่ม เลือกตัวแรกเสมอ) */
const FIXED_RNG = { next: () => 0, pick: (l) => l[0], shuffle: (l) => l, chance: () => false, float: (a = 0) => a };
export const rngOf = (ctx) => ctx?.rng ?? FIXED_RNG;

const SLOT = /\{(\w+)\}/g;

/**
 * เติมเทมเพลต: {self}/{addr} สุ่มคำตามบุคลิก ส่วนช่องอื่นมาจาก slots
 * @returns {string|null} null ถ้าช่องที่เทมเพลตต้องใช้ไม่มีค่า
 */
export function renderTemplate(template, slots, persona, rng) {
  const resolve = (name) => {
    if (name === 'self') return slots.me ? renderTemplate(rng.pick(persona.self), slots, persona, rng) : null;
    if (name === 'addr') return slots.target ? renderTemplate(rng.pick(persona.addr), slots, persona, rng) : null;
    const v = slots[name];
    return v === undefined || v === null || v === '' ? null : String(v);
  };
  let missing = false;
  const out = template.replace(SLOT, (_, name) => {
    const v = resolve(name);
    if (v === null) missing = true;
    return v ?? '';
  });
  return missing ? null : cleanText(out);
}

/** ข้อความล่าสุดของเมืองนี้ (ใหม่สุดก่อน) ใช้กันพูดซ้ำ */
export function recentTexts(ctx, kind = 'chat', limit = 8) {
  const id = ctx?.kingdom?.id ?? ctx?.kingdomId;
  const out = [];
  for (const e of ctx?.recentChat ?? []) {
    if (typeof e === 'string') out.push(e);
    else if (e && (!id || e.kingdomId === id) && typeof e.message === 'string') out.push(e.message);
  }
  const logs = kind === 'thought' ? ctx?.state?.aiLogs : ctx?.state?.aiChatLogs;
  for (const e of logs ?? []) {
    if (out.length >= limit) break;
    // ข้อความที่ผู้เล่นพิมพ์เอง (คำสั่ง say) ไม่ใช่ประโยคของ AI ไม่ต้องนับตอนกันพูดซ้ำ
    if (e?.kingdomId !== id || e.fromPlayer) continue;
    const t = kind === 'thought' ? e.thought : e.message;
    if (typeof t === 'string') out.push(t);
  }
  return out.slice(0, limit);
}

const opening = (s) => [...s].slice(0, 12).join('');

/**
 * เลือกเทมเพลตแบบสุ่มที่เติมได้ครบ โดยเรียงความสำคัญ:
 *   1) ไม่ตรงกับข้อความใดใน recent และไม่ขึ้นต้นเหมือนข้อความล่าสุด
 *   2) อย่างน้อยต่างจากข้อความล่าสุด (ทั้งประโยคและคำขึ้นต้น) — เมื่อเทมเพลตน้อยจนวนกลับมาซ้ำของเก่า
 *   3) ตัวแรกที่เติมได้
 */
export function pickFresh(ctx, pool, slots, recent) {
  const rng = rngOf(ctx);
  const persona = PERSONAS[personalityOf(ctx?.kingdom)];
  const order = rng.shuffle(pool.slice());
  const last = recent[0];
  let notLast = null;
  let first = null;
  for (const tpl of order) {
    const text = renderTemplate(tpl, slots, persona, rng);
    if (!text) continue;
    first ??= text;
    if (last && (text === last || opening(text) === opening(last))) continue;
    if (!recent.includes(text)) return text;
    notLast ??= text;
  }
  return notLast ?? first;
}

/** รวมเทมเพลตกลาง (any) กับของบุคลิกนั้น */
export function poolFor(table, key, personality) {
  const entry = table[key];
  if (!entry) return [];
  return [...(entry.any ?? []), ...(entry[personality] ?? [])];
}
