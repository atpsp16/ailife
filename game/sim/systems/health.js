// ผู้ดูแล: ผู้ช่วย3 — สุขภาพ: ป่วย หิว หนาว บาดเจ็บ รักษา เสียชีวิต + command healSick
// ชาวเมืองทุกคนมี health 0–100: อดอาหาร/ขาดฟืน/ป่วยแล้วลด, ได้กินมีบ้านไม่ป่วยแล้วฟื้น, ถึง 0 = เสียชีวิต (QA 10)
// ข้อมูลการขาดแคลนมาจากระบบเศรษฐกิจ (kingdom.econ.foodShortage / coldShortage ของวันก่อน) ซึ่งทำงานก่อนใน onDay
// การใช้สมุนไพรผ่าน removeResource(..., 'heal') ของเศรษฐกิจเท่านั้น
import { isWinter } from '@/game/core/clock';
import { pushEventLog } from '@/game/core/logs';
import * as economy from '@/game/sim/systems/economy';
import { refreshKingdomStats, removeAgent } from '@/game/sim/systems/population';
import { hasBuilding, idOrder } from '@/game/sim/world/grid';

export const DEATH_CAUSES = Object.freeze({
  hunger: 'อดอาหาร',
  sickness: 'ป่วยหนัก',
  cold: 'หนาวจัด',
  old: 'ชราภาพ',
  injury: 'บาดเจ็บสาหัส',
});

function die(ctx, agent, cause) {
  const k = ctx.state.kingdoms[agent.kingdom];
  const label = DEATH_CAUSES[cause] ?? cause;
  removeAgent(ctx, agent, { text: `🕯️ ${agent.name} แห่ง ${k?.name ?? agent.kingdom} เสียชีวิตเพราะ${label}` });
}

/**
 * ทำให้ชาวเมืองบาดเจ็บ (เช่น โดนมอนสเตอร์) health ถึง 0 = เสียชีวิตทันที
 * @param {string} [cause] key ใน DEATH_CAUSES หรือข้อความไทย
 * @returns {{ health: number, died: boolean }}
 */
export function damageAgent(ctx, agent, amount, cause = 'injury') {
  if (!agent || !Number.isFinite(amount) || amount <= 0) return { health: agent?.health ?? 0, died: false };
  agent.health = Math.max(0, (agent.health ?? ctx.balance.society.health.max) - amount);
  if (agent.health <= 0) {
    die(ctx, agent, cause);
    return { health: 0, died: true };
  }
  return { health: agent.health, died: false };
}

/** รักษาคนป่วย 1 คน (ไม่หักสมุนไพร) */
function cure(agent) {
  agent.isSick = false;
  agent.sickDays = 0;
}

function dailyHealth(ctx, kId, k) {
  const S = ctx.balance.society;
  const H = S.health;
  const sick = S.sickness;
  const world = ctx.world;
  const winter = isWinter(Math.max(0, ctx.minutes - 1));
  const hasHospital = hasBuilding(world, kId, 'hospital');
  const hasCare = hasHospital || hasBuilding(world, kId, 'herb_garden');
  const foodShort = Math.min(1, Math.max(0, k.econ?.foodShortage ?? 0));
  const coldShort = Math.min(1, Math.max(0, k.econ?.coldShortage ?? 0));
  const crowded = (k.pop ?? 0) > (k.beds ?? 0);
  const people = world.agents.filter((a) => a.kingdom === kId).sort((a, b) => idOrder(a.id) - idOrder(b.id));

  for (const a of people) {
    const child = a.age < S.age.adultAge;
    const elder = a.age >= S.age.elderAge;
    let damage = 0;

    if (a.isSick) {
      a.sickDays = (a.sickDays || 0) + 1;
      let cured = false;
      if (sick.autoTreat && (k.resources.herbs ?? 0) >= sick.herbCostPerPerson) {
        cured = economy.removeResource(ctx, kId, 'herbs', sick.herbCostPerPerson, 'heal') >= sick.herbCostPerPerson;
      }
      if (!cured && hasHospital && ctx.rng.chance(sick.hospitalCureChance)) cured = true;
      if (!cured && a.sickDays >= sick.minDays && ctx.rng.chance(sick.naturalRecoveryChance)) cured = true;
      if (cured) cure(a);
      else damage += H.sickDamagePerDay + (a.sickDays > sick.maxDays ? H.untreatedSickExtraDamage : 0);
    } else {
      let chance = sick.base;
      if (winter) chance += sick.winter;
      if (!a.homeId) chance += sick.homeless;
      if (crowded) chance += sick.crowded;
      chance += foodShort * sick.hungry;
      if (child) chance += sick.child;
      if (elder) chance += sick.elder;
      if (hasCare) chance *= sick.careMult;
      if (ctx.rng.chance(chance)) {
        a.isSick = true;
        a.sickDays = 1;
        pushEventLog(`🤒 ${a.name} แห่ง ${k.name} ล้มป่วย`, kId);
      }
    }

    // ความทนต่อความหิว/หนาวต่างกันในแต่ละคน (ไม่ให้ทั้งเมืองล้มพร้อมกันในวันเดียว)
    if (foodShort > 0 || coldShort > 0) {
      const v = H.hardshipVariance;
      damage += (foodShort * H.hungerDamage + coldShort * H.coldDamage) * ctx.rng.float(1 - v, 1 + v);
    }
    if (!a.isSick && foodShort < 0.05 && coldShort < 0.05) {
      a.health = Math.min(H.max, a.health + (a.homeId ? H.regenPerDay : H.homelessRegenPerDay));
    }
    a.health = Math.max(0, a.health - damage);

    if (a.health <= 0) {
      const cause = foodShort > 0 && foodShort * H.hungerDamage >= coldShort * H.coldDamage ? 'hunger' : coldShort > 0 ? 'cold' : 'sickness';
      die(ctx, a, cause);
      continue;
    }
    if (elder) {
      const chance = S.age.elderDeathChance + (a.age - S.age.elderAge) * S.age.elderDeathChancePerYear;
      if (ctx.rng.chance(chance)) die(ctx, a, 'old');
    }
  }
  refreshKingdomStats(ctx, kId);
}

export const healthSystem = {
  id: 'health',

  onReset(ctx) {
    if (!ctx.world?.agents) return;
    for (const kId of Object.keys(ctx.state.kingdoms)) refreshKingdomStats(ctx, kId);
  },

  onDay(ctx) {
    if (!ctx.world?.agents) return;
    for (const kId of Object.keys(ctx.state.kingdoms).sort()) dailyHealth(ctx, kId, ctx.state.kingdoms[kId]);
  },
};

// ---------------------------------------------------------------------------
// คำสั่ง
// ---------------------------------------------------------------------------
function healSick(ctx) {
  const { kingdomId: kId, kingdom: k } = ctx;
  const cost = ctx.balance.society.sickness.herbCostPerPerson;
  const sick = ctx.world.agents
    .filter((a) => a.kingdom === kId && a.isSick)
    .sort((a, b) => a.health - b.health || idOrder(a.id) - idOrder(b.id));
  if (!sick.length) return { ok: false, reason: `ชาวเมือง ${k.name} ไม่มีใครป่วย` };
  const affordable = Math.floor((k.resources.herbs ?? 0) / cost);
  if (affordable < 1) return { ok: false, reason: `สมุนไพรไม่พอ (ต้องใช้ ${cost} ต่อคน)` };
  if (ctx.dryRun) return { ok: true };
  const n = Math.min(sick.length, affordable);
  if (economy.removeResource(ctx, kId, 'herbs', n * cost, 'heal') < n * cost) return { ok: false, reason: 'สมุนไพรไม่พอ' };
  sick.slice(0, n).forEach(cure);
  refreshKingdomStats(ctx, kId);
  const left = sick.length - n;
  return {
    ok: true,
    message: `🌿 [${k.name}] ใช้สมุนไพร ${n * cost} หน่วย รักษาผู้ป่วยหาย ${n} คน${left ? ` (ยังป่วยอยู่ ${left} คน)` : ''}`,
    sfx: 'build',
  };
}

export const healthCommands = { healSick };
