// ผู้ดูแล: ผู้ช้วย5 — เทคโนโลยีและผลของมัน + command research
// ข้อมูลเทคอยู่ใน game/config/buildings.js (TECH_TREE) ผลของเทคถูกใช้โดย:
//   economy: farmYield, restaurantYield, herbYield, toolYield, housingComfort, winterFarm, corruptionReduction, storageMult, spoilReduction
//   economy.buildingCost: housingCost (masonry)   professions.gatherMultiplier: gatherYield   guild: hunterAttack, hunterArmor
import { RESOURCE_LABELS, TECH_BY_ID, TECH_TREE, buildingLabel } from '@/game/config/buildings';
import { buildingCounts, canAfford, formatCost, missingResources, spend } from '@/game/sim/systems/economy';

/** ราคาวิจัยของเมืองนี้ (ตอนนี้เท่าราคาตั้งต้น แยกเป็นฟังก์ชันไว้ให้ AI/UI ใช้ตัวเดียวกัน) */
export function researchCost(ctx, kId, techId) {
  const tech = TECH_BY_ID[techId];
  return tech ? { ...tech.cost } : null;
}

/** ตรวจว่าวิจัยได้ไหม → { ok, reason? } (ไม่แก้ state) */
export function researchStatus(ctx, kId, techId) {
  const k = ctx.state.kingdoms[kId];
  const tech = typeof techId === 'string' && Object.hasOwn(TECH_BY_ID, techId) ? TECH_BY_ID[techId] : null;
  if (!k) return { ok: false, reason: 'ไม่พบอาณาจักรนี้' };
  if (!tech) return { ok: false, reason: 'ไม่พบเทคโนโลยีนี้' };
  const techs = Array.isArray(k.techs) ? k.techs : [];
  if (techs.includes(tech.id)) return { ok: false, reason: `วิจัย "${tech.name}" ไปแล้ว` };
  const missing = tech.requires.filter((id) => !techs.includes(id));
  if (missing.length) return { ok: false, reason: `ต้องวิจัย ${missing.map((id) => `"${TECH_BY_ID[id]?.name || id}"`).join(', ')} ก่อน` };
  if (tech.requiresBuilding && !((buildingCounts(ctx, kId)[tech.requiresBuilding] || 0) > 0)) {
    return { ok: false, reason: `ต้องมี ${buildingLabel(tech.requiresBuilding)} ก่อนจึงวิจัย "${tech.name}" ได้` };
  }
  const cost = researchCost(ctx, kId, tech.id);
  if (!canAfford(k, cost)) {
    const lack = Object.entries(missingResources(k, cost)).map(([key, v]) => `${RESOURCE_LABELS[key]} ${Math.ceil(v)}`).join(', ');
    return { ok: false, reason: `ทรัพยากรไม่พอวิจัย "${tech.name}" (ราคา ${formatCost(cost)}, ยังขาด ${lack})` };
  }
  return { ok: true };
}

/** เทคที่วิจัยได้ตอนนี้ + เหตุผลของตัวที่ยังไม่ได้ (UI/AI) */
export function researchOptions(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  return TECH_TREE.map((t) => ({
    id: t.id,
    name: t.name,
    desc: t.desc,
    cost: researchCost(ctx, kId, t.id),
    done: Boolean(k?.techs?.includes(t.id)),
    ...researchStatus(ctx, kId, t.id),
  }));
}

export const researchSystem = {
  id: 'research',
  onReset(ctx) {
    for (const k of Object.values(ctx.state.kingdoms)) {
      // เซฟเก่า/ไฟล์ที่ถูกแก้: เก็บเฉพาะเทคที่รู้จัก ไม่ซ้ำ
      const list = Array.isArray(k.techs) ? k.techs : [];
      k.techs = [...new Set(list.filter((id) => typeof id === 'string' && Object.hasOwn(TECH_BY_ID, id)))];
    }
  },
};

function research(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const status = researchStatus(ctx, kingdomId, params?.techId);
  if (!status.ok) return status;
  if (ctx.dryRun) return { ok: true };
  const tech = TECH_BY_ID[params.techId];
  if (!spend(ctx, kingdomId, researchCost(ctx, kingdomId, tech.id), 'research')) return { ok: false, reason: 'ทรัพยากรไม่พอวิจัย' };
  k.techs = [...(k.techs || []), tech.id];
  return { ok: true, message: `🔬 [${k.name}] วิจัย "${tech.name}" สำเร็จ: ${tech.desc}`, sfx: 'build', data: { techId: tech.id } };
}

export const researchCommands = { research };
