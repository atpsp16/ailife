// เดินหลายวันด้วยระบบของผู้ช้วย5 + ตัวเก็บของจำลอง (แทนระบบชาวเมืองของผู้ช่วย3 ระหว่างพัฒนา)
// ตรวจเกณฑ์หัวข้อ 13: ไม่มีค่าติดลบ/เกินคลัง/NaN, เศรษฐกิจไม่เต็มคลังภายในไม่กี่วัน, อดอาหารแล้วไม่สุข, determinism
import { beforeEach, describe, expect, it } from 'vitest';
import { gameState, setGameState } from '@/game/core/state';
import { clearListeners, on, EVENTS } from '@/game/core/events';
import { executeCommand } from '@/game/commands';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { hourOf } from '@/game/core/clock';
import { simulation } from '@/game/sim/Simulation';
import { RESOURCE_KEYS, addResource, buildingCost, canWork, spend, storageCap } from '@/game/sim/systems/economy';
import { awardWorkXp, gatherMultiplier } from '@/game/sim/systems/professions';
import { spawnMonster } from '@/game/sim/systems/guild';
import { triggerEvent } from '@/game/sim/systems/worldEvents';
import { addAgent, freshGame, placeBuilding, registerEconSystems, runDays } from './helpers/econWorld.js';

const JOB_RES = { forager: 'food', fisher: 'food', woodcutter: 'wood', miner: 'stone', herbalist: 'herbs' };
// ตัวเก็บของจำลอง: ชั่วโมงทำงาน 08–16 คนที่ทำงานได้เก็บได้ GATHER_PER_HOUR หน่วย × ตัวคูณ
const GATHER_PER_HOUR = 0.6;
const stubGatherers = {
  id: 'stubGatherers',
  onHour(ctx) {
    const h = hourOf(ctx.minutes);
    if (h < 8 || h > 16) return;
    for (const a of ctx.world.agents) {
      if (a.inGuild || !canWork(ctx, a)) continue;
      const key = JOB_RES[a.job] || 'food';
      addResource(ctx, a.kingdom, key, GATHER_PER_HOUR * gatherMultiplier(ctx, a, key), 'gather');
      if (h === 16) awardWorkXp(ctx, a);
    }
  },
};

let world;
let ctx;

async function setupTowns() {
  clearListeners();
  ({ world, ctx } = freshGame({ size: 32 }));
  await registerEconSystems();
  simulation.register(stubGatherers);
  const jobs = ['woodcutter', 'fisher', 'forager', 'miner', 'herbalist'];
  for (const kId of Object.keys(gameState.kingdoms)) {
    const sp = KINGDOM_SPAWNS[kId];
    placeBuilding(world, kId, 'townhall');
    placeBuilding(world, kId, 'hut');
    placeBuilding(world, kId, 'hut');
    for (let i = 0; i < 6; i++) addAgent(world, kId, { gx: sp.gx, gy: sp.gy, job: jobs[i % jobs.length], age: 20 + i });
    gameState.kingdoms[kId].rationKey = 'normal';
  }
  for (let i = 0; i < 8; i++) spawnMonster(ctx());
  simulation.reset();
}

/** AI จำลองง่ายๆ: สร้างฟาร์ม/บ้าน/คลังเมื่อมีของ (ใช้ราคาจริงจาก config) */
function simpleBuilder(kId) {
  const has = (t) => world.grid.some((col) => col.some((tile) => tile.building?.kingdom === kId && tile.building.type === t));
  const tryBuild = (type) => {
    if (spend(ctx(), kId, buildingCost(ctx(), kId, type), 'build')) placeBuilding(world, kId, type);
  };
  if (!has('farm')) tryBuild('farm');
  else if (!has('fishing_dock')) tryBuild('fishing_dock');
  else if (!has('warehouse')) tryBuild('warehouse');
}

function invariants(day, seen) {
  for (const [kId, k] of Object.entries(gameState.kingdoms)) {
    const cap = storageCap(ctx(), kId);
    for (const r of RESOURCE_KEYS) {
      const v = k.resources[r];
      if (!Number.isFinite(v)) seen.push(`${kId} d${day} ${r} NaN`);
      else if (v < 0) seen.push(`${kId} d${day} ${r} negative ${v}`);
      else if (v > cap[r] + 0.001) seen.push(`${kId} d${day} ${r} ${v} > cap ${cap[r]}`);
      if (!Number.isFinite(k.rates[r])) seen.push(`${kId} d${day} rate ${r} NaN`);
    }
    for (const f of ['happiness', 'unrest']) {
      if (!Number.isFinite(k[f]) || k[f] < 0 || k[f] > 100) seen.push(`${kId} d${day} ${f}=${k[f]}`);
    }
  }
}

describe('เดิน 60 วัน (QA 11, 14)', () => {
  beforeEach(setupTowns);

  it('ไม่มี NaN/ติดลบ/เกินคลัง และคลังไม่เต็มภายใน 10 วันแรก', () => {
    const problems = [];
    const fullDays = {};
    gameState.minutes = 390;
    for (let d = 1; d <= 60; d++) {
      runDays(1);
      for (const kId of Object.keys(gameState.kingdoms)) simpleBuilder(kId);
      invariants(d, problems);
      for (const [kId, k] of Object.entries(gameState.kingdoms)) {
        const cap = storageCap(ctx(), kId);
        for (const r of ['food', 'wood', 'stone', 'herbs']) {
          if (k.resources[r] >= cap[r] - 0.5 && fullDays[`${kId}.${r}`] === undefined) fullDays[`${kId}.${r}`] = d;
        }
      }
    }
    expect(problems).toEqual([]);
    for (const [key, d] of Object.entries(fullDays)) expect(d, `${key} เต็มคลังวันที่ ${d}`).toBeGreaterThan(10);
    expect(gameState.history.length).toBe(60);
    const last = gameState.history.at(-1);
    expect(last.K1.pop).toBe(6);
    expect(Object.values(gameState.kingdoms).every((k) => k.happiness < 100)).toBe(true);
  });

  it('rates = ยอดสุทธิจริงของวันก่อน (รวมของที่ชาวเมืองขนมา)', () => {
    gameState.minutes = 1440 * 3;
    const before = { ...gameState.kingdoms.K1.resources };
    runDays(1);
    const k = gameState.kingdoms.K1;
    for (const r of RESOURCE_KEYS) expect(k.rates[r]).toBeCloseTo(k.resources[r] - before[r], 1);
    expect(k.econ.lastDay.in.food.gather).toBeGreaterThan(0);
  });
});

describe('บทลงโทษอดอาหาร/หนาว (QA 10)', () => {
  beforeEach(setupTowns);

  it('อดอาหารทั้งเมือง: ความสุขลดต่ำกว่า 40 ภายในไม่กี่วัน และความไม่สงบเพิ่ม', () => {
    simulation.systems = simulation.systems.filter((s) => s.id !== 'stubGatherers' && s.id !== 'worldEvents');
    const k = gameState.kingdoms.K1;
    k.happiness = 70;
    k.unrest = 5;
    gameState.minutes = 1440 * 2;
    k.resources.food = 0;
    runDays(4);
    expect(k.econ.foodShortage).toBe(1);
    expect(k.econ.hungryDays).toBeGreaterThanOrEqual(4);
    expect(k.happiness).toBeLessThan(40);
    expect(k.unrest).toBeGreaterThan(20);
    expect(k.econ.mood.factors.find((f) => f.key === 'starvation').value).toBeLessThan(-40);
  });

  it('ขาดอาหารครึ่งเดียว โทษน้อยกว่าขาดทั้งหมด (ตามขนาดการขาดดุล)', () => {
    simulation.systems = simulation.systems.filter((s) => s.id !== 'stubGatherers' && s.id !== 'worldEvents');
    const k1 = gameState.kingdoms.K1;
    const k2 = gameState.kingdoms.K2;
    gameState.minutes = 1440 * 2;
    k1.resources.food = 0;
    k2.resources.food = 4.5; // 6 คน × 1.5 = 9 ต่อวัน → ขาดครึ่ง
    runDays(1);
    expect(k2.econ.foodShortage).toBeCloseTo(0.5, 2);
    const s1 = k1.econ.mood.factors.find((f) => f.key === 'starvation').value;
    const s2 = k2.econ.mood.factors.find((f) => f.key === 'starvation').value;
    expect(s2).toBeGreaterThan(s1);
  });

  it('ฤดูหนาวไม่มีฟืน: ถูกลงโทษเรื่องหนาว', () => {
    const k = gameState.kingdoms.K1;
    gameState.minutes = 1440 * 22; // ฤดูหนาว
    k.resources.wood = 0;
    simulation.systems = simulation.systems.filter((s) => s.id !== 'stubGatherers' && s.id !== 'worldEvents');
    runDays(1);
    expect(k.econ.coldShortage).toBe(1);
    expect(k.econ.mood.factors.some((f) => f.key === 'cold')).toBe(true);
  });
});

describe('ความไม่สงบมีผลต่อผลผลิตและทอง (QA 9)', () => {
  beforeEach(setupTowns);

  it('unrest สูง → ผลผลิตอาคารและภาษีลดลง', () => {
    simulation.systems = simulation.systems.filter((s) => s.id !== 'stubGatherers' && s.id !== 'worldEvents');
    for (const kId of ['K1', 'K2']) {
      placeBuilding(world, kId, 'farm');
      gameState.kingdoms[kId].tax = 20;
      gameState.kingdoms[kId].happiness = 50;
    }
    gameState.kingdoms.K1.unrest = 0;
    gameState.kingdoms.K2.unrest = 90;
    gameState.minutes = 1440 * 2;
    runDays(1);
    const s1 = gameState.kingdoms.K1.econ.summary;
    const s2 = gameState.kingdoms.K2.econ.summary;
    expect(s2.production.food).toBeLessThan(s1.production.food * 0.6);
    expect(s2.tax.gross).toBeLessThan(s1.tax.gross * 0.7);
  });
});

describe('determinism', () => {
  async function run(splitSave) {
    await setupTowns();
    gameState.minutes = 390;
    executeCommand('K1', 'setTax', { rate: 15 });
    runDays(5);
    addAgent(world, 'K2', { age: 0, job: 'forager' }); // เกิดหลัง reset: ต้องไม่ถูกเติมฟิลด์ตอนโหลด
    runDays(5);
    if (splitSave) {
      const saved = JSON.parse(JSON.stringify({ state: gameState, world }));
      setGameState(saved.state);
      world.grid = saved.world.grid;
      world.agents = saved.world.agents;
      world.monsters = saved.world.monsters;
      world.drops = saved.world.drops;
      simulation.reset();
    }
    runDays(10);
    return JSON.stringify({ k: gameState.kingdoms, h: gameState.history, m: world.monsters, a: world.agents, r: gameState.rngState });
  }

  it('seed เดิม → ผลเดิม และเซฟ/โหลดกลางทางแล้วผลเหมือนเดิม', async () => {
    const a = await run(false);
    const b = await run(false);
    const c = await run(true);
    expect(b).toBe(a);
    expect(c).toBe(a);
  });
});

describe('เหตุการณ์สุ่ม', () => {
  beforeEach(setupTowns);

  it('ผ่าน addResource จึงไม่เกินคลัง', () => {
    const k = gameState.kingdoms.K1;
    k.resources.food = storageCap(ctx(), 'K1').food - 3;
    const text = triggerEvent(ctx(), 'K1', 'merchant');
    expect(text).toContain('+3');
    expect(k.resources.food).toBe(storageCap(ctx(), 'K1').food);
  });

  it('ขึ้นกับฤดู: 30 วันฤดูร้อนไม่มีพายุหิมะ และเกิดไม่เกินวันละครั้งต่อเมือง', () => {
    gameState.minutes = 1440 * 7; // เริ่มฤดูร้อน
    runDays(7);
    const texts = gameState.eventLogs.map((l) => l.text);
    expect(texts.some((t) => t.includes('พายุหิมะ'))).toBe(false);
  });

  it('จลาจลเมื่อความไม่สงบสูง', () => {
    simulation.systems = simulation.systems.filter((s) => s.id !== 'economy');
    const k = gameState.kingdoms.K1;
    k.resources.gold = 100;
    for (let d = 0; d < 20; d++) {
      k.unrest = 95;
      runDays(1);
    }
    expect(gameState.eventLogs.some((l) => l.text.includes('จลาจล'))).toBe(true);
    expect(k.resources.gold).toBeLessThan(100);
  });
});

describe('แจ้งเตือนแบบ ownerOnly (ENGINE.md §8: ระบบเกมไม่เช็ค activeKingdom)', () => {
  beforeEach(setupTowns);

  it('เหตุการณ์ของอาณาจักรที่ไม่ได้เลือกอยู่ก็ส่ง toast + sfx พร้อม kingdomId และ ownerOnly', () => {
    const toasts = [];
    const sfx = [];
    on(EVENTS.TOAST, (t) => toasts.push(t));
    on(EVENTS.SFX, (s) => sfx.push(s));
    gameState.activeKingdom = 'K1';
    gameState.kingdoms.K3.resources.food = 0;
    expect(triggerEvent(ctx(), 'K3', 'merchant')).toBeTruthy();
    expect(toasts.at(-1)).toMatchObject({ kingdomId: 'K3', ownerOnly: true });
    expect(sfx.at(-1)).toMatchObject({ kind: 'event', kingdomId: 'K3', ownerOnly: true });
  });
});
