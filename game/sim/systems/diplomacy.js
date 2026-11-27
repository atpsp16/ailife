// ผู้ดูแล: ผู้ช้วย6 — ความสัมพันธ์ ของขวัญ การค้า + command gift/trade
// - ความสัมพันธ์ -100..100 เก็บใน gameState.relations (key เรียงตัวอักษร) ค่อยๆ กลับหาค่ากลางทุกเที่ยงคืน
// - ของขวัญ/การค้าโอนผ่าน transferResource ของเศรษฐกิจ จึงไม่เกินคลังผู้รับ (QA giftOverCap)
// - การค้า: อีกฝ่ายตัดสินด้วย utility ของตัวเอง (game/ai/negotiation.js) ไม่ใช่สำเร็จเสมอ
// กล่องข้อมูล kingdom.diplo = { cooldowns: { 'buyLand:K2': นาที, war: นาที, 'truce:K3': นาที }, weariness, recent[], gifts[], inbox[] }
import { BALANCE } from '@/game/config/balance';
import { RESOURCE_KEYS, RESOURCE_LABELS } from '@/game/config/buildings';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { resourceNeed } from '@/game/ai/economyView';
import { getPersonality } from '@/game/ai/personalities';
import { evaluateProposal, notifyPlayerKingdom } from '@/game/ai/negotiation';
import { pushEventLog, pushKingdomLog } from '@/game/core/logs';
import { EVENTS } from '@/game/core/events';
import { nextId } from '@/game/core/ids';
import { speak } from '@/game/ai/speech';
import { isAutoAi } from '@/game/ai/mode';
import { canAfford, exchangeResources, exchangeStatus, freeSpace, notEnoughReason, transferResource } from '@/game/sim/systems/economy';

const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ============================================================================
// ความสัมพันธ์
// ============================================================================

export function getRelationKey(a, b) {
  return [a, b].sort().join('-');
}

/** ความสัมพันธ์ปัจจุบัน (คู่ที่ยังไม่มีค่า = ค่ากลาง) */
export function getRelation(state, a, b) {
  const v = state?.relations?.[getRelationKey(a, b)];
  return typeof v === 'number' && Number.isFinite(v) ? v : BALANCE.diplomacy.relation.baseline;
}

/** สร้าง/ซ่อมกล่อง kingdom.diplo (เรียกซ้ำได้) */
export function ensureDiplo(kingdom) {
  if (!kingdom.diplo || typeof kingdom.diplo !== 'object') kingdom.diplo = {};
  const d = kingdom.diplo;
  if (!d.cooldowns || typeof d.cooldowns !== 'object') d.cooldowns = {};
  if (typeof d.weariness !== 'number' || !Number.isFinite(d.weariness)) d.weariness = 0;
  if (!Array.isArray(d.recent)) d.recent = [];
  if (!Array.isArray(d.gifts)) d.gifts = [];
  if (!Array.isArray(d.inbox)) d.inbox = []; // คิวข้อเสนอที่รอผู้เล่นตอบ (ดูหัวข้อคิวข้อเสนอ)
  return d;
}

function remember(ctx, kId, otherId, actorId, delta, reason) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return;
  const d = ensureDiplo(k);
  d.recent.unshift({ with: otherId, actor: actorId, delta: round1(delta), reason, minutes: ctx.minutes });
  const limit = ctx.balance.diplomacy.relation.memorySize;
  if (d.recent.length > limit) d.recent.length = limit;
}

/**
 * ปรับความสัมพันธ์ (clamp -100..100) และจำเหตุการณ์ไว้ให้ AI ใช้ (ยกเว้นการ decay)
 * a = ฝ่ายที่ลงมือ (ผู้ให้/ผู้ซื้อ/ผู้บุก) จะถูกจำเป็น actor ใน diplo.recent ของทั้งสองเมือง
 * @param {string} reason key สั้นๆ เช่น 'gift' | 'trade' | 'land' | 'war' | 'refuse' | 'topic' (ไม่แสดงผู้เล่น)
 * @returns {number} ค่าใหม่
 */
export function adjustRelation(ctx, a, b, delta, reason = 'other') {
  const before = getRelation(ctx.state, a, b);
  if (a === b || !ctx.state.kingdoms[a] || !ctx.state.kingdoms[b] || !Number.isFinite(delta) || delta === 0) return before;
  const R = ctx.balance.diplomacy.relation;
  const after = round1(clamp(before + delta, R.min, R.max));
  ctx.state.relations[getRelationKey(a, b)] = after;
  if (reason !== 'decay' && after !== before) {
    remember(ctx, a, b, a, after - before, reason);
    remember(ctx, b, a, a, after - before, reason);
  }
  return after;
}

/** ค่ากลางที่ความสัมพันธ์ของคู่นี้ค่อยๆ กลับไปหา = baseline + relationBias ของบุคลิกทั้งสองฝ่าย */
export function relationTarget(ctx, a, b) {
  const R = ctx.balance.diplomacy.relation;
  const bias = getPersonality(ctx, ctx.state.kingdoms[a]).relationBias + getPersonality(ctx, ctx.state.kingdoms[b]).relationBias;
  return clamp(R.baseline + bias, R.min, R.max);
}

/**
 * บันทึกเหตุการณ์ลงบันทึกของอาณาจักรนั้นอย่างเดียว (ไม่ซ้ำในบันทึกรวมทั้งโลก) ให้ฝ่ายที่ถูกกระทำ
 * (ผู้รับของขวัญ คู่ค้า ผู้ขายที่ดิน) เห็นในแท็บ "อาณาจักรของคุณ" แม้ออฟไลน์อยู่
 */
export function logForKingdom(ctx, kingdomId, text) {
  if (ctx.dryRun || !ctx.state.kingdoms[kingdomId]) return;
  pushKingdomLog(text, kingdomId); // เข้าแท็บ "อาณาจักรของคุณ" ทันที (server ส่งต่อใน tick)
}

/** คู่อาณาจักรทั้งหมด (ลำดับคงที่) */
export function kingdomPairs(state) {
  const ids = Object.keys(state.kingdoms).sort();
  const pairs = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]]);
  return pairs;
}

// ============================================================================
// cooldown (เก็บเป็นนาทีที่หมดเวลาใน kingdom.diplo.cooldowns)
// ============================================================================

const cooldownKey = (type, otherId) => (otherId ? `${type}:${otherId}` : type);

/** นาทีที่ยังต้องรอ (0 = ทำได้) อ่านอย่างเดียว */
export function cooldownLeft(ctx, kingdomId, type, otherId = null) {
  const until = num(ctx.state.kingdoms[kingdomId]?.diplo?.cooldowns?.[cooldownKey(type, otherId)]);
  return Math.max(0, until - ctx.minutes);
}

export function setCooldown(ctx, kingdomId, type, otherId, days) {
  const k = ctx.state.kingdoms[kingdomId];
  if (!k || !(days > 0)) return;
  ensureDiplo(k).cooldowns[cooldownKey(type, otherId)] = ctx.minutes + Math.round(days * MINUTES_PER_DAY);
}

/** "อีก 1 วัน 3 ชม." */
export function formatWait(minutes) {
  const m = Math.max(0, Math.ceil(minutes));
  const days = Math.floor(m / MINUTES_PER_DAY);
  const hours = Math.ceil((m % MINUTES_PER_DAY) / 60);
  if (days > 0) return hours > 0 ? `อีก ${days} วัน ${hours} ชม.` : `อีก ${days} วัน`;
  return `อีก ${Math.max(1, hours)} ชม.`;
}

// ============================================================================
// ตัวช่วยตรวจ params
// ============================================================================

function checkTarget(ctx, to) {
  if (typeof to !== 'string' || !ctx.state.kingdoms[to]) return 'ไม่พบเมืองปลายทาง';
  if (to === ctx.kingdomId) return 'ทำกับเมืองตัวเองไม่ได้';
  return null;
}

/** ตรวจ { resource, amount } คืน { resource, amount } หรือ { error } */
function readBundle(bundle, maxAmount) {
  const resource = bundle?.resource;
  if (!RESOURCE_KEYS.includes(resource)) return { error: 'ไม่รู้จักทรัพยากรนี้' };
  const amount = Math.floor(Number(bundle?.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > maxAmount) return { error: `จำนวนต้องเป็นจำนวนเต็ม 1–${maxAmount}` };
  return { resource, amount };
}

const resName = (key) => RESOURCE_LABELS[key] ?? key;

// ============================================================================
// ของขวัญ
// ============================================================================

/** ความสัมพันธ์ที่ผู้รับจะเพิ่มให้เมื่อได้ของขวัญนี้ (ลดลงเมื่อส่งถี่) */
export function giftRelationGain(ctx, fromId, toId, resource, amount, receiverNeed = 0) {
  const G = ctx.balance.diplomacy.gift;
  const value = amount * (ctx.balance.diplomacy.resourceValue[resource] ?? 1) * (1 + G.needBonus * receiverNeed);
  const since = ctx.minutes - G.spamWindowDays * MINUTES_PER_DAY;
  const repeats = (ctx.state.kingdoms[fromId]?.diplo?.gifts || []).filter((g) => g.to === toId && g.minutes > since).length;
  const raw = value * G.relationPerValue * G.spamFactor ** repeats;
  return Math.round(clamp(raw, repeats > 0 ? 0 : G.minRelationGain, G.maxRelationGain));
}

function giftCommand(ctx, params) {
  const G = ctx.balance.diplomacy.gift;
  const fromId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.to);
  if (targetError) return { ok: false, reason: targetError };
  const bundle = readBundle(params, G.maxAmount);
  if (bundle.error) return { ok: false, reason: bundle.error };
  const toId = params.to;
  const from = ctx.kingdom;
  const to = ctx.state.kingdoms[toId];
  const { resource } = bundle;

  if (!canAfford(from, { [resource]: bundle.amount })) {
    return { ok: false, reason: notEnoughReason(from, { [resource]: bundle.amount }, `${resName(resource)}ในคลังไม่พอ`) };
  }
  const space = Math.floor(freeSpace(ctx, toId, resource));
  if (space < 1) return { ok: false, reason: `คลัง${resName(resource)}ของ ${to.name} เต็มแล้ว` };
  const amount = Math.min(bundle.amount, space);
  const gain = giftRelationGain(ctx, fromId, toId, resource, amount, resourceNeed(ctx, toId, resource));

  if (ctx.dryRun) return { ok: true, data: { amount, relationGain: gain } };

  const moved = transferResource(ctx, fromId, toId, resource, amount, 'gift');
  if (moved <= 0) return { ok: false, reason: `ส่ง${resName(resource)}ให้ ${to.name} ไม่สำเร็จ` };
  const d = ensureDiplo(from);
  d.gifts.push({ to: toId, minutes: ctx.minutes });
  const relation = adjustRelation(ctx, fromId, toId, gain, 'gift');
  speak(ctx, toId, 'thank', { target: fromId, resource, amount: moved });
  const receivedText = `🎁 [${from.name}] ส่ง${resName(resource)} ${moved} หน่วยให้เมืองคุณ — ความสัมพันธ์ ${gain > 0 ? `+${gain}` : 'เท่าเดิม'}`;
  logForKingdom(ctx, toId, receivedText);
  notifyPlayerKingdom(ctx, toId, receivedText);
  return {
    ok: true,
    message: `🎁 [${from.name}] ส่ง${resName(resource)} ${moved} หน่วยให้ [${to.name}] — ความสัมพันธ์ ${gain > 0 ? `+${gain}` : 'เท่าเดิม'}`,
    data: { amount: moved, relationGain: gain, relation },
  };
}

// ============================================================================
// คิวข้อเสนอ (ENGINE §17): ข้อเสนอการค้า/ซื้อที่ดินถึงเมืองที่ผู้เล่นคุมอยู่ (ai.mode ไม่ใช่ auto — §19) รอผู้เล่นตอบ
// kingdom.diplo.inbox = [{ id, type: 'trade'|'land', from, terms, createdAt, expiresAt }] (นาทีเกม)
//   terms มุมผู้เสนอ: trade = { give: {resource, amount}, get: {resource, amount} } | land = { tiles, price }
// ตอบเองด้วยคำสั่ง respondOffer | หมดเวลา (offers.expireHours) → สภาเมืองตัดสินแทนด้วย evaluateProposal
// AI กลับมาดูแลเมือง (ai.mode = auto) → AI ตัดสินข้อเสนอที่ค้างทันทีในชั่วโมงถัดไป
// เมือง AI ยื่นข้อเสนอการค้าถึงเมืองผู้เล่นเดียวกันได้ ≤ 1 ครั้งต่อ offers.aiTradeGapDays (cooldown 'tradeOffer' ของผู้เสนอ)
// ============================================================================

/** เมืองนี้ผู้เล่นคุมอยู่ตอนนี้ (โหมดที่ปรึกษา/เล่นเอง) → ข้อเสนอเข้าคิวรอผู้เล่นตอบ */
export const isPlayerControlled = (kingdom) => Boolean(kingdom) && !isAutoAi(kingdom);

/** ข้อเสนอที่ fromId ยื่นถึง toId ที่ยังค้างอยู่ (type ไม่ใส่ = ชนิดไหนก็ได้) อ่านอย่างเดียว */
export function pendingOffer(state, toId, fromId, type = null) {
  const inbox = state?.kingdoms?.[toId]?.diplo?.inbox;
  if (!Array.isArray(inbox)) return null;
  return inbox.find((o) => o.from === fromId && (!type || o.type === type)) ?? null;
}

// ชนิดข้อเสนอ → { proposal(offer), describe(ctx, offer, toId), check(ctx, offer, toId), execute(ctx, offer, toId), onReject?(ctx, offer, toId) }
// ที่ดินลงทะเบียนจาก territory.js (กัน import วน)
const OFFER_HANDLERS = {};
export function registerOfferHandler(type, handler) {
  OFFER_HANDLERS[type] = handler;
}

/** แจ้งเจ้าของอาณาจักร: บันทึกของอาณาจักรนั้น + toast เฉพาะเจ้าของ */
function notifyOwner(ctx, kingdomId, message, tone = 'info') {
  if (ctx.dryRun || !ctx.state.kingdoms[kingdomId]) return;
  pushKingdomLog(message, kingdomId);
  ctx.emit(EVENTS.TOAST, { message, tone, kingdomId, ownerOnly: true });
}

/**
 * ยื่นข้อเสนอเข้าคิวของ toId (ผู้เสนอ+ชนิดเดิมซ้ำ = แทนที่ของเก่า) | dryRun ตรวจอย่างเดียว
 * @returns {{ ok: boolean, reason?: string, offer?: object }}
 */
export function queueOffer(ctx, toId, type, fromId, terms) {
  const O = ctx.balance.diplomacy.offers;
  const to = ctx.state.kingdoms[toId];
  const inbox = Array.isArray(to?.diplo?.inbox) ? to.diplo.inbox : [];
  const replacing = inbox.find((o) => o.from === fromId && o.type === type);
  if (!replacing && inbox.length >= O.maxInbox) return { ok: false, reason: `${to.name} มีข้อเสนอค้างตอบเต็มคิวแล้ว (${O.maxInbox} รายการ) ลองใหม่ภายหลัง` };
  if (ctx.dryRun) return { ok: true };
  const d = ensureDiplo(to);
  const offer = { id: nextId('offer'), type, from: fromId, terms, createdAt: ctx.minutes, expiresAt: ctx.minutes + Math.round(O.expireHours * 60) };
  d.inbox = d.inbox.filter((o) => o !== replacing);
  d.inbox.push(offer);
  const text = OFFER_HANDLERS[type]?.describe(ctx, offer, toId) ?? 'ข้อเสนอใหม่';
  notifyOwner(ctx, toId, `📨 ${text} — ตอบได้ที่หน้าต่างการทูต (${formatWait(offer.expiresAt - ctx.minutes)} สภาเมืองจะตัดสินแทน)`);
  return { ok: true, offer };
}

function removeOffer(kingdom, offerId) {
  const d = ensureDiplo(kingdom);
  d.inbox = d.inbox.filter((o) => o.id !== offerId);
}

/**
 * ตัดสินข้อเสนอที่ค้าง (ใช้ทั้งผู้เล่นกดเอง สภาเมืองตอนหมดเวลา และ AI ที่กลับมาดูแลเมือง)
 * ตอบรับแต่ทำไม่ได้แล้ว (ของ/ที่ดินไม่พอ) = ล้มพร้อมเหตุผล | ผลแจ้งทั้งสองฝั่ง
 * @param {'player'|'council'|'ai'} by
 * @returns {{ ok: boolean, accepted: boolean, text: string }} text = ข้อความฝั่งผู้ตัดสิน
 */
function settleOffer(ctx, toId, offer, accept, by, reason = '') {
  const handler = OFFER_HANDLERS[offer.type];
  const to = ctx.state.kingdoms[toId];
  const from = ctx.state.kingdoms[offer.from];
  removeOffer(to, offer.id);
  if (!handler || !from) return { ok: true, accepted: false, text: `ข้อเสนอถูกยกเลิก (ไม่พบผู้เสนอ)` };
  const deal = handler.describe(ctx, offer, toId);
  const who = by === 'council' ? `🏛️ สภาเมือง [${to.name}] ตัดสินแทน (ไม่มีคำตอบใน ${ctx.balance.diplomacy.offers.expireHours} ชม.): ` : by === 'ai' ? `🤖 [${to.name}] (AI ดูแลเมือง) ` : '';
  // ฝ่ายผู้เสนอ (ถ้าเป็นเมือง AI) พูดถึงผลในแชท — AI ที่เพิ่งรับช่วงเมืองพูดเองแทน (handler.speak) จึงไม่พูดซ้ำ
  const proposerSays = (accepted) => {
    if (by === 'ai') return;
    const intent = by === 'council' ? 'offer_expired' : accepted ? 'offer_accepted' : 'offer_declined';
    speak(ctx, offer.from, intent, { target: toId, kind: offer.type, ...(by === 'council' ? { accepted } : {}) });
  };
  if (accept) {
    const res = handler.execute(ctx, offer, toId);
    if (res.ok) {
      notifyOwner(ctx, offer.from, `✅ [${to.name}] ตอบรับข้อเสนอของคุณ: ${res.proposerText}`, 'ok');
      proposerSays(true);
      return { ok: true, accepted: true, text: `${who}${res.receiverText}` };
    }
    reason = res.reason;
  } else {
    handler.onReject?.(ctx, offer, toId, by);
  }
  const because = reason ? ` เพราะ${reason}` : '';
  notifyOwner(ctx, offer.from, `❌ [${to.name}] ไม่รับข้อเสนอของคุณ (${deal})${because}`, 'warn');
  proposerSays(false);
  return { ok: true, accepted: false, text: `${who}❌ [${to.name}] ไม่รับข้อเสนอ: ${deal}${because}` };
}

/** สภาเมือง/AI ตัดสินข้อเสนอด้วย utility ของเมืองเอง (evaluateProposal) */
function decideOffer(ctx, toId, offer, by) {
  const handler = OFFER_HANDLERS[offer.type];
  const verdict = handler ? evaluateProposal(ctx, toId, handler.proposal(offer)) : { accept: false, reason: 'ไม่รู้จักข้อเสนอนี้' };
  const result = settleOffer(ctx, toId, offer, verdict.accept, by, verdict.accept ? '' : verdict.reason);
  if (by === 'ai' && handler?.speak) handler.speak(ctx, offer, toId, result.accepted, verdict.reasonKey);
  pushEventLog(result.text, toId);
  if (by === 'council') ctx.emit(EVENTS.TOAST, { message: result.text, tone: 'info', kingdomId: toId, ownerOnly: true });
  return result;
}

/** คำสั่ง respondOffer { offerId, accept } — ตอบข้อเสนอในคิวของอาณาจักรตัวเอง (dryRun ไม่แก้ state ไม่สุ่ม) */
function respondOfferCommand(ctx, params) {
  const kId = ctx.kingdomId;
  const inbox = Array.isArray(ctx.kingdom.diplo?.inbox) ? ctx.kingdom.diplo.inbox : [];
  const offer = inbox.find((o) => o.id === params?.offerId);
  if (!offer) return { ok: false, reason: 'ไม่พบข้อเสนอนี้ (อาจตอบไปแล้วหรือหมดเวลาแล้ว)' };
  if (typeof params.accept !== 'boolean') return { ok: false, reason: 'ต้องเลือกรับหรือปฏิเสธข้อเสนอ' };
  if (!(offer.expiresAt > ctx.minutes)) return { ok: false, reason: 'ข้อเสนอนี้หมดเวลาแล้ว สภาเมืองกำลังตัดสินแทน' };
  const handler = OFFER_HANDLERS[offer.type];
  if (!handler) return { ok: false, reason: 'ไม่รู้จักข้อเสนอนี้' };
  if (!ctx.state.kingdoms[offer.from]) return { ok: false, reason: 'ไม่พบเมืองที่ยื่นข้อเสนอแล้ว' };
  if (params.accept) {
    const check = handler.check(ctx, offer, kId);
    if (!check.ok) return { ok: false, reason: check.reason };
  }
  if (ctx.dryRun) return { ok: true };
  const result = settleOffer(ctx, kId, offer, params.accept, 'player');
  return { ok: true, message: result.text, data: { accepted: result.accepted } };
}

// ============================================================================
// การค้า (อีกฝ่ายต้องยอม — เมืองที่ผู้เล่นคุมอยู่: เข้าคิวรอผู้เล่นตอบ)
// ============================================================================

/** แลกของทั้งสองทางแบบทั้งหมดหรือไม่มีเลย (exchangeResources ของเศรษฐกิจ) + ความสัมพันธ์ */
function doTrade(ctx, meId, partnerId, give, get) {
  const T = ctx.balance.diplomacy.trade;
  const res = exchangeResources(ctx, meId, partnerId, give, get, 'trade');
  if (!res.ok) return { ok: false, reason: res.reason };
  adjustRelation(ctx, meId, partnerId, T.relationOnAccept, 'trade');
  return { ok: true, sent: give.amount, received: get.amount };
}

const tradeText = (give, get) => `ให้${resName(give.resource)} ${give.amount} แลก${resName(get.resource)} ${get.amount}`;

registerOfferHandler('trade', {
  proposal: (offer) => ({ type: 'trade', from: offer.from, give: offer.terms.give, get: offer.terms.get }),
  describe: (ctx, offer) => `[${ctx.state.kingdoms[offer.from]?.name ?? offer.from}] ขอค้าขาย: ${tradeText(offer.terms.give, offer.terms.get)} ของเรา`,
  check: (ctx, offer, toId) => exchangeStatus(ctx, offer.from, toId, offer.terms.give, offer.terms.get),
  execute(ctx, offer, toId) {
    const { give, get } = offer.terms;
    const res = doTrade(ctx, offer.from, toId, give, get);
    if (!res.ok) return res;
    const T = ctx.balance.diplomacy.trade;
    const from = ctx.state.kingdoms[offer.from];
    const to = ctx.state.kingdoms[toId];
    return {
      ok: true,
      receiverText: `🤝 [${to.name}] ให้${resName(get.resource)} ${get.amount} แลก${resName(give.resource)} ${give.amount} กับ [${from.name}] — ความสัมพันธ์ +${T.relationOnAccept}`,
      proposerText: `ได้${resName(get.resource)} ${get.amount} แลก${resName(give.resource)} ${give.amount} — ความสัมพันธ์ +${T.relationOnAccept}`,
    };
  },
  speak(ctx, offer, toId, accepted, reasonKey) {
    const { give, get } = offer.terms;
    if (accepted) speak(ctx, toId, 'accept_trade', { target: offer.from, give: give.resource, giveAmount: give.amount, get: get.resource, getAmount: get.amount });
    else speak(ctx, toId, 'reject_trade', { target: offer.from, reason: reasonKey });
  },
});

function tradeCommand(ctx, params) {
  const T = ctx.balance.diplomacy.trade;
  const meId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.to);
  if (targetError) return { ok: false, reason: targetError };
  const give = readBundle(params.give, T.maxAmount);
  if (give.error) return { ok: false, reason: `ของที่ให้: ${give.error}` };
  const get = readBundle(params.get, T.maxAmount);
  if (get.error) return { ok: false, reason: `ของที่ขอ: ${get.error}` };
  if (give.resource === get.resource) return { ok: false, reason: 'ต้องแลกทรัพยากรต่างชนิดกัน' };

  const partnerId = params.to;
  const me = ctx.kingdom;
  const partner = ctx.state.kingdoms[partnerId];
  if (!canAfford(me, { [give.resource]: give.amount })) {
    return { ok: false, reason: notEnoughReason(me, { [give.resource]: give.amount }, `${resName(give.resource)}ในคลังไม่พอ`) };
  }
  if (!canAfford(partner, { [get.resource]: get.amount })) {
    return { ok: false, reason: `${partner.name} มี${resName(get.resource)}ไม่พอ` };
  }
  // ต้องรับของได้ครบทั้งสองฝั่ง (คิดคลังสุทธิ) ไม่งั้นจะแลกได้ข้างเดียว
  const status = exchangeStatus(ctx, meId, partnerId, give, get);
  if (!status.ok) return { ok: false, reason: status.reason };

  const proposal = { type: 'trade', from: meId, give, get };
  if (isPlayerControlled(partner)) {
    // ผู้เล่นคุมเมืองนั้นอยู่ → เข้าคิวรอผู้เล่นตอบ (advice = สภาเมืองจะตัดสินอย่างไรถ้าไม่มีคำตอบ)
    // เมือง AI ยื่นถึงผู้เล่นคนเดิมได้ไม่ถี่กว่า aiTradeGapDays (ผู้เล่นยื่นหากันเองไม่จำกัด — มีคิว/แทนที่ของเก่าอยู่แล้ว)
    const gapped = isAutoAi(me);
    const wait = gapped ? cooldownLeft(ctx, meId, 'tradeOffer', partnerId) : 0;
    if (wait > 0) return { ok: false, reason: `เพิ่งยื่นข้อเสนอการค้าถึง ${partner.name} ไป รอ${formatWait(wait)}` };
    const queued = queueOffer(ctx, partnerId, 'trade', meId, { give, get });
    if (!queued.ok) return queued;
    if (gapped && !ctx.dryRun) setCooldown(ctx, meId, 'tradeOffer', partnerId, ctx.balance.diplomacy.offers.aiTradeGapDays);
    if (ctx.dryRun) {
      const advice = evaluateProposal(ctx, partnerId, proposal);
      return { ok: true, data: { queued: true, advice: { accept: advice.accept, reason: advice.reason } } };
    }
    return {
      ok: true,
      message: `📨 [${me.name}] ยื่นข้อเสนอการค้าถึง [${partner.name}]: ${tradeText(give, get)} — รอคำตอบ (${formatWait(queued.offer.expiresAt - ctx.minutes)})`,
      data: { queued: true, offerId: queued.offer.id },
    };
  }

  const verdict = evaluateProposal(ctx, partnerId, proposal);
  if (!verdict.accept) {
    if (!ctx.dryRun) speak(ctx, partnerId, 'reject_trade', { target: meId, reason: verdict.reasonKey });
    return { ok: false, reason: `${partner.name} ปฏิเสธการค้า: ${verdict.reason}`, data: { rejected: true, reasonKey: verdict.reasonKey } };
  }
  if (ctx.dryRun) return { ok: true, data: { gain: verdict.gain, cost: verdict.cost } };

  const done = doTrade(ctx, meId, partnerId, give, get);
  if (!done.ok) return { ok: false, reason: done.reason };
  speak(ctx, partnerId, 'accept_trade', { target: meId, give: give.resource, giveAmount: done.sent, get: get.resource, getAmount: done.received });
  logForKingdom(ctx, partnerId, `🤝 [${partner.name}] ให้${resName(get.resource)} ${done.received} แลก${resName(give.resource)} ${done.sent} กับ [${me.name}] — ความสัมพันธ์ +${T.relationOnAccept}`);
  return {
    ok: true,
    message: `🤝 [${me.name}] แลก${resName(give.resource)} ${done.sent} กับ${resName(get.resource)} ${done.received} ของ [${partner.name}] — ความสัมพันธ์ +${T.relationOnAccept}`,
    data: { sent: done.sent, received: done.received },
  };
}

// ============================================================================
// ระบบ
// ============================================================================

export const diplomacySystem = {
  id: 'diplomacy',

  onReset(ctx) {
    if (!ctx.state.relations || typeof ctx.state.relations !== 'object') ctx.state.relations = {};
    for (const k of Object.values(ctx.state.kingdoms)) ensureDiplo(k);
    const baseline = ctx.balance.diplomacy.relation.baseline;
    for (const [a, b] of kingdomPairs(ctx.state)) {
      const key = getRelationKey(a, b);
      if (typeof ctx.state.relations[key] !== 'number' || !Number.isFinite(ctx.state.relations[key])) ctx.state.relations[key] = baseline;
    }
  },

  /** คิวข้อเสนอ: หมดเวลา → สภาเมืองตัดสินแทน | เมืองที่ AI กลับมาดูแลแล้ว → AI ตัดสินข้อเสนอที่ค้างทันที */
  onHour(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms).sort()) {
      const k = ctx.state.kingdoms[kId];
      const inbox = k.diplo?.inbox;
      if (!Array.isArray(inbox) || inbox.length === 0) continue;
      const aiNow = !isPlayerControlled(k);
      for (const offer of [...inbox]) {
        if (aiNow) decideOffer(ctx, kId, offer, 'ai');
        else if (!(offer.expiresAt > ctx.minutes)) decideOffer(ctx, kId, offer, 'council');
      }
    }
  },

  onDay(ctx) {
    const R = ctx.balance.diplomacy.relation;
    for (const [a, b] of kingdomPairs(ctx.state)) {
      const v = getRelation(ctx.state, a, b);
      const target = relationTarget(ctx, a, b);
      if (v > target) adjustRelation(ctx, a, b, -Math.min(R.decayPerDay, v - target), 'decay');
      else if (v < target) adjustRelation(ctx, a, b, Math.min(R.recoverPerDay, target - v), 'decay');
    }
    const G = ctx.balance.diplomacy.gift;
    const giftSince = ctx.minutes - G.spamWindowDays * MINUTES_PER_DAY;
    for (const k of Object.values(ctx.state.kingdoms)) {
      const d = ensureDiplo(k);
      for (const [key, until] of Object.entries(d.cooldowns)) if (!(until > ctx.minutes)) delete d.cooldowns[key];
      d.gifts = d.gifts.filter((g) => g.minutes > giftSince);
    }
  },
};

export const diplomacyCommands = {
  gift: giftCommand,
  trade: tradeCommand,
  respondOffer: respondOfferCommand,
};
