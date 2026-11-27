// ผู้ดูแล: ผู้ช้วย6 — แปลง snapshot ของเมืองเป็นความต้องการแต่ละด้าน (0..1) พร้อมเหตุผลภาษาไทย
// ตัวเลขทั้งหมดอยู่ใน ctx.balance.ai.needs / ctx.balance.ai.shape
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { clamp01, resourceNeed } from '@/game/ai/economyView';
import { estimateWinChance } from '@/game/sim/systems/territory';

export const NEED_KEYS = Object.freeze([
  'food', 'housing', 'growth', 'health', 'herbs', 'wood', 'stone', 'gold', 'storage',
  'land', 'stability', 'safety', 'military', 'research', 'education', 'diplomacy', 'trade',
]);

/**
 * โอกาสชนะสูงสุดในบรรดาเพื่อนบ้านที่เป็นเป้าหมายได้ (ความสัมพันธ์ต่ำกว่า opportunistRelation)
 * เพื่อนบ้านที่ติดชายแดน (มีที่ว่างให้ยึด) มาก่อน | ยังไม่ติดใครเลย → ประมาณจากกำลังของทุกเมืองที่ไม่สนิท
 * @returns {number|null} null = ไม่มีเป้าหมาย
 */
export function easiestWinChance(ctx, s) {
  const C = ctx.balance.ai.contrib;
  const W = ctx.balance.diplomacy.war;
  const targets = s.neighbors.filter((nb) => nb.relation < C.opportunistRelation);
  const touching = targets.filter((nb) => nb.touching && nb.outlook && nb.sellableBorder >= W.minTilesOnWin);
  if (touching.length) return Math.max(...touching.map((nb) => nb.outlook.winChance));
  if (s.neighbors.some((nb) => nb.touching) || !targets.length) return null;
  return Math.max(...targets.map((nb) => estimateWinChance(s.strength, nb.strength * W.defenderBonus, W.randomness)));
}

/**
 * @returns {Record<string, number>} ความต้องการแต่ละด้าน 0..1
 */
export function computeNeeds(ctx, s) {
  const N = ctx.balance.ai.needs;
  const S = ctx.balance.ai.shape;
  const T = ctx.balance.ai.think;
  const kId = s.id;
  const needs = {};

  // อาหาร: ตามจำนวนวันที่พอกิน + ตุนก่อนฤดูหนาว (ยังไม่มีเรือนกระจก)
  let food = resourceNeed(ctx, kId, 'food');
  if (s.daysToWinter > 0 && s.daysToWinter <= N.winterLeadDays && !s.techs.includes('greenhouse')) {
    food = clamp01(food + N.winterFoodBoost * (1 - s.fill.food));
  }
  needs.food = food;

  // ที่อยู่: คนไร้บ้านต้องรีบ, เตียงเต็มควรสร้างเพิ่มเพื่อให้เมืองโตต่อได้ (ถ้าอาหารไม่ขาด), เตียงว่างน้อยรองลงมา
  if (s.homeless > 0) needs.housing = clamp01(S.homelessBase + S.perHomeless * s.homeless);
  // ความต้องการอาหารกดเรื่องบ้านลงได้แค่ housingFoodDamping (อาหารพอกินไม่กี่วันเป็นปกติของเมืองที่ปันส่วนประหยัด — กดเต็มๆ แล้วเตียงเต็มค้าง)
  else if (s.freeBeds === 0) needs.housing = S.fullBeds * (1 - food * S.housingFoodDamping);
  // เตียงว่างที่ "พอ" เพิ่มตามขนาดเมือง (เมืองใหญ่คนเกิด/ย้ายเข้าวันละหลายคน) — บ้านหลังใหม่/อัปเกรดให้ทีละ 3–4 เตียง
  else needs.housing = clamp01(S.lowBeds * (1 - s.freeBeds / Math.max(N.freeBedsComfort, Math.round(s.pop * S.freeBedsPerPop)))) * (1 - food * S.housingFoodDamping);

  // เมืองเล็ก (ต้นเกม) การเพิ่มคนคือเครื่องยนต์หลัก: เตียงเต็ม/ใกล้เต็มต้องรีบสร้างบ้านก่อนอาคารบริการ
  const young = clamp01(1 - s.pop / S.smallTownPop);
  needs.housing = clamp01(needs.housing * (1 + S.smallTownHousing * young));

  // เพิ่มประชากร: มีเตียงว่าง อาหารพอ ความสุขดี | เมืองใกล้ร้าง (คนน้อยกว่า minPopulation) ต้องเชิญคนเข้าเสมอ
  // ความสุขต่ำกว่าเกณฑ์ที่คนจะเกิดเอง (society.births.minHappiness) = เตียงว่างค้าง → ต้องเชิญคน/จัดเทศกาลเอง
  needs.growth = 0;
  if (s.freeBeds > 0) {
    const room = clamp01(s.freeBeds / S.growthBedsScale);
    const birthHappiness = ctx.balance.society?.births?.minHappiness ?? N.happinessLow;
    if (s.pop < N.minPopulation) needs.growth = Math.max(S.minPopGrowth, room);
    else if (s.happiness >= N.happinessLow) {
      const stalled = s.happiness < birthHappiness ? S.stalledGrowth : 0;
      needs.growth = Math.max(room, stalled) * (1 - food);
    }
  }

  // ความแออัด (ระบบเศรษฐกิจ: เกิน crowding.from คน → ไม่สงบ/ทุกข์/ค่าบริหารเพิ่ม): อยากโตต่อน้อยลงเรื่อยๆ
  // ไม่ลดเรื่องที่อยู่ของคนที่มีอยู่แล้ว (คนไร้บ้านยังต้องได้บ้าน)
  const crowdFrom = ctx.balance.economy?.crowding?.from;
  const crowdFactor = Number.isFinite(crowdFrom) ? clamp01(1 - Math.max(0, s.pop - crowdFrom) / S.crowdingSoftRange) : 1;
  // ความไม่สงบที่สูงขึ้น (มักมาจากความแออัด) หน่วงการโตด้วย — ระหว่างนั้น need.stability สูงขึ้นทำให้ AI สร้างตำรวจ/โรงพยาบาล/ลดภาษีแทน
  const unrestFactor = clamp01(1 - Math.max(0, s.unrest - S.growthUnrestFrom) / S.growthUnrestRange);
  const growthFactor = crowdFactor * unrestFactor;
  needs.growth *= growthFactor;
  // ความแออัดลดความอยากสร้างบ้านแค่บางส่วน (housingCrowdFloor) — การเพิ่มคนยังถูกหน่วงเต็มที่ผ่าน needs.growth
  if (s.homeless === 0) needs.housing *= S.housingCrowdFloor + (1 - S.housingCrowdFloor) * growthFactor;

  needs.health = s.sick > 0 ? clamp01(S.sickBase + (S.perSickShare * s.sick) / Math.max(1, s.pop)) : 0;
  needs.herbs = resourceNeed(ctx, kId, 'herbs') * (s.sick > 0 ? 1 : S.herbsIdleWeight);
  needs.wood = resourceNeed(ctx, kId, 'wood');
  needs.stone = resourceNeed(ctx, kId, 'stone') * S.stoneWeight;
  needs.gold = resourceNeed(ctx, kId, 'gold');
  // จ่ายค่าจ้างมืออาชีพไม่ครบ = ทองขาดจริง (โบนัสอาชีพลดและความสุขตก)
  if (s.wages && s.wages.ratio < 1) needs.gold = Math.max(needs.gold, S.unpaidWagesGoldNeed);

  // คลัง: ทรัพยากรใดใกล้เต็ม (ยกเว้นทอง ซึ่งขยายด้วยร้านค้า)
  let storage = 0;
  for (const key of ['food', 'wood', 'stone', 'herbs']) {
    storage = Math.max(storage, (s.fill[key] - N.storageHigh) / (1 - N.storageHigh));
  }
  needs.storage = clamp01(storage);

  // ที่ดิน
  let land = clamp01((N.freeSlotsComfort - s.freeSlots) / (N.freeSlotsComfort - N.freeSlotsCritical));
  const blockedAt = s.aiMemory.landBlockedAt;
  if (s.needsLand || (typeof blockedAt === 'number' && ctx.minutes - blockedAt < T.landBlockedDays * 1440)) land = Math.max(land, S.landBlocked);
  // บุคลิกที่ชอบขยายดินแดน (จักรวรรดิ/นครรัฐการค้า) อยากได้ที่เพิ่มแม้ที่ยังพอ แต่จางลงเมื่อมีที่ว่างเหลือเยอะ (กันกว้านที่ดินเกินตัว)
  const expansion = s.personality.expansion * clamp01(1 - s.freeSlots / (N.freeSlotsComfort * S.expansionSlotsMult));
  needs.land = Math.max(land, expansion);

  // เสถียรภาพ: unrest สูง หรือความสุขต่ำ
  needs.stability = Math.max(
    clamp01((s.unrest - S.stabilityUnrestFrom) / S.stabilityUnrestRange),
    clamp01((N.happinessLow + S.stabilityHappyMargin - s.happiness) / S.stabilityHappyRange),
  );

  // ความปลอดภัย: มอนสเตอร์ใกล้เมือง + เพื่อนบ้านที่เป็นศัตรูและน่าจะชนะเรา
  let threat = 0;
  for (const nb of s.neighbors) {
    if (nb.relation < N.threatRelation && nb.touching) threat = Math.max(threat, nb.threat);
  }
  needs.safety = Math.max(clamp01(s.monstersNear / N.monstersDanger), threat);

  // กำลังทหาร: บุคลิกก้าวร้าวอยากแข็งกว่าเพื่อนบ้านที่ติดชายแดน (รวมโบนัสตั้งรับ × militaryMargin) เพื่อให้บุกได้จริง
  let target = 0;
  const defBonus = ctx.balance.diplomacy.war.defenderBonus;
  for (const nb of s.neighbors) if (nb.touching) target = Math.max(target, nb.strength * defBonus * N.militaryMargin);
  needs.military = target > 0 ? s.personality.aggression * clamp01((target - s.strength) / target) : 0;
  // ลัทธิทหาร: เมืองที่ตั้งตัวได้แล้วสะสมกองทัพจนชนะเป้าหมายที่ง่ายที่สุดได้ชัด (โอกาสชนะ ≥ armsWinTarget)
  // เป้าหมาย = เพื่อนบ้านที่ไม่สนิท (ติดชายแดนก่อน ถ้ายังไม่ติดใครเลยคิดจากเมืองที่กำลังขยายเขตเข้าหา)
  const militarism = s.personality.militarism ?? 0;
  const bestWin = militarism > 0 ? easiestWinChance(ctx, s) : null;
  if (bestWin !== null) {
    const ready = clamp01((s.pop - S.armsFromPop) / S.armsRampPop);
    needs.military = Math.max(needs.military, militarism * ready * clamp01((S.armsWinTarget - bestWin) / S.armsWinRange));
  }

  // สงครามที่ประกาศแล้ว (§21): ช่วงนับถอยหลังเร่งกองทัพ (ฝ่ายรับเร่งการป้องกันด้วย) จนโอกาสชนะของฝั่งเราถึง war.prepWin
  const WP = ctx.balance.ai.war;
  for (const w of s.wars || []) {
    if (!w.main) continue;
    const prep = WP.prepNeed * clamp01((WP.prepWin - w.myWin) / WP.prepRange);
    needs.military = Math.max(needs.military, prep);
    if (w.side === 'defender') needs.safety = Math.max(needs.safety, prep);
  }

  needs.research = N.researchBase * (1 - needs.gold);

  // การศึกษา: ชาวบ้านทั่วไปมีสัดส่วนสูง (ยังไม่มีอาชีพ)
  const villagerShare = s.adults > 0 ? s.villagers.length / s.adults : 0;
  // เมืองเล็กยังไม่คุ้มลงทุนโรงเรียน/ฝึกอาชีพเต็มที่ (คนน้อย ต้องเก็บของ) → ค่อยๆ เพิ่มตามจำนวนผู้ใหญ่
  needs.education = s.adults >= S.minAdultsForEducation
    ? clamp01((villagerShare - N.educationVillagerShare) / (1 - N.educationVillagerShare)) * clamp01(s.adults / S.educationFullAdults)
    : 0;

  // การทูต: เพื่อนบ้านที่ความสัมพันธ์ต่ำกว่าเป้า
  let worst = Infinity;
  for (const nb of s.neighbors) worst = Math.min(worst, nb.relation);
  needs.diplomacy = Number.isFinite(worst) ? clamp01((N.diplomacyTarget - worst) / (N.diplomacyTarget + 100)) : 0;

  // การค้า: มีของเหลืออย่างหนึ่งแต่ขาดอีกอย่าง
  const resources = ['food', 'wood', 'stone', 'gold', 'herbs'];
  const lacking = resources.reduce((m, key) => Math.max(m, needs[key] ?? 0), 0);
  const hasSurplus = resources.some((key) => s.fill[key] >= ctx.balance.ai.diplomacy.surplusFill);
  needs.trade = hasSurplus ? lacking : 0;

  for (const key of NEED_KEYS) needs[key] = Math.round(clamp01(needs[key] ?? 0) * 1000) / 1000;
  return needs;
}

const fmt = (v) => String(Math.max(0, Math.round(v)));

/** วลีไทยสั้นๆ อธิบายความต้องการด้านหนึ่ง (ใช้เป็น reasons ให้บทพูด) */
export function needReason(need, s, ctx = null) {
  const comfortSlots = ctx?.balance?.ai?.needs?.freeSlotsComfort ?? 14;
  // วลีบอกสภาพ (ไม่ขึ้นต้นด้วย "อยาก") ใส่ในเทมเพลตความคิดได้ทุกแบบ เช่น "เห็นว่า… จึง…" / "…เพราะ…"
  switch (need) {
    case 'food':
      if (s.foodDays < 1) return 'อาหารใกล้หมดแล้ว';
      return s.foodDays < 30 ? `อาหารพอกินอีกราว ${Math.floor(s.foodDays)} วัน` : 'อาหารสำรองยังมีไม่มาก';
    case 'housing':
      if (s.homeless > 0) return `มีคนไร้บ้าน ${s.homeless} คน`;
      return s.freeBeds > 0 ? `เตียงว่างเหลือ ${s.freeBeds} เตียง` : 'เตียงเต็มแล้ว';
    case 'growth': return s.pop < (ctx?.balance?.ai?.needs?.minPopulation ?? 6) ? `ยังมีคนแค่ ${s.pop} คน` : `มีเตียงว่าง ${s.freeBeds} เตียงและอาหารพอ`;
    case 'health': return `มีคนป่วย ${s.sick} คน`;
    case 'herbs': return `สมุนไพรในคลังเหลือ ${fmt(s.res.herbs)}`;
    case 'wood':
    case 'stone':
    case 'gold': return `${RESOURCE_LABELS[need]}ในคลังเหลือ ${fmt(s.res[need])}`;
    case 'storage': return 'คลังใกล้เต็ม';
    case 'land': return s.freeSlots < comfortSlots ? `ที่ว่างสำหรับก่อสร้างเหลือ ${s.freeSlots} ช่อง` : 'พื้นที่ของเมืองยังแคบอยู่';
    case 'stability': return s.unrest >= 40 ? `ความไม่สงบสูงถึง ${fmt(s.unrest)}` : `ความสุขของชาวเมืองต่ำ (${fmt(s.happiness)})`;
    case 'safety':
    case 'military': {
      // ศึกที่ประกาศแล้วมาก่อน: "อีกราว N ชั่วโมงจะรบกับ X"
      const war = (s.wars || []).find((w) => w.main);
      if (war) {
        const enemy = s.neighbors?.find((nb) => nb.id === war.enemy)?.name ?? 'อาณาจักรศัตรู';
        return `อีกราว ${Math.max(1, Math.round(war.hoursLeft))} ชั่วโมงจะรบกับ ${enemy}`;
      }
      if (need === 'safety') return s.monstersNear > 0 ? `มีมอนสเตอร์ ${s.monstersNear} ตัวใกล้เมือง` : 'อาณาจักรเพื่อนบ้านบางแห่งเป็นภัย';
      return 'กองทัพยังอ่อนกว่าเพื่อนบ้าน';
    }
    case 'research': return 'วิทยาการของเมืองยังพัฒนาได้อีก';
    case 'education': return `ชาวบ้าน ${s.villagers.length} คนยังไม่มีอาชีพ`;
    case 'diplomacy': return 'ความสัมพันธ์กับอาณาจักรเพื่อนบ้านบางแห่งไม่ค่อยดี';
    case 'trade': return 'มีของเหลือบางอย่างแต่ขาดบางอย่าง';
    default: return '';
  }
}
