// ผู้ดูแล: ผู้ช่วย2 — ระบบภารกิจช่วงต้นเกม (docs/ENGINE.md §19) | รายการ/ข้อความ/รางวัล: game/config/quests.js
// เฉพาะเมืองที่ผู้เล่นคุม (ai.mode !== 'auto' ผ่าน isPlayerControlled) — เมือง AI ไม่มีภารกิจ
//
// kingdom.quest = { active: id|null, done: [id], base: { houses, tiles }, streak: {}, progress?: { cur, max } }
//   active   ภารกิจที่ทำอยู่ (ทำทีละข้อตามลำดับใน QUESTS) null = ครบแล้ว
//   base     ค่าตอนเริ่มภารกิจข้อนั้น (ข้อแบบ relative นับจากตรงนี้)
//   streak   จองไว้ให้ทางชนะรอบ C (นับวันติดกัน)
//   progress ความคืบหน้าที่นับล่าสุด ให้ UI อ่านจาก state ได้ทันทีผ่าน questView (ไม่ต้องใช้ world)
// เริ่มระบบให้เมือง (เกมใหม่ / เซฟเก่า / เมืองเพิ่งเปลี่ยนเป็นผู้เล่นคุม): ข้อที่ทำสำเร็จอยู่แล้วนับว่าผ่าน
//   โดยไม่ให้รางวัลย้อนหลัง (ยกเว้นข้อ relative ที่ต้องทำใหม่) แล้วเริ่มข้อแรกที่ยังไม่ผ่าน
// ตรวจทุก QUEST_CHECK_MINUTES นาทีเกม สำเร็จได้ครั้งละ 1 ข้อต่อรอบตรวจ (toast ไม่ท่วมจอ)
// ไม่ใช้ rng / เวลาจริง → ผลเหมือนเดิมหลังเซฟ/โหลดกลางทาง
import { BUILDING_BLUEPRINTS, RESOURCE_LABELS } from '@/game/config/buildings';
import { QUESTS, QUEST_BY_ID, QUEST_GOTO, QUEST_IDS, nextQuestId } from '@/game/config/quests';
import { dayNumber } from '@/game/core/clock';
import { EVENTS } from '@/game/core/events';
import { pushKingdomLog } from '@/game/core/logs';
import { RESOURCE_KEYS, addResource, adjustMood } from '@/game/sim/systems/economy';
import { isPlayerControlled } from '@/game/sim/systems/diplomacy';
import { HOUSING_TYPES, buildingLevel, kingdomBuildings, territoryCount } from '@/game/sim/world/grid';

export const QUEST_CHECK_MINUTES = 10;
const isBox = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** ระดับบ้าน (ชนิดเดิมก่อน v6 ใช้ระดับตาม legacyOf) */
const houseLevel = (b) => BUILDING_BLUEPRINTS[b.type]?.legacyOf?.level ?? buildingLevel(b);

/**
 * ข้อเท็จจริงของเมืองที่ภารกิจใช้วัด (อ่านอย่างเดียว) — measure ใน config รับตัวนี้
 * @returns {{ houses, upgradedHouses, count: Record<string, number>, tiles, pop, professionals, food, techs,
 *   marketTraded: boolean, diplomacyDone: boolean, guildExp, crystals, hungryDays, day }}
 */
export function factsOf(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const count = {};
  let houses = 0;
  let upgradedHouses = 0;
  for (const b of kingdomBuildings(ctx.world, kId)) {
    count[b.type] = (count[b.type] ?? 0) + 1;
    if (HOUSING_TYPES.has(b.type)) {
      houses++;
      if (houseLevel(b) >= 2) upgradedHouses++;
    }
  }
  let pop = 0;
  let professionals = 0;
  for (const a of ctx.world?.agents ?? []) {
    if (a.kingdom !== kId) continue;
    pop++;
    if (a.profession && a.profession !== 'villager') professionals++;
  }
  const market = k.econ?.market;
  const traded = (box) => isBox(box) && Object.values(box).some((v) => num(v) > 0);
  const recent = Array.isArray(k.diplo?.recent) ? k.diplo.recent : [];
  const crystals = isBox(k.crystals) ? num(k.crystals.small) + num(k.crystals.medium) + num(k.crystals.rare) : 0;
  return {
    houses,
    upgradedHouses,
    count,
    tiles: territoryCount(ctx.world, kId),
    pop,
    professionals,
    food: num(k.resources?.food),
    techs: Array.isArray(k.techs) ? k.techs.length : 0,
    marketTraded: traded(market?.bought) || traded(market?.sold),
    // ค้าขาย (ตกลงกันทั้งสองฝ่าย) หรือของขวัญที่เมืองนี้เป็นผู้ให้
    diplomacyDone: recent.some((e) => e?.reason === 'trade' || (e?.reason === 'gift' && e.actor === kId)),
    guildExp: num(k.guildExp),
    crystals,
    hungryDays: num(k.econ?.hungryDays),
    day: dayNumber(ctx.minutes),
  };
}

const baseOf = (f) => ({ houses: f.houses, tiles: f.tiles });
/** หมวด/แท็บที่ต้องเปิดไปทำ { cat, tab } (สำเนา) หรือ null */
const gotoOf = (def) => (QUEST_GOTO[def.ui] ? { ...QUEST_GOTO[def.ui] } : null);

function measure(def, f, k, base) {
  const v = Number(def.measure(f, k, base));
  return Number.isFinite(v) ? Math.min(def.max, Math.max(0, Math.floor(v))) : 0;
}

/** ข้อความรางวัล เช่น "ไม้ 20 • หิน 10 • ความสุข +5" (จำนวนเต็ม ENGINE.md §16) */
export function rewardText(reward) {
  const parts = [];
  for (const key of RESOURCE_KEYS) if (num(reward?.[key]) > 0) parts.push(`${RESOURCE_LABELS[key]} ${Math.round(reward[key])}`);
  if (num(reward?.happiness) > 0) parts.push(`ความสุข +${Math.round(reward.happiness)}`);
  return parts.join(' • ');
}

/** เริ่มระบบภารกิจให้เมือง: ข้อที่ทำได้อยู่แล้วนับว่าผ่าน (ไม่ให้รางวัล) แล้วเริ่มข้อแรกที่ยังไม่ผ่าน */
function createQuestBox(ctx, kId, f) {
  const k = ctx.state.kingdoms[kId];
  const base = baseOf(f);
  const done = QUESTS.filter((q) => !q.relative && measure(q, f, k, base) >= q.max).map((q) => q.id);
  const box = { active: nextQuestId(done), done, base, streak: {} };
  setProgress(box, f, k);
  return box;
}

function setProgress(box, f, k) {
  const def = box.active ? QUEST_BY_ID.get(box.active) : null;
  if (def) box.progress = { cur: measure(def, f, k, box.base), max: def.max };
  else delete box.progress;
}

function giveReward(ctx, kId, reward) {
  const got = {};
  for (const key of RESOURCE_KEYS) {
    const amount = num(reward?.[key]);
    if (amount <= 0) continue;
    const added = addResource(ctx, kId, key, amount, 'quest');
    if (added > 0) got[key] = added;
  }
  if (num(reward?.happiness) > 0) {
    adjustMood(ctx, kId, { happiness: reward.happiness });
    got.happiness = reward.happiness;
  }
  return got;
}

function complete(ctx, kId, def, f) {
  const k = ctx.state.kingdoms[kId];
  const box = k.quest;
  box.done.push(def.id);
  const got = giveReward(ctx, kId, def.reward);
  box.active = nextQuestId(box.done);
  box.base = baseOf(f);
  setProgress(box, f, k);

  const gotText = rewardText(got);
  const next = box.active ? QUEST_BY_ID.get(box.active) : null;
  pushKingdomLog(`📜 [${k.name}] ภารกิจสำเร็จ: ${def.icon} ${def.title}${gotText ? ` — ได้รับ ${gotText}` : ''}`, kId);
  if (!next) pushKingdomLog(`🎉 [${k.name}] ทำภารกิจช่วงต้นครบทั้ง ${QUEST_IDS.length} ข้อแล้ว`, kId);
  const tail = next ? ` • ต่อไป: ${next.icon} ${next.title}` : ' • ทำภารกิจช่วงต้นครบแล้ว!';
  ctx.emit(EVENTS.TOAST, { message: `✅ ภารกิจสำเร็จ: ${def.icon} ${def.title}${gotText ? ` (${gotText})` : ''}${tail}`, tone: 'ok', kingdomId: kId, ownerOnly: true });
  ctx.emit(EVENTS.QUEST, { kingdomId: kId, questId: def.id, kind: 'done' });
  if (next) ctx.emit(EVENTS.QUEST, { kingdomId: kId, questId: next.id, kind: 'start' });
}

/** ตรวจภารกิจของเมืองเดียว (ระบบเรียกทุก QUEST_CHECK_MINUTES นาที) */
export function checkQuest(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  if (!k || !isPlayerControlled(k)) return;
  const f = factsOf(ctx, kId);
  if (!isBox(k.quest)) {
    k.quest = createQuestBox(ctx, kId, f);
    if (k.quest.active) ctx.emit(EVENTS.QUEST, { kingdomId: kId, questId: k.quest.active, kind: 'start' });
    return;
  }
  const box = k.quest;
  if (!Array.isArray(box.done)) box.done = [];
  if (!isBox(box.base)) box.base = baseOf(f);
  if (!isBox(box.streak)) box.streak = {};
  if (box.active && !QUEST_BY_ID.has(box.active)) box.active = nextQuestId(box.done);
  const def = box.active ? QUEST_BY_ID.get(box.active) : null;
  if (!def) {
    delete box.progress;
    return;
  }
  const cur = measure(def, f, k, box.base);
  box.progress = { cur, max: def.max };
  if (cur >= def.max) complete(ctx, kId, def, f);
}

export const questsSystem = {
  id: 'quests',
  // เริ่มระบบให้เมืองผู้เล่นที่ยังไม่มีกล่องภารกิจ (เกมใหม่/เซฟก่อน v7) — กล่องที่มีอยู่แล้วไม่แตะ (ผลหลังโหลดตรงกับเล่นต่อเนื่อง)
  onReset(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms)) {
      const k = ctx.state.kingdoms[kId];
      if (isPlayerControlled(k) && !isBox(k.quest)) checkQuest(ctx, kId);
    }
  },
  onTick(ctx) {
    if (ctx.minutes % QUEST_CHECK_MINUTES !== 0) return;
    for (const kId of Object.keys(ctx.state.kingdoms)) checkQuest(ctx, kId);
  },
};

export const questsCommands = {};

// ---------------------------------------------------------------------------
// อ่านอย่างเดียวสำหรับ UI (pure: อ่านจาก state เท่านั้น ไม่ต้องใช้ world)
// ---------------------------------------------------------------------------
/**
 * ภารกิจที่ทำอยู่ของเมือง
 * @returns {{ id, icon, title, desc, progress: { cur, max }, unit, reward, rewardText, goto: { cat, tab } | null, step, total, doneCount } | null}
 *   goto = หมวด/แท็บสำหรับปุ่ม "พาไปทำ" → openCategory(goto.cat, goto.tab)
 *   null = เมืองนี้ไม่มีภารกิจ (เมือง AI) หรือทำครบแล้ว (ดู questList)
 */
export function questView(state, kingdomId) {
  const box = state?.kingdoms?.[kingdomId]?.quest;
  if (!isBox(box) || !box.active) return null;
  const def = QUEST_BY_ID.get(box.active);
  if (!def) return null;
  const cur = Math.min(def.max, Math.max(0, Math.round(num(box.progress?.cur))));
  return {
    id: def.id,
    icon: def.icon,
    title: def.title,
    desc: def.desc,
    progress: { cur, max: def.max },
    unit: def.unit || '',
    reward: { ...def.reward },
    rewardText: rewardText(def.reward),
    goto: gotoOf(def),
    step: QUEST_IDS.indexOf(def.id) + 1,
    total: QUEST_IDS.length,
    doneCount: Array.isArray(box.done) ? box.done.length : 0,
  };
}

/**
 * ภารกิจทั้งหมดพร้อมสถานะ (แผงรายการภารกิจ) — [] ถ้าเมืองนี้ไม่มีภารกิจ
 * @returns {Array<{ id, icon, title, desc, rewardText, goto: { cat, tab } | null, status: 'done'|'active'|'locked' }>}
 */
export function questList(state, kingdomId) {
  const box = state?.kingdoms?.[kingdomId]?.quest;
  if (!isBox(box)) return [];
  const done = new Set(Array.isArray(box.done) ? box.done : []);
  return QUESTS.map((q) => ({
    id: q.id,
    icon: q.icon,
    title: q.title,
    desc: q.desc,
    rewardText: rewardText(q.reward),
    goto: gotoOf(q),
    status: done.has(q.id) ? 'done' : q.id === box.active ? 'active' : 'locked',
  }));
}
