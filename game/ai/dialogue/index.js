// ผู้ดูแล: ผู้ช่วย2 — สร้างข้อความภาษาไทย (ความคิด AI และบทสนทนา) จากเทมเพลตตามบุคลิกและสถานการณ์ (docs/ENGINE.md หัวข้อ 10)
// กติกา: คืนข้อความล้วนเท่านั้น ห้ามมี HTML (UI escapeHtml เอง), สุ่มผ่าน ctx.rng เท่านั้น, ไม่เก็บ state เพิ่ม
// (กันพูดซ้ำโดยดูข้อความล่าสุดของเมืองนั้นใน state.aiChatLogs / state.aiLogs และ ctx.recentChat)
//
// ctx = { state, kingdom, kingdomId?, rng, minutes?, recentChat? } (ส่งมาจากสมอง AI — kingdom ต้องมี id/name/personality)
// เทมเพลตอยู่ใน chat.js / thoughts.js / topics.js / replies.js
import { isWinter } from '@/game/core/clock';
import { VICTORY_BY_KIND } from '@/game/config/victory';
import { CHAT_INTENTS, CHAT_TEMPLATES, REJECT_REASONS } from '@/game/ai/dialogue/chat';
import { NEED_CLOSERS, THOUGHT_CLOSERS, THOUGHT_TEMPLATES } from '@/game/ai/dialogue/thoughts';
import { MAX_TOPIC_LENGTH, TOPIC_KINDS, TOPIC_PHRASE, TOPIC_SENTIMENT, TOPIC_TEMPLATES, classifyTopic, quoteTopic, sanitizeTopic } from '@/game/ai/dialogue/topics';
import { REPLY_INTENTS, REPLY_TEMPLATES, chooseReply } from '@/game/ai/dialogue/replies';
import {
  MAX_TEXT, RATION_TH, amountText, buildingName, cleanText, kingdomName, lootText, personalityOf, pickFresh, poolFor,
  professionName, recentTexts, resourceName, rngOf, techName,
} from '@/game/ai/dialogue/text';

export { CHAT_INTENTS, REPLY_INTENTS, TOPIC_KINDS, MAX_TOPIC_LENGTH, REJECT_REASONS, sanitizeTopic };
export { classifyPlayerText, PLAYER_INTENTS, MAX_PLAYER_TEXT } from '@/game/ai/dialogue/player';
// ข้อความประกาศ/บันทึกของรอบ C (สงคราม คำขาด พันธมิตร สงบศึก ทางชนะ ซีซั่น) + เหตุผลความสัมพันธ์ (§21)
export { diploText, relationReasons, DIPLO_TEXT_KEYS } from '@/game/ai/dialogue/diplomacy';

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const meOf = (ctx) => cleanText(ctx?.kingdom?.name ?? ctx?.kingdom?.id ?? '', 40) || undefined;
const stripEnd = (s) => s.replace(/[\s.!。,]+$/u, '');

function relationOf(state, a, b) {
  const v = state?.relations?.[[a, b].sort().join('-')];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** ชนิดข้อเสนอในคิว (ENGINE.md §17) → คำไทยในประโยค */
const OFFER_TH = { trade: 'ข้อเสนอค้าขาย', land: 'ข้อเสนอซื้อที่ดิน' };

/** ค่าเติมเทมเพลตแชทจาก slot ที่สมอง AI ส่งมา (แปลงรหัสเป็นชื่อไทย) */
function chatSlots(ctx, slots) {
  const st = ctx?.state;
  const give = slots.give && typeof slots.give === 'object' ? slots.give : null;
  const get = slots.get && typeof slots.get === 'object' ? slots.get : null;
  return {
    me: meOf(ctx),
    target: kingdomName(st, slots.target),
    resource: resourceName(slots.resource),
    amount: amountText(slots.amount),
    give: resourceName(give ? give.resource : slots.give),
    giveAmount: amountText(give ? give.amount : slots.giveAmount),
    get: resourceName(get ? get.resource : slots.get),
    getAmount: amountText(get ? get.amount : slots.getAmount),
    building: buildingName(slots.building),
    tech: techName(slots.tech),
    profession: professionName(slots.profession),
    gained: amountText(slots.gained),
    gold: amountText(slots.gold),
    tiles: amountText(slots.tiles),
    added: amountText(slots.added),
    healed: amountText(slots.healed),
    tax: amountText(slots.tax),
    ration: RATION_TH[slots.ration],
    loot: lootText(slots.loot),
    offer: OFFER_TH[slots.kind] ?? 'ข้อเสนอ',
    level: amountText(slots.level),
    // รอบ C (§21)
    ally: kingdomName(st, slots.ally),
    enemy: kingdomName(st, slots.enemy),
    wars: amountText(slots.wars),
    grudgeTiles: amountText(slots.grudgeTiles),
    days: amountText(slots.days),
    victoryTitle: VICTORY_BY_KIND[slots.kind]?.title,
  };
}

/**
 * ความคิดของ AI 1-2 ประโยค อธิบายว่าทำไมเลือกการกระทำนี้ (ไม่แสดงชื่อคำสั่งดิบ)
 * @param {object} ctx
 * @param {{ action?: string, params?: object, label?: string, reasons?: string[], needs?: Record<string, number>, target?: string }} decision
 * @returns {string}
 */
export function composeThought(ctx, decision = {}) {
  const personality = personalityOf(ctx?.kingdom);
  const rng = rngOf(ctx);
  const label = stripEnd(cleanText(decision?.label ?? '', 120));
  const reasons = (Array.isArray(decision?.reasons) ? decision.reasons : [])
    .map((r) => stripEnd(cleanText(r, 120)))
    .filter(Boolean);
  const slots = { me: meOf(ctx), label: label || undefined, reason: reasons[0], reason2: reasons[1] };
  const recent = recentTexts(ctx, 'thought', 6);

  const key = !label ? 'idle' : reasons.length >= 2 ? 'twoReasons' : reasons.length === 1 ? 'oneReason' : 'noReason';
  let text = pickFresh(ctx, poolFor(THOUGHT_TEMPLATES, key, personality), slots, recent);
  if (!text && label) text = `ตัดสินใจ${label}`;
  text ??= 'กำลังประเมินสถานการณ์';

  // ประโยคที่สอง: ความต้องการที่เร่งด่วนที่สุด (ถ้ามี) หรือคำปิดตามบุคลิก
  const needs = decision?.needs && typeof decision.needs === 'object' ? decision.needs : {};
  const urgent = Object.entries(needs)
    .filter(([k, v]) => NEED_CLOSERS[k] && typeof v === 'number' && v >= 0.75)
    .sort((a, b) => b[1] - a[1])[0];
  const closer = urgent ? NEED_CLOSERS[urgent[0]] : rng.pick(THOUGHT_CLOSERS[personality]);
  if (closer && label && rng.chance(urgent ? 0.6 : 0.4) && !text.includes(closer)) text = `${text} ${closer}`;
  return cleanText(text, MAX_TEXT);
}

/**
 * บทพูดในแชทตาม intent (รายชื่อใน CHAT_INTENTS)
 * @param {object} ctx
 * @param {string} intent
 * @param {object} [slots] เช่น { target: 'K2', resource: 'wood', amount: 15, reason: 'need' }
 *   market_buy รับ purpose: 'shortage' (ค่าตั้งต้น ซื้อเพราะขาดแคลน) | 'build' (ทองเหลือ ซื้อวัสดุมาสร้าง, building? = buildingType)
 *   ask_help รับ enemy (รหัสเมือง) = ขอให้ช่วยรบ | reason ของ reject_trade/reject_land/help_refused: REJECT_REASONS (รวม grudge, leader)
 * @returns {string|null} null = intent ไม่รู้จัก หรือ slot ที่ต้องใช้ขาด
 */
export function composeChat(ctx, intent, slots = {}) {
  if (!CHAT_INTENTS.includes(intent)) return null;
  const s = slots && typeof slots === 'object' ? slots : {};
  const effective = intent === 'condemn' && s.won ? 'defend_win' : intent;
  const personality = personalityOf(ctx?.kingdom);
  const values = chatSlots(ctx, s);
  const recent = recentTexts(ctx, 'chat');

  // ซื้อวัสดุเพื่อก่อสร้าง: ใช้เฉพาะประโยคกลุ่มนี้ (ไม่ถอยไปใช้ประโยค "ขาดแคลน" ซึ่งน้ำเสียงไม่ตรง)
  if (effective === 'market_buy' && s.purpose === 'build') {
    return pickFresh(ctx, poolFor(CHAT_TEMPLATES, 'market_buy:build', personality), values, recent);
  }
  // ข้อเสนอหมดเวลา: บอกผลที่สภาเมืองตัดสินแทน (accepted ไม่ใช่ boolean = ประโยคกลาง)
  // ขอให้ช่วยรบ (มี enemy): ใช้ประโยคเรื่องสงครามเท่านั้น
  if (effective === 'ask_help' && s.enemy) {
    return pickFresh(ctx, poolFor(CHAT_TEMPLATES, 'ask_help:war', personality), values, recent);
  }
  if (effective === 'offer_expired' && typeof s.accepted === 'boolean') {
    return pickFresh(ctx, poolFor(CHAT_TEMPLATES, `offer_expired:${s.accepted ? 'accepted' : 'rejected'}`, personality), values, recent);
  }
  if (REJECT_REASONS.includes(s.reason)) {
    const specific = poolFor(CHAT_TEMPLATES, `${effective}:${s.reason}`, personality);
    const text = specific.length ? pickFresh(ctx, specific, values, recent) : null;
    if (text) return text;
  }
  return pickFresh(ctx, poolFor(CHAT_TEMPLATES, effective, personality), values, recent);
}

/** เมืองนี้กำลังเดือดร้อนเรื่องนั้นอยู่หรือไม่ (ท่าที "กังวล") */
function isConcern(kind, ctx) {
  const k = ctx?.kingdom ?? {};
  const minutes = ctx?.minutes ?? ctx?.state?.minutes ?? 0;
  switch (kind) {
    case 'food': return (k.resources?.food ?? Infinity) < Math.max(20, (k.pop ?? 0) * 2);
    case 'health': return (k.sickCount ?? 0) > 0;
    case 'season': return isWinter(minutes);
    case 'happiness': return (k.happiness ?? 100) < 40;
    case 'building': return (k.pop ?? 0) > (k.beds ?? Infinity);
    default: return false;
  }
}

/**
 * ตอบหัวข้อที่ผู้เล่นโยนมา
 * @param {object} ctx
 * @param {string} topic
 * @returns {{ text: string, intent: 'agree'|'disagree'|'concern'|'neutral', sentiment: number, topicKind: string, topic: string }}
 *   sentiment -1..1 = เมืองนี้รู้สึกบวก/ลบกับหัวข้อ (ตามบุคลิก + สภาพเมือง) | topic = หัวข้อที่ทำความสะอาดแล้ว (≤ 200 ตัวอักษร)
 */
export function replyToTopic(ctx, topic) {
  const clean = sanitizeTopic(topic);
  const personality = personalityOf(ctx?.kingdom);
  const rng = rngOf(ctx);
  const k = ctx?.kingdom ?? {};
  const recent = recentTexts(ctx, 'chat');
  const base = { me: meOf(ctx), food: amountText(k.resources?.food), sick: amountText(k.sickCount) };

  if (!clean) {
    const text = pickFresh(ctx, poolFor(TOPIC_TEMPLATES, 'empty', personality), base, recent) ?? 'วันนี้มีเรื่องอะไรน่าคุยบ้าง';
    return { text, intent: 'neutral', sentiment: 0, topicKind: 'general', topic: '' };
  }

  const kind = classifyTopic(clean);
  const concern = isConcern(kind, ctx);
  let sentiment = TOPIC_SENTIMENT[kind][personality] + rng.float(-0.1, 0.1);
  if (concern) sentiment = Math.max(sentiment, 0.3);
  sentiment = Math.round(clamp(sentiment, -1, 1) * 100) / 100;
  const stance = concern ? 'concern' : sentiment >= 0.25 ? 'agree' : sentiment <= -0.25 ? 'disagree' : 'neutral';

  const slots = { ...base, topic: quoteTopic(clean), topicPhrase: TOPIC_PHRASE[kind] };
  // ประโยคเฉพาะประเภทหัวข้อมีน้ำหนักสองเท่าของประโยคกลาง
  const specific = poolFor(TOPIC_TEMPLATES, `${kind}:${stance}`, personality);
  const pool = [...specific, ...specific, ...poolFor(TOPIC_TEMPLATES, stance, personality)];
  const text = pickFresh(ctx, pool, slots, recent) ?? `รับทราบเรื่อง "${slots.topic}" แล้ว`;
  return { text, intent: stance, sentiment, topicKind: kind, topic: clean };
}

/**
 * ตอบข้อความของเมืองอื่น (บทพูดตามอารมณ์ ไม่ได้ตัดสินผลการค้า/ซื้อที่)
 * @param {object} ctx
 * @param {{ kingdomId?: string, sender?: string, message?: string, intent?: string, purpose?: string }} message
 *   ซื้อวัสดุมาก่อสร้าง: ส่ง intent 'market_buy' + purpose 'build' หรือ intent ที่บันทึกในแชทเป็น 'market_buy_build'
 * @returns {{ text: string, intent: string } | null} null = ข้อความของตัวเอง หรือไม่มีอะไรจะตอบ
 */
export function replyToMessage(ctx, message) {
  const k = ctx?.kingdom;
  if (!k || !message || typeof message !== 'object') return null;
  if (message.kingdomId && message.kingdomId === k.id) return null;

  const senderId = message.kingdomId && ctx.state?.kingdoms?.[message.kingdomId] ? message.kingdomId : null;
  const senderName = senderId ? kingdomName(ctx.state, senderId) : cleanText(message.sender ?? '', 40);
  if (!senderName) return null;

  const personality = personalityOf(k);
  const buildPurchase = message.intent === 'market_buy_build' || (message.intent === 'market_buy' && message.purpose === 'build');
  const choice = chooseReply({
    incoming: buildPurchase ? 'market_buy' : message.intent,
    purpose: buildPurchase ? 'build' : message.purpose,
    relation: senderId ? relationOf(ctx.state, k.id, senderId) : 0,
    personality,
    food: k.resources?.food ?? 0,
    mentionsUs: typeof message.message === 'string' && Boolean(k.name) && message.message.includes(k.name),
  });

  const text = choice.chat
    ? composeChat(ctx, choice.chat, { target: senderId ?? senderName, ...choice.slots })
    : pickFresh(ctx, poolFor(REPLY_TEMPLATES, choice.pool, personality), {
      me: meOf(ctx),
      target: senderName,
      pop: amountText(k.pop),
      food: amountText(k.resources?.food),
      happy: amountText(k.happiness),
    }, recentTexts(ctx, 'chat'));
  return text ? { text, intent: choice.intent } : null;
}
