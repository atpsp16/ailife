// ผู้ดูแล: ผู้ช้วย6 — ดินแดน ซื้อที่ดิน สงคราม (ประกาศก่อน §21) ความมั่นคง + command claimLand/buyLand/declareWar/respondWar/cancelWar/conquer/propose
// แก้ QA ข้อ 2: ซื้อ/ยึดแล้วไม่ได้อาคาร (โอนเฉพาะช่องว่างที่ติดชายแดนจริง ต่อกันเป็นผืน) และสงครามแพ้ได้ตามกำลัง
// แก้ QA ข้อ 9 (ฝั่งความมั่นคง): unrest สูง → กำลังรบลด และชายแดนเริ่มแยกตัวเป็นที่ไม่มีเจ้าของ
// การขยายเขตมี 3 ทาง: claimLand (ผนวกที่ว่าง), buyLand (ซื้อ), declareWar/conquer (ประกาศสงคราม → รบตอนครบเวลา) — การก่อสร้างไม่ยึดที่ให้ฟรี
import { BALANCE } from '@/game/config/balance';
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { clearPlayerWar, isAutoAi, markPlayerWar } from '@/game/ai/mode';
import { EVENTS } from '@/game/core/events';
import { nextId } from '@/game/core/ids';
import { pushEventLog } from '@/game/core/logs';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { evaluateProposal, landPrice } from '@/game/ai/negotiation';
import { speak } from '@/game/ai/speech';
import {
  addEffect, adjustMood, buildingCounts, canAfford, formatCost, freeSpace, notEnoughReason, spend, transferResource,
} from '@/game/sim/systems/economy';
import {
  NEIGHBORS4, borderTiles, forEachTile, frontierTiles, getTile, manhattan, mapSizeOf, territoryCount, townHallOf,
} from '@/game/sim/world/grid';
import {
  PACT_LABELS, addGratitude, addGrudge, addPact, adjustRelation, alliesOf, cooldownLeft, diploText, dropOffers, ensureDiplo, formatWait, getRelation,
  isPlayerControlled, logForKingdom, onPactFormed, pactBetween, proposeAlliance, proposeEvent, queueOffer, registerOfferHandler, setCooldown, warBetween,
} from '@/game/sim/systems/diplomacy';

const round1 = (v) => Math.round(v * 10) / 10;
/** "+3" / "-2.5" */
/** ตัวเลขใน log เป็นจำนวนเต็ม ไม่มี -0 (ENGINE §16) */
const fmtDelta = (d) => { const n = Math.round(d) || 0; return `${n > 0 ? '+' : ''}${n}`; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ============================================================================
// กำลังรบ
// ============================================================================

/**
 * กำลังรบของเมือง: ผู้ใหญ่ (คนป่วย/บาดเจ็บสู้ได้น้อยลง) + สมาชิกกิลด์ + ตำรวจตามขั้น + อาคารป้องกัน
 * แล้วคูณด้วยขวัญกำลังใจ (unrest และความเหนื่อยล้าจากสงครามลดกำลัง ความสุขสูงเพิ่มเล็กน้อย)
 */
export function militaryStrength(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return 0;
  const S = ctx.balance.diplomacy.strength;
  const adultAge = ctx.balance.society?.age?.adultAge ?? S.adultAgeFallback;
  let base = 0;
  for (const a of ctx.world?.agents || []) {
    if (a.kingdom !== kId || num(a.age) < adultAge) continue;
    let v = S.perAdult;
    if (a.inGuild) v += S.perGuildMember;
    if (a.profession === 'police') v += S.perPoliceRank * clamp(Math.floor(num(a.rank) || 1), 1, 3);
    if (a.isSick) v *= S.sickFactor;
    else if (typeof a.health === 'number' && a.health < 50) v *= S.lowHealthFactor;
    base += v;
  }
  const counts = buildingCounts(ctx, kId);
  for (const [type, bonus] of Object.entries(S.buildings)) base += bonus * (counts[type] || 0);
  const mult = clamp(
    1 - num(k.unrest) * S.unrestPenalty - num(k.diplo?.weariness) * S.wearinessPenalty + (num(k.happiness) - 50) * S.happinessBonus,
    S.minMult,
    S.maxMult,
  );
  return round1(base * mult);
}

/**
 * โอกาสชนะโดยประมาณ (ไม่สุ่ม): แต่ละฝ่ายคูณ 1 ± randomness แบบสม่ำเสมอ ประมาณด้วยตาราง n×n
 * @param {number} attack กำลังฝ่ายบุก
 * @param {number} defense กำลังฝ่ายรับ (รวมโบนัสตั้งรับแล้ว)
 */
export function estimateWinChance(attack, defense, randomness, n = 12) {
  if (!(attack > 0)) return 0;
  if (!(defense > 0)) return 1;
  let wins = 0;
  for (let i = 0; i < n; i++) {
    const u = 1 - randomness + (2 * randomness * (i + 0.5)) / n;
    for (let j = 0; j < n; j++) {
      const v = 1 - randomness + (2 * randomness * (j + 0.5)) / n;
      if (attack * u > defense * v) wins++;
    }
  }
  return wins / (n * n);
}

/** ข้อมูลประกอบการตัดสินใจรบ (ใช้ทั้งใน command และสมอง AI) */
export function warOutlook(ctx, attackerId, defenderId) {
  const W = ctx.balance.diplomacy.war;
  const attack = militaryStrength(ctx, attackerId);
  const defense = round1(militaryStrength(ctx, defenderId) * W.defenderBonus);
  return {
    attack,
    defense,
    winChance: estimateWinChance(attack, defense, W.randomness),
    foodCost: Math.ceil(W.foodCostBase + attack * W.foodCostPerStrength),
  };
}

// ============================================================================
// การเลือกช่องที่จะโอน: ช่องว่างของ fromId ที่ติดเขต toId แล้วขยายเข้าไปต่อกันเป็นผืน
// ============================================================================

function doorKeys(world) {
  const size = mapSizeOf(world);
  const keys = new Set();
  forEachTile(world, (t) => {
    const door = t.building?.door;
    if (door) keys.add(door.gx * size + door.gy);
  });
  return keys;
}

/**
 * ช่องที่จะโอนจาก fromId ไป toId (ไม่แก้ state): ไม่มีอาคาร ไม่ใช่ลาน ไม่ใช่ประตูอาคาร
 * เริ่มจากแนวชายแดนแล้วขยายเข้าด้านในทีละช่อง เลือกช่องที่ใกล้ศาลากลางของผู้รับก่อน
 */
export function pickTransferTiles(ctx, fromId, toId, maxTiles) {
  const world = ctx.world;
  const size = mapSizeOf(world);
  if (!size || maxTiles <= 0) return [];
  const doors = doorKeys(world);
  const key = (t) => t.gx * size + t.gy;
  const usable = (t) => t && t.owner === fromId && !t.building && !t.reserved && !doors.has(key(t));
  const hall = townHallOf(world, toId);
  const cx = hall?.gx ?? Math.floor(size / 2);
  const cy = hall?.gy ?? Math.floor(size / 2);

  const frontier = borderTiles(world, fromId, toId, { emptyOnly: true }).filter(usable);
  const seen = new Set(frontier.map(key));
  const chosen = [];
  while (chosen.length < maxTiles && frontier.length > 0) {
    let best = 0;
    for (let i = 1; i < frontier.length; i++) {
      const a = frontier[i];
      const b = frontier[best];
      const da = manhattan(a.gx, a.gy, cx, cy);
      const db = manhattan(b.gx, b.gy, cx, cy);
      if (da < db || (da === db && (a.gx < b.gx || (a.gx === b.gx && a.gy < b.gy)))) best = i;
    }
    const tile = frontier.splice(best, 1)[0];
    chosen.push(tile);
    for (const [dx, dy] of NEIGHBORS4) {
      const next = getTile(world, tile.gx + dx, tile.gy + dy);
      if (usable(next) && !seen.has(key(next))) {
        seen.add(key(next));
        frontier.push(next);
      }
    }
  }
  return chosen;
}

function transferTiles(tiles, toId) {
  for (const t of tiles) {
    t.owner = toId;
    t.explored = true;
  }
  return tiles.length;
}

function checkTarget(ctx, otherId) {
  if (typeof otherId !== 'string' || !ctx.state.kingdoms[otherId]) return 'ไม่พบเมืองปลายทาง';
  if (otherId === ctx.kingdomId) return 'ทำกับเมืองตัวเองไม่ได้';
  return null;
}

// ============================================================================
// ซื้อที่ดิน: ผู้ขายต้องยอม ราคาตามจำนวนช่อง โอนเฉพาะช่องว่างที่ติดชายแดน ไม่โอนอาคาร
// ============================================================================

/** ข้อเสนอซื้อที่ดิน (ไม่แก้ state): { tiles, price } หรือ { error } */
export function landOffer(ctx, buyerId, sellerId) {
  const L = ctx.balance.diplomacy.land;
  const tiles = pickTransferTiles(ctx, sellerId, buyerId, L.tilesPerDeal);
  if (tiles.length < L.minTiles) return { error: 'none', tiles };
  const relation = getRelation(ctx.state, buyerId, sellerId);
  return { tiles, price: landPrice(ctx, sellerId, tiles.length, relation), relation };
}

/** โอนทองค่าที่ดินแล้วโอนช่อง (ใช้ทั้งการซื้อที่ผู้ขายยอมทันทีและข้อเสนอในคิวที่ผู้เล่นกดรับ) */
function doLandSale(ctx, buyerId, sellerId, tiles, price) {
  const L = ctx.balance.diplomacy.land;
  const paid = transferResource(ctx, buyerId, sellerId, 'gold', price, 'land');
  if (paid + 1e-9 < price) {
    if (paid > 0) transferResource(ctx, sellerId, buyerId, 'gold', paid, 'land');
    return { ok: false, reason: 'โอนทองค่าที่ดินไม่สำเร็จ' };
  }
  const gained = transferTiles(tiles, buyerId);
  adjustRelation(ctx, buyerId, sellerId, L.relationOnSale, 'land');
  setCooldown(ctx, buyerId, 'buyLand', sellerId, L.cooldownDays);
  return { ok: true, gained, price };
}

/** ผู้ขายไม่ยอม (เมือง AI/สภาเมือง/ผู้เล่นกดปฏิเสธ): ความสัมพันธ์ลดเล็กน้อย และผู้ซื้อรอก่อนขอใหม่ */
function refuseLandSale(ctx, buyerId, sellerId) {
  const L = ctx.balance.diplomacy.land;
  adjustRelation(ctx, buyerId, sellerId, L.relationOnRefuse, 'refuse');
  setCooldown(ctx, buyerId, 'buyLand', sellerId, L.cooldownDays / 2);
}

/** ข้อเสนอซื้อที่ดินในคิวยังทำได้ไหมตอนนี้ (ช่องว่างติดชายแดน/ทองผู้ซื้อ/คลังทองผู้ขาย) อ่านอย่างเดียว → { ok, reason?, tiles?, price? } */
function checkQueuedLand(ctx, offer, sellerId) {
  const buyer = ctx.state.kingdoms[offer.from];
  const seller = ctx.state.kingdoms[sellerId];
  const current = landOffer(ctx, offer.from, sellerId);
  if (current.error) {
    const touching = borderTiles(ctx.world, sellerId, offer.from).length > 0;
    return { ok: false, reason: touching ? `ชายแดนที่ติด [${buyer.name}] ไม่มีที่ว่างให้ขายแล้ว` : `เขตของ [${buyer.name}] ไม่ติดกับเมืองเราแล้ว` };
  }
  // ช่องว่างเหลือน้อยกว่าตอนยื่น → ขายเท่าที่มี ราคาลดตามสัดส่วน
  const n = Math.min(offer.terms.tiles, current.tiles.length);
  const price = n < offer.terms.tiles ? Math.max(1, Math.ceil((offer.terms.price * n) / offer.terms.tiles)) : offer.terms.price;
  if (!canAfford(buyer, { gold: price })) return { ok: false, reason: `[${buyer.name}] มีทองไม่พอจ่าย ${price} ทองแล้ว` };
  if (freeSpace(ctx, sellerId, 'gold') < price) return { ok: false, reason: `คลังทองของ [${seller.name}] เก็บไม่พอ` };
  return { ok: true, tiles: current.tiles.slice(0, n), price };
}

registerOfferHandler('land', {
  proposal: (offer) => ({ type: 'land', from: offer.from, tiles: offer.terms.tiles, price: offer.terms.price }),
  describe: (ctx, offer) => `[${ctx.state.kingdoms[offer.from]?.name ?? offer.from}] ขอซื้อที่ดินชายแดน ${offer.terms.tiles} ช่อง ราคา ${offer.terms.price} ทอง`,
  check: (ctx, offer, sellerId) => checkQueuedLand(ctx, offer, sellerId),
  execute(ctx, offer, sellerId) {
    const check = checkQueuedLand(ctx, offer, sellerId);
    if (!check.ok) return check;
    const res = doLandSale(ctx, offer.from, sellerId, check.tiles, check.price);
    if (!res.ok) return res;
    const L = ctx.balance.diplomacy.land;
    const buyer = ctx.state.kingdoms[offer.from];
    const seller = ctx.state.kingdoms[sellerId];
    return {
      ok: true,
      receiverText: `📜 [${seller.name}] ขายที่ดินชายแดน ${res.gained} ช่องให้ [${buyer.name}] ได้ ${res.price} ทอง — ความสัมพันธ์ ${fmtDelta(L.relationOnSale)}`,
      proposerText: `ได้ที่ดินชายแดน ${res.gained} ช่อง จ่าย ${res.price} ทอง — ความสัมพันธ์ ${fmtDelta(L.relationOnSale)}`,
    };
  },
  onReject: (ctx, offer, sellerId) => refuseLandSale(ctx, offer.from, sellerId),
  speak(ctx, offer, sellerId, accepted, reasonKey) {
    if (accepted) speak(ctx, sellerId, 'accept_land', { target: offer.from, gained: offer.terms.tiles, gold: offer.terms.price });
    else speak(ctx, sellerId, 'reject_land', { target: offer.from, reason: reasonKey });
  },
});

function buyLandCommand(ctx, params) {
  const L = ctx.balance.diplomacy.land;
  const buyerId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.from);
  if (targetError) return { ok: false, reason: targetError };
  const sellerId = params.from;
  const buyer = ctx.kingdom;
  const seller = ctx.state.kingdoms[sellerId];

  const wait = cooldownLeft(ctx, buyerId, 'buyLand', sellerId);
  if (wait > 0) return { ok: false, reason: `เพิ่งเจรจาซื้อที่ดินกับ ${seller.name} ไป ต้องรอ${formatWait(wait)}` };

  const offer = landOffer(ctx, buyerId, sellerId);
  if (offer.error) {
    const touching = borderTiles(ctx.world, sellerId, buyerId).length > 0;
    return {
      ok: false,
      reason: touching ? `ที่ดินของ ${seller.name} ที่ติดชายแดนเรามีแต่อาคาร ไม่มีที่ว่างให้ซื้อ` : `เขตของเรายังไม่ติดกับ ${seller.name}`,
    };
  }
  const n = offer.tiles.length;
  const cost = { gold: offer.price };
  if (!canAfford(buyer, cost)) {
    return { ok: false, reason: notEnoughReason(buyer, cost, `ทองไม่พอซื้อที่ดิน ${n} ช่อง ราคา ${offer.price} ทอง`), data: { tiles: n, price: offer.price } };
  }
  const proposal = { type: 'land', from: buyerId, tiles: n, price: offer.price };
  if (isPlayerControlled(seller)) {
    // ผู้เล่นคุมเมืองผู้ขายอยู่ → เข้าคิวรอผู้เล่นตอบ (ราคาตามที่ผู้ขายเรียก ณ ตอนยื่น; advice = สภาเมืองจะตัดสินอย่างไร)
    const queued = queueOffer(ctx, sellerId, 'land', buyerId, { tiles: n, price: offer.price });
    if (!queued.ok) return queued;
    if (ctx.dryRun) {
      const advice = evaluateProposal(ctx, sellerId, proposal);
      return { ok: true, data: { queued: true, tiles: n, price: offer.price, advice: { accept: advice.accept, reason: advice.reason } } };
    }
    return {
      ok: true,
      message: `📨 [${buyer.name}] ขอซื้อที่ดินชายแดน ${n} ช่องจาก [${seller.name}] ราคา ${offer.price} ทอง — รอคำตอบ (${formatWait(queued.offer.expiresAt - ctx.minutes)})`,
      data: { queued: true, offerId: queued.offer.id, tiles: n, price: offer.price },
    };
  }
  const verdict = evaluateProposal(ctx, sellerId, proposal);
  if (!verdict.accept) {
    if (!ctx.dryRun) {
      refuseLandSale(ctx, buyerId, sellerId);
      speak(ctx, sellerId, 'reject_land', { target: buyerId, reason: verdict.reasonKey });
    }
    const penalty = ctx.dryRun ? '' : ` (ความสัมพันธ์ ${fmtDelta(L.relationOnRefuse)})`;
    return { ok: false, reason: `${seller.name} ไม่ยอมขาย: ${verdict.reason}${penalty}`, data: { rejected: true, reasonKey: verdict.reasonKey, tiles: n, price: offer.price } };
  }
  if (ctx.dryRun) return { ok: true, data: { tiles: n, price: offer.price } };

  // evaluateLandSale ตรวจแล้วว่าคลังทองผู้ขายรับได้ครบ จึงโอนได้เต็มจำนวน
  const sale = doLandSale(ctx, buyerId, sellerId, offer.tiles, offer.price);
  if (!sale.ok) return sale;
  speak(ctx, sellerId, 'accept_land', { target: buyerId, gained: n, gold: offer.price });
  logForKingdom(ctx, sellerId, `📜 [${seller.name}] ขายที่ดินชายแดน ${n} ช่องให้ [${buyer.name}] ได้ ${offer.price} ทอง — ความสัมพันธ์ ${fmtDelta(L.relationOnSale)}`);
  return {
    ok: true,
    message: `📜 [${buyer.name}] ซื้อที่ดินชายแดน ${n} ช่องจาก [${seller.name}] ราคา ${offer.price} ทอง — ความสัมพันธ์ ${fmtDelta(L.relationOnSale)}`,
    sfx: 'build',
    data: { gained: sale.gained, price: offer.price },
  };
}

// ============================================================================
// ผนวกที่ว่าง: ช่องไม่มีเจ้าของที่ติดเขต ขยายต่อกันเป็นผืน (ช่องที่สร้างได้มาก่อน) ราคาขึ้นตามขนาดเขต
// ============================================================================

/** ช่องที่จะผนวก (ไม่แก้ state) */
export function pickClaimTiles(ctx, kId, maxTiles, { toward = null } = {}) {
  const world = ctx.world;
  const size = mapSizeOf(world);
  if (!size || maxTiles <= 0) return [];
  const key = (t) => t.gx * size + t.gy;
  const usable = (t) => t && !t.owner && !t.building && !t.reserved;
  const buildable = (t) => t.terrain === 'grass' && !t.object;
  const hall = townHallOf(world, kId);
  const cx = hall?.gx ?? Math.floor(size / 2);
  const cy = hall?.gy ?? Math.floor(size / 2);
  const order = (a, b) => a.gx < b.gx || (a.gx === b.gx && a.gy < b.gy);
  let better = (a, b) => {
    const ba = buildable(a) ? 0 : 1;
    const bb = buildable(b) ? 0 : 1;
    if (ba !== bb) return ba < bb;
    const da = manhattan(a.gx, a.gy, cx, cy);
    const db = manhattan(b.gx, b.gy, cx, cy);
    return da < db || (da === db && order(a, b));
  };
  // toward = รหัสเมืองเป้าหมาย: ผนวกเป็นแถบกว้าง (≈ 2 × towardHalfWidth ช่อง) ตามแนวศาลากลางเรา → ศาลากลางเป้าหมาย
  // เติมเต็มความกว้างแถบก่อนแล้วจึงรุกต่อทีละแถว (ไม่สนว่าสร้างได้ไหม) | ปกติผนวกช่องที่สร้างได้ใกล้ศาลากลางตัวเองก่อน
  const goal = toward && toward !== kId ? townHallOf(world, toward) : null;
  if (goal) {
    const half = ctx.balance.diplomacy.claim.towardHalfWidth;
    const vx = goal.gx - cx;
    const vy = goal.gy - cy;
    const len = Math.hypot(vx, vy) || 1;
    const score = (t) => {
      const along = ((t.gx - cx) * vx + (t.gy - cy) * vy) / len; // ระยะตามแนวจากศาลากลางเรา
      const perp = Math.abs((t.gx - cx) * vy - (t.gy - cy) * vx) / len; // ห่างจากเส้นแนว
      return Math.max(0, perp - half) * 100 + Math.max(0, -along) * 100 + along;
    };
    better = (a, b) => {
      const sa = score(a);
      const sb = score(b);
      return sa < sb || (sa === sb && order(a, b));
    };
  }

  const frontier = frontierTiles(world, kId).filter(usable);
  const seen = new Set(frontier.map(key));
  const chosen = [];
  while (chosen.length < maxTiles && frontier.length > 0) {
    let best = 0;
    for (let i = 1; i < frontier.length; i++) if (better(frontier[i], frontier[best])) best = i;
    const tile = frontier.splice(best, 1)[0];
    chosen.push(tile);
    for (const [dx, dy] of NEIGHBORS4) {
      const next = getTile(world, tile.gx + dx, tile.gy + dy);
      if (usable(next) && !seen.has(key(next))) {
        seen.add(key(next));
        frontier.push(next);
      }
    }
  }
  return chosen;
}

/** ราคาผนวก n ช่องของเมืองนี้ { gold, wood } */
export function claimCost(ctx, kId, n) {
  const C = ctx.balance.diplomacy.claim;
  const owned = territoryCount(ctx.world, kId);
  const share = n / C.tilesPerClaim;
  const cost = {};
  for (const key of Object.keys(C.baseCost)) {
    cost[key] = Math.max(1, Math.ceil((C.baseCost[key] + num(C.costPerOwnedTile[key]) * owned) * share));
  }
  return cost;
}

/** ช่องที่ผนวกไปติดเขตเมืองอื่น → เมืองนั้นไม่พอใจ (ความตึงเครียดชายแดน) คืน { kingdomId: delta } */
function contestedTension(ctx, kId, tiles) {
  const C = ctx.balance.diplomacy.claim;
  const touched = {};
  for (const t of tiles) {
    const seen = new Set();
    for (const [dx, dy] of NEIGHBORS4) {
      const owner = getTile(ctx.world, t.gx + dx, t.gy + dy)?.owner;
      if (owner && owner !== kId && !seen.has(owner)) {
        seen.add(owner);
        touched[owner] = (touched[owner] || 0) + 1;
      }
    }
  }
  const out = {};
  for (const [otherId, count] of Object.entries(touched)) {
    // ปัดลงเป็นจำนวนเต็ม (ติดชายแดนแม้ช่องเดียวก็ไม่พอใจอย่างน้อย 1)
    const delta = Math.max(C.contestedMaxPenalty, Math.floor(count * C.contestedRelationPerTile));
    if (delta < 0) {
      adjustRelation(ctx, kId, otherId, delta, 'claim');
      addGrudge(ctx, otherId, kId, ctx.balance.diplomacy.ledger.grudge.claim); // ถูกแย่งที่ชายแดน (§21)
      out[otherId] = delta;
    }
  }
  return out;
}

function claimLandCommand(ctx, params) {
  const C = ctx.balance.diplomacy.claim;
  const kId = ctx.kingdomId;
  const k = ctx.kingdom;
  const wait = cooldownLeft(ctx, kId, 'claimLand');
  if (wait > 0) return { ok: false, reason: `คณะบุกเบิกยังสำรวจรอบก่อนไม่เสร็จ (${formatWait(wait)})` };
  // params.toward (ไม่บังคับ) = ผนวกเป็นแนวเข้าหาเมืองนั้น (AI จักรวรรดิใช้หาชายแดน)
  const toward = typeof params?.toward === 'string' && ctx.state.kingdoms[params.toward] ? params.toward : null;
  const tiles = pickClaimTiles(ctx, kId, C.tilesPerClaim, { toward });
  if (tiles.length < C.minTiles) return { ok: false, reason: 'ไม่มีที่ว่างติดเขตให้ผนวกแล้ว ต้องซื้อหรือยึดจากเพื่อนบ้าน' };
  const cost = claimCost(ctx, kId, tiles.length);
  if (!canAfford(k, cost)) return { ok: false, reason: notEnoughReason(k, cost, `ทรัพยากรไม่พอผนวกที่ว่าง ${tiles.length} ช่อง`), data: { tiles: tiles.length, cost } };
  if (ctx.dryRun) return { ok: true, data: { tiles: tiles.length, cost } };

  spend(ctx, kId, cost, 'claim');
  const gained = transferTiles(tiles, kId);
  setCooldown(ctx, kId, 'claimLand', null, C.cooldownDays);
  const tension = contestedTension(ctx, kId, tiles);
  const angry = Object.entries(tension).map(([id, d]) => `[${ctx.state.kingdoms[id].name}] ความสัมพันธ์ ${fmtDelta(d)}`);
  // ฝ่ายที่ถูกแย่งที่ต้องรู้ว่าทำไมความสัมพันธ์ตก: บันทึกและแจ้งในมุมของเมืองนั้น
  for (const [otherId, d] of Object.entries(tension)) {
    const text = `⚠️ [${k.name}] ผนวกที่ว่างติดชายแดน [${ctx.state.kingdoms[otherId].name}] — ความสัมพันธ์ ${fmtDelta(d)}`;
    pushEventLog(text, otherId);
    ctx.emit(EVENTS.TOAST, { message: text, tone: 'warn', kingdomId: otherId });
  }
  return {
    ok: true,
    message: `🚩 [${k.name}] บุกเบิกผนวกที่ว่างเข้าเขตเมือง ${gained} ช่อง (จ่าย ${formatCost(cost)})${angry.length ? ` — ไปติดชายแดน ${angry.join(', ')}` : ''}`,
    sfx: 'build',
    data: { gained, cost, tension },
  };
}

// ============================================================================
// สงครามประกาศก่อน (ENGINE §21): declareWar → นับถอยหลัง war.warningHours → ตอน battleAt รบด้วยกำลังตอนนั้น (ctx.rng)
// gameState.wars[] = { id, attacker, defender, demand: { gold }|null, declaredAt, battleAt, status, allies: { attacker: [], defender: [] },
//   stance: null|'fight', front: { gx, gy }|null, forecast: { attack, defense, attackerWin, updatedAt }, endedAt, result }
// status: 'declared' (รอรบ) → 'paid' (จ่ายคำขาด) | 'cancelled' (ฝ่ายบุกเลิก/สงบศึก) | 'won' | 'lost' (มุมฝ่ายบุก)
// ระหว่างรอ: ฝ่ายรับ respondWar pay/ally/fight | ฝ่ายบุก cancelWar | พันธมิตร (สัญญา alliance) ของฝ่ายรับเข้าร่วมเอง
// สงครามที่จบแล้วอยู่ในรายการอีก war.keepEndedDays วัน (UI/ตัววาด/ชาวเมืองใช้ผล) แล้วถูกลบ
// ============================================================================

const warList = (state) => (Array.isArray(state?.wars) ? state.wars : []);

/** สงครามที่ยังไม่รบทั้งหมด (อ่านอย่างเดียว) */
export const activeWars = (state) => warList(state).filter((w) => w?.status === 'declared');

/** สงครามตาม id (สถานะใดก็ได้) */
export const findWar = (state, warId) => warList(state).find((w) => w?.id === warId) ?? null;

/** ฝั่งของ kId ในสงคราม: 'attacker' | 'defender' (รวมพันธมิตรของฝั่งนั้น) | null */
export function warSide(war, kId) {
  if (!war || !kId) return null;
  if (war.attacker === kId || war.allies?.attacker?.includes(kId)) return 'attacker';
  if (war.defender === kId || war.allies?.defender?.includes(kId)) return 'defender';
  return null;
}

/** สงครามที่ยังไม่รบที่ kId เกี่ยวข้อง (ฝ่ายบุก/ฝ่ายรับ/พันธมิตร) */
export const warsInvolving = (state, kId) => activeWars(state).filter((w) => warSide(w, kId));

const sideIds = (war, side) => [side === 'attacker' ? war.attacker : war.defender, ...(war.allies?.[side] || [])];
const enemySide = (side) => (side === 'attacker' ? 'defender' : 'attacker');

/**
 * กำลังของทั้งสองฝั่งถ้ารบตอนนี้ (ไม่สุ่ม): พันธมิตรส่งกำลัง pact.alliance.allyShare | ฝ่ายรับได้ defenderBonus (+ fortifyBonus ถ้าตอบว่าสู้)
 * @returns {{ attack, defense, attackerWin, updatedAt }}
 */
export function battleForecast(ctx, war) {
  const W = ctx.balance.diplomacy.war;
  const share = ctx.balance.diplomacy.pact.alliance.allyShare;
  const allyPower = (ids) => share * (ids || []).reduce((sum, id) => sum + (ctx.state.kingdoms[id] ? militaryStrength(ctx, id) : 0), 0);
  const attack = round1(militaryStrength(ctx, war.attacker) + allyPower(war.allies?.attacker));
  const fortify = war.stance === 'fight' ? 1 + W.fortifyBonus : 1;
  const defense = round1((militaryStrength(ctx, war.defender) + allyPower(war.allies?.defender)) * W.defenderBonus * fortify);
  return { attack, defense, attackerWin: Math.round(estimateWinChance(attack, defense, W.randomness) * 1000) / 1000, updatedAt: ctx.minutes };
}

/** คำขาดสูงสุดที่ยื่นต่อเมืองนี้ได้ = min(demand.max, ชาวเมือง × demand.perPop) แต่ไม่ต่ำกว่า demand.min (อ่านอย่างเดียว) */
export function maxDemand(state, defenderId, balance = BALANCE) {
  const D = balance.diplomacy.war.demand;
  const pop = num(state?.kingdoms?.[defenderId]?.pop);
  return Math.max(D.min, Math.min(D.max, Math.floor(pop * num(D.perPop || Infinity))));
}

/** คำขาดที่แนะนำ (ทอง) ให้ UI/AI: ทองฝ่ายรับ × demand.share × โอกาสชนะ ในช่วง demand.min–maxDemand (อ่านอย่างเดียว) */
export function suggestDemand(state, attackerId, defenderId, winChance = 1) {
  const W = BALANCE.diplomacy.war;
  const gold = num(state?.kingdoms?.[defenderId]?.resources?.gold);
  return Math.round(clamp(gold * W.demand.share * clamp(winChance, 0, 1), W.demand.min, maxDemand(state, defenderId)));
}

const kname = (ctx, id) => ctx.state.kingdoms[id]?.name ?? id;
const textOr = (ctx, key, slots, fallback) => diploText(ctx, key, slots) ?? fallback;
/** ต่อท้าย "— ความสัมพันธ์ -15" (ข้อความกลางของบทพูดไม่มีตัวเลขความสัมพันธ์) */
const withRel = (text, relText) => (relText && !text.includes('ความสัมพันธ์') ? `${text} — ${relText}` : text);

/** แจ้งเจ้าของเมือง (บันทึกเมือง + toast เฉพาะเจ้าของ) */
function tell(ctx, kId, text, tone = 'info') {
  if (ctx.dryRun || !ctx.state.kingdoms[kId]) return;
  pushEventLog(text, kId);
  ctx.emit(EVENTS.TOAST, { message: text, tone, kingdomId: kId, ownerOnly: true });
}

function setTruce(ctx, a, b, days) {
  setCooldown(ctx, a, 'truce', b, days);
  setCooldown(ctx, b, 'truce', a, days);
}

/** จบสงคราม: ตั้งสถานะ/ผล + ล้างคำขาด/คำขอช่วยรบของสงครามนี้ที่ค้างในคิว */
function endWar(ctx, war, status, result) {
  war.status = status;
  war.endedAt = ctx.minutes;
  war.result = result ?? null;
  dropOffers(ctx, (o) => o?.terms?.warId === war.id);
  clearPlayerWar(ctx.state.kingdoms[war.attacker], war.id);
}

/** พันธมิตรที่เข้าร่วมฝั่ง side ได้ไหม (ไม่ใช่คู่กรณี ยังไม่อยู่ในสงคราม ไม่มีสัญญากับฝั่งตรงข้าม) */
function canJoin(ctx, war, side, allyId) {
  if (!ctx.state.kingdoms[allyId] || allyId === war.attacker || allyId === war.defender) return false;
  if (warSide(war, allyId)) return false;
  return !sideIds(war, enemySide(side)).some((id) => pactBetween(ctx.state, allyId, id));
}

/** ให้ allyId เข้าร่วมฝั่ง side: ความสัมพันธ์กับฝั่งตรงข้ามลด + ฝั่งตรงข้ามแค้น | แจ้งทุกฝ่าย */
function joinWar(ctx, war, side, allyId) {
  if (ctx.dryRun || !canJoin(ctx, war, side, allyId)) return false;
  const W = ctx.balance.diplomacy.war;
  const L = ctx.balance.diplomacy.ledger;
  war.allies[side].push(allyId);
  const enemyId = side === 'attacker' ? war.defender : war.attacker;
  const friendId = side === 'attacker' ? war.attacker : war.defender;
  adjustRelation(ctx, allyId, enemyId, W.allyRelation, 'war');
  addGrudge(ctx, enemyId, allyId, L.grudge.allyEnemy);
  war.forecast = battleForecast(ctx, war);
  const text = textOr(ctx, 'war_ally_joined', { ally: allyId, friend: friendId, enemy: enemyId },
    `🛡️ [${kname(ctx, allyId)}] ส่งกำลังมาช่วย [${kname(ctx, friendId)}] ในสงครามกับ [${kname(ctx, enemyId)}]`);
  for (const id of new Set([allyId, friendId, enemyId])) tell(ctx, id, text, id === enemyId ? 'warn' : 'info');
  speak(ctx, allyId, 'ally_join_war', { target: enemyId, ally: friendId });
  return true;
}

// สัญญาพันธมิตรใหม่ → ถ้าฝ่ายหนึ่งกำลังถูกประกาศสงครามใส่ อีกฝ่ายเข้าช่วยรับ
onPactFormed((ctx, pact) => {
  if (pact.type !== 'alliance') return;
  for (const war of activeWars(ctx.state)) {
    if (war.defender === pact.a && canJoin(ctx, war, 'defender', pact.b)) joinWar(ctx, war, 'defender', pact.b);
    else if (war.defender === pact.b && canJoin(ctx, war, 'defender', pact.a)) joinWar(ctx, war, 'defender', pact.a);
  }
});

/** ช่องชายแดนของฝ่ายรับที่ติดฝ่ายบุก ใกล้ศาลากลางฝ่ายบุกที่สุด (จุดรบ — ช่องแรกที่จะถูกยึด) | null */
function warFront(ctx, attackerId, defenderId) {
  const t = pickTransferTiles(ctx, defenderId, attackerId, 1)[0];
  return t ? { gx: t.gx, gy: t.gy } : null;
}

/** อ่านคำขาดจาก params → { demand: {gold}|null } หรือ { error } (สูงสุดตามขนาดเมืองฝ่ายรับ — maxDemand) */
function readDemand(ctx, raw, defenderId) {
  if (raw === undefined || raw === null || raw === false) return { demand: null };
  const D = ctx.balance.diplomacy.war.demand;
  const max = maxDemand(ctx.state, defenderId, ctx.balance);
  const gold = Number(raw?.gold);
  if (!Number.isInteger(gold) || gold < D.min || gold > max) return { error: `คำขาดต้องเป็นทองจำนวนเต็ม ${D.min}–${max} (ไม่เกินชาวเมือง × ${D.perPop})` };
  return { demand: { gold } };
}

/** ตรวจว่า attackerId ประกาศสงครามกับ defenderId ได้ไหม (อ่านอย่างเดียว) → { ok, reason?, outlook? } */
function declareStatus(ctx, attackerId, defenderId) {
  const W = ctx.balance.diplomacy.war;
  const attacker = ctx.state.kingdoms[attackerId];
  const defender = ctx.state.kingdoms[defenderId];
  const pact = pactBetween(ctx.state, attackerId, defenderId);
  if (pact) {
    const left = pact.until === null || pact.until === undefined ? '' : ` (เหลือ${formatWait(pact.until - ctx.minutes)})`;
    return { ok: false, reason: `มีสัญญา${PACT_LABELS[pact.type] ?? ''}กับ ${defender.name} อยู่${left} — ยกเลิกสัญญาก่อนจึงประกาศสงครามได้` };
  }
  if (warBetween(ctx.state, attackerId, defenderId)) return { ok: false, reason: `กำลังมีสงครามกับ ${defender.name} อยู่แล้ว` };
  const rest = cooldownLeft(ctx, attackerId, 'war');
  if (rest > 0) return { ok: false, reason: `กองทัพยังพักฟื้นจากศึกครั้งก่อน (${formatWait(rest)})` };
  const truce = cooldownLeft(ctx, attackerId, 'truce', defenderId);
  if (truce > 0) return { ok: false, reason: `อยู่ในช่วงพักรบกับ ${defender.name} (${formatWait(truce)})` };
  if (borderTiles(ctx.world, defenderId, attackerId).length === 0) return { ok: false, reason: `เขตของเรายังไม่ติดกับ ${defender.name}` };
  // ชายแดนมีแต่อาคาร/ประตู ไม่มีช่องว่างให้ยึด → ไม่ให้ทำสงครามที่ชนะแล้วได้ 0 ช่อง
  if (pickTransferTiles(ctx, defenderId, attackerId, W.minTilesOnWin).length < W.minTilesOnWin) {
    return { ok: false, reason: `ชายแดนของ ${defender.name} ที่ติดเรามีแต่อาคาร ไม่มีที่ว่างให้ยึด` };
  }
  const outlook = warOutlook(ctx, attackerId, defenderId);
  if (!(outlook.attack >= 1)) return { ok: false, reason: 'ไม่มีกำลังพลพอจะออกรบ' };
  const cost = { food: outlook.foodCost };
  if (!canAfford(attacker, cost)) return { ok: false, reason: notEnoughReason(attacker, cost, 'เสบียงไม่พอเคลื่อนทัพ'), data: outlook };
  return { ok: true, outlook };
}

/**
 * declareWar { target, demand?: { gold } } — ประกาศสงคราม: จ่ายเสบียงทัพทันที แล้วรบจริงเมื่อครบ war.warningHours
 * demand = คำขาด (ฝ่ายรับจ่ายทอง = เลิกรบ) | conquer { target } = ประกาศแบบไม่มีคำขาด
 */
function declareWarCommand(ctx, params) {
  const W = ctx.balance.diplomacy.war;
  const L = ctx.balance.diplomacy.ledger;
  const attackerId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params?.target);
  if (targetError) return { ok: false, reason: targetError };
  const defenderId = params.target;
  const attacker = ctx.kingdom;
  const defender = ctx.state.kingdoms[defenderId];
  const { demand, error } = readDemand(ctx, params.demand, defenderId);
  if (error) return { ok: false, reason: error };
  const status = declareStatus(ctx, attackerId, defenderId);
  if (!status.ok) return status;
  const { outlook } = status;
  const battleAt = ctx.minutes + Math.round(W.warningHours * 60);
  const joining = alliesOf(ctx.state, defenderId).filter((id) => id !== attackerId && !pactBetween(ctx.state, id, attackerId));
  if (ctx.dryRun) return { ok: true, data: { ...outlook, battleAt, warningHours: W.warningHours, demand, defenderAllies: joining } };

  spend(ctx, attackerId, { food: outlook.foodCost }, 'war');
  if (!Array.isArray(ctx.state.wars)) ctx.state.wars = [];
  const war = {
    id: nextId('war'), attacker: attackerId, defender: defenderId, demand, declaredAt: ctx.minutes, battleAt, status: 'declared',
    allies: { attacker: [], defender: [] }, stance: null, front: warFront(ctx, attackerId, defenderId), forecast: null, endedAt: null, result: null,
  };
  ctx.state.wars.push(war);
  // ผู้เล่นประกาศเอง (กดเอง/รับคำแนะนำ/เมืองที่ผู้เล่นคุม) → AI ห้ามถอนแทนผู้เล่นภายหลัง
  if (ctx.source === 'player' || ctx.source === 'advice' || !isAutoAi(attacker)) markPlayerWar(attacker, war.id);
  // ทัพพักหลังรบ attackerCooldownDays — นับรวมช่วงนับถอยหลัง (ประกาศสงครามซ้อนกันไม่ได้)
  setCooldown(ctx, attackerId, 'war', null, W.warningHours / 24 + W.attackerCooldownDays);
  const relationBefore = getRelation(ctx.state, attackerId, defenderId);
  const relation = adjustRelation(ctx, attackerId, defenderId, W.relationOnDeclare, 'war');
  addGrudge(ctx, defenderId, attackerId, L.grudge.declared + (demand ? L.grudge.demand : 0), { wars: 1 });
  for (const allyId of joining) joinWar(ctx, war, 'defender', allyId);
  war.forecast = battleForecast(ctx, war);

  const wait = formatWait(battleAt - ctx.minutes);
  const relText = `ความสัมพันธ์ ${fmtDelta(relation - relationBefore)}`;
  const demandText = demand ? ` — คำขาด: จ่าย ${demand.gold} ทองแล้วจะไม่บุก` : '';
  const warSlots = { attacker: attackerId, defender: defenderId, wait: battleAt - ctx.minutes, ...(demand ? { demand } : {}) };
  const defenderText = withRel(textOr(ctx, 'war_declared', warSlots, `⚔️ [${attacker.name}] ประกาศสงครามกับ [${defender.name}] จะยกทัพมาถึงชายแดน${wait}${demandText}`), relText);
  tell(ctx, defenderId, defenderText, 'warn');
  if (demand && isPlayerControlled(defender)) {
    // คำขาดเข้า "ต้องตัดสินใจ" ของเมืองผู้เล่น หมดเวลาตอนรบ (ไม่ตอบ = สู้)
    queueOffer(ctx, defenderId, 'tribute', attackerId, { warId: war.id, gold: demand.gold }, { expiresAt: battleAt });
  }
  speak(ctx, attackerId, demand ? 'demand_tribute' : 'declare_war', { target: defenderId, ...(demand ? { gold: demand.gold } : {}) });
  return {
    ok: true,
    message: defenderText,
    sfx: 'event',
    data: { warId: war.id, battleAt, demand, ...outlook, attackerWin: war.forecast.attackerWin, relation, relationDelta: round1(relation - relationBefore) },
  };
}

/** สงครามที่ kId ตอบได้ในฐานะฝ่ายรับ → { war } หรือ { error } */
function defenderWar(ctx, warId, kId) {
  const war = findWar(ctx.state, warId);
  if (!war || war.status !== 'declared') return { error: 'ไม่พบสงครามนี้ (อาจจบไปแล้ว)' };
  if (war.defender !== kId) return { error: 'ตอบได้เฉพาะสงครามที่เมืองเราถูกประกาศใส่' };
  return { war };
}

/** จ่ายคำขาด (ไม่แจ้งฝ่ายบุก — ผู้เรียกแจ้งเอง) → { ok, reason?, paid, receiverText, proposerText } */
function doPayTribute(ctx, war) {
  const W = ctx.balance.diplomacy.war;
  const defender = ctx.state.kingdoms[war.defender];
  if (!war.demand) return { ok: false, reason: 'สงครามนี้ไม่มีคำขาดให้จ่าย — ลองยื่นข้อเสนอสงบศึกแทน' };
  const gold = num(war.demand.gold);
  if (!canAfford(defender, { gold })) return { ok: false, reason: notEnoughReason(defender, { gold }, `ทองไม่พอจ่ายคำขาด ${gold} ทอง`) };
  if (ctx.dryRun) return { ok: true, paid: gold };
  const paid = Math.floor(transferResource(ctx, war.defender, war.attacker, 'gold', gold, 'tribute'));
  endWar(ctx, war, 'paid', { paid });
  setTruce(ctx, war.attacker, war.defender, W.truceDays);
  addGrudge(ctx, war.defender, war.attacker, ctx.balance.diplomacy.ledger.grudge.paid);
  speak(ctx, war.defender, 'pay_tribute', { target: war.attacker, gold: paid });
  const slots = { attacker: war.attacker, defender: war.defender, demand: { gold: paid } };
  return {
    ok: true, paid,
    receiverText: textOr(ctx, 'war_paid', slots, `💰 [${defender.name}] ยอมจ่ายคำขาด ${paid} ทองให้ [${kname(ctx, war.attacker)}] — สงครามยุติ พักรบ ${Math.round(W.truceDays)} วัน`),
    proposerText: `ได้ทอง ${paid} ตามคำขาด — สงครามยุติ`,
  };
}

/** ฝ่ายรับตอบว่าสู้ (ตั้งแนวป้องกัน +fortifyBonus) → { ok, receiverText } */
function doStandFirm(ctx, war) {
  if (ctx.dryRun) return { ok: true };
  const first = war.stance !== 'fight';
  war.stance = 'fight';
  dropOffers(ctx, (o) => o?.type === 'tribute' && o?.terms?.warId === war.id);
  war.forecast = battleForecast(ctx, war);
  if (first && war.demand) {
    addGrudge(ctx, war.attacker, war.defender, ctx.balance.diplomacy.ledger.grudge.refused);
    speak(ctx, war.defender, 'refuse_tribute', { target: war.attacker, gold: war.demand.gold });
  }
  const text = textOr(ctx, 'war_refused', { attacker: war.attacker, defender: war.defender, wait: Math.max(0, num(war.battleAt) - ctx.minutes) },
    `🛡️ [${kname(ctx, war.defender)}] ${war.demand ? 'ไม่ยอมจ่ายคำขาด ' : ''}เตรียมรับศึกจาก [${kname(ctx, war.attacker)}] (ตั้งแนวป้องกัน กำลังตั้งรับ +${Math.round(ctx.balance.diplomacy.war.fortifyBonus * 100)}%)`);
  return { ok: true, first, receiverText: text };
}

/** ขอให้ allyId มาช่วยฝั่งของ fromId (ข้อเสนอ help { warId }) — เมือง AI ตัดสินทันที เมืองผู้เล่นเข้าคิวจนถึงตอนรบ */
function requestWarHelp(ctx, war, fromId, allyId) {
  const side = war.defender === fromId ? 'defender' : war.attacker === fromId ? 'attacker' : null;
  if (!side) return { ok: false, reason: 'ขอได้เฉพาะสงครามที่เมืองเราเป็นคู่กรณี' };
  if (typeof allyId !== 'string' || !ctx.state.kingdoms[allyId]) return { ok: false, reason: 'เลือกเมืองที่จะขอให้มาช่วยก่อน' };
  if (!canJoin(ctx, war, side, allyId)) {
    return { ok: false, reason: warSide(war, allyId) ? `${kname(ctx, allyId)} อยู่ในสงครามนี้แล้ว` : `${kname(ctx, allyId)} มาช่วยไม่ได้ (เป็นคู่กรณีหรือมีสัญญากับฝ่ายตรงข้าม)` };
  }
  return proposeEvent(ctx, fromId, allyId, 'help', { warId: war.id }, () => {
    joinWar(ctx, war, side, allyId);
    return { ok: true, message: `🛡️ [${kname(ctx, allyId)}] ตอบรับ ส่งกำลังมาช่วย [${kname(ctx, fromId)}]`, data: { joined: true, warId: war.id } };
  }, { expiresAt: war.battleAt });
}

/** respondWar { warId, action: 'pay'|'ally'|'fight', ally? } — ฝ่ายรับตอบสงครามที่ถูกประกาศใส่ */
function respondWarCommand(ctx, params) {
  const kId = ctx.kingdomId;
  const { war, error } = defenderWar(ctx, params?.warId, kId);
  if (error) return { ok: false, reason: error };
  const action = params?.action;
  if (action === 'pay') {
    const res = doPayTribute(ctx, war);
    if (!res.ok || ctx.dryRun) return res.ok ? { ok: true, data: { paid: res.paid } } : res;
    tell(ctx, war.attacker, `✅ [${ctx.kingdom.name}] ${res.proposerText}`, 'ok');
    return { ok: true, message: res.receiverText, data: { paid: res.paid, warId: war.id } };
  }
  if (action === 'fight') {
    const res = doStandFirm(ctx, war);
    if (ctx.dryRun) return { ok: true };
    if (res.first) tell(ctx, war.attacker, res.receiverText, 'warn');
    return { ok: true, message: res.receiverText, data: { warId: war.id, stance: 'fight' } };
  }
  if (action === 'ally') return requestWarHelp(ctx, war, kId, params?.ally);
  return { ok: false, reason: 'ต้องเลือก จ่ายคำขาด / ขอพันธมิตรช่วย / สู้' };
}

/** cancelWar { warId } — ฝ่ายบุกเลิกสงครามก่อนรบ (ไม่คืนเสบียง) พักรบคู่นี้ war.cancelTruceDays วัน */
function cancelWarCommand(ctx, params) {
  const W = ctx.balance.diplomacy.war;
  const war = findWar(ctx.state, params?.warId);
  if (!war || war.status !== 'declared') return { ok: false, reason: 'ไม่พบสงครามนี้ (อาจจบไปแล้ว)' };
  if (war.attacker !== ctx.kingdomId) return { ok: false, reason: 'ยกเลิกได้เฉพาะสงครามที่เมืองเราประกาศเอง' };
  if (ctx.dryRun) return { ok: true };
  endWar(ctx, war, 'cancelled', { cancelled: true });
  setTruce(ctx, war.attacker, war.defender, W.cancelTruceDays);
  speak(ctx, war.attacker, 'cancel_war', { target: war.defender });
  const text = textOr(ctx, 'war_cancelled', { attacker: war.attacker, defender: war.defender },
    `🏳️ [${ctx.kingdom.name}] ยกเลิกสงครามกับ [${kname(ctx, war.defender)}] — พักรบ ${Math.round(W.cancelTruceDays)} วัน`);
  for (const id of new Set([war.defender, ...war.allies.defender, ...war.allies.attacker])) tell(ctx, id, text);
  return { ok: true, message: text, data: { warId: war.id } };
}

/** รบจริงตอน battleAt: สูตรเดิม (กำลัง × สุ่ม 1 ± randomness) + พันธมิตร + โบนัสตั้งรับ → โอนช่อง/ริบของแบบเดิม */
function resolveBattle(ctx, war) {
  const W = ctx.balance.diplomacy.war;
  const L = ctx.balance.diplomacy.ledger;
  const attackerId = war.attacker;
  const defenderId = war.defender;
  const attacker = ctx.state.kingdoms[attackerId];
  const defender = ctx.state.kingdoms[defenderId];
  const forecast = battleForecast(ctx, war);
  war.forecast = forecast;
  const r = W.randomness;
  const attackPower = forecast.attack * ctx.rng.float(1 - r, 1 + r);
  const defensePower = forecast.defense * ctx.rng.float(1 - r, 1 + r);
  const won = forecast.attack >= 1 && attackPower > defensePower;

  const relationBefore = getRelation(ctx.state, attackerId, defenderId);
  const relation = adjustRelation(ctx, attackerId, defenderId, W.relationOnBattle, 'war');
  const relText = `ความสัมพันธ์ ${fmtDelta(relation - relationBefore)}`;
  const da = ensureDiplo(attacker);
  const dd = ensureDiplo(defender);
  da.weariness = clamp(da.weariness + W.weariness.attack, 0, W.weariness.max);
  dd.weariness = clamp(dd.weariness + W.weariness.defend, 0, W.weariness.max);
  for (const id of [...war.allies.attacker, ...war.allies.defender]) {
    const d = ctx.state.kingdoms[id] ? ensureDiplo(ctx.state.kingdoms[id]) : null;
    if (d) d.weariness = clamp(d.weariness + W.weariness.defend / 2, 0, W.weariness.max);
  }
  setCooldown(ctx, attackerId, 'war', null, Math.max(W.attackerCooldownDays, cooldownLeft(ctx, attackerId, 'war') / MINUTES_PER_DAY));
  setTruce(ctx, attackerId, defenderId, W.truceDays);

  const A = W.aftermath;
  const loserId = won ? defenderId : attackerId;
  addEffect(ctx, attackerId, { key: `war:${defenderId}`, label: `ทำสงครามกับ ${defender.name}`, days: A.days, ...A.attacker });
  addEffect(ctx, defenderId, { key: `war:${attackerId}`, label: `ถูก ${attacker.name} บุก`, days: A.days, ...A.defender });
  addEffect(ctx, loserId, { key: `warloss:${won ? attackerId : defenderId}`, label: 'บ้านเมืองเสียหายจากสงคราม', days: A.days, production: { all: A.loserProduction } });

  let gained = 0;
  let loot = { gold: 0, food: 0 };
  if (won) {
    const tiles = pickTransferTiles(ctx, defenderId, attackerId, W.tilesOnWin);
    gained = transferTiles(tiles, attackerId);
    loot = {
      gold: Math.floor(transferResource(ctx, defenderId, attackerId, 'gold', Math.floor(num(defender.resources.gold) * W.loot.gold), 'war')),
      food: Math.floor(transferResource(ctx, defenderId, attackerId, 'food', Math.floor(num(defender.resources.food) * W.loot.food), 'war')),
    };
    adjustMood(ctx, attackerId, { happiness: W.happiness.attackerWin, unrest: W.unrest.attack + W.unrest.winner });
    adjustMood(ctx, defenderId, { happiness: W.happiness.defenderLose, unrest: W.unrest.defenderLose });
  } else {
    adjustMood(ctx, attackerId, { happiness: W.happiness.attackerLose, unrest: W.unrest.attack + W.unrest.attackerLose });
    adjustMood(ctx, defenderId, { happiness: W.happiness.defenderWin });
  }
  // บัญชีแค้น/บุญคุณ: ฝ่ายรับแค้นตามช่องที่เสีย | ฝ่ายบุกที่แพ้แค้นเล็กน้อย | ฝั่งที่ได้รับความช่วยเหลือจำบุญคุณพันธมิตร
  addGrudge(ctx, defenderId, attackerId, L.grudge.battle + L.grudge.perTileLost * gained, { tilesLost: gained });
  if (!won) addGrudge(ctx, attackerId, defenderId, L.grudge.defeated);
  for (const allyId of war.allies.defender) addGratitude(ctx, defenderId, allyId, L.gratitude.allyHelp);
  for (const allyId of war.allies.attacker) addGratitude(ctx, attackerId, allyId, L.gratitude.allyHelp);

  const result = { won, gained, loot, attack: forecast.attack, defense: forecast.defense };
  endWar(ctx, war, won ? 'won' : 'lost', result);
  const lootText = loot.gold > 0 || loot.food > 0 ? ` ริบทอง ${loot.gold} อาหาร ${loot.food}` : '';
  const slots = { attacker: attackerId, defender: defenderId, tiles: gained, ...(loot.gold > 0 || loot.food > 0 ? { loot } : {}) };
  let attackerText;
  let defenderText;
  if (won) {
    attackerText = withRel(textOr(ctx, 'battle_won', slots, `⚔️ [${attacker.name}] บุกชนะ [${defender.name}] ยึดชายแดนได้ ${gained} ช่อง${lootText}`), relText);
    // ฝ่ายรับเห็นในมุมของตัวเอง (ขึ้นต้นด้วยชื่อฝ่ายรับ — QA เดิม)
    defenderText = `⚠️ [${defender.name}] ถูก [${attacker.name}] บุก เสียชายแดน ${gained} ช่อง${lootText ? ` ถูกริบทอง ${loot.gold} อาหาร ${loot.food}` : ''} — ${relText}`;
    speak(ctx, attackerId, 'conquer_win', { target: defenderId, gained, loot });
    speak(ctx, defenderId, 'condemn', { target: attackerId, won: false });
  } else {
    attackerText = withRel(textOr(ctx, 'battle_lost', slots, `🛡️ [${defender.name}] ต้านการบุกของ [${attacker.name}] ได้สำเร็จ ฝ่ายบุกถอยทัพกลับไป`), relText);
    defenderText = `🛡️ [${defender.name}] ต้านการบุกของ [${attacker.name}] ได้ — ${relText}`;
    speak(ctx, attackerId, 'conquer_lose', { target: defenderId });
    speak(ctx, defenderId, 'defend_win', { target: attackerId });
  }
  tell(ctx, attackerId, attackerText, won ? 'ok' : 'warn');
  tell(ctx, defenderId, defenderText, won ? 'warn' : 'ok');
  for (const id of [...war.allies.attacker, ...war.allies.defender]) tell(ctx, id, warSide(war, id) === 'attacker' ? attackerText : defenderText);
  ctx.emit(EVENTS.SFX, { kind: 'event' });
  return result;
}

/** ทุกชั่วโมงเกม: ถึงเวลารบ → รบ | ยังไม่ถึง → อัปเดต forecast | สงครามที่จบนานแล้วถูกลบ */
function warsOnHour(ctx) {
  if (!Array.isArray(ctx.state.wars)) ctx.state.wars = [];
  const W = ctx.balance.diplomacy.war;
  for (const war of ctx.state.wars) {
    if (war?.status !== 'declared') continue;
    if (!ctx.state.kingdoms[war.attacker] || !ctx.state.kingdoms[war.defender]) { endWar(ctx, war, 'cancelled', { cancelled: true }); continue; }
    if (!war.allies || typeof war.allies !== 'object') war.allies = { attacker: [], defender: [] };
    for (const side of ['attacker', 'defender']) war.allies[side] = (Array.isArray(war.allies[side]) ? war.allies[side] : []).filter((id) => ctx.state.kingdoms[id]);
    if (ctx.minutes >= num(war.battleAt)) resolveBattle(ctx, war);
    else war.forecast = battleForecast(ctx, war);
  }
  const keep = Math.round(W.keepEndedDays * MINUTES_PER_DAY);
  ctx.state.wars = ctx.state.wars.filter((w) => w && (w.status === 'declared' || !(num(w.endedAt) + keep <= ctx.minutes)));
  if (ctx.state.wars.length > W.maxWars) {
    const ended = ctx.state.wars.filter((w) => w.status !== 'declared');
    const drop = new Set(ended.slice(0, ctx.state.wars.length - W.maxWars));
    ctx.state.wars = ctx.state.wars.filter((w) => !drop.has(w));
  }
}

// ============================================================================
// ข้อเสนอเหตุการณ์ที่เกี่ยวกับสงคราม/ความช่วยเหลือ (ENGINE §21) — ใช้คิวข้อเสนอ §17 | terms มุมผู้เสนอ
//   tribute { warId, gold } (คำขาด) · help { resource, amount } | help { warId } (ขอให้ช่วยรบ) · peace { gold, warId|null, days }
// ============================================================================

registerOfferHandler('tribute', {
  proposal: (offer) => ({ type: 'tribute', from: offer.from, warId: offer.terms?.warId, gold: offer.terms?.gold }),
  describe: (ctx, offer, toId) => {
    const war = findWar(ctx.state, offer.terms?.warId);
    const wait = war ? formatWait(num(war.battleAt) - ctx.minutes) : '';
    return textOr(ctx, 'tribute_offer', { from: offer.from, to: toId, gold: num(offer.terms?.gold), ...(war ? { wait: Math.max(0, num(war.battleAt) - ctx.minutes) } : {}) },
      `[${kname(ctx, offer.from)}] ยื่นคำขาด: จ่าย ${num(offer.terms?.gold)} ทอง ไม่งั้นจะยกทัพมาบุก${wait ? `ใน${wait.replace('อีก ', '')}` : ''} (ไม่ตอบ = สู้)`);
  },
  check: (ctx, offer, toId) => {
    const { war, error } = defenderWar(ctx, offer.terms?.warId, toId);
    if (error) return { ok: false, reason: error };
    return doPayTribute({ ...ctx, dryRun: true }, war);
  },
  execute(ctx, offer, toId) {
    const { war, error } = defenderWar(ctx, offer.terms?.warId, toId);
    if (error) return { ok: false, reason: error };
    return doPayTribute(ctx, war);
  },
  onReject(ctx, offer, toId) {
    const { war } = defenderWar(ctx, offer.terms?.warId, toId);
    if (war) doStandFirm(ctx, war);
  },
});

/** ของที่ขอช่วยยังให้ได้ไหม (ผู้ให้มีของ ผู้ขอมีที่เก็บ) */
function helpGoodsStatus(ctx, giverId, askerId, resource, amount) {
  const giver = ctx.state.kingdoms[giverId];
  if (!canAfford(giver, { [resource]: amount })) return { ok: false, reason: `${giver.name} มี${resLabel(resource)}ไม่พอ` };
  if (freeSpace(ctx, askerId, resource) < 1) return { ok: false, reason: `คลัง${resLabel(resource)}ของ ${kname(ctx, askerId)} เต็มแล้ว` };
  return { ok: true };
}

/** ให้ของช่วย: โอน + บุญคุณ + ความสัมพันธ์เหมือนของขวัญ */
function giveHelp(ctx, giverId, askerId, resource, amount) {
  const moved = Math.floor(transferResource(ctx, giverId, askerId, resource, amount, 'gift'));
  if (moved <= 0) return { ok: false, reason: `ส่ง${resLabel(resource)}ไม่สำเร็จ` };
  addGratitude(ctx, askerId, giverId, ctx.balance.diplomacy.ledger.gratitude.help);
  const gain = Math.max(1, Math.round(ctx.balance.diplomacy.ledger.gratitude.help / 3));
  adjustRelation(ctx, giverId, askerId, gain, 'gift');
  speak(ctx, giverId, 'help_given', { target: askerId, resource, amount: moved });
  const text = textOr(ctx, 'help_given', { from: giverId, to: askerId, resource, amount: moved },
    `🤲 [${kname(ctx, giverId)}] ส่ง${resLabel(resource)} ${moved} หน่วยช่วย [${kname(ctx, askerId)}] — ความสัมพันธ์ +${gain}`);
  return { ok: true, moved, text };
}

registerOfferHandler('help', {
  proposal: (offer) => ({ type: 'help', from: offer.from, ...(offer.terms || {}) }),
  describe: (ctx, offer, toId) => {
    const t = offer.terms || {};
    if (t.warId) {
      const war = findWar(ctx.state, t.warId);
      const enemy = war ? (war.attacker === offer.from ? war.defender : war.attacker) : null;
      return textOr(ctx, 'help_request', { from: offer.from, to: toId, enemy },
        `[${kname(ctx, offer.from)}] ขอให้ส่งกำลังไปช่วยรบกับ [${kname(ctx, enemy)}]${war ? ` (รบ${formatWait(num(war.battleAt) - ctx.minutes)})` : ''}`);
    }
    return textOr(ctx, 'help_request', { from: offer.from, to: toId, resource: t.resource, amount: t.amount },
      `[${kname(ctx, offer.from)}] กำลังลำบาก ขอความช่วยเหลือ: ${resLabel(t.resource)} ${num(t.amount)} หน่วย`);
  },
  check: (ctx, offer, toId) => {
    const t = offer.terms || {};
    if (t.warId) {
      const war = findWar(ctx.state, t.warId);
      if (!war || war.status !== 'declared') return { ok: false, reason: 'สงครามนี้จบไปแล้ว' };
      const side = warSide(war, offer.from) && (war.attacker === offer.from ? 'attacker' : 'defender');
      return side && canJoin(ctx, war, side, toId) ? { ok: true } : { ok: false, reason: 'เข้าร่วมสงครามนี้ไม่ได้แล้ว' };
    }
    return helpGoodsStatus(ctx, toId, offer.from, t.resource, num(t.amount));
  },
  execute(ctx, offer, toId) {
    const t = offer.terms || {};
    if (t.warId) {
      const war = findWar(ctx.state, t.warId);
      const side = war?.status === 'declared' ? (war.attacker === offer.from ? 'attacker' : war.defender === offer.from ? 'defender' : null) : null;
      if (!side || !joinWar(ctx, war, side, toId)) return { ok: false, reason: 'เข้าร่วมสงครามนี้ไม่ได้แล้ว' };
      return { ok: true, receiverText: `🛡️ [${kname(ctx, toId)}] ส่งกำลังไปช่วย [${kname(ctx, offer.from)}]`, proposerText: 'ส่งกำลังมาช่วยรบ' };
    }
    const st = helpGoodsStatus(ctx, toId, offer.from, t.resource, num(t.amount));
    if (!st.ok) return st;
    const res = giveHelp(ctx, toId, offer.from, t.resource, num(t.amount));
    if (!res.ok) return res;
    return { ok: true, receiverText: res.text, proposerText: `ได้รับ${resLabel(t.resource)} ${res.moved} หน่วย` };
  },
  onReject(ctx, offer, toId) {
    if (!offer.terms?.warId) addGrudge(ctx, offer.from, toId, ctx.balance.diplomacy.ledger.grudge.helpRefused);
  },
  speak(ctx, offer, toId, accepted, reasonKey) {
    if (offer.terms?.warId) {
      if (!accepted) speak(ctx, toId, 'ally_decline', { target: offer.from, reason: reasonKey });
    } else if (!accepted) speak(ctx, toId, 'help_refused', { target: offer.from, reason: reasonKey });
  },
});

/** สงบศึก/คืนดี: ผู้เสนอจ่ายทอง → (มีสงคราม) เลิกรบ | แค้นผู้รับลด | สัญญาไม่รุกราน */
function makePeace(ctx, fromId, toId, gold, warId) {
  const P = ctx.balance.diplomacy.peace;
  const war = warId ? findWar(ctx.state, warId) : null;
  if (warId && (!war || war.status !== 'declared')) return { ok: false, reason: 'สงครามนี้จบไปแล้ว' };
  if (!canAfford(ctx.state.kingdoms[fromId], { gold })) return { ok: false, reason: `${kname(ctx, fromId)} มีทองไม่พอ` };
  const paid = Math.floor(transferResource(ctx, fromId, toId, 'gold', gold, 'peace'));
  if (paid <= 0) return { ok: false, reason: 'โอนทองไม่สำเร็จ' };
  if (war) {
    endWar(ctx, war, 'cancelled', { peace: paid });
    setTruce(ctx, war.attacker, war.defender, ctx.balance.diplomacy.war.truceDays);
  }
  addGrudge(ctx, toId, fromId, -paid * P.grudgePerGold);
  addPact(ctx, fromId, toId, 'nonaggression', P.days);
  speak(ctx, toId, 'peace_accept', { target: fromId, gold: paid });
  const text = textOr(ctx, 'peace_accepted', { from: fromId, to: toId, gold: paid, days: P.days },
    `🕊️ [${kname(ctx, toId)}] รับข้อเสนอสงบศึกจาก [${kname(ctx, fromId)}] (ได้ทอง ${paid})${war ? ' — สงครามยุติ' : ''} สัญญาไม่รุกราน ${Math.round(P.days)} วัน`);
  return { ok: true, paid, text };
}

registerOfferHandler('peace', {
  proposal: (offer) => ({ type: 'peace', from: offer.from, gold: offer.terms?.gold, warId: offer.terms?.warId ?? null }),
  describe: (ctx, offer, toId) => {
    const t = offer.terms || {};
    return textOr(ctx, 'peace_offer', { from: offer.from, to: toId, gold: num(t.gold), days: num(t.days) || ctx.balance.diplomacy.peace.days },
      `[${kname(ctx, offer.from)}] ขอ${t.warId ? 'สงบศึก' : 'คืนดี'}: จ่าย ${num(t.gold)} ทอง${t.warId ? ' เพื่อเลิกสงคราม' : ' ขอให้ลืมความแค้น'} และไม่รุกรานกัน ${Math.round(num(t.days) || ctx.balance.diplomacy.peace.days)} วัน`);
  },
  check: (ctx, offer, toId) => {
    const t = offer.terms || {};
    if (t.warId && !warBetween(ctx.state, offer.from, toId)) return { ok: false, reason: 'สงครามนี้จบไปแล้ว' };
    if (!canAfford(ctx.state.kingdoms[offer.from], { gold: num(t.gold) })) return { ok: false, reason: `${kname(ctx, offer.from)} มีทองไม่พอแล้ว` };
    if (freeSpace(ctx, toId, 'gold') < 1) return { ok: false, reason: 'คลังทองของเราเต็ม' };
    return { ok: true };
  },
  execute(ctx, offer, toId) {
    const t = offer.terms || {};
    const res = makePeace(ctx, offer.from, toId, num(t.gold), t.warId ?? null);
    if (!res.ok) return res;
    return { ok: true, receiverText: res.text, proposerText: `สงบศึกแล้ว (จ่าย ${res.paid} ทอง)` };
  },
  speak(ctx, offer, toId, accepted) {
    if (!accepted) speak(ctx, toId, 'peace_reject', { target: offer.from });
  },
});

const resLabel = (key) => RESOURCE_LABELS[key] ?? key;

/**
 * propose { to, type, ... } — ยื่นข้อเสนอเหตุการณ์ (ENGINE §21): เมือง AI ตัดสินทันที | เมืองที่ผู้เล่นคุม → เข้าคิว
 *   'help' { resource, amount } ขอของช่วย | 'help' { warId } ขอให้มาช่วยรบ | 'alliance' { days? } | 'peace' { gold, warId? }
 */
function proposeCommand(ctx, params) {
  const fromId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params?.to);
  if (targetError) return { ok: false, reason: targetError };
  const toId = params.to;
  const D = ctx.balance.diplomacy;
  const type = params.type;
  if (type === 'alliance') return proposeAlliance(ctx, fromId, toId, Math.floor(num(params.days)));
  if (type === 'help') {
    if (params.warId !== undefined && params.warId !== null) {
      const war = findWar(ctx.state, params.warId);
      if (!war || war.status !== 'declared') return { ok: false, reason: 'ไม่พบสงครามนี้ (อาจจบไปแล้ว)' };
      return requestWarHelp(ctx, war, fromId, toId);
    }
    const resource = params.resource;
    if (!RESOURCE_LABELS[resource]) return { ok: false, reason: 'ไม่รู้จักทรัพยากรนี้' };
    const amount = Math.floor(Number(params.amount));
    if (!Number.isFinite(amount) || amount < 1 || amount > D.help.maxAmount) return { ok: false, reason: `จำนวนต้องเป็นจำนวนเต็ม 1–${D.help.maxAmount}` };
    if (freeSpace(ctx, fromId, resource) < 1) return { ok: false, reason: `คลัง${resLabel(resource)}ของเราเต็มแล้ว` };
    const st = helpGoodsStatus(ctx, toId, fromId, resource, amount);
    if (!st.ok) return st;
    return proposeEvent(ctx, fromId, toId, 'help', { resource, amount }, () => {
      const res = giveHelp(ctx, toId, fromId, resource, amount);
      if (!res.ok) return res;
      logForKingdom(ctx, toId, res.text);
      return { ok: true, message: res.text, data: { received: res.moved } };
    });
  }
  if (type === 'peace') {
    const gold = Math.floor(Number(params.gold));
    if (!Number.isFinite(gold) || gold < D.peace.minGold || gold > D.war.demand.max) return { ok: false, reason: `ทองต้องเป็นจำนวนเต็ม ${D.peace.minGold}–${D.war.demand.max}` };
    if (!canAfford(ctx.kingdom, { gold })) return { ok: false, reason: notEnoughReason(ctx.kingdom, { gold }, 'ทองไม่พอ') };
    let warId = params.warId ?? null;
    if (warId !== null) {
      const war = findWar(ctx.state, warId);
      if (!war || war.status !== 'declared' || !((war.attacker === fromId && war.defender === toId) || (war.attacker === toId && war.defender === fromId))) {
        return { ok: false, reason: `ไม่พบสงครามกับ ${kname(ctx, toId)} (อาจจบไปแล้ว)` };
      }
    } else warId = warBetween(ctx.state, fromId, toId)?.id ?? null;
    const war = warId ? findWar(ctx.state, warId) : null;
    return proposeEvent(ctx, fromId, toId, 'peace', { gold, warId, days: D.peace.days }, () => {
      const res = makePeace(ctx, fromId, toId, gold, warId);
      if (!res.ok) return res;
      logForKingdom(ctx, toId, res.text);
      return { ok: true, message: res.text, data: { paid: res.paid, warId } };
    }, war ? { expiresAt: war.battleAt } : {});
  }
  return { ok: false, reason: 'ไม่รู้จักชนิดข้อเสนอนี้ (help / alliance / peace)' };
}

// ============================================================================
// ความมั่นคงรายวัน: ความเหนื่อยล้าจากสงครามลดลง, unrest สูงมาก → ชายแดนแยกตัว
// ============================================================================

/** ช่องว่างของเมืองที่อยู่ริมเขต (ติดช่องที่ไม่ใช่ของเรา) เรียงจากไกลศาลากลางที่สุด */
function outerEmptyTiles(ctx, kId) {
  const world = ctx.world;
  const doors = doorKeys(world);
  const size = mapSizeOf(world);
  const hall = townHallOf(world, kId);
  if (!hall) return [];
  const list = [];
  forEachTile(world, (t, gx, gy) => {
    if (t.owner !== kId || t.building || t.reserved || doors.has(gx * size + gy)) return;
    for (const [dx, dy] of NEIGHBORS4) {
      const n = getTile(world, gx + dx, gy + dy);
      if (n && n.owner !== kId) { list.push(t); return; }
    }
  });
  list.sort((a, b) => manhattan(b.gx, b.gy, hall.gx, hall.gy) - manhattan(a.gx, a.gy, hall.gx, hall.gy) || a.gx - b.gx || a.gy - b.gy);
  return list;
}

function dailySecurity(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const W = ctx.balance.diplomacy.war;
  const Sec = ctx.balance.diplomacy.security;
  const d = ensureDiplo(k);
  d.weariness = Math.max(0, round1(d.weariness - W.weariness.decayPerDay));

  if (num(k.unrest) < Sec.revoltUnrest || !ctx.world) return;
  if (!ctx.rng.chance(Sec.revoltChancePerDay)) return;
  const lost = outerEmptyTiles(ctx, kId).slice(0, Sec.revoltTiles);
  if (lost.length === 0) return;
  for (const t of lost) t.owner = null;
  pushEventLog(`🔥 ความไม่สงบใน ${k.name} รุนแรงจนหมู่บ้านชายแดน ${lost.length} ช่องแยกตัวออกไป`, kId);
  ctx.emit(EVENTS.TOAST, { message: `🔥 ${k.name}: ชายแดนแยกตัวเพราะความไม่สงบสูง (${Math.round(k.unrest)})`, tone: 'warn', kingdomId: kId });
}

export const territorySystem = {
  id: 'territory',

  onReset(ctx) {
    for (const k of Object.values(ctx.state.kingdoms)) ensureDiplo(k);
    if (!Array.isArray(ctx.state.wars)) ctx.state.wars = [];
  },

  /** สงคราม: ถึงเวลารบ → รบ | อัปเดตโอกาสชนะ | ลบสงครามที่จบนานแล้ว (ก่อนระบบการทูตตัดสินคิวข้อเสนอ) */
  onHour(ctx) {
    warsOnHour(ctx);
  },

  onDay(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms)) dailySecurity(ctx, kId);
  },
};

export const territoryCommands = {
  claimLand: claimLandCommand,
  buyLand: buyLandCommand,
  declareWar: declareWarCommand,
  respondWar: respondWarCommand,
  cancelWar: cancelWarCommand,
  propose: proposeCommand,
  // เดิม: บุกทันที → ตอนนี้ = ประกาศสงครามแบบไม่มีคำขาด (ENGINE §21)
  conquer: (ctx, params) => declareWarCommand(ctx, { target: params?.target }),
};

// เวลาพักรบเป็นนาที (ใช้ในเทสต์/AI)
export const truceMinutes = (ctx) => Math.round(ctx.balance.diplomacy.war.truceDays * MINUTES_PER_DAY);
