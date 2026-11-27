// ผู้ดูแล: ผู้ช่วย2 — เซฟ/โหลดเกม (docs/ENGINE.md หัวข้อ 11, รูปแบบปัจจุบัน v7 — §19)
// ไฟล์: { version: SAVE_VERSION, gameState, world: { grid, agents, monsters, drops } } — ไม่มี key, ไม่มีข้อมูลกล้อง/การวาด
// UI เป็นคนดาวน์โหลด/อ่านไฟล์และแสดงข้อความเอง (ไฟล์นี้ไม่ import UI ไม่ส่ง toast)
//   เซฟ:  const text = serializeGame(); ดาวน์โหลดเป็น saveFileName()
//   โหลด: const res = loadGameFromText(await file.text()) → { ok: true, message, notes } | { ok: false, reason }
// โหลดสำเร็จ: สลับ state/world ทั้งชุด → simulation.reset() → emit('world:reset') | ไม่สำเร็จ: เกมเดิมไม่ถูกแตะ
// ไม่มี autosave ลง localStorage แล้ว (cleanupLegacyStorage ลบของเก่าที่ค้างในเบราว์เซอร์)
import { gameState, setGameState } from '@/game/core/state';
import { emit, EVENTS } from '@/game/core/events';
import { MAP_SIZE, updateKingdomSpawnsForMapSize } from '@/game/core/map';
import { dayNumber } from '@/game/core/clock';
import { SAVE_VERSION } from '@/game/core/defaults';
import { simulation } from '@/game/sim/Simulation';
import { buildFromSaveV5, SaveError, cleanText, isPlainObject } from '@/game/schemas/save';
import { convertV4, isV4Save, migrateV5toV6, migrateV6toV7, migrateV7toV8 } from '@/game/persistence/migrate';

/** ขนาดไฟล์สูงสุดที่ยอมอ่าน (ไบต์) ให้ UI เช็ค file.size ก่อนอ่าน */
export const MAX_SAVE_BYTES = 30 * 1024 * 1024;
const LEGACY_STORAGE_KEYS = ['ai_sim_autosave_v4', 'ai_sim_config_v4'];
const WORLD_KEYS = ['grid', 'agents', 'monsters', 'drops'];
// key ที่ห้ามมีใน object ที่มาจากไฟล์ (กัน prototype pollution ตอนคัดลอก/merge)
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** ห้ามมีความลับในไฟล์เซฟ (เผื่อ state เก่ายังมี key ค้างอยู่) */
const saveReplacer = (key, value) => (key === 'apiKey' ? undefined : value);

/**
 * แปลงเกมปัจจุบันเป็นข้อความ JSON สำหรับดาวน์โหลด
 * @param {{ state?: object, world?: { grid, agents, monsters, drops }, space?: number }} [options]
 * @returns {string}
 */
export function serializeGame({ state = gameState, world = simulation.world, space } = {}) {
  if (!world || !Array.isArray(world.grid)) throw new Error('ยังไม่มีข้อมูลแผนที่ให้เซฟ');
  const payload = {
    version: SAVE_VERSION,
    gameState: { ...state, version: SAVE_VERSION },
    world: Object.fromEntries(WORLD_KEYS.map((k) => [k, world[k] ?? []])),
  };
  return JSON.stringify(payload, saveReplacer, space);
}

/** ชื่อไฟล์ เช่น "ailife_seed-333913434_day-3.json" */
export function saveFileName(state = gameState) {
  const seed = String(state.seed ?? 'world').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || 'world';
  return `ailife_seed-${seed}_day-${dayNumber(Number(state.minutes) || 0)}.json`;
}

/**
 * อ่านและตรวจข้อความไฟล์เซฟโดยยังไม่แตะเกม — แปลงไฟล์เก่าทีละขั้น v4 → v5 → v6 → v7 (ถึง SAVE_VERSION) ก่อนตรวจ
 * @param {string} text
 * @returns {{ ok: true, state: object, world: object, notes: string[], fromVersion: number } | { ok: false, reason: string }}
 */
export function parseSaveText(text) {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, reason: 'ไฟล์ว่างเปล่า' };
  if (text.length > MAX_SAVE_BYTES) return { ok: false, reason: `ไฟล์ใหญ่เกินไป (เกิน ${MAX_SAVE_BYTES / 1024 / 1024}MB)` };

  let obj;
  try {
    obj = JSON.parse(text, (key, value) => (FORBIDDEN_KEYS.has(key) ? undefined : value));
  } catch {
    return { ok: false, reason: 'ไฟล์นี้ไม่ใช่ JSON ที่ถูกต้อง' };
  }
  if (!isPlainObject(obj)) return { ok: false, reason: 'ไฟล์นี้ไม่ใช่ไฟล์เซฟของเกม' };

  try {
    if (typeof obj.version === 'number' && obj.version > SAVE_VERSION) {
      return { ok: false, reason: `ไฟล์นี้มาจากเกมเวอร์ชันใหม่กว่า (v${obj.version}) ยังเปิดไม่ได้` };
    }
    let raw = obj;
    let fromVersion = obj.version;
    let passthrough = true;
    const notes = [];
    if (isV4Save(obj)) {
      const converted = convertV4(obj);
      raw = converted.raw;
      fromVersion = 4;
      passthrough = false; // ฟิลด์ภายในของเกมเดิมไม่ตรงกับระบบใหม่
      notes.push(...converted.notes);
    } else if (!(typeof obj.version === 'number' && obj.version >= 5)) {
      return { ok: false, reason: 'ไฟล์นี้ไม่ใช่ไฟล์เซฟของเกม' };
    }
    if (raw.version === 5 && SAVE_VERSION >= 6) {
      const migrated = migrateV5toV6(raw);
      raw = migrated.raw;
      if (migrated.upgraded > 0) notes.push(`บ้านเดิม ${migrated.upgraded} หลังเปลี่ยนเป็นบ้านแบบอัปเกรดได้ (ระดับตามชนิดเดิม)`);
    }
    if (raw.version === 6 && SAVE_VERSION >= 7) {
      const migrated = migrateV6toV7(raw);
      raw = migrated.raw;
      const name = cleanText(raw.gameState?.kingdoms?.[migrated.playerKingdom]?.name ?? '', 40);
      if (name) notes.push(`เมืองของคุณคือ ${name} (เปลี่ยนโหมด AI ของเมืองได้ในหน้าตั้งค่า) และมีภารกิจช่วงต้นให้ทำ`);
    }
    if (raw.version === 7 && SAVE_VERSION >= 8) {
      raw = migrateV7toV8(raw);
      notes.push('เพิ่มสงครามแบบประกาศล่วงหน้า พันธมิตร และทางชนะ 4 แบบ — ความยากของ AI คู่แข่ง: ปกติ');
    }
    if (raw.version !== SAVE_VERSION) return { ok: false, reason: 'ไฟล์เซฟนี้เป็นเวอร์ชันที่เกมไม่รู้จัก' };
    const built = buildFromSaveV5(raw, { passthrough });
    return { ok: true, state: built.state, world: built.world, notes: [...notes, ...built.notes], fromVersion };
  } catch (err) {
    if (err instanceof SaveError) return { ok: false, reason: err.reason };
    console.error('[persistence] ตรวจไฟล์เซฟไม่สำเร็จ', err);
    return { ok: false, reason: 'ไฟล์เซฟเสียหาย อ่านข้อมูลไม่ได้' };
  }
}

/**
 * โหลดเกมจากข้อความไฟล์เซฟ
 * @param {string} text
 * @param {{ world?: object, sim?: import('@/game/sim/Simulation').Simulation }} [options] ค่าตั้งต้น = โลกและ simulation ของเกม
 * @returns {{ ok: true, message: string, notes: string[], fromVersion: number } | { ok: false, reason: string }}
 */
export function loadGameFromText(text, { sim = simulation, world = sim.world } = {}) {
  if (!world) return { ok: false, reason: 'เกมยังไม่พร้อม ลองใหม่อีกครั้ง' };
  const parsed = parseSaveText(text);
  if (!parsed.ok) return parsed;

  // เก็บของเดิมไว้ ถ้าระบบใดรับ state ใหม่ไม่ได้ (onReset throw) จะคืนเกมเดิมทั้งชุด
  const prev = {
    state: gameState,
    world: Object.fromEntries(WORLD_KEYS.map((k) => [k, world[k]])),
    mapSize: MAP_SIZE,
  };
  const apply = (state, data, mapSize) => {
    setGameState(state);
    for (const k of WORLD_KEYS) world[k] = data[k];
    // ตัวนับที่ระบบอื่นใช้เป็น key ของ cache อาคาร (game/sim/world/placement.js) ต้องเปลี่ยนเมื่อกริดถูกแทน
    world.buildingsVersion = (world.buildingsVersion || 0) + 1;
    updateKingdomSpawnsForMapSize(mapSize, Object.keys(state.kingdoms));
  };

  apply(parsed.state, parsed.world, parsed.state.mapSize);
  try {
    sim.reset();
  } catch (err) {
    console.error('[persistence] ระบบเกมรับข้อมูลจากไฟล์ไม่ได้ คืนเกมเดิม', err);
    apply(prev.state, prev.world, prev.mapSize);
    try {
      sim.reset();
    } catch (restoreErr) {
      console.error('[persistence] คืนเกมเดิมไม่สำเร็จ', restoreErr);
    }
    return { ok: false, reason: 'โหลดไม่สำเร็จ: ข้อมูลในไฟล์ใช้กับเกมเวอร์ชันนี้ไม่ได้ (เกมเดิมยังอยู่)' };
  }

  emit(EVENTS.WORLD_RESET, { source: 'load' });
  const day = dayNumber(parsed.state.minutes);
  const message = parsed.notes.length
    ? `โหลดไฟล์เซฟสำเร็จ (วันที่ ${day}) — ${parsed.notes.join(' • ')}`
    : `โหลดไฟล์เซฟสำเร็จ (วันที่ ${day})`;
  return { ok: true, message, notes: parsed.notes, fromVersion: parsed.fromVersion };
}

/** ลบข้อมูลเก่าที่เกมเวอร์ชันก่อนทิ้งไว้ใน localStorage (autosave ~400KB ที่ไม่เคยถูกอ่าน) เรียกครั้งเดียวตอนเริ่มเกม */
export function cleanupLegacyStorage() {
  for (const key of LEGACY_STORAGE_KEYS) {
    try {
      globalThis.localStorage?.removeItem(key);
    } catch {
      // localStorage ถูกบล็อก: ไม่มีอะไรให้ลบ
    }
  }
}
