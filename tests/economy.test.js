import { beforeEach, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners } from '@/game/core/events';
import { executeCommand, registerCommands } from '@/game/commands';
import { BALANCE } from '@/game/config/balance';
import {
  addResource, removeResource, spend, canAfford, storageCap, transferResource, buildingCost, closeDay,
  economyCommands, economySystem, missingResources, notEnoughReason, freeSpace, addEffect, foodNeedPerDay, marketQuote,
  exchangeStatus, exchangeResources, housingOf, forecastPolicy, foodDaysLeft, rateCoverage,
} from '@/game/sim/systems/economy';
import { BUILDABLE_TYPES, BUILDING_BLUEPRINTS, bedsOfBuilding, buildingLevel, buildingLevelLabel, buildingSpec, maxLevel } from '@/game/config/buildings';
import { freshGame, placeBuilding, addAgent } from './helpers/econWorld.js';

let world;
let ctx;

beforeEach(() => {
  clearListeners();
  ({ world, ctx } = freshGame());
  registerCommands(economyCommands);
  economySystem.onReset(ctx());
});

const K = (id = 'K1') => gameState.kingdoms[id];

describe('economy API: addResource / removeResource', () => {
  it('เพิ่มได้ไม่เกินคลัง คืนจำนวนที่เพิ่มจริง และบันทึกส่วนที่เสียไป', () => {
    const cap = storageCap(ctx(), 'K1').food;
    K().resources.food = cap - 10;
    expect(addResource(ctx(), 'K1', 'food', 25, 'gather')).toBe(10);
    expect(K().resources.food).toBe(cap);
    expect(K().econ.ledger.in.food.gather).toBe(10);
    expect(K().econ.ledger.wasted.food).toBe(15);
    expect(addResource(ctx(), 'K1', 'food', 5, 'event')).toBe(0);
  });

  it('ไม่รับค่าผิด: NaN, Infinity, ทรัพยากรที่ไม่รู้จัก, เมืองที่ไม่มี', () => {
    const before = { ...K().resources };
    expect(addResource(ctx(), 'K1', 'food', NaN, 'x')).toBe(0);
    expect(addResource(ctx(), 'K1', 'food', Infinity, 'x')).toBe(0);
    expect(addResource(ctx(), 'K1', 'mana', 5, 'x')).toBe(0);
    expect(addResource(ctx(), 'K9', 'food', 5, 'x')).toBe(0);
    expect(K().resources).toEqual(before);
  });

  it('removeResource เอาออกเท่าที่มี ไม่ติดลบ และค่าติดลบใน addResource = เอาออก', () => {
    K().resources.wood = 7;
    expect(removeResource(ctx(), 'K1', 'wood', 10, 'event')).toBe(7);
    expect(K().resources.wood).toBe(0);
    K().resources.wood = 5;
    expect(addResource(ctx(), 'K1', 'wood', -3, 'event')).toBe(-3);
    expect(K().resources.wood).toBe(2);
  });

  it('ซ่อมค่าที่พังในเซฟ (NaN/ติดลบ) เป็น 0 ก่อนคำนวณ', () => {
    K().resources.gold = NaN;
    K().resources.stone = -5;
    expect(addResource(ctx(), 'K1', 'gold', 3, 'x')).toBe(3);
    expect(K().resources.gold).toBe(3);
    expect(K().resources.stone).toBe(0);
  });
});

describe('economy API: spend / canAfford', () => {
  it('จ่ายทั้งก้อนหรือไม่จ่ายเลย', () => {
    K().resources = { food: 10, wood: 30, stone: 4, gold: 1, herbs: 0 };
    expect(canAfford(K(), { wood: 25, stone: 5 })).toBe(false);
    expect(spend(ctx(), 'K1', { wood: 25, stone: 5 }, 'build')).toBe(false);
    expect(K().resources.wood).toBe(30);
    expect(missingResources(K(), { wood: 25, stone: 5 })).toEqual({ stone: 1 });
    expect(notEnoughReason(K(), { wood: 25, stone: 5 })).toContain('หิน 1');
    expect(spend(ctx(), 'K1', { wood: 25, stone: 4 }, 'build')).toBe(true);
    expect(K().resources).toMatchObject({ wood: 5, stone: 0 });
    expect(K().econ.ledger.out.wood.build).toBe(25);
  });

  it('cost ผิดรูปแบบ (ติดลบ/NaN/ไม่รู้จัก) จ่ายไม่ได้', () => {
    expect(canAfford(K(), { wood: -5 })).toBe(false);
    expect(spend(ctx(), 'K1', { wood: NaN }, 'x')).toBe(false);
    expect(spend(ctx(), 'K1', { mana: 1 }, 'x')).toBe(false);
    expect(spend(ctx(), 'K1', null, 'x')).toBe(false);
    expect(canAfford(K(), { wood: 0 })).toBe(true);
  });
});

describe('economy API: storageCap', () => {
  it('คลังเสบียงขยายคลัง อาคารที่กำลังสร้างไม่นับ และเทค granary +25% (ยกเว้นทอง)', () => {
    const base = BALANCE.economy.storage.base;
    expect(storageCap(ctx(), 'K1')).toEqual(base);
    placeBuilding(world, 'K1', 'warehouse', { underConstruction: true });
    expect(storageCap(ctx(), 'K1').food).toBe(base.food);
    placeBuilding(world, 'K1', 'warehouse');
    expect(storageCap(ctx(), 'K1').food).toBe(base.food + 250);
    expect(storageCap(ctx(), 'K2').food).toBe(base.food);
    K().techs = ['granary'];
    expect(storageCap(ctx(), 'K1').food).toBe(Math.floor((base.food + 250) * 1.25));
    expect(storageCap(ctx(), 'K1').gold).toBe(base.gold);
  });

  it('ของเกินคลัง (เช่นคลังถูกทำลาย) ค่อยๆ หายตอนจบวัน ไม่หายทันที', () => {
    const cap = storageCap(ctx(), 'K1').stone;
    K().resources.stone = cap + 100;
    economySystem.onDay(ctx());
    expect(K().resources.stone).toBeLessThan(cap + 100);
    expect(K().resources.stone).toBeGreaterThan(cap);
  });
});

describe('economy API: transferResource', () => {
  it('โอนเท่าที่ผู้ให้มีและผู้รับเก็บได้ ไม่มีของหาย', () => {
    K('K1').resources.food = 100;
    K('K2').resources.food = storageCap(ctx(), 'K2').food - 30;
    expect(freeSpace(ctx(), 'K2', 'food')).toBe(30);
    const moved = transferResource(ctx(), 'K1', 'K2', 'food', 50, 'gift');
    expect(moved).toBe(30);
    expect(K('K1').resources.food).toBe(70);
    expect(K('K2').resources.food).toBe(storageCap(ctx(), 'K2').food);
    expect(transferResource(ctx(), 'K1', 'K1', 'food', 5, 'gift')).toBe(0);
  });
});

describe('economy API: บัญชีรายวัน → rates', () => {
  it('rates = ยอดสุทธิจริงของวัน รวมของที่ชาวเมืองขนมา', () => {
    K().resources.food = 50;
    addResource(ctx(), 'K1', 'food', 12, 'gather');
    addResource(ctx(), 'K1', 'food', 8, 'building');
    removeResource(ctx(), 'K1', 'food', 5, 'eat');
    gameState.minutes = 1440 * 2;
    closeDay(ctx(), 'K1');
    expect(K().rates.food).toBe(15);
    expect(K().econ.lastDay.in.food).toEqual({ gather: 12, building: 8 });
    expect(K().econ.ledger.in).toEqual({});
  });
});

describe('buildingCost', () => {
  it('masonry ลดราคาบ้านหิน/คฤหาสน์ 25% แต่ไม่ลดอาคารอื่น', () => {
    expect(buildingCost(ctx(), 'K1', 'stone_house')).toEqual({ wood: 20, stone: 30, gold: 5 });
    K().techs = ['masonry'];
    expect(buildingCost(ctx(), 'K1', 'stone_house')).toEqual({ wood: 15, stone: 23, gold: 4 });
    expect(buildingCost(ctx(), 'K1', 'mansion')).toEqual({ wood: 34, stone: 38, gold: 19 });
    expect(buildingCost(ctx(), 'K1', 'farm')).toEqual({ wood: 20, stone: 0, gold: 0 });
    expect(buildingCost(ctx(), 'K1', 'nope')).toBeNull();
  });
});

describe('commands setTax / setRation', () => {
  it('ภาษีต้องเป็นจำนวนเต็ม 0–30 และผู้เล่นตั้งแล้ว AI ห้ามเขียนทับ (ai.manual.tax §19)', () => {
    expect(executeCommand('K1', 'setTax', { rate: 12.5 }).ok).toBe(false);
    expect(executeCommand('K1', 'setTax', { rate: 31 }).ok).toBe(false);
    expect(executeCommand('K1', 'setTax', { rate: -1 }).ok).toBe(false);
    expect(executeCommand('K1', 'setTax', { rate: 'abc' }).ok).toBe(false);
    expect(executeCommand('K1', 'setTax', { rate: 20 }, { dryRun: true }).ok).toBe(true);
    expect(K().tax).toBe(10);
    expect(executeCommand('K1', 'setTax', { rate: 20 }, { source: 'ai' }).ok).toBe(true);
    expect(K().ai.manual.tax).toBe(false);
    expect(executeCommand('K1', 'setTax', { rate: '5' }).ok).toBe(true);
    expect(K().tax).toBe(5);
    expect(K().ai.manual.tax).toBe(true);
    expect(K().ai.manual.ration).toBe(false);
    expect(gameState.eventLogs[0].text).toContain('5%');
  });

  it('ตั้งค่าเดิมซ้ำโดย AI = ไม่ ok (AI จะไม่เลือกคำสั่งที่ไม่มีผล)', () => {
    expect(executeCommand('K1', 'setTax', { rate: 10 }, { source: 'ai' }).ok).toBe(false);
  });

  it('ปันส่วนรับเฉพาะ frugal/normal/generous และอัปเดตป้ายไทย', () => {
    expect(executeCommand('K1', 'setRation', { key: 'feast' }).ok).toBe(false);
    expect(executeCommand('K1', 'setRation', { key: 'toString' }).ok).toBe(false);
    expect(executeCommand('K1', 'setRation', { key: 'generous' }).ok).toBe(true);
    expect(K().rationKey).toBe('generous');
    expect(K().ration).toBe('อิ่มหนำ (คนละ 2 หน่วย/วัน)');
    expect(gameState.eventLogs[0].text).toContain('เป็นแบบอิ่มหนำ (คนละ 2 หน่วย/วัน)');
    expect(K().ai.manual.ration).toBe(true);
  });

  it('ผู้เล่นกดค่าเดิมซ้ำครั้งแรก = ยึดสิทธิ์ตั้งเอง | ครั้งต่อไปค่าเดิม = ไม่ ok', () => {
    expect(executeCommand('K1', 'setTax', { rate: K().tax }).ok).toBe(true);
    expect(K().ai.manual.tax).toBe(true);
    expect(executeCommand('K1', 'setTax', { rate: K().tax }).ok).toBe(false);
    expect(executeCommand('K1', 'setRation', { key: K().rationKey }).ok).toBe(true);
    expect(executeCommand('K1', 'setRation', { key: K().rationKey }).ok).toBe(false);
  });
});

describe('ผลชั่วคราวและอาหารที่ต้องใช้', () => {
  it('foodNeedPerDay คิดเด็กครึ่งเดียวตามปันส่วน', () => {
    addAgent(world, 'K1', { age: 30 });
    addAgent(world, 'K1', { age: 5 });
    K().rationKey = 'normal';
    expect(foodNeedPerDay(ctx(), 'K1')).toBe(1.5 + 0.75);
  });

  it('addEffect แทนที่ key เดิม', () => {
    addEffect(ctx(), 'K1', { key: 'drought', label: 'ภัยแล้ง', days: 2, production: { food: 0.6 } });
    addEffect(ctx(), 'K1', { key: 'drought', label: 'ภัยแล้ง', days: 3, production: { food: 0.5 } });
    expect(K().econ.effects.length).toBe(1);
    expect(K().econ.effects[0].production.food).toBe(0.5);
  });
});

describe('ตลาดกลาง (market / marketQuote)', () => {
  const quote = (side, resource, amount, kId = 'K1') => marketQuote(gameState, kId, side, resource, amount);
  const buy = (resource, amount, opts) => executeCommand('K1', 'market', { side: 'buy', resource, amount }, opts);
  const sell = (resource, amount, opts) => executeCommand('K1', 'market', { side: 'sell', resource, amount }, opts);
  beforeEach(() => {
    registerCommands(economyCommands);
    economySystem.onTick(ctx());
    K().resources = { food: 10, wood: 20, stone: 10, gold: 100, herbs: 5 };
  });

  it('ราคา quote = ทองที่หักจริง และของเข้าคลังตามจำนวนใน quote', () => {
    const q = quote('buy', 'food', 20);
    expect(q.ok).toBe(true);
    expect(q.gold).toBe(Math.ceil(20 * q.unitPrice));
    const r = buy('food', 20);
    expect(r.ok).toBe(true);
    expect(K().resources.gold).toBe(100 - q.gold);
    expect(K().resources.food).toBe(10 + q.amount);
    expect(K().econ.ledger.out.gold.market).toBe(q.gold);
    expect(K().econ.ledger.in.food.market).toBe(20);
    expect(r.message).toBe(`🏪 [${K().name}] ซื้ออาหาร 20 หน่วย จ่ายทอง ${q.gold}`);
    expect(gameState.eventLogs[0].text).toBe(r.message);
  });

  it('marketQuote และ dryRun ไม่แก้ state', () => {
    const before = JSON.stringify(gameState);
    quote('buy', 'wood', 10);
    quote('sell', 'stone', 5);
    expect(buy('food', 10, { dryRun: true }).ok).toBe(true);
    expect(JSON.stringify(gameState)).toBe(before);
  });

  it('ซื้อแล้วขายคืนขาดทุนเสมอ ทั้งมีและไม่มีร้านค้า', () => {
    for (const withShop of [false, true]) {
      if (withShop) { placeBuilding(world, 'K1', 'shop'); economySystem.onTick(ctx()); }
      for (const r of ['food', 'wood', 'stone', 'herbs']) {
        const b = quote('buy', r, 10);
        const s = quote('sell', r, 10);
        expect(b.unitPrice).toBeGreaterThan(s.unitPrice);
        expect(b.gold).toBeGreaterThan(s.gold);
      }
      K().resources = { food: 10, wood: 20, stone: 10, gold: 100, herbs: 5 };
      buy('wood', 10);
      sell('wood', 10);
      expect(K().resources.wood).toBe(20);
      expect(K().resources.gold).toBeLessThan(100);
    }
  });

  it('มีพันธมิตร (gameState.pacts §21) → ค่าธรรมเนียมลด allianceFeeCut ไม่ซ้อน | หมดอายุ/สัญญาไม่รุกราน/เมืองหาย = ราคาเดิม | ซื้อแล้วขายคืนยังขาดทุน', () => {
    const M = BALANCE.economy.market;
    const plain = { buy: quote('buy', 'wood', 10), sell: quote('sell', 'wood', 10) };
    expect(plain.buy.allianceDiscount).toBe(0);
    const now = gameState.minutes;
    gameState.pacts = [{ id: 'p1', a: 'K2', b: 'K1', type: 'alliance', since: now - 60, until: now + 1440 }];
    const b = quote('buy', 'wood', 10);
    const s = quote('sell', 'wood', 10);
    expect(b.allianceDiscount).toBe(M.allianceFeeCut);
    expect(b.unitPrice).toBeCloseTo(M.basePrice.wood * (1 + M.buyFee * (1 - M.allianceFeeCut)), 2);
    expect(s.unitPrice).toBeCloseTo(M.basePrice.wood * (1 - M.sellFee * (1 - M.allianceFeeCut)), 2);
    expect(b.unitPrice).toBeLessThan(plain.buy.unitPrice);
    expect(s.unitPrice).toBeGreaterThan(plain.sell.unitPrice);
    expect(b.unitPrice).toBeGreaterThan(s.unitPrice);
    // พันธมิตรสองเมืองไม่ลดซ้อน
    gameState.pacts.push({ id: 'p2', a: 'K1', b: 'K3', type: 'alliance', since: now, until: null });
    expect(quote('buy', 'wood', 10).unitPrice).toBe(b.unitPrice);
    // ราคาที่หักจริง = quote
    const before = K().resources.gold;
    expect(buy('wood', 10).ok).toBe(true);
    expect(K().resources.gold).toBe(before - b.gold);
    // หมดอายุ / ไม่รุกราน / อีกฝ่ายไม่มีแล้ว → ไม่มีส่วนลด
    for (const pacts of [
      [{ id: 'p3', a: 'K1', b: 'K2', type: 'alliance', since: now - 2000, until: now }],
      [{ id: 'p4', a: 'K1', b: 'K2', type: 'nonaggression', since: now, until: null }],
      [{ id: 'p5', a: 'K1', b: 'K9', type: 'alliance', since: now, until: null }],
    ]) {
      gameState.pacts = pacts;
      expect(quote('buy', 'wood', 10).allianceDiscount).toBe(0);
      expect(quote('buy', 'wood', 10).unitPrice).toBe(plain.buy.unitPrice);
    }
    delete gameState.pacts;
  });

  it('ร้านค้าลดค่าธรรมเนียมและเพิ่มเพดานต่อวัน', () => {
    const noShop = quote('buy', 'food', 10);
    placeBuilding(world, 'K1', 'shop');
    economySystem.onTick(ctx());
    const shop = quote('buy', 'food', 10);
    expect(shop.unitPrice).toBeLessThan(noShop.unitPrice);
    expect(shop.limitToday).toBeGreaterThan(noShop.limitToday);
  });

  it('เพดานต่อวัน: ครบแล้วซื้อไม่ได้ และรีเซ็ตตอนเที่ยงคืน', () => {
    K().resources.gold = 400;
    const limit = quote('buy', 'food', 1).limitToday;
    expect(buy('food', limit).ok).toBe(true);
    const r = buy('food', 1);
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ครบเพดาน');
    expect(quote('sell', 'food', 1).remainingToday).toBe(quote('sell', 'food', 1).limitToday); // แยกตาม side
    gameState.minutes = (Math.floor(gameState.minutes / 1440) + 1) * 1440;
    expect(quote('buy', 'food', 1).remainingToday).toBe(limit);
    economySystem.onTick(ctx());
    expect(buy('food', 1).ok).toBe(true);
  });

  it('ซื้อเกินที่ว่างในคลัง → ตัดให้พอดีและบอกในข้อความ', () => {
    const cap = storageCap(ctx(), 'K1').food;
    K().resources.food = cap - 7;
    const q = quote('buy', 'food', 30);
    expect(q).toMatchObject({ ok: true, amount: 7, clippedBy: 'storage' });
    const r = buy('food', 30);
    expect(r.message).toContain('ขอ 30 หน่วย ตัดตามที่ว่างในคลัง');
    expect(K().resources.food).toBe(cap);
    K().resources.food = cap;
    expect(buy('food', 1).reason).toContain('คลังอาหารเต็ม');
  });

  it('ทองไม่พอ → ไม่หักอะไร บอกจำนวนที่ซื้อได้สูงสุด และยังคืนราคาให้หน้าจอแสดง', () => {
    K().resources.gold = 5;
    const q = quote('buy', 'food', 50);
    expect(q.ok).toBe(false);
    expect(q.gold).toBeGreaterThan(5);
    expect(q.unitPrice).toBeGreaterThan(0);
    expect(q.reason).toContain(`ซื้อได้สูงสุด ${q.maxAmount} หน่วย`);
    expect(buy('food', 50).ok).toBe(false);
    expect(K().resources.gold).toBe(5);
    expect(buy('food', q.maxAmount).ok).toBe(true);
  });

  it('ขาย: ไม่เกินของที่มี และไม่เกินที่ว่างในคลังทอง', () => {
    const q = quote('sell', 'stone', 50);
    expect(q).toMatchObject({ ok: true, amount: 10, clippedBy: 'stock' });
    K().resources.gold = storageCap(ctx(), 'K1').gold - 2;
    const g = quote('sell', 'stone', 10);
    expect(g.ok).toBe(true);
    expect(g.gold).toBeLessThanOrEqual(2);
    expect(g.clippedBy).toBe('goldCap');
    K().resources.stone = 0;
    expect(quote('sell', 'stone', 5).reason).toContain('ไม่มีหิน');
  });

  it('รับเฉพาะ buy/sell, อาหาร/ไม้/หิน/สมุนไพร และจำนวนเต็มบวก', () => {
    expect(quote('steal', 'food', 5).ok).toBe(false);
    expect(quote('buy', 'gold', 5).ok).toBe(false);
    expect(quote('buy', 'constructor', 5).ok).toBe(false);
    for (const a of [0, -3, 2.5, NaN, 'abc', 10_000]) expect(quote('buy', 'food', a).ok).toBe(false);
    expect(quote('buy', 'food', '5').ok).toBe(true);
    expect(marketQuote(gameState, 'K9', 'buy', 'food', 5).ok).toBe(false);
  });
});

describe('ความแออัด (ชะลอการโตช่วงท้าย)', () => {
  beforeEach(() => {
    registerCommands(economyCommands);
    economySystem.onReset(ctx());
  });

  it('เมืองเกินเกณฑ์: มีปัจจัยความแออัด ค่าบริหารโตเร็วกว่าเส้นตรง และตำรวจหักล้างได้ไม่หมด', () => {
    const C = BALANCE.economy.crowding;
    for (let i = 0; i < 75; i++) addAgent(world, 'K1');
    for (const t of ['police_station', 'police_station', 'hospital']) placeBuilding(world, 'K1', t);
    for (let i = 0; i < 8; i++) addAgent(world, 'K1', { profession: 'police', rank: 3 });
    K().resources = { food: 250, wood: 100, stone: 100, gold: 400, herbs: 10 };
    gameState.minutes = 1440 * 3;
    economySystem.onDay(ctx());
    const crowd = 83 - C.from;
    expect(K().econ.summary.crowd).toBe(crowd);
    expect(K().econ.summary.upkeep.admin).toBeCloseTo(crowd * C.adminGoldPerPerson * (1 + crowd * C.adminGrowth), 1);
    const uF = K().econ.mood.unrestFactors;
    const pressure = uF.filter((f) => f.value > 0).reduce((s, f) => s + f.value, 0);
    const relief = -uF.filter((f) => f.value < 0).reduce((s, f) => s + f.value, 0);
    expect(relief).toBeGreaterThan(pressure);                       // ตำรวจมากพอจะหักล้างหมด…
    expect(K().econ.mood.unrestTarget).toBeCloseTo(pressure * (1 - BALANCE.economy.unrest.reliefCap), 1); // …แต่ถูกจำกัดไว้
    expect(K().econ.mood.factors.some((f) => f.key === 'crowding' && f.value < 0)).toBe(true);
  });

  it('เมืองเล็กไม่มีผลความแออัด', () => {
    for (let i = 0; i < 10; i++) addAgent(world, 'K1');
    gameState.minutes = 1440 * 3;
    economySystem.onDay(ctx());
    expect(K().econ.summary.crowd).toBe(0);
    expect(K().econ.mood.factors.some((f) => f.key === 'crowding')).toBe(false);
  });

  it('ตลาด: ทองไม่พอหลังตัดเพดานแล้ว → quote บอกจำนวน/ราคาที่ตัดแล้ว (ปุ่มตรงกับเหตุผล)', () => {
    economySystem.onTick(ctx());
    K().resources.gold = 3;
    const q = marketQuote(gameState, 'K1', 'buy', 'herbs', 50);
    expect(q.ok).toBe(false);
    expect(q.amount).toBe(q.remainingToday);
    expect(q.clippedBy).toBe('limit');
    expect(q.reason).toContain(`ทอง ${q.gold}`);
  });
});

describe('exchangeStatus / exchangeResources (แลกสองทางแบบทั้งหมดหรือไม่มีเลย — คิวข้อเสนอ)', () => {
  beforeEach(() => {
    K('K1').resources = { food: 50, wood: 40, stone: 0, gold: 10, herbs: 0 };
    K('K2').resources = { food: 0, wood: 0, stone: 30, gold: 100, herbs: 5 };
  });

  it('แลกครบสองฝั่ง ลงบัญชี source ทั้งสองฝั่ง', () => {
    const r = exchangeResources(ctx(), 'K1', 'K2', { resource: 'wood', amount: 20 }, { resource: 'gold', amount: 15 });
    expect(r.ok).toBe(true);
    expect(K('K1').resources).toMatchObject({ wood: 20, gold: 25 });
    expect(K('K2').resources).toMatchObject({ wood: 20, gold: 85 });
    expect(K('K1').econ.ledger.out.wood.trade).toBe(20);
    expect(K('K2').econ.ledger.in.wood.trade).toBe(20);
  });

  it('ฝั่งใดของไม่พอ → ไม่โอนอะไรเลย และเหตุผลบอกว่าใครขาดอะไร', () => {
    const before = JSON.stringify([K('K1').resources, K('K2').resources]);
    const r = exchangeResources(ctx(), 'K1', 'K2', { resource: 'wood', amount: 20 }, { resource: 'stone', amount: 31 });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`[${K('K2').name}] มีหินไม่พอ (ขาด 1)`);
    expect(JSON.stringify([K('K1').resources, K('K2').resources])).toBe(before);
  });

  it('คลังผู้รับเต็ม → ปฏิเสธ (ไม่ตัดของทิ้ง)', () => {
    K('K2').resources.wood = storageCap(ctx(), 'K2').wood - 5;
    const r = exchangeStatus(ctx(), 'K1', 'K2', { resource: 'wood', amount: 20 }, { resource: 'gold', amount: 1 });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(`คลังไม้ของ [${K('K2').name}] เก็บไม่พอ`);
  });

  it('คิดคลังสุทธิ: ของที่ให้ออกไปคืนที่ว่างก่อนรับ (แลกชนิดเดียวกันได้)', () => {
    const cap = storageCap(ctx(), 'K1').food;
    K('K1').resources.food = cap;
    K('K2').resources.food = 30;
    expect(exchangeStatus(ctx(), 'K1', 'K2', { food: 10 }, { food: 10 }).ok).toBe(true);
    expect(exchangeStatus(ctx(), 'K1', 'K2', { food: 10 }, { food: 11 }).ok).toBe(false);
  });

  it('รูปแบบผิด/ว่าง/แลกกับตัวเอง ไม่ผ่าน และ exchangeStatus ไม่แก้ state', () => {
    const before = JSON.stringify(gameState);
    expect(exchangeStatus(ctx(), 'K1', 'K2', { resource: 'mana', amount: 1 }, { gold: 1 }).ok).toBe(false);
    expect(exchangeStatus(ctx(), 'K1', 'K2', { wood: -1 }, { gold: 1 }).ok).toBe(false);
    expect(exchangeStatus(ctx(), 'K1', 'K2', {}, {}).ok).toBe(false);
    expect(exchangeStatus(ctx(), 'K1', 'K1', { wood: 1 }, { gold: 1 }).ok).toBe(false);
    expect(exchangeStatus(ctx(), 'K1', 'K2', { wood: 10, food: 5 }, { gold: 20, herbs: 2 }).ok).toBe(true);
    expect(JSON.stringify(gameState)).toBe(before);
  });
});

describe('บ้านอัปเกรดในที่เดิม (ENGINE.md §18)', () => {
  const H = () => BUILDING_BLUEPRINTS.house;

  it('ข้อมูลระดับ: L1 = กระท่อมเดิม, L2 = บ้านหินเดิม, L3 ใหม่, L4 = คฤหาสน์เดิม และชนิดเดิมสร้างใหม่ไม่ได้', () => {
    expect(H().levels.map((l) => l.beds)).toEqual([4, 8, 11, 14]);
    expect(H().levels[0].beds).toBe(BUILDING_BLUEPRINTS.hut.beds);
    expect(H().levels[1].beds).toBe(BUILDING_BLUEPRINTS.stone_house.beds);
    expect(H().levels[3].beds).toBe(BUILDING_BLUEPRINTS.mansion.beds);
    expect(H().levels[3].tech).toBe('masonry');
    expect(H().cost).toEqual(H().levels[0].cost);
    expect(BUILDABLE_TYPES).toContain('house');
    for (const t of ['hut', 'stone_house', 'mansion']) expect(BUILDABLE_TYPES).not.toContain(t);
    expect(H().desc).toContain('ระดับ 4 คฤหาสน์: 14 เตียง');
  });

  it('buildingSpec / buildingLevel / bedsOfBuilding ตามระดับ (ระดับผิด → ปัดเข้าช่วง)', () => {
    expect(buildingSpec({ type: 'house', level: 3 })).toMatchObject({ beds: 11, level: 3 });
    expect(bedsOfBuilding({ type: 'house' })).toBe(4);
    expect(bedsOfBuilding({ type: 'house', level: 9 })).toBe(14);
    expect(buildingLevel({ type: 'house', level: 0 })).toBe(1);
    expect(bedsOfBuilding({ type: 'stone_house' })).toBe(8);
    expect(buildingSpec({ type: 'farm', level: 3 }).level).toBe(1);
    expect(maxLevel('house')).toBe(4);
    expect(maxLevel('farm')).toBe(1);
    expect(buildingLevelLabel({ type: 'house', level: 2 })).toBe('🏠 บ้าน ระดับ 2 (บ้านหิน)');
  });

  it('buildingCost ตามระดับ: masonry ลดเฉพาะระดับ 2 ขึ้นไป | ระดับเกิน → null', () => {
    expect(buildingCost(ctx(), 'K1', 'house')).toEqual(H().levels[0].cost);
    expect(buildingCost(ctx(), 'K1', 'house', 2)).toEqual(H().levels[1].cost);
    K().techs = ['masonry'];
    expect(buildingCost(ctx(), 'K1', 'house', 1)).toEqual(H().levels[0].cost);
    const l4 = H().levels[3].cost;
    expect(buildingCost(ctx(), 'K1', 'house', 4)).toEqual({ wood: Math.ceil(l4.wood * 0.75), stone: Math.ceil(l4.stone * 0.75), gold: Math.ceil(l4.gold * 0.75) });
    expect(buildingCost(ctx(), 'K1', 'house', 5)).toBeNull();
    expect(buildingCost(ctx(), 'K1', 'farm', 2)).toBeNull();
  });

  it('เศรษฐกิจคิดเตียง/ความสบาย/ค่าบำรุงตามระดับจริงของแต่ละหลัง', () => {
    placeBuilding(world, 'K1', 'house', { level: 1 });
    placeBuilding(world, 'K1', 'house', { level: 4 });
    placeBuilding(world, 'K1', 'hut'); // ชนิดเดิมยังนับ
    const h = housingOf(ctx(), 'K1');
    expect(h).toMatchObject({ beds: 4 + 14 + 4, houses: 3 });
    expect(h.comfort).toBe(2 + 16 + 2);
    expect(h.upkeepGold).toBe(1.5);
    expect(h.byLevel).toEqual({ 1: 2, 4: 1 });
    for (let i = 0; i < 6; i++) addAgent(world, 'K1');
    K().resources.gold = 50;
    K().tax = 0;
    gameState.minutes = 1440 * 3;
    economySystem.onDay(ctx());
    expect(K().econ.mood.beds).toBe(22);
    expect(K().econ.summary.upkeep.need).toBe(1.5);
  });
});

describe('ยอด "/วัน" = 24 ชม.ล่าสุด + พยากรณ์นโยบาย (§19)', () => {
  // เดินเวลาทีละชั่วโมงแบบเดียวกับ Simulation.step (onHour ก่อน onDay, closeDay ท้าย onDay)
  const hour = (fn) => {
    if (fn) fn();
    gameState.minutes += 60;
    economySystem.onHour(ctx());
    if (gameState.minutes % 1440 === 0) {
      economySystem.onDay(ctx());
      closeDay(ctx(), 'K1');
    }
  };

  it('ของที่ได้ตอนกลางวันขึ้นในยอด /วัน ภายใน 1 ชม. ไม่ต้องรอเที่ยงคืน', () => {
    gameState.minutes = 1440 * 3 + 9 * 60;
    economySystem.onHour(ctx()); // เริ่มนับ
    expect(K().rates.wood).toBe(0);
    hour(() => addResource(ctx(), 'K1', 'wood', 6, 'gather'));
    expect(K().rates.wood).toBe(6);
    hour(() => addResource(ctx(), 'K1', 'wood', 4, 'gather'));
    expect(K().rates.wood).toBe(10);
    expect(rateCoverage(gameState, 'K1')).toEqual({ hours: 3, ready: false });
    for (let i = 0; i < 30; i++) hour();
    expect(rateCoverage(gameState, 'K1')).toEqual({ hours: 24, ready: true });
    expect(rateCoverage(gameState, 'ไม่มีเมือง')).toEqual({ hours: 0, ready: false });
  });

  it('ครบ 24 ชม. แล้วของเก่าหลุดออกจากยอด และรอบเที่ยงคืนนับครั้งเดียว', () => {
    K().resources.food = 100;
    addAgent(world, 'K1');
    gameState.minutes = 1440 * 3; // เที่ยงคืนพอดี บัญชีว่าง
    for (let h = 0; h < 24; h++) hour(() => addResource(ctx(), 'K1', 'food', 2, 'gather'));
    // 24 ชม. ได้ 48 กิน 1 (ผู้ใหญ่ 1 คน ปันส่วนประหยัด) = ยอดของวันพอดี
    const eat = K().econ.summary.foodEaten;
    expect(eat).toBeGreaterThan(0);
    expect(K().rates.food).toBeCloseTo(48 - eat - (K().econ.lastDay.out.food?.spoil || 0), 1);
    expect(K().rates.food).toBeCloseTo(K().econ.lastDay.net.food, 1);
    // วันถัดไปไม่มีของเข้า: ยอดค่อยๆ ลดลงทีละชั่วโมง ไม่ใช่ค้างค่าเดิมทั้งวัน
    hour();
    expect(K().rates.food).toBeCloseTo(K().econ.lastDay.net.food - 2, 1);
    for (let h = 1; h < 23; h++) hour();
    expect(K().rates.food).toBeLessThan(5);
    expect(K().econ.roll.h.length).toBe(24);
  });

  it('forecastPolicy: ภาษีสูงขึ้น = ทองต่อวันมากขึ้น ความสุขเป้าหมายต่ำลง (ไม่แก้ state)', () => {
    for (let i = 0; i < 10; i++) addAgent(world, 'K1');
    gameState.minutes = 1440 * 3 - 60;
    hour();
    const snap = JSON.stringify(gameState);
    const now = forecastPolicy(gameState, 'K1');
    const high = forecastPolicy(gameState, 'K1', { tax: 25 });
    const zero = forecastPolicy(gameState, 'K1', { tax: 0 });
    expect(JSON.stringify(gameState)).toBe(snap);
    expect(now.tax).toBe(K().tax);
    expect(high.goldPerDay).toBeGreaterThan(now.goldPerDay);
    expect(zero.goldPerDay).toBeLessThan(now.goldPerDay);
    expect(high.taxGold).toBeGreaterThan(0);
    expect(high.happinessTarget).toBeLessThan(now.happinessTarget);
    expect(zero.happinessTarget).toBeGreaterThan(now.happinessTarget);
    expect(high.unrestTarget).toBeGreaterThanOrEqual(now.unrestTarget);
    // ภาษีพรุ่งนี้ตรงกับที่เก็บจริงเมื่อเปลี่ยนภาษีแล้วข้ามเที่ยงคืน
    expect(executeCommand('K1', 'setTax', { rate: 25 }).ok).toBe(true);
    gameState.minutes = 1440 * 4 - 60;
    const predicted = forecastPolicy(gameState, 'K1');
    hour();
    expect(K().econ.summary.tax.net).toBeCloseTo(predicted.taxGold, 1);
  });

  it('forecastPolicy: ปันส่วนอิ่มหนำกินมากขึ้น ความสุขเป้าหมายสูงขึ้น | foodDaysLeft', () => {
    for (let i = 0; i < 8; i++) addAgent(world, 'K1');
    K().resources.food = 40;
    gameState.minutes = 1440 * 3 - 60;
    hour();
    const frugal = forecastPolicy(gameState, 'K1', { rationKey: 'frugal' });
    const generous = forecastPolicy(gameState, 'K1', { rationKey: 'generous' });
    expect(generous.foodNeed).toBeCloseTo(frugal.foodNeed * 2, 1);
    expect(generous.foodPerDay).toBeLessThan(frugal.foodPerDay);
    expect(generous.happinessTarget).toBeGreaterThan(frugal.happinessTarget);
    expect(forecastPolicy(gameState, 'K1', { rationKey: 'ไม่มีจริง' }).rationKey).toBe(K().rationKey);
    // ไม่มีอาหารเข้า กินวันละ ~8 → อาหาร 40 พอ ~5 วัน
    const days = foodDaysLeft(gameState, 'K1');
    expect(days).toBeGreaterThan(3);
    expect(days).toBeLessThan(6);
    for (let h = 0; h < 6; h++) hour(() => addResource(ctx(), 'K1', 'food', 30, 'gather'));
    expect(foodDaysLeft(gameState, 'K1')).toBe(Infinity);
    expect(forecastPolicy(gameState, 'ไม่มีเมือง')).toBe(null);
  });
});
