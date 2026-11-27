// ผู้ดูแล: ผู้ช้วย6 — เมืองตัดสินว่าจะรับข้อเสนอ (การค้า/ขายที่ดิน) ไหม ด้วย utility ของตัวเอง
// ทุกฟังก์ชันอ่านอย่างเดียวและไม่สุ่ม (เรียกจาก dryRun ได้ ผลเหมือนเดิมทุกครั้ง)
// relation ส่งเข้ามาจากระบบการทูต เพื่อไม่ให้โมดูลนี้ import ระบบ (กัน import วน)
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { getPersonality } from '@/game/ai/personalities';
import { clamp01, resourceNeed } from '@/game/ai/economyView';
import { freeSpace, storageCap } from '@/game/sim/systems/economy';
import { freeBuildSlots } from '@/game/sim/world/grid';
import { pushEventLog } from '@/game/core/logs';
import { isAutoAi } from '@/game/ai/mode';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// เหตุผลที่ฝ่ายตัดสินปฏิเสธ — ผู้อ่านคือฝ่ายที่ยื่นข้อเสนอ จึงใช้คำกลาง ไม่ใช้ "เรา" (กำกวมว่าเป็นฝ่ายไหน)
export const REJECT_TEXT = Object.freeze({
  relation: 'ความสัมพันธ์ยังไม่ดีพอ',
  war: 'เพิ่งรบกันมา ยังไม่ไว้ใจกัน',
  need: 'ทรัพยากรนี้ต้องใช้เองอยู่',
  capacity: 'คลังเต็ม รับเพิ่มไม่ได้',
  unfair: 'ข้อเสนอยังไม่คุ้ม',
});

/** เวลาพักรบที่เหลือระหว่างสองเมือง (นาที) */
export function truceLeft(ctx, aId, bId) {
  const a = ctx.state.kingdoms[aId];
  const until = num(a?.diplo?.cooldowns?.[`truce:${bId}`]);
  return Math.max(0, until - ctx.minutes);
}

/**
 * อีกฝ่าย (partnerId) ยอมแลกไหม: partner ได้ give และจ่าย get ให้ proposer
 * @param {object} ctx
 * @param {string} partnerId ผู้ตัดสิน
 * @param {string} proposerId ผู้เสนอ
 * @param {{ resource: string, amount: number }} give ที่ผู้เสนอให้
 * @param {{ resource: string, amount: number }} get ที่ผู้เสนอขอ
 * @param {number} relation ความสัมพันธ์ปัจจุบัน
 * @returns {{ accept: boolean, reasonKey?: string, reason?: string, gain: number, cost: number }}
 */
export function evaluateTrade(ctx, partnerId, proposerId, give, get, relation) {
  const D = ctx.balance.diplomacy;
  const T = D.trade;
  const partner = ctx.state.kingdoms[partnerId];
  const p = getPersonality(ctx, partner);
  const V = D.resourceValue;

  const recvNeed = resourceNeed(ctx, partnerId, give.resource);
  const payNeed = resourceNeed(ctx, partnerId, get.resource);
  const gain = give.amount * (V[give.resource] ?? 1) * (1 + T.needWeight * recvNeed);
  const cost = get.amount * (V[get.resource] ?? 1) * (1 + T.needWeight * payNeed);
  const verdict = (reasonKey) => ({ accept: false, reasonKey, reason: REJECT_TEXT[reasonKey], gain, cost });

  if (relation < T.minRelation) return verdict('relation');
  if (truceLeft(ctx, partnerId, proposerId) > 0) return verdict('war');
  const cap = storageCap(ctx, partnerId)[get.resource] ?? 0;
  const after = num(partner.resources?.[get.resource]) - get.amount;
  if (after < cap * T.criticalKeep && payNeed > 0.3) {
    return { ...verdict('need'), reason: `${RESOURCE_LABELS[get.resource] ?? get.resource}มีไม่พอจะแบ่งให้` };
  }
  if (freeSpace(ctx, partnerId, give.resource) < give.amount) return verdict('capacity');

  const baseline = D.relation.baseline;
  const required = Math.max(0.5, p.tradeGreed * (1 - T.relationDiscount * (relation - baseline)));
  if (gain + 1e-9 < cost * required) return verdict('unfair');
  return { accept: true, gain, cost };
}

/** ความขาดแคลนที่ดินของเมือง 0..1 (1 = แทบไม่เหลือที่สร้าง) */
export function landScarcity(ctx, kId) {
  const keep = ctx.balance.diplomacy.land.sellerKeepFreeSlots;
  return clamp01(1 - freeBuildSlots(ctx.world, kId) / Math.max(1, keep * 3));
}

/** ราคาที่ผู้ขายเรียก (ทอง) สำหรับ tiles ช่อง */
export function landPrice(ctx, sellerId, tiles, relation) {
  const L = ctx.balance.diplomacy.land;
  const p = getPersonality(ctx, ctx.state.kingdoms[sellerId]);
  const baseline = ctx.balance.diplomacy.relation.baseline;
  const relationMult = 1 + L.relationMarkup * Math.max(0, baseline - relation);
  const scarcityMult = 1 + L.scarcityMarkup * landScarcity(ctx, sellerId);
  return Math.max(1, Math.ceil(tiles * L.pricePerTile * p.landSale.markup * relationMult * scarcityMult));
}

/**
 * ผู้ขายยอมขายที่ดินไหม
 * @returns {{ accept: boolean, reasonKey?: string, reason?: string }}
 */
export function evaluateLandSale(ctx, sellerId, buyerId, tiles, price, relation) {
  const L = ctx.balance.diplomacy.land;
  const p = getPersonality(ctx, ctx.state.kingdoms[sellerId]);
  const verdict = (reasonKey, reason = REJECT_TEXT[reasonKey]) => ({ accept: false, reasonKey, reason });

  if (relation < Math.max(L.minRelation, p.landSale.minRelation)) return verdict('relation');
  if (truceLeft(ctx, sellerId, buyerId) > 0) return verdict('war');
  if (freeBuildSlots(ctx.world, sellerId) - tiles < L.sellerKeepFreeSlots) {
    return verdict('need', 'ต้องเก็บที่ดินไว้ขยายเมืองเอง');
  }
  if (freeSpace(ctx, sellerId, 'gold') < price) return verdict('capacity', 'คลังทองเต็ม ไม่ต้องการทองเพิ่ม');
  return { accept: true };
}

function relationOf(ctx, a, b) {
  const v = ctx.state.relations?.[[a, b].sort().join('-')];
  return typeof v === 'number' && Number.isFinite(v) ? v : ctx.balance.diplomacy.relation.baseline;
}

/**
 * จุดเดียวที่ตัดสินข้อเสนอจากเมืองอื่น (ใช้ทั้งกับเมือง AI และ "สภาเมือง" ที่ตัดสินแทนผู้เล่นที่ออฟไลน์)
 * รอบหน้าคิวข้อเสนอให้ผู้เล่นกดเองจะเรียกฟังก์ชันนี้เป็นคำแนะนำ
 * @param {string} deciderId เมืองที่ต้องตัดสิน
 * @param {{ type: 'trade', from: string, give: {resource, amount}, get: {resource, amount} }
 *   | { type: 'land', from: string, tiles: number, price: number }} proposal from = ผู้เสนอ
 * @returns {{ accept: boolean, reasonKey?: string, reason?: string }}
 */
export function evaluateProposal(ctx, deciderId, proposal) {
  const relation = relationOf(ctx, deciderId, proposal.from);
  if (proposal.type === 'trade') return evaluateTrade(ctx, deciderId, proposal.from, proposal.give, proposal.get, relation);
  if (proposal.type === 'land') return evaluateLandSale(ctx, deciderId, proposal.from, proposal.tiles, proposal.price, relation);
  return { accept: false, reasonKey: 'unfair', reason: 'ไม่รู้จักข้อเสนอนี้' };
}

/**
 * เมืองที่ผู้เล่นคุมเอง (โหมดที่ปรึกษา/เล่นเอง) ให้ "สภาเมือง" ตัดสินแทนแล้วแจ้งผู้เล่น
 * แจ้งทั้ง toast (ถ้าออนไลน์) และบันทึกของเมืองนั้น (ออฟไลน์อยู่ก็เห็นตอนกลับมา)
 */
export function notifyCouncil(ctx, deciderId, text) {
  const k = ctx.state.kingdoms[deciderId];
  if (ctx.dryRun || !k || isAutoAi(k)) return;
  const message = `🏛️ สภาเมือง [${k.name}] ตัดสินแทน: ${text}`;
  pushEventLog(message, deciderId);
  ctx.emit('toast', { message, tone: 'info', kingdomId: deciderId });
}

/** แจ้งเมืองที่ผู้เล่นคุม (ไม่ใช่ AI เล่นเอง) ว่ามีเรื่องเกิดกับเมืองตัวเอง เช่น ได้รับของขวัญ (เมือง AI ไม่ต้องแจ้ง) */
export function notifyPlayerKingdom(ctx, kingdomId, message, tone = 'info') {
  const k = ctx.state.kingdoms[kingdomId];
  if (ctx.dryRun || !k || isAutoAi(k)) return;
  ctx.emit('toast', { message, tone, kingdomId });
}
