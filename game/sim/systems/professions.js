// ผู้ดูแล: ผู้ช้วย5 — อาชีพและการเลื่อนขั้น + command assignProfession
//
// - ฝึกอาชีพได้เมื่อมีโรงเรียน + อาคารประจำอาชีพ และตำแหน่งยังไม่เต็ม (อาคาร 1 หลังรับได้ slotsPerBuilding คน) มีค่าฝึก
// - XP มาจาก: ทำงานครบวัน (onDay) + ทำงาน 1 ครั้ง (awardWorkXp ที่ระบบชาวเมืองเรียกตอนส่งของ) ×1.5 ถ้ามีโรงเรียน
//   agent.profXp = XP สะสมของขั้นปัจจุบัน, agent.achProgress = % ไปขั้นถัดไป (UI อ่าน)
// - โบนัสของอาชีพ (config/professions.js) ใช้ได้เฉพาะเมื่ออาคารประจำอาชีพยังอยู่และคนนั้นทำงานได้
import { buildingLabel, techEffect } from '@/game/config/buildings';
import { MAX_RANK, PROFESSIONS, getAgentRankTitle, professionEffectValue } from '@/game/config/professions';
import { pushEventLog } from '@/game/core/logs';
import {
  activeProfessionals, buildingCounts, canAfford, canWork, citizensOf, effectProductionMult, notEnoughReason, productivityFactor,
  professionTotal, spend, wageFactor,
} from '@/game/sim/systems/economy';

const round2 = (v) => Math.round(v * 100) / 100;
const workingAge = (ctx) => ctx.balance.society?.workingAge ?? ctx.balance.economy.labor.workingAge;

/** XP ที่ต้องใช้จากขั้น rank ไปขั้นถัดไป (Infinity ถ้าเป็นขั้นสูงสุดแล้ว) */
export function xpForNextRank(ctx, rank) {
  const r = Math.max(1, Math.floor(rank || 1));
  if (r >= MAX_RANK) return Infinity;
  return ctx.balance.economy.professions.xpToRank[r] ?? Infinity;
}

/** อาคารประจำอาชีพของคนนี้ยังอยู่ไหม (villager = true เสมอ) */
export function professionHasBuilding(ctx, agent) {
  const p = PROFESSIONS[agent?.profession];
  if (!p) return false;
  if (!p.reqBuilding) return true;
  return (buildingCounts(ctx, agent.kingdom)[p.reqBuilding] || 0) > 0;
}

/**
 * ตัวคูณของที่ชาวเมืองคนนี้เก็บได้ (ผู้ช่วย3 ใช้ตอนส่งของ: base × gatherMultiplier)
 * = ความสุข/ความไม่สงบ × เทค tools × ผลชั่วคราว × โบนัสอาชีพตามขั้น (ถ้าอาคารประจำอาชีพยังอยู่)
 */
export function gatherMultiplier(ctx, agent, key) {
  const k = ctx.state.kingdoms[agent?.kingdom];
  if (!k) return 1;
  let m = productivityFactor(ctx, k) * (1 + techEffect(k.techs, 'gatherYield')) * effectProductionMult(ctx, k, key);
  if (professionHasBuilding(ctx, agent)) m *= 1 + professionEffectValue(agent.profession, agent.rank, 'gather', { resource: key }) * wageFactor(k);
  return round2(m);
}

/** ผลรวม effect ของมืออาชีพทั้งเมือง เช่น professionEffect(ctx, 'K1', 'buildSpeed') → 0.3 */
export function professionEffect(ctx, kId, kind, filter = null) {
  return professionTotal(ctx, kId, kind, filter);
}

/** ตำแหน่งของอาชีพนี้ในเมือง { used, max } */
export function professionSlots(ctx, kId, professionId, exceptAgentId = null) {
  const p = PROFESSIONS[professionId];
  if (!p || p.id === 'villager') return { used: 0, max: Infinity };
  const per = ctx.balance.economy.professions.slotsPerBuilding;
  const buildings = p.reqBuilding ? buildingCounts(ctx, kId)[p.reqBuilding] || 0 : 1;
  const used = citizensOf(ctx, kId).filter((a) => a.profession === p.id && a.id !== exceptAgentId).length;
  return { used, max: buildings * per };
}

// หมายเหตุ determinism: ห้ามเติมฟิลด์ลง agent ใน onReset (ชาวเมืองที่เกิดหลัง reset จะไม่มีฟิลด์นั้นในการเดินรวดเดียว)
// จึงอ่าน profXp แบบกันค่าหาย และแปลง achProgress ของเซฟเก่าเป็น XP ตอนได้ XP ครั้งแรกเท่านั้น
function currentXp(ctx, agent) {
  const xp = Number(agent.profXp);
  if (Number.isFinite(xp) && xp >= 0) return xp;
  const need = xpForNextRank(ctx, agent.rank);
  const pct = Math.min(99, Math.max(0, Number(agent.achProgress) || 0));
  return Number.isFinite(need) ? Math.floor((pct / 100) * need) : 0;
}

function syncProgress(ctx, agent) {
  const need = xpForNextRank(ctx, agent.rank);
  agent.achProgress = Number.isFinite(need) ? Math.min(99, Math.floor((currentXp(ctx, agent) / need) * 100)) : 100;
}

/** เพิ่ม XP และเลื่อนขั้นถ้าครบ คืนจำนวนขั้นที่เลื่อน */
export function gainXp(ctx, agent, xp) {
  if (!agent || !PROFESSIONS[agent.profession] || agent.profession === 'villager') return 0;
  if (!Number.isFinite(xp) || xp <= 0) return 0;
  agent.rank = Math.min(MAX_RANK, Math.max(1, Math.floor(agent.rank || 1)));
  if (agent.rank >= MAX_RANK) { agent.achProgress = 100; return 0; }
  agent.profXp = round2(currentXp(ctx, agent) + xp);
  let promoted = 0;
  while (agent.rank < MAX_RANK && agent.profXp >= xpForNextRank(ctx, agent.rank)) {
    agent.profXp = round2(agent.profXp - xpForNextRank(ctx, agent.rank));
    agent.rank += 1;
    promoted += 1;
    const k = ctx.state.kingdoms[agent.kingdom];
    pushEventLog(`⭐ [${k?.name ?? agent.kingdom}] ${agent.name} เลื่อนขั้นเป็น "${getAgentRankTitle(agent)}"`, agent.kingdom);
  }
  if (agent.rank >= MAX_RANK) agent.profXp = 0;
  syncProgress(ctx, agent);
  return promoted;
}

/** เลื่อนขั้นทันที 1 ขั้น (คริสตัลหายาก) คืน true ถ้าเลื่อนได้ */
export function promoteAgent(ctx, agent) {
  if (!agent || agent.profession === 'villager' || !PROFESSIONS[agent.profession]) return false;
  if ((agent.rank || 1) >= MAX_RANK) return false;
  agent.rank = Math.max(1, Math.floor(agent.rank || 1)) + 1;
  agent.profXp = 0;
  syncProgress(ctx, agent);
  return true;
}

const schoolMult = (ctx, kId) => ((buildingCounts(ctx, kId).school || 0) > 0 ? ctx.balance.economy.professions.schoolXpMult : 1);

/** XP จากการทำงาน 1 ครั้ง (ผู้ช่วย3 เรียกตอนชาวเมืองส่งของถึงคลัง) */
export function awardWorkXp(ctx, agent, amount = null) {
  if (!agent || agent.profession === 'villager' || !professionHasBuilding(ctx, agent)) return 0;
  const base = amount ?? ctx.balance.economy.professions.workXp;
  const wf = wageFactor(ctx.state.kingdoms[agent.kingdom]);
  return gainXp(ctx, agent, base * schoolMult(ctx, agent.kingdom) * ctx.balance.economy.timeScale.xp * wf);
}

/** คนที่ควรได้เลื่อนขั้นก่อน (มืออาชีพที่ทำงานได้ ขั้นยังไม่สุด XP มากสุด) */
export function bestPromotionCandidate(ctx, kId) {
  const list = citizensOf(ctx, kId).filter((a) => a.profession !== 'villager' && PROFESSIONS[a.profession] && (a.rank || 1) < MAX_RANK);
  list.sort((a, b) => (b.rank || 1) - (a.rank || 1) || currentXp(ctx, b) - currentXp(ctx, a) || String(a.id).localeCompare(String(b.id)));
  return list[0] || null;
}

export const professionsSystem = {
  id: 'professions',
  onReset(ctx) {
    // ซ่อมเฉพาะค่าที่พัง (เซฟถูกแก้/เวอร์ชันเก่า) ไม่เติมฟิลด์ที่ไม่มี เพื่อให้ state หลังโหลดเท่ากับการเดินรวดเดียว
    for (const a of ctx.world?.agents || []) {
      if (a.profession !== undefined && !Object.hasOwn(PROFESSIONS, a.profession)) a.profession = 'villager';
      if (a.rank !== undefined) {
        const r = Math.floor(Number(a.rank));
        const fixed = Number.isFinite(r) ? Math.min(MAX_RANK, Math.max(1, r)) : 1;
        if (fixed !== a.rank) a.rank = fixed;
      }
      if (a.profXp !== undefined && !(Number.isFinite(a.profXp) && a.profXp >= 0)) delete a.profXp;
    }
  },
  onDay(ctx) {
    const daily = ctx.balance.economy.professions.dailyXp * ctx.balance.economy.timeScale.xp;
    for (const kId of Object.keys(ctx.state.kingdoms)) {
      const mult = schoolMult(ctx, kId) * wageFactor(ctx.state.kingdoms[kId]);
      for (const a of activeProfessionals(ctx, kId)) gainXp(ctx, a, daily * mult);
    }
  },
};

function assignProfession(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const agent = (ctx.world?.agents || []).find((a) => a.id === params?.agentId);
  if (!agent || agent.kingdom !== kingdomId) return { ok: false, reason: 'ไม่พบชาวเมืองคนนี้ในอาณาจักร' };
  const profId = params?.profession;
  if (typeof profId !== 'string' || !Object.hasOwn(PROFESSIONS, profId)) return { ok: false, reason: 'ไม่รู้จักอาชีพนี้' };
  const prof = PROFESSIONS[profId];
  if (agent.profession === profId) return { ok: false, reason: `${agent.name} เป็น${prof.title}อยู่แล้ว` };

  let cost = null;
  if (profId !== 'villager') {
    const counts = buildingCounts(ctx, kingdomId);
    if (!(counts.school > 0)) return { ok: false, reason: `ต้องสร้าง ${buildingLabel('school')} ก่อนจึงฝึกอาชีพได้` };
    if (prof.reqBuilding && !(counts[prof.reqBuilding] > 0)) return { ok: false, reason: `อาชีพ${prof.title}ต้องมี ${buildingLabel(prof.reqBuilding)} ก่อน` };
    if ((Number(agent.age) || 0) < workingAge(ctx)) return { ok: false, reason: `${agent.name} ยังเป็นเด็ก ฝึกอาชีพไม่ได้` };
    if (agent.inGuild) return { ok: false, reason: `${agent.name} เป็นนักผจญภัยของกิลด์ ต้องออกจากกิลด์ก่อน` };
    const slots = professionSlots(ctx, kingdomId, profId, agent.id);
    if (slots.used >= slots.max) {
      // ศาลากลางสร้างเพิ่มไม่ได้ จึงไม่แนะนำให้สร้าง
      const more = prof.reqBuilding && prof.reqBuilding !== 'townhall' ? ` สร้าง ${buildingLabel(prof.reqBuilding)} เพิ่มเพื่อเปิดตำแหน่ง` : '';
      return { ok: false, reason: `ตำแหน่ง${prof.title}เต็มแล้ว (${slots.used}/${slots.max})${more}` };
    }
    cost = ctx.balance.economy.professions.trainingCost;
    if (!canAfford(k, cost)) return { ok: false, reason: notEnoughReason(k, cost, 'ค่าฝึกอาชีพไม่พอ') };
  }
  if (ctx.dryRun) return { ok: true };
  if (cost && !spend(ctx, kingdomId, cost, 'training')) return { ok: false, reason: notEnoughReason(k, cost, 'ค่าฝึกอาชีพไม่พอ') };

  const lostRank = agent.profession !== 'villager' && (agent.rank || 1) > 1 ? agent.rank : 0;
  agent.profession = prof.id;
  agent.job = prof.job;
  agent.rank = 1;
  agent.profXp = 0;
  agent.achProgress = 0;
  const message = prof.id === 'villager'
    ? `[${k.name}] ${agent.name} กลับไปเป็นชาวบ้านทั่วไป`
    : `🎓 [${k.name}] ${agent.name} เข้าฝึกอาชีพ "${getAgentRankTitle(agent)}"`;
  return { ok: true, message, sfx: 'build', data: { agentId: agent.id, profession: prof.id, lostRank } };
}

export const professionsCommands = { assignProfession };

// คนที่ทำงานได้ (ให้ระบบอื่น/เทสต์ใช้ซ้ำ)
export { canWork };
