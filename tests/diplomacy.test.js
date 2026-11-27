// ผู้ดูแล: ผู้ช้วย6 — เทสต์การทูต/ดินแดน/สงคราม (QA ข้อ 2, 9 และ giftOverCap)
import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE } from '@/game/config/balance';
import { createKingdomObject } from '@/game/core/defaults';
import { cloneDefaultState, gameState, setGameState } from '@/game/core/state';
import { updateKingdomSpawnsForMapSize } from '@/game/core/map';
import { hashSeed } from '@/game/core/rng';
import { clearListeners, on } from '@/game/core/events';
import { executeCommand, canExecute } from '@/game/commands';
import { simulation } from '@/game/sim/Simulation';
import { registerAllSystems } from '@/game/sim/systems';
import { storageCap } from '@/game/sim/systems/economy';
import { borderTiles, kingdomBuildings, territoryCount } from '@/game/sim/world/grid';
import { addPact, adjustRelation, diplomacySystem, getRelation, getRelationKey, ledgerOf, pactBetween, relationView } from '@/game/sim/systems/diplomacy';
import { claimCost, findWar, militaryStrength, pickTransferTiles, territorySystem } from '@/game/sim/systems/territory';
import { evaluateProposal } from '@/game/ai/negotiation';

const D = BALANCE.diplomacy;
let seq = 0;

/** โลกหญ้าเรียบ: K1 ถือ x 0..11, K2 ถือ x 12..23 (เฉพาะ y < ownedRows) ที่เหลือว่าง */
function setup({ size = 24, ownedRows = 16, kingdoms = ['K1', 'K2'], relation = 40 } = {}) {
  clearListeners();
  const st = cloneDefaultState();
  st.kingdoms = Object.fromEntries(kingdoms.map((id) => [id, createKingdomObject(id)]));
  st.relations = {};
  for (let i = 0; i < kingdoms.length; i++) {
    for (let j = i + 1; j < kingdoms.length; j++) st.relations[getRelationKey(kingdoms[i], kingdoms[j])] = relation;
  }
  setGameState(st);
  updateKingdomSpawnsForMapSize(size, kingdoms);
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const col = [];
    for (let gy = 0; gy < size; gy++) {
      const owner = gy < ownedRows ? (gx < size / 2 ? 'K1' : 'K2') : null;
      col.push({ gx, gy, terrain: 'grass', biome: 'mint', deco: 0, elevation: 0, hasWaterfall: false, object: null, building: null, owner, explored: true, reserved: null });
    }
    grid.push(col);
  }
  const world = { grid, agents: [], monsters: [], drops: [], buildingsVersion: 0 };
  putBuilding(world, 'K1', 'townhall', 3, 3);
  putBuilding(world, 'K2', 'townhall', size - 4, 3);
  registerAllSystems();
  simulation.attachWorld(world);
  simulation.rng.setState(hashSeed('diplomacy-test'));
  const ctx = simulation.context();
  diplomacySystem.onReset(ctx);
  territorySystem.onReset(ctx);
  return world;
}

function putBuilding(world, kId, type, gx, gy) {
  const t = world.grid[gx][gy];
  t.building = { id: `b_${++seq}`, type, kingdom: kId, door: { gx, gy: gy + 1 }, gx, gy };
  t.owner = kId;
  world.buildingsVersion++;
  return t.building;
}

function addCitizens(world, kId, n, extra = {}) {
  for (let i = 0; i < n; i++) {
    world.agents.push({
      id: `agent_d${++seq}`, name: `คน ${seq}`, kingdom: kId, gx: 1, gy: 1, dir: 'SE', walkPhase: 0, state: 'IDLE',
      profession: 'villager', rank: 1, achProgress: 0, inGuild: false, isSick: false, carrying: null,
      skinTone: '#fff', hairColor: '#000', casualColor: '#f00', age: 25, health: 100, ...extra,
    });
  }
}

const ctx = () => simulation.context();
const K = (id) => gameState.kingdoms[id];

describe('ความสัมพันธ์', () => {
  beforeEach(() => setup({ relation: 40 }));

  it('key เรียงตัวอักษร และ clamp -100..100', () => {
    expect(getRelationKey('K2', 'K1')).toBe('K1-K2');
    adjustRelation(ctx(), 'K1', 'K2', 500, 'test');
    expect(getRelation(gameState, 'K2', 'K1')).toBe(100);
    adjustRelation(ctx(), 'K1', 'K2', -1000, 'test');
    expect(getRelation(gameState, 'K1', 'K2')).toBe(-100);
  });

  it('ค่อยๆ กลับหาค่ากลางทุกวัน (แค้นหายช้ากว่ามิตรภาพจาง)', () => {
    K('K1').personality = 'monarchy'; // relationBias 0 ทั้งคู่ → ค่ากลาง = baseline
    K('K2').personality = 'monarchy';
    gameState.relations['K1-K2'] = 40;
    diplomacySystem.onDay(ctx());
    expect(getRelation(gameState, 'K1', 'K2')).toBe(40 - D.relation.decayPerDay);
    gameState.relations['K1-K2'] = -40;
    diplomacySystem.onDay(ctx());
    expect(getRelation(gameState, 'K1', 'K2')).toBe(-40 + D.relation.recoverPerDay);
    gameState.relations['K1-K2'] = D.relation.baseline;
    diplomacySystem.onDay(ctx());
    expect(getRelation(gameState, 'K1', 'K2')).toBe(D.relation.baseline);
  });

  it('บุคลิกเลื่อนค่ากลาง: คู่ที่มีจักรวรรดิเย็นชาลง คู่สหพันธรัฐอบอุ่นขึ้น', () => {
    K('K1').personality = 'empire';
    K('K2').personality = 'monarchy';
    gameState.relations['K1-K2'] = 10;
    for (let d = 0; d < 80; d++) diplomacySystem.onDay(ctx());
    expect(getRelation(gameState, 'K1', 'K2')).toBe(D.relation.baseline + BALANCE.ai.personalities.empire.relationBias);
    K('K1').personality = 'federation';
    K('K2').personality = 'federation';
    for (let d = 0; d < 80; d++) diplomacySystem.onDay(ctx());
    expect(getRelation(gameState, 'K1', 'K2')).toBe(D.relation.baseline + 2 * BALANCE.ai.personalities.federation.relationBias);
  });

  it('onReset เติมคู่ที่ไม่มีค่าเป็นค่ากลาง', () => {
    delete gameState.relations['K1-K2'];
    diplomacySystem.onReset(ctx());
    expect(gameState.relations['K1-K2']).toBe(D.relation.baseline);
  });

  it('จำเหตุการณ์ทางการทูตไว้ให้ AI (ไม่จำการ decay)', () => {
    adjustRelation(ctx(), 'K1', 'K2', -10, 'war');
    diplomacySystem.onDay(ctx());
    expect(K('K1').diplo.recent[0]).toMatchObject({ with: 'K2', reason: 'war', delta: -10 });
    expect(K('K2').diplo.recent[0]).toMatchObject({ with: 'K1', reason: 'war' });
    expect(K('K1').diplo.recent).toHaveLength(1);
  });
});

describe('ของขวัญ (QA giftOverCap)', () => {
  beforeEach(() => setup());

  it('ส่งได้แค่ที่ผู้รับเก็บได้ ผู้ให้เสียแค่ส่วนนั้น', () => {
    const cap = storageCap(ctx(), 'K2').food;
    K('K1').resources.food = 100;
    K('K2').resources.food = cap - 4;
    const res = executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 30 }, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(K('K2').resources.food).toBe(cap);
    expect(K('K1').resources.food).toBe(96);
    expect(res.data.amount).toBe(4);
  });

  it('คลังผู้รับเต็มแล้ว ส่งไม่ได้ และไม่เสียของ', () => {
    K('K1').resources.food = 100;
    K('K2').resources.food = storageCap(ctx(), 'K2').food;
    const res = executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 });
    expect(res.ok).toBe(false);
    expect(K('K1').resources.food).toBe(100);
  });

  it('ตรวจ params: ทรัพยากรผิด จำนวนผิด ส่งให้ตัวเอง ของไม่พอ', () => {
    K('K1').resources.food = 5;
    expect(executeCommand('K1', 'gift', { to: 'K2', resource: 'mana', amount: 1 }).ok).toBe(false);
    expect(executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: -3 }).ok).toBe(false);
    expect(executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: NaN }).ok).toBe(false);
    expect(executeCommand('K1', 'gift', { to: 'K1', resource: 'food', amount: 1 }).ok).toBe(false);
    expect(executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 }).ok).toBe(false);
    expect(K('K1').resources.food).toBe(5);
  });

  it('ผู้รับที่ผู้เล่นคุม (ปิด AI) ได้ toast ของตัวเอง ผู้รับที่เป็น AI ไม่ต้อง', () => {
    const toasts = [];
    on('toast', (t) => toasts.push(t));
    K('K1').resources.food = 100;
    K('K2').resources.food = 0;
    K('K2').ai.mode = 'off';
    executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 }, { source: 'ai' });
    expect(toasts.find((t) => t.kingdomId === 'K2')?.message).toMatch(/ให้เมืองคุณ — ความสัมพันธ์ \+\d+/);
    toasts.length = 0;
    K('K2').ai.mode = 'auto';
    executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 }, { source: 'ai' });
    expect(toasts.some((t) => t.kingdomId === 'K2')).toBe(false);
  });

  it('สภาเมืองตัดสินแทนเมื่อผู้เล่นไม่ตอบในเวลา แล้วลงบันทึกของเมืองนั้น (เจ้าของออฟไลน์เห็นตอนกลับมา)', () => {
    K('K2').ai.mode = 'off';
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    executeCommand('K1', 'trade', { to: 'K2', give: { resource: 'wood', amount: 5 }, get: { resource: 'gold', amount: 50 } }, { source: 'player' });
    expect(K('K2').diplo.inbox).toHaveLength(1); // เข้าคิวรอผู้เล่นก่อน (ENGINE §17)
    gameState.minutes += D.offers.expireHours * 60;
    diplomacySystem.onHour(ctx());
    expect(K('K2').diplo.inbox).toHaveLength(0);
    expect(gameState.eventLogs.some((e) => e.kingdomId === 'K2' && /สภาเมือง \[.+\] ตัดสินแทน.*ไม่รับข้อเสนอ/.test(e.text))).toBe(true);
  });

  it('ฝ่ายที่ถูกกระทำได้บันทึกในแท็บของเมืองตัวเอง (kingdomLogs) โดยไม่ซ้ำในบันทึกรวม', () => {
    K('K1').resources.food = 100;
    K('K2').resources.food = 0;
    const globalBefore = gameState.eventLogs.length;
    executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 }, { source: 'player' });
    expect(gameState.eventLogs.length).toBe(globalBefore + 1); // บันทึกรวมมีบรรทัดเดียว (ของผู้ให้)
    expect(gameState.kingdomLogs?.K2?.[0]?.text).toMatch(/ให้เมืองคุณ/);
    expect(gameState.kingdomLogs?.K1?.[0]?.text).toMatch(/^🎁 \[.+\] ส่งอาหาร/);
  });

  it('ส่งถี่ๆ ความสัมพันธ์เพิ่มน้อยลง', () => {
    K('K1').resources.wood = 200;
    K('K2').resources.wood = 0;
    const r1 = executeCommand('K1', 'gift', { to: 'K2', resource: 'wood', amount: 20 });
    const r2 = executeCommand('K1', 'gift', { to: 'K2', resource: 'wood', amount: 20 });
    expect(r1.data.relationGain).toBeGreaterThan(0);
    expect(r2.data.relationGain).toBeLessThan(r1.data.relationGain);
  });

  it('dryRun ไม่แก้ state', () => {
    K('K1').resources.food = 50;
    const before = JSON.stringify(gameState);
    expect(canExecute('K1', 'gift', { to: 'K2', resource: 'food', amount: 10 }).ok).toBe(true);
    expect(JSON.stringify(gameState)).toBe(before);
  });
});

describe('การค้า (อีกฝ่ายต้องยอม)', () => {
  beforeEach(() => setup({ relation: 20 }));

  it('อีกฝ่ายปฏิเสธข้อเสนอที่ไม่คุ้ม และไม่มีของย้ายเลย', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const res = executeCommand('K1', 'trade', { to: 'K2', give: { resource: 'wood', amount: 5 }, get: { resource: 'gold', amount: 50 } });
    expect(res.ok).toBe(false);
    expect(res.data.reasonKey).toBe('unfair');
    expect(K('K1').resources.wood).toBe(100);
    expect(K('K2').resources.gold).toBe(100);
  });

  it('ข้อเสนอที่คุ้มถูกยอมรับ ของย้ายครบทั้งสองฝั่ง', () => {
    K('K1').resources.gold = 100;
    K('K1').resources.wood = 0;
    K('K2').resources.wood = 200;
    K('K2').resources.gold = 0;
    const res = executeCommand('K1', 'trade', { to: 'K2', give: { resource: 'gold', amount: 20 }, get: { resource: 'wood', amount: 30 } });
    expect(res.ok).toBe(true);
    expect(K('K1').resources.wood).toBe(30);
    expect(K('K2').resources.gold).toBe(20);
    expect(K('K2').resources.wood).toBe(170);
  });

  it('ความสัมพันธ์แย่มากไม่ค้าด้วย', () => {
    gameState.relations['K1-K2'] = -60;
    K('K1').resources.gold = 100;
    K('K2').resources.wood = 200;
    const res = executeCommand('K1', 'trade', { to: 'K2', give: { resource: 'gold', amount: 40 }, get: { resource: 'wood', amount: 10 } });
    expect(res.ok).toBe(false);
    expect(res.data.reasonKey).toBe('relation');
  });

  it('คลังฝั่งใดฝั่งหนึ่งรับไม่ได้ → ไม่แลกข้างเดียว', () => {
    K('K1').resources.gold = 100;
    K('K2').resources.wood = 200;
    K('K1').resources.wood = storageCap(ctx(), 'K1').wood;
    const res = executeCommand('K1', 'trade', { to: 'K2', give: { resource: 'gold', amount: 20 }, get: { resource: 'wood', amount: 30 } });
    expect(res.ok).toBe(false);
    expect(K('K1').resources.gold).toBe(100);
    expect(K('K2').resources.wood).toBe(200);
  });

  it('สหพันธรัฐ (ใจกว้าง) ยอมข้อเสนอที่นครรัฐการค้า (ต่อรองเก่ง) ไม่ยอม', () => {
    // K2 ไม่ขาดทั้งทองและไม้ → ได้มูลค่า 25 เสีย 26 (อยู่ระหว่างเกณฑ์ของสองบุคลิก)
    K('K2').resources.wood = 200;
    K('K2').resources.gold = 100;
    const proposal = { type: 'trade', from: 'K1', give: { resource: 'gold', amount: 10 }, get: { resource: 'wood', amount: 26 } };
    K('K2').personality = 'federation';
    const fed = evaluateProposal(ctx(), 'K2', proposal);
    K('K2').personality = 'merchant';
    const mer = evaluateProposal(ctx(), 'K2', proposal);
    expect(fed.accept).toBe(true);
    expect(mer.accept).toBe(false);
  });
});

describe('ซื้อที่ดิน (QA ข้อ 2)', () => {
  beforeEach(() => setup({ relation: 40 }));

  it('ได้เฉพาะช่องว่างติดชายแดน ต่อกันเป็นผืน ไม่ได้อาคาร ไม่ได้ประตู', () => {
    const k2house = putBuilding(simulation.world, 'K2', 'hut', 12, 5); // ติดชายแดนพอดี
    K('K1').resources.gold = 300;
    const beforeK1 = territoryCount(simulation.world, 'K1');
    const res = executeCommand('K1', 'buyLand', { from: 'K2' }, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(res.data.gained).toBe(D.land.tilesPerDeal);
    expect(territoryCount(simulation.world, 'K1')).toBe(beforeK1 + D.land.tilesPerDeal);
    // อาคารยังเป็นของ K2 และช่องอาคาร/ประตูยังเป็นของ K2
    expect(kingdomBuildings(simulation.world, 'K1').map((b) => b.type)).toEqual(['townhall']);
    expect(simulation.world.grid[12][5].owner).toBe('K2');
    expect(simulation.world.grid[k2house.door.gx][k2house.door.gy].owner).toBe('K2');
    // ช่องที่ได้มาทุกช่องติดเขต K1 เดิมหรือช่องที่ได้มาด้วยกัน (ไม่มีดินแดนลอย)
    const k1Tiles = simulation.world.grid.flat().filter((t) => t.owner === 'K1');
    for (const t of k1Tiles) {
      const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => simulation.world.grid[t.gx + dx]?.[t.gy + dy]?.owner === 'K1');
      expect(n).toBe(true);
    }
  });

  it('ราคาตามจำนวนช่อง จ่ายทองให้ผู้ขาย และมี cooldown', () => {
    K('K1').resources.gold = 300;
    K('K2').resources.gold = 0;
    const dry = canExecute('K1', 'buyLand', { from: 'K2' });
    expect(dry.ok).toBe(true);
    const res = executeCommand('K1', 'buyLand', { from: 'K2' });
    expect(res.data.price).toBe(dry.data.price);
    expect(res.data.price).toBeGreaterThanOrEqual(D.land.tilesPerDeal * D.land.pricePerTile);
    expect(K('K1').resources.gold).toBe(300 - res.data.price);
    expect(K('K2').resources.gold).toBe(res.data.price);
    expect(executeCommand('K1', 'buyLand', { from: 'K2' }).ok).toBe(false);
  });

  it('ผู้ขายปฏิเสธเมื่อความสัมพันธ์ไม่ดี และไม่เสียทอง', () => {
    gameState.relations['K1-K2'] = -5;
    K('K1').resources.gold = 300;
    const res = executeCommand('K1', 'buyLand', { from: 'K2' });
    expect(res.ok).toBe(false);
    expect(res.data.reasonKey).toBe('relation');
    expect(K('K1').resources.gold).toBe(300);
  });

  it('ผู้ขายไม่ขายจนตัวเองไม่มีที่สร้าง', () => {
    // K2 เหลือแค่แถว gy=0 (12 ช่อง) + ศาลากลาง ขายไป 10 ช่องจะเหลือน้อยกว่าเกณฑ์
    for (const col of simulation.world.grid) for (const t of col) if (t.owner === 'K2' && t.gy > 0 && !t.building) t.owner = null;
    K('K1').resources.gold = 300;
    const res = executeCommand('K1', 'buyLand', { from: 'K2' });
    expect(res.ok).toBe(false);
    expect(res.data.reasonKey).toBe('need');
  });

  it('เขตไม่ติดกัน ซื้อไม่ได้', () => {
    for (const col of simulation.world.grid) for (const t of col) if (t.owner === 'K2' && t.gx < 14) t.owner = null;
    K('K1').resources.gold = 300;
    const res = executeCommand('K1', 'buyLand', { from: 'K2' });
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('ยังไม่ติด');
  });

  it('ซื้อซ้ำหลายครั้ง เตียง/อาคารของผู้ขายไม่หายไปไหน', () => {
    putBuilding(simulation.world, 'K2', 'mansion', 14, 8);
    putBuilding(simulation.world, 'K2', 'mansion', 13, 10);
    const before = kingdomBuildings(simulation.world, 'K2').length;
    K('K1').resources.gold = 400;
    gameState.relations['K1-K2'] = 100;
    for (let i = 0; i < 6; i++) {
      gameState.kingdoms.K1.diplo.cooldowns = {};
      executeCommand('K1', 'buyLand', { from: 'K2' });
    }
    expect(kingdomBuildings(simulation.world, 'K2')).toHaveLength(before);
  });
});

describe('คิวข้อเสนอถึงเมืองที่ผู้เล่นคุม (ENGINE §17)', () => {
  let toasts;
  beforeEach(() => {
    setup({ relation: 40 });
    K('K2').ai.mode = 'off'; // ผู้เล่นคุม K2 อยู่
    toasts = [];
    on('toast', (t) => toasts.push(t));
  });
  const offerTrade = (give = { resource: 'wood', amount: 20 }, get = { resource: 'gold', amount: 10 }) =>
    executeCommand('K1', 'trade', { to: 'K2', give, get }, { source: 'ai' });
  const snapshot = () => JSON.stringify({ k: gameState.kingdoms, r: gameState.relations, n: gameState.nextId, rng: simulation.rng.getState() });
  const total = (res) => K('K1').resources[res] + K('K2').resources[res];

  it('ข้อเสนอการค้าเข้าคิว ไม่มีของย้าย แจ้งผู้รับ (บันทึก + toast เฉพาะเจ้าของ) | dryRun ไม่แก้ state', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const before = snapshot();
    const dry = canExecute('K1', 'trade', { to: 'K2', give: { resource: 'wood', amount: 20 }, get: { resource: 'gold', amount: 10 } });
    expect(dry.ok).toBe(true);
    expect(dry.data.queued).toBe(true);
    expect(typeof dry.data.advice.accept).toBe('boolean');
    expect(snapshot()).toBe(before);
    const res = offerTrade();
    expect(res.ok).toBe(true);
    expect(res.data.queued).toBe(true);
    expect(K('K1').resources.wood).toBe(100);
    expect(K('K2').resources.gold).toBe(100);
    const [o] = K('K2').diplo.inbox;
    expect(o).toMatchObject({ id: res.data.offerId, type: 'trade', from: 'K1', terms: { give: { resource: 'wood', amount: 20 }, get: { resource: 'gold', amount: 10 } } });
    expect(o.expiresAt - o.createdAt).toBe(D.offers.expireHours * 60);
    expect(gameState.kingdomLogs.K2[0].text).toMatch(/📨 \[.+\] ขอค้าขาย/);
    expect(toasts.some((t) => t.kingdomId === 'K2' && t.ownerOnly)).toBe(true);
  });

  it('เมือง AI ยื่นข้อเสนอการค้าถึงผู้เล่นคนเดิมได้ ≤ 1 ครั้งต่อ aiTradeGapDays (§19) | ผู้เล่นยื่นเองไม่ติดเงื่อนไขนี้', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    expect(offerTrade().ok).toBe(true);
    const again = offerTrade({ resource: 'wood', amount: 30 });
    expect(again.ok).toBe(false);
    expect(again.reason).toMatch(/เพิ่งยื่นข้อเสนอการค้าถึง .+ รออีก/);
    expect(K('K2').diplo.inbox).toHaveLength(1);
    expect(K('K2').diplo.inbox[0].terms.give.amount).toBe(20);
    // ครบกำหนดแล้วยื่นใหม่ได้ (แทนที่ของเดิมถ้ายังค้าง) — เลื่อนนาฬิกาตรงๆ ไม่ให้ AI ของ K1 คิดเองระหว่างรอ
    gameState.minutes += Math.round(D.offers.aiTradeGapDays * 1440) - 1;
    expect(offerTrade().ok).toBe(false);
    gameState.minutes += 1;
    expect(offerTrade({ resource: 'wood', amount: 30 }).ok).toBe(true);
    expect(K('K2').diplo.inbox).toHaveLength(1);
    // เมืองผู้เล่นยื่นถึงเมืองผู้เล่น (ออนไลน์) ไม่ติดช่วงห่าง
    K('K1').ai.mode = 'advisor';
    expect(offerTrade({ resource: 'wood', amount: 25 }).ok).toBe(true);
    expect(K('K2').diplo.inbox[0].terms.give.amount).toBe(25);
  });

  it('ผู้เสนอ+ชนิดเดิมซ้ำ = แทนที่ของเก่า | คิวเต็มแล้วข้อเสนอใหม่ถูกปฏิเสธ', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    K('K1').ai.mode = 'advisor'; // ผู้เล่นยื่นเอง (เมือง AI ติดช่วงห่าง aiTradeGapDays — ดูเทสต์ก่อนหน้า)
    offerTrade();
    offerTrade({ resource: 'wood', amount: 30 });
    expect(K('K2').diplo.inbox).toHaveLength(1);
    expect(K('K2').diplo.inbox[0].terms.give.amount).toBe(30);
    const max = D.offers.maxInbox;
    try {
      D.offers.maxInbox = 1;
      K('K1').resources.gold = 300;
      const land = executeCommand('K1', 'buyLand', { from: 'K2' }, { source: 'ai' }); // ชนิดอื่น → ไม่ใช่การแทนที่
      expect(land.ok).toBe(false);
      expect(land.reason).toMatch(/เต็มคิว/);
    } finally {
      D.offers.maxInbox = max;
    }
  });

  it('ผู้เล่นกดรับ → แลกครบสองทาง ความสัมพันธ์ขึ้น แจ้งผู้เสนอ | dryRun ของ respondOffer ไม่แก้ state', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const id = offerTrade().data.offerId;
    const rel = getRelation(gameState, 'K1', 'K2');
    const r1 = { ...K('K1').resources };
    const r2 = { ...K('K2').resources };
    const before = snapshot();
    expect(canExecute('K2', 'respondOffer', { offerId: id, accept: true }).ok).toBe(true);
    expect(snapshot()).toBe(before);
    const res = executeCommand('K2', 'respondOffer', { offerId: id, accept: true }, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(res.data.accepted).toBe(true);
    expect(K('K1').resources).toMatchObject({ wood: r1.wood - 20, gold: r1.gold + 10 });
    expect(K('K2').resources).toMatchObject({ wood: r2.wood + 20, gold: r2.gold - 10 });
    expect(getRelation(gameState, 'K1', 'K2')).toBe(rel + D.trade.relationOnAccept);
    expect(K('K2').diplo.inbox).toHaveLength(0);
    expect(gameState.kingdomLogs.K1[0].text).toMatch(/✅ \[.+\] ตอบรับข้อเสนอของคุณ/);
    expect(toasts.some((t) => t.kingdomId === 'K1' && t.ownerOnly)).toBe(true);
    expect(executeCommand('K2', 'respondOffer', { offerId: id, accept: true }).ok).toBe(false); // ตอบซ้ำไม่ได้
  });

  it('ตอบรับแต่ของ/คลังไม่พอแล้ว → ล้มพร้อมเหตุผล ข้อเสนอยังอยู่ ไม่มีของหายหรือเกิดใหม่', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const id = offerTrade().data.offerId;
    // ผู้รับใช้ทองไปจนเหลือไม่พอ
    K('K2').resources.gold = 5;
    const sums = () => ({ wood: total('wood'), gold: total('gold') });
    const before = sums();
    const poor = executeCommand('K2', 'respondOffer', { offerId: id, accept: true }, { source: 'player' });
    expect(poor.ok).toBe(false);
    expect(poor.reason).toMatch(/ทองไม่พอ/);
    expect(sums()).toEqual(before);
    expect(K('K2').diplo.inbox).toHaveLength(1);
    // คลังไม้ของผู้รับเต็ม
    K('K2').resources.gold = 100;
    K('K2').resources.wood = storageCap(ctx(), 'K2').wood;
    const full = executeCommand('K2', 'respondOffer', { offerId: id, accept: true }, { source: 'player' });
    expect(full.ok).toBe(false);
    expect(full.reason).toMatch(/คลังไม้/);
    expect(K('K1').resources.wood).toBe(100);
    expect(K('K2').resources.gold).toBe(100);
  });

  it('ผู้เล่นกดปฏิเสธ → ลบจากคิว แจ้งผู้เสนอ ไม่มีของย้าย', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const id = offerTrade().data.offerId;
    const res = executeCommand('K2', 'respondOffer', { offerId: id, accept: false }, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(res.data.accepted).toBe(false);
    expect(K('K2').diplo.inbox).toHaveLength(0);
    expect(K('K1').resources.wood).toBe(100);
    expect(gameState.kingdomLogs.K1[0].text).toMatch(/❌ \[.+\] ไม่รับข้อเสนอของคุณ/);
  });

  it('หมดเวลา → สภาเมืองตัดสินแทน (ข้อเสนอคุ้มถูกรับ) | AI กลับมาดูแลเมือง → AI ตัดสินทันที', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const wood2 = K('K2').resources.wood;
    offerTrade({ resource: 'wood', amount: 40 }, { resource: 'gold', amount: 5 }); // คุ้มมากสำหรับ K2
    gameState.minutes += D.offers.expireHours * 60 - 60;
    diplomacySystem.onHour(ctx());
    expect(K('K2').diplo.inbox).toHaveLength(1); // ยังไม่หมดเวลา
    gameState.minutes += 60;
    diplomacySystem.onHour(ctx());
    expect(K('K2').diplo.inbox).toHaveLength(0);
    expect(K('K2').resources.wood).toBe(wood2 + 40);
    expect(gameState.kingdomLogs.K2[0].text).toMatch(/สภาเมือง \[.+\] ตัดสินแทน/);
    // ข้อเสนอใหม่ แล้ว AI รับช่วงเมือง K2 (เจ้าของออฟไลน์และเปิด AI ดูแล) → ตัดสินในชั่วโมงถัดไปเลย
    offerTrade({ resource: 'wood', amount: 20 }, { resource: 'gold', amount: 5 });
    K('K2').ai.mode = 'auto';
    diplomacySystem.onHour(ctx());
    expect(K('K2').diplo.inbox).toHaveLength(0);
    expect(gameState.eventLogs[0].text).toMatch(/AI ดูแลเมือง/);
  });

  it('ซื้อที่ดินจากเมืองผู้เล่น: เข้าคิว → กดรับแล้วได้ช่อง+ทอง | ทองผู้ซื้อไม่พอตอนกดรับ → ล้ม', () => {
    K('K1').resources.gold = 300;
    K('K2').resources.gold = 0;
    const res = executeCommand('K1', 'buyLand', { from: 'K2' }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(res.data.queued).toBe(true);
    const [o] = K('K2').diplo.inbox;
    expect(o).toMatchObject({ type: 'land', from: 'K1', terms: { tiles: res.data.tiles, price: res.data.price } });
    const k1Before = territoryCount(simulation.world, 'K1');
    K('K1').resources.gold = 1;
    expect(executeCommand('K2', 'respondOffer', { offerId: o.id, accept: true }).ok).toBe(false);
    K('K1').resources.gold = 300;
    const ok = executeCommand('K2', 'respondOffer', { offerId: o.id, accept: true }, { source: 'player' });
    expect(ok.ok).toBe(true);
    expect(territoryCount(simulation.world, 'K1')).toBe(k1Before + o.terms.tiles);
    expect(K('K2').resources.gold).toBe(o.terms.price);
    expect(K('K1').resources.gold).toBe(300 - o.terms.price);
  });

  it('respondOffer ตรวจ params: ไม่พบ/ไม่ได้เลือก/หมดเวลา ให้เหตุผลภาษาไทย', () => {
    K('K1').resources.wood = 100;
    K('K2').resources.gold = 100;
    const id = offerTrade().data.offerId;
    expect(canExecute('K2', 'respondOffer', { offerId: 'offer_x', accept: true }).reason).toMatch(/ไม่พบข้อเสนอ/);
    expect(canExecute('K2', 'respondOffer', { offerId: id }).reason).toMatch(/รับหรือปฏิเสธ/);
    expect(canExecute('K1', 'respondOffer', { offerId: id, accept: true }).ok).toBe(false); // ไม่ใช่คิวของ K1
    gameState.minutes += D.offers.expireHours * 60;
    expect(canExecute('K2', 'respondOffer', { offerId: id, accept: true }).reason).toMatch(/หมดเวลา/);
  });
});

describe('ผนวกที่ว่าง (claimLand)', () => {
  beforeEach(() => setup());

  it('ผนวกเฉพาะช่องไม่มีเจ้าของที่ติดเขต ราคาขึ้นตามขนาดเขต', () => {
    K('K1').resources.gold = 100;
    K('K1').resources.wood = 100;
    const small = claimCost(ctx(), 'K1', D.claim.tilesPerClaim);
    const before = territoryCount(simulation.world, 'K1');
    const k2Before = territoryCount(simulation.world, 'K2');
    const res = executeCommand('K1', 'claimLand', {});
    expect(res.ok).toBe(true);
    expect(res.data.gained).toBe(D.claim.tilesPerClaim);
    expect(territoryCount(simulation.world, 'K1')).toBe(before + res.data.gained);
    expect(territoryCount(simulation.world, 'K2')).toBe(k2Before);
    const big = claimCost(ctx(), 'K1', D.claim.tilesPerClaim);
    expect(big.gold + big.wood).toBeGreaterThanOrEqual(small.gold + small.wood);
    // cooldown
    expect(executeCommand('K1', 'claimLand', {}).ok).toBe(false);
  });

  it('ผนวกที่ว่างไปติดเขตเมืองอื่น → เมืองนั้นความสัมพันธ์ลด และรู้สาเหตุ (log + toast ของเมืองนั้น)', () => {
    // K2 มีช่องโดดอยู่ตรงแนวที่ K1 จะผนวก
    simulation.world.grid[3][17].owner = 'K2';
    simulation.world.grid[4][17].owner = 'K2';
    const toasts = [];
    on('toast', (t) => toasts.push(t));
    K('K1').resources.gold = 100;
    K('K1').resources.wood = 100;
    const before = getRelation(gameState, 'K1', 'K2');
    const res = executeCommand('K1', 'claimLand', {}, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(res.data.tension.K2).toBeLessThan(0);
    expect(getRelation(gameState, 'K1', 'K2')).toBeLessThan(before);
    expect(res.message).toContain('ความสัมพันธ์');
    const victimToast = toasts.find((t) => t.kingdomId === 'K2');
    expect(victimToast.message).toMatch(/ผนวกที่ว่างติดชายแดน.*ความสัมพันธ์ -/);
    expect(gameState.eventLogs.some((e) => e.kingdomId === 'K2' && e.text.includes('ความสัมพันธ์'))).toBe(true);
  });

  it('ไม่มีที่ว่างติดเขต → ทำไม่ได้', () => {
    for (const col of simulation.world.grid) for (const t of col) if (!t.owner) t.owner = 'K2';
    K('K1').resources.gold = 100;
    K('K1').resources.wood = 100;
    expect(executeCommand('K1', 'claimLand', {}).ok).toBe(false);
  });
});

/** ประกาศสงคราม (ผ่านคำสั่ง) แล้วเลื่อนเวลาไปถึงตอนรบ → คืนสงครามที่จบแล้ว */
function declare(attacker = 'K1', defender = 'K2', params = {}, options = {}) {
  return executeCommand(attacker, 'declareWar', { target: defender, ...params }, options);
}
function fight(warId) {
  const war = findWar(gameState, warId);
  gameState.minutes = war.battleAt;
  territorySystem.onHour(ctx());
  return findWar(gameState, warId);
}
const setMode = (id, mode) => { K(id).ai = { ...(K(id).ai || {}), mode }; };

describe('สงครามประกาศก่อน (ENGINE §21 — ผลตามกำลัง QA ข้อ 2)', () => {
  beforeEach(() => setup({ relation: -50 }));

  it('ประกาศ → จ่ายเสบียงทันที รบจริงเมื่อครบ warningHours (ก่อนหน้านั้นยังไม่เสียช่อง) | conquer = ประกาศแบบไม่มีคำขาด', () => {
    addCitizens(simulation.world, 'K1', 30, { inGuild: true });
    addCitizens(simulation.world, 'K2', 2);
    K('K1').resources.food = 300;
    const before = territoryCount(simulation.world, 'K2');
    const res = executeCommand('K1', 'conquer', { target: 'K2' });
    expect(res.ok).toBe(true);
    const war = findWar(gameState, res.data.warId);
    expect(war).toMatchObject({ attacker: 'K1', defender: 'K2', status: 'declared', demand: null, stance: null, allies: { attacker: [], defender: [] } });
    expect(war.battleAt).toBe(war.declaredAt + D.war.warningHours * 60);
    expect(war.front).toEqual(expect.objectContaining({ gx: expect.any(Number), gy: expect.any(Number) }));
    expect(war.forecast.attackerWin).toBeGreaterThan(0.9);
    expect(K('K1').resources.food).toBe(300 - res.data.foodCost);
    expect(territoryCount(simulation.world, 'K2')).toBe(before);
    // ยังไม่ถึงเวลา: ชั่วโมงถัดไปไม่รบ
    gameState.minutes += 60;
    territorySystem.onHour(ctx());
    expect(findWar(gameState, war.id).status).toBe('declared');
    const done = fight(war.id);
    expect(done.status).toBe('won');
    expect(done.endedAt).toBe(war.battleAt);
    expect(done.result.gained).toBe(D.war.tilesOnWin);
    expect(territoryCount(simulation.world, 'K2')).toBe(before - D.war.tilesOnWin);
  });

  it('ฝ่ายรับแข็งกว่ามาก → ฝ่ายบุกแพ้ ไม่ได้ช่องเลย', () => {
    addCitizens(simulation.world, 'K1', 3);
    addCitizens(simulation.world, 'K2', 20, { inGuild: true });
    K('K1').resources.food = 200;
    const before = territoryCount(simulation.world, 'K2');
    const res = declare();
    expect(res.ok).toBe(true);
    expect(res.data.winChance).toBe(0);
    const done = fight(res.data.warId);
    expect(done.status).toBe('lost');
    expect(done.result.won).toBe(false);
    expect(territoryCount(simulation.world, 'K2')).toBe(before);
  });

  it('ฝ่ายบุกแข็งกว่ามาก → ชนะ ได้ช่องว่างชายแดนแต่ไม่ได้อาคาร + ริบทอง', () => {
    addCitizens(simulation.world, 'K1', 30, { inGuild: true });
    addCitizens(simulation.world, 'K2', 2);
    putBuilding(simulation.world, 'K2', 'farm', 12, 6);
    K('K1').resources.food = 300;
    K('K2').resources.gold = 100;
    const done = fight(declare().data.warId);
    expect(done.result.won).toBe(true);
    expect(done.result.gained).toBe(D.war.tilesOnWin);
    expect(kingdomBuildings(simulation.world, 'K1').map((b) => b.type)).toEqual(['townhall']);
    expect(simulation.world.grid[12][6].owner).toBe('K2');
    expect(done.result.loot.gold).toBe(Math.floor(100 * D.war.loot.gold));
  });

  it('ผลแพ้ชนะสุ่มได้จริงเมื่อกำลังใกล้กัน และ seed เดิมได้ผลเดิม', () => {
    const outcomes = new Set();
    const run = (seed) => {
      setup({ relation: -50 });
      addCitizens(simulation.world, 'K1', 10);
      addCitizens(simulation.world, 'K2', 8);
      K('K1').resources.food = 300;
      const warId = declare().data.warId;
      simulation.rng.setState(hashSeed(seed));
      return fight(warId).result.won;
    };
    for (let i = 0; i < 30; i++) outcomes.add(run(`s${i}`));
    expect(outcomes.size).toBe(2);
    expect(run('fixed')).toBe(run('fixed'));
  });

  it('ประกาศซ้อนไม่ได้ | หลังรบมีพักรบ ความสัมพันธ์ลดรวมเท่าการบุกแบบเดิม ความเหนื่อยล้าสะสม', () => {
    addCitizens(simulation.world, 'K1', 10);
    addCitizens(simulation.world, 'K2', 5);
    K('K1').resources.food = 300;
    const relBefore = getRelation(gameState, 'K1', 'K2');
    const res = declare();
    expect(getRelation(gameState, 'K1', 'K2')).toBe(relBefore + D.war.relationOnDeclare);
    expect(declare().ok).toBe(false); // ทัพยังไม่ว่าง / มีสงครามกับเมืองนี้อยู่แล้ว
    expect(executeCommand('K2', 'declareWar', { target: 'K1' }).reason).toContain('สงคราม');
    fight(res.data.warId);
    expect(getRelation(gameState, 'K1', 'K2')).toBe(Math.max(-100, relBefore + D.war.relationOnDeclare + D.war.relationOnBattle));
    expect(K('K1').diplo.weariness).toBe(D.war.weariness.attack);
    gameState.minutes += D.war.attackerCooldownDays * 1440 + 1;
    const truce = declare();
    expect(truce.ok).toBe(false);
    expect(truce.reason).toContain('พักรบ');
    expect(executeCommand('K2', 'declareWar', { target: 'K1' }).ok).toBe(false);
  });

  it('ชายแดนของอีกฝ่ายมีแต่อาคาร → ประกาศไม่ได้ ไม่เสียเสบียง', () => {
    addCitizens(simulation.world, 'K1', 30, { inGuild: true });
    K('K1').resources.food = 300;
    for (let gy = 0; gy < 16; gy++) {
      const t = simulation.world.grid[12][gy];
      if (!t.building) putBuilding(simulation.world, 'K2', 'farm', 12, gy);
    }
    const res = declare();
    expect(res.ok).toBe(false);
    expect(res.reason).toContain('ไม่มีที่ว่างให้ยึด');
    expect(K('K1').resources.food).toBe(300);
    expect(gameState.wars).toHaveLength(0);
  });

  it('ต้องมีพรมแดนติดกัน ต้องมีเสบียง และคำขาดต้องอยู่ในช่วง', () => {
    addCitizens(simulation.world, 'K1', 10);
    K('K1').resources.food = 300;
    expect(declare('K1', 'K2', { demand: { gold: D.war.demand.max + 1 } }).reason).toContain('คำขาด');
    expect(declare('K1', 'K2', { demand: { gold: 2.5 } }).ok).toBe(false);
    K('K1').resources.food = 0;
    expect(declare().reason).toContain('เสบียง');
    for (const col of simulation.world.grid) for (const t of col) if (t.owner === 'K2' && t.gx < 14) t.owner = null;
    K('K1').resources.food = 300;
    expect(declare().ok).toBe(false);
  });

  it('ฝ่ายถูกประกาศรู้ทันที (log + toast ของฝ่ายรับ) และตอนรบแจ้งทั้งสองฝั่ง', () => {
    const toasts = [];
    on('toast', (t) => toasts.push(t));
    addCitizens(simulation.world, 'K1', 10);
    K('K1').resources.food = 300;
    const res = declare('K1', 'K2', {}, { source: 'player' });
    expect(res.ok).toBe(true);
    expect(res.message).toContain('ความสัมพันธ์ -');
    expect(toasts.find((t) => t.kingdomId === 'K2')?.message).toMatch(/ประกาศสงคราม.*ความสัมพันธ์ -/);
    expect(toasts.find((t) => t.kingdomId === 'K1')?.message).toBe(res.message);
    expect(gameState.eventLogs.some((e) => e.kingdomId === 'K2' && e.text.includes('ประกาศสงคราม'))).toBe(true);
    toasts.length = 0;
    fight(res.data.warId);
    expect(toasts.some((t) => t.kingdomId === 'K1')).toBe(true);
    const victim = gameState.eventLogs.find((e) => e.kingdomId === 'K2');
    expect(victim.text).toMatch(new RegExp(`^\\S+ \\[${K('K2').name}\\] (ถูก|ต้าน).*ความสัมพันธ์ -`));
  });

  it('คำขาด: ฝ่ายรับจ่าย → ฝ่ายบุกได้ทอง สงครามยุติ ไม่รบตอนครบเวลา แค้นน้อยกว่าโดนบุก', () => {
    addCitizens(simulation.world, 'K1', 20, { inGuild: true });
    addCitizens(simulation.world, 'K2', 3);
    K('K1').resources.food = 300;
    K('K2').resources.gold = 80;
    K('K2').pop = 7;
    expect(declare('K1', 'K2', { demand: { gold: 30 } }).reason).toContain('ชาวเมือง'); // เมืองเล็ก: คำขาด ≤ ชาวเมือง × perPop
    K('K2').pop = 50;
    const goldBefore = K('K1').resources.gold;
    const before = territoryCount(simulation.world, 'K2');
    const res = declare('K1', 'K2', { demand: { gold: 30 } });
    const grudgeDeclared = ledgerOf(gameState, 'K2', 'K1').grudge;
    expect(grudgeDeclared).toBe(D.ledger.grudge.declared + D.ledger.grudge.demand);
    expect(executeCommand('K1', 'respondWar', { warId: res.data.warId, action: 'pay' }).reason).toContain('ถูกประกาศใส่');
    const snap = JSON.stringify(gameState);
    expect(canExecute('K2', 'respondWar', { warId: res.data.warId, action: 'pay' }).ok).toBe(true);
    expect(JSON.stringify(gameState)).toBe(snap);
    const pay = executeCommand('K2', 'respondWar', { warId: res.data.warId, action: 'pay' });
    expect(pay.ok).toBe(true);
    const war = findWar(gameState, res.data.warId);
    expect(war.status).toBe('paid');
    expect(war.result.paid).toBe(30);
    expect(K('K1').resources.gold).toBe(goldBefore + 30);
    expect(K('K2').resources.gold).toBe(50);
    gameState.minutes = war.battleAt;
    territorySystem.onHour(ctx());
    expect(territoryCount(simulation.world, 'K2')).toBe(before);
    expect(ledgerOf(gameState, 'K2', 'K1').grudge - grudgeDeclared).toBe(D.ledger.grudge.paid);
    expect(D.ledger.grudge.paid).toBeLessThan(D.ledger.grudge.battle);
    expect(declare('K1', 'K2').reason).toMatch(/พักรบ|พักฟื้น/);
  });

  it('ไม่มีคำขาด → จ่ายไม่ได้ | ตอบ "สู้" = ตั้งแนวป้องกัน กำลังตั้งรับเพิ่ม', () => {
    addCitizens(simulation.world, 'K1', 10);
    addCitizens(simulation.world, 'K2', 8);
    K('K1').resources.food = 300;
    const { warId } = declare().data;
    expect(executeCommand('K2', 'respondWar', { warId, action: 'pay' }).reason).toContain('ไม่มีคำขาด');
    expect(executeCommand('K2', 'respondWar', { warId, action: 'x' }).ok).toBe(false);
    const before = findWar(gameState, warId).forecast.defense;
    expect(executeCommand('K2', 'respondWar', { warId, action: 'fight' }).ok).toBe(true);
    const war = findWar(gameState, warId);
    expect(war.stance).toBe('fight');
    expect(war.forecast.defense).toBeCloseTo(before * (1 + D.war.fortifyBonus), 0);
  });

  it('ฝ่ายบุกยกเลิกได้ (ฝ่ายรับยกเลิกไม่ได้) → cancelled + พักรบสั้น', () => {
    addCitizens(simulation.world, 'K1', 10);
    K('K1').resources.food = 300;
    const { warId } = declare().data;
    expect(executeCommand('K2', 'cancelWar', { warId }).ok).toBe(false);
    expect(executeCommand('K1', 'cancelWar', { warId }).ok).toBe(true);
    const war = findWar(gameState, warId);
    expect(war.status).toBe('cancelled');
    expect(war.endedAt).toBe(gameState.minutes);
    expect(executeCommand('K1', 'cancelWar', { warId }).ok).toBe(false);
  });

  it('เมืองผู้เล่นถูกยื่นคำขาด → เข้าคิว (หมดเวลาตอนรบ) | กดรับ = จ่าย | ไม่ตอบ = รบ แล้วคำขาดหายจากคิว', () => {
    setMode('K2', 'advisor');
    addCitizens(simulation.world, 'K1', 10);
    K('K1').resources.food = 600;
    K('K2').resources.gold = 100;
    K('K2').pop = 50;
    const first = declare('K1', 'K2', { demand: { gold: 20 } });
    const offer = K('K2').diplo.inbox.find((o) => o.type === 'tribute');
    expect(offer).toMatchObject({ from: 'K1', terms: { warId: first.data.warId, gold: 20 } });
    expect(offer.expiresAt).toBe(findWar(gameState, first.data.warId).battleAt);
    expect(executeCommand('K2', 'respondOffer', { offerId: offer.id, accept: true }).ok).toBe(true);
    expect(findWar(gameState, first.data.warId).status).toBe('paid');
    expect(K('K2').resources.gold).toBe(80);
    // รอบสอง: ไม่ตอบ → รบตอนครบเวลา คำขาดถูกลบ
    gameState.minutes += 30 * 1440;
    const second = declare('K1', 'K2', { demand: { gold: 20 } });
    expect(second.ok).toBe(true);
    expect(K('K2').diplo.inbox.some((o) => o.type === 'tribute')).toBe(true);
    const done = fight(second.data.warId);
    expect(['won', 'lost']).toContain(done.status);
    expect(K('K2').diplo.inbox.some((o) => o.type === 'tribute')).toBe(false);
  });
});

describe('พันธมิตร ข้อเสนอเหตุการณ์ และบัญชีแค้น/บุญคุณ (ENGINE §21)', () => {
  beforeEach(() => setup({ kingdoms: ['K1', 'K2', 'K3'], relation: 0 }));

  it('พันธมิตรของฝ่ายรับเข้าร่วมเอง (กำลังรวมใน forecast) | ประกาศสงครามกับพันธมิตรไม่ได้', () => {
    addCitizens(simulation.world, 'K1', 12);
    addCitizens(simulation.world, 'K2', 6);
    addCitizens(simulation.world, 'K3', 10);
    K('K1').resources.food = 300;
    addPact(ctx(), 'K2', 'K3', 'alliance', 20);
    const res = declare();
    const war = findWar(gameState, res.data.warId);
    expect(war.allies.defender).toEqual(['K3']);
    const alone = militaryStrength(ctx(), 'K2') * D.war.defenderBonus;
    expect(war.forecast.defense).toBeGreaterThan(alone);
    addPact(ctx(), 'K1', 'K3', 'nonaggression', 5);
    gameState.relations['K1-K3'] = -50;
    expect(executeCommand('K3', 'declareWar', { target: 'K1' }).reason).toContain('สัญญา');
    // ช่วยรบ → ฝ่ายรับจำบุญคุณ
    fight(war.id);
    expect(ledgerOf(gameState, 'K2', 'K3').gratitude).toBeGreaterThanOrEqual(D.ledger.gratitude.allyHelp);
  });

  it('ขอพันธมิตรช่วยรบ: เมือง AI ที่สนิทเข้าร่วมทันที | เมืองผู้เล่น → ข้อเสนอ help { warId } เข้าคิว กดรับแล้วเข้าร่วม', () => {
    addCitizens(simulation.world, 'K1', 12);
    K('K1').resources.food = 300;
    gameState.relations['K2-K3'] = 60;
    gameState.relations['K1-K3'] = 0;
    const { warId } = declare().data;
    const ask = executeCommand('K2', 'respondWar', { warId, action: 'ally', ally: 'K3' });
    expect(ask.ok).toBe(true);
    expect(findWar(gameState, warId).allies.defender).toEqual(['K3']);
    expect(executeCommand('K2', 'respondWar', { warId, action: 'ally', ally: 'K1' }).ok).toBe(false);

    setup({ kingdoms: ['K1', 'K2', 'K3'], relation: 0 });
    setMode('K3', 'advisor');
    addCitizens(simulation.world, 'K1', 12);
    K('K1').resources.food = 300;
    const w2 = declare().data.warId;
    expect(executeCommand('K2', 'respondWar', { warId: w2, action: 'ally', ally: 'K3' }).data.queued).toBe(true);
    const offer = K('K3').diplo.inbox.find((o) => o.type === 'help');
    expect(offer.terms).toEqual({ warId: w2 });
    expect(offer.expiresAt).toBe(findWar(gameState, w2).battleAt);
    expect(executeCommand('K3', 'respondOffer', { offerId: offer.id, accept: true }).ok).toBe(true);
    expect(findWar(gameState, w2).allies.defender).toEqual(['K3']);
  });

  it('ขอของช่วย (help) | ชวนเป็นพันธมิตร (alliance) | สงบศึก (peace) กับเมือง AI ตัดสินทันทีด้วยเหตุผล', () => {
    K('K2').personality = 'federation';
    K('K2').resources.food = 300;
    gameState.relations['K1-K2'] = 30;
    const help = executeCommand('K1', 'propose', { to: 'K2', type: 'help', resource: 'food', amount: 20 });
    expect(help.ok).toBe(true);
    expect(ledgerOf(gameState, 'K1', 'K2').gratitude).toBeGreaterThanOrEqual(D.ledger.gratitude.help);
    const ally = executeCommand('K1', 'propose', { to: 'K2', type: 'alliance' });
    expect(ally.ok).toBe(false);
    expect(ally.reason).toContain('ความสัมพันธ์');
    gameState.relations['K1-K2'] = 60;
    expect(executeCommand('K1', 'propose', { to: 'K2', type: 'alliance' }).ok).toBe(true);
    expect(pactBetween(gameState, 'K1', 'K2', 'alliance')).toBeTruthy();
    expect(executeCommand('K1', 'propose', { to: 'K2', type: 'nope' }).ok).toBe(false);
    // สงบศึกระหว่างสงคราม: ฝ่ายรับจ่ายทองพอ → ฝ่ายบุกเลิก + สัญญาไม่รุกราน
    addCitizens(simulation.world, 'K3', 2);
    addCitizens(simulation.world, 'K1', 6);
    gameState.relations['K1-K3'] = -50;
    K('K1').resources.food = 300;
    K('K3').resources.gold = 100;
    K('K3').pop = 50;
    for (let gy = 16; gy < 24; gy++) for (let gx = 0; gx < 24; gx++) simulation.world.grid[gx][gy].owner = gx < 12 ? 'K1' : 'K3';
    const war = declare('K1', 'K3', { demand: { gold: 40 } }, { source: 'ai' }); // AI ประกาศเอง (สงครามที่ผู้เล่นประกาศ AI ไม่รับสงบศึกแทน)
    expect(war.ok).toBe(true);
    const peace = executeCommand('K3', 'propose', { to: 'K1', type: 'peace', gold: 30 });
    expect(peace.ok).toBe(true);
    expect(findWar(gameState, war.data.warId).status).toBe('cancelled');
    expect(pactBetween(gameState, 'K1', 'K3', 'nonaggression')).toBeTruthy();
  });

  it('บัญชีแค้น: โดนบุกแค้นตามช่องที่เสีย ค่ากลางความสัมพันธ์ต่ำลง | แค้นจางแบบครึ่งชีวิต | ของขวัญลดแค้น + บุญคุณ', () => {
    addCitizens(simulation.world, 'K1', 30, { inGuild: true });
    addCitizens(simulation.world, 'K2', 2);
    K('K1').resources.food = 300;
    K('K1').personality = 'monarchy';
    K('K2').personality = 'monarchy';
    const targetBefore = relationView(gameState, 'K2', 'K1').target;
    gameState.relations['K1-K2'] = -50;
    const done = fight(declare().data.warId);
    const led = ledgerOf(gameState, 'K2', 'K1');
    expect(led.tilesLost).toBe(done.result.gained);
    expect(led.wars).toBe(1);
    expect(led.grudge).toBe(Math.min(100, D.ledger.grudge.declared + D.ledger.grudge.battle + D.ledger.grudge.perTileLost * done.result.gained));
    const view = relationView(gameState, 'K2', 'K1');
    expect(view.target).toBeLessThan(targetBefore);
    expect(view.grudge).toBe(led.grudge);
    expect(view.reasons.some((r) => r.includes('แค้น'))).toBe(true);
    expect(view.reasons.join(' ')).not.toMatch(/undefined|NaN/);
    for (let d = 0; d < D.ledger.grudgeHalfLifeDays; d++) diplomacySystem.onDay(ctx());
    expect(ledgerOf(gameState, 'K2', 'K1').grudge).toBeCloseTo(led.grudge / 2, 0);
    const g = ledgerOf(gameState, 'K2', 'K1').grudge;
    K('K1').resources.food = 200;
    expect(executeCommand('K1', 'gift', { to: 'K2', resource: 'food', amount: 50 }).ok).toBe(true);
    expect(ledgerOf(gameState, 'K2', 'K1').grudge).toBeLessThan(g);
    expect(ledgerOf(gameState, 'K2', 'K1').gratitude).toBeGreaterThan(0);
  });

  it('relationView อ่านอย่างเดียว: บอกสัญญาและสงครามที่ค้าง | สัญญาหมดอายุถูกลบ | ยกเลิกสัญญาก่อนกำหนดอีกฝ่ายแค้น', () => {
    addPact(ctx(), 'K1', 'K2', 'alliance', 1);
    const snap = JSON.stringify(gameState);
    const view = relationView(gameState, 'K1', 'K2');
    expect(JSON.stringify(gameState)).toBe(snap);
    expect(view.pact).toMatchObject({ type: 'alliance' });
    expect(view.war).toBeNull();
    expect(relationView(gameState, 'K1', 'K1')).toBeNull();
    gameState.minutes += 2 * 1440;
    diplomacySystem.onDay(ctx());
    expect(gameState.pacts).toHaveLength(0);
    const pact = addPact(ctx(), 'K1', 'K2', 'alliance', 10);
    expect(executeCommand('K3', 'cancelPact', { pactId: pact.id }).ok).toBe(false);
    expect(executeCommand('K1', 'cancelPact', { pactId: pact.id }).ok).toBe(true);
    expect(pactBetween(gameState, 'K1', 'K2')).toBeNull();
    expect(ledgerOf(gameState, 'K2', 'K1').grudge).toBe(D.pact.breakGrudge);
  });

  it('สงครามที่จบแล้วถูกลบหลัง keepEndedDays | dryRun ของคำสั่งใหม่ทุกตัวไม่แก้ state', () => {
    addCitizens(simulation.world, 'K1', 12);
    K('K1').resources.food = 300;
    K('K3').resources.gold = 50;
    const snap = JSON.stringify(gameState);
    for (const [kId, type, params] of [
      ['K1', 'declareWar', { target: 'K2', demand: { gold: 20 } }], ['K1', 'conquer', { target: 'K2' }],
      ['K1', 'propose', { to: 'K3', type: 'help', resource: 'gold', amount: 5 }], ['K1', 'propose', { to: 'K3', type: 'alliance' }],
      ['K3', 'propose', { to: 'K1', type: 'peace', gold: 10 }],
    ]) canExecute(kId, type, params);
    expect(JSON.stringify(gameState)).toBe(snap);
    const { warId } = declare().data;
    fight(warId);
    gameState.minutes += D.war.keepEndedDays * 1440 - 60;
    territorySystem.onHour(ctx());
    expect(findWar(gameState, warId)).toBeTruthy();
    gameState.minutes += 120;
    territorySystem.onHour(ctx());
    expect(findWar(gameState, warId)).toBeNull();
  });
});

describe('กำลังรบและความมั่นคง (QA ข้อ 9)', () => {
  beforeEach(() => setup());

  it('unrest สูงทำให้กำลังรบลด เด็กไม่นับ คนป่วยนับน้อยลง', () => {
    addCitizens(simulation.world, 'K1', 10);
    K('K1').unrest = 0;
    K('K1').happiness = 50;
    const calm = militaryStrength(ctx(), 'K1');
    K('K1').unrest = 90;
    expect(militaryStrength(ctx(), 'K1')).toBeLessThan(calm);
    K('K1').unrest = 0;
    addCitizens(simulation.world, 'K1', 5, { age: 5 });
    expect(militaryStrength(ctx(), 'K1')).toBe(calm);
    simulation.world.agents.filter((a) => a.kingdom === 'K1').forEach((a) => { a.isSick = true; });
    expect(militaryStrength(ctx(), 'K1')).toBeLessThan(calm);
  });

  it('unrest สูงมาก ชายแดนเริ่มแยกตัว (ไม่เสียอาคาร)', () => {
    putBuilding(simulation.world, 'K1', 'hut', 0, 0);
    K('K1').unrest = 95;
    const before = territoryCount(simulation.world, 'K1');
    for (let d = 0; d < 20; d++) territorySystem.onDay(ctx());
    expect(territoryCount(simulation.world, 'K1')).toBeLessThan(before);
    expect(kingdomBuildings(simulation.world, 'K1').map((b) => b.type).sort()).toEqual(['hut', 'townhall']);
  });

  it('pickTransferTiles ไม่แก้ state', () => {
    const before = JSON.stringify(simulation.world.grid);
    const tiles = pickTransferTiles(ctx(), 'K2', 'K1', 10);
    expect(tiles.length).toBe(10);
    expect(JSON.stringify(simulation.world.grid)).toBe(before);
    expect(borderTiles(simulation.world, 'K2', 'K1').length).toBeGreaterThan(0);
  });
});
