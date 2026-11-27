// ผู้ดูแล: ผู้ช่วย2 — แปลงไฟล์เซฟเวอร์ชัน 4 (เกมไฟล์เดียว/ยุค LLM) เป็นรูปแบบ v5 แบบดิบ
// หน้าที่ของไฟล์นี้คือย้ายโครงสร้างเท่านั้น การตรวจ/ทำความสะอาดทั้งหมดทำต่อใน buildFromSaveV5 (game/schemas/save.js)
// รูปแบบ v4: { gameState, grid, agents, monsters, drops, history } ไม่มี version
//   - tile.building = { type, kingdom, cfg }  (v5: { id, type, kingdom, door })
//   - tile.object = { type, amount }          (v5: + maxAmount)
//   - kingdom มี provider/model/apiKey/usedRealLLM (ตัดทิ้ง)
//   - aiLogs/aiChatLogs ไม่มี kingdomId (หาจากชื่อเมือง)
import { isPlainObject } from '@/game/schemas/save';

const V4_KINGDOM_FIELDS = ['name', 'pop', 'beds', 'sickCount', 'happiness', 'unrest', 'tax', 'rationKey', 'ration', 'resources', 'rates', 'techs', 'crystals', 'guildExp', 'huntMode', 'lastThought', 'lastAction'];
const V4_AGENT_FIELDS = ['name', 'kingdom', 'gx', 'gy', 'dir', 'walkPhase', 'state', 'profession', 'rank', 'achProgress', 'inGuild', 'isSick', 'carrying', 'skinTone', 'hairColor', 'casualColor', 'age'];
const V4_MONSTER_FIELDS = ['type', 'name', 'gx', 'gy', 'hp', 'maxHp', 'atk', 'tier', 'hitFlash', 'animOffset'];
const V4_DROP_FIELDS = ['gx', 'gy', 'tier', 'anim', 'kingdom'];
const NEIGHBORS = [[0, 1], [1, 0], [0, -1], [-1, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];

// ---------------------------------------------------------------------------
// v5 → v6 (ENGINE.md §18): บ้าน 3 ชนิดรวมเป็นชนิดเดียว 'house' ที่มี level 1–4
// ---------------------------------------------------------------------------
// ตารางคงที่ (ไม่อ่านจาก BUILDING_BLUEPRINTS.*.legacyOf) เพราะเมื่อ config ลบชนิดเดิมออกแล้ว เซฟ v5 เก่ายังต้องแปลงได้
// tests/persistence.test.js ตรวจว่าตรงกับ legacyOf ใน config ตราบที่ยังมีอยู่
export const LEGACY_HOUSE_LEVEL = Object.freeze({ hut: 1, stone_house: 2, mansion: 4 });

/**
 * แปลง object ไฟล์ v5 (หลัง JSON.parse หรือหลัง convertV4) เป็นรูปแบบ v6 แบบดิบ — ไม่แตะของเดิม คืน object ใหม่
 * ใช้ทั้งเซฟของผู้เล่นและ snapshot ของโลกออนไลน์ (ทุกอย่างผ่าน parseSaveText)
 * @returns {{ raw: object, upgraded: number }} upgraded = จำนวนบ้านเก่าที่แปลง
 */
export function migrateV5toV6(v5) {
  let upgraded = 0;
  const grid = Array.isArray(v5?.world?.grid)
    ? v5.world.grid.map((row) => (Array.isArray(row) ? row.map((tile) => {
      const b = isPlainObject(tile) ? tile.building : null;
      const level = isPlainObject(b) ? LEGACY_HOUSE_LEVEL[b.type] : undefined;
      if (!level) return tile;
      upgraded++;
      return { ...tile, building: { ...b, type: 'house', level } };
    }) : row))
    : v5?.world?.grid;
  return { raw: { ...v5, version: 6, world: { ...v5.world, grid } }, upgraded };
}

// ---------------------------------------------------------------------------
// v6 → v7 (ENGINE.md §19): 1 ผู้เล่น 1 เมือง — ย้ายโครงสร้างเท่านั้น ค่าละเอียดตรวจต่อใน buildFromSaveV5
// ---------------------------------------------------------------------------
//   - ai.enabled true → mode 'auto', false → 'off' (enabled คงไว้ช่วงย้ายระบบ = mode === 'auto')
//   - ai.manualPolicy true → manual.tax + manual.ration (ผู้เล่นเคยตั้งภาษี/ปันส่วนเอง)
//   - kingdom.quest = null (ระบบภารกิจเริ่มให้ใน onReset ข้อที่ทำสำเร็จอยู่แล้วนับว่าผ่านโดยไม่ให้รางวัลย้อนหลัง)
//   - gameState.victory = null (จองไว้รอบทางชนะ)
//   - gameState.playerKingdom = เมืองแรกที่ผู้เล่นปิด AI ไว้ (v6 = ผู้เล่นคุมเมืองนั้นเอง) ไม่มี → K1 → เมืองแรก
const KINGDOM_ORDER = ['K1', 'K2', 'K3', 'K4', 'K5'];
const orderOf = (id) => (KINGDOM_ORDER.includes(id) ? KINGDOM_ORDER.indexOf(id) : KINGDOM_ORDER.length);

/**
 * @param {object} v6 object ไฟล์ v6 แบบดิบ (หลัง JSON.parse / หลังแปลงจากเวอร์ชันก่อน) — ไม่แตะของเดิม
 * @returns {{ raw: object, playerKingdom: string|null }}
 */
export function migrateV6toV7(v6) {
  const gs = isPlainObject(v6?.gameState) ? v6.gameState : null;
  if (!gs) return { raw: { ...v6, version: 7 }, playerKingdom: null };
  const kingdoms = {};
  const rawKingdoms = isPlainObject(gs.kingdoms) ? gs.kingdoms : {};
  for (const [id, k] of Object.entries(rawKingdoms)) {
    if (!isPlainObject(k)) {
      kingdoms[id] = k;
      continue;
    }
    const ai = isPlainObject(k.ai) ? k.ai : {};
    const mode = ai.enabled === false ? 'off' : 'auto';
    const manual = ai.manualPolicy === true;
    kingdoms[id] = {
      ...k,
      ai: { ...ai, mode, enabled: mode === 'auto', manual: { tax: manual, ration: manual, labor: false, hunt: false } },
      quest: null,
    };
  }
  const ids = Object.keys(kingdoms).sort((a, b) => orderOf(a) - orderOf(b));
  const playerKingdom = ids.find((id) => kingdoms[id]?.ai?.mode === 'off') ?? (ids.includes('K1') ? 'K1' : ids[0] ?? null);
  return {
    raw: { ...v6, version: 7, gameState: { ...gs, kingdoms, playerKingdom, victory: null } },
    playerKingdom,
  };
}

// ---------------------------------------------------------------------------
// v7 → v8 (ENGINE.md §21): การทูตมีเรื่องราว + ทางชนะ — ย้ายโครงสร้างเท่านั้น ค่าละเอียดตรวจต่อใน buildFromSaveV5
// ---------------------------------------------------------------------------
//   - gameState.wars = [] / pacts = [] (ยังไม่เคยมีสงครามแบบประกาศล่วงหน้า/สัญญา) | aiDifficulty = 'normal'
//   - gameState.victory คงค่าเดิม (v7 จองไว้เป็น null)
//   - kingdom.diplo.ledger = {} (แค้น/บุญคุณเริ่มจากศูนย์ — ความสัมพันธ์เดิมยังอยู่ใน gameState.relations)
//   - kingdom.victoryProgress = {} (ระบบทางชนะนับวันติดกันใหม่ตั้งแต่โหลด)
export const DEFAULT_AI_DIFFICULTY = 'normal';

/**
 * @param {object} v7 object ไฟล์ v7 แบบดิบ — ไม่แตะของเดิม คืน object ใหม่
 * @returns {object} ไฟล์ v8 แบบดิบ
 */
export function migrateV7toV8(v7) {
  const gs = isPlainObject(v7?.gameState) ? v7.gameState : null;
  if (!gs) return { ...v7, version: 8 };
  const kingdoms = {};
  for (const [id, k] of Object.entries(isPlainObject(gs.kingdoms) ? gs.kingdoms : {})) {
    if (!isPlainObject(k)) {
      kingdoms[id] = k;
      continue;
    }
    const diplo = isPlainObject(k.diplo) ? { ...k.diplo, ledger: isPlainObject(k.diplo.ledger) ? k.diplo.ledger : {} } : { ledger: {} };
    kingdoms[id] = { ...k, diplo, victoryProgress: {} };
  }
  return {
    ...v7,
    version: 8,
    gameState: { ...gs, kingdoms, wars: [], pacts: [], aiDifficulty: DEFAULT_AI_DIFFICULTY, victory: gs.victory ?? null },
  };
}

/** ไฟล์ v4: ไม่มี version แต่มี gameState และ grid อยู่ระดับบน */
export function isV4Save(obj) {
  return isPlainObject(obj) && obj.version === undefined && isPlainObject(obj.gameState) && Array.isArray(obj.grid);
}

const pick = (obj, fields) => {
  const out = {};
  if (!isPlainObject(obj)) return out;
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
};

/** ประตูของอาคาร v4: ช่องหญ้าว่างที่ติดกัน (ไม่มี → null ให้ระบบโลกหาให้ตอน onReset) */
function findDoor(grid, gx, gy) {
  for (const [dx, dy] of NEIGHBORS) {
    const t = grid[gx + dx]?.[gy + dy];
    if (isPlainObject(t) && t.terrain === 'grass' && !t.building) return { gx: gx + dx, gy: gy + dy };
  }
  return null;
}

function convertTile(tile, grid, gx, gy) {
  if (!isPlainObject(tile)) return tile;
  const { terrain, biome, deco, elevation, hasWaterfall, owner } = tile;
  const o = tile.object;
  const b = tile.building;
  return {
    terrain, biome, deco, elevation, hasWaterfall, owner,
    object: isPlainObject(o) ? { type: o.type, amount: o.amount, maxAmount: o.maxAmount ?? o.amount } : null,
    building: isPlainObject(b) ? { type: b.type, kingdom: b.kingdom, door: findDoor(grid, gx, gy) } : null,
    explored: true,
    reserved: null,
  };
}

/**
 * @param {object} v4 object ของไฟล์ v4 หลัง JSON.parse
 * @returns {{ raw: object, notes: string[] }} raw = รูปแบบไฟล์ v5 (ยังไม่ผ่านการตรวจ)
 */
export function convertV4(v4) {
  const gs = v4.gameState;
  const grid = Array.isArray(v4.grid)
    ? v4.grid.map((row, gx) => (Array.isArray(row) ? row.map((t, gy) => convertTile(t, v4.grid, gx, gy)) : row))
    : v4.grid;

  const kingdoms = {};
  const nameToId = new Map();
  if (isPlainObject(gs.kingdoms)) {
    for (const [id, k] of Object.entries(gs.kingdoms)) {
      kingdoms[id] = { ...pick(k, V4_KINGDOM_FIELDS), statusText: 'พร้อม' };
      if (isPlainObject(k) && typeof k.name === 'string') nameToId.set(k.name, id);
    }
  }

  // v4 นับ minutes ต่อเนื่องจาก 06:30 วันที่ 1 จึงใช้ค่าเดิมได้ (เวลาบนนาฬิกาตรงกัน) ถ้าไม่มีให้คำนวณจาก day
  const day = Number(gs.day);
  const minutes = Number.isFinite(gs.minutes) ? gs.minutes : Number.isFinite(day) ? 390 + (day - 1) * 1440 : undefined;
  const dayOf = (d) => (Number.isFinite(Number(d)) ? Number(d) : 1);

  const aiLogs = (Array.isArray(gs.aiLogs) ? gs.aiLogs : []).map((l) => ({
    day: dayOf(l?.day),
    kingdomId: nameToId.get(l?.kingdom) ?? null,
    kingdom: l?.kingdom,
    thought: l?.thought,
    action: l?.action,
  }));
  const aiChatLogs = (Array.isArray(gs.aiChatLogs) ? gs.aiChatLogs : []).map((c, i) => ({
    day: dayOf(c?.day),
    id: `c_v4_${i}`,
    kingdomId: nameToId.get(c?.sender) ?? null,
    sender: c?.sender,
    color: c?.color,
    message: c?.message,
    intent: 'chat',
    replyTo: null,
  }));
  const eventLogs = (Array.isArray(gs.eventLogs) ? gs.eventLogs : []).map((e) => ({ day: dayOf(e?.day), text: e?.text, kingdomId: null }));

  const raw = {
    version: 5,
    gameState: {
      seed: gs.seed,
      mapSize: gs.mapSize,
      minutes,
      speed: gs.speed,
      activeKingdom: gs.activeKingdom,
      overlays: gs.overlays,
      relations: gs.relations,
      kingdoms,
      aiLogs,
      aiChatLogs,
      eventLogs,
      kingdomLogs: {}, // v4 ไม่มีบันทึกแยกต่ออาณาจักร (เหตุการณ์ไม่มี kingdomId)
      history: [],
      rngState: null,
      nextId: 1,
    },
    world: {
      grid,
      // v4 ใช้ id แบบสุ่ม/เวลา ซึ่งชนกันได้ จึงไม่ส่ง id ต่อ ให้ตัวตรวจออก id ใหม่ทั้งหมด
      agents: (Array.isArray(v4.agents) ? v4.agents : []).map((a) => pick(a, V4_AGENT_FIELDS)),
      monsters: (Array.isArray(v4.monsters) ? v4.monsters : []).map((m) => pick(m, V4_MONSTER_FIELDS)),
      drops: (Array.isArray(v4.drops) ? v4.drops : []).map((d) => pick(d, V4_DROP_FIELDS)),
    },
  };

  const notes = ['แปลงไฟล์เซฟจากเวอร์ชันเก่า (v4) แล้ว', 'กราฟสถิติย้อนหลังเริ่มนับใหม่'];
  const hadLlm = Object.values(gs.kingdoms || {}).some((k) => isPlainObject(k) && ('provider' in k || 'apiKey' in k || 'model' in k));
  if (hadLlm) notes.push('ตัดการตั้งค่า AI ภายนอก (LLM) ในไฟล์เก่าทิ้ง ตอนนี้ AI คิดเองในเครื่องแล้ว');
  return { raw, notes };
}
