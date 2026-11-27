// ผู้ดูแล: ผู้ช้วย6 — สมอง AI ในเครื่อง (utility AI ตามบุคลิก) ไม่เรียก LLM/เครือข่ายใดๆ
// รอบคิด (ENGINE.md §9): onHour → เมืองที่เปิด AI และถึง ai.nextThinkAt จะคิด แล้วตั้งรอบถัดไป (+ สุ่มเลื่อนเล็กน้อย)
// การตัดสินใจ: รับรู้ (perception) → ความต้องการ (needs) → ทางเลือก (options) → utility → ตรวจ canExecute → executeCommand
// ทุกอย่างทำงานแบบ sync และสุ่มผ่าน ctx.rng เท่านั้น จึงเล่นซ้ำได้และผลไม่ข้ามโลก
// kingdom.ai = { enabled, manualPolicy, nextThinkAt, memory: { recent[], cooldowns{}, policy{}, plan, mood, topic, landBlockedAt, ... } }
import { aiConfig, gameState } from '@/game/core/state';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { pushAiLog, pushChat } from '@/game/core/logs';
import { canExecute, executeCommand } from '@/game/commands';
import { simulation } from '@/game/sim/Simulation';
import * as dialogue from '@/game/ai/dialogue';
import { composeThought, replyToMessage, replyToTopic } from '@/game/ai/dialogue';
import { adjustRelation, cooldownLeft, setCooldown } from '@/game/sim/systems/diplomacy';
import { perceive, daysToWinter } from '@/game/ai/perception';
import { computeNeeds, needReason } from '@/game/ai/needs';
import { generateOptions } from '@/game/ai/options';
import { policyActions } from '@/game/ai/policy';
import { actionBias, getPersonality, needWeight } from '@/game/ai/personalities';
import { dialogueContext, speak } from '@/game/ai/speech';
import { foodDays } from '@/game/ai/economyView';
import { canAfford, missingResources } from '@/game/sim/systems/economy';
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
  if (typeof ai.enabled !== 'boolean') ai.enabled = true;
  if (typeof ai.manualPolicy !== 'boolean') ai.manualPolicy = false;
  if (typeof ai.nextThinkAt !== 'number' || !Number.isFinite(ai.nextThinkAt)) ai.nextThinkAt = 0;
  if (!ai.memory || typeof ai.memory !== 'object') ai.memory = {};
  const m = ai.memory;
  if (!Array.isArray(m.recent)) m.recent = [];
  if (!m.cooldowns || typeof m.cooldowns !== 'object') m.cooldowns = {};
  if (!m.policy || typeof m.policy !== 'object') m.policy = {};
  if (typeof m.mood !== 'number' || !Number.isFinite(m.mood)) m.mood = 0;
  return ai;
}

const intervalMinutes = () => Math.max(60, Math.round(num(aiConfig?.decisionInterval || 0.5) * MINUTES_PER_DAY));

/** ตั้งรอบคิดถัดไป (สุ่มเลื่อน ± jitter) */
function schedule(ctx, kId) {
  const J = ctx.balance.ai.think.jitterMinutes;
  const k = ctx.state.kingdoms[kId];
  k.ai.nextThinkAt = ctx.minutes + Math.max(60, intervalMinutes() + ctx.rng.int(-J, J));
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
  if (mem.plan && mem.plan.key === opt.key && mem.plan.until > ctx.minutes) u += T.commitmentBonus;
  const since = ctx.minutes - T.repeatWindowDays * MINUTES_PER_DAY;
  u -= T.repeatPenalty * mem.recent.filter((r) => r.key === opt.key && r.minutes >= since).length;
  if (noise) u += ctx.rng.float(0, T.noise);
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

function runPolicy(ctx, kId, s, needs, k, mem) {
  const done = [];
  for (const act of policyActions(ctx, s, needs, k, mem)) {
    if (!canExecute(kId, act.type, act.params).ok) continue;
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
  const mem = ai.memory;
  const T = ctx.balance.ai.think;
  pruneMemory(ctx, mem);

  let s = perceive(ctx, kId);
  let needs = computeNeeds(ctx, s);

  // 1) นโยบายประจำ (ภาษี/ปันส่วน/แรงงาน/ล่ามอน)
  const policyDone = runPolicy(ctx, kId, s, needs, k, mem);

  // 2) ทางเลือกหลัก
  const scored = [];
  for (const opt of generateOptions(ctx, s, needs)) {
    if (mem.cooldowns[opt.key] > ctx.minutes) continue;
    const { utility, drivers } = scoreOption(ctx, s, needs, opt, mem);
    scored.push({ opt, utility, drivers });
  }
  scored.sort((a, b) => b.utility - a.utility || (a.opt.key < b.opt.key ? -1 : a.opt.key > b.opt.key ? 1 : 0));

  const done = [];
  const usedAgents = new Set();
  let saving = null;
  for (const item of scored) {
    if (done.length >= T.maxActionsPerThink || item.utility < T.minUtility) break;
    if (saving && item.utility * T.saveRatio < saving.utility) break; // ของที่รอสร้างคุ้มกว่ามาก → เก็บทรัพยากรไว้
    const { opt } = item;
    if (opt.params?.agentId && usedAgents.has(opt.params.agentId)) continue; // คนเดิมถูกใช้ไปแล้วในรอบนี้
    const found = findFeasible(kId, opt);
    if (!found.params) {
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
    if (opt.type === 'build' || opt.type === 'upgradeBuilding' || opt.type === 'claimLand' || opt.type === 'buyLand' || opt.type === 'conquer') {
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
    if (!k.ai?.enabled) continue;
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
    if (id === speakerId || !ctx.state.kingdoms[id].ai?.enabled) continue;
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
  }

  // ผู้ตอบ: เมืองที่พูดด้วย/ถูกเอ่ยชื่อ (ถ้าเปิด AI) | ไม่ระบุใคร → เมือง AI ที่สนิทที่สุด | เมืองที่ผู้เล่นคุมไม่ตอบเอง
  const responder = target ? (ctx.state.kingdoms[target].ai?.enabled ? target : null) : friendliestAi(ctx, kId);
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
  if (!k?.ai?.enabled || !Array.isArray(mem?.replies) || mem.replies.length === 0) return null;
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
      if (!ai.enabled) {
        if (k.statusText !== PLAYER_STATUS) k.statusText = PLAYER_STATUS;
        continue;
      }
      if (k.statusText === PLAYER_STATUS) {
        // AI เพิ่งรับช่วงต่อจากผู้เล่น (เช่น เจ้าของออฟไลน์และเปิด "AI ดูแลตอนออฟไลน์") → บอกสถานะและคิดทันที ไม่รอรอบเดิม
        k.statusText = HANDOVER_STATUS;
        ai.nextThinkAt = ctx.minutes;
      }
      answerPlayers(ctx, kId); // ตอบข้อความผู้เล่นภายในชั่วโมงถัดไป (ไม่รอรอบคิด)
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
  if (!ai.enabled) return { ok: false, reason: 'AI ของเมืองนี้ปิดอยู่ (ผู้เล่นควบคุม)' };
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
  if (!Object.values(ctx.state.kingdoms).some((x) => x.ai?.enabled)) return { ok: false, reason: 'ไม่มีเมืองไหนเปิด AI ไว้คุยด้วย' };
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
const ensureAiView = (k) => (k.ai && typeof k.ai === 'object' ? k.ai : { enabled: true, memory: {} });

export const aiCommands = {
  aiThink: aiThinkCommand,
  aiChat: aiChatCommand,
  say: sayCommand,
};

/** ปุ่ม ⚡ คิดทันที (ไม่มี cooldown ใช้ในเทสต์/ดีบัก): เมืองที่ระบุ หรือทุกเมืองที่เปิด AI */
export function thinkNow(kingdomId) {
  const ctx = simulation.context();
  if (!ctx.world) return [];
  const ids = kingdomId ? [kingdomId] : Object.keys(gameState.kingdoms);
  const results = [];
  for (const kId of ids) {
    const k = gameState.kingdoms[kId];
    if (!k || !ensureAi(k).enabled) continue;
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
