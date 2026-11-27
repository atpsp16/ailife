// ผู้ดูแล: ผู้ช้วย6 — ดินแดน ซื้อที่ดิน สงคราม ความมั่นคง + command buyLand/conquer
// แก้ QA ข้อ 2: ซื้อ/ยึดแล้วไม่ได้อาคาร (โอนเฉพาะช่องว่างที่ติดชายแดนจริง ต่อกันเป็นผืน) และสงครามแพ้ได้ตามกำลัง
// แก้ QA ข้อ 9 (ฝั่งความมั่นคง): unrest สูง → กำลังรบลด และชายแดนเริ่มแยกตัวเป็นที่ไม่มีเจ้าของ
// การขยายเขตมี 3 ทาง: claimLand (ผนวกที่ว่าง), buyLand (ซื้อ), conquer (ยึด) — การก่อสร้างไม่ยึดที่ให้ฟรี
import { EVENTS } from '@/game/core/events';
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
  adjustRelation, cooldownLeft, ensureDiplo, formatWait, getRelation, isPlayerControlled, logForKingdom, queueOffer, registerOfferHandler, setCooldown,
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
// สงคราม: ผลตามกำลัง มีโอกาสแพ้ มี cooldown และความเหนื่อยล้า
// ============================================================================

function conquerCommand(ctx, params) {
  const W = ctx.balance.diplomacy.war;
  const attackerId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.target);
  if (targetError) return { ok: false, reason: targetError };
  const defenderId = params.target;
  const attacker = ctx.kingdom;
  const defender = ctx.state.kingdoms[defenderId];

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
  if (ctx.dryRun) return { ok: true, data: outlook };

  spend(ctx, attackerId, cost, 'war');
  const r = W.randomness;
  const attackPower = outlook.attack * ctx.rng.float(1 - r, 1 + r);
  const defensePower = outlook.defense * ctx.rng.float(1 - r, 1 + r);
  const won = attackPower > defensePower;

  const relationBefore = getRelation(ctx.state, attackerId, defenderId);
  const relation = adjustRelation(ctx, attackerId, defenderId, W.relationOnAttack, 'war');
  const relText = `ความสัมพันธ์ ${fmtDelta(relation - relationBefore)}`;
  const da = ensureDiplo(attacker);
  const dd = ensureDiplo(defender);
  da.weariness = clamp(da.weariness + W.weariness.attack, 0, W.weariness.max);
  dd.weariness = clamp(dd.weariness + W.weariness.defend, 0, W.weariness.max);
  setCooldown(ctx, attackerId, 'war', null, W.attackerCooldownDays);
  setCooldown(ctx, attackerId, 'truce', defenderId, W.truceDays);
  setCooldown(ctx, defenderId, 'truce', attackerId, W.truceDays);

  const A = W.aftermath;
  const loserId = won ? defenderId : attackerId;
  addEffect(ctx, attackerId, { key: `war:${defenderId}`, label: `ทำสงครามกับ ${defender.name}`, days: A.days, ...A.attacker });
  addEffect(ctx, defenderId, { key: `war:${attackerId}`, label: `ถูก ${attacker.name} บุก`, days: A.days, ...A.defender });
  addEffect(ctx, loserId, { key: `warloss:${won ? attackerId : defenderId}`, label: 'บ้านเมืองเสียหายจากสงคราม', days: A.days, production: { all: A.loserProduction } });

  let message;
  let defenderText;
  const data = { won, attack: outlook.attack, defense: outlook.defense, winChance: outlook.winChance, foodCost: outlook.foodCost, relation, relationDelta: round1(relation - relationBefore) };
  if (won) {
    const tiles = pickTransferTiles(ctx, defenderId, attackerId, W.tilesOnWin);
    const gained = transferTiles(tiles, attackerId);
    const gold = transferResource(ctx, defenderId, attackerId, 'gold', Math.floor(num(defender.resources.gold) * W.loot.gold), 'war');
    const food = transferResource(ctx, defenderId, attackerId, 'food', Math.floor(num(defender.resources.food) * W.loot.food), 'war');
    adjustMood(ctx, attackerId, { happiness: W.happiness.attackerWin, unrest: W.unrest.attack + W.unrest.winner });
    adjustMood(ctx, defenderId, { happiness: W.happiness.defenderLose, unrest: W.unrest.defenderLose });
    Object.assign(data, { gained, loot: { gold, food } });
    const lootText = gold > 0 || food > 0 ? ` ริบทอง ${Math.floor(gold)} อาหาร ${Math.floor(food)}` : '';
    message = `⚔️ [${attacker.name}] บุกชนะ [${defender.name}] ยึดชายแดนได้ ${gained} ช่อง${lootText} — ${relText}`;
    defenderText = `⚠️ [${defender.name}] ถูก [${attacker.name}] บุก เสียชายแดน ${gained} ช่อง${gold > 0 || food > 0 ? ` ถูกริบทอง ${Math.floor(gold)} อาหาร ${Math.floor(food)}` : ''} — ${relText}`;
    speak(ctx, attackerId, 'conquer_win', { target: defenderId, gained, loot: { gold, food } });
    speak(ctx, defenderId, 'condemn', { target: attackerId, won: false });
  } else {
    adjustMood(ctx, attackerId, { happiness: W.happiness.attackerLose, unrest: W.unrest.attack + W.unrest.attackerLose });
    adjustMood(ctx, defenderId, { happiness: W.happiness.defenderWin });
    Object.assign(data, { gained: 0 });
    message = `🛡️ [${defender.name}] ต้านการบุกของ [${attacker.name}] ได้สำเร็จ ฝ่ายบุกเสียเสบียง ${outlook.foodCost} โดยเปล่าประโยชน์ — ${relText}`;
    defenderText = `🛡️ [${defender.name}] ต้านการบุกของ [${attacker.name}] ได้ — ${relText}`;
    speak(ctx, attackerId, 'conquer_lose', { target: defenderId });
    speak(ctx, defenderId, 'defend_win', { target: attackerId });
  }
  // ฝ่ายถูกบุกต้องรู้เสมอ (ไม่ว่าผู้บุกเป็น AI หรือผู้เล่นอีกคน): บันทึกและแจ้งในมุมของฝ่ายรับ
  // ฝ่ายบุกได้ message ผ่าน executeCommand (บันทึก + toast เมื่อเป็นผู้เล่น)
  pushEventLog(defenderText, defenderId);
  ctx.emit(EVENTS.TOAST, { message: defenderText, tone: 'warn', kingdomId: defenderId });
  return { ok: true, message, sfx: 'event', data };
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
  },

  onDay(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms)) dailySecurity(ctx, kId);
  },
};

export const territoryCommands = {
  claimLand: claimLandCommand,
  buyLand: buyLandCommand,
  conquer: conquerCommand,
};

// เวลาพักรบเป็นนาที (ใช้ในเทสต์/AI)
export const truceMinutes = (ctx) => Math.round(ctx.balance.diplomacy.war.truceDays * MINUTES_PER_DAY);
