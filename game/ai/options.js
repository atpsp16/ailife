// ผู้ดูแล: ผู้ช้วย6 — ทางเลือก (candidate) ที่สมอง AI พิจารณาในแต่ละรอบคิด
// ทางเลือก = { type, params, key, label, contrib: { need: 0..~1.2 }, base?, cost?, tags[], scale?, variants?, pre?, announce? }
//   contrib   ทางเลือกนี้ช่วยความต้องการด้านไหนเท่าไร (คูณกับความต้องการและน้ำหนักบุคลิกใน aiSystem)
//   base      utility พื้นฐานที่ไม่ขึ้นกับความต้องการ (เช่น ช่วยเพื่อนบ้านที่อดอยาก)
//   variants  params หลายแบบ ลองตามลำดับจนกว่า canExecute ผ่าน (เช่น ข้อเสนอการค้าที่ใจกว้างขึ้นทีละขั้น)
//   pre       บทพูดก่อนลงมือ (เสนอค้า/ขอซื้อที่/ประกาศสงคราม) | announce บทพูดหลังทำสำเร็จ
// ไฟล์นี้ไม่แก้ state และไม่สุ่ม ตัวเลขอยู่ใน ctx.balance.ai (contrib / reference / diplomacy)
import { BUILDING_BLUEPRINTS, RESOURCE_KEYS, TECH_TREE, buildingName } from '@/game/config/buildings';
import { PROFESSIONS } from '@/game/config/professions';
import { seasonOf } from '@/game/core/clock';
import { buildingCost } from '@/game/sim/systems/economy';
import { researchCost } from '@/game/sim/systems/research';
import { claimCost, maxDemand } from '@/game/sim/systems/territory';
import { idOrder, townHallOf } from '@/game/sim/world/grid';
import { clamp01 } from '@/game/ai/economyView';
import { marketOptions } from '@/game/ai/market';
import { commonEnemy, evaluateProposal } from '@/game/ai/negotiation';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// อาคารที่กันมอนสเตอร์บุกเมือง/ขโมยอาหาร
export const DEFENSE_BUILDINGS = new Set(['guild_hall', 'police_station']);
/** ความรุนแรงของการถูกมอนขโมยอาหารเมื่อวาน 0..1 (= ยอดที่ถูกขโมย ÷ อาหารที่กินต่อวัน) */
export const raidSeverity = (s) => clamp01(num(s.raidLoss) / Math.max(1, num(s.dailyFood)));

// อาคารบริการที่มีเท่านี้หลังก็พอ (townhall สร้างเองไม่ได้) | ตำรวจ/โรงพยาบาลเพิ่มตามขนาดเมือง (เมืองใหญ่แออัด ไม่สงบมากขึ้น)
const ENOUGH = { school: 1, guild_hall: 1, townhall: 0 };
function enoughOf(ctx, s, type) {
  const S = ctx.balance.ai.shape;
  // ลัทธิทหารที่ตั้งตัวได้แล้วสะสมกองทัพ: กิลด์ (รับนักผจญภัยได้มากขึ้น) และสถานีตำรวจมากกว่าปกติ
  const armed = (s.personality?.militarism ?? 0) > 0 && s.pop >= S.armsFromPop;
  if (type === 'police_station') return 1 + Math.floor(s.pop / (armed ? S.armsPolicePerPop : S.policePerPop));
  if (type === 'guild_hall' && armed) return 1 + Math.floor(s.pop / S.armsGuildPerPop);
  if (type === 'hospital') return 1 + Math.floor(s.pop / S.hospitalPerPop);
  return ENOUGH[type] ?? Infinity;
}

function contribBuilder(max) {
  const c = {};
  const add = (key, v) => {
    if (v > 0) c[key] = Math.min(max, (c[key] || 0) + v);
  };
  return { c, add };
}

/** แรงงานที่ยังว่างสำหรับอาคารผลิตใหม่ */
function freeWorkers(ctx, s) {
  const share = ctx.balance.economy?.labor?.buildingShare ?? 0.6;
  let staffUsed = 0;
  for (const [type, count] of Object.entries(s.buildings)) staffUsed += num(BUILDING_BLUEPRINTS[type]?.staff) * count;
  return s.adults * share - staffUsed;
}

function buildingOption(ctx, s, type, bpRaw, workers) {
  const bp = withBaseLevel(bpRaw);
  const R = ctx.balance.ai.reference;
  const C = ctx.balance.ai.contrib;
  const count = s.buildings[type] || 0;
  if (count >= enoughOf(ctx, s, type)) return null;
  const { c, add } = contribBuilder(R.maxContribution);
  const tags = ['build'];

  // ผลผลิต: ลดตามฤดู (เฉลี่ยกับฤดูถัดๆ ไป) และตามแรงงานที่มี
  const staffFactor = bp.staff ? Math.max(0.15, Math.min(1, workers / bp.staff)) : 1;
  if (bp.yield) {
    let seasonMult = 1;
    if (bp.season) {
      const now = seasonOf(ctx.minutes);
      let m = now?.[`${bp.season}Mult`] ?? 1;
      if (bp.season === 'farm' && s.techs.includes('greenhouse')) m = Math.max(m, 0.6);
      seasonMult = (m + 1) / 2;
    }
    for (const [key, v] of Object.entries(bp.yield)) {
      const ref = R.yield[key] || 10;
      add(key, (v / ref) * seasonMult * staffFactor);
      tags.push(key);
      if (key === 'herbs') add('health', ((C.herbsHealth * v) / ref) * staffFactor);
    }
  }
  if (bp.beds) {
    // เตียงช่วยเรื่องที่อยู่เท่านั้น (การเพิ่มประชากรใช้เตียงว่างที่มีอยู่แล้ว) กันสร้างบ้านทั้งที่เตียงว่างเหลือเยอะ
    add('housing', bp.beds / R.beds);
    tags.push('housing');
  }
  if (bp.storage) {
    const values = Object.entries(bp.storage).filter(([key]) => key !== 'gold').map(([, v]) => v);
    if (values.length) add('storage', values.reduce((a, b) => a + b, 0) / values.length / R.storage);
    if (bp.storage.gold) add('gold', C.shopGold);
    tags.push('storage');
  }
  const moodFull = bp.moodStack && count >= bp.moodStack;
  if (!moodFull) {
    if (bp.happiness) add('stability', (0.5 * bp.happiness) / R.happiness);
    if (bp.unrest < 0) add('stability', -bp.unrest / R.unrest);
  }
  if (bp.comfort) add('stability', bp.comfort * C.comfortStability);
  for (const [need, v] of Object.entries(C[type] || {})) add(need, v);
  // มอนขโมยอาหารในคลังอยู่ → กิลด์/ตำรวจคือทางปกป้องอาหาร (นับเป็น "ช่วยเรื่องอาหาร" ให้เก็บของรอสร้างได้ตอนอาหารวิกฤต)
  if (DEFENSE_BUILDINGS.has(type) && raidSeverity(s) > 0) {
    add('food', C.raidDefenseFood * raidSeverity(s));
    tags.push('food');
  }
  if (type === 'school') tags.push('education');
  if (type === 'guild_hall' || type === 'police_station') tags.push('monster');
  if (type === 'hospital') tags.push('health');
  if (Object.keys(c).length === 0) return null;

  return {
    type: 'build',
    params: { buildingType: type },
    key: `build:${type}`,
    label: `สร้าง${buildingName(type)}`, // ชื่อล้วน (ไม่มีอีโมจิ) ตาม ENGINE §16 ตรงกับบทพูด
    contrib: c,
    cost: buildingCost(ctx, s.id, type) ?? bp.cost,
    tags,
    announce: { intent: 'announce_build', slots: { building: type } },
  };
}

/**
 * ทางเลือกสร้างอาคารเปล่าๆ สำหรับภารกิจของเมืองผู้เล่น (ที่ปรึกษา §19) — ใช้เมื่อทางเลือกปกติไม่มีชนิดนี้
 * (เช่น อาหารยังพอ → ไม่มีทางเลือกแปลงเกษตร แต่ภารกิจให้สร้าง) | ไม่มี contrib: utility มาจาก base ที่ aiSystem ใส่ให้
 */
export function questBuildOption(ctx, s, type) {
  const bpRaw = BUILDING_BLUEPRINTS[type];
  if (!bpRaw || bpRaw.legacy || type === 'townhall') return null;
  const bp = withBaseLevel(bpRaw);
  if ((s.buildings[type] || 0) >= enoughOf(ctx, s, type)) return null;
  return {
    type: 'build', params: { buildingType: type }, key: `build:${type}`, label: `สร้าง${buildingName(type)}`,
    contrib: {}, cost: buildingCost(ctx, s.id, type) ?? bp.cost, tags: ['build'],
    announce: { intent: 'announce_build', slots: { building: type } },
  };
}

/** ของขวัญเล็กน้อยสำหรับภารกิจ "เพื่อนบ้าน" (ที่ปรึกษา §19) เมื่อทางเลือกของขวัญ/ค้าขายปกติไม่มี: ให้ของที่เหลือมากที่สุดกับเมืองที่สนิทที่สุด */
export function questGiftOption(ctx, s) {
  const amountMax = ctx.balance.ai.advisor.questGiftAmount;
  const nb = [...s.neighbors].sort((a, b) => b.relation - a.relation || (a.id < b.id ? -1 : 1))[0];
  if (!nb) return null;
  const resource = RESOURCE_KEYS.filter((r) => r !== 'gold' && num(s.surplus?.[r]) >= 1).sort((a, b) => num(s.surplus[b]) - num(s.surplus[a]) || (a < b ? -1 : 1))[0];
  if (!resource) return null;
  const amount = Math.min(amountMax, Math.floor(num(s.surplus[resource])));
  return {
    type: 'gift', params: { to: nb.id, resource, amount }, key: `gift:${nb.id}`, target: nb.id,
    label: `ส่งของขวัญให้ ${nb.name}`, contrib: {}, cost: { [resource]: amount }, tags: ['trade', 'peace'],
  };
}

function buildOptions(ctx, s) {
  const workers = freeWorkers(ctx, s);
  const list = [];
  for (const [type, bp] of Object.entries(BUILDING_BLUEPRINTS)) {
    if (bp.legacy) continue; // ชนิดเดิมที่สร้างใหม่ไม่ได้แล้ว (hut/stone_house/mansion → house หลายระดับ)
    const opt = buildingOption(ctx, s, type, bp, workers);
    if (opt) list.push(opt);
  }
  const upgrade = upgradeOption(ctx, s);
  if (upgrade) list.push(upgrade);
  return list;
}

// ============================================================================
// บ้านอัปเกรดได้ในที่เดิม (ENGINE §18): blueprint house มี levels[] (levels[0] = ระดับ 1 = สร้างใหม่)
// ============================================================================

/** ระดับของบ้าน (null = ยังไม่มีระบบบ้านหลายระดับ) */
function houseLevels() {
  const levels = BUILDING_BLUEPRINTS.house?.levels;
  return Array.isArray(levels) && levels.length > 1 ? levels : null;
}

/** blueprint ที่ใช้ค่าระดับ 1 แทนเมื่อตัว blueprint ไม่มีเตียง/ราคา/ความสบายเอง (บ้านแบบมีระดับ) */
function withBaseLevel(bp) {
  const base = Array.isArray(bp?.levels) ? bp.levels[0] : null;
  if (!base) return bp;
  return { ...bp, beds: bp.beds ?? base.beds, cost: bp.cost ?? base.cost, comfort: bp.comfort ?? base.comfort, upkeep: bp.upkeep ?? base.upkeep };
}

/** ราคาขึ้นระดับ level: economy.buildingCost(ctx, kId, 'house', level) (หลังผลเทค) ถ้ารับระดับได้ ไม่งั้นราคาใน levels */
function upgradeCost(ctx, kId, level, spec) {
  if (buildingCost.length >= 4) {
    const cost = buildingCost(ctx, kId, 'house', level);
    if (cost) return cost;
  }
  return { ...(spec.cost || {}) };
}

/**
 * อัปเกรดบ้านระดับต่ำสุดก่อน (เท่ากัน → สร้างก่อนก่อน) แทนการสร้างบ้านใหม่
 * - ได้เตียง/ความสบายเพิ่มตามระดับถัดไป เหมือนสร้างบ้าน
 * - ไม่ใช้ช่องว่าง → ช่วยเรื่องที่ดิน (ที่ว่างน้อย = อัปเกรดคุ้มกว่าสร้างใหม่)
 * - ทองเหลือมาก (≥ market.goldRichFill) → คะแนนพื้นฐานเพิ่ม เป็นทางใช้ทอง
 */
function upgradeOption(ctx, s) {
  const levels = houseLevels();
  if (!levels) return null;
  const R = ctx.balance.ai.reference;
  const C = ctx.balance.ai.contrib;
  const candidates = (s.houses || [])
    .filter((h) => h.active && !h.upgrading && h.level < levels.length)
    .filter((h) => !levels[h.level].tech || s.techs.includes(levels[h.level].tech))
    .sort((a, b) => a.level - b.level || idOrder(a.id) - idOrder(b.id));
  if (!candidates.length) return null;
  const level = candidates[0].level;
  const cur = levels[level - 1] || {};
  const next = levels[level];
  const { c, add } = contribBuilder(R.maxContribution);
  add('housing', (num(next.beds) - num(cur.beds)) / R.beds);
  add('stability', (num(next.comfort) - num(cur.comfort)) * C.comfortStability);
  // เตียงว่างเหลือเฟือแล้ว (≥ upgradeSpareBeds × เตียงว่างที่พอ) → ไม่อัปเกรดเพื่อประหยัดที่ดิน/ใช้ทอง (กันเตียงล้นจนคนเกิดเกินเมือง)
  const S = ctx.balance.ai.shape;
  const comfortBeds = Math.max(ctx.balance.ai.needs.freeBedsComfort, Math.round(s.pop * S.freeBedsPerPop));
  const tight = clamp01(1 - s.freeBeds / (comfortBeds * C.upgradeSpareBeds));
  add('land', C.upgradeLand * tight);
  const M = ctx.balance.ai.market;
  const rich = clamp01((num(s.fill?.gold) - M.goldRichFill) / Math.max(0.01, 1 - M.goldRichFill));
  const same = candidates.filter((h) => h.level === level).slice(0, C.upgradeVariants);
  return {
    type: 'upgradeBuilding', params: { buildingId: same[0].id }, variants: same.map((h) => ({ buildingId: h.id })),
    key: 'upgrade:house', building: 'house',
    label: `อัปเกรดบ้านเป็นระดับ ${level + 1}`,
    contrib: c, base: rich * C.upgradeRichBase * tight,
    cost: upgradeCost(ctx, s.id, level + 1, next), tags: ['build', 'housing'],
    announce: { intent: 'announce_upgrade', slots: { building: 'house', level: level + 1 } },
  };
}

function societyOptions(ctx, s) {
  const C = ctx.balance.ai.contrib;
  const list = [];
  if (s.freeBeds > 0) {
    list.push({ type: 'inviteImmigrant', params: {}, key: 'inviteImmigrant', label: 'เชิญผู้อพยพเข้าเมือง', contrib: { ...C.inviteImmigrant }, tags: ['growth'], announce: { intent: 'announce_immigrant', slots: {} } });
    list.push({ type: 'holdFestival', params: {}, key: 'holdFestival', label: 'จัดเทศกาลเฉลิมฉลอง', contrib: { ...C.holdFestival }, tags: ['festival', 'growth'], announce: { intent: 'announce_festival', slots: {} } });
  }
  if (s.sick > 0) {
    list.push({ type: 'healSick', params: {}, key: 'healSick', label: `จ่ายยาสมุนไพรรักษาผู้ป่วย ${s.sick} คน`, contrib: { ...C.healSick }, tags: ['health'], announce: { intent: 'announce_heal', slots: { healed: s.sick } } });
  }
  if (s.frontier > 0) {
    const claim = ctx.balance.diplomacy.claim;
    list.push({
      type: 'claimLand', params: {}, key: 'claimLand', label: 'บุกเบิกผนวกที่ว่างเข้าเขตเมือง',
      contrib: { ...C.claimLand }, cost: claimCost(ctx, s.id, Math.min(s.frontier, claim.tilesPerClaim)), tags: ['land'],
      announce: { intent: 'announce_land', slots: {} },
    });
  }
  return list;
}

function researchOptions(ctx, s) {
  const A = ctx.balance.ai;
  const list = [];
  for (const tech of TECH_TREE) {
    if (s.techs.includes(tech.id)) continue;
    if (tech.requires?.some((id) => !s.techs.includes(id))) continue;
    if (tech.requiresBuilding && !(s.activeBuildings[tech.requiresBuilding] > 0)) continue;
    const popScale = A.techPopScale?.[tech.id];
    let factor = popScale ? Math.min(1, s.pop / popScale) : 1;
    const boosted = A.techBuildings?.[tech.id];
    if (boosted) factor *= Math.min(1, boosted.reduce((n, type) => n + num(s.activeBuildings[type]), 0) / A.techBuildingFull);
    const contrib = { research: A.contrib.researchBase };
    for (const [need, v] of Object.entries(A.techNeeds[tech.id] || {})) contrib[need] = v * factor;
    list.push({
      type: 'research', params: { techId: tech.id }, key: `research:${tech.id}`, label: `วิจัย "${tech.name}"`,
      contrib, cost: researchCost(ctx, s.id, tech.id) ?? tech.cost, tags: ['research', ...Object.keys(A.techNeeds[tech.id] || {})],
      announce: { intent: 'announce_research', slots: { tech: tech.id } },
    });
  }
  return list;
}

function laborOptions(ctx, s) {
  const A = ctx.balance.ai;
  const list = [];
  const spare = s.villagers.length - A.needs.minGatherers;
  if (spare <= 0) return list;
  const wagesShort = s.wages && s.wages.ratio < 1; // จ่ายค่าจ้างไม่ครบ → ไม่ฝึกมืออาชีพเพิ่ม (คนใหม่ = ค่าจ้างเพิ่ม)
  const trainee = s.villagers[0];
  if (s.activeBuildings.school > 0 && !wagesShort) {
    for (const prof of Object.values(PROFESSIONS)) {
      if (prof.id === 'villager') continue;
      if (prof.reqBuilding && !(s.activeBuildings[prof.reqBuilding] > 0)) continue;
      const contrib = { education: A.contrib.trainingEducation, ...(A.professionNeeds[prof.id] || {}) };
      // อาชีพที่เพิ่มผลการเก็บของ ได้ประโยชน์ตามจำนวนแหล่งที่เดินถึงจริง (เมืองปลาน้อยไม่ฝึกชาวประมงเกินจริง)
      const srcKey = A.professionSources?.[prof.id];
      if (srcKey && s.sources) {
        const srcScale = Math.max(A.sources.minProfessionScale, Math.min(1, num(s.sources[srcKey]?.nodes) / A.sources.richNodes));
        for (const need of Object.keys(A.professionNeeds[prof.id] || {})) contrib[need] *= srcScale;
      }
      list.push({
        type: 'assignProfession', params: { agentId: trainee.id, profession: prof.id }, key: `assignProfession:${prof.id}`,
        label: `ฝึก ${trainee.name} เป็น${prof.title}`, contrib, cost: ctx.balance.economy?.professions?.trainingCost,
        // มีคนอาชีพนี้มากแล้ว ได้ประโยชน์เพิ่มน้อยลง (กันฝึกอาชีพเดียวซ้ำจนแรงงานเก็บของหมด)
        scale: 1 / (1 + num(s.professionals[prof.id])),
        tags: ['education', ...Object.keys(A.professionNeeds[prof.id] || {})],
        announce: { intent: 'announce_training', slots: { profession: prof.id } },
      });
    }
  }
  if (s.activeBuildings.guild_hall > 0) {
    const recruit = s.villagers[s.villagers.length - 1];
    const contrib = { ...A.contrib.recruitGuild };
    if (raidSeverity(s) > 0) contrib.food = 0.5 * A.contrib.raidDefenseFood * raidSeverity(s); // นักผจญภัยไล่มอนที่ขโมยอาหาร
    list.push({
      type: 'recruitGuild', params: { agentId: recruit.id }, key: 'recruitGuild', label: `รับ ${recruit.name} เข้ากิลด์นักผจญภัย`,
      contrib, tags: ['monster'],
    });
  }
  return list;
}

function crystalOptions(ctx, s) {
  const list = [];
  const label = { small: 'หลอมคริสตัลเล็กเป็นทอง', medium: 'หลอมคริสตัลกลางเป็นทองและอาหาร', rare: 'ใช้คริสตัลแรร์เลื่อนขั้นชาวเมือง' };
  const contrib = { small: { gold: 0.6 }, medium: { gold: 0.6, food: 0.4 }, rare: { education: 0.7 } };
  const need = { small: 3, medium: 2, rare: 1 }; // จำนวนที่ต้องใช้ (ตรงกับ guild.js) — ถ้าไม่พอ canExecute จะปฏิเสธเอง
  for (const tier of ['small', 'medium', 'rare']) {
    if (num(s.crystals[tier]) >= need[tier]) {
      list.push({ type: 'exchangeCrystal', params: { tier }, key: `exchangeCrystal:${tier}`, label: label[tier], contrib: contrib[tier], tags: ['economy'] });
    }
  }
  return list;
}

// ============================================================================
// การทูต
// ============================================================================

function giftOption(ctx, s, needs, nb) {
  const A = ctx.balance.ai.diplomacy;
  const C = ctx.balance.ai.contrib;
  const target = ctx.balance.ai.needs.diplomacyTarget;
  const gap = clamp01((target - nb.relation) / (target + 100));
  const famine = nb.foodDays < A.helpFoodDays;
  const seekingPeace = nb.relation < A.peaceRelation && s.personality.aggression < C.peaceAggressionMax;
  if (gap <= 0 && !famine) return null;

  let resource = null;
  let best = -1;
  for (const key of RESOURCE_KEYS) {
    const mine = Math.floor(num(s.surplus?.[key]));
    if (mine < C.giftMinSurplus) continue;
    const want = key === 'food' && famine ? 2 : 1 - num(nb.fill[key]);
    if (want > best) { best = want; resource = key; }
  }
  if (!resource) return null;
  const amount = Math.min(A.giftAmount, Math.floor(s.surplus[resource]));
  const helping = famine && resource === 'food';
  const intent = helping ? 'offer_help' : seekingPeace ? 'peace' : 'gift';
  return {
    type: 'gift', params: { to: nb.id, resource, amount }, key: `gift:${nb.id}`, target: nb.id,
    label: helping ? `ส่งเสบียงช่วย ${nb.name} ที่กำลังขาดอาหาร` : `ส่งของขวัญให้ ${nb.name}`,
    contrib: { diplomacy: gap * C.giftDiplomacy }, base: helping ? A.helpUtility : 0, cost: { [resource]: amount }, tags: ['trade', 'peace'],
    scale: s.personality.generosity,
    pre: { intent, slots: { target: nb.id, resource, amount } },
  };
}

function tradeOption(ctx, s, needs, nb) {
  if (nb.pendingTrade) return null; // ข้อเสนอเดิมยังรอผู้เล่นตอบ
  if (!nb.aiEnabled && s.mode === 'auto' && nb.tradeOfferWait > 0) return null; // เพิ่งยื่นถึงผู้เล่นคนนี้ (≤ 1 ครั้ง/aiTradeGapDays)
  const A = ctx.balance.ai.diplomacy;
  const C = ctx.balance.ai.contrib;
  const V = ctx.balance.diplomacy.resourceValue;
  let want = null;
  for (const key of RESOURCE_KEYS) {
    if ((needs[key] ?? 0) < C.tradeWantMin) continue;
    if (num(nb.surplus[key]) < C.giftMinSurplus) continue;
    if (!want || needs[key] > needs[want]) want = key;
  }
  if (!want) return null;
  // ของที่เอาไปแลกได้: ปกติเฉพาะส่วนที่เหลือ | ตอนขาดหนักยอมแบ่งของที่จำเป็นน้อยกว่าได้ถึง crisisSpareShare
  const crisis = needs[want] >= ctx.balance.ai.think.urgentNeed;
  const spare = (key) => {
    const normal = (needs[key] ?? 0) < C.tradeSpareMax ? num(s.surplus[key]) : 0;
    const emergency = crisis && (needs[key] ?? 0) < needs[want] - C.crisisSpareGap ? Math.floor(num(s.res[key]) * A.crisisSpareShare) : 0;
    return Math.max(normal, emergency);
  };
  let have = null;
  for (const key of RESOURCE_KEYS) {
    if (key === want || spare(key) < 1) continue;
    if (!have || spare(key) * V[key] > spare(have) * V[have]) have = key;
  }
  if (!have) return null;
  const getAmount = Math.min(A.tradeAmount, Math.floor(nb.surplus[want]));
  const variants = [];
  for (const step of A.tradeOfferSteps) {
    const giveAmount = Math.max(1, Math.ceil((getAmount * V[want] * step) / V[have]));
    if (giveAmount > spare(have)) break;
    variants.push({ to: nb.id, give: { resource: have, amount: giveAmount }, get: { resource: want, amount: getAmount } });
  }
  if (variants.length === 0) return null;
  // เมืองที่ผู้เล่นคุม: ข้อเสนอเข้าคิวโดยไม่ถูกตัดสินทันที → ยื่นข้อเสนอแรกที่สภาเมืองมองว่าคุ้ม (ไม่มี = ใจกว้างที่สุด)
  if (!nb.aiEnabled) {
    const fair = variants.find((v) => evaluateProposal(ctx, nb.id, { type: 'trade', from: s.id, give: v.give, get: v.get }).accept);
    variants.splice(0, variants.length, fair ?? variants[variants.length - 1]);
  }
  return {
    type: 'trade', params: variants[0], variants, key: `trade:${nb.id}`, target: nb.id,
    label: `ค้าขายกับ ${nb.name}`, contrib: { [want]: C.tradeWant, trade: C.tradeTrade }, tags: ['trade'],
    pre: { intent: 'propose_trade', slots: (p) => ({ target: nb.id, give: p.give.resource, giveAmount: p.give.amount, get: p.get.resource, getAmount: p.get.amount }) },
  };
}

function landOptions(ctx, s, needs, nb) {
  const list = [];
  const L = ctx.balance.diplomacy.land;
  const C = ctx.balance.ai.contrib;
  if (nb.touching && nb.sellableBorder >= L.minTiles && !nb.pendingLand) {
    list.push({
      type: 'buyLand', params: { from: nb.id }, key: `buyLand:${nb.id}`, target: nb.id,
      label: `เจรจาซื้อที่ดินชายแดนจาก ${nb.name}`, contrib: { ...C.buyLand }, cost: { gold: L.tilesPerDeal * L.pricePerTile }, tags: ['land', 'trade'],
      pre: { intent: 'propose_land', slots: (p, check) => ({ target: nb.id, gold: check?.data?.price, tiles: check?.data?.tiles }) },
    });
  }
  // สงคราม (ประกาศก่อน §21): ต้องติดชายแดน ไม่อยู่ในช่วงพักรบ/สัญญา/สงครามเดิม เป็นศัตรู (หรือบุคลิกก้าวร้าวที่ขาดที่ดิน) และโอกาสชนะพอ
  const p = s.personality;
  const W = ctx.balance.ai.diplomacy;
  const diff = ctx.balance.ai.difficulty?.[s.difficulty] ?? {};
  if (!nb.touching || !nb.outlook || nb.truceLeft > 0 || nb.pact || nb.atWar) return list;
  if (nb.sellableBorder < ctx.balance.diplomacy.war.minTilesOnWin) return list; // ชายแดนไม่มีที่ว่างให้ยึด
  if (!p.firstStrike && !nb.attackedUs) return list; // สหพันธรัฐไม่บุกก่อน
  const hostile = nb.relation <= W.warRelation || nb.attackedUs;
  const win = nb.outlook.winChance;
  // บุคลิกก้าวร้าว (จักรวรรดิ) บุกเพื่อนบ้านที่ไม่สนิทเมื่อขาดที่ดิน หรือเมื่อเห็นว่าชนะง่าย
  const opportunist = p.aggression >= C.opportunistAggression && nb.relation < C.opportunistRelation
    && ((needs.land ?? 0) >= C.opportunistLand || win >= C.opportunistWinChance);
  // รวมหัวสกัดเมืองที่ใกล้ชนะ (§21): ผู้นำนับเป็นเป้าหมายแม้ไม่เป็นศัตรู
  const V = ctx.balance.ai.victory;
  const leader = s.victory?.leader;
  const blocking = Boolean(leader && leader.kingdomId === nb.id);
  if (!hostile && !opportunist && !blocking) return list;
  if ((needs.food ?? 0) > C.warFoodLimit) return list;
  if (win < p.minWinChance + num(diff.minWinShift)) return list;
  const militarism = p.militarism ?? 0;
  const peaceDamp = s.victory?.kind === 'peace' ? 1 - V.peaceWarDamp * num(s.victory.share) : 1; // ทางสันติภาพไม่อยากรบ
  const base = (militarism > 0 ? militarism * C.warAmbition : 0) + (blocking ? V.blockWar * leader.share : 0);
  // คำขาด: บุคลิกที่ชอบทอง (demandShare) ยื่นให้จ่ายทอง ≈ ทองของอีกฝ่าย × demandShare × โอกาสชนะ (ไม่เกินเพดานตามขนาดเมือง)
  const DM = ctx.balance.diplomacy.war.demand;
  const ask = Math.min(maxDemand(ctx.state, nb.id, ctx.balance), Math.floor(num(nb.resources?.gold) * p.demandShare * win));
  const variants = ask >= DM.min ? [{ target: nb.id, demand: { gold: ask } }, { target: nb.id }] : [{ target: nb.id }];
  list.push({
    type: 'declareWar', params: variants[0], variants, key: `war:${nb.id}`, target: nb.id,
    label: ask >= DM.min ? `ประกาศสงครามกับ ${nb.name} (คำขาด ${ask} ทอง)` : `ประกาศสงครามกับ ${nb.name}`,
    contrib: { land: C.warLand * win, safety: nb.attackedUs ? C.warRevenge : C.warSafety, ...(ask >= DM.min ? { gold: C.warDemandGold } : {}) },
    // ลัทธิทหาร: กองทัพที่สะสมไว้มีไว้ใช้ (ผ่านเกณฑ์โอกาสชนะแล้ว) และเว้นเมืองเดิมนานกว่าพักรบ | ผู้นำที่ใกล้ชนะ: คะแนนพื้นฐานเพิ่ม
    ...(base > 0 ? { base } : {}),
    ...(militarism > 0 ? { cooldownDays: C.warSameTargetDays } : {}),
    cost: { food: nb.outlook.foodCost }, tags: ['war'],
    scale: (0.5 + p.aggression) * (1 - s.weariness / 100) * num(diff.aggressionMult ?? 1) * peaceDamp,
    // บทพูดประกาศสงคราม/ยื่นคำขาดอยู่ในคำสั่ง declareWar เอง
  });
  return list;
}

// ============================================================================
// ข้อเสนอเหตุการณ์ที่ AI ยื่นเอง (§21): ขอความช่วยเหลือตอนอด · ชวนเป็นพันธมิตร · จ่ายทองขอคืนดี — คำสั่ง propose
// เมืองผู้เล่นรับได้ไม่ถี่กว่า offers.eventGapDays (nb.eventOfferWait) | เมือง AI ตัดสินทันทีใน canExecute (ไม่ยอม = ไม่ผ่าน)
// ============================================================================

function eventOptions(ctx, s, needs, nb) {
  const E = ctx.balance.ai.events;
  const D = ctx.balance.diplomacy;
  const list = [];
  if (nb.atWar) return list;
  if (!nb.aiEnabled && nb.eventOfferWait > 0) return list;
  // ขออาหารตอนอด (ไม่ขอจากเมืองที่แค้นกัน)
  if ((needs.food ?? 0) >= E.helpFoodNeed && nb.relation >= D.help.minRelation && nb.grudge < D.ledger.revengeGrudge) {
    const want = Math.ceil(num(s.dailyFood) * E.helpDays);
    const amount = Math.min(D.help.maxAmount, Math.floor(num(nb.surplus?.food)), Math.max(10, want));
    if (amount >= 10) {
      list.push({
        type: 'propose', params: { to: nb.id, type: 'help', resource: 'food', amount }, key: `ask:${nb.id}`, target: nb.id,
        label: `ขออาหาร ${amount} หน่วยจาก ${nb.name}`, contrib: { food: E.helpContrib }, tags: ['trade', 'food'], cooldownDays: E.helpCooldownDays,
        pre: { intent: 'ask_help', slots: { target: nb.id, resource: 'food', amount } },
      });
    }
  }
  // ชวนเป็นพันธมิตร: สนิทกันมาก หรือมีศัตรูร่วม
  if (!nb.pact && nb.grudge <= D.alliance.maxGrudge) {
    const common = commonEnemy(ctx, s.id, nb.id);
    const need = E.allianceRelation - (common ? D.alliance.commonEnemyBonus : 0);
    if (nb.relation >= need) {
      list.push({
        type: 'propose', params: { to: nb.id, type: 'alliance' }, key: `ally:${nb.id}`, target: nb.id,
        label: `ชวน ${nb.name} เป็นพันธมิตร`, contrib: { ...E.allianceContrib }, base: E.allianceBase * (common ? 2 : 1),
        tags: ['peace'], cooldownDays: E.allianceCooldownDays, pre: { intent: 'ally_invite', slots: { target: nb.id } },
      });
    }
  }
  // จ่ายทองขอคืนดี: เมืองนั้นแค้นเรามาก และเป็นภัยหรือเราไม่อยากรบ
  if (nb.theirGrudge >= E.peaceGrudge && (nb.threat >= E.peaceThreat || s.personality.aggression < ctx.balance.ai.contrib.peaceAggressionMax)) {
    const gold = Math.ceil((nb.theirGrudge * D.peace.acceptShare) / D.peace.grudgePerGold);
    if (gold >= D.peace.minGold && gold <= num(s.res.gold) * E.peaceGoldShare) {
      list.push({
        type: 'propose', params: { to: nb.id, type: 'peace', gold }, key: `peace:${nb.id}`, target: nb.id,
        label: `จ่าย ${gold} ทองขอคืนดีกับ ${nb.name}`, contrib: { ...E.peaceContrib }, cost: { gold }, tags: ['peace'],
        cooldownDays: E.peaceCooldownDays, pre: { intent: 'peace_offer', slots: { target: nb.id, gold } },
      });
    }
  }
  return list;
}

/**
 * ลัทธิทหารที่ยังไม่ติดชายแดนใครเลย (แผนที่ใหญ่): ผนวกที่ว่างเป็นแนวเข้าหาเพื่อนบ้านที่ไม่สนิทและใกล้ที่สุด
 * เพื่อให้มีชายแดนให้บุก (ผนวกที่ติดเขตเมืองอื่นทำให้ความสัมพันธ์ตก = ความขัดแย้งชายแดนตามธรรมชาติ)
 */
function warPathOption(ctx, s) {
  const p = s.personality;
  const militarism = p.militarism ?? 0;
  const S = ctx.balance.ai.shape;
  const C = ctx.balance.ai.contrib;
  if (!(militarism > 0) || s.pop < S.armsFromPop || s.frontier <= 0) return null;
  if (s.neighbors.some((nb) => nb.touching)) return null;
  const hall = townHallOf(ctx.world, s.id);
  if (!hall) return null;
  let best = null;
  for (const nb of s.neighbors) {
    if (nb.relation >= C.opportunistRelation) continue;
    const theirs = townHallOf(ctx.world, nb.id);
    if (!theirs) continue;
    const d = Math.abs(theirs.gx - hall.gx) + Math.abs(theirs.gy - hall.gy);
    if (!best || d < best.d) best = { nb, d };
  }
  if (!best) return null;
  const claim = ctx.balance.diplomacy.claim;
  return {
    type: 'claimLand', params: { toward: best.nb.id }, key: 'claimLand', target: best.nb.id,
    label: `ขยายเขตเมืองไปทางชายแดนของ ${best.nb.name}`,
    base: militarism * C.warPathBase, contrib: { land: C.claimLand.land },
    cost: claimCost(ctx, s.id, Math.min(s.frontier, claim.tilesPerClaim)), tags: ['land', 'war'],
    announce: { intent: 'announce_land', slots: {} },
  };
}

function diplomacyOptions(ctx, s, needs) {
  const list = [];
  for (const nb of s.neighbors) {
    const gift = giftOption(ctx, s, needs, nb);
    if (gift) list.push(gift);
    const trade = tradeOption(ctx, s, needs, nb);
    if (trade) list.push(trade);
    list.push(...landOptions(ctx, s, needs, nb));
    list.push(...eventOptions(ctx, s, needs, nb));
  }
  const path = warPathOption(ctx, s);
  if (path) list.push(path);
  return list;
}

/** ทางเลือกทั้งหมดของเมือง (ยังไม่ตรวจว่าทำได้จริง) */
export function generateOptions(ctx, s, needs) {
  return [
    ...buildOptions(ctx, s),
    ...societyOptions(ctx, s),
    ...researchOptions(ctx, s),
    ...laborOptions(ctx, s),
    ...crystalOptions(ctx, s),
    ...diplomacyOptions(ctx, s, needs),
    ...marketOptions(ctx, s, needs),
  ];
}
