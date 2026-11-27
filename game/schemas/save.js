// ผู้ดูแล: ผู้ช่วย2 — ตรวจและทำความสะอาดไฟล์เซฟ (docs/ENGINE.md หัวข้อ 11) รูปแบบปัจจุบัน v8 (§21) — ไฟล์เก่าแปลงใน persistence/migrate.js ก่อนถึงที่นี่
// ไฟล์เซฟมาจากใครก็ได้ จึงแบ่งเป็นสองระดับ:
//   - โครงสร้างผิด (ไม่ใช่ไฟล์เซฟ, กริดไม่เป็นสี่เหลี่ยมจัตุรัส 24–80, รหัสเมืองผิด/จำนวนเมืองผิด) → ปฏิเสธทั้งไฟล์ (SaveError)
//   - ค่ารายฟิลด์ผิดหรือขาด → ใช้ค่าตั้งต้น (เมืองเติมด้วย createKingdomObject) หรือตัดรายการนั้นทิ้ง แล้วบอกใน notes
// ผลลัพธ์คือ state/world ชุดใหม่ที่ครบถ้วน ไม่แตะ gameState ปัจจุบัน (ตัวสลับอยู่ใน game/persistence/save.js)
// ห้าม import UI/render/IsometricWorld
import { z } from 'zod';
import { BUILDING_BLUEPRINTS, TECH_TREE } from '@/game/config/buildings';
import { PROFESSIONS } from '@/game/config/professions';
import { KINGDOM_IDS, KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { AI_MODES, createKingdomObject, DEFAULT_STATE, MAX_KINGDOM_NAME, SAVE_VERSION } from '@/game/core/defaults';
import { MAIN_QUEST_IDS, QUEST_BASE_KEYS, QUEST_IDS, TIMED_QUEST_IDS, nextQuestId } from '@/game/config/quests';
import { ACTIVITY_PATTERN } from '@/game/ai/dialogue/activity';
import { LEGACY_BIOME } from '@/game/config/mapObjects';
import { BALANCE } from '@/game/config/balance';
import { VICTORY_KINDS } from '@/game/config/victory';
import { dayFloat, START_MINUTES } from '@/game/core/clock';
import { LOG_LIMITS } from '@/game/core/logs';

export const MIN_MAP_SIZE = 24;
export const MAX_MAP_SIZE = 80;
export const MIN_KINGDOMS = 2;
export const MAX_KINGDOMS = 5;
/** เพดานจำนวนรายการ กันไฟล์ใหญ่ผิดปกติทำให้เกมช้า */
export const LIST_LIMITS = Object.freeze({ agents: 3000, monsters: 600, drops: 600, history: 2000 });
/** ถ้าช่องในกริดเสียเกินสัดส่วนนี้ ถือว่าไฟล์เสียหาย */
const MAX_BROKEN_TILE_RATIO = 0.1;

export const PERSONALITIES = [...new Set(Object.values(KINGDOM_PALETTES).map((p) => p.personality))];
export const RATION_KEYS = ['frugal', 'normal', 'generous'];
// รูปแบบเดียวกับ rationLabel() ใน game/sim/systems/economy.js (economy.onReset เขียน k.ration ใหม่จาก rationKey อยู่แล้ว)
export const RATION_LABELS = { frugal: 'ประหยัด (คนละ 1 หน่วย/วัน)', normal: 'ปกติ (คนละ 1.5 หน่วย/วัน)', generous: 'อิ่มหนำ (คนละ 2 หน่วย/วัน)' };
/** ป้ายปันส่วนแบบเก่าที่ต้องแปลงเป็นป้ายใหม่ตอนโหลด ("ฟุ่มเฟือย" เปลี่ยนเป็น "อิ่มหนำ" ตาม ENGINE.md §16) */
const LEGACY_RATION_LABEL = /ฟุ่มเฟือย/;
export const RESOURCE_KEYS = ['food', 'wood', 'stone', 'gold', 'herbs'];
// 'house' (บ้านอัปเกรดได้ ENGINE.md §18) ใส่ไว้เสมอ เผื่อ config ยังไม่ได้ย้ายมาใช้ชนิดนี้
export const BUILDING_TYPES = [...new Set(['townhall', 'house', ...Object.keys(BUILDING_BLUEPRINTS)])];
/** ระดับบ้าน (Building.level) — มีเฉพาะ type 'house' */
export const HOUSE_MAX_LEVEL = 4;
const TECH_IDS = new Set(TECH_TREE.map((t) => t.id));
const PROFESSION_IDS = Object.keys(PROFESSIONS);
const TERRAINS = ['grass', 'water', 'mountain'];
const DIRS = ['SE', 'SW', 'NE', 'NW'];
const TIERS = ['small', 'medium', 'rare'];

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z][a-z0-9_]{0,31}$/;
const HEX = /^#[0-9a-fA-F]{3,8}$/;

/** ข้อผิดพลาดที่แสดงให้ผู้เล่นเห็นได้ตรงๆ (ข้อความไทย) */
export class SaveError extends Error {
  constructor(reason) {
    super(reason);
    this.name = 'SaveError';
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------
// ตัวช่วยทำความสะอาด
// ---------------------------------------------------------------------------
// อักขระควบคุม, zero-width space และตัวสลับทิศทางข้อความ (กันชื่อหลอกตา) — คง ZWJ/ZWNJ ไว้ให้อีโมจิ
const UNSAFE_CHARS = /[\u0000-\u001f\u007f-\u009f​‎‏‪-‮⁦-⁩﻿]/g;

/** ข้อความล้วนบรรทัดเดียว ตัดตามจำนวนตัวอักษร (code point) ไม่ให้อีโมจิขาดครึ่ง */
export function cleanText(value, max) {
  const s = String(value ?? '').replace(UNSAFE_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...s];
  return chars.length > max ? chars.slice(0, max).join('') : s;
}

export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const finite = (v) => typeof v === 'number' && Number.isFinite(v);

const text = (max, fallback) => z.string().transform((s) => cleanText(s, max)).catch(fallback);
const num = (fallback, min = -Infinity, max = Infinity) => z.number().transform((n) => clamp(n, min, max)).catch(fallback);
const int = (fallback, min, max) => z.number().transform((n) => clamp(Math.round(n), min, max)).catch(fallback);
const bool = (fallback) => z.boolean().catch(fallback);
const hex = (fallback) => z.string().regex(HEX).catch(fallback);
const jsonRecord = z.record(z.string(), z.unknown());

/** id จากไฟล์ (ตัวเลขของ v4 แปลงเป็นข้อความก่อน) — undefined ถ้าไม่ปลอดภัย */
const idOf = (v) => {
  const s = typeof v === 'number' && Number.isInteger(v) ? String(v) : v;
  return typeof s === 'string' && SAFE_ID.test(s) ? s : undefined;
};

// ---------------------------------------------------------------------------
// schema ของไฟล์ (ระดับโครงสร้าง: ผิดแล้วปฏิเสธ)
// ---------------------------------------------------------------------------
export const saveFileV5Schema = z.object({
  version: z.literal(SAVE_VERSION),
  gameState: jsonRecord,
  world: z.object({
    grid: z.array(z.unknown()),
    agents: z.array(z.unknown()).catch([]),
    monsters: z.array(z.unknown()).catch([]),
    drops: z.array(z.unknown()).catch([]),
  }),
});

const gridShapeSchema = z
  .array(z.array(z.unknown()))
  .min(MIN_MAP_SIZE)
  .max(MAX_MAP_SIZE)
  .refine((g) => g.every((row) => row.length === g.length), 'กริดต้องเป็นสี่เหลี่ยมจัตุรัส');

const overlaysDefault = DEFAULT_STATE.overlays;
const gameStateSchema = z.object({
  seed: z.union([z.number().int(), z.string().transform((s) => cleanText(s, 64)).pipe(z.string().min(1))]).catch(DEFAULT_STATE.seed),
  mapSize: z.number().optional().catch(undefined),
  minutes: z.number().min(0).max(1e9).transform(Math.floor).catch(START_MINUTES),
  speed: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(4)]).catch(1),
  activeKingdom: z.string().optional().catch(undefined),
  playerKingdom: z.string().optional().catch(undefined),
  victory: z.unknown().optional(),
  // รอบ C (§21): สงคราม/สัญญา (ตรวจรายรายการใน sanitizeWars/sanitizePacts) + ความยากของ AI คู่แข่ง
  wars: z.array(z.unknown()).catch([]),
  pacts: z.array(z.unknown()).catch([]),
  aiDifficulty: z.enum(['easy', 'normal', 'hard']).catch('normal'),
  overlays: z
    .object({ territory: bool(overlaysDefault.territory), grid: bool(overlaysDefault.grid), fog: bool(overlaysDefault.fog), sfx: bool(overlaysDefault.sfx) })
    .catch({ ...overlaysDefault }),
  relations: jsonRecord.catch({}),
  kingdoms: jsonRecord,
  aiLogs: z.array(z.unknown()).catch([]),
  aiChatLogs: z.array(z.unknown()).catch([]),
  eventLogs: z.array(z.unknown()).catch([]),
  kingdomLogs: jsonRecord.catch({}),
  history: z.array(z.unknown()).catch([]),
  rngState: z.number().int().min(0).max(0xffffffff).nullable().catch(null),
  nextId: z.number().int().min(1).catch(1),
});

// ---------------------------------------------------------------------------
// อาณาจักร (ค่าที่ขาด/ผิด → ค่าจาก createKingdomObject)
// ---------------------------------------------------------------------------
const opt = (schema) => schema.optional().catch(undefined);
const kingdomPatchSchema = z.object({
  name: opt(z.string().transform((s) => cleanText(s, MAX_KINGDOM_NAME)).pipe(z.string().min(1))),
  personality: opt(z.enum(PERSONALITIES)),
  // เจ้าของในโหมดออนไลน์ (game server ตั้ง) ผิดรูปแบบ → null = AI คุม
  owner: z
    .object({
      userId: z.string().transform((s) => cleanText(s, 100)).pipe(z.string().min(1)),
      name: z.string().transform((s) => cleanText(s, 100)),
    })
    .nullable()
    .catch(null),
  pop: opt(z.number().transform((n) => clamp(Math.round(n), 0, 1e6))),
  beds: opt(z.number().transform((n) => clamp(Math.round(n), 0, 1e6))),
  sickCount: opt(z.number().transform((n) => clamp(Math.round(n), 0, 1e6))),
  happiness: opt(z.number().transform((n) => clamp(n, 0, 100))),
  unrest: opt(z.number().transform((n) => clamp(n, 0, 100))),
  tax: opt(z.number().transform((n) => clamp(Math.round(n), 0, 30))),
  rationKey: opt(z.enum(RATION_KEYS)),
  ration: opt(z.string().transform((s) => cleanText(s, 60)).pipe(z.string().min(1))),
  resources: opt(jsonRecord),
  rates: opt(jsonRecord),
  techs: opt(z.array(z.unknown())),
  crystals: opt(jsonRecord),
  guildExp: opt(z.number().min(0)),
  huntMode: opt(z.boolean()),
  econ: opt(jsonRecord),
  society: opt(jsonRecord),
  diplo: opt(jsonRecord),
  ai: opt(jsonRecord),
  statusText: opt(z.string().transform((s) => cleanText(s, 120))),
  lastThought: opt(z.string().transform((s) => cleanText(s, 400))),
  lastAction: opt(z.string().transform((s) => cleanText(s, 200))),
});

function sanitizeKingdom(id, raw, kingdomSet) {
  const p = kingdomPatchSchema.parse(isPlainObject(raw) ? raw : {});
  const k = createKingdomObject(id, { name: p.name, personality: p.personality });
  k.owner = p.owner ? { userId: p.owner.userId, name: p.owner.name } : null;
  for (const key of ['pop', 'beds', 'sickCount', 'happiness', 'unrest', 'tax', 'rationKey', 'guildExp', 'huntMode', 'statusText', 'lastThought', 'lastAction']) {
    if (p[key] !== undefined) k[key] = p[key];
  }
  k.ration = p.ration && !LEGACY_RATION_LABEL.test(p.ration) ? p.ration : RATION_LABELS[k.rationKey];
  for (const r of RESOURCE_KEYS) {
    const v = p.resources?.[r];
    if (finite(v)) k.resources[r] = Math.max(0, v);
    const rate = p.rates?.[r];
    if (finite(rate)) k.rates[r] = rate;
  }
  for (const tier of TIERS) {
    const v = p.crystals?.[tier];
    if (finite(v)) k.crystals[tier] = Math.max(0, Math.floor(v));
  }
  if (p.techs) k.techs = [...new Set(p.techs.filter((t) => typeof t === 'string' && TECH_IDS.has(t)))];
  // กล่องข้อมูลภายในของแต่ละระบบ: รับเป็น object JSON (เจ้าของระบบตรวจรายละเอียดเองใน onReset)
  for (const box of ['econ', 'society', 'diplo']) if (p[box]) k[box] = p[box];
  // บัญชีแค้น/บุญคุณ (§21 ①) ตรวจรายคู่ — ส่วนอื่นของ diplo ส่งต่อให้ ensureDiplo (ผู้ช้วย6) ซ่อมเอง
  if (p.diplo && 'ledger' in p.diplo) k.diplo = { ...p.diplo, ledger: sanitizeLedger(p.diplo.ledger, id, kingdomSet) };
  if (p.ai) k.ai = sanitizeAi(p.ai, k.ai);
  // ภารกิจ (§19): มีเฉพาะเมืองที่ระบบภารกิจเริ่มให้แล้ว — ไม่มีช่องนี้ในไฟล์ = ไม่ใส่ (ระบบเริ่มให้เองใน onReset)
  if (isPlainObject(raw) && 'quest' in raw) k.quest = sanitizeQuest(raw.quest);
  // ความคืบหน้าทางชนะ (§21 ④) ไม่มีช่องนี้ = ไม่ใส่ (ระบบทางชนะเริ่มให้ใน onReset)
  if (isPlainObject(raw) && 'victoryProgress' in raw) k.victoryProgress = sanitizeVictoryProgress(raw.victoryProgress);
  return k;
}

// ---------------------------------------------------------------------------
// AI ของเมือง (§19): mode / manual / playerMode / memory.advice — ฟิลด์ภายในอื่นของ AI ส่งต่อตามเดิม
// ---------------------------------------------------------------------------
export const AI_MANUAL_KEYS = Object.freeze(['tax', 'ration', 'labor', 'hunt']);
const PLAYER_MODES = ['advisor', 'off'];
export const ADVICE_LIMIT = 3;
const COMMAND_NAME = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const ADVICE_KEY = /^[A-Za-z0-9_:.-]{1,80}$/;

const adviceSchema = z.object({
  id: z.string().regex(SAFE_ID),
  key: z.string().regex(ADVICE_KEY),
  command: z.string().regex(COMMAND_NAME),
  // พารามิเตอร์ของคำสั่ง: ตอนผู้เล่นกดรับ executeCommand ตรวจใหม่ทุกครั้ง จึงรับเป็น object JSON
  params: jsonRecord.catch({}),
  title: z.string().transform((s) => cleanText(s, 120)).pipe(z.string().min(1)),
  reason: text(300, ''),
  cost: jsonRecord.catch({}),
  createdAt: z.number().min(0).catch(0),
  expiresAt: z.number().min(0),
});

/** คำแนะนำของที่ปรึกษา ≤ ADVICE_LIMIT รายการ (ผิดรูปแบบ/id ซ้ำ → ตัดทิ้ง) */
function sanitizeAdvice(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    if (out.length >= ADVICE_LIMIT) break;
    const r = isPlainObject(raw) ? adviceSchema.safeParse(raw) : null;
    if (!r?.success || seen.has(r.data.id)) continue;
    seen.add(r.data.id);
    const cost = {};
    for (const key of RESOURCE_KEYS) if (finite(r.data.cost[key]) && r.data.cost[key] > 0) cost[key] = r.data.cost[key];
    const item = { ...r.data, cost };
    // ยังขาดของ (ผู้ช้วย6 คำนวณใหม่ทุกชั่วโมง): waitingFor { ทรัพยากร: จำนวน > 0 } + etaHours (ชั่วโมง ≥ 0 | null = ของไม่เพิ่ม)
    // มีเฉพาะเมื่อไฟล์มีและถูกต้อง ผิดรูปแบบ → ตัดทั้งคู่
    const wait = isPlainObject(raw.waitingFor) ? raw.waitingFor : null;
    if (wait) {
      const waitingFor = {};
      for (const key of RESOURCE_KEYS) if (finite(wait[key]) && wait[key] > 0) waitingFor[key] = Math.ceil(wait[key]);
      const eta = raw.etaHours === null ? null : finite(raw.etaHours) && raw.etaHours >= 0 ? Math.ceil(raw.etaHours) : undefined;
      if (Object.keys(waitingFor).length && eta !== undefined) Object.assign(item, { waitingFor, etaHours: eta });
    }
    out.push(item);
  }
  return out;
}

function sanitizeAi(ai, base) {
  // mode ผิด/ไม่มี → ดูจาก enabled เดิม (true = auto, false = off) → ค่าตั้งต้น
  const mode = AI_MODES.includes(ai.mode) ? ai.mode : typeof ai.enabled === 'boolean' ? (ai.enabled ? 'auto' : 'off') : base.mode;
  const manualPolicy = typeof ai.manualPolicy === 'boolean' ? ai.manualPolicy : base.manualPolicy;
  const rawManual = isPlainObject(ai.manual) ? ai.manual : null;
  const manual = {};
  for (const key of AI_MANUAL_KEYS) {
    // ไม่มี manual เลย (ไฟล์เก่า): manualPolicy true = ผู้เล่นเคยตั้งภาษี/ปันส่วนเอง
    manual[key] = typeof rawManual?.[key] === 'boolean' ? rawManual[key] : !rawManual && manualPolicy && (key === 'tax' || key === 'ration');
  }
  const memory = isPlainObject(ai.memory) ? { ...ai.memory } : {};
  if ('advice' in memory) memory.advice = sanitizeAdvice(memory.advice);
  const out = {
    ...ai,
    mode,
    enabled: mode === 'auto', // ฟิลด์เดิม เก็บให้ตรงกับ mode ช่วงย้ายระบบ (core/defaults.js)
    manualPolicy,
    manual,
    nextThinkAt: finite(ai.nextThinkAt) ? ai.nextThinkAt : base.nextThinkAt,
    memory,
  };
  // โหมดที่ผู้เล่นเลือกไว้ (ใช้คืนค่าเมื่อเจ้าของกลับมาออนไลน์) ไม่มี/ผิด → ไม่ใส่
  if (PLAYER_MODES.includes(ai.playerMode)) out.playerMode = ai.playerMode;
  else delete out.playerMode;
  return out;
}

// ---------------------------------------------------------------------------
// ภารกิจ (§19): { active, done, base, streak, progress?, timed? } — id ที่ไม่รู้จัก (ภารกิจที่เลิกใช้) ตัดทิ้ง
// ---------------------------------------------------------------------------
const QUEST_ID_SET = new Set(QUEST_IDS);
const MAIN_QUEST_ID_SET = new Set(MAIN_QUEST_IDS);
const TIMED_QUEST_ID_SET = new Set(TIMED_QUEST_IDS);
const STREAK_LIMIT = 16;
const nonNegInt = (v) => (finite(v) ? clamp(Math.round(v), 0, 1e9) : 0);

export function sanitizeQuest(raw) {
  if (!isPlainObject(raw)) return null;
  const done = [...new Set((Array.isArray(raw.done) ? raw.done : []).filter((id) => QUEST_ID_SET.has(id)))];
  const doneSet = new Set(done);
  // active ต้องเป็นข้อสายหลักที่ยังไม่ทำ: ไม่รู้จัก/ทำไปแล้ว/เป็นข้อรอเวลา (เซฟก่อนแยกสาย) → ข้อสายหลักถัดไป (null = ครบแล้ว)
  const active = MAIN_QUEST_ID_SET.has(raw.active) && !doneSet.has(raw.active) ? raw.active : nextQuestId(doneSet);
  const base = {};
  for (const key of QUEST_BASE_KEYS) base[key] = nonNegInt(raw.base?.[key]);
  const streak = {};
  if (isPlainObject(raw.streak)) {
    for (const [key, v] of Object.entries(raw.streak)) {
      if (Object.keys(streak).length >= STREAK_LIMIT) break;
      if (SLUG.test(key)) streak[key] = nonNegInt(v);
    }
  }
  const quest = { active, done, base, streak };
  // ความคืบหน้าที่ระบบนับไว้ล่าสุด (ให้ UI อ่านจาก state ได้ทันที) — ระบบนับใหม่ใน onReset อยู่แล้ว
  const pr = raw.progress;
  if (isPlainObject(pr) && finite(pr.cur) && finite(pr.max) && pr.max > 0) quest.progress = { cur: clamp(Math.round(pr.cur), 0, 1e9), max: Math.round(pr.max) };
  // ความคืบหน้าข้อรอเวลา { [id]: { cur, max } } เฉพาะข้อรอเวลาที่รู้จักและยังไม่สำเร็จ
  if (isPlainObject(raw.timed)) {
    quest.timed = {};
    for (const [id, p] of Object.entries(raw.timed)) {
      if (TIMED_QUEST_ID_SET.has(id) && !doneSet.has(id) && isPlainObject(p) && finite(p.cur) && finite(p.max) && p.max > 0) {
        quest.timed[id] = { cur: clamp(Math.round(p.cur), 0, 1e9), max: Math.round(p.max) };
      }
    }
  }
  return quest;
}

/** ผู้ชนะของโลก (§21): { kingdomId, kind, day } หรือ null — ทางชนะที่ไม่รู้จัก/เมืองที่ไม่มีอยู่ → null */
function sanitizeVictory(raw, kingdomSet) {
  if (!isPlainObject(raw) || !kingdomSet.has(raw.kingdomId) || !VICTORY_KINDS.includes(raw.kind)) return null;
  return { kingdomId: raw.kingdomId, kind: raw.kind, day: Math.max(1, nonNegInt(raw.day)) };
}

// ---------------------------------------------------------------------------
// รอบ C (§21): แค้น/บุญคุณ, สงคราม, สัญญา, ความคืบหน้าทางชนะ — ระบบของผู้ช้วย6 (การทูต) / ผู้ช่วย2 (ทางชนะ)
// ช่องที่ไม่มีในไฟล์ไม่เติมให้ (เจ้าของระบบเติมค่าตั้งต้นเอง) → เซฟ → โหลด → เซฟ ได้ไฟล์เดิม
// ---------------------------------------------------------------------------
export const WAR_STATUSES = Object.freeze(['declared', 'paid', 'cancelled', 'won', 'lost']);
export const PACT_TYPES = Object.freeze(['alliance', 'nonaggression']);
export const DIPLO_LIMITS = Object.freeze({ wars: 40, pacts: 20 });
const EXTRA_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/;
const EXTRA_LIMIT = 16;

/** นาทีเกม ≥ 0 หรือ null | undefined = ผิดรูปแบบ */
const minutesOrNull = (v) => (v === null ? null : finite(v) && v >= 0 ? v : undefined);

/** ทรัพยากรที่มีค่า > 0 (ปัดเป็นจำนวนเต็ม) — {} ถ้าไม่มี */
function resourceBag(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const key of RESOURCE_KEYS) if (finite(raw[key]) && raw[key] > 0) out[key] = Math.round(raw[key]);
  return out;
}

/** ฟิลด์เพิ่มเติมที่ schema ไม่รู้จัก: ส่งต่อเฉพาะค่าเดี่ยว (ตัวเลข/boolean/null/ข้อความสั้น) — ของซ้อนตัดทิ้ง */
function scalarExtras(raw, known) {
  const out = {};
  let n = 0;
  for (const [key, v] of Object.entries(raw)) {
    if (n >= EXTRA_LIMIT) break;
    if (known.has(key) || !EXTRA_KEY.test(key)) continue;
    if (v === null || typeof v === 'boolean' || finite(v)) out[key] = v;
    else if (typeof v === 'string') out[key] = cleanText(v, 120);
    else continue;
    n++;
  }
  return out;
}

/** เรียง key ตามไฟล์เดิม (key ที่ไฟล์ไม่มีต่อท้าย) ให้ JSON หลังโหลดเหมือนเดิม */
function inOrderOf(raw, out) {
  const ordered = {};
  for (const key of Object.keys(raw)) if (key in out) ordered[key] = out[key];
  for (const key of Object.keys(out)) if (!(key in ordered)) ordered[key] = out[key];
  return ordered;
}

const LEDGER_FIELDS = new Set(['grudge', 'gratitude', 'wars', 'tilesLost', 'lastHostileAt', 'lastKindAt']);

/** kingdom.diplo.ledger[otherId] = { grudge 0–100, gratitude 0–100, wars, tilesLost, lastHostileAt, lastKindAt } */
export function sanitizeLedger(raw, selfId, kingdomSet) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [other, e] of Object.entries(raw)) {
    if (other === selfId || !kingdomSet.has(other) || !isPlainObject(e)) continue;
    const entry = scalarExtras(e, LEDGER_FIELDS);
    for (const key of ['grudge', 'gratitude']) if (key in e) entry[key] = finite(e[key]) ? clamp(e[key], 0, 100) : 0;
    for (const key of ['wars', 'tilesLost']) if (key in e) entry[key] = nonNegInt(e[key]);
    for (const key of ['lastHostileAt', 'lastKindAt']) if (key in e) entry[key] = minutesOrNull(e[key]) ?? null;
    out[other] = inOrderOf(e, entry);
  }
  return out;
}

const WAR_FIELDS = new Set(['id', 'attacker', 'defender', 'demand', 'declaredAt', 'battleAt', 'status', 'allies', 'stance', 'front', 'forecast', 'endedAt', 'result']);
const FORECAST_FIELDS = new Set(['attack', 'defense', 'attackerWin', 'updatedAt']);
const RESULT_FIELDS = new Set(['won', 'gained', 'loot', 'attack', 'defense', 'paid']);

/** ช่องบนแผนที่ { gx, gy } ที่อยู่ในกริด หรือ null */
const pointIn = (raw, size) => (isPlainObject(raw) && Number.isInteger(raw.gx) && Number.isInteger(raw.gy) && raw.gx >= 0 && raw.gy >= 0 && raw.gx < size && raw.gy < size ? { gx: raw.gx, gy: raw.gy } : null);

function sanitizeForecast(raw) {
  if (!isPlainObject(raw)) return null;
  const out = scalarExtras(raw, FORECAST_FIELDS);
  for (const key of ['attack', 'defense', 'updatedAt']) if (finite(raw[key])) out[key] = raw[key];
  if (finite(raw.attackerWin)) out.attackerWin = clamp(raw.attackerWin, 0, 1);
  return inOrderOf(raw, out);
}

function sanitizeWarResult(raw) {
  if (!isPlainObject(raw) || typeof raw.won !== 'boolean') return null;
  const out = scalarExtras(raw, RESULT_FIELDS);
  out.won = raw.won;
  if ('gained' in raw) out.gained = nonNegInt(raw.gained);
  if ('loot' in raw) out.loot = resourceBag(raw.loot);
  for (const key of ['attack', 'defense']) if (finite(raw[key])) out[key] = raw[key];
  if (typeof raw.paid === 'boolean' || (finite(raw.paid) && raw.paid >= 0)) out.paid = raw.paid;
  return inOrderOf(raw, out);
}

/** สงครามหนึ่งรายการ (§21 ②) — คู่กรณีไม่มีอยู่/ซ้ำกัน, สถานะไม่รู้จัก, ไม่มี id/เวลาประกาศ → null (ตัดทิ้ง) */
function sanitizeWar(raw, kingdomSet, size) {
  if (!isPlainObject(raw)) return null;
  const id = idOf(raw.id);
  const { attacker, defender, status } = raw;
  if (!id || !kingdomSet.has(attacker) || !kingdomSet.has(defender) || attacker === defender || !WAR_STATUSES.includes(status)) return null;
  if (!finite(raw.declaredAt) || raw.declaredAt < 0) return null;
  const declaredAt = raw.declaredAt;
  // พันธมิตรแต่ละฝั่ง: เมืองที่มีอยู่ ไม่ใช่คู่กรณี และไม่อยู่สองฝั่งพร้อมกัน
  const used = new Set([attacker, defender]);
  const side = (list) => (Array.isArray(list) ? list : []).filter((k) => kingdomSet.has(k) && !used.has(k) && used.add(k));
  const allies = isPlainObject(raw.allies) ? raw.allies : {};
  const demand = resourceBag(raw.demand);
  const war = {
    ...scalarExtras(raw, WAR_FIELDS),
    id,
    attacker,
    defender,
    demand: Object.keys(demand).length ? demand : null,
    declaredAt,
    battleAt: finite(raw.battleAt) ? Math.max(declaredAt, raw.battleAt) : declaredAt,
    status,
    allies: { attacker: side(allies.attacker), defender: side(allies.defender) },
  };
  if ('stance' in raw) war.stance = raw.stance === 'fight' ? 'fight' : null;
  if ('front' in raw) war.front = pointIn(raw.front, size);
  if ('forecast' in raw) war.forecast = sanitizeForecast(raw.forecast);
  if ('endedAt' in raw) war.endedAt = minutesOrNull(raw.endedAt) ?? null;
  if ('result' in raw) war.result = sanitizeWarResult(raw.result);
  return inOrderOf(raw, war);
}

/** gameState.wars ≤ DIPLO_LIMITS.wars: id ซ้ำ → อันแรก | เกินเพดาน → เก็บสงครามที่ยังไม่จบก่อน แล้วที่จบล่าสุด */
export function sanitizeWars(list, kingdomSet, size) {
  const seen = new Set();
  let wars = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const w = sanitizeWar(raw, kingdomSet, size);
    if (!w || seen.has(w.id)) continue;
    seen.add(w.id);
    wars.push(w);
  }
  if (wars.length > DIPLO_LIMITS.wars) {
    const keep = new Set(wars.filter((w) => w.status === 'declared').slice(0, DIPLO_LIMITS.wars));
    const endedAt = (w) => (finite(w.endedAt) ? w.endedAt : w.declaredAt);
    const ended = wars.filter((w) => w.status !== 'declared').sort((a, b) => endedAt(b) - endedAt(a));
    for (const w of ended) {
      if (keep.size >= DIPLO_LIMITS.wars) break;
      keep.add(w);
    }
    wars = wars.filter((w) => keep.has(w));
  }
  return wars;
}

const PACT_FIELDS = new Set(['id', 'a', 'b', 'type', 'since', 'until']);

/** gameState.pacts ≤ DIPLO_LIMITS.pacts — { id?, a, b, type, since, until (null = ไม่มีกำหนด) } คู่+ชนิดเดิมซ้ำ → อันแรก */
export function sanitizePacts(list, kingdomSet) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (out.length >= DIPLO_LIMITS.pacts) break;
    if (!isPlainObject(raw)) continue;
    const { a, b, type } = raw;
    if (!kingdomSet.has(a) || !kingdomSet.has(b) || a === b || !PACT_TYPES.includes(type)) continue;
    const id = idOf(raw.id);
    if (raw.id !== undefined && !id) continue;
    const since = finite(raw.since) && raw.since >= 0 ? raw.since : 0;
    const until = raw.until === undefined || raw.until === null ? null : finite(raw.until) && raw.until >= since ? raw.until : undefined;
    if (until === undefined) continue;
    const key = `${[a, b].sort().join('-')}:${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const pact = { ...scalarExtras(raw, PACT_FIELDS), a, b, type, since, until };
    if (id) pact.id = id;
    out.push(inOrderOf(raw, pact));
  }
  return out;
}

/** kingdom.victoryProgress = { <kind>: { streak, value 0–100, noticeDay? } } เฉพาะทางชนะที่รู้จัก */
export function sanitizeVictoryProgress(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const kind of VICTORY_KINDS) {
    const p = raw[kind];
    if (!isPlainObject(p)) continue;
    const entry = { streak: nonNegInt(p.streak), value: finite(p.value) ? clamp(Math.round(p.value), 0, 100) : 0 };
    if (finite(p.noticeDay)) entry.noticeDay = nonNegInt(p.noticeDay);
    out[kind] = entry;
  }
  return out;
}

function sanitizeRelations(raw, ids) {
  const out = {};
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = [ids[i], ids[j]].sort();
      const v = raw[`${a}-${b}`] ?? raw[`${b}-${a}`];
      out[`${a}-${b}`] = finite(v) ? clamp(v, -100, 100) : 0;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// โลก: ช่อง, ชาวเมือง, มอนสเตอร์, ของตก
// ---------------------------------------------------------------------------
const tileObjectSchema = z
  .object({ type: z.string().regex(SLUG), amount: z.number().min(0), maxAmount: z.number().min(0).optional() })
  .transform((o) => ({ type: o.type, amount: o.amount, maxAmount: Math.max(o.amount, o.maxAmount ?? o.amount) }));

const buildingSchema = z.object({
  id: z.unknown().optional(),
  type: z.enum(BUILDING_TYPES),
  kingdom: z.enum(KINGDOM_IDS),
  door: z.object({ gx: z.number().int(), gy: z.number().int() }).optional().catch(undefined),
  level: z.number().optional().catch(undefined),
  // เสียหายจากสงคราม (§21 ผู้ช่วย3): นาทีงานซ่อมที่เหลือ/ทั้งหมด — ผิดรูปแบบ → ไม่มีความเสียหาย
  damage: z.object({ left: z.number(), total: z.number() }).optional().catch(undefined),
});

// เขต (ENGINE.md §20 ธีมโอเอซิส): ชื่อเขตเดิม mint → oasis, amber → desert — แปลงเมื่อตัวสร้างแผนที่ใช้เขตใหม่แล้ว
// (ดูจาก balance.world.objects.oasis ของผู้ช่วย3 — ตาราง LEGACY_BIOME อยู่ใน game/config/mapObjects.js) ก่อนหน้านั้นคงชื่อเดิม ให้เซฟ/โหลดกลางทางได้ผลเท่าเล่นต่อเนื่อง
export const THEME_BIOMES_LIVE = Boolean(BALANCE.world?.objects?.oasis);
const DEFAULT_BIOME = THEME_BIOMES_LIVE ? 'oasis' : 'mint';
const biomeOf = (b) => (THEME_BIOMES_LIVE ? LEGACY_BIOME[b] ?? b : b);

const tileSchema = z.object({
  terrain: z.enum(TERRAINS).catch('grass'),
  biome: z.string().regex(SLUG).transform(biomeOf).catch(DEFAULT_BIOME),
  deco: num(0, 0, 1),
  // หน้าผาใช้ balance.world.map.cliffElevation (24) เผื่อไว้กว้างๆ ห้ามบีบจนภูเขาเตี้ยลงหลังโหลด
  elevation: num(0, -64, 64),
  hasWaterfall: bool(false),
  object: tileObjectSchema.nullable().catch(null),
  building: buildingSchema.nullable().catch(null),
  owner: z.enum(KINGDOM_IDS).nullable().catch(null),
  explored: bool(true),
  reserved: z.literal('plaza').nullable().catch(null),
  regrow: z.object({ type: z.string().regex(SLUG), at: z.number() }).optional().catch(undefined),
});

const agentSchema = z.object({
  name: text(MAX_KINGDOM_NAME, 'ชาวเมือง'),
  kingdom: z.enum(KINGDOM_IDS),
  gx: z.number(),
  gy: z.number(),
  dir: z.enum(DIRS).catch('SE'),
  walkPhase: num(0),
  state: z.string().regex(/^[A-Za-z_]{1,24}$/).catch('IDLE'),
  profession: z.enum(PROFESSION_IDS).catch('villager'),
  rank: int(1, 1, 3),
  achProgress: num(0, 0),
  inGuild: bool(false),
  isSick: bool(false),
  carrying: z.string().regex(/^[a-z0-9_]{1,32}$/).nullable().catch(null),
  skinTone: hex('#ffedd5'),
  hairColor: hex('#78350f'),
  casualColor: hex('#60a5fa'),
  age: num(20, 0, 200),
  // กิจกรรมตอนนี้ (รหัสสั้น §19: gather:oak, work:farm, sleep ...) ไม่มี = ระบบตั้งให้ใน step ถัดไป | ผิดรูปแบบ → 'idle'
  activity: z.string().regex(ACTIVITY_PATTERN).optional().catch('idle'),
});

/** ชื่อมอนสเตอร์ตามชนิด (balance.guild.monsterTypes ของผู้ช้วย5) */
const MONSTER_NAMES = new Map((BALANCE.guild?.monsterTypes ?? []).map((m) => [m.type, cleanText(m.name, MAX_KINGDOM_NAME)]));

const monsterSchema = z.object({
  type: z.string().regex(SLUG).catch('slime_blue'),
  name: text(MAX_KINGDOM_NAME, 'มอนสเตอร์'),
  gx: z.number(),
  gy: z.number(),
  hp: num(1, 0),
  maxHp: num(1, 1),
  atk: num(0, 0),
  tier: z.enum(TIERS).catch('small'),
  hitFlash: num(0, 0),
  animOffset: num(0),
});

const dropSchema = z.object({
  gx: z.number(),
  gy: z.number(),
  tier: z.enum(TIERS).catch('small'),
  anim: num(0),
  kingdom: z.enum(KINGDOM_IDS).optional().catch(undefined),
});

/** ลบ key ที่เป็น undefined ออก (ให้ JSON ของเซฟ/โหลดซ้ำเหมือนเดิม) */
function compact(obj) {
  for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  return obj;
}

/**
 * ตรวจรายการ (agents/monsters/drops): ฟิลด์ตามสัญญาผ่าน schema, ฟิลด์ภายในอื่นๆ ส่งต่อเมื่อ passthrough
 * รายการที่ฟิลด์บังคับผิด (เช่นไม่มีตำแหน่ง, เมืองไม่มีอยู่) ถูกตัดทิ้ง
 */
function sanitizeList(list, schema, { limit, size, kingdomSet, passthrough, kingdomRequired }) {
  const shape = new Set(Object.keys(schema.shape));
  const out = [];
  let dropped = Math.max(0, list.length - limit);
  for (const raw of list.slice(0, limit)) {
    const parsed = isPlainObject(raw) ? schema.safeParse(raw) : null;
    const v = parsed?.success ? parsed.data : null;
    if (!v || !finite(v.gx) || !finite(v.gy) || (kingdomRequired && !kingdomSet.has(v.kingdom))) {
      dropped++;
      continue;
    }
    if (v.kingdom !== undefined && !kingdomSet.has(v.kingdom)) delete v.kingdom;
    v.gx = clamp(v.gx, 0, size - 1);
    v.gy = clamp(v.gy, 0, size - 1);
    const item = { id: idOf(raw.id), ...v };
    if ('hp' in item) item.hp = Math.min(item.hp, item.maxHp);
    if (passthrough) {
      for (const [key, value] of Object.entries(raw)) if (!shape.has(key) && key !== 'id') item[key] = value;
    }
    out.push(compact(item));
  }
  return { list: out, dropped };
}

function sanitizeGrid(rawGrid, kingdomSet) {
  const size = rawGrid.length;
  const grid = [];
  let broken = 0;
  let droppedBuildings = 0;
  for (let gx = 0; gx < size; gx++) {
    const row = [];
    for (let gy = 0; gy < size; gy++) {
      const raw = rawGrid[gx][gy];
      let t;
      if (isPlainObject(raw)) {
        t = tileSchema.parse(raw);
        if (raw.building != null && t.building === null) droppedBuildings++;
      } else {
        broken++;
        t = tileSchema.parse({});
      }
      if (t.owner && !kingdomSet.has(t.owner)) t.owner = null;
      if (t.building) {
        if (!kingdomSet.has(t.building.kingdom)) {
          t.building = null;
          droppedBuildings++;
        } else {
          // ประตูที่ไม่มี/อยู่นอกแผนที่/ทับตัวอาคาร → null ให้ระบบโลก (ผู้ช่วย3) หาประตูใหม่ใน onReset
          const d = t.building.door;
          const door = d && d.gx >= 0 && d.gy >= 0 && d.gx < size && d.gy < size && !(d.gx === gx && d.gy === gy) ? { gx: d.gx, gy: d.gy } : null;
          const b = t.building;
          t.building = { id: idOf(b.id), type: b.type, kingdom: b.kingdom, door, gx, gy };
          // บ้านมีระดับ 1–4 (ไม่มี/ผิด → 1, เกินช่วง → บีบ) ชนิดอื่นไม่มี level
          if (b.type === 'house') t.building.level = clamp(Math.round(finite(b.level) ? b.level : 1), 1, HOUSE_MAX_LEVEL);
          const dmg = b.damage;
          if (dmg && finite(dmg.left) && finite(dmg.total) && dmg.left > 0 && dmg.total >= dmg.left && dmg.total <= 1e6) t.building.damage = { left: dmg.left, total: dmg.total };
        }
      }
      row.push(compact({ gx, gy, ...t }));
    }
    grid.push(row);
  }
  if (broken > size * size * MAX_BROKEN_TILE_RATIO) throw new SaveError('ไฟล์เซฟเสียหาย: ข้อมูลแผนที่ผิดรูปแบบหลายจุด');
  return { grid, broken, droppedBuildings };
}

// ---------------------------------------------------------------------------
// บันทึกและประวัติ
// ---------------------------------------------------------------------------
const stampSchema = { day: num(1, 1), minutes: z.number().min(0).catch(undefined) };
const kingdomRef = z.enum(KINGDOM_IDS).nullable().catch(null);
const eventLogSchema = z.object({ ...stampSchema, text: z.string().transform((s) => cleanText(s, 300)).pipe(z.string().min(1)), kingdomId: kingdomRef });
const aiLogSchema = z.object({
  ...stampSchema,
  kingdomId: kingdomRef,
  kingdom: text(MAX_KINGDOM_NAME, ''),
  personality: opt(z.enum(PERSONALITIES)),
  thought: z.string().transform((s) => cleanText(s, 400)).pipe(z.string().min(1)),
  action: text(200, ''),
});
const chatLogSchema = z.object({
  ...stampSchema,
  id: z.string().regex(SAFE_ID).catch(undefined),
  kingdomId: kingdomRef,
  sender: text(MAX_KINGDOM_NAME, ''),
  color: hex('#94a3b8'),
  message: z.string().transform((s) => cleanText(s, 400)).pipe(z.string().min(1)),
  intent: z.string().regex(SLUG).catch('chat'),
  replyTo: z.string().regex(SAFE_ID).nullable().catch(null),
  // แชทของผู้เล่น (คำสั่ง say, ENGINE.md §17) — ไม่มี = แชทของ AI
  fromPlayer: opt(z.boolean()),
  author: opt(z.string().transform((s) => cleanText(s, 100)).pipe(z.string().min(1))),
  to: opt(z.enum(KINGDOM_IDS)),
});

function sanitizeLogs(list, schema, limit, kingdomSet) {
  const out = [];
  for (const raw of list) {
    if (out.length >= limit) break;
    const r = isPlainObject(raw) ? schema.safeParse(raw) : null;
    if (!r?.success) continue;
    const e = r.data;
    if (e.kingdomId && !kingdomSet.has(e.kingdomId)) e.kingdomId = null;
    if (e.to !== undefined && !kingdomSet.has(e.to)) e.to = undefined;
    if (e.minutes === undefined) e.minutes = Math.max(0, Math.round((e.day - 1) * 1440));
    out.push(compact(e));
  }
  return out;
}

/**
 * บันทึกแยกต่ออาณาจักร { [kingdomId]: entry[] } (game/core/logs.js appendKingdomLog)
 * เก็บเฉพาะอาณาจักรที่มีอยู่จริง ตรวจรายการด้วย schema เดียวกับ eventLogs และตัดที่ LOG_LIMITS.kingdomLogs
 */
function sanitizeKingdomLogs(raw, kingdomSet) {
  const out = {};
  for (const [id, list] of Object.entries(raw)) {
    if (!kingdomSet.has(id) || !Array.isArray(list)) continue;
    out[id] = sanitizeLogs(list, eventLogSchema, LOG_LIMITS.kingdomLogs, kingdomSet).map((e) => ({ ...e, kingdomId: id }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// id: ไม่ซ้ำกันทั้งไฟล์ และ nextId ต้องมากกว่าทุก id ที่มีอยู่ (กัน nextId ชนของเดิม)
// ---------------------------------------------------------------------------
function assignIds(groups, fileNextId, reserved = []) {
  const seen = new Set();
  let maxSuffix = 0;
  for (const id of reserved) {
    seen.add(id);
    const m = /_(\d+)$/.exec(id);
    if (m) maxSuffix = Math.max(maxSuffix, Number(m[1]));
  }
  for (const { items } of groups) {
    for (const item of items) {
      if (!item.id || seen.has(item.id)) {
        item.id = undefined;
        continue;
      }
      seen.add(item.id);
      const m = /_(\d+)$/.exec(item.id);
      if (m) maxSuffix = Math.max(maxSuffix, Number(m[1]));
    }
  }
  let next = Math.max(fileNextId, maxSuffix + 1);
  let reassigned = 0;
  for (const { items, prefix } of groups) {
    for (const item of items) {
      if (item.id) continue;
      let id;
      do id = `${prefix}_${next++}`;
      while (seen.has(id));
      seen.add(id);
      item.id = id;
      reassigned++;
    }
  }
  return { nextId: next, reassigned };
}

// ---------------------------------------------------------------------------
// ตัวสร้างหลัก
// ---------------------------------------------------------------------------
/**
 * สร้าง state + world ชุดใหม่จาก object ของไฟล์ v5 (หลัง JSON.parse) — throw SaveError เมื่อโครงสร้างผิด
 * @param {unknown} raw
 * @param {{ passthrough?: boolean }} [options] passthrough = ส่งต่อฟิลด์ภายในของ agents/monsters/drops (ปิดตอนแปลงจาก v4)
 * @returns {{ state: object, world: { grid, agents, monsters, drops }, notes: string[] }}
 */
export function buildFromSaveV5(raw, { passthrough = true } = {}) {
  const file = saveFileV5Schema.safeParse(raw);
  if (!file.success) {
    const path = file.error.issues[0]?.path?.[0];
    if (path === 'version') throw new SaveError('ไฟล์เซฟนี้เป็นเวอร์ชันที่เกมไม่รู้จัก');
    throw new SaveError('ไฟล์เซฟไม่ครบ: ไม่มีข้อมูลเกมหรือข้อมูลแผนที่');
  }
  const { gameState: rawState, world: rawWorld } = file.data;

  const shape = gridShapeSchema.safeParse(rawWorld.grid);
  if (!shape.success) {
    throw new SaveError(`ข้อมูลแผนที่ในไฟล์ไม่ถูกต้อง (ต้องเป็นตารางสี่เหลี่ยมจัตุรัสขนาด ${MIN_MAP_SIZE}–${MAX_MAP_SIZE} ช่อง)`);
  }
  const size = rawWorld.grid.length;

  const gsParsed = gameStateSchema.safeParse(rawState);
  if (!gsParsed.success) throw new SaveError('ไฟล์เซฟไม่มีข้อมูลอาณาจักร');
  const gs = gsParsed.data;

  const ids = Object.keys(gs.kingdoms);
  if (ids.length < MIN_KINGDOMS || ids.length > MAX_KINGDOMS || ids.some((id) => !KINGDOM_IDS.includes(id))) {
    throw new SaveError(`ข้อมูลอาณาจักรในไฟล์ไม่ถูกต้อง (ต้องมี ${MIN_KINGDOMS}–${MAX_KINGDOMS} อาณาจักร)`);
  }
  ids.sort((a, b) => KINGDOM_IDS.indexOf(a) - KINGDOM_IDS.indexOf(b));
  const kingdomSet = new Set(ids);
  const notes = [];

  const kingdoms = {};
  for (const id of ids) kingdoms[id] = sanitizeKingdom(id, gs.kingdoms[id], kingdomSet);

  const { grid, broken, droppedBuildings } = sanitizeGrid(rawWorld.grid, kingdomSet);
  const common = { size, kingdomSet, passthrough };
  const agents = sanitizeList(rawWorld.agents, agentSchema, { ...common, limit: LIST_LIMITS.agents, kingdomRequired: true });
  const monsters = sanitizeList(rawWorld.monsters, monsterSchema, { ...common, limit: LIST_LIMITS.monsters });
  // ชื่อมอนสเตอร์ตามชนิดจาก config ปัจจุบัน (ธีมเปลี่ยนชื่อได้โดย type คงเดิม — เซฟเก่าจะได้ชื่อใหม่ §20)
  for (const m of monsters.list) {
    const name = MONSTER_NAMES.get(m.type);
    if (name) m.name = name;
  }
  const drops = sanitizeList(rawWorld.drops, dropSchema, { ...common, limit: LIST_LIMITS.drops });

  const buildings = grid.flat().map((t) => t.building).filter(Boolean);
  const wars = sanitizeWars(gs.wars, kingdomSet, size);
  const pacts = sanitizePacts(gs.pacts, kingdomSet);
  const { nextId, reassigned } = assignIds(
    [
      { items: buildings, prefix: 'bld' },
      { items: agents.list, prefix: 'agent' },
      { items: monsters.list, prefix: 'mon' },
      { items: drops.list, prefix: 'drop' },
    ],
    gs.nextId,
    // id สงคราม/สัญญาถูกอ้างจากข้อเสนอในคิว จึงไม่ออก id ใหม่ให้ (ไม่มี id = ตัดทิ้งไปแล้ว) แต่ nextId ต้องข้าม id เหล่านี้
    [...wars, ...pacts].map((x) => x.id).filter(Boolean),
  );

  const minutes = gs.minutes;
  const state = {
    version: SAVE_VERSION,
    seed: gs.seed,
    mapSize: size,
    minutes,
    day: dayFloat(minutes),
    speed: gs.speed,
    activeKingdom: kingdomSet.has(gs.activeKingdom) ? gs.activeKingdom : ids[0],
    // เมืองของผู้เล่นโหมดคนเดียว (§19) ไม่มี/ไม่ถูก → K1 → เมืองแรก
    playerKingdom: kingdomSet.has(gs.playerKingdom) ? gs.playerKingdom : kingdomSet.has('K1') ? 'K1' : ids[0],
    overlays: gs.overlays,
    relations: sanitizeRelations(gs.relations, ids),
    kingdoms,
    aiLogs: sanitizeLogs(gs.aiLogs, aiLogSchema, LOG_LIMITS.aiLogs, kingdomSet),
    aiChatLogs: sanitizeLogs(gs.aiChatLogs, chatLogSchema, LOG_LIMITS.aiChatLogs, kingdomSet),
    eventLogs: sanitizeLogs(gs.eventLogs, eventLogSchema, LOG_LIMITS.eventLogs, kingdomSet),
    kingdomLogs: sanitizeKingdomLogs(gs.kingdomLogs, kingdomSet),
    history: gs.history.filter(isPlainObject).slice(-LIST_LIMITS.history),
    rngState: gs.rngState,
    nextId,
    wars,
    pacts,
    aiDifficulty: gs.aiDifficulty,
  };
  // ทางชนะ (จองไว้รอบ C): เก็บเฉพาะเมื่อไฟล์มีช่องนี้ ให้เซฟ → โหลด → เซฟได้ไฟล์เดิม
  if ('victory' in rawState) state.victory = sanitizeVictory(rawState.victory, kingdomSet);
  // แชทที่ไม่มี id (ไฟล์เก่า/เสีย) ใส่ id ที่ไม่ซ้ำให้
  state.aiChatLogs.forEach((c, i) => { if (!c.id) c.id = `c_load_${i}`; });

  if (gs.mapSize !== undefined && gs.mapSize !== size) notes.push(`ขนาดแผนที่ในไฟล์ (${gs.mapSize}) ไม่ตรงกับแผนที่จริง จึงใช้ขนาด ${size}×${size}`);
  const droppedParts = [
    [agents.dropped, 'ชาวเมือง'],
    [droppedBuildings, 'อาคาร'],
    [monsters.dropped, 'มอนสเตอร์'],
    [drops.dropped, 'ของตก'],
    [broken, 'ช่องแผนที่ (แทนด้วยหญ้า)'],
  ].filter(([n]) => n > 0);
  if (droppedParts.length) notes.push(`ตัดข้อมูลที่เสียหายออก: ${droppedParts.map(([n, label]) => `${label} ${n}`).join(', ')}`);
  if (reassigned > 0 && passthrough) notes.push(`แก้รหัสที่ซ้ำหรือไม่ปลอดภัย ${reassigned} รายการ`);

  return { state, world: { grid, agents: agents.list, monsters: monsters.list, drops: drops.list }, notes };
}
