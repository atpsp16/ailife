// ผู้ดูแล: ผู้ช้วย6 — สมอง AI ในเครื่อง (utility AI ตามบุคลิก) ไม่เรียก LLM/เครือข่ายใดๆ
// รอบคิด (ENGINE.md §9): onHour → เมืองที่ AI ทำงาน (ai.mode auto/advisor) และถึง ai.nextThinkAt จะคิด แล้วตั้งรอบถัดไป (+ สุ่มเลื่อนเล็กน้อย)
// การตัดสินใจ: รับรู้ (perception) → ความต้องการ (needs) → ทางเลือก (options) → utility → ตรวจ canExecute → executeCommand
// โหมดที่ปรึกษา (§19): ทำเองเฉพาะงานจุกจิก ส่วนเรื่องใหญ่เก็บเป็นคำแนะนำ ai.memory.advice ≤ maxAdvice ให้ผู้เล่นตอบด้วย respondAdvice
// ทุกอย่างทำงานแบบ sync และสุ่มผ่าน ctx.rng เท่านั้น จึงเล่นซ้ำได้และผลไม่ข้ามโลก
// kingdom.ai = { mode, manual{}, nextThinkAt, memory: { recent[], cooldowns{}, policy{}, plan, mood, topic, landBlockedAt, advice[], ... } }
import { aiConfig, gameState } from '@/game/core/state';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { AI_MODES } from '@/game/core/defaults';
import { EVENTS } from '@/game/core/events';
import { nextId } from '@/game/core/ids';
import { pushAiLog, pushChat, pushKingdomLog } from '@/game/core/logs';
import { RESOURCE_KEYS } from '@/game/config/buildings';
import { QUEST_BY_ID } from '@/game/config/quests';
import { canExecute, executeCommand } from '@/game/commands';
import { aiModeOf, isAutoAi, manualOf } from '@/game/ai/mode';
import { simulation } from '@/game/sim/Simulation';
import * as dialogue from '@/game/ai/dialogue';
import { composeThought, replyToMessage, replyToTopic } from '@/game/ai/dialogue';
import { addGrudge, adjustRelation, cooldownLeft, ledgerOf, setCooldown } from '@/game/sim/systems/diplomacy';
import { difficultyKnobs, perceive, daysToWinter } from '@/game/ai/perception';
import { manageWars } from '@/game/ai/war';
import { victoryShare, worldLeader } from '@/game/ai/negotiation';
import { VICTORY_KINDS } from '@/game/config/victory';
import { computeNeeds, needReason } from '@/game/ai/needs';
import { generateOptions, questBuildOption, questGiftOption } from '@/game/ai/options';
import { questMarketOption } from '@/game/ai/market';
import { policyActions } from '@/game/ai/policy';
import { actionBias, getPersonality, needWeight } from '@/game/ai/personalities';
import { dialogueContext, speak } from '@/game/ai/speech';
import { foodDays } from '@/game/ai/economyView';
import { canAfford, formatCost, missingResources } from '@/game/sim/systems/economy';
import { chebyshev, townHallOf } from '@/game/sim/world/grid';

const round3 = (v) => Math.round(v * 1000) / 1000;
export const PLAYER_STATUS = '🧑 ผู้เล่นควบคุม';
export const HANDOVER_STATUS = '🤖 AI รับช่วงดูแลเมือง';
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// หัวข้อที่ผู้เล่นโยนมา → tag ของทางเลือกที่ได้รับผล
const TOPIC_TAGS = {
  trade: 'trade', war: 'war', peace: 'peace', food: 'food', land: 'land', festival: 'festival', happiness: 'festival',
  health: 'health', monster: 'monster', season: 'food', education: 'education', economy: 'gold', building: 'build',
};

// ============================================================================
// กล่องข้อมูล ai
// ============================================================================

/** สร้าง/ซ่อมกล่อง kingdom.ai (เรียกซ้ำได้ ปลอดภัยกับเซฟเก่า) */
export function ensureAi(kingdom) {
  if (!kingdom.ai || typeof kingdom.ai !== 'object') kingdom.ai = {};
  const ai = kingdom.ai;
  // §19: mode แทน enabled (เซฟเก่า: enabled false → off) | manual แทน manualPolicy (เซฟเก่า: manualPolicy = ภาษี + ปันส่วน)
  if (!AI_MODES.includes(ai.mode)) ai.mode = aiModeOf(kingdom);
  if (!ai.manual || typeof ai.manual !== 'object' || Array.isArray(ai.manual)) ai.manual = manualOf(kingdom);
  if (typeof ai.nextThinkAt !== 'number' || !Number.isFinite(ai.nextThinkAt)) ai.nextThinkAt = 0;
  if (!ai.memory || typeof ai.memory !== 'object') ai.memory = {};
  const m = ai.memory;
  if (!Array.isArray(m.recent)) m.recent = [];
  if (!m.cooldowns || typeof m.cooldowns !== 'object') m.cooldowns = {};
  if (!m.policy || typeof m.policy !== 'object') m.policy = {};
  if (typeof m.mood !== 'number' || !Number.isFinite(m.mood)) m.mood = 0;
  if (!Array.isArray(m.advice)) m.advice = [];
  else if (m.advice.some((a) => !isAdvice(a))) m.advice = m.advice.filter(isAdvice);
  return ai;
}

const isAdvice = (a) => Boolean(a) && typeof a === 'object' && typeof a.id === 'string' && typeof a.key === 'string' && typeof a.command === 'string'
  && Boolean(a.params) && typeof a.params === 'object';

const intervalMinutes = () => Math.max(60, Math.round(num(aiConfig?.decisionInterval || 0.5) * MINUTES_PER_DAY));

/** ตั้งรอบคิดถัดไป (สุ่มเลื่อน ± jitter) */
function schedule(ctx, kId) {
  const J = ctx.balance.ai.think.jitterMinutes;
  const k = ctx.state.kingdoms[kId];
  // ระดับความยาก (§21): เมือง AI คู่แข่งคิดถี่/ห่างขึ้นตาม intervalMult (ที่ปรึกษาของผู้เล่นใช้ normal)
  const mult = num(difficultyKnobs(ctx, k).intervalMult) || 1;
  k.ai.nextThinkAt = ctx.minutes + Math.max(60, Math.round(intervalMinutes() * mult) + ctx.rng.int(-J, J));
}

// ============================================================================
// ให้คะแนนทางเลือก
// ============================================================================

function costPenalty(ctx, s, cost) {
  if (!cost) return 0;
  const V = ctx.balance.diplomacy.resourceValue;
  let value = 0;
  let wealth = 1;
  for (const [key, v] of Object.entries(cost)) value += num(v) * (V[key] ?? 1);
  for (const [key, v] of Object.entries(s.res)) wealth += num(v) * (V[key] ?? 1);
  return ctx.balance.ai.reference.costWeight * Math.min(1, value / wealth);
}

function scoreOption(ctx, s, needs, opt, mem, { noise = true } = {}) {
  const T = ctx.balance.ai.think;
  const p = s.personality;
  let u = num(opt.base);
  const drivers = [];
  for (const [need, c] of Object.entries(opt.contrib)) {
    const v = (needs[need] ?? 0) * c * needWeight(p, need);
    if (v > 0) {
      u += v;
      drivers.push([need, v]);
    }
  }
  u *= actionBias(p, opt.type) * (opt.scale ?? 1);
  u *= 1 - costPenalty(ctx, s, opt.cost);
  const topic = mem.topic;
  if (topic && topic.until > ctx.minutes && opt.tags?.includes(TOPIC_TAGS[topic.kind])) u *= 1 + T.topicInfluence * num(topic.sentiment);
  // ไล่ทางชนะตามบุคลิก (§21): ทางของเราคืบหน้าแล้ว → ทางเลือกที่ตรงทางได้คะแนนเพิ่ม (เมือง AI เท่านั้น)
  const V = ctx.balance.ai.victory;
  const vk = s.victory;
  if (V && vk && s.mode === 'auto' && vk.share >= V.pushFrom && opt.tags?.some((t) => V.tags[vk.kind]?.includes(t))) u *= 1 + V.pushBonus * vk.share;
  if (mem.plan && mem.plan.key === opt.key && mem.plan.until > ctx.minutes) u += T.commitmentBonus;
  const since = ctx.minutes - T.repeatWindowDays * MINUTES_PER_DAY;
  u -= T.repeatPenalty * mem.recent.filter((r) => r.key === opt.key && r.minutes >= since).length;
  if (noise) u += ctx.rng.float(0, T.noise * (num(s.noiseMult) || 1)); // ระดับความยากง่าย = สุ่มมากขึ้น (ตัดสินใจพลาดบ้าง)
  drivers.sort((a, b) => b[1] - a[1]);
  return { utility: round3(u), drivers };
}

/**
 * อธิบายว่า AI ของเมืองนี้มองเห็นอะไรและให้คะแนนทางเลือกเท่าไร (อ่านอย่างเดียว ไม่สุ่ม ไม่ตรวจ canExecute)
 * ใช้กับ UI "ทำไม AI ทำแบบนี้" และการปรับสมดุล
 */
export function explainOptions(kingdomId, limit = 10) {
  const ctx = { ...simulation.context(), dryRun: true };
  const k = gameState.kingdoms[kingdomId];
  if (!k || !ctx.world) return null;
  const mem = { recent: [], cooldowns: {}, policy: {}, ...(k.ai?.memory || {}) };
  const s = perceive(ctx, kingdomId);
  const needs = computeNeeds(ctx, s);
  const options = generateOptions(ctx, s, needs)
    .filter((opt) => !(mem.cooldowns[opt.key] > ctx.minutes))
    .map((opt) => ({ key: opt.key, label: opt.label, ...scoreOption(ctx, s, needs, opt, mem, { noise: false }) }))
    .sort((a, b) => b.utility - a.utility)
    .slice(0, limit);
  return { needs, options };
}

/** ลอง params ทุกแบบของทางเลือกจนกว่า canExecute ผ่าน */
function findFeasible(kId, opt) {
  let last = null;
  for (const params of opt.variants ?? [opt.params]) {
    const check = canExecute(kId, opt.type, params);
    if (check.ok) return { params, check };
    last = check;
  }
  return { fail: last };
}

function resolveSlots(slots, params, check) {
  return typeof slots === 'function' ? slots(params, check) : { ...(slots || {}) };
}

// ============================================================================
// การคิดของเมืองหนึ่ง
// ============================================================================

function remember(ctx, mem, opt) {
  const T = ctx.balance.ai.think;
  mem.recent.unshift({ key: opt.key, type: opt.type, minutes: ctx.minutes });
  if (mem.recent.length > T.recentSize) mem.recent.length = T.recentSize;
  const days = opt.cooldownDays ?? ctx.balance.ai.cooldownDays[opt.type]; // ทางเลือกกำหนดเองได้ (เช่น ลัทธิทหารเว้นเมืองเดิมนานขึ้น)
  if (days > 0) mem.cooldowns[opt.key] = ctx.minutes + Math.round(days * MINUTES_PER_DAY);
  if (mem.plan?.key === opt.key) mem.plan = null;
}

function pruneMemory(ctx, mem) {
  for (const [key, until] of Object.entries(mem.cooldowns)) if (!(until > ctx.minutes)) delete mem.cooldowns[key];
  if (mem.plan && !(mem.plan.until > ctx.minutes)) mem.plan = null;
  if (mem.topic && !(mem.topic.until > ctx.minutes)) mem.topic = null;
}

/** นโยบายประจำ | advise (โหมดที่ปรึกษา) = เรื่องที่ไม่ใช่งานจุกจิก (ภาษี/ปันส่วนปกติ) ใส่ลงรายการคำแนะนำแทนการลงมือ */
function runPolicy(ctx, kId, s, needs, k, mem, advise = null) {
  const done = [];
  for (const act of policyActions(ctx, s, needs, k, mem, { advisor: Boolean(advise) })) {
    if (advise && mem.cooldowns[act.adviceKey] > ctx.minutes) continue; // ผู้เล่นเพิ่งไม่รับเรื่องนี้
    const check = canExecute(kId, act.type, act.params);
    if (!check.ok) continue;
    if (advise && !act.chore) {
      advise.push({ policy: act, utility: ctx.balance.ai.advisor.policyUtility, params: act.params, check });
      continue;
    }
    const res = executeCommand(kId, act.type, act.params, { source: 'ai' });
    if (!res.ok) continue;
    Object.assign(mem.policy, act.memo);
    done.push(act);
  }
  return done;
}

/** ส่วนที่ยังขาดมากที่สุดของต้นทุน (ใช้ตั้งจุดเน้นแรงงานตอนเก็บของรอสร้าง) */
function mostLacking(ctx, k, cost) {
  const V = ctx.balance.diplomacy.resourceValue;
  let best = null;
  let bestValue = 0;
  for (const [key, v] of Object.entries(missingResources(k, cost))) {
    const value = v * (V[key] ?? 1);
    if (value > bestValue) { best = key; bestValue = value; }
  }
  return best;
}

/**
 * ให้เมือง kId คิดหนึ่งรอบ (ctx ต้องไม่ใช่ dryRun) คืนสรุปการตัดสินใจ
 * @returns {{ kingdomId, actions: string[], thought: string, utility?: number }|null}
 */
export function thinkFor(baseCtx, kId) {
  const ctx = { ...baseCtx, dryRun: false, source: 'ai' };
  const k = ctx.state.kingdoms[kId];
  if (!k || !ctx.world) return null;
  const ai = ensureAi(k);
  const mode = aiModeOf(k);
  if (mode === 'off') return null;
  const advisor = mode === 'advisor';
  const mem = ai.memory;
  const T = ctx.balance.ai.think;
  const A = ctx.balance.ai.advisor;
  pruneMemory(ctx, mem);
  if (advisor) mem.plan = null; // ที่ปรึกษาไม่เก็บของรอแผนของตัวเอง (ผู้เล่นเป็นคนเลือกว่าจะสร้างอะไร)

  let s = perceive(ctx, kId);
  let needs = computeNeeds(ctx, s);
  const diff = difficultyKnobs(ctx, k);
  s.noiseMult = diff.noiseMult;
  const maxActions = Math.max(1, T.maxActionsPerThink + num(diff.extraActions)); // ระดับความยาก (§21)

  // 1) นโยบายประจำ (ภาษี/ปันส่วน/แรงงาน/ล่ามอน) | ที่ปรึกษา: ภาษี/ปันส่วนปกติ → คำแนะนำ
  const candidates = []; // คำแนะนำรอบนี้ (โหมดที่ปรึกษา) เรียงตาม utility
  const policyDone = runPolicy(ctx, kId, s, needs, k, mem, advisor ? candidates : null);
  const policyAdvice = candidates.length; // คำแนะนำภาษี/ปันส่วน ไม่กินโควตาเรื่องใหญ่ (คัดรวมกันตาม utility ทีหลัง)
  let waiting = 0; // คำแนะนำที่ยังจ่ายไม่ไหว (≤ advisor.maxWaiting)
  let questFound = false; // ได้เรื่องของภารกิจแล้ว

  // 2) ทางเลือกหลัก
  const scored = [];
  const options = generateOptions(ctx, s, needs);
  const quest = advisor ? questFocus(ctx, k) : null; // ภารกิจของเมืองผู้เล่น → ดันเรื่องที่ตรงกับภารกิจ
  if (quest) options.push(...questExtraOptions(ctx, s, quest, options));
  for (const opt of options) {
    if (mem.cooldowns[opt.key] > ctx.minutes) continue;
    const { utility, drivers } = scoreOption(ctx, s, needs, opt, mem);
    const forQuest = quest ? quest.questOf(opt.key) : null;
    scored.push({ opt, utility: forQuest ? round3(utility + questBonusOf(A, forQuest)) : utility, drivers, quest: forQuest });
  }
  scored.sort((a, b) => b.utility - a.utility || (a.opt.key < b.opt.key ? -1 : a.opt.key > b.opt.key ? 1 : 0));
  if (quest) {
    for (const c of candidates) {
      const forQuest = c.policy ? quest.questOf(c.policy.adviceKey) : null;
      if (forQuest) Object.assign(c, { utility: round3(c.utility + questBonusOf(A, forQuest)), quest: forQuest });
    }
  }
  // ราคาของเรื่องภารกิจหลักที่คุ้มที่สุด (เช่น วิจัยแรก = ทอง 20) → เรื่องอื่นห้ามใช้ของจนต่ำกว่านี้ (เสนอในโหมดที่ปรึกษาเท่านั้น)
  const questReserve = advisor ? (scored.find((x) => x.quest?.main && x.opt.cost && Object.keys(x.opt.cost).length)?.opt.cost ?? null) : null;

  const done = [];
  const usedAgents = new Set();
  let saving = null;
  for (const item of scored) {
    if (item.utility < T.minUtility) break;
    if (advisor) {
      // ที่ปรึกษา: งานจุกจิกลงมือเอง (≤ maxActionsPerThink) | เรื่องใหญ่ที่ทำได้ตอนนี้ → คำแนะนำ (≤ maxAdvice)
      const chore = isChore(ctx, item.opt, s, needs);
      const bigCount = candidates.length - policyAdvice;
      // รายการเต็มแล้วยังหาต่อเฉพาะเรื่องของภารกิจ (กันที่ไว้ questSlots ช่องใน refreshAdvice)
      const bigFull = bigCount >= A.maxAdvice && (questFound || !item.quest);
      if (chore ? done.length >= T.maxActionsPerThink : bigFull) {
        if (done.length >= T.maxActionsPerThink && bigCount >= A.maxAdvice && (questFound || !quest)) break;
        continue;
      }
      if (!chore) {
        const { opt } = item;
        if (opt.params?.agentId && usedAgents.has(opt.params.agentId)) continue;
        // ซื้ออาหารตอนยังไม่ขาดจริง: ทองต้นเกมของผู้เล่นมีน้อย ไม่เสนอ (ยกเว้นเป็นเรื่องของภารกิจ)
        if (opt.key === 'market:buy:food' && !item.quest && (needs.food ?? 0) < A.buyFoodMinNeed) continue;
        // กันของไว้ให้ภารกิจหลัก: เรื่องอื่นที่ทำให้ของที่ภารกิจต้องใช้ต่ำกว่าราคาภารกิจ → ไม่เสนอ
        if (!item.quest?.main && eatsReserve(k, questReserve, opt.cost)) continue;
        const found = findFeasible(kId, opt);
        if (!found.params) {
          const affordable = !opt.cost || canAfford(k, opt.cost);
          if (opt.type === 'build' && affordable && s.freeSlots < ctx.balance.ai.needs.freeSlotsComfort) mem.landBlockedAt = ctx.minutes;
          // สำคัญแต่ยังจ่ายไม่ไหว: เสนอได้ไม่เกิน maxWaiting เรื่อง ถ้าคาดว่ารอไม่นาน (ปุ่มรับปิด บอกว่าขาดอะไร อีกราวกี่ชั่วโมงจะพอ)
          // เรื่องของภารกิจหลัก: เสนอได้เสมอ (แม้ต้องรอนานหรือของไม่เพิ่มขึ้น ผู้เล่นจะได้รู้ว่าต้องหาอะไร) ไม่กินโควตา maxWaiting
          const mainQuest = Boolean(item.quest?.main);
          if (!affordable && (mainQuest || waiting < A.maxWaiting) && WAIT_TYPES.has(opt.type) && (opt.type !== 'build' || s.freeSlots > 0)) {
            const info = waitInfo(k, opt.cost);
            if (info && (mainQuest || (info.etaHours !== null && info.etaHours <= A.maxWaitHours))) {
              if (!mainQuest) waiting++;
              candidates.push({ ...item, params: opt.variants?.[0] ?? opt.params, check: null, waiting: true });
              if (item.quest) questFound = true;
            }
          }
          continue;
        }
        if (found.params?.agentId) usedAgents.add(found.params.agentId);
        candidates.push({ ...item, params: found.params, check: found.check });
        if (item.quest) questFound = true;
        continue;
      }
    } else {
      if (done.length >= maxActions) break;
      if (saving && item.utility * T.saveRatio < saving.utility) break; // ของที่รอสร้างคุ้มกว่ามาก → เก็บทรัพยากรไว้
    }
    const { opt } = item;
    if (opt.params?.agentId && usedAgents.has(opt.params.agentId)) continue; // คนเดิมถูกใช้ไปแล้วในรอบนี้
    const found = findFeasible(kId, opt);
    if (!found.params) {
      if (advisor) continue;
      const affordable = !opt.cost || canAfford(k, opt.cost);
      // ตอนอดอาหาร/ป่วยหนัก เก็บของรอได้เฉพาะสิ่งที่ช่วยเรื่องนั้น
      const survival = ['food', 'health'].filter((n) => (needs[n] ?? 0) >= T.urgentNeed);
      const helpsSurvival = survival.length === 0 || survival.some((n) => (opt.contrib[n] ?? 0) > 0);
      const gaveUp = mem.plan?.key === opt.key && ctx.minutes - num(mem.plan.since) > T.planDays * MINUTES_PER_DAY;
      if (gaveUp) {
        // เก็บของรอมานานเกินแผนแล้วยังไม่พอ → พักเป้าหมายนี้ไว้ก่อน ไม่ให้ค้างอยู่ที่เดิม
        mem.cooldowns[opt.key] = ctx.minutes + Math.round(T.planDays * MINUTES_PER_DAY);
        mem.plan = null;
      } else if (!affordable && !saving && done.length === 0 && helpsSurvival && (opt.type === 'build' || opt.type === 'upgradeBuilding' || opt.type === 'research' || opt.type === 'claimLand')) {
        saving = item;
      } else if (affordable && opt.type === 'build' && s.freeSlots < ctx.balance.ai.needs.freeSlotsComfort) {
        mem.landBlockedAt = ctx.minutes; // มีของพอแต่ไม่มีที่สร้าง
      }
      continue;
    }
    const reasons = item.drivers.slice(0, 2).map(([need]) => needReason(need, s, ctx)).filter(Boolean); // เหตุผล ณ ตอนตัดสินใจ
    if (opt.pre) speak(ctx, kId, opt.pre.intent, resolveSlots(opt.pre.slots, found.params, found.check));
    const res = executeCommand(kId, opt.type, found.params, { source: 'ai' });
    if (!res.ok) continue;
    remember(ctx, mem, opt);
    if (found.params?.agentId) usedAgents.add(found.params.agentId);
    if (opt.type === 'market') {
      // จำว่าซื้อ/ขายอะไรเมื่อไร (กันปั๊มซื้อ-ขายวน ดู game/ai/market.js)
      mem.market ??= { buy: {}, sell: {} };
      (mem.market[found.params.side] ??= {})[found.params.resource] = ctx.minutes;
    }
    done.push({ ...item, params: found.params, result: res, reasons });
    if (opt.type === 'build' || opt.type === 'upgradeBuilding' || opt.type === 'claimLand' || opt.type === 'buyLand' || opt.type === 'conquer' || opt.type === 'declareWar' || opt.type === 'propose') {
      // สถานะเปลี่ยนมาก (ที่ดิน/ทรัพยากร) รับรู้ใหม่ก่อนตัดสินใจข้อต่อไป
      s = perceive(ctx, kId);
      needs = computeNeeds(ctx, s);
    }
  }

  // 3) แผนเก็บทรัพยากร
  if (done.length === 0 && saving) {
    const same = mem.plan?.key === saving.opt.key;
    mem.plan = {
      key: saving.opt.key,
      label: saving.opt.label,
      cost: { ...(saving.opt.cost || {}) }, // ให้ทางเลือกซื้อวัสดุจากตลาดรู้ว่าขาดอะไรเท่าไร
      building: saving.opt.params?.buildingType ?? saving.opt.building ?? null,
      utility: saving.utility,
      lack: mostLacking(ctx, k, saving.opt.cost),
      since: same ? mem.plan.since : ctx.minutes,
      until: ctx.minutes + Math.round(T.planDays * MINUTES_PER_DAY),
    };
  }

  // ที่ปรึกษา: อัปเดตรายการคำแนะนำ + แจ้งผู้เล่น (เมืองผู้เล่นไม่พูดเองในแชท)
  if (advisor) {
    const fresh = refreshAdvice(ctx, kId, s, mem, candidates);
    return recordAdvisor(ctx, kId, k, done, policyDone, fresh);
  }

  // 4) บทพูดประกาศ (การทูตพูดไปแล้วใน pre)
  const C = ctx.balance.ai.chat;
  let spoke = done.some((d) => d.opt.pre);
  const announceable = done.find((d) => d.opt.announce);
  if (!spoke && announceable && ctx.rng.chance(C.announceChance)) {
    const slots = { ...resolveSlots(announceable.opt.announce.slots, announceable.params), ...pickResultSlots(announceable.result) };
    spoke = Boolean(speak(ctx, kId, announceable.opt.announce.intent, slots, { logIntent: announceable.opt.announce.logIntent }));
  }
  if (!spoke && ctx.rng.chance(C.ambientChance)) ambientChat(ctx, kId);

  // 5) บันทึกความคิด
  return record(ctx, kId, k, s, needs, done, policyDone, saving);
}

function pickResultSlots(result) {
  const d = result?.data || {};
  const out = {};
  for (const key of ['gained', 'healed', 'added']) if (typeof d[key] === 'number') out[key] = d[key];
  return out;
}

function record(ctx, kId, k, s, needs, done, policyDone, saving) {
  const primary = done[0];
  let decision;
  if (primary) {
    decision = {
      action: primary.opt.type,
      params: primary.params,
      label: primary.opt.label,
      reasons: primary.reasons,
      needs,
      target: primary.opt.target,
    };
  } else if (saving) {
    const lack = missingResources(k, saving.opt.cost);
    const lackText = Object.entries(lack).map(([key, v]) => `${resName(key)} ${Math.ceil(v)}`).join(', ');
    decision = {
      action: 'save',
      label: `เก็บสะสมทรัพยากรเพื่อ${saving.opt.label}`,
      reasons: [...saving.drivers.slice(0, 1).map(([need]) => needReason(need, s, ctx)), lackText ? `ยังขาด ${lackText}` : ''].filter(Boolean),
      needs,
    };
  } else if (policyDone.length) {
    decision = { action: policyDone[0].type, params: policyDone[0].params, label: policyDone[0].label, reasons: [], needs };
  } else {
    decision = { action: 'wait', label: 'รอดูสถานการณ์และเก็บสะสมทรัพยากร', reasons: ['บ้านเมืองยังเรียบร้อยดี'], needs };
  }

  let thought;
  try {
    thought = composeThought(dialogueContext(ctx, kId, { snapshot: s }), decision);
  } catch (err) {
    console.error('composeThought error', err);
  }
  if (!thought) thought = decision.reasons[0] ? `${decision.reasons[0]} จึง${decision.label}` : decision.label;

  const labels = [...done.map((d) => d.opt.label), ...policyDone.map((p) => p.label)];
  const action = labels.length ? labels.join(', ') : decision.label;
  k.lastThought = String(thought);
  k.lastAction = action;
  k.statusText = `🤖 ${decision.label}`;
  pushAiLog({ kingdomId: kId, thought: k.lastThought, action });
  return { kingdomId: kId, actions: labels, thought: k.lastThought, decision: decision.action };
}

const RES_TH = { food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' };
const resName = (key) => RES_TH[key] ?? key;

// ============================================================================
// ที่ปรึกษา (docs/ENGINE.md §19): เมืองผู้เล่นโหมด advisor
// ai.memory.advice[] = { id, key, command, params, title, reason, cost, createdAt, expiresAt } (title/reason ภาษาไทยล้วน)
// ============================================================================

/** งานจุกจิกที่ที่ปรึกษาลงมือเอง: รักษาคนป่วย, ซื้ออาหารตอนอด (ภาษี/แรงงาน/ล่ามอน/ปันส่วนฉุกเฉินอยู่ใน runPolicy) */
function isChore(ctx, opt, s, needs) {
  if (opt.type === 'healSick') return true;
  if (opt.key === 'market:buy:food') return (needs.food ?? 0) >= ctx.balance.ai.think.urgentNeed || s.foodDays < ctx.balance.ai.needs.foodDaysCritical;
  return false;
}

/**
 * ภารกิจที่เมืองผู้เล่นกำลังทำ (kingdom.quest.active + ข้อรอเวลา) → { ids, title, matches(key) } | null
 * อ่าน state ของเมืองนั้นเอง (ไม่อ่าน playerKingdom) | key ที่ตรงตั้งใน balance.ai.advisor.quests
 */
function questFocus(ctx, k) {
  const map = ctx.balance.ai.advisor.quests || {};
  const ids = [...new Set([k.quest?.active, ...Object.keys(k.quest?.timed || {})])].filter((id) => typeof id === 'string' && Array.isArray(map[id]));
  if (!ids.length) return null;
  const keys = [...new Set(ids.flatMap((id) => map[id]))];
  const hit = (patterns, key) => patterns.some((p) => (p.endsWith(':') ? key.startsWith(p) : key === p));
  /** ภารกิจข้อแรกที่ key นี้ช่วยได้ (ข้อหลักก่อน แล้วข้อรอเวลา) → { id, title, main } | null */
  const questOf = (key) => {
    if (typeof key !== 'string') return null;
    const id = ids.find((q) => hit(map[q], key));
    return id ? { id, title: QUEST_BY_ID.get(id)?.title ?? null, main: id === k.quest?.active } : null;
  };
  return { ids, keys, questOf };
}

/** ภารกิจหลักได้ questBonus เต็ม | ข้อรอเวลา (นับคู่ขนาน) ได้ × questTimedShare — ไม่ให้แย่งข้อหลักที่ผู้เล่นกำลังทำ */
const questBonusOf = (A, q) => A.questBonus * (q.main ? 1 : A.questTimedShare);

/**
 * ทางเลือกที่ภารกิจต้องการแต่ทางเลือกปกติไม่มี: อาคาร (เช่น อาหารยังพอ → ไม่มีแปลงเกษตร),
 * ซื้อ/ขายตลาดเล็กน้อย (ภารกิจตลาดกลาง), ของขวัญเล็กน้อย (ภารกิจเพื่อนบ้าน)
 */
function questExtraOptions(ctx, s, quest, options) {
  const have = new Set(options.map((o) => o.key));
  const hasPrefix = (...prefixes) => options.some((o) => prefixes.some((p) => o.key.startsWith(p)));
  const out = [];
  for (const key of quest.keys) {
    if (!key.startsWith('build:') || have.has(key)) continue;
    const opt = questBuildOption(ctx, s, key.slice('build:'.length));
    if (opt) out.push(opt);
  }
  if (quest.keys.includes('market:') && !hasPrefix('market:')) {
    const opt = questMarketOption(ctx, s);
    if (opt) out.push(opt);
  }
  if ((quest.keys.includes('gift:') || quest.keys.includes('trade:')) && !hasPrefix('gift:', 'trade:')) {
    const opt = questGiftOption(ctx, s);
    if (opt) out.push(opt);
  }
  return out;
}

/** cost นี้จะทำให้ของที่ภารกิจหลักต้องใช้ (reserve) ในคลังต่ำกว่าราคาภารกิจไหม */
function eatsReserve(k, reserve, cost) {
  if (!reserve || !cost) return false;
  return Object.entries(reserve).some(([key, need]) => num(cost[key]) > 0 && num(k.resources?.[key]) - num(cost[key]) < num(need));
}

// เรื่องที่ที่ปรึกษาเสนอล่วงหน้าได้ตอนยังจ่ายไม่ไหว (ปกติติดแค่ทรัพยากร)
const WAIT_TYPES = new Set(['build', 'upgradeBuilding', 'research']);
const WAIT_MARK = ' — ยังขาด';

/**
 * ของที่ยังขาดสำหรับราคานี้ → { waitingFor: { wood: 12 }, etaHours } | null = จ่ายไหวแล้ว
 * etaHours จากยอดสุทธิ 24 ชม. ล่าสุด (kingdom.rates ต่อวัน) | ของชนิดที่ขาดไม่เพิ่มขึ้นเลย → null
 */
function waitInfo(k, cost) {
  const missing = missingResources(k, cost);
  const keys = Object.keys(missing);
  if (!keys.length) return null;
  const waitingFor = {};
  let etaHours = 0;
  const stuck = [];
  for (const key of keys) {
    const need = Math.ceil(missing[key]);
    waitingFor[key] = need;
    const perHour = num(k.rates?.[key]) / 24;
    if (!(perHour > 0)) stuck.push(key);
    else etaHours = Math.max(etaHours, Math.ceil(need / perHour));
  }
  return { waitingFor, etaHours: stuck.length ? null : Math.max(1, etaHours), stuck };
}

const hoursText = (h) => (h < 24 ? `${h} ชั่วโมง` : `${Math.round(h / 24)} วัน`);

/** "ยังขาดไม้ 12 (อีกราว 5 ชั่วโมงจะพอ)" — เหตุผลที่กดรับไม่ได้ */
function waitReason(info) {
  const when = info.etaHours !== null ? `อีกราว ${hoursText(info.etaHours)}จะพอ` : `ตอนนี้${info.stuck.map(resName).join('และ')}ไม่เพิ่มขึ้นเลย`;
  return `ยังขาด${formatCost(info.waitingFor)} (${when})`;
}

/** ต่อท้ายเหตุผลของคำแนะนำ (ขึ้นต้นด้วย WAIT_MARK เสมอ → ตัดออกได้ตอนอัปเดต) */
const waitText = (info) => ` — ${waitReason(info)}`;

/** ใส่/ล้างสถานะ "ยังขาดของ" ของคำแนะนำตามคลังตอนนี้ (waitingFor, etaHours, ท้ายเหตุผล) */
function applyWaiting(advice, info) {
  advice.reason = String(advice.reason ?? '').split(WAIT_MARK)[0] + (info ? waitText(info) : '');
  if (info) {
    advice.waitingFor = { ...info.waitingFor };
    advice.etaHours = info.etaHours;
  } else {
    delete advice.waitingFor;
    delete advice.etaHours;
  }
  return advice;
}

/**
 * ตรวจคำแนะนำทุกชั่วโมงเกม (คลัง/เมืองเปลี่ยนระหว่างรอบคิด เช่น ผู้เล่นสร้าง/ฝึกเองไปแล้ว):
 * หมดอายุ → ทิ้ง | จ่ายไหว แต่ canExecute ไม่ผ่าน (ทำไปแล้ว/ไม่มีเป้าแล้ว) → ทิ้ง
 * | ยังขาดของ → อัปเดต waitingFor/etaHours ถ้ารอไม่เกิน maxWaitHours (เก็บไว้ไม่เกิน maxWaiting เรื่อง) ไม่งั้นทิ้ง
 */
function reviewAdvice(ctx, kId, k) {
  const A = ctx.balance.ai.advisor;
  const quest = questFocus(ctx, k);
  let waiting = 0;
  k.ai.memory.advice = k.ai.memory.advice.filter((a) => {
    if (!(a.expiresAt > ctx.minutes)) return false;
    const info = waitInfo(k, a.cost);
    if (!info) {
      applyWaiting(a, null);
      return canExecute(kId, a.command, a.params).ok;
    }
    // เรื่องของภารกิจหลักเก็บไว้เสมอ (บอกว่าขาดอะไร) | เรื่องอื่นรอได้ไม่นานและไม่เกิน maxWaiting เรื่อง
    if (!quest?.questOf(a.key)?.main) {
      if (info.etaHours === null || info.etaHours > A.maxWaitHours || waiting >= A.maxWaiting) return false;
      waiting++;
    }
    applyWaiting(a, info);
    return true;
  });
}

const kingdomName = (ctx, id) => ctx.state.kingdoms[id]?.name ?? 'อาณาจักรอื่น';
const TITLE_HAS_COST = new Set(['trade', 'gift', 'market']);

/** หัวข้อคำแนะนำ: ป้ายทางเลือกเดิม + รายละเอียดที่ผู้เล่นต้องรู้ก่อนกดรับ */
function adviceTitle(ctx, type, params, label) {
  if (type === 'trade') {
    return `ค้าขายกับ ${kingdomName(ctx, params.to)}: ให้${resName(params.give?.resource)} ${num(params.give?.amount)} แลก${resName(params.get?.resource)} ${num(params.get?.amount)}`;
  }
  if (type === 'gift') return `${label} (${resName(params.resource)} ${num(params.amount)})`;
  return label;
}

/** ราคาของคำแนะนำ (ของที่จะเสียไป) { food?, wood?, stone?, gold?, herbs? } */
function adviceCost(ctx, type, params, opt, check) {
  let raw = null;
  if (type === 'trade') raw = { [params.give?.resource]: params.give?.amount };
  else if (type === 'gift') raw = { [params.resource]: params.amount };
  else if (type === 'market') raw = params.side === 'sell' ? { [params.resource]: params.amount } : opt?.cost;
  else if (type === 'conquer' || type === 'declareWar') raw = { food: check?.data?.foodCost };
  else if (type === 'propose') raw = params.type === 'peace' ? { gold: params.gold } : null;
  else if (type === 'inviteImmigrant') raw = { food: ctx.balance.society?.invite?.foodCost };
  else if (type === 'holdFestival') raw = { food: ctx.balance.society?.festival?.foodCost, gold: ctx.balance.society?.festival?.goldCost };
  else if (type === 'recruitGuild') raw = ctx.balance.guild?.hunters?.recruitCost;
  else if (type === 'healSick') raw = { herbs: num(ctx.balance.society?.sickness?.herbCostPerPerson) * num(ctx.world?.agents?.filter((a) => a.kingdom === ctx.kingdomId && a.isSick).length) };
  else raw = check?.data?.cost && typeof check.data.cost === 'object' ? check.data.cost : opt?.cost;
  const cost = {};
  for (const key of RESOURCE_KEYS) {
    const v = Math.ceil(num(raw?.[key]));
    if (v > 0) cost[key] = v;
  }
  return cost;
}

/** คำแนะนำจากผู้สมัครหนึ่งรายการ (ยังไม่มี id/เวลา) */
function adviceFrom(ctx, kId, s, c) {
  const A = ctx.balance.ai.advisor;
  const cctx = { ...ctx, kingdomId: kId };
  if (c.policy) {
    const act = c.policy;
    const cost = {};
    const why = act.reason || 'ปรับนโยบายให้เข้ากับสภาพเมืองตอนนี้';
    return { key: act.adviceKey, command: act.type, params: { ...act.params }, title: act.label, reason: c.quest?.title ? `${why} และช่วยทำภารกิจ "${c.quest.title}"` : why, cost };
  }
  const { opt, params, check } = c;
  const reasons = [...new Set([
    ...(c.quest?.title ? [`ช่วยทำภารกิจ "${c.quest.title}"`] : []),
    ...c.drivers.slice(0, A.reasonCount).map(([need]) => needReason(need, s, ctx)).filter(Boolean),
  ])].slice(0, A.reasonCount);
  const cost = adviceCost(cctx, opt.type, params, opt, check);
  // reason = เหตุผลล้วน (การ์ดแสดง cost แยกบรรทัดเอง) — ราคาต่อท้ายเฉพาะในบันทึกเมือง (adviceLogText)
  // ยังจ่ายไม่ไหว → + waitingFor/etaHours และท้ายเหตุผล "— ยังขาด… (อีกราว N ชั่วโมงจะพอ)"
  return applyWaiting({
    key: opt.key,
    command: opt.type,
    params: structuredClone(params),
    title: adviceTitle(ctx, opt.type, params, opt.label),
    reason: reasons.length ? reasons.join(' และ') : 'ช่วยให้เมืองเติบโต',
    cost,
  }, waitInfo(ctx.state.kingdoms[kId], cost));
}

/**
 * อัปเดตคำแนะนำของเมือง = เรื่องที่คุ้มที่สุด ≤ maxAdvice ของรอบคิดนี้ (จ่ายไหวตอนนี้ + ยังขาดของไม่เกิน maxWaiting เรื่อง)
 * เรื่องเดิม (key เดิม ยังไม่หมดอายุ) คง id/เวลาเดิมแต่อัปเดตรายละเอียด → การ์ดบนจอไม่กระโดด | เรื่องที่ตกอันดับ/ทำไม่ได้แล้วหายไป
 * (ไม่ค้างเรื่องเก่าจนเรื่องสำคัญกว่าเข้าไม่ได้ เช่น เตียงเต็มแต่รายการเต็มด้วยเรื่องอื่น)
 * แจ้งผู้เล่น: เรื่องใหม่เข้าบันทึกเมือง + toast ownerOnly ไม่ถี่กว่า toastGapHours
 * @returns {object[]} คำแนะนำที่เพิ่มใหม่รอบนี้
 */
function refreshAdvice(ctx, kId, s, mem, candidates) {
  const A = ctx.balance.ai.advisor;
  const k = ctx.state.kingdoms[kId];
  const prev = mem.advice;
  const fresh = [];
  const list = [];
  const byUtility = (a, b) => b.utility - a.utility || (adviceKeyOf(a) < adviceKeyOf(b) ? -1 : adviceKeyOf(a) > adviceKeyOf(b) ? 1 : 0);
  candidates.sort(byUtility);
  // กันที่ให้ภาษี/ปันส่วน policySlots ช่อง (ไม่งั้นเรื่องสร้าง/วิจัยคะแนนสูงกว่าเสมอ ผู้เล่นไม่เคยเห็นคำแนะนำนโยบาย)
  // + กันที่ให้เรื่องที่ตรงกับภารกิจปัจจุบัน questSlots ช่อง (ไม่งั้นเรื่องด่วนอื่นเบียดจนผู้เล่นไม่เห็นทางทำภารกิจ)
  const picked = candidates.filter((c) => c.policy).slice(0, A.policySlots);
  const questFirst = candidates.filter((x) => x.quest && !picked.includes(x)).sort((x, y) => (y.quest.main ? 1 : 0) - (x.quest.main ? 1 : 0)); // ข้อหลักก่อน
  for (const c of questFirst.slice(0, A.questSlots)) if (picked.length < A.maxAdvice) picked.push(c);
  for (const c of candidates) if (picked.length < A.maxAdvice && !picked.includes(c)) picked.push(c);
  // ลำดับบนการ์ด: เรื่องของภารกิจหลักบนสุด (ผู้เล่นกำลังทำข้อนี้ แม้ยังขาดของก็บอกว่าอีกนานเท่าไร) → จ่ายไหว → ยังขาดของ
  const rank = (c) => (c.quest?.main ? 0 : c.waiting ? 2 : 1);
  picked.sort((a, b) => rank(a) - rank(b) || byUtility(a, b));
  for (const c of picked) {
    const item = adviceFrom(ctx, kId, s, c);
    const same = prev.find((a) => a.key === item.key && a.expiresAt > ctx.minutes);
    if (same) {
      delete same.waitingFor;
      delete same.etaHours;
      list.push(Object.assign(same, item));
      continue;
    }
    const entry = { id: nextId('advice'), ...item, createdAt: ctx.minutes, expiresAt: ctx.minutes + Math.round(A.expireHours * 60) };
    list.push(entry);
    fresh.push(entry);
  }
  mem.advice = list;
  for (const a of fresh) pushKingdomLog(adviceLogText(k, a), kId);
  const quiet = typeof mem.adviceToastAt === 'number' && ctx.minutes - mem.adviceToastAt < A.toastGapHours * 60;
  if (fresh.length && !quiet) {
    const more = fresh.length > 1 ? ` (และอีก ${fresh.length - 1} เรื่อง)` : '';
    ctx.emit(EVENTS.TOAST, { message: `💡 ที่ปรึกษา: ${fresh[0].title}${more}`, tone: 'info', kingdomId: kId, ownerOnly: true });
    mem.adviceToastAt = ctx.minutes;
  }
  return fresh;
}

const adviceKeyOf = (c) => (c.policy ? c.policy.adviceKey : c.opt.key);

/** บันทึกเมืองของคำแนะนำใหม่: หัวข้อ — เหตุผล (ใช้ <ราคา>) | ค้าขาย/ของขวัญ/ตลาด บอกจำนวนในหัวข้อแล้ว ไม่ต่อราคาซ้ำ */
function adviceLogText(k, a) {
  const costText = Object.keys(a.cost || {}).length && !TITLE_HAS_COST.has(a.command) ? ` (ใช้${formatCost(a.cost)})` : '';
  return `💡 [${k.name}] ที่ปรึกษาแนะนำ: ${a.title} — ${a.reason}${costText}`;
}

/** บันทึกความคิดของเมืองโหมดที่ปรึกษา (ไม่เปลี่ยน statusText — ยังเป็น "ผู้เล่นควบคุม") */
function recordAdvisor(ctx, kId, k, done, policyDone, fresh) {
  const labels = [...done.map((d) => d.opt.label), ...policyDone.map((p) => p.label)];
  const advice = k.ai.memory.advice;
  const top = advice[0];
  k.lastThought = top
    ? `💡 แนะนำให้${top.title} เพราะ${top.reason}`
    : labels.length ? 'ดูแลงานประจำของเมืองให้แล้ว ยังไม่มีเรื่องใหญ่ที่ต้องตัดสินใจ' : 'ยังไม่มีเรื่องใหญ่ที่ต้องตัดสินใจ';
  const adviceText = advice.length ? `รอคุณตัดสินใจ ${advice.length} เรื่อง` : '';
  k.lastAction = [labels.join(', '), adviceText].filter(Boolean).join(' · ') || 'รอดูสถานการณ์';
  if (labels.length || fresh.length) pushAiLog({ kingdomId: kId, thought: k.lastThought, action: k.lastAction });
  return { kingdomId: kId, actions: labels, thought: k.lastThought, decision: labels.length ? 'chore' : 'advise', advice: advice.map((a) => a.id) };
}

/** ไม่ให้ที่ปรึกษาเสนอเรื่องที่เพิ่งทำซ้ำทันที (เหมือน AI ทำเอง) + จำนโยบาย/ตลาดเพื่อกันกลับไปกลับมา */
function rememberAdvice(ctx, mem, advice, before) {
  const T = ctx.balance.ai.think;
  mem.recent.unshift({ key: advice.key, type: advice.command, minutes: ctx.minutes });
  if (mem.recent.length > T.recentSize) mem.recent.length = T.recentSize;
  const days = ctx.balance.ai.cooldownDays[advice.command];
  if (days > 0) mem.cooldowns[advice.key] = ctx.minutes + Math.round(days * MINUTES_PER_DAY);
  if (advice.command === 'setTax') Object.assign(mem.policy, { taxAt: ctx.minutes, prevTax: before.tax });
  if (advice.command === 'setRation') Object.assign(mem.policy, { rationAt: ctx.minutes, prevRation: before.rationKey });
  if (advice.command === 'market') {
    mem.market ??= { buy: {}, sell: {} };
    (mem.market[advice.params.side] ??= {})[advice.params.resource] = ctx.minutes;
  }
}

/** หลังผู้เล่นตอบคำแนะนำ: คิดใหม่ภายใน 1 ชม.เกม เพื่อเติมรายการ (ไม่เลื่อนรอบที่ใกล้กว่านั้น) */
function nudgeThink(ctx, k) {
  k.ai.nextThinkAt = Math.min(num(k.ai.nextThinkAt) || ctx.minutes + 60, ctx.minutes + 60);
}

const NO_ADVICE = 'ไม่พบคำแนะนำนี้ (อาจทำไปแล้วหรือหมดเวลาแล้ว)';

/** ช่วงเวลาจาก balance (หน่วยวัน) เป็นข้อความ: ≥ 1 วัน = "N วัน" (ปัดเป็นจำนวนเต็ม) | น้อยกว่านั้น = "N ชั่วโมง" */
const spanText = (days) => (days >= 1 ? `${Math.round(days)} วัน` : `${Math.max(1, Math.round(num(days) * 24))} ชั่วโมง`);

/**
 * respondAdvice { adviceId, accept }: รับ = ทำตามคำแนะนำ (ตรวจใหม่ทุกครั้ง ทำไม่ได้ = ok:false + เหตุผล คำแนะนำยังอยู่)
 * | ไม่รับ = ลบ + ไม่เสนอเรื่องเดิมอีก advisor.rejectDays วัน
 */
function respondAdviceCommand(ctx, params) {
  const kId = ctx.kingdomId;
  const k = ctx.kingdom;
  const A = ctx.balance.ai.advisor;
  const id = params?.adviceId;
  if (typeof id !== 'string' || !id) return { ok: false, reason: NO_ADVICE };
  if (typeof params?.accept !== 'boolean') return { ok: false, reason: 'ต้องเลือกรับหรือไม่รับคำแนะนำ' };
  const list = Array.isArray(k.ai?.memory?.advice) ? k.ai.memory.advice : [];
  const advice = list.find((a) => a?.id === id);
  if (!advice || !(advice.expiresAt > ctx.minutes) || !isAdvice(advice)) return { ok: false, reason: NO_ADVICE };

  if (!params.accept) {
    if (ctx.dryRun) return { ok: true, data: { adviceId: id, accepted: false } };
    const mem = ensureAi(k).memory;
    mem.advice = mem.advice.filter((a) => a.id !== id);
    mem.cooldowns[advice.key] = ctx.minutes + Math.round(A.rejectDays * MINUTES_PER_DAY);
    nudgeThink(ctx, k);
    pushKingdomLog(`🙅 [${k.name}] ไม่รับคำแนะนำ: ${advice.title} (ที่ปรึกษาจะไม่เสนอเรื่องนี้อีก ${spanText(A.rejectDays)})`, kId);
    return { ok: true, data: { adviceId: id, accepted: false } };
  }

  // ของยังไม่พอ → บอกตรงๆ ว่าขาดอะไรและอีกราวกี่ชั่วโมงจะพอ (เหมือนกันทั้ง dryRun และกดจริง)
  const info = waitInfo(k, advice.cost);
  if (info) {
    return { ok: false, reason: waitReason(info), data: { adviceId: id, waitingFor: info.waitingFor, etaHours: info.etaHours } };
  }
  if (ctx.dryRun) {
    const check = canExecute(kId, advice.command, advice.params);
    return check.ok ? { ok: true, data: { adviceId: id, accepted: true, command: advice.command } } : { ok: false, reason: check.reason || 'ทำตามคำแนะนำนี้ไม่ได้แล้ว' };
  }
  const before = { tax: k.tax, rationKey: k.rationKey };
  // source 'advice' = ผู้เล่นตัดสินใจรับเอง (ไม่นับเป็นสิทธิ์ manual) | executeCommand ไม่บันทึกซ้ำ ผลรายงานผ่านคำสั่งนี้
  const res = executeCommand(kId, advice.command, structuredClone(advice.params), { source: 'advice' });
  if (!res?.ok) return { ok: false, reason: res?.reason || 'ทำตามคำแนะนำนี้ไม่ได้แล้ว' };
  const mem = ensureAi(k).memory;
  mem.advice = mem.advice.filter((a) => a.id !== id);
  rememberAdvice(ctx, mem, advice, before);
  // ไม่เร่งรอบคิดหลังรับ: กดรับทุกเรื่องทันทีจะได้คำสั่งต่อวันมากกว่า AI ทั่วไปหลายเท่า (เร่งเฉพาะตอนไม่รับ ให้มีเรื่องอื่นมาแทน)
  return { ok: true, message: res.message || `💡 [${k.name}] ทำตามคำแนะนำ: ${advice.title}`, data: { adviceId: id, accepted: true, command: advice.command, result: res.data ?? null } };
}

// ============================================================================
// แชท
// ============================================================================

/** คุยเล่นตามสถานการณ์ของเมือง */
function ambientChat(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const p = getPersonality(ctx, k);
  const N = ctx.balance.ai.needs;
  const options = [];
  if (foodDays(ctx, kId) < 3) options.push(['complain_food', {}]);
  if (num(k.pop) > num(k.beds)) options.push(['complain_crowded', {}]);
  if (num(k.unrest) >= 60) options.push(['complain_unrest', {}]);
  if (typeof k.econ?.wages?.ratio === 'number' && k.econ.wages.ratio < 1) options.push(['complain_wages', {}]);
  const dtw = daysToWinter(ctx.minutes);
  if (dtw > 0 && dtw <= N.winterLeadDays) options.push(['winter_prep', {}]);
  const hall = townHallOf(ctx.world, kId);
  if (hall && (ctx.world.monsters || []).some((m) => chebyshev(m.gx, m.gy, hall.gx, hall.gy) <= N.monsterRadius / 2)) options.push(['monster_alert', {}]);

  const others = Object.keys(ctx.state.kingdoms).filter((id) => id !== kId);
  let worst = null;
  let best = null;
  for (const id of others) {
    const rel = relationOf(ctx, kId, id);
    if (!worst || rel < worst.rel) worst = { id, rel };
    if (!best || rel > best.rel) best = { id, rel };
  }
  if (worst && worst.rel <= -40) options.push([p.aggression >= 0.5 ? 'threaten' : 'warn', { target: worst.id }]);
  if (best && best.rel >= 50) options.push(['ally', { target: best.id }]);
  if (num(k.happiness) >= 80) options.push(['celebrate', {}]);
  // รอบ C (§21): เตือนกันเรื่องเมืองที่ใกล้ชนะ | ทวงแค้น/ขอบคุณบุญคุณที่ยังจำได้
  const V = ctx.balance.ai.victory;
  const leader = worldLeader(ctx, kId);
  if (leader && leader.share >= V.nearChatFrom) {
    const kind = VICTORY_KINDS.find((x) => victoryShare(ctx, leader.kingdomId, x) >= leader.share - 1e-9) ?? 'economy';
    options.unshift(['near_victory', { target: leader.kingdomId, kind }]);
  }
  for (const id of others) {
    const led = ledgerOf(ctx.state, kId, id);
    if (led.grudge >= ctx.balance.diplomacy.ledger.revengeGrudge) options.push(['grudge_remind', { target: id, wars: led.wars, grudgeTiles: Math.round(led.tilesLost) }]);
    else if (led.gratitude >= ctx.balance.diplomacy.allyRequest.minGratitude) options.push(['gratitude_remind', { target: id }]);
  }

  let pick;
  if (options.length) pick = ctx.rng.pick(options.slice(0, 2));
  else pick = others.length && ctx.rng.chance(0.6) ? ['greet', { target: ctx.rng.pick(others) }] : ['smalltalk', {}];
  return speak(ctx, kId, pick[0], pick[1]);
}

function relationOf(ctx, a, b) {
  const v = ctx.state.relations?.[[a, b].sort().join('-')];
  return typeof v === 'number' && Number.isFinite(v) ? v : ctx.balance.diplomacy.relation.baseline;
}

/** ข้อความล่าสุดของเมืองอื่นที่เมืองนี้ยังไม่ได้ตอบ */
function unrepliedMessage(ctx, kId) {
  const logs = ctx.state.aiChatLogs || [];
  const windowed = logs.slice(0, ctx.balance.ai.chat.replyWindow);
  const msg = windowed.find((c) => c.kingdomId && c.kingdomId !== kId && !c.fromPlayer && ctx.state.kingdoms[c.kingdomId]);
  if (!msg) return null;
  if (logs.some((c) => c.kingdomId === kId && c.replyTo === msg.id)) return null;
  return msg;
}

/** ตัดหัวข้อจากผู้เล่น: ไม่เกิน topicMaxLength ตัวอักษร ไม่มีอักขระควบคุม */
export function cleanTopic(ctx, topic) {
  const max = ctx.balance.ai.commands.topicMaxLength;
  const text = String(topic ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, max).join('');
}

/** รอบคุยกันของทุกเมืองที่เปิด AI (ไม่แก้สิ่งอื่นนอกจากแชทและอารมณ์ของ AI) */
function runChatRound(ctx, topic) {
  const entries = [];
  const T = ctx.balance.ai.think;
  for (const kId of Object.keys(ctx.state.kingdoms)) {
    const k = ctx.state.kingdoms[kId];
    if (!isAutoAi(k)) continue; // เมืองผู้เล่นไม่พูดแทนผู้เล่น
    const ai = ensureAi(k);
    const dctx = dialogueContext(ctx, kId);
    let entry = null;
    try {
      if (topic) {
        const r = replyToTopic(dctx, topic);
        if (r?.text) {
          entry = pushChat({ kingdomId: kId, message: r.text, intent: r.intent || 'neutral' });
          const sentiment = Math.max(-1, Math.min(1, num(r.sentiment)));
          ai.memory.mood = round3(Math.max(-1, Math.min(1, ai.memory.mood * 0.7 + sentiment * 0.3)));
          if (r.topicKind && r.topicKind !== 'general') {
            ai.memory.topic = { kind: r.topicKind, sentiment, until: ctx.minutes + Math.round(T.topicDays * MINUTES_PER_DAY) };
          }
        }
      } else {
        entry = answerPlayers(ctx, kId); // ข้อความผู้เล่นที่รอคำตอบมาก่อน
        const msg = entry ? null : unrepliedMessage(ctx, kId);
        if (msg) {
          const r = replyToMessage(dctx, { kingdomId: msg.kingdomId, sender: msg.sender, message: msg.message, intent: msg.intent });
          if (r?.text) entry = pushChat({ kingdomId: kId, message: r.text, intent: r.intent || 'neutral', replyTo: msg.id });
        }
        if (!entry) entry = ambientChat(ctx, kId);
      }
    } catch (err) {
      console.error('chat error', err);
    }
    if (entry) entries.push(entry);
  }
  return entries;
}

// ============================================================================
// แชทผู้เล่น (ENGINE §17): คำสั่ง say → แชท intent 'player' | เมือง AI ที่ถูกพูดด้วย/ถูกเอ่ยชื่อตอบในชั่วโมงถัดไป
// ============================================================================

// ตัดอักขระควบคุม/ตัวสลับทิศทาง/ช่องว่างซ้ำ แล้วจำกัดความยาว (นับตามตัวอักษร ไม่ตัดกลางอักขระคู่)
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;
export function cleanSayText(text, max) {
  const clean = String(text ?? '').replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim();
  return [...clean].slice(0, max).join('');
}

/** เจตนาของข้อความผู้เล่น (ผู้ช่วย2: classifyPlayerText ไม่สุ่ม) | ยังไม่มีฟังก์ชัน → หาชื่อเมืองในข้อความเอง */
function classifyText(text, state) {
  const fn = dialogue.classifyPlayerText;
  if (typeof fn === 'function') {
    try {
      const r = fn(text, state);
      if (r && typeof r.intent === 'string') return { intent: r.intent, target: typeof r.target === 'string' ? r.target : null };
    } catch (err) {
      console.error('classifyPlayerText error', err);
    }
  }
  const target = Object.keys(state.kingdoms).sort().find((id) => state.kingdoms[id].name && text.includes(state.kingdoms[id].name)) ?? null;
  return { intent: 'chat', target };
}

/** เมือง AI ที่จะตอบข้อความที่ไม่ได้ระบุผู้รับ: เมือง AI ที่สนิทกับผู้พูดที่สุด (เท่ากัน → รหัสน้อยกว่า) */
function friendliestAi(ctx, speakerId) {
  let best = null;
  for (const id of Object.keys(ctx.state.kingdoms).sort()) {
    if (id === speakerId || !isAutoAi(ctx.state.kingdoms[id])) continue;
    const rel = relationOf(ctx, speakerId, id);
    if (!best || rel > best.rel) best = { id, rel };
  }
  return best?.id ?? null;
}

function sayCommand(ctx, params) {
  const P = ctx.balance.ai.playerChat;
  const kId = ctx.kingdomId;
  const k = ctx.kingdom;
  const text = cleanSayText(params?.text, P.maxLength);
  if (!text) return { ok: false, reason: 'พิมพ์ข้อความก่อนส่ง' };
  let to = params?.to;
  if (to === undefined || to === null || to === '') to = null;
  else if (typeof to !== 'string' || !ctx.state.kingdoms[to]) return { ok: false, reason: 'ไม่พบอาณาจักรที่จะคุยด้วย' };
  else if (to === kId) return { ok: false, reason: 'ส่งข้อความหาอาณาจักรตัวเองไม่ได้' };
  const wait = commandWait(ctx, k.ai?.memory?.sayAt, P.cooldownMinutes);
  if (wait > 0) return { ok: false, reason: `ส่งข้อความถี่เกินไป รออีก ${Math.ceil(wait)} นาทีในเกม` };
  if (ctx.dryRun) return { ok: true };

  const mem = ensureAi(k).memory;
  mem.sayAt = ctx.minutes;
  const author = typeof k.owner?.name === 'string' && k.owner.name.trim() ? k.owner.name : undefined;
  const entry = pushChat({ kingdomId: kId, message: text, intent: 'player', fromPlayer: true, author, ...(to ? { to } : {}) });

  const { intent, target: mentioned } = classifyText(text, ctx.state);
  const target = to ?? (mentioned && mentioned !== kId && ctx.state.kingdoms[mentioned] ? mentioned : null);

  // คำพูดมีผลกับความสัมพันธ์เล็กน้อย และนับได้ครั้งเดียวต่อคู่ต่อ relationCooldownDays (กันปั่นด้วยคำชม/คำด่า)
  let relationDelta = 0;
  const delta = num(P.relation[intent]);
  if (target && delta !== 0 && cooldownLeft(ctx, kId, 'talk', target) === 0) {
    adjustRelation(ctx, kId, target, delta, 'talk');
    setCooldown(ctx, kId, 'talk', target, P.relationCooldownDays);
    relationDelta = delta;
    // คำพูดที่ทำร้ายความสัมพันธ์ (ด่า/ขู่) → อีกฝ่ายแค้น (§21)
    if (delta < 0) addGrudge(ctx, target, kId, -delta * ctx.balance.diplomacy.ledger.grudge.talkPerRelation);
  }

  // ผู้ตอบ: เมืองที่พูดด้วย/ถูกเอ่ยชื่อ (ถ้าเปิด AI) | ไม่ระบุใคร → เมือง AI ที่สนิทที่สุด | เมืองที่ผู้เล่นคุมไม่ตอบเอง
  const responder = target ? (isAutoAi(ctx.state.kingdoms[target]) ? target : null) : friendliestAi(ctx, kId);
  if (responder) {
    const rm = ensureAi(ctx.state.kingdoms[responder]).memory;
    rm.replies = [...(Array.isArray(rm.replies) ? rm.replies : []), { chatId: entry.id, from: kId, intent, message: text }].slice(-P.maxPendingReplies);
  }
  return { ok: true, data: { chatId: entry.id, intent, target, relationDelta, responder } };
}

/** เมือง AI ตอบข้อความผู้เล่นที่รออยู่ (เรียกในรอบชั่วโมงและรอบคุย) → entry สุดท้ายที่พูด หรือ null */
function answerPlayers(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const mem = k?.ai?.memory;
  if (!k || !isAutoAi(k) || !Array.isArray(mem?.replies) || mem.replies.length === 0) return null;
  const pending = mem.replies;
  mem.replies = [];
  let last = null;
  for (const r of pending) {
    const from = ctx.state.kingdoms[r.from];
    if (!from) continue;
    try {
      const res = replyToMessage(dialogueContext(ctx, kId), { kingdomId: r.from, sender: from.name, message: r.message, intent: r.intent, fromPlayer: true });
      if (res?.text) last = pushChat({ kingdomId: kId, message: res.text, intent: res.intent || 'neutral', replyTo: r.chatId, to: r.from });
    } catch (err) {
      console.error('reply to player error', err);
    }
  }
  return last;
}

// ============================================================================
// ระบบ + คำสั่ง + ฟังก์ชันสาธารณะ
// ============================================================================

export const aiSystem = {
  id: 'ai',

  /** หลังโลกใหม่/โหลดเซฟ: ซ่อมกล่อง ai และตั้งรอบคิดใหม่เฉพาะที่ไม่ถูกต้อง (ไม่ใช้ rng → เซฟ/โหลดแล้วผลไม่เพี้ยน) */
  onReset(ctx) {
    const ids = Object.keys(ctx.state.kingdoms);
    const interval = intervalMinutes();
    const latest = ctx.minutes + interval + ctx.balance.ai.think.jitterMinutes;
    ids.forEach((kId, i) => {
      const ai = ensureAi(ctx.state.kingdoms[kId]);
      if (!(ai.nextThinkAt > 0) || ai.nextThinkAt > latest) {
        ai.nextThinkAt = ctx.minutes + ctx.balance.ai.think.firstDelayMinutes + Math.round((i * interval) / ids.length);
      }
    });
  },

  onHour(ctx) {
    if (!ctx.world) return;
    const latest = ctx.minutes + intervalMinutes() + ctx.balance.ai.think.jitterMinutes;
    for (const kId of Object.keys(ctx.state.kingdoms)) {
      const k = ctx.state.kingdoms[kId];
      const ai = ensureAi(k);
      const mode = aiModeOf(k);
      if (mode !== 'advisor') {
        if (ai.memory.advice.length) ai.memory.advice = []; // เลิกใช้ที่ปรึกษา → คำแนะนำค้างไม่มีความหมายแล้ว
      } else if (ai.memory.advice.length) {
        reviewAdvice(ctx, kId, k);
      }
      if (mode !== 'auto') {
        // ผู้เล่นคุมเมือง: off = ไม่ทำอะไร | advisor = คิดตามรอบเพื่อทำงานจุกจิกและเสนอเรื่องใหญ่ (ไม่ตอบแชทแทนผู้เล่น)
        if (k.statusText !== PLAYER_STATUS) k.statusText = PLAYER_STATUS;
        if (mode === 'off') continue;
        if (ai.nextThinkAt > latest) ai.nextThinkAt = latest;
        if (ctx.minutes < ai.nextThinkAt) continue;
        thinkFor(ctx, kId);
        schedule(ctx, kId);
        continue;
      }
      if (k.statusText === PLAYER_STATUS) {
        // AI เพิ่งรับช่วงต่อจากผู้เล่น (เช่น เจ้าของออฟไลน์และเปิด "AI ดูแลตอนออฟไลน์") → บอกสถานะและคิดทันที ไม่รอรอบเดิม
        k.statusText = HANDOVER_STATUS;
        ai.nextThinkAt = ctx.minutes;
      }
      answerPlayers(ctx, kId); // ตอบข้อความผู้เล่นภายในชั่วโมงถัดไป (ไม่รอรอบคิด)
      manageWars(ctx, kId); // สงครามที่ค้าง (§21): ฝ่ายรับจ่าย/สู้/ขอพันธมิตร ฝ่ายบุกถอย — ทุกชั่วโมง ไม่รอรอบคิด
      if (ai.nextThinkAt > latest) ai.nextThinkAt = latest; // ผู้เล่นเปลี่ยนความถี่ให้ถี่ขึ้น
      if (ctx.minutes < ai.nextThinkAt) continue;
      thinkFor(ctx, kId);
      schedule(ctx, kId);
    }
  },
};

function aiThinkCommand(ctx) {
  const k = ctx.kingdom;
  const ai = ensureAiView(k);
  if (aiModeOf(k) === 'off') return { ok: false, reason: 'AI ของเมืองนี้ปิดอยู่ (ผู้เล่นควบคุม)' };
  if (!ctx.world) return { ok: false, reason: 'ยังไม่มีโลกเกม' };
  const wait = commandWait(ctx, ai.memory?.thinkCmdAt, ctx.balance.ai.commands.thinkCooldownMinutes);
  if (ctx.source === 'player' && wait > 0) return { ok: false, reason: `เพิ่งสั่งให้คิดไป รออีก ${Math.ceil(wait)} นาทีในเกม` };
  if (ctx.dryRun) return { ok: true };
  ensureAi(k).memory.thinkCmdAt = ctx.minutes;
  const result = thinkFor(ctx, ctx.kingdomId);
  schedule(ctx, ctx.kingdomId);
  ctx.state.rngState = ctx.rng.getState();
  return { ok: true, data: result };
}

function aiChatCommand(ctx, params) {
  const k = ctx.kingdom;
  const wait = commandWait(ctx, k.ai?.memory?.chatCmdAt, ctx.balance.ai.commands.chatCooldownMinutes);
  if (ctx.source === 'player' && wait > 0) return { ok: false, reason: `เพิ่งเปิดวงคุยไป รออีก ${Math.ceil(wait)} นาทีในเกม` };
  if (!Object.values(ctx.state.kingdoms).some((x) => isAutoAi(x))) return { ok: false, reason: 'ไม่มีเมืองไหนเปิด AI ไว้คุยด้วย' };
  if (ctx.dryRun) return { ok: true };
  ensureAi(k).memory.chatCmdAt = ctx.minutes;
  const entries = runChatRound(ctx, cleanTopic(ctx, params?.topic));
  ctx.state.rngState = ctx.rng.getState();
  return { ok: true, data: { count: entries.length } };
}

/** นาทีที่ต้องรอก่อนสั่งซ้ำ (0 = สั่งได้) */
function commandWait(ctx, lastAt, cooldown) {
  if (typeof lastAt !== 'number' || !Number.isFinite(lastAt)) return 0;
  return Math.max(0, lastAt + cooldown - ctx.minutes);
}

// อ่านกล่อง ai โดยไม่แก้ state (ใช้ใน dryRun)
const ensureAiView = (k) => (k.ai && typeof k.ai === 'object' ? k.ai : { mode: 'auto', memory: {} });

export const aiCommands = {
  aiThink: aiThinkCommand,
  aiChat: aiChatCommand,
  say: sayCommand,
  respondAdvice: respondAdviceCommand,
};

/**
 * คำแนะนำที่ค้างของเมือง (อ่านอย่างเดียว ให้ UI) — เรียงตามที่ที่ปรึกษาเสนอ
 * มี waitingFor { wood: 12 } + etaHours (null = ของชนิดนั้นไม่เพิ่มขึ้น) เมื่อยังจ่ายไม่ไหว → ปิดปุ่มรับ (เหตุผล: canExecute respondAdvice)
 */
export function adviceList(state, kingdomId) {
  const k = state?.kingdoms?.[kingdomId];
  const list = k?.ai?.memory?.advice;
  if (!Array.isArray(list) || aiModeOf(k) !== 'advisor') return [];
  const now = state.minutes;
  return list.filter((a) => isAdvice(a) && a.expiresAt > now).map((a) => ({
    ...a, params: structuredClone(a.params), cost: { ...(a.cost || {}) }, ...(a.waitingFor ? { waitingFor: { ...a.waitingFor } } : {}),
  }));
}

/** ปุ่ม ⚡ คิดทันที (ไม่มี cooldown ใช้ในเทสต์/ดีบัก): เมืองที่ระบุ หรือทุกเมืองที่เปิด AI */
export function thinkNow(kingdomId) {
  const ctx = simulation.context();
  if (!ctx.world) return [];
  const ids = kingdomId ? [kingdomId] : Object.keys(gameState.kingdoms);
  const results = [];
  for (const kId of ids) {
    const k = gameState.kingdoms[kId];
    if (!k || (ensureAi(k), aiModeOf(k) === 'off')) continue;
    const r = thinkFor(ctx, kId);
    schedule(ctx, kId);
    if (r) results.push(r);
  }
  gameState.rngState = ctx.rng.getState();
  return results;
}

/** ปุ่ม 💬 คุยทันที / โยนหัวข้อ (ไม่มี cooldown ใช้ในเทสต์/ดีบัก) */
export function chatRound(topic = '') {
  const ctx = simulation.context();
  const entries = runChatRound(ctx, cleanTopic(ctx, topic));
  gameState.rngState = ctx.rng.getState();
  return entries;
}
