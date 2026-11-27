// ผู้ดูแล: ผู้ช้วย6 — เมืองตัดสินว่าจะรับข้อเสนอ (การค้า/ขายที่ดิน) ไหม ด้วย utility ของตัวเอง
// ทุกฟังก์ชันอ่านอย่างเดียวและไม่สุ่ม (เรียกจาก dryRun ได้ ผลเหมือนเดิมทุกครั้ง)
// relation ส่งเข้ามาจากระบบการทูต เพื่อไม่ให้โมดูลนี้ import ระบบ (กัน import วน)
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { getPersonality } from '@/game/ai/personalities';
import { clamp01, resourceNeed, surplusAmount } from '@/game/ai/economyView';
import { freeSpace, storageCap } from '@/game/sim/systems/economy';
import { freeBuildSlots } from '@/game/sim/world/grid';
import { pushEventLog } from '@/game/core/logs';
import { isAutoAi, isPlayerWar } from '@/game/ai/mode';
import { VICTORY_KINDS, victoryNumbers } from '@/game/config/victory';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// เหตุผลที่ฝ่ายตัดสินปฏิเสธ — ผู้อ่านคือฝ่ายที่ยื่นข้อเสนอ จึงใช้คำกลาง ไม่ใช้ "เรา" (กำกวมว่าเป็นฝ่ายไหน)
export const REJECT_TEXT = Object.freeze({
  relation: 'ความสัมพันธ์ยังไม่ดีพอ',
  war: 'เพิ่งรบกันมา ยังไม่ไว้ใจกัน',
  need: 'ทรัพยากรนี้ต้องใช้เองอยู่',
  capacity: 'คลังเต็ม รับเพิ่มไม่ได้',
  unfair: 'ข้อเสนอยังไม่คุ้ม',
  grudge: 'ยังแค้นกันอยู่',
  leader: 'ไม่ช่วยเมืองที่กำลังจะครองโลก',
  pact: 'มีสัญญากับอีกฝ่ายอยู่',
  tired: 'กองทัพยังเหนื่อยล้า',
  proud: 'ไม่ยอมก้มหัวให้คำขู่',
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
  if (truceLeft(ctx, partnerId, proposerId) > 0 || activeWar(ctx.state, partnerId, proposerId)) return verdict('war');
  // แค้นหนัก (เช่น เพิ่งถูกยึดดินแดน) ไม่ค้าด้วย | แค้นน้อยกว่านั้นเรียกแพงขึ้น (§21)
  const grudge = ledgerValue(ctx.state, partnerId, proposerId, 'grudge');
  if (grudge >= num(T.grudgeRefuse)) return verdict('grudge');
  if (blocksLeader(ctx, partnerId, proposerId)) return verdict('leader');
  const cap = storageCap(ctx, partnerId)[get.resource] ?? 0;
  const after = num(partner.resources?.[get.resource]) - get.amount;
  if (after < cap * T.criticalKeep && payNeed > 0.3) {
    return { ...verdict('need'), reason: `${RESOURCE_LABELS[get.resource] ?? get.resource}มีไม่พอจะแบ่งให้` };
  }
  if (freeSpace(ctx, partnerId, give.resource) < give.amount) return verdict('capacity');

  const baseline = D.relation.baseline;
  const allied = hasPact(ctx, partnerId, proposerId, 'alliance') ? num(D.pact?.alliance?.tradeDiscount) : 0;
  const required = Math.max(0.5, p.tradeGreed * (1 - T.relationDiscount * (relation - baseline)) * (1 + grudge * num(T.grudgeGreed)) * (1 - allied));
  if (gain + 1e-9 < cost * required) return verdict('unfair');
  return { accept: true, gain, cost };
}

// ============================================================================
// ตัวช่วยอ่าน state รอบ C (ไม่ import ระบบการทูต กัน import วน) — ledger / pacts / wars
// ============================================================================

export function ledgerValue(state, kId, otherId, key) {
  return num(state?.kingdoms?.[kId]?.diplo?.ledger?.[otherId]?.[key]);
}

function hasPact(ctx, a, b, type = null) {
  const pacts = Array.isArray(ctx.state.pacts) ? ctx.state.pacts : [];
  return pacts.some((p) => p && (p.until === null || p.until === undefined || p.until > ctx.minutes)
    && ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && (!type || p.type === type));
}

function activeWar(state, a, b) {
  const wars = Array.isArray(state?.wars) ? state.wars : [];
  return wars.some((w) => w?.status === 'declared' && ((w.attacker === a && w.defender === b) || (w.attacker === b && w.defender === a)));
}

const warById = (state, id) => (Array.isArray(state?.wars) ? state.wars : []).find((w) => w?.id === id && w.status === 'declared') ?? null;

// ============================================================================
// ทางชนะ (§21): เมืองที่ใกล้ชนะ → เมือง AI อื่นรวมหัวสกัด (ไม่ค้าขาย/ไม่ขายที่/ไม่ช่วย, เป็นศัตรูร่วม, บุกง่ายขึ้น)
// อ่าน kingdom.victoryProgress (ระบบทางชนะของผู้ช่วย2) ตรงๆ — สูตร share เดียวกับ victoryLeader (กัน import วนกับระบบ)
// ============================================================================

/** ใกล้ชนะทาง kind แค่ไหน 0..1: ความคืบหน้า (value 0–100) ครึ่งหนึ่ง + วันติดกัน ÷ needDays ครึ่งหนึ่ง */
export function victoryShare(ctx, kId, kind) {
  const p = ctx.state.kingdoms[kId]?.victoryProgress?.[kind];
  if (!p || typeof p !== 'object') return 0;
  const needDays = num(victoryNumbers(kind, ctx.balance).needDays);
  return Math.min(1, Math.max(0, num(p.value) / 200 + (needDays > 0 ? Math.min(1, num(p.streak) / needDays) : 1) / 2));
}

/** ใกล้ชนะแค่ไหน 0..1 (ทางที่ใกล้สุด) ของเมือง kId */
export function leaderThreat(ctx, kId) {
  return Math.max(0, ...VICTORY_KINDS.map((kind) => victoryShare(ctx, kId, kind)));
}

/** เมืองที่ใกล้ชนะที่สุดในโลก (ถึง ai.victory.blockFrom) ที่ไม่ใช่ except → { kingdomId, share } | null */
export function worldLeader(ctx, except = null) {
  const from = ctx.balance.ai.victory?.blockFrom ?? 1;
  let best = null;
  for (const id of Object.keys(ctx.state.kingdoms).sort()) {
    if (id === except) continue;
    const share = leaderThreat(ctx, id);
    if (share >= from && (!best || share > best.share)) best = { kingdomId: id, share };
  }
  return best;
}

/** เมือง AI (decider) ไม่ช่วยเมืองที่กำลังจะชนะ (ไม่ใช่ตัวเอง) */
function blocksLeader(ctx, deciderId, fromId) {
  if (!isAutoAi(ctx.state.kingdoms[deciderId])) return false;
  return leaderThreat(ctx, fromId) >= (ctx.balance.ai.victory?.blockTradeFrom ?? 1) && leaderThreat(ctx, fromId) > leaderThreat(ctx, deciderId);
}

/** ศัตรูร่วม: เมืองที่สามที่ทั้งสองฝ่ายแค้น ≥ revengeGrudge หรือกำลังประกาศสงครามใส่ฝ่ายใดฝ่ายหนึ่งอยู่ หรือกำลังจะชนะ */
export function commonEnemy(ctx, a, b) {
  const R = ctx.balance.diplomacy.ledger.revengeGrudge;
  const wars = Array.isArray(ctx.state.wars) ? ctx.state.wars : [];
  const leader = worldLeader(ctx);
  if (leader && leader.kingdomId !== a && leader.kingdomId !== b) return leader.kingdomId;
  for (const x of Object.keys(ctx.state.kingdoms).sort()) {
    if (x === a || x === b) continue;
    const hostileTo = (k) => ledgerValue(ctx.state, k, x, 'grudge') >= R || wars.some((w) => w?.status === 'declared' && w.attacker === x && w.defender === k);
    if (hostileTo(a) && hostileTo(b)) return x;
  }
  return null;
}

const verdictOf = (reasonKey, reason) => ({ accept: false, reasonKey, reason: reason ?? REJECT_TEXT[reasonKey] });

/** ขอของช่วยตอนลำบาก (help { resource, amount }): decider ให้ไหม */
export function evaluateHelp(ctx, deciderId, fromId, resource, amount, relation) {
  const H = ctx.balance.diplomacy.help;
  const L = ctx.balance.diplomacy.ledger;
  const p = getPersonality(ctx, ctx.state.kingdoms[deciderId]);
  if (!RESOURCE_LABELS[resource] || !(amount > 0)) return verdictOf('unfair', 'ไม่รู้จักของที่ขอ');
  if (relation < H.minRelation) return verdictOf('relation');
  if (activeWar(ctx.state, deciderId, fromId)) return verdictOf('war');
  if (ledgerValue(ctx.state, deciderId, fromId, 'grudge') >= L.revengeGrudge) return verdictOf('grudge');
  if (blocksLeader(ctx, deciderId, fromId)) return verdictOf('leader');
  if (amount > Math.floor(surplusAmount(ctx, deciderId, resource) * H.giveSurplusShare)) {
    return verdictOf('need', `${RESOURCE_LABELS[resource] ?? resource}มีไม่พอจะแบ่งให้`);
  }
  const baseline = ctx.balance.diplomacy.relation.baseline;
  const warmth = p.generosity * (1 + (relation - baseline) / 100 + ledgerValue(ctx.state, deciderId, fromId, 'gratitude') / 100);
  if (warmth < num(H.minWarmth)) return verdictOf('relation');
  return { accept: true };
}

/** ขอให้ช่วยรบ (help { warId }): decider เข้าร่วมฝั่งของ fromId ไหม */
export function evaluateWarHelp(ctx, deciderId, fromId, warId, relation) {
  const Q = ctx.balance.diplomacy.allyRequest;
  const L = ctx.balance.diplomacy.ledger;
  const war = warById(ctx.state, warId);
  if (!war || (war.attacker !== fromId && war.defender !== fromId)) return verdictOf('unfair', 'สงครามนี้จบไปแล้ว');
  const enemy = war.attacker === fromId ? war.defender : war.attacker;
  if (deciderId === enemy || deciderId === fromId) return verdictOf('unfair', 'เป็นคู่กรณีของสงครามนี้เอง');
  if (war.allies?.attacker?.includes(deciderId) || war.allies?.defender?.includes(deciderId)) return verdictOf('unfair', 'เข้าร่วมสงครามนี้อยู่แล้ว');
  if (hasPact(ctx, deciderId, enemy)) return verdictOf('pact', 'มีสัญญากับฝ่ายตรงข้ามอยู่');
  if (num(ctx.state.kingdoms[deciderId]?.diplo?.weariness) > Q.maxWeariness) return verdictOf('tired', 'กองทัพยังเหนื่อยล้าจากศึกก่อน');
  const enemyRelation = relationOf(ctx, deciderId, enemy);
  if (enemyRelation >= Q.maxEnemyRelation) return verdictOf('relation', 'สนิทกับฝ่ายตรงข้ามเกินกว่าจะรบด้วย');
  const friendly = hasPact(ctx, deciderId, fromId, 'alliance') || relation >= Q.minRelation
    || ledgerValue(ctx.state, deciderId, fromId, 'gratitude') >= Q.minGratitude || ledgerValue(ctx.state, deciderId, enemy, 'grudge') >= L.revengeGrudge;
  if (!friendly) return verdictOf('relation');
  return { accept: true, enemy };
}

/** ชวนเป็นพันธมิตร (alliance { days }) */
export function evaluateAlliance(ctx, deciderId, fromId, relation) {
  const A = ctx.balance.diplomacy.alliance;
  if (activeWar(ctx.state, deciderId, fromId)) return verdictOf('war');
  if (hasPact(ctx, deciderId, fromId, 'alliance')) return verdictOf('unfair', 'เป็นพันธมิตรกันอยู่แล้ว');
  if (ledgerValue(ctx.state, deciderId, fromId, 'grudge') > A.maxGrudge) return verdictOf('grudge');
  if (blocksLeader(ctx, deciderId, fromId)) return verdictOf('leader');
  const enemy = commonEnemy(ctx, deciderId, fromId);
  const thanks = ledgerValue(ctx.state, deciderId, fromId, 'gratitude') >= ctx.balance.diplomacy.allyRequest.minGratitude ? num(A.gratitudeBonus) : 0;
  const need = A.minRelation - (enemy ? A.commonEnemyBonus : 0) - thanks;
  if (relation < need) return verdictOf('relation');
  return { accept: true, enemy };
}

/** ข้อเสนอสงบศึก (peace { gold, warId }): fromId จ่ายทอง gold ให้ decider */
export function evaluatePeace(ctx, deciderId, fromId, gold, warId) {
  const P = ctx.balance.diplomacy.peace;
  const W = ctx.balance.diplomacy.war;
  if (!(gold >= P.minGold)) return verdictOf('unfair', `ต้องจ่ายอย่างน้อย ${P.minGold} ทอง`);
  if (freeSpace(ctx, deciderId, 'gold') < gold) return verdictOf('capacity', 'คลังทองเต็ม ไม่ต้องการทองเพิ่ม');
  if (warId) {
    const war = warById(ctx.state, warId);
    if (!war || !((war.attacker === deciderId && war.defender === fromId) || (war.attacker === fromId && war.defender === deciderId))) {
      return verdictOf('unfair', 'สงครามนี้จบไปแล้ว');
    }
    if (war.defender === deciderId) return { accept: true }; // ฝ่ายบุกจ่ายเพื่อเลิกรบ — ฝ่ายรับยอมเสมอ
    // สงครามที่ผู้เล่นประกาศเอง: AI ที่ดูแลเมืองแทน (ผู้เล่นออฟไลน์) ไม่รับสงบศึกแทนผู้เล่น
    if (isAutoAi(ctx.state.kingdoms[deciderId]) && isPlayerWar(ctx.state.kingdoms[deciderId], warId)) return verdictOf('unfair', 'เจ้าเมืองสั่งรบเอง ต้องรอเจ้าเมืองตัดสิน');
    // ฝ่ายบุกยอมเลิกเมื่อได้ทองพอ (เทียบคำขาด/ค่าแนะนำ) หรือเห็นว่าน่าจะแพ้อยู่แล้ว
    const win = num(war.forecast?.attackerWin ?? 0.5);
    const ref = war.demand?.gold ?? Math.max(W.demand.min, Math.round(num(ctx.state.kingdoms[fromId]?.resources?.gold) * W.demand.share * win));
    if (gold >= ref * P.warCounterShare || win < P.losingWin) return { accept: true };
    return verdictOf('unfair');
  }
  const grudge = ledgerValue(ctx.state, deciderId, fromId, 'grudge');
  if (gold * P.grudgePerGold < grudge * P.acceptShare) return verdictOf('grudge', 'ยังแค้นเกินกว่าทองเท่านี้จะลบล้างได้');
  return { accept: true };
}

/** คำขาด (tribute { warId, gold }): decider (ฝ่ายรับ) ยอมจ่ายไหม — เทียบความเสียหายที่คาดถ้ารบกับทองที่ต้องจ่าย × (1 + ความหยิ่ง) */
export function evaluateTribute(ctx, deciderId, warId) {
  const D = ctx.balance.diplomacy;
  const W = D.war;
  const war = warById(ctx.state, warId);
  if (!war || war.defender !== deciderId || !war.demand) return verdictOf('unfair', 'สงครามนี้จบไปแล้ว');
  const k = ctx.state.kingdoms[deciderId];
  const gold = num(war.demand.gold);
  if (num(k?.resources?.gold) < gold) return verdictOf('need', 'ทองไม่พอจ่าย');
  const win = num(war.forecast?.attackerWin ?? 0.5);
  if (win < num(W.payMinWin)) return verdictOf('proud', 'มั่นใจว่าต้านทัพได้');
  const V = D.resourceValue;
  const tileValue = D.land.pricePerTile * (V.gold ?? 1) * num(W.tileValueMult);
  const lossValue = W.tilesOnWin * tileValue + W.loot.gold * num(k.resources.gold) * (V.gold ?? 1) + W.loot.food * num(k.resources.food) * (V.food ?? 1);
  const pride = getPersonality(ctx, k).tributePride;
  if (win * lossValue < gold * (V.gold ?? 1) * (1 + pride)) return verdictOf('proud', 'คำขาดแพงเกินกว่าความเสียหายที่คาดไว้');
  return { accept: true };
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
  if (blocksLeader(ctx, sellerId, buyerId)) return verdict('leader');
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
  // รอบ C (§21): ข้อเสนอเหตุการณ์ | tribute = ผู้เสนอ (ฝ่ายบุก) ยื่นคำขาด decider = ฝ่ายรับ
  if (proposal.type === 'help') {
    return proposal.warId
      ? evaluateWarHelp(ctx, deciderId, proposal.from, proposal.warId, relation)
      : evaluateHelp(ctx, deciderId, proposal.from, proposal.resource, Math.floor(num(proposal.amount)), relation);
  }
  if (proposal.type === 'alliance') return evaluateAlliance(ctx, deciderId, proposal.from, relation);
  if (proposal.type === 'peace') return evaluatePeace(ctx, deciderId, proposal.from, Math.floor(num(proposal.gold)), proposal.warId ?? null);
  if (proposal.type === 'tribute') return evaluateTribute(ctx, deciderId, proposal.warId);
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
