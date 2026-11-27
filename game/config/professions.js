// ผู้ดูแล: ผู้ช้วย5 — สายอาชีพ 3 ขั้น
// effects: ผลต่อขั้น (rank 1..3 คูณ perRank) ระบบที่ใช้แต่ละชนิด:
//   gather     { resource, perRank }  ของที่ชาวเมืองเก็บ/ขนกลับมา (ผู้ช่วย3 เรียก gatherMultiplier ใน systems/professions.js)
//   building   { building, perRank }  ผลผลิตรายวันของอาคารนั้น (economy)
//   happiness  { perRank }            ค่าเป้าหมายความสุขของเมือง (economy)
//   unrest     { perRank }            ค่าเป้าหมายความไม่สงบ (ติดลบ = ลด) (economy)
//   disturbance{ perRank }            ลดเสียงรบกวน (economy)
//   gold       { perRank }            ทองต่อวันต่อคน (economy)
//   tax        { perRank }            รายได้ภาษี +% (economy)
//   corruption { perRank }            คอร์รัปชัน (ติดลบ = ลด) (economy)
//   guard      { perRank }            พลังโจมตีเมื่อปกป้องเมืองจากมอนสเตอร์ (guild)
//   buildSpeed { perRank }            ความเร็วก่อสร้าง +% (construction ของผู้ช่วย3 อ่านผ่าน professionEffect)
// ข้อความ bonusDesc สร้างจากตัวเลขเหล่านี้ จึงตรงกับผลจริงเสมอ

import { buildingName } from '@/game/config/buildingNames';
import { ECONOMY } from '@/game/config/balance/economy';

const RAW = {
  villager: {
    title: 'ชาวบ้านทั่วไป', reqBuilding: null, job: 'forager',
    ranks: ['ชาวบ้านทั่วไป', 'ชาวบ้านทั่วไป', 'ชาวบ้านทั่วไป'],
    effects: [],
    note: 'เก็บเกี่ยวทรัพยากรพื้นฐานตามที่เมืองต้องการ',
  },
  fisherman: {
    title: 'ชาวประมงมือฉมัง', reqBuilding: 'fishing_dock', job: 'fisher',
    ranks: ['ชาวประมงฝึกหัด Lv.1', 'นายท้ายเรือประมง Lv.2', 'เจ้าแห่งท้องทะเล Lv.3 (Master)'],
    effects: [
      { kind: 'gather', resource: 'food', perRank: 0.3 },
      { kind: 'building', building: 'fishing_dock', perRank: 0.15 },
    ],
  },
  herbalist: {
    title: 'หมอยาสมุนไพร', reqBuilding: 'herb_garden', job: 'herbalist',
    ranks: ['ผู้ช่วยปรุงยา Lv.1', 'หมอยาสมุนไพร Lv.2', 'ปรมาจารย์โอสถ Lv.3 (Master)'],
    effects: [
      { kind: 'gather', resource: 'herbs', perRank: 0.3 },
      { kind: 'building', building: 'herb_garden', perRank: 0.15 },
    ],
  },
  chef: {
    title: 'เชฟมือทอง', reqBuilding: 'restaurant', job: 'forager',
    ranks: ['เชฟฝึกหัด Lv.1', 'เชฟผู้ชำนาญการ Lv.2', 'เชฟมือทอง Lv.3 (Master)'],
    effects: [
      { kind: 'building', building: 'restaurant', perRank: 0.2 },
      { kind: 'happiness', perRank: 1 },
    ],
  },
  builder_eng: {
    title: 'วิศวกรก่อสร้าง', reqBuilding: 'workshop', job: 'woodcutter',
    ranks: ['ช่างฝึกหัด Lv.1', 'ช่างผู้ชำนาญการ Lv.2', 'วิศวกรก่อสร้าง Lv.3 (Master)'],
    effects: [
      { kind: 'gather', resource: 'wood', perRank: 0.3 },
      { kind: 'building', building: 'workshop', perRank: 0.15 },
      { kind: 'buildSpeed', perRank: 0.1 },
    ],
  },
  doctor: {
    title: 'แพทย์หลวง', reqBuilding: 'hospital', job: 'herbalist',
    ranks: ['แพทย์ฝึกหัด Lv.1', 'แพทย์ผู้ชำนาญการ Lv.2', 'แพทย์หลวง Lv.3 (Master)'],
    effects: [
      { kind: 'building', building: 'hospital', perRank: 0.2 },
      { kind: 'unrest', perRank: -2 },
      { kind: 'happiness', perRank: 1 },
    ],
  },
  police: {
    title: 'สารวัตรพิทักษ์เมือง', reqBuilding: 'police_station', job: 'miner',
    ranks: ['ตำรวจฝึกหัด Lv.1', 'ตำรวจผู้ชำนาญการ Lv.2', 'สารวัตรพิทักษ์เมือง Lv.3 (Master)'],
    effects: [
      { kind: 'unrest', perRank: -3 },
      { kind: 'disturbance', perRank: -1 },
      { kind: 'guard', perRank: 4 },
    ],
  },
  barista: {
    title: 'บาริสต้าชั้นครู', reqBuilding: 'shop', job: 'forager',
    ranks: ['บาริสต้าฝึกหัด Lv.1', 'บาริสต้าผู้ชำนาญการ Lv.2', 'บาริสต้าชั้นครู Lv.3 (Master)'],
    effects: [
      { kind: 'building', building: 'shop', perRank: 0.2 },
      { kind: 'gold', perRank: 1 },
    ],
  },
  office: {
    title: 'ผู้บริหารการคลัง', reqBuilding: 'townhall', job: 'miner',
    ranks: ['เสมียนฝึกหัด Lv.1', 'นักบัญชีผู้ชำนาญการ Lv.2', 'ผู้บริหารการคลัง Lv.3 (Master)'],
    effects: [
      { kind: 'tax', perRank: 0.06 },
      { kind: 'corruption', perRank: -0.01 },
    ],
  },
};

const RESOURCE_TH = { food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' };
const pct = (v) => `${Math.round(Math.abs(v) * 100)}%`;
const num = (v) => String(Math.round(Math.abs(v) * 100) / 100);
const sign = (v) => (v < 0 ? '-' : '+');

/** ข้อความผลของ effect 1 รายการ ต่อขั้น */
function describeEffect(e) {
  switch (e.kind) {
    case 'gather': return `เก็บ${RESOURCE_TH[e.resource]} ${sign(e.perRank)}${pct(e.perRank)}`;
    case 'building': return `ผลผลิต${buildingName(e.building)} ${sign(e.perRank)}${pct(e.perRank)}`;
    case 'happiness': return `ความสุขเมือง ${sign(e.perRank)}${num(e.perRank)}`;
    case 'unrest': return `ความไม่สงบ ${sign(e.perRank)}${num(e.perRank)}`;
    case 'disturbance': return `เสียงรบกวน ${sign(e.perRank)}${num(e.perRank)}`;
    case 'gold': return `ทอง ${sign(e.perRank)}${num(e.perRank)}/วัน`;
    case 'tax': return `รายได้ภาษี ${sign(e.perRank)}${pct(e.perRank)}`;
    case 'corruption': return `คอร์รัปชัน ${sign(e.perRank)}${pct(e.perRank)}`;
    case 'guard': return `พลังป้องกันเมืองจากมอนสเตอร์ ${sign(e.perRank)}${num(e.perRank)}`;
    case 'buildSpeed': return `ก่อสร้างเร็วขึ้น ${pct(e.perRank)}`;
    default: return '';
  }
}

export function describeProfession(p) {
  if (!p.effects.length) return p.note || '';
  const wage = ECONOMY.professions.wagePerRank;
  return `ต่อขั้น: ${p.effects.map(describeEffect).filter(Boolean).join(', ')} (Lv.2 ได้ 2 เท่า, Lv.3 ได้ 3 เท่า) • ค่าจ้าง ทอง ${wage}/วัน ต่อขั้น`;
}

export const PROFESSIONS = Object.fromEntries(
  Object.entries(RAW).map(([id, p]) => {
    const full = { id, ...p };
    full.bonusDesc = describeProfession(full);
    return [id, Object.freeze(full)];
  }),
);

export const MAX_RANK = 3;

export function getAgentRankTitle(agent) {
  const p = PROFESSIONS[agent?.profession || 'villager'] || PROFESSIONS.villager;
  const rIdx = Math.min(MAX_RANK - 1, Math.max(0, (agent?.rank || 1) - 1));
  return p.ranks[rIdx];
}

/** ค่ารวมของ effect ชนิด kind (ตามขั้น) ของอาชีพหนึ่ง (filter = เงื่อนไขเพิ่ม เช่น { resource: 'food' }) */
export function professionEffectValue(professionId, rank, kind, filter = null) {
  const p = PROFESSIONS[professionId];
  if (!p) return 0;
  const r = Math.min(MAX_RANK, Math.max(1, Math.floor(rank || 1)));
  let sum = 0;
  for (const e of p.effects) {
    if (e.kind !== kind) continue;
    if (filter && Object.entries(filter).some(([key, val]) => e[key] !== val)) continue;
    sum += e.perRank * r;
  }
  return sum;
}
