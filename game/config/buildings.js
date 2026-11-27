// ผู้ดูแล: ผู้ช้วย5 — ข้อมูลอาคาร เทคโนโลยี และฤดูกาล
// ข้อความ desc ของอาคารสร้างจากตัวเลขในนี้ (ฟังก์ชัน describeBuilding) จึงตรงกับผลจริงเสมอ
//
// ฟิลด์ของอาคาร (BUILDING_BLUEPRINTS[type]):
//   name (ชื่อล้วน), icon, desc, category: 'housing'|'production'|'service'|'storage', limit (null = สร้างได้ไม่จำกัด)
//   ป้ายบนจอใช้ buildingLabel(type) → "🏠 กระท่อมไม้" (docs/ENGINE.md §16)
//   cost { wood, stone, gold }     ราคาตั้งต้น (ราคาจริงหลังเทคใช้ buildingCost() ใน game/sim/systems/economy.js)
//   beds, comfort                   เตียง และความสบายของบ้าน (ผลต่อความสุข)
//   yield { food|wood|stone|gold|herbs }  ผลผลิตต่อวันเมื่อคนงานครบ
//   staff                           คนงานที่ต้องการ (นับจากแรงงานรวมของเมือง)
//   season: 'farm'|'herb'|'fish'    ใช้ตัวคูณฤดู SEASONS[...].farmMult / herbMult / fishMult
//   storage { ... }                 ขยายความจุคลัง
//   upkeep { gold }                 ค่าบำรุงต่อวัน
//   noise                           เสียงรบกวน (ลดความสุข)
//   happiness, unrest, moodStack    ผลต่อความสุข/ความไม่สงบของเมือง (นับสูงสุด moodStack หลัง)
//   placement: 'shore'              ต้องตั้งติดน้ำ (ผู้ช่วย3 ใช้ตอนหาที่สร้าง)
import { PROFESSIONS } from '@/game/config/professions';
import { BUILDING_INFO, buildingLabel, buildingName } from '@/game/config/buildingNames';

export { BUILDING_INFO, buildingLabel, buildingName };

// บ้านชนิดเดียว อัปเกรดในที่เดิม (ENGINE.md §18): Building.level 1..4 สร้างใหม่ = ระดับ 1
// levels[i] = ระดับ i+1: cost = ค่าขึ้นมาถึงระดับนี้ (ระดับ 1 = ค่าสร้าง), tech = ต้องวิจัยก่อน (ถ้ามี)
const HOUSE_LEVELS_RAW = [
  { name: 'บ้านไม้', beds: 4, comfort: 2, cost: { wood: 25 }, upkeep: {} },
  { name: 'บ้านหิน', beds: 8, comfort: 6, cost: { wood: 15, stone: 15, gold: 8 }, upkeep: { gold: 0.25 } },
  { name: 'บ้านอิฐสองชั้น', beds: 11, comfort: 10, cost: { wood: 20, stone: 20, gold: 20 }, upkeep: { gold: 0.75 } },
  { name: 'คฤหาสน์', beds: 14, comfort: 16, cost: { wood: 25, stone: 25, gold: 40 }, upkeep: { gold: 1.5 }, tech: 'masonry' },
];

const RAW_BUILDINGS = {
  house: {
    category: 'housing',
    // ค่าระดับ 1 (UI/คำสั่ง build อ่าน cost/beds/comfort ตรงได้เหมือนอาคารอื่น)
    cost: { ...HOUSE_LEVELS_RAW[0].cost }, beds: HOUSE_LEVELS_RAW[0].beds, comfort: HOUSE_LEVELS_RAW[0].comfort,
    levels: HOUSE_LEVELS_RAW,
  },
  // ชนิดเดิม (legacy): สร้างใหม่ไม่ได้แล้ว คงไว้ให้อ่านเตียง/ความสบายของโลก/เซฟเก่าระหว่างเปลี่ยนเป็น house
  // (เซฟเก่า migrate: hut → house L1, stone_house → L2, mansion → L4)
  hut: {
    category: 'housing', legacy: true, legacyOf: { type: 'house', level: 1 },
    cost: { wood: 25 }, beds: 4, comfort: 2,
  },
  stone_house: {
    category: 'housing', legacy: true, legacyOf: { type: 'house', level: 2 },
    cost: { wood: 20, stone: 30, gold: 5 }, beds: 8, comfort: 6, upkeep: { gold: 0.25 },
  },
  mansion: {
    category: 'housing', legacy: true, legacyOf: { type: 'house', level: 4 },
    cost: { wood: 45, stone: 50, gold: 25 }, beds: 14, comfort: 16, upkeep: { gold: 1.5 },
  },
  farm: {
    category: 'production',
    cost: { wood: 20 }, yield: { food: 14 }, staff: 2, season: 'farm',
  },
  fishing_dock: {
    category: 'production', placement: 'shore',
    cost: { wood: 25, stone: 5 }, yield: { food: 10 }, staff: 2, season: 'fish',
  },
  herb_garden: {
    category: 'production',
    cost: { wood: 20, stone: 10, gold: 5 }, yield: { herbs: 4 }, staff: 1, season: 'herb',
  },
  lumber_camp: {
    category: 'production',
    cost: { wood: 15 }, yield: { wood: 12 }, staff: 2, noise: 2,
  },
  quarry: {
    category: 'production',
    cost: { wood: 25 }, yield: { stone: 8, gold: 1 }, staff: 2, noise: 2,
  },
  workshop: {
    category: 'production',
    cost: { wood: 35, stone: 15, gold: 5 }, yield: { wood: 5, stone: 3 }, staff: 2, noise: 1,
  },
  shop: {
    category: 'service',
    cost: { wood: 30, stone: 15, gold: 5 }, yield: { gold: 6 }, staff: 2, storage: { gold: 200 },
  },
  restaurant: {
    category: 'service',
    cost: { wood: 30, stone: 10 }, yield: { food: 8 }, staff: 2, happiness: 3, moodStack: 2,
  },
  hospital: {
    category: 'service',
    cost: { wood: 35, stone: 25, gold: 10 }, yield: { herbs: 2 }, staff: 2, unrest: -4, moodStack: 1, upkeep: { gold: 1.5 },
    note: 'ผู้ป่วยหายเร็วขึ้น',
  },
  police_station: {
    category: 'service',
    cost: { wood: 30, stone: 25, gold: 8 }, staff: 2, unrest: -8, moodStack: 2, upkeep: { gold: 1 },
    note: 'ตำรวจช่วยป้องกันเมืองจากมอนสเตอร์',
  },
  school: {
    category: 'service',
    cost: { wood: 40, stone: 20, gold: 5 }, staff: 1, upkeep: { gold: 0.5 },
    note: 'ต้องมีก่อนจึงฝึกอาชีพได้ และชาวเมืองเลื่อนขั้นเร็วขึ้น 50%',
  },
  guild_hall: {
    category: 'service',
    cost: { wood: 35, stone: 25, gold: 10 }, upkeep: { gold: 0.5 },
    note: 'รับสมัครนักผจญภัยออกล่ามอนสเตอร์เก็บคริสตัล',
  },
  warehouse: {
    category: 'storage',
    cost: { wood: 40, stone: 10 }, storage: { food: 250, wood: 250, stone: 250, herbs: 60 }, upkeep: { gold: 0.5 },
  },
};

export const RESOURCE_KEYS = Object.freeze(['food', 'wood', 'stone', 'gold', 'herbs']);
export const RESOURCE_LABELS = Object.freeze({ food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' });

const SEASON_NOTE = {
  farm: 'ฤดูร้อนผลิตเพิ่ม ฤดูหนาวหยุดผลิต (ยกเว้นเมื่อวิจัย "เรือนกระจกฤดูหนาว" แล้ว)',
  herb: 'ฤดูหนาวผลิตได้น้อยลง',
  fish: 'ทำงานได้ทั้งปี (ฤดูหนาวลดลงเล็กน้อย)',
};

const fmt = (v) => String(Math.round(v * 100) / 100);
const listRes = (obj) => Object.entries(obj).map(([k, v]) => `${RESOURCE_LABELS[k]} ${fmt(v)}`).join(', ');

/** ข้อความอธิบายอาคารจากตัวเลขจริง */
export function describeBuilding(type, bp) {
  if (bp.levels) return describeHouse(bp);
  const parts = [];
  if (bp.beds) parts.push(`+${bp.beds} เตียง`);
  if (bp.comfort) parts.push(`ความสบาย +${bp.comfort}`);
  if (bp.yield) parts.push(`ผลิต ${listRes(bp.yield)} ต่อวัน (ต้องการคนงาน ${bp.staff || 0} คน)`);
  if (bp.season) parts.push(SEASON_NOTE[bp.season]);
  if (bp.storage) parts.push(`ขยายคลัง ${listRes(bp.storage)}`);
  if (bp.happiness) parts.push(`ความสุขเมือง +${bp.happiness}${bp.moodStack ? ` (นับสูงสุด ${bp.moodStack} หลัง)` : ''}`);
  if (bp.unrest) parts.push(`ความไม่สงบ ${bp.unrest}${bp.moodStack ? ` (นับสูงสุด ${bp.moodStack} หลัง)` : ''}`);
  if (bp.noise) parts.push(`มีเสียงรบกวน ${bp.noise}`);
  const unlocks = Object.values(PROFESSIONS).filter((p) => p.reqBuilding === type).map((p) => p.title);
  if (unlocks.length) parts.push(`ปลดล็อกอาชีพ ${unlocks.join(', ')}`);
  if (bp.note) parts.push(bp.note);
  if (bp.upkeep) parts.push(`ค่าบำรุง ${listRes(bp.upkeep)}/วัน`);
  return parts.join(' • ');
}

function describeHouse(bp) {
  const lv = bp.levels.map((l, i) => {
    const need = i === 0 ? `สร้าง ${listRes(l.cost)}` : `อัปเกรด ${listRes(l.cost)}`;
    const tech = l.tech ? ` ต้องวิจัย "${TECH_NAMES[l.tech] || l.tech}"` : '';
    const upkeep = Object.keys(l.upkeep || {}).length ? ` ค่าบำรุง ${listRes(l.upkeep)}/วัน` : '';
    return `ระดับ ${i + 1} ${l.name}: ${l.beds} เตียง ความสบาย +${l.comfort} (${need}${tech})${upkeep}`;
  });
  return `สร้างใหม่ได้ระดับ 1 แล้วอัปเกรดในที่เดิมได้ถึงระดับ ${bp.levels.length} (ไม่ต้องใช้ที่ดินเพิ่ม) • ${lv.join(' • ')}`;
}

// ชื่อเทคที่บ้านต้องใช้ (กันอ้างอิง TECH_TREE ก่อนประกาศ)
const TECH_NAMES = { masonry: 'สถาปัตยกรรมขั้นสูง' };

export const BUILDING_BLUEPRINTS = Object.fromEntries(
  Object.entries(RAW_BUILDINGS).map(([type, raw]) => {
    // cost มีครบ wood/stone/gold เสมอ (UI เก่าอ่านตรง)
    const bp = { type, name: buildingName(type), icon: BUILDING_INFO[type].icon, limit: null, ...raw, cost: { wood: 0, stone: 0, gold: 0, ...raw.cost } };
    if (bp.levels) bp.levels = Object.freeze(bp.levels.map((l) => Object.freeze({ ...l, cost: { wood: 0, stone: 0, gold: 0, ...l.cost }, upkeep: { ...(l.upkeep || {}) } })));
    bp.desc = describeBuilding(type, bp);
    return [type, Object.freeze(bp)];
  }),
);

/** อาคารชนิดที่สร้างใหม่ได้ (ไม่รวมชนิดเดิม legacy) — เมนูก่อสร้าง/AI ใช้ */
export const BUILDABLE_TYPES = Object.freeze(Object.keys(BUILDING_BLUEPRINTS).filter((t) => !BUILDING_BLUEPRINTS[t].legacy));

/** จำนวนระดับของอาคารชนิดนี้ (ไม่มีระดับ = 1) */
export function maxLevel(type) {
  return BUILDING_BLUEPRINTS[type]?.levels?.length || 1;
}

/** ระดับของอาคาร (b.level ?? 1 ไม่เกินระดับสูงสุด) */
export function buildingLevel(b) {
  const max = maxLevel(b?.type);
  const lv = Math.floor(Number(b?.level) || 1);
  return Math.min(max, Math.max(1, lv));
}

/**
 * ข้อมูลของอาคารตามระดับจริง { beds, comfort, upkeep, cost, name, tech?, level } (ชนิดที่ไม่มีระดับ = blueprint เดิม, level 1)
 * ใช้คิดเตียง/ความสบาย/ค่าบำรุงต่ออาคาร — ห้ามอ่าน bp.beds ของบ้านตรงๆ
 */
export function buildingSpec(b) {
  const bp = BUILDING_BLUEPRINTS[b?.type];
  if (!bp) return null;
  if (!bp.levels) return { ...bp, upkeep: bp.upkeep || {}, level: 1 };
  const level = buildingLevel(b);
  return { ...bp, ...bp.levels[level - 1], level };
}

/** เตียงของอาคารนี้ตามระดับ */
export const bedsOfBuilding = (b) => buildingSpec(b)?.beds || 0;

/** ป้าย "🏠 บ้าน ระดับ 2 (บ้านหิน)" / อาคารไม่มีระดับ = buildingLabel(type) */
export function buildingLevelLabel(b) {
  const bp = BUILDING_BLUEPRINTS[b?.type];
  if (!bp?.levels) return buildingLabel(b?.type);
  const spec = buildingSpec(b);
  return `${buildingLabel(b.type)} ระดับ ${spec.level} (${spec.name})`;
}


// ---------------------------------------------------------------------------
// เทคโนโลยี: effects รวมกันแบบบวก ใช้ผ่าน techEffect(techs, key)
//   farmYield, restaurantYield, herbYield, toolYield  ผลผลิตอาคาร +% (economy)
//   gatherYield         ของที่ชาวเมืองเก็บ +% (gatherMultiplier ใน systems/professions.js)
//   housingCost         ราคาบ้านหิน/คฤหาสน์ (ติดลบ = ลด) (buildingCost ใน economy)
//   housingComfort      ความสบายจากบ้าน +% (economy)
//   winterFarm          ฟาร์มในฤดูหนาวผลิตได้อย่างน้อยเท่านี้ (economy)
//   corruptionReduction ลดคอร์รัปชัน (economy)
//   storageMult         ความจุคลัง (ยกเว้นทอง) +% / spoilReduction ลดการเน่าเสีย (economy)
//   hunterAttack        พลังโจมตีนักผจญภัย +% / hunterArmor ลดความเสียหายที่ได้รับ (guild)
// ---------------------------------------------------------------------------
const RAW_TECHS = [
  {
    id: 'agriculture', name: 'เกษตรกรรมขั้นสูง', cost: { gold: 20 },
    effects: { farmYield: 0.3, restaurantYield: 0.3 },
    desc: 'แปลงเกษตรและร้านอาหารผลิตอาหาร +30%',
  },
  {
    id: 'tools', name: 'เครื่องมือช่าง', cost: { gold: 20, wood: 20 },
    effects: { toolYield: 0.25, gatherYield: 0.15 },
    desc: 'โรงตัดไม้ เหมืองหิน และโรงช่างผลิต +25% และชาวเมืองเก็บของได้ +15%',
  },
  {
    id: 'masonry', name: 'สถาปัตยกรรมขั้นสูง', cost: { gold: 35, stone: 30 },
    effects: { housingCost: -0.25, housingComfort: 0.3 },
    desc: 'ปลดล็อกบ้านระดับ 4 (คฤหาสน์) ลดค่าอัปเกรดบ้านระดับ 2 ขึ้นไป 25% และความสบายจากที่อยู่อาศัย +30%',
  },
  {
    id: 'granary', name: 'ยุ้งฉางและโกดัง', cost: { gold: 40, wood: 40 },
    effects: { storageMult: 0.25, spoilReduction: 0.5 },
    desc: 'ความจุคลังอาหาร ไม้ หิน สมุนไพร +25% และของเน่าเสียช้าลงครึ่งหนึ่ง',
  },
  {
    id: 'greenhouse', name: 'เรือนกระจกฤดูหนาว', cost: { gold: 60, wood: 50 }, requires: ['agriculture'],
    effects: { winterFarm: 0.6 },
    desc: 'แปลงเกษตรยังผลิตอาหารได้ 60% ในฤดูหนาว',
  },
  {
    id: 'herbal_medicine', name: 'ตำรับยาสมุนไพร', cost: { gold: 45, herbs: 20 }, requiresBuilding: 'herb_garden',
    effects: { herbYield: 0.5 },
    desc: 'สวนสมุนไพรและโรงพยาบาลผลิตสมุนไพร +50%',
  },
  {
    id: 'anti_corrupt', name: 'ระบบตรวจสอบบัญชี', cost: { gold: 80 }, requiresBuilding: 'school',
    effects: { corruptionReduction: 0.06 },
    desc: 'ลดอัตราคอร์รัปชันของภาษีจาก 8% เหลือ 2%',
  },
  {
    id: 'weaponry', name: 'ช่างตีอาวุธ', cost: { gold: 70, stone: 50 }, requires: ['tools'], requiresBuilding: 'guild_hall',
    effects: { hunterAttack: 0.4, hunterArmor: 0.3 },
    desc: 'นักผจญภัยโจมตีแรงขึ้น 40% และบาดเจ็บน้อยลง 30%',
  },
];

export const TECH_TREE = RAW_TECHS.map((t) => Object.freeze({
  requires: [],
  requiresBuilding: null,
  ...t,
  cost: { gold: 0, ...t.cost },
  costGold: t.cost.gold || 0, // UI เก่าอ่านฟิลด์นี้
}));

export const TECH_BY_ID = Object.freeze(Object.fromEntries(TECH_TREE.map((t) => [t.id, t])));

/** ผลรวมของ effect key จากเทคที่วิจัยแล้ว (techs = kingdom.techs) */
export function techEffect(techs, key) {
  if (!Array.isArray(techs) || techs.length === 0) return 0;
  let sum = 0;
  for (const id of techs) {
    const v = TECH_BY_ID[id]?.effects?.[key];
    if (typeof v === 'number') sum += v;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// ฤดูกาล (ฤดูละ 7 วัน ดู game/core/clock.js)
//   farmMult / herbMult / fishMult  ตัวคูณผลผลิตอาคารตาม season ของอาคาร
//   firewoodPerPerson               ไม้ที่ใช้ก่อไฟต่อคนต่อวัน
// ---------------------------------------------------------------------------
export const SEASONS = [
  { id: 'spring', name: '🌸 ฤดูใบไม้ผลิ', farmMult: 1.0,  herbMult: 1.2, fishMult: 1.0, firewoodPerPerson: 0 },
  { id: 'summer', name: '☀️ ฤดูร้อน',     farmMult: 1.25, herbMult: 1.0, fishMult: 1.1, firewoodPerPerson: 0 },
  { id: 'autumn', name: '🍂 ฤดูใบไม้ร่วง', farmMult: 1.1,  herbMult: 0.8, fishMult: 1.0, firewoodPerPerson: 0.15 },
  { id: 'winter', name: '❄️ ฤดูหนาว',     farmMult: 0,    herbMult: 0.3, fishMult: 0.8, firewoodPerPerson: 0.5 },
];
