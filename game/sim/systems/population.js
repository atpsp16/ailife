// ผู้ดูแล: ผู้ช่วย3 — ประชากร: อายุ การเกิด ย้ายเข้า-ออก บ้าน + command inviteImmigrant / holdFestival
// - pop / beds / sickCount ของเมืองเป็นค่าที่คำนวณจากของจริงเท่านั้น (refreshKingdomStats)
// - คำนวณเตียงว่างใหม่หลังทุกการเกิด/ย้ายเข้า (ไม่เกินเตียงอีก: QA 18) เทศกาลเพิ่มผู้ใหญ่ ไม่สร้างทารก
// - ประชากรลดได้จริง: ย้ายออกเมื่อความสุขต่ำหรืออดอาหารติดกันหลายวัน (QA 10) ส่วนการตายอยู่ใน health.js
// - ห้ามเขียน happiness ตรงๆ ใช้ addEffect/adjustMood ของระบบเศรษฐกิจ
import { nextId } from '@/game/core/ids';
import { pushEventLog } from '@/game/core/logs';
import * as economy from '@/game/sim/systems/economy';
import { forgetAgent } from '@/game/sim/systems/agents';
import { START_JOBS, createCitizen, pickCitizenName } from '@/game/sim/world/citizens';
import { assignHomes } from '@/game/sim/world/housing';
import { bedsOf, getTile, idOrder, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';

const sortedKingdomIds = (state) => Object.keys(state.kingdoms).sort();
export const citizensOfKingdom = (world, kId) => (world?.agents ?? []).filter((a) => a.kingdom === kId);

/**
 * อัปเดต pop / beds / sickCount / homeless ของเมืองให้ตรงกับของจริง
 * homeless เก็บเป็นค่าระดับเมือง เพราะออนไลน์ server ไม่ส่ง homeId ของชาวเมืองมาให้ client (server/net.ts AGENT_FIELDS)
 */
export function refreshKingdomStats(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  if (!k || !ctx.world) return;
  const people = citizensOfKingdom(ctx.world, kId);
  k.pop = people.length;
  k.beds = bedsOf(ctx.world, kId);
  k.sickCount = people.filter((a) => a.isSick).length;
  k.homeless = people.filter((a) => !a.homeId).length;
}

export function refreshAllKingdoms(ctx) {
  for (const kId of sortedKingdomIds(ctx.state)) refreshKingdomStats(ctx, kId);
}

/** เตียงว่างจริง ณ ตอนนี้ */
export function freeBeds(ctx, kId) {
  return bedsOf(ctx.world, kId) - citizensOfKingdom(ctx.world, kId).length;
}

/** อาหารในคลังพอกินกี่วัน */
function foodDays(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const need = typeof economy.foodNeedPerDay === 'function' ? economy.foodNeedPerDay(ctx, kId) : citizensOfKingdom(ctx.world, kId).length;
  return (k?.resources?.food ?? 0) / Math.max(0.5, need || 0);
}

/** ช่องลานของเมืองที่เดินได้ (จุดเกิด/จุดมาถึงของผู้อพยพ) */
function arrivalSpots(ctx, kId) {
  const hall = townHallOf(ctx.world, kId);
  if (!hall) return [];
  const r = ctx.balance.world.town.plazaRadius;
  const spots = [];
  for (let dx = -r; dx <= r; dx++) {
    for (let dy = -r; dy <= r; dy++) {
      const t = getTile(ctx.world, hall.gx + dx, hall.gy + dy);
      if (t?.reserved === 'plaza' && tileIsWalkable(t)) spots.push(t);
    }
  }
  return spots;
}

/**
 * เพิ่มชาวเมืองใหม่ 1 คนที่ลานของเมือง (ใช้ ctx.rng) แล้วจัดบ้าน/อัปเดตสถิติ
 * @returns {object|null} agent
 */
export function spawnCitizen(ctx, kId, { age = 0 } = {}) {
  const world = ctx.world;
  const spots = arrivalSpots(ctx, kId);
  const hall = townHallOf(world, kId);
  const spot = spots.length ? ctx.rng.pick(spots) : hall?.door;
  if (!spot) return null;
  const agent = createCitizen({
    id: nextId('agent'),
    name: pickCitizenName(ctx.rng, world.agents),
    kingdom: kId,
    gx: spot.gx,
    gy: spot.gy,
    age,
    minutes: ctx.minutes,
    job: ctx.rng.pick(START_JOBS),
    rng: ctx.rng,
    balance: ctx.balance,
  });
  world.agents.push(agent);
  assignHomes(world, kId);
  refreshKingdomStats(ctx, kId);
  return agent;
}

/**
 * เอาชาวเมืองออกจากโลก (ตาย/ย้ายออก) แล้วจัดบ้าน/อัปเดตสถิติ
 * @param {{ text?: string }} [options] text = ข้อความลงบันทึกเหตุการณ์
 */
export function removeAgent(ctx, agent, { text } = {}) {
  const world = ctx.world;
  const idx = world.agents.indexOf(agent);
  if (idx === -1) return false;
  forgetAgent(agent);
  world.agents.splice(idx, 1);
  assignHomes(world, agent.kingdom);
  refreshKingdomStats(ctx, agent.kingdom);
  if (text) pushEventLog(text, agent.kingdom);
  return true;
}

/** เติมฟิลด์ภายในที่ขาด (เช่น โหลดจากไฟล์ v4) ให้ระบบทำงานต่อได้ */
function normalizeAgent(ctx, agent, index) {
  const S = ctx.balance.society;
  if (!Number.isFinite(agent.age)) agent.age = 20;
  if (!Number.isFinite(agent.bornAt)) agent.bornAt = ctx.minutes - Math.round(agent.age * S.age.daysPerYear * 1440);
  if (!Number.isFinite(agent.health)) agent.health = S.health.max;
  if (!Number.isFinite(agent.sickDays)) agent.sickDays = 0;
  if (typeof agent.isSick !== 'boolean') agent.isSick = false;
  if (!agent.job) agent.job = START_JOBS[index % START_JOBS.length];
  if (!agent.task) agent.task = 'idle';
  if (!Array.isArray(agent.path)) agent.path = [];
  if (agent.target === undefined) agent.target = null;
  if (!Number.isFinite(agent.workLeft)) agent.workLeft = 0;
  if (!Number.isFinite(agent.waitUntil)) agent.waitUntil = 0;
}

function updateAges(ctx) {
  const perYear = ctx.balance.society.age.daysPerYear * 1440;
  for (const a of ctx.world.agents) {
    a.age = Math.floor(((ctx.minutes - a.bornAt) / perYear) * 10) / 10;
  }
}

function births(ctx, kId, k) {
  const S = ctx.balance.society;
  const B = S.births;
  const people = citizensOfKingdom(ctx.world, kId);
  const adults = people.filter((a) => a.age >= S.age.adultAge).length;
  if (adults < B.minAdults || k.happiness < B.minHappiness || foodDays(ctx, kId) < B.minFoodDays) return;
  for (let born = 0; born < B.maxPerDay; born++) {
    const free = freeBeds(ctx, kId);
    if (free <= 0) return;
    const chance = Math.min(B.maxChance, B.baseChance + free * B.perFreeBed + (k.happiness - B.minHappiness) * B.perHappiness);
    if (!ctx.rng.chance(chance)) return;
    const baby = spawnCitizen(ctx, kId, { age: 0 });
    if (baby) pushEventLog(`👶 ${baby.name} เกิดใหม่ที่ ${k.name} (ประชากร ${k.pop}/${k.beds})`, kId);
  }
}

function immigration(ctx, kId, k) {
  const I = ctx.balance.society.immigration;
  if (freeBeds(ctx, kId) <= 0 || k.happiness < I.minHappiness || foodDays(ctx, kId) < I.minFoodDays) return;
  if (!ctx.rng.chance(I.chance)) return;
  const person = spawnCitizen(ctx, kId, { age: ctx.rng.int(I.ageMin, I.ageMax) });
  if (person) pushEventLog(`🧳 ${person.name} ย้ายเข้ามาอยู่ ${k.name} เพราะมีบ้านว่างและอาหารพอ (ประชากร ${k.pop}/${k.beds})`, kId);
}

function emigration(ctx, kId, k) {
  const S = ctx.balance.society;
  const E = S.emigration;
  const hungryDays = k.econ?.hungryDays ?? 0;
  const unhappy = k.happiness < E.belowHappiness;
  const starving = hungryDays >= E.starvingDays;
  if (!unhappy && !starving) return;
  const reason = starving ? `อดอาหารมา ${hungryDays} วัน` : 'ไม่มีความสุข';
  for (let left = 0; left < E.maxPerDay; left++) {
    const people = citizensOfKingdom(ctx.world, kId);
    if (people.length <= 1 || !ctx.rng.chance(E.chance)) return;
    // คนไร้บ้านย้ายออกก่อน แล้วคนสุขภาพแย่ (เด็กไม่ย้ายออกเอง)
    const candidates = people
      .filter((a) => a.age >= S.age.adultAge)
      .sort((a, b) => (a.homeId ? 1 : 0) - (b.homeId ? 1 : 0) || a.health - b.health || idOrder(a.id) - idOrder(b.id));
    const person = candidates[0];
    if (!person) return;
    removeAgent(ctx, person, { text: `🚶 ${person.name} ย้ายออกจาก ${k.name} (${reason})` });
  }
}

export const populationSystem = {
  id: 'population',

  onReset(ctx) {
    if (!ctx.world?.agents) return;
    ctx.world.agents.forEach((a, i) => normalizeAgent(ctx, a, i));
    for (const kId of sortedKingdomIds(ctx.state)) {
      const k = ctx.state.kingdoms[kId];
      k.society = k.society || {};
      if (!k.society.laborFocus) k.society.laborFocus = 'balanced';
      assignHomes(ctx.world, kId);
    }
    refreshAllKingdoms(ctx);
  },

  onDay(ctx) {
    if (!ctx.world?.agents) return;
    updateAges(ctx);
    for (const kId of sortedKingdomIds(ctx.state)) {
      const k = ctx.state.kingdoms[kId];
      births(ctx, kId, k);
      immigration(ctx, kId, k);
      emigration(ctx, kId, k);
      assignHomes(ctx.world, kId);
      refreshKingdomStats(ctx, kId);
    }
  },
};

// ---------------------------------------------------------------------------
// คำสั่ง (ตรวจเงื่อนไขทั้งหมดที่นี่ dryRun ห้ามแก้ state และห้ามใช้ ctx.rng)
// ---------------------------------------------------------------------------
function inviteImmigrant(ctx) {
  const { kingdomId: kId, kingdom: k } = ctx;
  const S = ctx.balance.society;
  if (freeBeds(ctx, kId) <= 0) return { ok: false, reason: `${k.name} ไม่มีเตียงว่าง สร้างบ้านเพิ่มก่อน` };
  const cost = { food: S.invite.foodCost };
  if (!economy.canAfford(k, cost)) return { ok: false, reason: economy.notEnoughReason(k, cost, 'อาหารไม่พอต้อนรับผู้อพยพ') };
  if (ctx.dryRun) return { ok: true };
  if (!economy.spend(ctx, kId, cost, 'invite')) return { ok: false, reason: 'อาหารไม่พอต้อนรับผู้อพยพ' };
  const person = spawnCitizen(ctx, kId, { age: ctx.rng.int(S.immigration.ageMin, S.immigration.ageMax) });
  return { ok: true, message: `🧳 [${k.name}] ต้อนรับ ${person?.name ?? 'ผู้อพยพ'} เข้าเมือง (ประชากร ${k.pop}/${k.beds})`, sfx: 'build' };
}

function holdFestival(ctx) {
  const { kingdomId: kId, kingdom: k } = ctx;
  const F = ctx.balance.society.festival;
  const free = freeBeds(ctx, kId);
  if (free <= 0) return { ok: false, reason: `${k.name} ไม่มีเตียงว่างสำหรับประชากรใหม่ สร้างบ้านเพิ่มก่อน` };
  const cost = { food: F.foodCost, gold: F.goldCost };
  if (!economy.canAfford(k, cost)) return { ok: false, reason: economy.notEnoughReason(k, cost, 'ทรัพยากรไม่พอจัดเทศกาล') };
  if (ctx.dryRun) return { ok: true };
  if (!economy.spend(ctx, kId, cost, 'festival')) return { ok: false, reason: 'ทรัพยากรไม่พอจัดเทศกาล' };
  const added = Math.min(free, ctx.rng.int(F.minAdded, F.maxAdded));
  for (let i = 0; i < added; i++) spawnCitizen(ctx, kId, { age: ctx.rng.int(ctx.balance.society.immigration.ageMin, ctx.balance.society.immigration.ageMax) });
  if (typeof economy.addEffect === 'function') {
    economy.addEffect(ctx, kId, { key: 'festival', label: '🎉 เทศกาลประจำเมือง', days: F.effectDays, happiness: F.happiness });
  }
  return { ok: true, message: `🎉 [${k.name}] จัดเทศกาล มีผู้คนย้ายเข้ามา ${added} คน ชาวเมืองสนุกสนาน (ประชากร ${k.pop}/${k.beds})`, sfx: 'build' };
}

export const populationCommands = { inviteImmigrant, holdFestival };
