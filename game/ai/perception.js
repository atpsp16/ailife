// ผู้ดูแล: ผู้ช้วย6 — การรับรู้ของสมอง AI: สรุปสถานะเมืองและเพื่อนบ้านเป็น snapshot (อ่านอย่างเดียว)
import { RESOURCE_KEYS } from '@/game/config/buildings';
import { DAYS_PER_SEASON, MINUTES_PER_DAY, dayIndex, seasonIndex } from '@/game/core/clock';
import { SEASONS } from '@/game/config/buildings';
import { getPersonality } from '@/game/ai/personalities';
import { dailyFood, fillRatios, foodDays, surplusAmount } from '@/game/ai/economyView';
import { buildingCounts, isBuildingActive, storageCap } from '@/game/sim/systems/economy';
import { NEIGHBORS4, bedsOf, borderTiles, chebyshev, freeBuildSlots, frontierTiles, getTile, kingdomBuildings, territoryCount, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';
import { alliesOf, cooldownLeft, eventOfferWait, getRelation, ledgerOf, pactBetween, pendingOffer, warBetween } from '@/game/sim/systems/diplomacy';
import { estimateWinChance, militaryStrength, warOutlook, warSide, warsInvolving } from '@/game/sim/systems/territory';
import { aiModeOf, isAutoAi } from '@/game/ai/mode';
import { resourceOfObject } from '@/game/config/mapObjects';
import { victoryShare, worldLeader } from '@/game/ai/negotiation';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** ระดับความยากของเมืองนี้: เมือง AI (auto) ใช้ gameState.aiDifficulty | เมืองผู้เล่น/ค่าผิด = 'normal' */
export function aiDifficultyOf(ctx, kingdom) {
  const level = ctx.state?.aiDifficulty;
  return isAutoAi(kingdom) && ctx.balance.ai.difficulty?.[level] ? level : 'normal';
}

/** ตัวปรับของระดับความยาก (balance.ai.difficulty) */
export const difficultyKnobs = (ctx, kingdom) => ctx.balance.ai.difficulty?.[aiDifficultyOf(ctx, kingdom)] ?? { intervalMult: 1, extraActions: 0, noiseMult: 1, minWinShift: 0, aggressionMult: 1 };

/** อีกกี่วันถึงฤดูหนาว (0 = อยู่ในฤดูหนาวแล้ว) */
export function daysToWinter(minutes) {
  const winterIdx = SEASONS.findIndex((s) => s.id === 'winter');
  const cur = seasonIndex(minutes);
  if (cur === winterIdx) return 0;
  const dayInSeason = dayIndex(minutes) % DAYS_PER_SEASON;
  const seasonsAhead = (winterIdx - cur + SEASONS.length) % SEASONS.length;
  return seasonsAhead * DAYS_PER_SEASON - dayInSeason;
}

// วัตถุบนแผนที่ → ทรัพยากรที่ชาวเมืองเก็บได้ (ตรงกับ FOCUS_OBJECTS ใน sim/systems/agents.js)
// ชนิดวัตถุ → ทรัพยากร มาจากตารางกลางของผู้ช่วย3 (game/config/mapObjects.js §20) — ต้นไม้/หินชนิดใหม่นับเป็นแหล่งได้เอง
// จุดตกปลา (ในน้ำ) นับแยกด้านล่าง
const sourceOf = (type) => (type === 'fish_spot' ? null : resourceOfObject(type));

/**
 * สำรวจแหล่งทรัพยากรที่ชาวเมืองเดินไปเก็บได้จริง: BFS จากศาลากลางผ่านช่องที่เดินได้
 * ในขอบเขตเดียวกับการเก็บของของชาวเมือง (balance.world.agents.searchMaxDistance / searchMaxNodes)
 * @returns {{ food, wood, stone, gold, herbs, fishSpots: { nodes, amount } }} nodes = จำนวนแหล่ง (food รวมจุดตกปลา)
 */
export function surveySources(ctx, kId) {
  const out = { food: { nodes: 0, amount: 0 }, wood: { nodes: 0, amount: 0 }, stone: { nodes: 0, amount: 0 }, gold: { nodes: 0, amount: 0 }, herbs: { nodes: 0, amount: 0 }, fishSpots: { nodes: 0, amount: 0 } };
  const world = ctx.world;
  const size = world?.grid?.length ?? 0;
  const hall = townHallOf(world, kId);
  if (!size || !hall) return out;
  const A = ctx.balance.world?.agents ?? {};
  const maxDist = A.searchMaxDistance ?? ctx.balance.ai.sources.fallbackDistance;
  const maxNodes = A.searchMaxNodes ?? ctx.balance.ai.sources.fallbackNodes;
  const start = hall.door ?? { gx: hall.gx, gy: hall.gy + 1 };
  const seen = new Uint8Array(size * size);
  const fishSeen = new Uint8Array(size * size);
  const queue = [[start.gx, start.gy, 0]];
  if (!tileIsWalkable(getTile(world, start.gx, start.gy))) return out;
  seen[start.gx * size + start.gy] = 1;
  let head = 0;
  while (head < queue.length && head < maxNodes) {
    const [gx, gy, d] = queue[head++];
    const t = world.grid[gx][gy];
    const res = t.object && t.object.amount > 0 ? sourceOf(t.object.type) : null;
    if (res && !t.building) { out[res].nodes++; out[res].amount += t.object.amount; }
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = gx + dx, ny = gy + dy;
      const n = getTile(world, nx, ny);
      if (!n) continue;
      const idx = nx * size + ny;
      if (n.terrain === 'water' && n.object?.type === 'fish_spot' && !fishSeen[idx]) {
        fishSeen[idx] = 1;
        out.fishSpots.nodes++;
        out.food.nodes++;
      }
      if (seen[idx] || d + 1 > maxDist || !tileIsWalkable(n)) continue;
      seen[idx] = 1;
      queue.push([nx, ny, d + 1]);
    }
  }
  return out;
}

/** เมืองนี้ถูกเมือง otherId บุกภายในกี่วันที่ผ่านมา (จาก diplo.recent) */
function attackedBy(ctx, kingdom, otherId, days) {
  const since = ctx.minutes - days * MINUTES_PER_DAY;
  return (kingdom.diplo?.recent || []).some((e) => e.reason === 'war' && e.actor === otherId && e.with === otherId && e.minutes >= since);
}

/**
 * โอกาสชนะถ้าเราประกาศสงครามกับ otherId (§21): สูตรเดิม (warOutlook) + สิ่งที่รู้ล่วงหน้าว่าจะเกิดตอนรบ
 * — พันธมิตร (สัญญา alliance) ของอีกฝ่ายเข้าร่วมทันที (กำลัง × allyShare) และฝ่ายรับจะตั้งแนวป้องกัน (× 1 + fortifyBonus)
 * ไม่งั้น AI ประกาศสงครามกับเมืองที่มีพันธมิตรแข็งแล้วแพ้เกือบทุกครั้ง (batch 28×5 ก่อนแก้: ฝ่ายบุกแพ้ 17/20)
 */
function expectedOutlook(ctx, kId, otherId) {
  const base = warOutlook(ctx, kId, otherId);
  const W = ctx.balance.diplomacy.war;
  const share = ctx.balance.diplomacy.pact.alliance.allyShare;
  const helpers = alliesOf(ctx.state, otherId).filter((id) => id !== kId && !pactBetween(ctx.state, id, kId));
  const allyPower = share * helpers.reduce((sum, id) => sum + militaryStrength(ctx, id), 0);
  const defense = Math.round((base.defense + allyPower * W.defenderBonus) * (1 + W.fortifyBonus) * 10) / 10;
  return { ...base, defense, winChance: estimateWinChance(base.attack, defense, W.randomness), allies: helpers };
}

function neighborView(ctx, kId, otherId) {
  const world = ctx.world;
  const other = ctx.state.kingdoms[otherId];
  const theirBorder = borderTiles(world, otherId, kId);
  const N = ctx.balance.ai;
  return {
    id: otherId,
    name: other.name,
    personality: other.personality,
    aiEnabled: isAutoAi(other), // AI เล่นเมืองนั้นเอง (false = ผู้เล่นคุม: ข้อเสนอเข้าคิวรอผู้เล่นตอบ)
    relation: getRelation(ctx.state, kId, otherId),
    touching: theirBorder.length > 0,
    sellableBorder: theirBorder.filter((t) => !t.building && !t.reserved).length,
    strength: militaryStrength(ctx, otherId),
    outlook: theirBorder.length > 0 ? expectedOutlook(ctx, kId, otherId) : null,
    threat: theirBorder.length > 0 ? warOutlook(ctx, otherId, kId).winChance : 0,
    foodDays: foodDays(ctx, otherId),
    fill: fillRatios(ctx, otherId),
    surplus: Object.fromEntries(RESOURCE_KEYS.map((key) => [key, surplusAmount(ctx, otherId, key)])),
    resources: { ...other.resources },
    truceLeft: cooldownLeft(ctx, kId, 'truce', otherId),
    // บัญชีแค้น/บุญคุณ (§21): grudge/gratitude = เราที่มีต่อเมืองนั้น | theirGrudge = เมืองนั้นที่มีต่อเรา
    grudge: ledgerOf(ctx.state, kId, otherId).grudge,
    gratitude: ledgerOf(ctx.state, kId, otherId).gratitude,
    theirGrudge: ledgerOf(ctx.state, otherId, kId).grudge,
    // แค้นถึงเกณฑ์ = เคยถูกบุก/รังแกมา (แก้แค้นได้แม้บุคลิกไม่บุกก่อน) — เดิมจำได้แค่ diplo.recent 10 วัน
    attackedUs: attackedBy(ctx, ctx.state.kingdoms[kId], otherId, N.diplomacy.grudgeDays) || ledgerOf(ctx.state, kId, otherId).grudge >= ctx.balance.diplomacy.ledger.revengeGrudge,
    pact: pactBetween(ctx.state, kId, otherId)?.type ?? null,
    atWar: Boolean(warBetween(ctx.state, kId, otherId)),
    // เมืองผู้เล่น: เพิ่งได้รับข้อเสนอเหตุการณ์ (help/alliance/peace) จากเมือง AI → รอ offers.eventGapDays (นาทีที่เหลือ)
    eventOfferWait: eventOfferWait(ctx, otherId),
    // ข้อเสนอของเราที่ยังค้างในคิวของเมืองนั้น (ผู้เล่นยังไม่ตอบ) → ไม่ส่งซ้ำ
    pendingTrade: Boolean(pendingOffer(ctx.state, otherId, kId, 'trade')),
    pendingLand: Boolean(pendingOffer(ctx.state, otherId, kId, 'land')),
    // เพิ่งยื่นข้อเสนอการค้าถึงเมืองผู้เล่นนั้น → รอให้ครบ offers.aiTradeGapDays ก่อน (นาทีที่เหลือ)
    tradeOfferWait: cooldownLeft(ctx, kId, 'tradeOffer', otherId),
  };
}

/**
 * snapshot ของเมือง kId ณ ตอนนี้
 * @returns {object} ดูฟิลด์ในโค้ด (ใช้โดย needs/options/policy และส่งให้บทพูด)
 */
export function perceive(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const world = ctx.world;
  const N = ctx.balance.ai.needs;
  const adultAge = ctx.balance.society?.age?.adultAge ?? ctx.balance.diplomacy.strength.adultAgeFallback;

  const citizens = (world?.agents || []).filter((a) => a.kingdom === kId);
  let adults = 0;
  let children = 0;
  let sick = 0;
  let guildMembers = 0;
  const villagers = [];
  const professionals = {};
  for (const a of citizens) {
    const adult = num(a.age) >= adultAge;
    if (adult) adults++;
    else children++;
    if (a.isSick) sick++;
    if (a.inGuild) guildMembers++;
    else if (a.profession && a.profession !== 'villager') professionals[a.profession] = (professionals[a.profession] || 0) + 1;
    else if (adult && !a.isSick) villagers.push(a);
  }

  const allBuildings = {};
  const houses = []; // บ้านที่อัปเกรดได้ในที่เดิม (ENGINE §18): ระดับ 1–4
  for (const b of kingdomBuildings(world, kId)) {
    allBuildings[b.type] = (allBuildings[b.type] || 0) + 1;
    if (b.type === 'house') {
      houses.push({ id: b.id, level: Math.max(1, Math.floor(num(b.level)) || 1), active: isBuildingActive(b), upgrading: Boolean(b.upgrading || b.upgradeTo) });
    }
  }
  const active = buildingCounts(ctx, kId);
  const beds = bedsOf(world, kId);
  const pop = citizens.length;
  const hall = townHallOf(world, kId);
  const monstersNear = hall
    ? (world.monsters || []).filter((m) => chebyshev(m.gx, m.gy, hall.gx, hall.gy) <= N.monsterRadius).length
    : 0;

  const others = Object.keys(ctx.state.kingdoms).filter((id) => id !== kId);
  const neighbors = others.map((id) => neighborView(ctx, kId, id));

  return {
    id: kId,
    name: k.name,
    personality: getPersonality(ctx, k),
    mode: aiModeOf(k), // auto | advisor | off (§19)
    // ระดับความยาก (§21) มีผลเฉพาะเมือง AI คู่แข่ง — ที่ปรึกษาของผู้เล่นใช้ normal เสมอ
    difficulty: aiDifficultyOf(ctx, k),
    aiMemory: k.ai?.memory || {},
    pop,
    adults,
    children,
    sick,
    guildMembers,
    villagers,
    professionals,
    beds,
    freeBeds: Math.max(0, beds - pop),
    homeless: Math.max(0, pop - beds),
    happiness: num(k.happiness),
    unrest: num(k.unrest),
    tax: num(k.tax),
    rationKey: k.rationKey,
    huntMode: Boolean(k.huntMode),
    techs: Array.isArray(k.techs) ? k.techs : [],
    crystals: { small: 0, medium: 0, rare: 0, ...(k.crystals || {}) },
    res: { ...k.resources },
    rates: { ...k.rates },
    surplus: Object.fromEntries(RESOURCE_KEYS.map((key) => [key, surplusAmount(ctx, kId, key)])),
    cap: storageCap(ctx, kId),
    fill: fillRatios(ctx, kId),
    foodDays: foodDays(ctx, kId),
    dailyFood: dailyFood(ctx, kId),
    // อาหารที่มอนสเตอร์ขโมยจากคลังเมื่อวาน (บุกถึงลานตอนทุกคนหลบในบ้าน — guild.js raidLoot) → ป้องกันเมือง = ปกป้องอาหาร
    raidLoss: num(k.econ?.lastDay?.out?.food?.monster),
    buildings: allBuildings, // รวมที่กำลังสร้าง (กันสร้างซ้ำ)
    activeBuildings: active,
    houses,
    territory: territoryCount(world, kId),
    freeSlots: freeBuildSlots(world, kId),
    frontier: frontierTiles(world, kId).length,
    needsLand: Boolean(k.society?.needsLand),
    sources: surveySources(ctx, kId), // แหล่งทรัพยากรที่ชาวเมืองเดินไปเก็บได้จริง
    // ค่าจ้างมืออาชีพเมื่อคืน (ระบบเศรษฐกิจของผู้ช้วย5): ratio < 1 = จ่ายไม่ครบ
    wages: { due: num(k.econ?.wages?.due), ratio: typeof k.econ?.wages?.ratio === 'number' ? k.econ.wages.ratio : 1, unpaidDays: num(k.econ?.wages?.unpaidDays) },
    monstersNear,
    daysToWinter: daysToWinter(ctx.minutes),
    strength: militaryStrength(ctx, kId),
    weariness: num(k.diplo?.weariness),
    wars: warViews(ctx, kId),
    // ทางชนะ (§21): ทางของบุคลิกคืบหน้าแค่ไหน + เมืองอื่นที่ใกล้ชนะ (ผู้นำที่ต้องสกัด) | share 0..1
    victory: {
      kind: getPersonality(ctx, k).victoryKind,
      share: victoryShare(ctx, kId, getPersonality(ctx, k).victoryKind),
      leader: worldLeader(ctx, kId),
    },
    neighbors,
  };
}

/**
 * สงครามที่ยังไม่รบที่เมืองนี้เกี่ยวข้อง (§21) → [{ id, side, main, enemy, hoursLeft, myWin, demand, stance }]
 * side = ฝั่งของเรา | main = เราเป็นคู่กรณีเอง (ไม่ใช่พันธมิตร) | myWin = โอกาสฝั่งเราชนะจาก forecast ล่าสุด
 */
function warViews(ctx, kId) {
  return warsInvolving(ctx.state, kId).map((w) => {
    const side = warSide(w, kId);
    const attackerWin = num(w.forecast?.attackerWin ?? 0.5);
    return {
      id: w.id,
      side,
      main: w.attacker === kId || w.defender === kId,
      enemy: side === 'attacker' ? w.defender : w.attacker,
      hoursLeft: Math.max(0, (num(w.battleAt) - ctx.minutes) / 60),
      myWin: side === 'attacker' ? attackerWin : 1 - attackerWin,
      demand: w.demand ? num(w.demand.gold) : 0,
      stance: w.stance ?? null,
    };
  });
}
