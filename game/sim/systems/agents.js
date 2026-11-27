// ผู้ดูแล: ผู้ช่วย3 — ชาวเมือง: เลือกงาน เดินแบบ fixed-step หาเส้นทาง ส่งของ พักกลางคืน + command setLaborFocus
//
// ทุก step (1 นาทีในเกม) ชาวเมืองแต่ละคนอยู่ใน task หนึ่ง (agent.task) และ renderer เห็นเป็น agent.state:
//   idle      → IDLE      รอถึง waitUntil แล้วตัดสินใจใหม่ (ไม่ค้นหาทุก step)
//   toGather  → MOVING    เดินไปแหล่งทรัพยากรที่จองไว้        gather → WORKING  เก็บของ
//   toStore   → RETURNING ขนของไปส่งที่ลาน/คลัง
//   toStaff   → MOVING    ไปประจำอาคารผลิต                    staff  → WORKING  ทำงานเป็นกะ
//   toHome    → MOVING    กลับบ้าน (กลางคืน/ป่วย/บาดเจ็บ)      rest   → RESTING  พักจนถึงเช้า/หายดี
//   toHunt    → MOVING    สมาชิกกิลด์ไปหามอน/คริสตัล          fight  → WORKING  ยืนสู้ (ระบบกิลด์ตัดสินผล)
//   wander    → MOVING    เด็กเดินเล่นบนลาน
// §19 (ผู้เล่นเล่นเอง):
//   - คนประจำอาคารทำงาน "ในอาคาร" (indoors) ครบกะแล้วเดินขนผลผลิตไปส่งที่ลาน (carryAmount = 0: ภาพเท่านั้น
//     เศรษฐกิจคิดผลผลิตอาคารจากสัดส่วนแรงงานแยกอยู่แล้ว) แล้วเดินกลับเข้าอาคาร
//   - เลิกงานทยอยตามคน (quitMinuteOfDay) + ไม่เริ่มรอบเก็บ/เดินไปอาคารถ้าไม่ทันก่อนเลิก → กลับบ้านก่อน
//   - หนีมอนแล้วจำจุดอันตราย (agent.danger) ไม่กลับไปเก็บของแถวนั้นจนหมดเวลา
//   - ขนของตอนยืนบนช่องส่งของอยู่แล้ว (ตกปลาบนลาน) → เดินไปส่งที่ศาลากลาง/ช่องอื่น ไม่ส่งที่เดิม
//   - เด็กไปโรงเรียนช่วงกลางวันถ้าเมืองมีโรงเรียน (ในอาคาร)
//   - agent.activity = รหัสสั้นของสิ่งที่ทำอยู่ (activityOf) สำหรับ UI/ตัววาดเท่านั้น — ระบบเกมห้ามอ่าน
// §21 ตอนสงคราม (อ่าน gameState.wars ของผู้ช้วย6 อย่างเดียว ไม่แก้ war | ตัวเลขใน balance.world.agents.war):
//   toMuster → MOVING / muster → IDLE (ชม.สุดท้าย WORKING) ตำรวจ+นักผจญภัยไปรวมพลใกล้ war.front ฝั่งเขตตัวเอง
//   ชาวเมืองทุกเมืองเลี่ยงแนวรบ | ฝ่ายรับกลับบ้านหลบภัย (target.shelter) จนผลรบออก
//   ฝ่ายบุกชนะ → อาคารฝ่ายรับรอบ front เสียหาย (building.damage = { left, total }) → toRepair → MOVING / repair → WORKING
//   ทั้งหมดเป็นภาพ/พฤติกรรม: ผลรบคิดจาก militaryStrength เดิม อาคารเสียหายไม่มีผลเศรษฐกิจ
// การเดิน: ความเร็วคงที่ต่อ step ถ้าระยะถึงจุดถัดไป ≤ ระยะที่เดินได้ ให้ถึงทันทีแล้วใช้ระยะที่เหลือเดินต่อ
//   → ไม่มีการเลยเป้าแล้วเดินกลับไปมา (QA 4) และผลเหมือนกันทุก FPS
// state ที่ต้องเซฟอยู่ในตัว agent ทั้งหมด (task, target, path, workLeft, waitUntil, carrying, carryAmount, workplaceId)
// ตัวแปรระดับโมดูลเป็น cache ที่สร้างใหม่ใน onReset เท่านั้น
import { PROFESSIONS } from '@/game/config/professions';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { buildingName } from '@/game/config/buildingNames';
import { MAP_OBJECTS, STONE_TYPES, TREE_TYPES } from '@/game/config/mapObjects';
import { pushEventLog } from '@/game/core/logs';
import * as economy from '@/game/sim/systems/economy';
import * as professions from '@/game/sim/systems/professions';
import * as guild from '@/game/sim/systems/guild';
import { NEIGHBORS4, getTile, idOrder, kingdomBuildings, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';
import { findNearest, findPath, findNearestRanked } from '@/game/sim/world/pathfinding';
import { buildingById } from '@/game/sim/world/housing';

// วัตถุบนแผนที่มาจาก game/config/mapObjects.js (§20: ต้นไม้/หินหลายหน้าตาตามเขต ให้ทรัพยากรเท่าเดิม)
/** วัตถุบนแผนที่ → ทรัพยากรที่ได้ ('fish' = ตกปลาจากริมน้ำ) */
export const OBJECT_RESOURCE = Object.freeze({
  ...Object.fromEntries(Object.entries(MAP_OBJECTS).filter(([t]) => t !== 'fish_spot').map(([t, o]) => [t, o.resource])),
  fish: 'food',
});
const OBJECT_GROUP = { ...Object.fromEntries(Object.entries(MAP_OBJECTS).map(([t, o]) => [t, o.group])), fish: 'fish' };
const TREES = TREE_TYPES;
const JOB_OBJECTS = { woodcutter: TREES, miner: [...STONE_TYPES, 'gold_ore'], forager: ['berry'], herbalist: ['herb'], fisher: ['fish'] };
const FOCUS_OBJECTS = { food: ['berry', 'fish'], wood: TREES, stone: STONE_TYPES, gold: ['gold_ore'], herbs: ['herb'] };

/** งานติดตัวที่เหมาะกับการประจำอาคารแต่ละชนิด (ใช้เลือกคนประจำอาคาร) */
const BUILDING_JOB = {
  farm: 'forager', restaurant: 'forager', fishing_dock: 'fisher', lumber_camp: 'woodcutter', workshop: 'woodcutter',
  quarry: 'miner', herb_garden: 'herbalist', hospital: 'herbalist',
};

export const LABOR_FOCUS = Object.freeze(['balanced', 'food', 'wood', 'stone', 'gold', 'herbs']);
export const LABOR_FOCUS_LABELS = Object.freeze({ balanced: 'สมดุล', food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' });

const STATE_OF = {
  idle: 'IDLE', toGather: 'MOVING', gather: 'WORKING', toStore: 'RETURNING', toStaff: 'MOVING', staff: 'WORKING',
  toHome: 'MOVING', rest: 'RESTING', toHunt: 'MOVING', fight: 'WORKING', wander: 'MOVING',
  toMuster: 'MOVING', muster: 'IDLE', toRepair: 'MOVING', repair: 'WORKING',
};
const MOVING_TASKS = new Set(['toGather', 'toStore', 'toStaff', 'toHome', 'toHunt', 'wander', 'toMuster', 'toRepair']);
/** งานรวมพลสงคราม (ไม่ถูกขัดด้วยเวลาพัก — ยืนเฝ้าชายแดนทั้งคืน) */
const WAR_TASKS = new Set(['toMuster', 'muster']);
/** ผลผลิตอาคาร → ชนิดของที่ถือ (ไอคอนเดิมของตัววาด) */
const PRODUCE_CARRY = { food: 'berry', wood: 'oak', stone: 'stone', gold: 'gold_ore', herbs: 'herb' };
/** task ที่ถูกขัดได้เมื่อถึงเวลาพักหรือทำงานไม่ได้ */
const INTERRUPTIBLE = new Set(['idle', 'toGather', 'gather', 'toStaff', 'staff', 'toHunt', 'fight', 'wander', 'toRepair', 'repair']);
/** task ที่ฝ่ายรับเลิกแล้วกลับบ้านหลบภัย (คนประจำอาคาร/เด็กในโรงเรียนอยู่ในอาคารแล้ว ทำกะที่ค้างจนจบก่อน) */
const SHELTER_FROM = new Set(['idle', 'toGather', 'gather', 'toStaff', 'wander', 'toRepair', 'repair']);

// ---------------------------------------------------------------------------
// cache ภายใน (สร้างใหม่ได้จาก state ใน onReset)
// ---------------------------------------------------------------------------
/** จำนวนคนที่จองแต่ละช่อง (index = gx × size + gy) */
let reservations = new Map();
/** ช่องส่งของของแต่ละเมือง: { key, byKingdom: Map<kId, Set<index>> } */
let storeCache = { grid: null, version: null, byKingdom: new Map() };
/** สงครามที่กำลังนับถอยหลัง (cache ต่อนาที: เป็นฟังก์ชันของ state ล้วน เซฟ/โหลดกลางทางได้ผลเดิม) */
let warCache = { state: null, minutes: null, list: [] };
/** อาคารที่เสียหายของแต่ละเมือง: { grid, version, byKingdom: Map<kId, building[]> } */
let damageCache = { grid: null, version: null, byKingdom: new Map() };

const worldSize = (world) => world.grid.length;
const keyOf = (world, gx, gy) => gx * worldSize(world) + gy;

function release(agent) {
  const k = agent.target?.res;
  if (k == null) return;
  const n = (reservations.get(k) || 0) - 1;
  if (n > 0) reservations.set(k, n);
  else reservations.delete(k);
}

function setTask(agent, task, target = null, path = []) {
  release(agent);
  agent.task = task;
  agent.target = target;
  agent.path = path;
  agent.state = STATE_OF[task] ?? 'IDLE';
  if (target?.res != null) reservations.set(target.res, (reservations.get(target.res) || 0) + 1);
}

function idleFor(ctx, agent, minutes) {
  setTask(agent, 'idle');
  agent.waitUntil = ctx.minutes + Math.max(1, Math.round(minutes));
}

/** อยู่ในบ้านไหม (พักอยู่ที่ประตูบ้านของตัวเอง) — ระบบกิลด์ใช้ตัดสินว่ามอนที่บุกเมืองทำร้ายได้หรือไม่ */
export function isSheltered(agent) {
  return agent?.task === 'rest' && agent.target?.kind === 'home' && !!agent.homeId
    && agent.gx === agent.target.gx && agent.gy === agent.target.gy;
}

/** ระบบอื่นเรียกเมื่อเอาชาวเมืองออกจากโลก (ตาย/ย้ายออก) เพื่อคืนการจอง */
export function forgetAgent(agent) {
  release(agent);
  if (agent) agent.target = null;
}

// ---------------------------------------------------------------------------
// ตัวช่วยสถานะ
// ---------------------------------------------------------------------------
/** นาทีที่คนนี้ตื่นช้ากว่าเวลาเลิกพัก (คงที่ต่อคน: id ติดกันห่างกันหลายสิบนาที ไม่ใช่ทีละนาที) */
export function wakeDelayMinutes(agent, A) {
  const spread = Math.floor(A.wakeSpreadMinutes ?? 0);
  return spread > 1 ? (idOrder(agent.id) * 37) % spread : 0;
}

const minuteOfDay = (minutes) => ((minutes % 1440) + 1440) % 1440;

/** นาทีของวันที่คนนี้เลิกงาน: ทยอยเลิกช่วง (restStartHour − quitSpreadMinutes) ถึง restStartHour (คงที่ต่อคน จาก id) */
export function quitMinuteOfDay(agent, A) {
  const end = A.restStartHour * 60;
  const spread = Math.floor(A.quitSpreadMinutes ?? 0);
  return spread > 1 ? end - spread + ((idOrder(agent.id) * 53) % spread) : end;
}

/** ถึงเวลาพักของคนนี้หรือยัง (ตั้งแต่เวลาเลิกงานของตัวเองจนถึง restEndHour) */
export function isRestTimeFor(agent, minutes, A) {
  const mod = minuteOfDay(minutes);
  const start = quitMinuteOfDay(agent, A);
  const end = A.restEndHour * 60;
  return start > end ? mod >= start || mod < end : mod >= start && mod < end;
}

/** นาทีที่เหลือก่อนเลิกงานของคนนี้ (เรียกเฉพาะช่วงทำงาน) */
function minutesToQuit(ctx, agent) {
  return quitMinuteOfDay(agent, ctx.balance.world.agents) - minuteOfDay(ctx.minutes);
}

/** ยังอยู่ในช่วงตื่นทยอย (หลัง restEndHour แต่ยังไม่ถึงเวลาตื่นของตัวเอง) */
function beforeOwnWake(ctx, agent) {
  const A = ctx.balance.world.agents;
  const sinceWake = minuteOfDay(ctx.minutes) - A.restEndHour * 60;
  return sinceWake >= 0 && sinceWake < wakeDelayMinutes(agent, A);
}

export function isRestTime(hour, A) {
  return A.restStartHour > A.restEndHour
    ? hour >= A.restStartHour || hour < A.restEndHour
    : hour >= A.restStartHour && hour < A.restEndHour;
}

export const isChild = (ctx, agent) => (agent.age ?? 0) < ctx.balance.society.age.adultAge;

function canWork(ctx, agent) {
  if (typeof economy.canWork === 'function') return economy.canWork(ctx, agent);
  return !isChild(ctx, agent) && !agent.isSick && !(agent.injuredUntil > ctx.minutes);
}

/** ตัวเลขสุ่มคงที่ต่อคน (ไม่ใช้ ctx.rng จึงไม่กระทบลำดับสุ่มของเกม) */
const stableFraction = (agent) => ((Math.imul(idOrder(agent.id) + 1, 2654435761) >>> 0) % 1000) / 1000;

function storeTiles(ctx, kingdomId) {
  const world = ctx.world;
  const version = world.buildingsVersion ?? 0;
  if (storeCache.grid !== world.grid || storeCache.version !== version) {
    storeCache = { grid: world.grid, version, byKingdom: new Map() };
  }
  let set = storeCache.byKingdom.get(kingdomId);
  if (set) return set;
  set = new Set();
  const hall = townHallOf(world, kingdomId);
  if (hall) {
    const r = ctx.balance.world.town.plazaRadius;
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        const t = getTile(world, hall.gx + dx, hall.gy + dy);
        if (t?.reserved === 'plaza' && tileIsWalkable(t)) set.add(keyOf(world, t.gx, t.gy));
      }
    }
  }
  for (const b of kingdomBuildings(world, kingdomId)) {
    if (BUILDING_BLUEPRINTS[b.type]?.storage && b.door) set.add(keyOf(world, b.door.gx, b.door.gy));
  }
  storeCache.byKingdom.set(kingdomId, set);
  return set;
}

// ---------------------------------------------------------------------------
// §21 สงคราม: อ่าน gameState.wars อย่างเดียว (ผู้ช้วย6 เป็นเจ้าของ — front คงที่ตั้งแต่ประกาศ, endedAt = นาทีที่ตัดสิน)
// ---------------------------------------------------------------------------
const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));

/**
 * สงคราม status 'declared' ที่เหลือเวลาถึง battleAt ≤ avoidHours (เรียงตาม battleAt แล้ว id)
 * → [{ war, front, sides: Map<kId, 'attacker'|'defender'>, muster, shelter, battle }] — ไม่มีสงคราม = [] (ไม่มีงานเพิ่ม)
 */
function warsNow(ctx) {
  const wars = Array.isArray(ctx.state?.wars) ? ctx.state.wars : [];
  if (warCache.state === ctx.state && warCache.minutes === ctx.minutes && warCache.wars === wars && warCache.count === wars.length) return warCache.list;
  const WA = ctx.balance.world.agents.war;
  const list = [];
  for (const war of WA ? wars : []) {
    const f = war?.front;
    if (war?.status !== 'declared' || !Number.isFinite(war.battleAt) || !Number.isFinite(f?.gx) || !Number.isFinite(f?.gy)) continue;
    const left = war.battleAt - ctx.minutes;
    if (left > WA.avoidHours * 60) continue;
    const sides = new Map();
    const add = (ids, side) => { for (const id of ids ?? []) if (typeof id === 'string' && !sides.has(id)) sides.set(id, side); };
    add([war.attacker], 'attacker');
    add([war.defender], 'defender');
    add(war.allies?.attacker, 'attacker');
    add(war.allies?.defender, 'defender');
    // หลัง battleAt แต่ผลรบยังไม่ออก (ตัดสินใน onHour) = ยังประจันหน้าอยู่
    list.push({
      war, front: { gx: Math.round(f.gx), gy: Math.round(f.gy) }, sides,
      muster: left <= WA.musterHours * 60, shelter: left <= WA.shelterHours * 60, battle: left <= WA.battleMinutes,
    });
  }
  list.sort((a, b) => a.war.battleAt - b.war.battleAt || (String(a.war.id) < String(b.war.id) ? -1 : 1));
  warCache = { state: ctx.state, minutes: ctx.minutes, wars, count: wars.length, list, zones: null };
  return list;
}

const warEntry = (ctx, warId) => warsNow(ctx).find((e) => e.war.id === warId) ?? null;

/** ตำรวจ/นักผจญภัยที่ไปรบได้ (ผู้ใหญ่ ทำงานได้ ไม่ได้บาดเจ็บหนักจนต้องถอย) */
function isFighter(ctx, agent) {
  if (agent.profession !== 'police' && !agent.inGuild) return false;
  if (isChild(ctx, agent) || !canWork(ctx, agent)) return false;
  return !(agent.inGuild && typeof guild.shouldRetreat === 'function' && guild.shouldRetreat(ctx, agent));
}

/** สงครามที่คนนี้ต้องไปรวมพลตอนนี้ (สงครามที่ใกล้รบที่สุดก่อน) หรือ null */
function musterDuty(ctx, agent) {
  const list = warsNow(ctx);
  if (!list.length) return null;
  const entry = list.find((e) => e.muster && e.sides.has(agent.kingdom));
  return entry && isFighter(ctx, agent) ? entry : null;
}

/** คนนี้เป็นฝ่ายรับที่ต้องหลบภัยในบ้านตอนนี้ไหม (คนที่ต้องไปรวมพลไม่นับ) */
function mustShelter(ctx, agent) {
  const list = warsNow(ctx);
  return list.length > 0 && list.some((e) => e.shelter && e.war.defender === agent.kingdom) && !musterDuty(ctx, agent);
}

/** แนวรบที่ชาวเมืองเลี่ยง: [[gx, gy, r]] */
function warZones(ctx) {
  const list = warsNow(ctx);
  if (!list.length) return list;
  if (!warCache.zones) {
    const r = ctx.balance.world.agents.war.avoidRadius;
    warCache.zones = list.map((e) => [e.front.gx, e.front.gy, r]);
  }
  return warCache.zones;
}
const inZones = (zones, gx, gy) => zones.some(([zx, zy, r]) => cheb(zx, zy, gx, gy) <= r);

/** คนนี้ยืนอยู่ในแนวรบที่ศาลากลางของเมืองตัวเองอยู่นอกแนวนั้น (มีที่ให้หนีไป) → ต้องออกมา */
function leaveWarZone(ctx, agent) {
  const zones = warZones(ctx);
  const ax = Math.round(agent.gx), ay = Math.round(agent.gy);
  if (!zones.length || !inZones(zones, ax, ay)) return false;
  const hall = hallOf(ctx, agent.kingdom);
  return !!hall && zones.some(([zx, zy, r]) => cheb(zx, zy, ax, ay) <= r && cheb(zx, zy, hall.gx, hall.gy) > r);
}

/** ศาลากลางของเมือง (cache คู่กับช่องส่งของ ตาม world.buildingsVersion) */
function hallOf(ctx, kId) {
  storeTiles(ctx, kId);
  if (!storeCache.halls) storeCache.halls = new Map();
  if (!storeCache.halls.has(kId)) storeCache.halls.set(kId, townHallOf(ctx.world, kId));
  return storeCache.halls.get(kId);
}

/**
 * จุดยืนรวมพลของฝั่งนี้ (cache ใน entry ของนาทีนี้): ช่องเดินได้ของเจ้าของฝั่ง (ผู้บุก/ผู้รับ) ในระยะเดิน musterSlotRadius
 * จาก front เรียงใกล้ → ไกล (BFS ลำดับคงที่) ไม่ใช่ช่องหน้าประตูอาคาร — สองฝ่ายยืนคนละฝั่งชายแดนหันหน้าเข้าหากัน
 */
function musterSlots(ctx, entry, side) {
  entry.slots ??= {};
  if (entry.slots[side]) return entry.slots[side];
  const world = ctx.world;
  const owner = side === 'attacker' ? entry.war.attacker : entry.war.defender;
  const WA = ctx.balance.world.agents.war;
  // ได้จุดยืนน้อยกว่า musterMinSlots (ฝั่งตัวเองแคบ: ลาน/อาคารติดชายแดน) → ค้นต่อได้ถึง 2 เท่าของระยะ
  const baseSteps = WA.musterSlotRadius;
  const minSlots = WA.musterMinSlots ?? 0;
  const doors = new Set();
  for (const b of kingdomBuildings(world, owner)) if (b.door) doors.add(keyOf(world, b.door.gx, b.door.gy));
  const start = entry.front;
  const seen = new Set([keyOf(world, start.gx, start.gy)]);
  let ring = [start];
  const slots = [];
  for (let step = 0; ring.length && (step <= baseSteps || (step <= baseSteps * 2 && slots.length < minSlots)); step++) {
    const next = [];
    for (const p of ring) {
      const t = getTile(world, p.gx, p.gy);
      // ลานเมืองนับด้วย (เมืองที่ศาลากลางติดชายแดนมีแต่ลาน/อาคารรอบ front) — ยกเว้นช่องหน้าประตูอาคาร
      if (t && t.owner === owner && tileIsWalkable(t) && !t.building && !doors.has(keyOf(world, p.gx, p.gy))) slots.push({ gx: p.gx, gy: p.gy });
      if (step >= baseSteps * 2) continue;
      for (const [dx, dy] of NEIGHBORS4) {
        const n = getTile(world, p.gx + dx, p.gy + dy);
        const k = n ? keyOf(world, n.gx, n.gy) : -1;
        if (!n || seen.has(k) || !tileIsWalkable(n)) continue;
        seen.add(k);
        next.push({ gx: n.gx, gy: n.gy });
      }
    }
    ring = next;
  }
  entry.slots[side] = slots;
  return slots;
}

/**
 * จุดยืนที่ใกล้ front ที่สุดที่ยังไม่มีใครในสงครามนี้จอง (target ของคนที่กำลังไป/ยืนรวมพล) → ไม่ยืนซ้อนกัน
 * จุดเต็มหมด (นักรบมากกว่าจุด) → จุดที่มีคนจองน้อยที่สุด
 */
function freeMusterSlot(ctx, entry, slots, agent) {
  const world = ctx.world;
  const used = new Map();
  for (const a of world.agents) {
    if (a === agent || !WAR_TASKS.has(a.task) || a.target?.warId !== entry.war.id) continue;
    const k = keyOf(world, a.target.gx, a.target.gy);
    used.set(k, (used.get(k) || 0) + 1);
  }
  let best = null, bestN = Infinity;
  for (const s of slots) {
    const n = used.get(keyOf(world, s.gx, s.gy)) || 0;
    if (n < bestN) { best = s; bestN = n; }
    if (n === 0) break;
  }
  return best;
}

const dirToward = (fromX, fromY, toX, toY) => {
  const dx = toX - fromX, dy = toY - fromY;
  return dx >= 0 ? (dy >= 0 ? 'SE' : 'NE') : (dy >= 0 ? 'SW' : 'NW');
};

/** อาคารที่เสียหายของเมือง (cache ตาม world.buildingsVersion — เพิ่มทุกครั้งที่เสียหาย/ซ่อมเสร็จ) */
function damagedBuildings(ctx, kId) {
  const world = ctx.world;
  const version = world.buildingsVersion ?? 0;
  if (damageCache.grid !== world.grid || damageCache.version !== version) {
    const byKingdom = new Map();
    for (const column of world.grid) {
      for (const t of column) {
        const b = t.building;
        if (b?.damage && b.door) (byKingdom.get(b.kingdom) ?? byKingdom.set(b.kingdom, []).get(b.kingdom)).push(b);
      }
    }
    for (const list of byKingdom.values()) list.sort((a, b) => idOrder(a.id) - idOrder(b.id));
    damageCache = { grid: world.grid, version, byKingdom };
  }
  return damageCache.byKingdom.get(kId) ?? [];
}

/**
 * ผลรบออกแล้วในนาทีก่อนหน้า (endedAt = นาทีที่ territory ตัดสิน) และฝ่ายบุกชนะ → อาคารฝ่ายรับรอบ front เสียหาย
 * เช็ค endedAt ∈ [นาทีนี้ − 1, นาทีนี้) ทุก step → ทำครั้งเดียวต่อสงครามไม่ว่าระบบไหนรันก่อน (ไม่ใช้ rng)
 */
function warAftermath(ctx) {
  const wars = ctx.state?.wars;
  const WA = ctx.balance.world.agents.war;
  if (!Array.isArray(wars) || !wars.length || !WA) return;
  for (const war of wars) {
    if (!(war?.endedAt >= ctx.minutes - 1 && war.endedAt < ctx.minutes)) continue;
    if (war.status !== 'won' || war.result?.won === false) continue;
    const f = war.front;
    const k = ctx.state.kingdoms[war.defender];
    if (!k || !Number.isFinite(f?.gx) || !Number.isFinite(f?.gy)) continue;
    const fx = Math.round(f.gx), fy = Math.round(f.gy);
    const hit = kingdomBuildings(ctx.world, war.defender)
      .filter((b) => b.type !== 'townhall' && !b.damage && cheb(b.gx, b.gy, fx, fy) <= WA.damageRadius)
      .sort((a, b) => cheb(a.gx, a.gy, fx, fy) - cheb(b.gx, b.gy, fx, fy)
        || Math.abs(a.gx - fx) + Math.abs(a.gy - fy) - Math.abs(b.gx - fx) - Math.abs(b.gy - fy) || idOrder(a.id) - idOrder(b.id))
      .slice(0, Math.max(0, WA.damageMaxBuildings));
    if (!hit.length) continue;
    for (const b of hit) b.damage = { left: WA.repairMinutes, total: WA.repairMinutes };
    ctx.world.buildingsVersion = (ctx.world.buildingsVersion || 0) + 1;
    const names = hit.map((b) => buildingName(b.type)).join(', ');
    pushEventLog(`🔥 [${k.name}] อาคารชายแดนเสียหายจากสงคราม ${hit.length} หลัง (${names}) — ชาวเมืองกำลังซ่อม`, war.defender);
  }
}

function hasFishSpotNearby(world, gx, gy) {
  for (const [dx, dy] of NEIGHBORS4) {
    const t = getTile(world, gx + dx, gy + dy);
    if (t?.terrain === 'water' && t.object?.type === 'fish_spot') return true;
  }
  return false;
}

/** ชนิดวัตถุที่คนนี้จะไปเก็บ (อาชีพ → งานของอาชีพ, ไม่งั้นงานติดตัว; setLaborFocus เปลี่ยนคนส่วนหนึ่ง) */
/** ทุกชนิดที่เก็บได้ (ใช้เป็นทางเลือกสุดท้ายเมื่อหาแหล่งของงานหลักไม่เจอ) */
const ALL_GATHER = [...new Set(Object.values(JOB_OBJECTS).flat())];

/**
 * รายการชนิดวัตถุที่จะลองหาตามลำดับ: งานที่เน้น (ถ้าคนนี้อยู่ในสัดส่วนที่เปลี่ยน) → งานของอาชีพ/งานติดตัว → อะไรก็ได้
 * ทางเลือกถัดไปใช้เมื่อหาแหล่งของทางเลือกก่อนหน้าไม่เจอ (เช่น เน้นทองแต่แผนที่เล็กไม่มีแร่ทองที่เดินถึง) — กันคนยืนนิ่งทั้งวัน
 */
function gatherPlans(ctx, agent, kingdom) {
  const plans = [];
  const prof = agent.profession && agent.profession !== 'villager' ? PROFESSIONS[agent.profession] : null;
  if (prof?.job && JOB_OBJECTS[prof.job]) plans.push(JOB_OBJECTS[prof.job]);
  else {
    const focus = kingdom?.society?.laborFocus ?? 'balanced';
    if (focus !== 'balanced' && FOCUS_OBJECTS[focus] && stableFraction(agent) < ctx.balance.world.agents.focusShare) plans.push(FOCUS_OBJECTS[focus]);
    plans.push(JOB_OBJECTS[agent.job] ?? JOB_OBJECTS.forager);
  }
  plans.push(ALL_GATHER);
  return plans;
}

// ---------------------------------------------------------------------------
// การเริ่มงานแต่ละแบบ (คืน true เมื่อได้งาน)
// ---------------------------------------------------------------------------
function startMove(ctx, agent, task, target) {
  const path = findPath(ctx.world, agent, target, { allowGoalBlocked: target.kind === 'monster' || target.kind === 'drop', maxNodes: ctx.balance.world.agents.searchMaxNodes * 2 });
  if (!path) return false;
  setTask(agent, task, target, path);
  return true;
}

/**
 * กลับบ้าน | until = เวลา (นาทีเกม) ที่ต้องพักอยู่บ้านอย่างน้อยถึง (กลับก่อนเลิกงานเพราะทำรอบใหม่ไม่ทัน)
 * shelter = หลบภัยสงคราม (§21: ป้าย shelter — อยู่บ้านจนหมดช่วงหลบภัย)
 */
function goHome(ctx, agent, until = null, shelter = false) {
  const world = ctx.world;
  const home = buildingById(world, agent.homeId);
  let dest = home?.door && home.kingdom === agent.kingdom ? home.door : null;
  if (!dest) {
    const set = [...storeTiles(ctx, agent.kingdom)];
    if (set.length) {
      const idx = set[idOrder(agent.id) % set.length];
      dest = { gx: (idx / worldSize(world)) | 0, gy: idx % worldSize(world) };
    }
  }
  const extra = { ...(until != null ? { until } : {}), ...(shelter ? { shelter: true } : {}) };
  const hasExtra = until != null || shelter;
  if (!dest || (agent.gx === dest.gx && agent.gy === dest.gy)) {
    setTask(agent, 'rest', dest ? { kind: 'home', gx: dest.gx, gy: dest.gy, ...extra } : (hasExtra ? { kind: 'none', ...extra } : null));
    return true;
  }
  if (startMove(ctx, agent, 'toHome', { kind: 'home', gx: dest.gx, gy: dest.gy, ...extra })) return true;
  // เดินไปบ้านไม่ได้ (เช่น ถูกตัดขาด) ก็พักตรงที่อยู่
  setTask(agent, 'rest', hasExtra ? { kind: 'none', ...extra } : null);
  return true;
}

/**
 * เดินไปลาน/คลัง: ส่งของที่ถือ หรือหนีมอน (flee)
 * ถือของอยู่บนช่องส่งของอยู่แล้ว (ตกปลาจากลาน, อาคารที่ประตูเป็นคลัง) → ไปส่งที่ประตูศาลากลาง หรือช่องส่งของที่ห่าง ≥ 2 ช่อง
 * shelter = ออกจากแนวรบ/หลบภัยสงคราม (§21 ป้าย shelter แทน flee/carry)
 */
function goStore(ctx, agent, { flee = false, shelter = false } = {}) {
  const world = ctx.world;
  const set = storeTiles(ctx, agent.kingdom);
  const A = ctx.balance.world.agents;
  const ax = Math.round(agent.gx), ay = Math.round(agent.gy);
  const elsewhere = !flee && !!agent.carrying && set.has(keyOf(world, ax, ay));
  if (elsewhere) {
    const door = townHallOf(world, agent.kingdom)?.door;
    if (door && Math.abs(door.gx - ax) + Math.abs(door.gy - ay) >= 2 && set.has(keyOf(world, door.gx, door.gy))
      && startMove(ctx, agent, 'toStore', { kind: 'store', gx: door.gx, gy: door.gy })) return true;
  }
  const hit = findNearest(world, agent, (t, gx, gy) => set.has(keyOf(world, gx, gy)) && (!elsewhere || Math.abs(gx - ax) + Math.abs(gy - ay) >= 2), { maxNodes: A.searchMaxNodes * 2 });
  if (!hit) {
    // ไม่มีทางกลับไปส่ง: ทิ้งของ (กันวนหาทางทุก step)
    agent.carrying = null;
    agent.carryAmount = 0;
    idleFor(ctx, agent, A.idleRetryMinutes);
    return false;
  }
  const target = { kind: 'store', gx: hit.gx, gy: hit.gy };
  if (flee) target.flee = true;
  if (shelter) target.shelter = true;
  setTask(agent, 'toStore', target, hit.path);
  return true;
}

function goGather(ctx, agent, kingdom) {
  const world = ctx.world;
  const A = ctx.balance.world.agents;
  const danger = (world.monsters ?? []).map((m) => [m.gx, m.gy]);
  const avoid = A.monsterAvoidRadius;
  // จุดที่เพิ่งหนีมอนมา (จำไว้ dangerMemoryMinutes) ไม่กลับไปเก็บของแถวนั้น
  const mem = agent.danger && agent.danger.until > ctx.minutes ? agent.danger : null;
  const memR = A.dangerMemoryRadius ?? 0;
  // ทางเดินก็เลี่ยงเขตมอน (ตอนนี้) และจุดที่จำไว้ — ไม่งั้นเป้าอยู่นอกเขตแต่เดินผ่านมอนแล้วต้องหนีอีก
  // เขตที่คนนี้ยืนอยู่ข้างในแล้วไม่นับ (ไม่งั้นเดินออกไม่ได้)
  const ax = Math.round(agent.gx), ay = Math.round(agent.gy);
  const pathR = Math.ceil(A.fleeRadius ?? 0);
  const zones = danger.map(([mx, my]) => [Math.round(mx), Math.round(my), pathR]);
  if (mem) zones.push([mem.gx, mem.gy, memR]);
  // §21 แนวรบที่ใกล้ถึงเวลารบ: ไม่เลือกแหล่งของในแนวรบ และทางเดินเลี่ยงด้วย (ทุกเมือง)
  const war = warZones(ctx);
  zones.push(...war);
  const active = zones.filter(([zx, zy, r]) => r > 0 && Math.max(Math.abs(zx - ax), Math.abs(zy - ay)) > r);
  const avoidPath = active.length ? (gx, gy) => active.some(([zx, zy, r]) => Math.abs(zx - gx) <= r && Math.abs(zy - gy) <= r) : null;
  const plans = gatherPlans(ctx, agent, kingdom).map((wanted) => {
    const types = new Set(wanted);
    return { types, fishing: types.has('fish') };
  });
  // เงื่อนไขต่อแผนเหมือนเดิมทุกประการ (ช่องที่มีของตรงชนิดแต่คนจองเต็ม = ไม่ใช่เป้าหมายของแผนนั้น ไม่ไปเช็คจุดตกปลาต่อ)
  const matches = (plan, t, gx, gy, used) => {
    if (t.object && plan.types.has(t.object.type) && t.object.amount > 0 && !t.building) return used < A.maxWorkersPerNode;
    return plan.fishing && used < A.maxWorkersPerFishSpot && tileIsWalkable(t) && hasFishSpotNearby(world, gx, gy);
  };
  // BFS รอบเดียวแทนการค้นทีละแผน (ผลเท่าเดิม) — ทรัพยากรใกล้หมดในเมืองใหญ่ไม่ต้องค้นทั้งแผนที่ 3 รอบต่อคน
  const hit = findNearestRanked(world, agent, (t, gx, gy) => {
    if (danger.some(([mx, my]) => Math.abs(mx - gx) <= avoid && Math.abs(my - gy) <= avoid)) return -1;
    if (mem && Math.abs(mem.gx - gx) <= memR && Math.abs(mem.gy - gy) <= memR) return -1;
    if (war.length && inZones(war, gx, gy)) return -1;
    const used = reservations.get(keyOf(world, gx, gy)) || 0;
    for (let i = 0; i < plans.length; i++) if (matches(plans[i], t, gx, gy, used)) return i;
    return -1;
  }, { maxNodes: A.searchMaxNodes, maxDistance: A.searchMaxDistance, avoid: avoidPath });
  if (!hit) return false;
  const { types } = plans[hit.rank];
  const objType = hit.tile.object && types.has(hit.tile.object.type) ? hit.tile.object.type : 'fish';
  // เดินไป + เก็บ ต้องเสร็จก่อนเลิกงาน (ขนกลับหลังเลิกได้) ไม่งั้นไม่เริ่ม — กันทิ้งงานกลางคันตอนค่ำ
  const need = hit.path.length / walkSpeed(ctx, agent) + (A.gatherMinutes[OBJECT_GROUP[objType] ?? 'berry'] ?? 45);
  if (need > minutesToQuit(ctx, agent)) return 'late';
  setTask(agent, 'toGather', { kind: 'gather', gx: hit.gx, gy: hit.gy, objType, res: keyOf(world, hit.gx, hit.gy) }, hit.path);
  return true;
}

/** ไปประจำอาคาร (หรือเด็กไปโรงเรียน: kind 'school') → 'late' ถ้าเดินไปถึงแล้วเหลือเวลาทำงานไม่ถึง minStaffMinutes */
function goStaff(ctx, agent, building, kind = 'staff') {
  const A = ctx.balance.world.agents;
  const dest = building.door;
  if (!dest) return false;
  const target = { kind, gx: dest.gx, gy: dest.gy, buildingId: building.id, buildingType: building.type };
  const shift = kind === 'school' ? schoolMinutesLeft(ctx) : shiftMinutes(agent, A);
  if (agent.gx === dest.gx && agent.gy === dest.gy) {
    setTask(agent, 'staff', target);
    agent.workLeft = shift;
    return true;
  }
  const path = findPath(ctx.world, agent, target, { maxNodes: A.searchMaxNodes * 2 });
  if (!path) return false;
  if (path.length / walkSpeed(ctx, agent) + (A.minStaffMinutes ?? 0) > minutesToQuit(ctx, agent)) return 'late';
  setTask(agent, 'toStaff', target, path);
  return true;
}

/** ความยาวกะต่อคน (คงที่ต่อคน ± staffShiftJitterMinutes) — คนประจำอาคารเดียวกันไม่ออกมาขนของพร้อมกันทุกรอบ */
function shiftMinutes(agent, A) {
  const j = Math.floor(A.staffShiftJitterMinutes ?? 0);
  return A.staffShiftMinutes + (j > 0 ? ((idOrder(agent.id) * 29) % (2 * j + 1)) - j : 0);
}

/** นาทีที่เหลือของเวลาเรียน (0 = นอกเวลาเรียน) */
function schoolMinutesLeft(ctx) {
  const [from, to] = ctx.balance.world.agents.schoolHours ?? [0, 0];
  const mod = minuteOfDay(ctx.minutes);
  return mod >= from * 60 && mod < to * 60 ? to * 60 - mod : 0;
}

/** โรงเรียนของเมือง (หลังแรกตาม id) */
function schoolOf(ctx, kId) {
  let best = null;
  for (const b of kingdomBuildings(ctx.world, kId)) {
    if (b.type === 'school' && b.door && (!best || idOrder(b.id) < idOrder(best.id))) best = b;
  }
  return best;
}

/** ครบกะประจำอาคาร: อาคารที่มีผลผลิต → ขนผลผลิตไปส่งที่ลาน (ภาพเท่านั้น) | ไม่มีผลผลิต/โรงเรียน → ว่าง (ตัดสินใจใหม่) */
function finishShift(ctx, agent) {
  const t = agent.target;
  const b = t?.kind === 'staff' ? buildingById(ctx.world, t.buildingId) : null;
  const produce = b ? produceCarryOf(b) : null;
  if (produce) {
    agent.carrying = produce;
    agent.carryAmount = 0; // ไม่บวกทรัพยากรซ้ำ (economy คิดผลผลิตอาคารแล้ว)
    goStore(ctx, agent);
    return;
  }
  setTask(agent, 'idle');
  agent.waitUntil = ctx.minutes;
}

/** ของที่คนประจำอาคารถือออกมา (ผลผลิตหลักของอาคาร) หรือ null */
function produceCarryOf(building) {
  const y = BUILDING_BLUEPRINTS[building.type]?.yield;
  if (!y) return null;
  let best = null, top = 0;
  for (const [res, v] of Object.entries(y)) if (PRODUCE_CARRY[res] && Number(v) > top) { best = res; top = Number(v); }
  if (!best) return null;
  return best === 'food' && building.type === 'fishing_dock' ? 'fish' : PRODUCE_CARRY[best];
}

function goHunt(ctx, agent, task) {
  const target = { kind: task.kind, id: task.id, gx: task.gx, gy: task.gy, since: ctx.minutes, repathAt: ctx.minutes + ctx.balance.world.agents.huntRepathMinutes };
  if (task.kind === 'monster' && Math.hypot(agent.gx - task.gx, agent.gy - task.gy) <= ctx.balance.world.agents.fightRange) {
    setTask(agent, 'fight', target);
    return true;
  }
  return startMove(ctx, agent, 'toHunt', target);
}

function wander(ctx, agent) {
  const world = ctx.world;
  const spots = [...storeTiles(ctx, agent.kingdom)];
  if (!spots.length) return false;
  const idx = ctx.rng.pick(spots);
  const dest = { kind: 'wander', gx: (idx / worldSize(world)) | 0, gy: idx % worldSize(world) };
  if (dest.gx === agent.gx && dest.gy === agent.gy) return false;
  return startMove(ctx, agent, 'wander', dest);
}

/**
 * §21 เดินไปรวมพลที่จุดยืนของตัวเองใกล้ front (ฝั่งเขตของฝ่ายตัวเอง) | ไม่มีจุดยืน → ประตูศาลากลางตัวเอง
 * เดินไปไม่ได้ (ถูกตัดขาด/ไกลเกินงบค้นทาง) → ยืนรวมพลตรงที่อยู่
 */
function goMuster(ctx, agent, entry) {
  const world = ctx.world;
  const side = entry.sides.get(agent.kingdom);
  const slots = musterSlots(ctx, entry, side);
  const dest = slots.length ? freeMusterSlot(ctx, entry, slots, agent) : hallOf(ctx, agent.kingdom)?.door;
  const here = { gx: Math.round(agent.gx), gy: Math.round(agent.gy) };
  const at = (p) => ({ kind: 'muster', warId: entry.war.id, gx: p.gx, gy: p.gy, fx: entry.front.gx, fy: entry.front.gy });
  if (dest && !(agent.gx === dest.gx && agent.gy === dest.gy)) {
    const A = ctx.balance.world.agents;
    const target = at(dest);
    const path = findPath(world, agent, target, { maxNodes: Math.max(A.searchMaxNodes * 2, worldSize(world) ** 2) });
    if (path) {
      setTask(agent, 'toMuster', target, path);
      return true;
    }
  }
  setTask(agent, 'muster', at(dest && agent.gx === dest.gx && agent.gy === dest.gy ? dest : here));
  agent.dir = dirToward(agent.gx, agent.gy, entry.front.gx, entry.front.gy);
  return true;
}

/** อาคารเสียหายของเมืองที่ยังมีคนซ่อมไม่ครบ (หลังแรกตาม id) หรือ null */
function repairTarget(ctx, agent) {
  const list = damagedBuildings(ctx, agent.kingdom);
  if (!list.length) return null;
  const cap = ctx.balance.world.agents.war?.repairersPerBuilding ?? 1;
  for (const b of list) {
    let n = 0;
    for (const a of ctx.world.agents) if (a !== agent && (a.task === 'toRepair' || a.task === 'repair') && a.target?.buildingId === b.id) n++;
    if (n < cap) return b;
  }
  return null;
}

/** ไปซ่อมอาคาร (ยืนที่ประตู) → 'late' ถ้าไปถึงแล้วเหลือเวลาทำงานไม่ถึง minStaffMinutes */
function goRepair(ctx, agent, building) {
  const A = ctx.balance.world.agents;
  const dest = building.door;
  const target = { kind: 'repair', gx: dest.gx, gy: dest.gy, buildingId: building.id, buildingType: building.type };
  if (agent.gx === dest.gx && agent.gy === dest.gy) {
    setTask(agent, 'repair', target);
    return true;
  }
  const path = findPath(ctx.world, agent, target, { maxNodes: A.searchMaxNodes * 2 });
  if (!path) return false;
  if (path.length / walkSpeed(ctx, agent) + (A.minStaffMinutes ?? 0) > minutesToQuit(ctx, agent)) return 'late';
  setTask(agent, 'toRepair', target, path);
  return true;
}

/** ซ่อม 1 นาที: งานซ่อมที่เหลือลด 1 ต่อคน | ครบ → อาคารกลับเป็นปกติ + บันทึกเมือง */
function repairTick(ctx, agent) {
  const b = buildingById(ctx.world, agent.target?.buildingId);
  if (!b?.damage || b.kingdom !== agent.kingdom) {
    idleFor(ctx, agent, 1);
    return;
  }
  b.damage.left -= 1;
  if (b.damage.left > 0) return;
  delete b.damage;
  ctx.world.buildingsVersion = (ctx.world.buildingsVersion || 0) + 1;
  const k = ctx.state.kingdoms[b.kingdom];
  if (k) pushEventLog(`🔨 [${k.name}] ซ่อม${buildingName(b.type)}เสร็จแล้ว`, b.kingdom);
  setTask(agent, 'idle');
  agent.waitUntil = ctx.minutes;
}

/** ตัดสินใจงานถัดไปของคนที่ว่าง */
function decide(ctx, agent, kingdom) {
  const A = ctx.balance.world.agents;
  if (agent.carrying) return goStore(ctx, agent);
  const child = isChild(ctx, agent);
  if (isRestTimeFor(agent, ctx.minutes, A) || (!child && !canWork(ctx, agent))) return goHome(ctx, agent);
  if (mustShelter(ctx, agent)) return goHome(ctx, agent, null, true);
  if (agent.danger && !(agent.danger.until > ctx.minutes)) agent.danger = null;
  const homeEarly = () => goHome(ctx, agent, ctx.minutes + Math.max(0, minutesToQuit(ctx, agent)));
  if (child) {
    const school = schoolMinutesLeft(ctx) >= (A.minStaffMinutes ?? 0) ? schoolOf(ctx, agent.kingdom) : null;
    if (school && goStaff(ctx, agent, school, 'school') === true) return true;
    if (wander(ctx, agent)) return true;
    const [lo, hi] = A.childWanderMinutes;
    idleFor(ctx, agent, ctx.rng.int(lo, hi));
    return true;
  }
  if (agent.inGuild) {
    // บาดเจ็บหนัก (ระบบกิลด์ตัดสิน) → กลับบ้านพักก่อน
    if (typeof guild.shouldRetreat === 'function' && guild.shouldRetreat(ctx, agent)) return goHome(ctx, agent);
    const task = typeof guild.pickHuntTask === 'function' ? guild.pickHuntTask(ctx, agent) : null;
    if (task && goHunt(ctx, agent, task)) return true;
  }
  if (agent.workplaceId) {
    const b = buildingById(ctx.world, agent.workplaceId);
    const r = b && b.kingdom === agent.kingdom ? goStaff(ctx, agent, b) : false;
    if (r === 'late') return homeEarly();
    if (r) return true;
    if (!b || b.kingdom !== agent.kingdom) agent.workplaceId = null;
  }
  // §21 อาคารเสียหายหลังสงคราม: คนที่ไม่มีอาคารประจำไปซ่อมก่อนออกไปเก็บของ
  const broken = repairTarget(ctx, agent);
  if (broken) {
    const r = goRepair(ctx, agent, broken);
    if (r === 'late') return homeEarly();
    if (r) return true;
  }
  const got = goGather(ctx, agent, kingdom);
  if (got === 'late') return homeEarly();
  return got;
}

// ---------------------------------------------------------------------------
// การเดินแบบ fixed-step
// ---------------------------------------------------------------------------
function walkSpeed(ctx, agent) {
  const A = ctx.balance.world.agents;
  let v = A.walkTilesPerMinute;
  if (agent.isSick) v *= A.sickSpeedMult;
  if (agent.injuredUntil > ctx.minutes) v *= A.injuredSpeedMult;
  if (isChild(ctx, agent)) v *= A.childSpeedMult;
  return v;
}

/** @returns {'arrived'|'moving'|'blocked'} */
function advance(ctx, agent) {
  const world = ctx.world;
  let budget = walkSpeed(ctx, agent);
  const allowBlockedGoal = agent.target?.kind === 'monster' || agent.target?.kind === 'drop';
  while (budget > 1e-9 && agent.path.length) {
    const node = agent.path[0];
    const isLast = agent.path.length === 1;
    if (!tileIsWalkable(getTile(world, node.gx, node.gy)) && !(isLast && allowBlockedGoal)) return 'blocked';
    const dx = node.gx - agent.gx;
    const dy = node.gy - agent.gy;
    const dist = Math.hypot(dx, dy);
    if (dx || dy) agent.dir = dx >= 0 ? (dy >= 0 ? 'SE' : 'NE') : (dy >= 0 ? 'SW' : 'NW');
    if (dist <= budget) {
      agent.gx = node.gx;
      agent.gy = node.gy;
      budget -= dist;
      agent.path.shift();
    } else {
      agent.gx += (dx / dist) * budget;
      agent.gy += (dy / dist) * budget;
      budget = 0;
    }
  }
  agent.walkPhase = (agent.walkPhase + ctx.balance.world.agents.walkPhasePerMinute) % (Math.PI * 2);
  return agent.path.length === 0 ? 'arrived' : 'moving';
}

/** task ที่หนีเมื่อมอนเข้าใกล้ (งานนอกเมือง) */
const FLEE_FROM = new Set(['toGather', 'gather', 'idle', 'wander']);

function monsterNear(world, agent, radius) {
  for (const m of world.monsters ?? []) {
    if (Math.abs(m.gx - agent.gx) <= radius && Math.abs(m.gy - agent.gy) <= radius && Math.hypot(m.gx - agent.gx, m.gy - agent.gy) <= radius) return true;
  }
  return false;
}

function findMonster(world, id) {
  return (world.monsters ?? []).find((m) => m.id === id) ?? null;
}
function findDrop(world, id) {
  return (world.drops ?? []).find((d) => d.id === id) ?? null;
}

function harvest(ctx, agent) {
  const world = ctx.world;
  const A = ctx.balance.world.agents;
  const t = agent.target;
  const tile = t ? getTile(world, t.gx, t.gy) : null;
  let carried = null;
  let amount = 0;
  if (t?.objType === 'fish') {
    if (tile && hasFishSpotNearby(world, t.gx, t.gy)) {
      carried = 'fish';
      amount = A.carry.fish ?? 1;
    }
  } else if (tile?.object && tile.object.type === t?.objType && tile.object.amount > 0) {
    amount = Math.min(A.carry[t.objType] ?? 1, tile.object.amount);
    tile.object.amount -= amount;
    carried = t.objType;
    if (tile.object.amount <= 0) {
      const regrowDays = ctx.balance.world.resources[t.objType]?.regrowDays || 0;
      if (regrowDays > 0) tile.regrow = { type: t.objType, at: ctx.minutes + Math.round(regrowDays * 1440) };
      tile.object = null;
    }
  }
  if (!carried) {
    idleFor(ctx, agent, 1);
    return;
  }
  agent.carrying = carried;
  agent.carryAmount = amount;
  goStore(ctx, agent);
}

function deliver(ctx, agent) {
  const carried = agent.carrying;
  if (carried && carried.startsWith('crystal_')) {
    if (typeof guild.depositCarried === 'function') guild.depositCarried(ctx, agent);
  } else if (carried && Number(agent.carryAmount ?? 1) > 0) {
    // carryAmount 0 = คนประจำอาคารขนผลผลิตให้เห็นเท่านั้น (economy บวกผลผลิตอาคารเองแล้ว)
    const key = OBJECT_RESOURCE[carried] ?? 'food';
    const mult = typeof professions.gatherMultiplier === 'function' ? professions.gatherMultiplier(ctx, agent, key) : 1;
    const amount = (agent.carryAmount ?? 1) * (Number.isFinite(mult) ? mult : 1);
    if (typeof economy.addResource === 'function') economy.addResource(ctx, agent.kingdom, key, amount, 'gather');
    if (typeof professions.awardWorkXp === 'function') professions.awardWorkXp(ctx, agent);
  }
  agent.carrying = null;
  agent.carryAmount = 0;
  setTask(agent, 'idle');
  agent.waitUntil = ctx.minutes;
}

function onArrive(ctx, agent) {
  const A = ctx.balance.world.agents;
  const t = agent.target;
  switch (agent.task) {
    case 'toGather': {
      const group = OBJECT_GROUP[t?.objType] ?? 'berry';
      setTask(agent, 'gather', t);
      agent.workLeft = A.gatherMinutes[group] ?? 45;
      break;
    }
    case 'toStore':
      deliver(ctx, agent);
      break;
    case 'toStaff':
      setTask(agent, 'staff', t);
      agent.workLeft = t?.kind === 'school' ? Math.max(1, schoolMinutesLeft(ctx)) : shiftMinutes(agent, A);
      break;
    case 'toHome':
      setTask(agent, 'rest', t);
      break;
    case 'toMuster':
      setTask(agent, 'muster', t);
      if (t && Number.isFinite(t.fx)) agent.dir = dirToward(agent.gx, agent.gy, t.fx, t.fy);
      break;
    case 'toRepair':
      setTask(agent, 'repair', t);
      break;
    case 'toHunt':
      if (t?.kind === 'drop') {
        if (findDrop(ctx.world, t.id) && typeof guild.pickupDrop === 'function') guild.pickupDrop(ctx, agent, t.id);
        if (agent.carrying) goStore(ctx, agent);
        else idleFor(ctx, agent, 1);
      } else {
        const mon = findMonster(ctx.world, t?.id);
        if (mon && Math.hypot(agent.gx - mon.gx, agent.gy - mon.gy) <= A.fightRange) setTask(agent, 'fight', t);
        else idleFor(ctx, agent, 1);
      }
      break;
    case 'wander': {
      const [lo, hi] = A.childWanderMinutes;
      idleFor(ctx, agent, ctx.rng.int(lo, hi));
      break;
    }
    default:
      setTask(agent, 'idle');
  }
}

/** ระหว่างเดินไปหามอน: มอนตายแล้ว → ว่าง | มอนย้ายไปไกล → หาทางใหม่เป็นระยะ */
function updateHuntTarget(ctx, agent) {
  const A = ctx.balance.world.agents;
  const t = agent.target;
  if (ctx.minutes - (t.since ?? ctx.minutes) > A.huntGiveUpMinutes) { idleFor(ctx, agent, 1); return false; }
  if (t.kind === 'drop') {
    if (!findDrop(ctx.world, t.id)) { idleFor(ctx, agent, 1); return false; }
    return true;
  }
  const mon = findMonster(ctx.world, t.id);
  if (!mon) { idleFor(ctx, agent, 1); return false; }
  if (Math.hypot(agent.gx - mon.gx, agent.gy - mon.gy) <= A.fightRange) {
    setTask(agent, 'fight', t);
    return false;
  }
  const moved = Math.abs(Math.round(mon.gx) - t.gx) + Math.abs(Math.round(mon.gy) - t.gy) > 1;
  if (moved || ctx.minutes >= (t.repathAt ?? 0)) {
    const next = { ...t, gx: Math.round(mon.gx), gy: Math.round(mon.gy), repathAt: ctx.minutes + A.huntRepathMinutes };
    if (!startMove(ctx, agent, 'toHunt', next)) { idleFor(ctx, agent, A.idleRetryMinutes); return false; }
  }
  return true;
}

/** จำตำแหน่งมอนที่ใกล้ที่สุดตอนหนี (ไม่กลับไปเก็บของแถวนั้น dangerMemoryMinutes นาที) */
function rememberDanger(ctx, agent) {
  const A = ctx.balance.world.agents;
  if (!(A.dangerMemoryMinutes > 0)) return;
  let best = null, bestD = Infinity;
  for (const m of ctx.world.monsters ?? []) {
    const d = Math.hypot(m.gx - agent.gx, m.gy - agent.gy);
    if (d < bestD) { bestD = d; best = m; }
  }
  if (best) agent.danger = { gx: Math.round(best.gx), gy: Math.round(best.gy), until: ctx.minutes + A.dangerMemoryMinutes };
}

/** ทรัพยากรของของที่ถือ (ป้าย carry:<resource>) */
const carryResource = (carrying) => (String(carrying).startsWith('crystal_') ? 'crystal' : OBJECT_RESOURCE[carrying] ?? 'food');

/**
 * รหัสกิจกรรม (docs/ENGINE.md §19) จาก task/target/carrying — สำหรับ UI/ตัววาดเท่านั้น ระบบเกมห้ามอ่าน agent.activity
 * gather:<objectType> work:<buildingType> carry:<resource> home sleep school guild flee idle play
 * §21: shelter (หลบภัย/ออกจากแนวรบ) muster (ไปรวมพล) battle (ประจันหน้า ชม.สุดท้าย) repair:<buildingType>
 */
export function activityOf(ctx, agent) {
  const t = agent.target;
  switch (agent.task) {
    case 'toMuster':
      return 'muster';
    case 'muster':
      return warEntry(ctx, t?.warId)?.battle ? 'battle' : 'muster';
    case 'toRepair':
    case 'repair':
      return `repair:${t?.buildingType ?? buildingById(ctx.world, t?.buildingId)?.type ?? 'building'}`;
    case 'toGather':
    case 'gather':
      return `gather:${t?.objType ?? 'berry'}`;
    case 'toStaff':
    case 'staff':
      if (t?.kind === 'school') return 'school';
      return `work:${t?.buildingType ?? buildingById(ctx.world, t?.buildingId)?.type ?? 'building'}`;
    case 'toStore':
      if (t?.shelter) return 'shelter';
      if (t?.flee || !agent.carrying) return 'flee';
      return `carry:${carryResource(agent.carrying)}`;
    case 'toHome':
      return t?.shelter ? 'shelter' : 'home';
    case 'rest':
      if (isRestTimeFor(agent, ctx.minutes, ctx.balance.world.agents) || beforeOwnWake(ctx, agent)) return 'sleep';
      return t?.shelter ? 'shelter' : 'home';
    case 'toHunt':
    case 'fight':
      return agent.carrying ? `carry:${carryResource(agent.carrying)}` : 'guild';
    case 'wander':
      return 'play';
    default:
      return isChild(ctx, agent) ? 'play' : 'idle';
  }
}

function tickAgent(ctx, agent, kingdom) {
  const A = ctx.balance.world.agents;
  const child = isChild(ctx, agent);
  const mustRest = isRestTimeFor(agent, ctx.minutes, A) || (!child && !canWork(ctx, agent));
  // §21 ไม่มีสงครามใกล้รบ = [] (ไม่มีงานเพิ่ม)
  const wars = warsNow(ctx);
  const duty = wars.length && !child ? musterDuty(ctx, agent) : null;

  if (WAR_TASKS.has(agent.task)) {
    // เลิกรวมพล: จ่ายคำขาด/ยกเลิก/ผลรบออกแล้ว/ป่วยหรือบาดเจ็บ → กลับบ้าน (กลางวันออกทำงานต่อใน step ถัดไป)
    if (!duty || duty.war.id !== agent.target?.warId) goHome(ctx, agent);
  } else if (duty && (INTERRUPTIBLE.has(agent.task) || agent.task === 'rest' || agent.task === 'toHome')) {
    // ตำรวจ/นักผจญภัยถูกเรียกรวมพล (ตื่นมาตอนกลางคืนด้วย) — ถือของอยู่ส่งก่อนแล้วค่อยไป
    if (agent.carrying) goStore(ctx, agent);
    else goMuster(ctx, agent, duty);
  } else if (mustRest && INTERRUPTIBLE.has(agent.task)) {
    if (agent.carrying) goStore(ctx, agent);
    else goHome(ctx, agent);
  } else if (agent.inGuild && (agent.task === 'fight' || agent.task === 'toHunt')
    && typeof guild.shouldRetreat === 'function' && guild.shouldRetreat(ctx, agent)) {
    // นักผจญภัยบาดเจ็บหนัก: เลิกสู้แล้วกลับบ้านทันที (ไม่ยืนให้มอนตีต่อ)
    if (agent.carrying) goStore(ctx, agent);
    else goHome(ctx, agent);
  } else if (!agent.inGuild && FLEE_FROM.has(agent.task) && monsterNear(ctx.world, agent, A.fleeRadius)) {
    // ไม่ใช่นักผจญภัย: มอนเข้าใกล้ → ทิ้งงานแล้ววิ่งกลับลาน (ของที่ถืออยู่เอาไปส่งด้วย) + จำจุดนั้นไว้สักพัก
    rememberDanger(ctx, agent);
    goStore(ctx, agent, { flee: true });
  } else if (wars.length && SHELTER_FROM.has(agent.task) && mustShelter(ctx, agent)) {
    // ฝ่ายรับช่วงท้ายก่อนรบ: เลิกงานนอกอาคารกลับบ้านหลบภัย (ถือของอยู่ส่งก่อน)
    if (agent.carrying) goStore(ctx, agent, { shelter: true });
    else goHome(ctx, agent, null, true);
  } else if (wars.length && !agent.inGuild && FLEE_FROM.has(agent.task) && leaveWarZone(ctx, agent)) {
    // อยู่ในแนวรบที่ใกล้ถึงเวลารบ → ออกมาที่ลาน (ของที่ถือเอาไปส่งด้วย) | เมืองที่ลานอยู่ในแนวรบเองไม่ต้องหนี
    goStore(ctx, agent, { flee: true, shelter: true });
  }

  switch (agent.task) {
    case 'idle':
      if (ctx.minutes >= (agent.waitUntil ?? 0) && !decide(ctx, agent, kingdom)) idleFor(ctx, agent, A.idleRetryMinutes);
      return;
    case 'rest': {
      // ช่วงเช้าหลังเลิกพัก แต่ละคนรอถึงเวลาตื่นของตัวเองก่อน (คนป่วย/บาดเจ็บที่หายระหว่างวันออกได้ทันที)
      if (beforeOwnWake(ctx, agent)) return;
      // กลับบ้านก่อนเลิกงาน (ทำรอบใหม่ไม่ทัน) → พักจนถึงเวลาเลิกงาน
      if (agent.target?.until > ctx.minutes) return;
      // §21 ฝ่ายรับหลบภัยอยู่บ้านจนผลรบออก
      if (wars.length && mustShelter(ctx, agent)) return;
      if (!mustRest && !(agent.inGuild && typeof guild.shouldRetreat === 'function' && guild.shouldRetreat(ctx, agent))) {
        setTask(agent, 'idle');
        agent.waitUntil = ctx.minutes;
      }
      return;
    }
    case 'gather':
      if (--agent.workLeft <= 0) harvest(ctx, agent);
      return;
    case 'staff':
      if (--agent.workLeft <= 0) finishShift(ctx, agent);
      return;
    case 'muster':
      // ยืนรวมพล | ชม.สุดท้ายจนผลรบออก = ท่าทำงาน (ตัววาดใช้เป็นท่าประจันหน้า)
      agent.state = warEntry(ctx, agent.target?.warId)?.battle ? 'WORKING' : 'IDLE';
      return;
    case 'repair':
      repairTick(ctx, agent);
      return;
    case 'fight': {
      const mon = findMonster(ctx.world, agent.target?.id);
      if (!mon) idleFor(ctx, agent, 1);
      else if (Math.hypot(agent.gx - mon.gx, agent.gy - mon.gy) > A.fightRange * 1.5) {
        if (!startMove(ctx, agent, 'toHunt', { ...agent.target, gx: Math.round(mon.gx), gy: Math.round(mon.gy), repathAt: ctx.minutes + A.huntRepathMinutes })) idleFor(ctx, agent, 1);
      }
      return;
    }
    default:
      break;
  }

  if (!MOVING_TASKS.has(agent.task)) {
    setTask(agent, 'idle');
    return;
  }
  if (agent.task === 'toHunt' && !updateHuntTarget(ctx, agent)) return;
  const result = advance(ctx, agent);
  if (result === 'arrived') onArrive(ctx, agent);
  else if (result === 'blocked') {
    // มีอาคารใหม่ขวางทาง: หาทางใหม่ไปที่เดิม
    const t = agent.target;
    const path = t ? findPath(ctx.world, agent, t, { allowGoalBlocked: t.kind === 'monster' || t.kind === 'drop', maxNodes: A.searchMaxNodes * 2 }) : null;
    if (path) agent.path = path;
    else idleFor(ctx, agent, A.idleRetryMinutes);
  }
}

// ---------------------------------------------------------------------------
// คนประจำอาคาร: สัดส่วนเดียวกับที่ระบบเศรษฐกิจคิด (balance.economy.labor.buildingShare)
// ---------------------------------------------------------------------------
function assignStaff(ctx) {
  const world = ctx.world;
  const share = ctx.balance.economy?.labor?.buildingShare ?? 0.6;
  for (const kId of Object.keys(ctx.state.kingdoms).sort()) {
    const kingdom = ctx.state.kingdoms[kId];
    const people = world.agents.filter((a) => a.kingdom === kId).sort((a, b) => idOrder(a.id) - idOrder(b.id));
    const workers = people.filter((a) => !a.inGuild && canWork(ctx, a));
    const capacity = new Map();
    let demand = 0;
    for (const b of kingdomBuildings(world, kId).sort((a, b) => idOrder(a.id) - idOrder(b.id))) {
      const staff = BUILDING_BLUEPRINTS[b.type]?.staff || 0;
      const active = typeof economy.isBuildingActive === 'function' ? economy.isBuildingActive(b) : true;
      if (staff > 0 && active) {
        capacity.set(b.id, { building: b, left: staff });
        demand += staff;
      }
    }
    const wanted = Math.min(demand, Math.floor(workers.length * share));
    const workerIds = new Set(workers.map((a) => a.id));
    let filled = 0;
    // คงงานเดิมไว้ก่อน (ไม่ย้ายคนไปมาทุกชั่วโมง)
    for (const a of people) {
      const slot = a.workplaceId ? capacity.get(a.workplaceId) : null;
      if (slot && slot.left > 0 && workerIds.has(a.id) && filled < wanted) {
        slot.left--;
        filled++;
      } else if (a.workplaceId) {
        a.workplaceId = null;
      }
    }
    // เติมช่องว่าง: (1) มืออาชีพของอาคารนั้น (2) คนที่งานติดตัวตรงกับผลผลิตของอาคาร (3) ใครก็ได้ตามลำดับ id
    // → คนเก็บของที่เหลือยังมีงานหลากหลาย ไม่ใช่คนลำดับแรกๆ ถูกดึงไปประจำอาคารหมด
    const free = workers.filter((a) => !a.workplaceId);
    const passes = [
      (a, b) => PROFESSIONS[a.profession]?.reqBuilding === b.type,
      (a, b) => BUILDING_JOB[b.type] === a.job && (!a.profession || a.profession === 'villager'),
      () => true,
    ];
    for (const fits of passes) {
      for (const slot of capacity.values()) {
        while (slot.left > 0 && filled < wanted) {
          const a = free.find((x) => !x.workplaceId && fits(x, slot.building));
          if (!a) break;
          a.workplaceId = slot.building.id;
          slot.left--;
          filled++;
        }
      }
    }
    kingdom.society = kingdom.society || {};
    kingdom.society.staffDemand = demand;
    kingdom.society.staffed = filled;
  }
}

/** แหล่งทรัพยากรที่หมดแล้วงอกใหม่เมื่อถึงเวลา (ถ้าช่องยังว่าง) */
function regrowResources(ctx) {
  const world = ctx.world;
  const W = ctx.balance.world;
  for (const column of world.grid) {
    for (const t of column) {
      if (!t.regrow || ctx.minutes < t.regrow.at) continue;
      if (t.terrain === 'grass' && !t.building && !t.object && W.resources[t.regrow.type]) {
        const amount = W.resources[t.regrow.type].amount;
        t.object = { type: t.regrow.type, amount, maxAmount: amount };
      }
      delete t.regrow;
    }
  }
}

export const agentsSystem = {
  id: 'agents',

  onReset(ctx) {
    reservations = new Map();
    storeCache = { grid: null, version: null, byKingdom: new Map() };
    warCache = { state: null, minutes: null, list: [] };
    damageCache = { grid: null, version: null, byKingdom: new Map() };
    for (const a of ctx.world?.agents ?? []) {
      const k = a.target?.res;
      if (k != null) reservations.set(k, (reservations.get(k) || 0) + 1);
    }
  },

  onTick(ctx) {
    const world = ctx.world;
    if (world?.grid?.length) warAftermath(ctx);
    if (!world?.agents?.length) return;
    const kingdoms = ctx.state.kingdoms;
    for (let i = 0; i < world.agents.length; i++) {
      const agent = world.agents[i];
      const kingdom = kingdoms[agent.kingdom];
      if (kingdom) tickAgent(ctx, agent, kingdom);
      // สำหรับตัววาดเท่านั้น (ไม่วาดคนที่พักอยู่ในบ้านตัวเอง กันตัวละครซ้อนเป็นก้อนที่ประตูตอนกลางคืน)
      // ระบบเกมห้ามอ่านค่านี้ — ตัดสินใจจาก task/target เหมือนเดิม (docs/ENGINE.md, ai-01 ตัดสิน)
      // คนประจำอาคาร/เด็กในโรงเรียน (task staff ที่ประตูอาคาร) ก็อยู่ในอาคาร (§19)
      agent.indoors = isSheltered(agent) || (agent.task === 'staff' && agent.gx === agent.target?.gx && agent.gy === agent.target?.gy);
      agent.activity = activityOf(ctx, agent);
    }
  },

  onHour(ctx) {
    if (!ctx.world?.grid?.length) return;
    assignStaff(ctx);
    regrowResources(ctx);
  },
};

function setLaborFocus(ctx, params) {
  const focus = String(params?.focus ?? '');
  if (!LABOR_FOCUS.includes(focus)) return { ok: false, reason: 'ไม่รู้จักงานที่ต้องการเน้น' };
  const society = ctx.kingdom.society ?? {};
  if ((society.laborFocus ?? 'balanced') === focus) return { ok: false, reason: focus === 'balanced' ? 'ตอนนี้แบ่งงานแบบสมดุลอยู่แล้ว' : `ตอนนี้เน้นงานด้าน${LABOR_FOCUS_LABELS[focus]}อยู่แล้ว` };
  if (ctx.dryRun) return { ok: true };
  ctx.kingdom.society = { ...society, laborFocus: focus };
  return {
    ok: true,
    message: focus === 'balanced'
      ? `👷 [${ctx.kingdom.name}] กลับมาแบ่งงานเก็บทรัพยากรแบบสมดุล`
      : `👷 [${ctx.kingdom.name}] ให้ชาวเมืองเน้นเก็บ${LABOR_FOCUS_LABELS[focus]}`,
    sfx: 'click',
  };
}

export const agentsCommands = { setLaborFocus };

/** สำหรับเทสต์/ดีบัก */
export const _internal = { reservations: () => reservations, advance, deliver, warsNow, musterSlots };
