// ผู้ดูแล: ผู้ช้วย5 — กิลด์ มอนสเตอร์ การล่า คริสตัล + command recruitGuild/toggleHunt/exchangeCrystal
//
// การแบ่งงานกับระบบชาวเมือง (ผู้ช่วย3):
//   - agents system คุมการเดินของชาวเมืองทั้งหมด สมาชิกกิลด์ตอนว่างถาม pickHuntTask(ctx, agent) → { kind: 'monster'|'drop', id, gx, gy } | null
//   - ถึงมอนแล้ว (≤ attackRange) ยืนเฉยๆ ระบบนี้ตัดสินการต่อสู้เองจากระยะทุกนาที (onTick)
//   - ถึง drop เรียก pickupDrop(ctx, agent, dropId) แล้วถือกลับไปส่ง → depositCarried(ctx, agent)
//     (กันพลาด: ระบบนี้เก็บ drop ให้เองเมื่อสมาชิกกิลด์ยืนทับ และฝากคริสตัลให้เมื่อเดินถึงลานศาลากลาง)
//   - คนที่ไม่ใช่สมาชิกกิลด์ไม่ออกล่า แต่มอนสเตอร์ aggressive ทำร้ายทุกคนที่อยู่ใกล้ได้
// มอนสเตอร์เดินเองในระบบนี้ (เดินเล่นรอบจุดเกิด, บุกเมืองตอนกลางคืนบางครั้ง) ข้อมูลภายในของมอน: homeGx, homeGy, tx, ty, waitUntil, cdUntil, provokedUntil, raiding, raidUntil
import { techEffect } from '@/game/config/buildings';
import { isNight } from '@/game/core/clock';
import { nextId } from '@/game/core/ids';
import { pushEventLog } from '@/game/core/logs';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { getTile, tileIsWalkable } from '@/game/sim/world/grid';
import { findPath } from '@/game/sim/world/pathfinding';
import * as health from '@/game/sim/systems/health';
import * as agentsSystemModule from '@/game/sim/systems/agents';
import {
  RESOURCE_LABELS, addResource, buildingCounts, canAfford, canWork, citizensOf, ensureEcon, foodNeedPerDay, freeSpace, notEnoughReason,
  professionTotal, removeResource, spend, townKeepOutRadius,
} from '@/game/sim/systems/economy';
import { EVENTS } from '@/game/core/events';
import { buildingName } from '@/game/config/buildingNames';
import { bestPromotionCandidate, promoteAgent } from '@/game/sim/systems/professions';
import { PROFESSIONS, getAgentRankTitle } from '@/game/config/professions';

const round2 = (v) => Math.round(v * 100) / 100;
const TIERS = ['small', 'medium', 'rare'];
export const TIER_TH = Object.freeze({ small: 'เล็ก', medium: 'กลาง', rare: 'หายาก' });
const dist = (a, b) => Math.hypot(a.gx - b.gx, a.gy - b.gy);

// ============================================================================
// ข้อมูลกิลด์
// ============================================================================
export function ensureCrystals(kingdom) {
  if (!kingdom.crystals || typeof kingdom.crystals !== 'object') kingdom.crystals = {};
  for (const t of TIERS) {
    const v = kingdom.crystals[t];
    kingdom.crystals[t] = Number.isInteger(v) && v > 0 ? v : 0;
  }
  if (typeof kingdom.guildExp !== 'number' || !Number.isFinite(kingdom.guildExp) || kingdom.guildExp < 0) kingdom.guildExp = 0;
  return kingdom.crystals;
}

export function guildLevel(ctx, kingdom) {
  const levels = ctx.balance.guild.levels;
  let lv = 1;
  for (let i = 0; i < levels.length; i++) if ((kingdom?.guildExp || 0) >= levels[i]) lv = i + 1;
  return lv;
}

const hallCount = (ctx, kId) => buildingCounts(ctx, kId).guild_hall || 0;
export const guildMembers = (ctx, kId) => citizensOf(ctx, kId).filter((a) => a.inGuild);

/** ข้อมูลกิลด์ของเมืองสำหรับ UI/AI */
export function guildInfo(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const G = ctx.balance.guild;
  const level = guildLevel(ctx, k);
  const halls = hallCount(ctx, kId);
  return {
    hasHall: halls > 0,
    level,
    exp: k?.guildExp || 0,
    nextLevelExp: G.levels[level] ?? null,
    members: guildMembers(ctx, kId).length,
    maxMembers: halls * (G.levelEffects.membersBase + level),
    huntRadius: G.hunters.huntRadiusBase + G.hunters.huntRadiusPerLevel * level,
    attack: hunterAttack(ctx, k),
    huntMode: Boolean(k?.huntMode),
    crystals: { ...ensureCrystals(k) },
  };
}

export function hunterAttack(ctx, kingdom) {
  const G = ctx.balance.guild;
  const lv = guildLevel(ctx, kingdom);
  return round2(G.hunters.baseAttack * (1 + (lv - 1) * G.levelEffects.attackPerLevel + techEffect(kingdom?.techs, 'hunterAttack')));
}

const monsterDef = (ctx, type) => ctx.balance.guild.monsterTypes.find((m) => m.type === type);

/** บาดเจ็บหนัก (health ต่ำกว่าเกณฑ์ของระบบสุขภาพ) → ถอยกลับ ไม่สู้ต่อ */
export function shouldRetreat(ctx, agent) {
  if (typeof agent?.health !== 'number') return false;
  const max = ctx.balance.society?.health?.max ?? 100;
  return agent.health < max * ctx.balance.guild.hunters.retreatHealth;
}

const fitToFight = (ctx, agent) => canWork(ctx, agent) && !shouldRetreat(ctx, agent);

/** อยู่ในบ้าน (ระบบชาวเมืองบอก) → มอนสเตอร์ทำร้ายไม่ได้ */
const sheltered = (agent) => typeof agentsSystemModule.isSheltered === 'function' && agentsSystemModule.isSheltered(agent);

function initMonster(ctx, m) {
  if (typeof m.homeGx !== 'number') { m.homeGx = m.gx; m.homeGy = m.gy; }
  if (typeof m.maxHp !== 'number') m.maxHp = m.hp;
  if (typeof m.hitFlash !== 'number') m.hitFlash = 0;
  if (typeof m.aggressive !== 'boolean') m.aggressive = Boolean(monsterDef(ctx, m.type)?.aggressive);
}

// ============================================================================
// การเกิดมอนสเตอร์
// ============================================================================
function monsterCap(ctx) {
  const M = ctx.balance.guild.monsters;
  return Math.max(M.capMin, Math.round((ctx.world?.grid?.length || 0) * M.capFactor));
}

function pickMonsterType(ctx) {
  const types = ctx.balance.guild.monsterTypes;
  const total = types.reduce((s, t) => s + (t.weight || 1), 0);
  let r = ctx.rng.next() * total;
  for (const t of types) {
    r -= t.weight || 1;
    if (r < 0) return t;
  }
  return types[types.length - 1];
}

const monsterCanStand = (tile) => !!tile && tile.terrain === 'grass' && !tile.reserved && (!tile.building || tile.building.type === 'farm');

/**
 * เกิดมอนสเตอร์ 1 ตัว (ห่างเมืองอย่างน้อย safeDistanceFromTown เกิดชิดขอบแผนที่ได้) คืนมอนหรือ null
 * preferFar: สุ่มหลายจุดแล้วเลือกจุดที่ "ไกลเมืองที่สุด" (ใช้ตอนมอนขาดแคลน เช่นแผนที่เล็ก ไม่ให้โผล่ข้างเมืองแล้วถูกล่าทันที)
 */
export function spawnMonster(ctx, { preferFar = false } = {}) {
  const world = ctx.world;
  const size = world?.grid?.length || 0;
  if (size < 8) return null;
  const M = ctx.balance.guild.monsters;
  const safe = ctx.balance.world?.monsters?.safeDistanceFromTown ?? 6;
  const towns = Object.keys(ctx.state.kingdoms).map((id) => KINGDOM_SPAWNS[id]).filter(Boolean);
  const edge = Math.max(1, M.spawnEdgeMargin);
  let best = null;
  let found = 0;
  const want = preferFar ? M.spawnCandidates : 1;
  for (let attempt = 0; attempt < 40 && found < want; attempt++) {
    const gx = ctx.rng.int(edge, size - 1 - edge);
    const gy = ctx.rng.int(edge, size - 1 - edge);
    if (!monsterCanStand(getTile(world, gx, gy))) continue;
    const nearest = towns.reduce((d, s) => Math.min(d, Math.hypot(gx - s.gx, gy - s.gy)), Infinity);
    if (nearest < safe) continue;
    found++;
    if (!best || nearest > best.d) best = { gx, gy, d: nearest };
  }
  if (best) {
    const { gx, gy } = best;
    const def = pickMonsterType(ctx);
    const m = {
      id: nextId('mon'), type: def.type, name: def.name, gx, gy, hp: def.hp, maxHp: def.hp, atk: def.atk, tier: def.tier,
      hitFlash: 0, animOffset: round2(ctx.rng.float(0, 6)),
    };
    initMonster(ctx, m);
    world.monsters.push(m);
    return m;
  }
  return null;
}

// ============================================================================
// การเคลื่อนที่ของมอนสเตอร์
// ============================================================================
/** ระยะถึงขอบ "เขตปลอดมอน" ของเมืองที่ใกล้ที่สุด (< 0 = อยู่ในเขต) — มอนที่ไม่ได้บุกจะไม่เดินเข้าเขตนี้ */
function townKeepOutGap(ctx, gx, gy) {
  let gap = Infinity;
  for (const id of Object.keys(ctx.state.kingdoms)) {
    const t = KINGDOM_SPAWNS[id];
    if (!t) continue;
    gap = Math.min(gap, Math.hypot(gx - t.gx, gy - t.gy) - townKeepOutRadius(ctx, id));
  }
  return gap;
}

function pickWanderTarget(ctx, m) {
  const M = ctx.balance.guild.monsters;
  for (let i = 0; i < 6; i++) {
    const tx = Math.round(m.homeGx + ctx.rng.float(-M.leash, M.leash));
    const ty = Math.round(m.homeGy + ctx.rng.float(-M.leash, M.leash));
    if (monsterCanStand(getTile(ctx.world, tx, ty)) && townKeepOutGap(ctx, tx, ty) >= 0) { m.tx = tx; m.ty = ty; return; }
  }
  m.tx = null; m.ty = null;
  m.waitUntil = ctx.minutes + M.wanderPauseMin;
}

function stepToward(ctx, m, tx, ty, speed, keepOut = false, canStand = monsterCanStand) {
  const dx = tx - m.gx;
  const dy = ty - m.gy;
  const d = Math.hypot(dx, dy);
  if (d < 0.05) { m.gx = tx; m.gy = ty; return true; }
  const s = Math.min(speed, d);
  let nx = round2(m.gx + (dx / d) * s);
  let ny = round2(m.gy + (dy / d) * s);
  const standable = (x, y) => canStand(getTile(ctx.world, Math.round(x), Math.round(y)));
  if (!standable(nx, ny)) {
    // ติดสิ่งกีดขวาง: ลองไถลตามแกน x หรือ y
    const sx = round2(m.gx + Math.sign(dx) * Math.min(s, Math.abs(dx)));
    const sy = round2(m.gy + Math.sign(dy) * Math.min(s, Math.abs(dy)));
    if (Math.abs(dx) >= Math.abs(dy) && dx !== 0 && standable(sx, m.gy)) { nx = sx; ny = m.gy; }
    else if (dy !== 0 && standable(m.gx, sy)) { nx = m.gx; ny = sy; }
    else if (dx !== 0 && standable(sx, m.gy)) { nx = sx; ny = m.gy; }
    else return null; // ทางตัน
  }
  // ไม่ได้บุก: ห้ามเดินลึกเข้าเขตเมือง (ถ้าอยู่ในเขตอยู่แล้ว เดินออกได้)
  if (keepOut) {
    const gapNew = townKeepOutGap(ctx, nx, ny);
    if (gapNew < 0 && gapNew < townKeepOutGap(ctx, m.gx, m.gy)) return null;
  }
  if (Math.hypot(tx - nx, ty - ny) < 0.05) { m.gx = tx; m.gy = ty; return true; }
  m.gx = nx; m.gy = ny;
  return false;
}

/** เดินกลับรังไม่ได้ (ทางตัน) → ย้ายรังไปจุดที่ยืนได้นอกเขตเมืองที่ใกล้ที่สุดในรัศมี leash×2 */
function relocateHome(ctx, m) {
  const M = ctx.balance.guild.monsters;
  const r = M.leash * 2;
  let best = null;
  let bd = Infinity;
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      const x = Math.round(m.gx) + dx;
      const y = Math.round(m.gy) + dy;
      if (!monsterCanStand(getTile(ctx.world, x, y)) || townKeepOutGap(ctx, x, y) < 1) continue; // ห่างขอบเขตเมืองอย่างน้อย 1 ช่อง
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = { x, y }; }
    }
  }
  if (best) { m.homeGx = best.x; m.homeGy = best.y; return true; }
  return false;
}

/** เอามอนออกจากโลกเงียบๆ (หนีกลับเข้าป่า) — ใช้เมื่อกลับรังไม่ได้ กันมอนค้างในเมืองจนชาวเมืองไม่กล้าออกทำงาน */
function despawnMonster(ctx, m) {
  const i = ctx.world.monsters.indexOf(m);
  if (i !== -1) ctx.world.monsters.splice(i, 1);
}

/** เริ่มเดินกลับรังตามเส้นทางจริง (หลบอาคาร) รังอยู่ในเขตเมือง → ย้ายรังออกนอกเขตก่อน */
function startReturn(ctx, m) {
  m.raiding = null;
  m.tx = null; m.ty = null;
  if (townKeepOutGap(ctx, m.homeGx, m.homeGy) < 1 && !relocateHome(ctx, m)) { despawnMonster(ctx, m); return; }
  const path = findPath(ctx.world, { gx: m.gx, gy: m.gy }, { gx: m.homeGx, gy: m.homeGy }, { maxNodes: ctx.balance.guild.monsters.returnPathNodes });
  if (!path) { despawnMonster(ctx, m); return; }
  m.returning = true;
  m.returnSince = ctx.minutes;
  m.returnPath = path;
}

function followReturn(ctx, m) {
  const M = ctx.balance.guild.monsters;
  if (!Array.isArray(m.returnPath)) { startReturn(ctx, m); return; } // เซฟเก่าที่ยังไม่มีเส้นทาง
  if (ctx.minutes - (m.returnSince ?? ctx.minutes) > M.returnTimeout) { despawnMonster(ctx, m); return; }
  const next = m.returnPath[0];
  if (!next) { m.returning = false; m.returnPath = null; m.returnSince = null; return; }
  // เส้นทางมาจาก findPath จึงเดินบนช่องที่ชาวเมืองเดินได้ (รวมลานเมือง)
  const res = stepToward(ctx, m, next.gx, next.gy, M.chaseSpeed, false, tileIsWalkable);
  if (res === true) m.returnPath.shift();
  else if (res === null) despawnMonster(ctx, m);
}

function moveMonster(ctx, m, engaged) {
  const M = ctx.balance.guild.monsters;
  // หมดเวลาบุก → เดินกลับรังโดยไม่หยุดสู้ (ไม่ค้างอยู่กลางเมือง)
  if (m.raiding && ctx.minutes >= (m.raidUntil || 0)) { startReturn(ctx, m); return; }
  if (m.returning) { followReturn(ctx, m); return; }
  if (engaged) return; // กำลังสู้อยู่ ยืนสู้
  if (m.raiding) {
    const town = KINGDOM_SPAWNS[m.raiding];
    if (!town) { startReturn(ctx, m); return; }
    if (Math.hypot(town.gx - m.gx, town.gy - m.gy) > 3) {
      if (stepToward(ctx, m, town.gx, town.gy, M.chaseSpeed) === null) startReturn(ctx, m); // ติดอาคาร → เลิกบุก
    }
    return;
  }
  // ไม่ได้บุกแต่อยู่ในเขตเมือง (เช่นเกิดชิดเมือง หรือเซฟเก่า) → กลับรังนอกเขต
  if (townKeepOutGap(ctx, m.gx, m.gy) < -0.5) { startReturn(ctx, m); return; }
  if ((m.waitUntil || 0) > ctx.minutes) return;
  if (typeof m.tx !== 'number') { pickWanderTarget(ctx, m); return; }
  const arrived = stepToward(ctx, m, m.tx, m.ty, M.wanderSpeed, true);
  if (arrived === null || arrived) {
    m.tx = null; m.ty = null;
    m.waitUntil = ctx.minutes + ctx.rng.int(M.wanderPauseMin, M.wanderPauseMax);
  }
}

// ============================================================================
// การต่อสู้
// ============================================================================
function hurtAgent(ctx, agent, amount, cause) {
  if (!(amount > 0)) return;
  if (typeof health.damageAgent === 'function') {
    health.damageAgent(ctx, agent, amount, cause);
    return;
  }
  // ยังไม่มีระบบสุขภาพ: สะสมบาดแผล ถึงเกณฑ์แล้วต้องพักรักษาตัว (injuredUntil) และแผลหายเองวันละนิด
  const H = ctx.balance.guild.hunters;
  agent.wounds = round2((agent.wounds || 0) + amount);
  if (agent.wounds >= H.woundsToInjure) {
    const from = Math.max(ctx.minutes, agent.injuredUntil || 0);
    agent.injuredUntil = Math.round(from + agent.wounds * H.injuryMinutesPerDamage);
    agent.wounds = 0;
  }
}

function killMonster(ctx, m, kId, byText) {
  const G = ctx.balance.guild;
  const idx = ctx.world.monsters.indexOf(m);
  if (idx !== -1) ctx.world.monsters.splice(idx, 1);
  const drop = {
    id: nextId('drop'), gx: round2(m.gx), gy: round2(m.gy), tier: m.tier, anim: round2(ctx.rng.float(0, 5)),
    kingdom: kId, claimUntil: ctx.minutes + G.drops.claimMinutes, expiresAt: ctx.minutes + G.drops.expireMinutes,
  };
  ctx.world.drops.push(drop);
  const k = ctx.state.kingdoms[kId];
  if (k) {
    ensureCrystals(k);
    const before = guildLevel(ctx, k);
    k.guildExp += G.expPerKill[m.tier] || 0;
    pushEventLog(`⚔️ [${k.name}] ${byText} ปราบ${m.name}ได้ ทิ้งคริสตัลระดับ${TIER_TH[m.tier] || m.tier}ไว้`, kId);
    const after = guildLevel(ctx, k);
    if (after > before) pushEventLog(`🏅 [${k.name}] กิลด์นักผจญภัยเลื่อนเป็น Lv.${after}`, kId);
  }
  return drop;
}

function damageMonster(ctx, m, amount, kId) {
  m.hp = round2(m.hp - amount);
  m.hitFlash = 1;
  m.provokedUntil = ctx.minutes + 60;
  m.lastHitBy = kId;
  return m.hp <= 0;
}

// ยอดที่ถูกขโมยต่อคืน: kingdom.econ.raid = { night, stolen, cap, reported }
//   night = เลขคืน (นับจากเที่ยงวัน: คืนเดียวกันตั้งแต่ 12:00 ถึง 12:00 วันถัดไป) | ledger แหล่ง 'monster' (AI ของผู้ช้วย6 อ่าน econ.lastDay.out.food.monster)
const nightOf = (minutes) => Math.floor((minutes - 720) / 1440);

/**
 * อาหารที่ถูกมอนขโมยคืนล่าสุด (pure: อ่าน state อย่างเดียว — UI ใช้ตัวนี้แทนการคิดเลขคืนเอง)
 * @returns {{ stolen: number, cap: number, night: number, current: boolean } | null}
 *   current = เป็นคืนปัจจุบัน (คืนหนึ่งนับ 12:00 → 12:00 วันถัดไป) | ยังไม่เคยโดน = null
 */
export function lastRaid(state, kId) {
  const r = state?.kingdoms?.[kId]?.econ?.raid;
  if (!r || typeof r !== 'object' || typeof r.night !== 'number') return null;
  const stolen = Number(r.stolen) || 0;
  return { stolen: Math.ceil(stolen), cap: Number(r.cap) || 0, night: r.night, current: r.night === nightOf(Number(state.minutes) || 0) };
}

function raidBox(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return null;
  const econ = ensureEcon(k);
  const night = nightOf(ctx.minutes);
  if (!econ.raid || econ.raid.night !== night) {
    const M = ctx.balance.guild.monsters;
    const cap = Math.max(M.raidStealCapMin, Math.ceil(foodNeedPerDay(ctx, kId) * M.raidStealCapDays));
    econ.raid = { night, stolen: 0, cap, reported: false };
  }
  return econ.raid;
}

/** มอนที่บุกถึงลานเมืองแต่ทุกคนหลบอยู่ในบ้าน → ขโมยอาหารในคลังแทน (ไม่เกินเพดานต่อคืนของเมืองนั้น) */
function raidLoot(ctx, m) {
  const M = ctx.balance.guild.monsters;
  if (!m.raiding || (m.cdUntil || 0) > ctx.minutes) return;
  const town = KINGDOM_SPAWNS[m.raiding];
  if (!town || Math.hypot(town.gx - m.gx, town.gy - m.gy) > 3.5) return;
  m.cdUntil = ctx.minutes + M.attackCooldown;
  const box = raidBox(ctx, m.raiding);
  if (!box) return;
  const room = Math.max(0, box.cap - box.stolen);
  if (room <= 0) { m.raidUntil = ctx.minutes; return; } // ขโมยครบเพดานคืนนี้แล้ว → ถอยกลับ
  const stolen = removeResource(ctx, m.raiding, 'food', Math.min(M.raidStealFood, room), 'monster');
  if (stolen > 0) box.stolen = round2(box.stolen + stolen);
}

/** เช้าวันใหม่: สรุปอาหารที่ถูกขโมยเมื่อคืนครั้งเดียว (บันทึกเมือง + toast ถึงเจ้าของ) พร้อมบอกวิธีกัน */
function reportRaids(ctx) {
  const M = ctx.balance.guild.monsters;
  if (ctx.hour !== M.raidReportHour) return;
  const lastNight = nightOf(ctx.minutes);
  for (const [kId, k] of Object.entries(ctx.state.kingdoms)) {
    const box = k.econ?.raid;
    if (!box || box.night !== lastNight || box.reported || !(box.stolen > 0)) continue;
    box.reported = true;
    const counts = buildingCounts(ctx, kId);
    const hint = counts.guild_hall || counts.police_station
      ? 'รับชาวเมืองเข้ากิลด์หรือฝึกตำรวจเพิ่มเพื่อกันได้'
      : `สร้าง${buildingName('guild_hall')}หรือ${buildingName('police_station')}เพื่อกันได้`;
    const text = `⚠️ [${k.name}] มอนสเตอร์ขโมยอาหารในคลังไป ${Math.ceil(box.stolen)} หน่วยเมื่อคืน — ${hint}`;
    pushEventLog(text, kId);
    ctx.emit(EVENTS.TOAST, { message: text, tone: 'warn', kingdomId: kId, ownerOnly: true });
  }
}

function combat(ctx) {
  const G = ctx.balance.guild;
  const world = ctx.world;
  const agents = world.agents || [];
  const reach = Math.max(G.hunters.attackRange, G.monsters.attackRange);
  for (const m of [...world.monsters]) {
    if (!world.monsters.includes(m)) continue;
    // ชาวเมืองในระยะ
    const near = [];
    for (const a of agents) {
      if (Math.abs(a.gx - m.gx) > reach || Math.abs(a.gy - m.gy) > reach) continue;
      if (sheltered(a)) continue;
      const d = dist(a, m);
      if (d <= reach) near.push({ a, d });
    }
    m.engaged = near.length > 0;
    if (!near.length) {
      raidLoot(ctx, m);
      continue;
    }
    near.sort((p, q) => p.d - q.d || String(p.a.id).localeCompare(String(q.a.id)));

    // นักผจญภัยโจมตี
    let killed = false;
    for (const { a, d } of near) {
      if (!a.inGuild || d > G.hunters.attackRange || !fitToFight(ctx, a)) continue;
      if ((a.huntCdUntil || 0) > ctx.minutes) continue;
      const k = ctx.state.kingdoms[a.kingdom];
      if (!k) continue;
      a.huntCdUntil = ctx.minutes + G.hunters.attackCooldown;
      if (damageMonster(ctx, m, hunterAttack(ctx, k), a.kingdom)) {
        killMonster(ctx, m, a.kingdom, a.name);
        killed = true;
        break;
      }
    }
    if (killed) continue;

    // มอนสเตอร์โจมตีกลับ (aggressive โจมตีเองเสมอ, ตัวอื่นสู้กลับเมื่อถูกตี)
    const angry = !m.returning && (m.aggressive || (m.provokedUntil || 0) > ctx.minutes);
    if (!angry || (m.cdUntil || 0) > ctx.minutes) continue;
    const target = near.find(({ d }) => d <= G.monsters.attackRange)?.a;
    if (!target) continue;
    m.cdUntil = ctx.minutes + G.monsters.attackCooldown;
    const k = ctx.state.kingdoms[target.kingdom];
    const armor = target.inGuild ? techEffect(k?.techs, 'hunterArmor') : 0;
    const dmg = round2(m.atk * (target.inGuild ? 1 - armor : G.hunters.villagerDamageMult));
    hurtAgent(ctx, target, dmg, `ถูก${m.name}โจมตี`);
  }
}

// ============================================================================
// คริสตัลที่มอนสเตอร์ทิ้งไว้ (drop)
// ============================================================================
const canClaim = (ctx, drop, kId) => !drop.kingdom || drop.kingdom === kId || (drop.claimUntil || 0) <= ctx.minutes;

/** เก็บ drop (ระบบชาวเมืองเรียกเมื่อเดินถึง) คืน true ถ้าเก็บได้ */
export function pickupDrop(ctx, agent, dropId) {
  const drops = ctx.world?.drops || [];
  const drop = drops.find((d) => d.id === dropId);
  if (!agent || !drop || agent.carrying) return false;
  if (!canClaim(ctx, drop, agent.kingdom)) return false;
  if (dist(agent, drop) > Math.max(1.5, ctx.balance.guild.drops.pickupRange)) return false;
  drops.splice(drops.indexOf(drop), 1);
  agent.carrying = `crystal_${drop.tier}`;
  return true;
}

/** ฝากคริสตัลที่ถืออยู่เข้าคลังกิลด์ของเมือง คืน true ถ้าฝากได้ */
export function depositCarried(ctx, agent) {
  if (!agent || typeof agent.carrying !== 'string' || !agent.carrying.startsWith('crystal_')) return false;
  const tier = agent.carrying.slice('crystal_'.length);
  const k = ctx.state.kingdoms[agent.kingdom];
  agent.carrying = null;
  if (!k || !TIERS.includes(tier)) return false;
  ensureCrystals(k);
  k.crystals[tier] += 1;
  k.guildExp += ctx.balance.guild.expPerDeposit[tier] || 0;
  return true;
}

function dropsTick(ctx) {
  const G = ctx.balance.guild;
  const world = ctx.world;
  world.drops = (world.drops || []).filter((d) => !(typeof d.expiresAt === 'number' && d.expiresAt <= ctx.minutes));
  for (const a of world.agents || []) {
    // กันพลาด: ยืนทับ drop แล้วเก็บเลย
    if (a.inGuild && !a.carrying && world.drops.length) {
      const d = world.drops.find((x) => canClaim(ctx, x, a.kingdom) && dist(a, x) <= G.drops.pickupRange);
      if (d) pickupDrop(ctx, a, d.id);
    }
    // กันพลาด: ถือคริสตัลมาถึงศาลากลางแล้วฝากเลย
    if (typeof a.carrying === 'string' && a.carrying.startsWith('crystal_')) {
      const town = KINGDOM_SPAWNS[a.kingdom];
      if (town && Math.hypot(a.gx - town.gx, a.gy - town.gy) <= G.drops.depositRange) depositCarried(ctx, a);
    }
  }
}

// ============================================================================
// งานล่าของสมาชิกกิลด์ (ระบบชาวเมืองเรียก)
// ============================================================================
/**
 * ล่าตัวนี้ไหวไหม: ประมาณความเสียหายที่นักผจญภัย 1 คนจะโดนก่อนกลุ่ม (party คน) ฆ่ามันได้
 * ต้องไม่เกิน safeHuntDamage ของ health สูงสุด (ไม่เช่นนั้นรอให้กิลด์ใหญ่ขึ้น/มีอาวุธก่อน)
 */
export function canTakeOn(ctx, kingdom, m, party) {
  const G = ctx.balance.guild;
  const n = Math.max(1, party);
  const hits = Math.ceil(m.hp / (hunterAttack(ctx, kingdom) * n));
  const fightMinutes = hits * G.hunters.attackCooldown;
  const monsterHits = Math.ceil(fightMinutes / G.monsters.attackCooldown);
  const dmgPerHunter = (monsterHits * m.atk * (1 - techEffect(kingdom?.techs, 'hunterArmor'))) / n;
  const maxHealth = ctx.balance.society?.health?.max ?? 100;
  return dmgPerHunter <= maxHealth * G.hunters.safeHuntDamage;
}

/**
 * งานถัดไปของสมาชิกกิลด์: เก็บคริสตัล → ป้องกันเมือง → ล่าในเขต (เมื่อเปิดโหมดล่าและไม่ใช่กลางคืน) | null = ไปทำงานปกติ
 * @returns {{ kind: 'monster'|'drop', id: string, gx: number, gy: number } | null}
 */
export function pickHuntTask(ctx, agent) {
  if (!agent?.inGuild || !fitToFight(ctx, agent)) return null;
  const k = ctx.state.kingdoms[agent.kingdom];
  const town = KINGDOM_SPAWNS[agent.kingdom];
  if (!k || !town || hallCount(ctx, agent.kingdom) === 0) return null;
  const G = ctx.balance.guild;
  const radius = G.hunters.huntRadiusBase + G.hunters.huntRadiusPerLevel * guildLevel(ctx, k);
  const nearestTo = (list) => {
    let best = null;
    let bd = Infinity;
    for (const x of list) {
      const d = dist(agent, x);
      if (d < bd || (d === bd && String(x.id) < String(best?.id))) { bd = d; best = x; }
    }
    return best;
  };
  const task = (kind, x) => ({ kind, id: x.id, gx: Math.round(x.gx), gy: Math.round(x.gy) });

  if (!agent.carrying) {
    const drop = nearestTo((ctx.world.drops || []).filter((d) => canClaim(ctx, d, agent.kingdom) && dist(d, town) <= radius));
    if (drop) return task('drop', drop);
  }
  const monsters = ctx.world.monsters || [];
  const threat = nearestTo(monsters.filter((m) => dist(m, town) <= G.threatRadius));
  if (threat) return task('monster', threat);
  if (k.huntMode && !isNight(ctx.minutes) && !agent.carrying) {
    const party = guildMembers(ctx, agent.kingdom).filter((a) => fitToFight(ctx, a)).length;
    const prey = nearestTo(monsters.filter((m) => dist(m, town) <= radius && canTakeOn(ctx, k, m, party)));
    if (prey) return task('monster', prey);
  }
  return null;
}

// ============================================================================
// ระบบ
// ============================================================================
function townGuard(ctx) {
  const TG = ctx.balance.guild.townGuard;
  for (const kId of Object.keys(ctx.state.kingdoms)) {
    const guard = professionTotal(ctx, kId, 'guard');
    const town = KINGDOM_SPAWNS[kId];
    if (!(guard > 0) || !town) continue;
    let target = null;
    let bd = Infinity;
    for (const m of ctx.world.monsters) {
      const d = Math.hypot(m.gx - town.gx, m.gy - town.gy);
      if (d <= TG.radius && d < bd) { bd = d; target = m; }
    }
    if (target && damageMonster(ctx, target, guard * TG.damagePerGuardPoint, kId)) killMonster(ctx, target, kId, 'ตำรวจประจำเมือง');
  }
}

function nightRaids(ctx) {
  const M = ctx.balance.guild.monsters;
  if (!isNight(ctx.minutes)) return;
  const towns = Object.keys(ctx.state.kingdoms).map((id) => ({ id, ...KINGDOM_SPAWNS[id] })).filter((t) => typeof t.gx === 'number');
  // ถอยกลับก่อนชาวเมืองออกจากบ้าน (raidEndHour ของเช้าวันถัดไป)
  const dayStart = Math.floor(ctx.minutes / 1440) * 1440;
  const raidUntil = (ctx.hour >= 19 ? dayStart + 1440 : dayStart) + M.raidEndHour * 60;
  if (ctx.day < M.raidFromDay) return; // ช่วงต้นเกมยังไม่บุกเมือง
  const popOf = (kId) => (ctx.world.agents || []).reduce((n, a) => n + (a.kingdom === kId ? 1 : 0), 0);
  const targets = towns.filter((t) => popOf(t.id) >= M.raidMinPop); // เมืองเล็กไม่ถูกบุก
  for (const m of ctx.world.monsters) {
    if (!m.aggressive || m.raiding) continue;
    let best = null;
    let bd = Infinity;
    for (const t of targets) {
      const d = Math.hypot(m.gx - t.gx, m.gy - t.gy);
      if (d <= M.raidRange && d < bd) { bd = d; best = t; }
    }
    if (!best || !ctx.rng.chance(M.raidChancePerNightHour)) continue;
    m.raiding = best.id;
    m.raidUntil = raidUntil;
    m.returning = false;
    m.returnPath = null;
    const k = ctx.state.kingdoms[best.id];
    pushEventLog(`🌙 [${k.name}] ${m.name}กำลังบุกเข้าใกล้เมืองในยามค่ำคืน!`, best.id);
  }
}

export const guildSystem = {
  id: 'guild',
  onReset(ctx) {
    for (const k of Object.values(ctx.state.kingdoms)) ensureCrystals(k);
    if (!ctx.world) return;
    if (!Array.isArray(ctx.world.monsters)) ctx.world.monsters = [];
    if (!Array.isArray(ctx.world.drops)) ctx.world.drops = [];
    for (const m of ctx.world.monsters) initMonster(ctx, m);
  },
  onTick(ctx) {
    const world = ctx.world;
    if (!world?.monsters) return;
    const decay = ctx.balance.guild.monsters.hitFlashDecay;
    for (const m of [...world.monsters]) { // สำเนา: มอนอาจหายไประหว่างเดิน (despawnMonster)
      initMonster(ctx, m);
      if (m.hitFlash > 0) m.hitFlash = Math.max(0, round2(m.hitFlash - decay));
      moveMonster(ctx, m, m.engaged);
    }
    combat(ctx);
    dropsTick(ctx);
  },
  onHour(ctx) {
    if (!ctx.world?.monsters) return;
    townGuard(ctx);
    nightRaids(ctx);
    reportRaids(ctx);
  },
  onDay(ctx) {
    if (!ctx.world?.monsters) return;
    const heal = ctx.balance.guild.hunters.woundsHealPerDay;
    for (const a of ctx.world.agents || []) if (a.wounds > 0) a.wounds = Math.max(0, round2(a.wounds - heal));
    const M = ctx.balance.guild.monsters;
    const cap = monsterCap(ctx);
    const missing = cap - ctx.world.monsters.length;
    // เหลือน้อยกว่าครึ่งเพดาน (เช่นแผนที่เล็กที่กิลด์หลายเมืองล่าหมด) → เกิดเร็วขึ้น
    const scarce = ctx.world.monsters.length < cap * M.scarceBelow;
    const perDay = scarce ? M.respawnPerDayScarce : M.respawnPerDay;
    const chance = scarce ? M.respawnChanceScarce : M.respawnChance;
    let spawned = 0;
    for (let i = 0; i < missing && spawned < perDay; i++) {
      if (ctx.rng.chance(chance) && spawnMonster(ctx, { preferFar: scarce })) spawned++;
    }
  },
};

// ============================================================================
// คำสั่ง
// ============================================================================
function recruitGuild(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const agent = (ctx.world?.agents || []).find((a) => a.id === params?.agentId);
  if (!agent || agent.kingdom !== kingdomId) return { ok: false, reason: 'ไม่พบชาวเมืองคนนี้ในอาณาจักร' };

  if (params?.leave) {
    if (!agent.inGuild) return { ok: false, reason: `${agent.name} ไม่ได้เป็นสมาชิกกิลด์` };
    if (ctx.dryRun) return { ok: true };
    agent.inGuild = false;
    return { ok: true, message: `[${k.name}] ${agent.name} ออกจากกิลด์กลับไปทำงานในเมือง`, data: { agentId: agent.id } };
  }

  if (agent.inGuild) return { ok: false, reason: `${agent.name} เป็นสมาชิกกิลด์อยู่แล้ว` };
  const info = guildInfo(ctx, kingdomId);
  if (!info.hasHall) return { ok: false, reason: 'ต้องสร้างอาคารกิลด์นักผจญภัยก่อน' };
  const workingAge = ctx.balance.society?.workingAge ?? ctx.balance.economy.labor.workingAge;
  if ((Number(agent.age) || 0) < workingAge) return { ok: false, reason: `${agent.name} ยังเป็นเด็ก รับเข้ากิลด์ไม่ได้` };
  if (!canWork(ctx, agent)) return { ok: false, reason: `${agent.name} กำลังป่วยหรือบาดเจ็บ รอให้หายก่อน` };
  if (info.members >= info.maxMembers) return { ok: false, reason: `กิลด์เต็มแล้ว (${info.members}/${info.maxMembers} คน) เพิ่มเลเวลกิลด์ด้วยการล่ามอนสเตอร์ หรือสร้างกิลด์เพิ่ม` };
  const cost = ctx.balance.guild.hunters.recruitCost;
  if (!canAfford(k, cost)) return { ok: false, reason: notEnoughReason(k, cost, 'ค่าอุปกรณ์นักผจญภัยไม่พอ') };
  if (ctx.dryRun) return { ok: true };
  spend(ctx, kingdomId, cost, 'guild');
  agent.inGuild = true;
  const note = agent.profession !== 'villager' ? ` (หยุดงาน${PROFESSIONS[agent.profession]?.title ?? ''}ระหว่างอยู่กิลด์)` : '';
  return { ok: true, message: `⚔️ [${k.name}] ${agent.name} เข้าร่วมกิลด์นักผจญภัย${note}`, sfx: 'build', data: { agentId: agent.id } };
}

function toggleHunt(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const on = typeof params?.on === 'boolean' ? params.on : !k.huntMode;
  if (on === Boolean(k.huntMode)) return { ok: false, reason: on ? 'โหมดล่ามอนสเตอร์เปิดอยู่แล้ว' : 'โหมดล่ามอนสเตอร์ปิดอยู่แล้ว' };
  if (on) {
    const info = guildInfo(ctx, kingdomId);
    if (!info.hasHall) return { ok: false, reason: 'ต้องสร้างอาคารกิลด์นักผจญภัยก่อนจึงเปิดโหมดล่าได้' };
    if (info.members === 0) return { ok: false, reason: 'ยังไม่มีนักผจญภัยในกิลด์ ให้รับสมัครสมาชิกก่อน' };
  }
  if (ctx.dryRun) return { ok: true };
  k.huntMode = on;
  return {
    ok: true,
    message: on ? `🔥 [${k.name}] เปิดโหมดล่ามอนสเตอร์ นักผจญภัยออกล่าในเขตเมือง` : `🛡️ [${k.name}] ปิดโหมดล่า นักผจญภัยป้องกันเมืองอย่างเดียว`,
    data: { on },
  };
}

function exchangeCrystal(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const tier = params?.tier;
  const rule = typeof tier === 'string' && Object.hasOwn(ctx.balance.guild.exchange, tier) ? ctx.balance.guild.exchange[tier] : null;
  if (!rule) return { ok: false, reason: `ไม่รู้จักระดับคริสตัลนี้ (เลือก ${Object.values(TIER_TH).join(' / ')})` };
  ensureCrystals(k);
  const have = k.crystals[tier];
  if (have < rule.need) return { ok: false, reason: `คริสตัลระดับ${TIER_TH[tier]}ไม่พอ (มี ${have} ต้องใช้ ${rule.need})` };

  if (rule.promote) {
    const agent = params?.agentId
      ? (ctx.world?.agents || []).find((a) => a.id === params.agentId && a.kingdom === kingdomId)
      : bestPromotionCandidate(ctx, kingdomId);
    if (!agent) return { ok: false, reason: 'ไม่มีชาวเมืองที่มีสายอาชีพให้เลื่อนขั้น' };
    if (agent.profession === 'villager' || (agent.rank || 1) >= 3) return { ok: false, reason: `${agent.name} เลื่อนขั้นต่อไม่ได้แล้ว` };
    if (ctx.dryRun) return { ok: true };
    k.crystals[tier] -= rule.need;
    promoteAgent(ctx, agent);
    return { ok: true, message: `🌟 [${k.name}] ใช้คริสตัลหายากเลื่อนขั้น ${agent.name} เป็น "${getAgentRankTitle(agent)}"`, sfx: 'build', data: { agentId: agent.id } };
  }

  for (const [key, v] of Object.entries(rule.gives)) {
    if (freeSpace(ctx, kingdomId, key) < v) return { ok: false, reason: `คลังเต็ม เก็บผลจากการหลอมไม่ได้ (ต้องมีที่ว่างในคลัง${RESOURCE_LABELS[key]} ${v} หน่วย)` };
  }
  if (ctx.dryRun) return { ok: true };
  k.crystals[tier] -= rule.need;
  const got = Object.entries(rule.gives).map(([key, v]) => [key, addResource(ctx, kingdomId, key, v, 'crystal')]);
  const text = got.map(([key, v]) => `${RESOURCE_LABELS[key]} +${v}`).join(', ');
  return { ok: true, message: `💎 [${k.name}] หลอมคริสตัลระดับ${TIER_TH[tier]} ${rule.need} ชิ้น ได้ ${text}`, sfx: 'build' };
}

export const guildCommands = { recruitGuild, toggleHunt, exchangeCrystal };
