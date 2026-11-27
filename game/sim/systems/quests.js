// ผู้ดูแล: ผู้ช่วย2 — ระบบภารกิจ (docs/ENGINE.md §19) | รายการ/ข้อความ/รางวัล: game/config/quests.js
// เฉพาะเมืองที่ผู้เล่นคุม (ai.mode !== 'auto' ผ่าน isPlayerControlled) — เมือง AI ไม่มีภารกิจ
//
// kingdom.quest = { active: id|null, done: [id], base: { houses, tiles }, streak: {}, progress?: { cur, max }, timed?: { [id]: { cur, max } } }
//   active   ภารกิจสายหลักที่ทำอยู่ (ทำทีละข้อตามลำดับ MAIN_QUEST_IDS) null = สายหลักครบแล้ว
//   done     ข้อที่สำเร็จแล้วทั้งสายหลักและข้อรอเวลา
//   base     ค่าตอนเริ่มภารกิจสายหลักข้อนั้น (ข้อแบบ relative นับจากตรงนี้)
//   streak   นาทีเกมที่เงื่อนไขของข้อแบบต่อเนื่องเป็นจริงติดกัน (เช่น happy) — ทางชนะรอบ C ใช้ที่เดียวกันได้
//   progress ความคืบหน้าข้อสายหลักที่นับล่าสุด | timed = ความคืบหน้าข้อรอเวลาที่ยังไม่สำเร็จ
//   (UI อ่านผ่าน questView/questList จาก state ได้ทันที ไม่ต้องใช้ world)
// เริ่มระบบให้เมือง (เกมใหม่ / เซฟเก่า / เมืองเพิ่งเปลี่ยนเป็นผู้เล่นคุม): ข้อที่ทำสำเร็จอยู่แล้วนับว่าผ่าน
//   โดยไม่ให้รางวัลย้อนหลัง (ยกเว้นข้อ relative/ต่อเนื่องที่ต้องทำใหม่) แล้วเริ่มข้อแรกที่ยังไม่ผ่าน
// ตรวจทุก QUEST_CHECK_MINUTES นาทีเกม สำเร็จได้ครั้งละ 1 ข้อต่อรอบตรวจ (toast ไม่ท่วมจอ) — สายหลักก่อน แล้วค่อยข้อรอเวลา
// ไม่ใช้ rng / เวลาจริง → ผลเหมือนเดิมหลังเซฟ/โหลดกลางทาง
import { BUILDING_BLUEPRINTS, RESOURCE_LABELS } from '@/game/config/buildings';
import { QUESTS, QUEST_BY_ID, QUEST_GOTO, QUEST_IDS, TIMED_QUEST_IDS, nextQuestId } from '@/game/config/quests';
import { dayNumber } from '@/game/core/clock';
import { onAfterCommand } from '@/game/commands';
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
 * @returns {{ houses, upgradedHouses, level3Houses, level4Houses, count: Record<string, number>, tiles, pop, professionals, maxRank,
 *   skilledCount, food, techs, happiness, guildExp, crystals, hungryDays, day }}
 */
export function factsOf(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const count = {};
  let houses = 0;
  let upgradedHouses = 0;
  let level3Houses = 0;
  let level4Houses = 0;
  for (const b of kingdomBuildings(ctx.world, kId)) {
    count[b.type] = (count[b.type] ?? 0) + 1;
    if (HOUSING_TYPES.has(b.type)) {
      houses++;
      const lv = houseLevel(b);
      if (lv >= 2) upgradedHouses++;
      if (lv >= 3) level3Houses++;
      if (lv >= 4) level4Houses++;
    }
  }
  let pop = 0;
  let professionals = 0;
  let maxRank = 0;
  let skilledCount = 0; // มืออาชีพระดับชำนาญการ (ขั้น 2) ขึ้นไป
  for (const a of ctx.world?.agents ?? []) {
    if (a.kingdom !== kId) continue;
    pop++;
    if (a.profession && a.profession !== 'villager') {
      professionals++;
      maxRank = Math.max(maxRank, num(a.rank) || 1);
      if (num(a.rank) >= 2) skilledCount++;
    }
  }
  const crystals = isBox(k.crystals) ? num(k.crystals.small) + num(k.crystals.medium) + num(k.crystals.rare) : 0;
  return {
    houses,
    upgradedHouses,
    level3Houses,
    level4Houses,
    count,
    tiles: territoryCount(ctx.world, kId),
    pop,
    professionals,
    maxRank,
    skilledCount,
    food: num(k.resources?.food),
    techs: Array.isArray(k.techs) ? k.techs.length : 0,
    happiness: num(k.happiness),
    guildExp: num(k.guildExp),
    crystals,
    hungryDays: num(k.econ?.hungryDays),
    day: dayNumber(ctx.minutes),
  };
}

/** ค่าตอนเริ่มข้อ (ข้อ relative เทียบกับตรงนี้) + acts = คำสั่งตาม actions ที่ผู้เล่นสั่งระหว่างทำข้อนั้น */
const baseOf = (f) => ({ houses: f.houses, tiles: f.tiles, upgraded: f.upgradedHouses, acts: 0 });
/** หมวด/แท็บที่ต้องเปิดไปทำ { cat, tab } (สำเนา) หรือ null — มี f (questView ได้ world) ใช้ uiWhen ตามสภาพเมือง */
function gotoOf(def, f = null, k = null) {
  const key = (f && def.uiWhen?.(f, k)) || def.ui;
  return QUEST_GOTO[key] ? { ...QUEST_GOTO[key] } : null;
}

function measure(def, f, k, box) {
  const v = Number(def.measure(f, k, box?.base, box?.streak ?? {}));
  return Number.isFinite(v) ? Math.min(def.max, Math.max(0, Math.floor(v))) : 0;
}

/** ข้อแบบต่อเนื่อง: บวกนาทีเมื่อเงื่อนไขจริง เป็นเท็จ = เริ่มใหม่ */
function tickStreak(def, f, k, box) {
  if (!def.streak) return;
  const key = def.streak.key;
  box.streak[key] = def.streak.test(f, k) ? num(box.streak[key]) + QUEST_CHECK_MINUTES : 0;
}

/** ข้อความรางวัล เช่น "ไม้ 20 • หิน 10 • ความสุข +5" (จำนวนเต็ม ENGINE.md §16) */
export function rewardText(reward) {
  const parts = [];
  for (const key of RESOURCE_KEYS) if (num(reward?.[key]) > 0) parts.push(`${RESOURCE_LABELS[key]} ${Math.round(reward[key])}`);
  if (num(reward?.happiness) > 0) parts.push(`ความสุข +${Math.round(reward.happiness)}`);
  return parts.join(' • ');
}

/** ความคืบหน้าของข้อสายหลัก + ข้อรอเวลาที่ยังไม่สำเร็จ (ไม่ขยับ streak) */
function setProgress(box, f, k) {
  const def = box.active ? QUEST_BY_ID.get(box.active) : null;
  if (def) box.progress = { cur: measure(def, f, k, box), max: def.max };
  else delete box.progress;
  const done = new Set(box.done);
  box.timed = {};
  for (const id of TIMED_QUEST_IDS) {
    if (done.has(id)) continue;
    const t = QUEST_BY_ID.get(id);
    box.timed[id] = { cur: measure(t, f, k, box), max: t.max };
  }
}

/** เริ่มระบบภารกิจให้เมือง: ข้อที่ทำได้อยู่แล้วนับว่าผ่าน (ไม่ให้รางวัล) แล้วเริ่มข้อแรกที่ยังไม่ผ่าน */
function createQuestBox(ctx, kId, f) {
  const k = ctx.state.kingdoms[kId];
  const box = { active: null, done: [], base: baseOf(f), streak: {} };
  box.done = QUESTS.filter((q) => !q.relative && !q.streak && measure(q, f, k, box) >= q.max).map((q) => q.id);
  box.active = nextQuestId(box.done);
  setProgress(box, f, k);
  return box;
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
  if (def.streak) delete box.streak[def.streak.key];
  const got = giveReward(ctx, kId, def.reward);
  const startsNext = !def.timed;
  if (startsNext) {
    box.active = nextQuestId(box.done);
    box.base = baseOf(f);
  }
  setProgress(box, f, k);

  const gotText = rewardText(got);
  const next = startsNext && box.active ? QUEST_BY_ID.get(box.active) : null;
  const allDone = box.done.length >= QUEST_IDS.length && QUEST_IDS.every((id) => box.done.includes(id));
  pushKingdomLog(`📜 [${k.name}] ภารกิจสำเร็จ: ${def.icon} ${def.title}${gotText ? ` — ได้รับ ${gotText}` : ''}`, kId);
  if (allDone) pushKingdomLog(`🎉 [${k.name}] ทำภารกิจครบทั้ง ${QUEST_IDS.length} ข้อแล้ว`, kId);
  const tail = allDone ? ' • ทำภารกิจครบแล้ว!' : next ? ` • ต่อไป: ${next.icon} ${next.title}` : '';
  ctx.emit(EVENTS.TOAST, { message: `✅ ภารกิจสำเร็จ: ${def.icon} ${def.title}${gotText ? ` (${gotText})` : ''}${tail}`, tone: 'ok', kingdomId: kId, ownerOnly: true });
  ctx.emit(EVENTS.QUEST, { kingdomId: kId, questId: def.id, kind: 'done' });
  if (next) ctx.emit(EVENTS.QUEST, { kingdomId: kId, questId: next.id, kind: 'start' });
}

/**
 * ตรวจภารกิจของเมืองเดียว (ระบบเรียกทุก QUEST_CHECK_MINUTES นาที)
 * @param {{ tick?: boolean }} [options] tick = false: ตรวจนอกรอบเวลา (หลังคำสั่งผู้เล่น) ไม่บวกเวลาให้ข้อแบบต่อเนื่อง
 */
export function checkQuest(ctx, kId, { tick = true } = {}) {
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
  // active ต้องเป็นข้อสายหลักที่ยังไม่ทำ (id เลิกใช้/ข้อรอเวลา/ทำแล้ว → ข้อถัดไป)
  if (box.active && (!QUEST_BY_ID.has(box.active) || QUEST_BY_ID.get(box.active).timed || box.done.includes(box.active))) {
    box.active = nextQuestId(box.done);
  }
  const done = new Set(box.done);

  // สายหลัก
  let completed = false;
  const def = box.active ? QUEST_BY_ID.get(box.active) : null;
  if (def) {
    if (tick) tickStreak(def, f, k, box);
    if (measure(def, f, k, box) >= def.max) {
      complete(ctx, kId, def, f);
      completed = true;
    }
  }
  // ข้อรอเวลา (คู่ขนาน) — รอบนี้สายหลักสำเร็จแล้ว เก็บไว้สำเร็จรอบถัดไป
  for (const id of TIMED_QUEST_IDS) {
    if (done.has(id)) continue;
    const t = QUEST_BY_ID.get(id);
    if (tick) tickStreak(t, f, k, box);
    if (!completed && measure(t, f, k, box) >= t.max) {
      complete(ctx, kId, t, f);
      completed = true;
    }
  }
  setProgress(box, f, k);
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

/**
 * ตรวจภารกิจทันทีหลังคำสั่งของผู้เล่นสำเร็จ (เกมหยุดอยู่ก็สำเร็จได้เลย — playtest: ผนวกที่ดินแล้วภารกิจไม่ขยับ)
 * เรียกจาก executeCommand (game/commands/index.js) เมื่อ ok && !dryRun && source เป็น 'player' หรือ 'advice' — (ctx, type, result)
 * ไม่บวกเวลาให้ข้อแบบต่อเนื่อง | ผลขึ้นกับลำดับคำสั่งเท่านั้น (เซิร์ฟเวอร์ทำแบบเดียวกัน) → deterministic
 */
export function afterPlayerCommand(ctx, type, result) {
  const kId = ctx?.kingdomId;
  const k = ctx?.state?.kingdoms?.[kId];
  if (!k || ctx.dryRun) return;
  // ข้อที่ต้องลงมือเอง (actions): นับคำสั่งนี้ถ้าตรงกับข้อที่ทำอยู่
  const box = k.quest;
  const def = isBox(box) && box.active ? QUEST_BY_ID.get(box.active) : null;
  if (def?.actions?.includes(type) && (def.actionOk ? def.actionOk(type, result) : true) && isPlayerControlled(k)) {
    if (!isBox(box.base)) box.base = {};
    box.base.acts = num(box.base.acts) + 1;
  }
  checkQuest(ctx, kId, { tick: false });
}
// ลงทะเบียนครั้งเดียวตอนโหลดโมดูล (onAfterCommand ไม่เพิ่มซ้ำ) — executeCommand เรียกหลังคำสั่ง ok ของผู้เล่น/คำแนะนำ
onAfterCommand(afterPlayerCommand);

// ---------------------------------------------------------------------------
// อ่านอย่างเดียวสำหรับ UI (pure: ไม่แก้ state/world) — ส่ง world มาด้วย = ความคืบหน้าสด + เงื่อนไขทีละบรรทัด
// ---------------------------------------------------------------------------
function cardOf(def, prog) {
  const cur = Math.min(def.max, Math.max(0, Math.round(num(prog?.cur))));
  return { id: def.id, icon: def.icon, title: def.title, progress: { cur, max: def.max }, unit: def.unit || '' };
}

/** เงื่อนไขย่อยพร้อมข้อความไทย: { label, cur, max?, need?, ok, text } — text เช่น "ประชากร 9/12", "การปันส่วนอาหาร: ประหยัด → ต้อง ปกติ หรือ อิ่มหนำ" */
function checksOf(def, f, k, box) {
  if (!f || typeof def.checks !== 'function') return [];
  return def.checks(f, k, box).map((c) => {
    const text = c.max !== undefined
      ? `${c.label} ${c.cur}/${c.max}`
      : c.ok || c.need === undefined ? `${c.label}: ${c.cur}` : `${c.label}: ${c.cur} → ต้อง ${c.need}`;
    return { ...c, ok: Boolean(c.ok), text };
  });
}

/** ข้อเท็จจริงสดจาก state + world (อ่านอย่างเดียว) — null ถ้าไม่มี world */
function liveFacts(state, kingdomId, world) {
  if (!world?.grid?.length) return null;
  return factsOf({ state, world, minutes: num(state.minutes) }, kingdomId);
}

/**
 * เป้าหมายหลักของเมือง (การ์ด "เป้าหมาย") + ข้อรอเวลาเป็นบรรทัดเล็ก
 * @returns {{ id, icon, title, desc, progress: { cur, max }, unit, reward, rewardText, goto: { cat, tab } | null, timed: boolean,
 *   side: Array<{ id, icon, title, progress: { cur, max }, unit }>, step, total, doneCount } | null}
 *   - ปกติ = ข้อสายหลักที่ทำอยู่ และ side = ข้อรอเวลาที่ยังไม่สำเร็จ (เช่น "❄️ ผ่านฤดูหนาวแรก 12/28 วัน")
 *   - สายหลักครบแล้วแต่ข้อรอเวลายังเหลือ = ข้อรอเวลาข้อแรกขึ้นเป็นเป้าหมายหลัก (timed: true) side = ที่เหลือ
 *   - goto = หมวด/แท็บสำหรับปุ่ม "พาไปทำ" → openCategory(goto.cat, goto.tab) (null = ไม่มีปุ่ม)
 *   - step = ข้อที่ (doneCount + 1) จาก total = จำนวนภารกิจทั้งหมด
 *   - checks = เงื่อนไขย่อยทีละบรรทัด [{ label, cur, max?, need?, ok, text }] (มีเฉพาะข้อหลายเงื่อนไข และต้องส่ง world)
 *   null = เมืองนี้ไม่มีภารกิจ (เมือง AI) หรือทำครบทุกข้อแล้ว (ดู questList)
 * @param {object} state gameState
 * @param {string} kingdomId
 * @param {{ grid: any[], agents: any[] } | null} [world] โลกปัจจุบัน (isoWorld) — มี = นับความคืบหน้าสดทุกครั้งที่เรียก
 *   (เกมหยุดอยู่ก็เห็นผลทันที) | ไม่มี = ใช้ค่าที่ระบบนับไว้ล่าสุด (ทุก 10 นาทีเกม/หลังคำสั่ง)
 */
export function questView(state, kingdomId, world = null) {
  const k = state?.kingdoms?.[kingdomId];
  const box = k?.quest;
  if (!isBox(box)) return null;
  const done = new Set(Array.isArray(box.done) ? box.done : []);
  const timedLeft = TIMED_QUEST_IDS.filter((id) => !done.has(id));
  const mainDef = box.active && !done.has(box.active) ? QUEST_BY_ID.get(box.active) : null;
  const def = mainDef && !mainDef.timed ? mainDef : timedLeft.length ? QUEST_BY_ID.get(timedLeft[0]) : null;
  if (!def) return null;
  const f = liveFacts(state, kingdomId, world);
  const progOf = (d) => (f ? { cur: measure(d, f, k, box) } : d.timed ? box.timed?.[d.id] : box.progress);
  const side = timedLeft.filter((id) => id !== def.id).map((id) => cardOf(QUEST_BY_ID.get(id), progOf(QUEST_BY_ID.get(id))));
  const doneCount = QUEST_IDS.filter((id) => done.has(id)).length;
  return {
    ...cardOf(def, progOf(def)),
    desc: def.desc,
    reward: { ...def.reward },
    rewardText: rewardText(def.reward),
    goto: gotoOf(def, f, k),
    timed: Boolean(def.timed),
    checks: checksOf(def, f, k, box),
    side,
    step: Math.min(QUEST_IDS.length, doneCount + 1),
    total: QUEST_IDS.length,
    doneCount,
  };
}

/**
 * ภารกิจทั้งหมดพร้อมสถานะ (แผงรายการภารกิจ) — [] ถ้าเมืองนี้ไม่มีภารกิจ
 * ข้อรอเวลาที่ยังไม่สำเร็จมีสถานะ 'active' เสมอ (นับคู่ขนาน)
 * @returns {Array<{ id, icon, title, desc, rewardText, goto: { cat, tab } | null, timed: boolean, status: 'done'|'active'|'locked' }>}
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
    timed: Boolean(q.timed),
    status: done.has(q.id) ? 'done' : q.timed || q.id === box.active ? 'active' : 'locked',
  }));
}
