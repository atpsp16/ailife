// ผู้ดูแล: ผู้ช่วย3 — เทสต์ชาวเมือง/อาคาร/ประชากร/สุขภาพ (รันกับระบบเศรษฐกิจจริงของผู้ช้วย5 ไม่พึ่งระบบที่ยังเป็น stub)
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cloneDefaultState, gameState, setGameState } from '@/game/core/state';
import { clearListeners } from '@/game/core/events';
import { BALANCE } from '@/game/config/balance';
import { Simulation, simulation } from '@/game/sim/Simulation';
import { executeCommand, canExecute, registerCommands } from '@/game/commands';
import { agentsSystem, agentsCommands, isRestTime, isSheltered, wakeDelayMinutes } from '@/game/sim/systems/agents';
import { constructionSystem, constructionCommands } from '@/game/sim/systems/construction';
import { buildingCost, economySystem } from '@/game/sim/systems/economy';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { populationSystem, populationCommands, spawnCitizen } from '@/game/sim/systems/population';
import { healthSystem, healthCommands, damageAgent } from '@/game/sim/systems/health';
import { generateWorld } from '@/game/sim/world/generate';
import { bedsOf, bedsOfBuilding, buildingLevel, getTile, maxLevel, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';
import { buildingById } from '@/game/sim/world/housing';

const SYSTEMS = [agentsSystem, constructionSystem, economySystem, populationSystem, healthSystem];
registerCommands({ ...agentsCommands, ...constructionCommands, ...populationCommands, ...healthCommands });

const A = BALANCE.world.agents;
const S = BALANCE.society;
const ids = (n) => Array.from({ length: n }, (_, i) => `K${i + 1}`);

/** สร้าง state + โลกใหม่ แล้วต่อเข้ากับ Simulation (ใช้ตัวเดียวกับที่คำสั่งใช้) */
function setup({ seed = 2468, mapSize = 48, n = 3, difficulty = 'normal' } = {}) {
  clearListeners();
  const state = cloneDefaultState();
  state.seed = seed;
  state.mapSize = mapSize;
  state.speed = 1;
  setGameState(state);
  const world = { grid: [], agents: [], monsters: [], drops: [] };
  generateWorld(world, { seed, mapSize, kingdomIds: ids(n), difficulty });
  const sim = simulation;
  sim.systems = [];
  sim.register(...SYSTEMS);
  sim.attachWorld(world);
  sim.reset();
  return { sim, world };
}

const snapshot = (world) => JSON.stringify({ state: gameState, world: { grid: world.grid, agents: world.agents, monsters: world.monsters, drops: world.drops } });

function saveLoad(sim, world) {
  const file = JSON.parse(JSON.stringify({ gameState, world: { grid: world.grid, agents: world.agents, monsters: world.monsters, drops: world.drops } }));
  setGameState(file.gameState);
  Object.assign(world, file.world);
  sim.reset();
}

describe('ชาวเมืองเดิน 60 วัน (ค่าคงที่ทุกชั่วโมง)', () => {
  it('ไม่มี NaN/ติดลบ ไม่ติด ไม่ทำงานตอนกลางคืน เด็กไม่ทำงาน คนไม่เกินเตียง', () => {
    const { sim, world } = setup({ seed: 97531 });
    const problems = [];
    const stillFor = new Map();
    const last = new Map();
    let gathered = 0;
    let worked = 0;
    for (let hour = 0; hour < 60 * 24; hour++) {
      // AI ยังไม่มี: สร้างบ้าน/ฟาร์มเองวันละครั้ง ให้เมืองโตและอาคารเพิ่ม
      if (hour % 24 === 6) {
        for (const kId of ids(3)) {
          executeCommand(kId, 'build', { buildingType: hour % 48 === 6 ? 'house' : 'farm' }, { source: 'ai' });
        }
      }
      sim.runMinutes(60);
      const h = Math.floor(gameState.minutes / 60) % 24;
      for (const a of world.agents) {
        if (!Number.isFinite(a.gx) || !Number.isFinite(a.gy) || !Number.isFinite(a.health)) problems.push(`NaN ${a.id}`);
        const t = getTile(world, Math.round(a.gx), Math.round(a.gy));
        if (!tileIsWalkable(t) && a.task !== 'rest') problems.push(`${a.id} ยืนบนช่องเดินไม่ได้ ${a.gx},${a.gy} (${a.task})`);
        if (a.age < S.age.adultAge && ['gather', 'toGather', 'staff', 'toStaff'].includes(a.task)) problems.push(`เด็ก ${a.id} ทำงาน`);
        if (isRestTime(h, A) && h !== A.restStartHour && ['gather', 'toGather', 'staff', 'toStaff'].includes(a.task)) problems.push(`${a.id} ทำงานตอน ${h}:00`);
        if (a.task === 'gather') gathered++;
        if (a.task === 'staff') worked++;
        // ติด: งานที่ต้องเดินแต่ตำแหน่งไม่ขยับเกิน 3 ชั่วโมง
        const pos = `${a.gx},${a.gy}`;
        if (['toGather', 'toStore', 'toStaff', 'toHome', 'wander'].includes(a.task) && last.get(a.id) === pos) {
          stillFor.set(a.id, (stillFor.get(a.id) || 0) + 1);
          if (stillFor.get(a.id) > 3) problems.push(`${a.id} ติดที่ ${pos} (${a.task})`);
        } else stillFor.set(a.id, 0);
        last.set(a.id, pos);
      }
      for (const kId of ids(3)) {
        const k = gameState.kingdoms[kId];
        const people = world.agents.filter((a) => a.kingdom === kId);
        if (k.pop !== people.length) problems.push(`${kId} pop ${k.pop} ≠ ${people.length}`);
        if (k.beds !== bedsOf(world, kId)) problems.push(`${kId} beds ไม่ตรง`);
        if (k.pop > k.beds) problems.push(`${kId} คนเกินเตียง ${k.pop}/${k.beds}`);
        for (const [key, v] of Object.entries(k.resources)) if (!Number.isFinite(v) || v < 0) problems.push(`${kId} ${key}=${v}`);
      }
      if (problems.length > 10) break;
    }
    expect(problems.slice(0, 10)).toEqual([]);
    expect(gathered).toBeGreaterThan(0);
    expect(worked).toBeGreaterThan(0);
  }, 60_000);
});

describe('determinism', () => {
  beforeEach(() => clearListeners());

  it('dt ต่อเฟรมต่างกัน และเซฟ/โหลดกลางทาง ได้ state เท่ากันทุกไบต์', () => {
    const minutesToRun = 3 * 1440;
    // รอบ A: เฟรมละ 1/60 วินาที (0.25 นาทีในเกม) ไม่เซฟ
    let { sim, world } = setup({ seed: 1357 });
    const start = gameState.minutes;
    while (gameState.minutes < start + minutesToRun) sim.advance(1 / 60);
    const a = snapshot(world);
    // รอบ B: เฟรมละ 1/4 วินาที (3.75 นาที) + เซฟ/โหลดตอนครึ่งทาง
    ({ sim, world } = setup({ seed: 1357 }));
    while (gameState.minutes < start + minutesToRun / 2) sim.advance(1 / 4);
    saveLoad(sim, world);
    while (gameState.minutes < start + minutesToRun) sim.advance(1 / 4);
    expect(gameState.minutes).toBe(start + minutesToRun);
    expect(snapshot(world)).toBe(a);
  }, 60_000);
});

describe('คำสั่ง', () => {
  beforeEach(() => clearListeners());

  it('build: หักราคา เพิ่มเตียง จัดบ้าน ได้ตำแหน่ง | dryRun ไม่แตะ state และไม่ใช้ rng | เงินไม่พอได้เหตุผล', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    k.resources.wood = 200;
    const before = snapshot(world);
    const rngBefore = simulation.rng.getState();
    const dry = canExecute('K1', 'build', { buildingType: 'house' });
    expect(dry.ok).toBe(true);
    expect(snapshot(world)).toBe(before);
    expect(simulation.rng.getState()).toBe(rngBefore);
    const bedsBefore = k.beds;
    const cost = buildingCost(simulation.context(), 'K1', 'house');
    const res = executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(getTile(world, res.data.gx, res.data.gy).building.id).toBe(res.data.buildingId);
    expect(k.beds).toBe(bedsBefore + BUILDING_BLUEPRINTS.hut.beds);
    expect(k.resources.wood).toBe(200 - cost.wood);
    k.resources.wood = 0;
    const poor = executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' });
    expect(poor.ok).toBe(false);
    expect(poor.reason).toMatch(/ไม่พอ/);
    expect(executeCommand('K1', 'build', { buildingType: 'townhall' }).ok).toBe(false);
  });

  it('inviteImmigrant: ต้องมีเตียงว่าง และอาหารเท่าราคาก็พอ (แก้เงื่อนไข 15 จ่าย 10)', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    k.resources.food = S.invite.foodCost;
    const pop = k.pop;
    const res = executeCommand('K1', 'inviteImmigrant', {}, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(k.pop).toBe(pop + 1);
    expect(k.resources.food).toBe(0);
    const newcomer = world.agents[world.agents.length - 1];
    expect(newcomer.age).toBeGreaterThanOrEqual(S.age.adultAge);
    // เตียงเต็ม → ปฏิเสธ
    while (k.pop < k.beds) spawnCitizen(simulation.context(), 'K1', { age: 20 });
    k.resources.food = 100;
    expect(executeCommand('K1', 'inviteImmigrant', {}, { source: 'ai' }).ok).toBe(false);
  });

  it('holdFestival: เพิ่มผู้ใหญ่ (ไม่ใช่ทารก) ไม่เกินเตียง และใส่ผลชั่วคราวของเทศกาล', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    k.resources.food = 100;
    k.resources.gold = 50;
    const before = world.agents.length;
    const res = executeCommand('K1', 'holdFestival', {}, { source: 'ai' });
    expect(res.ok).toBe(true);
    const added = world.agents.slice(before);
    expect(added.length).toBeGreaterThanOrEqual(S.festival.minAdded);
    expect(added.every((a) => a.age >= S.age.adultAge)).toBe(true);
    expect(k.pop).toBeLessThanOrEqual(k.beds);
    expect(k.econ.effects.some((e) => e.key === 'festival')).toBe(true);
  });

  it('healSick: ใช้สมุนไพรรักษาได้ตามที่มี | ไม่มีคนป่วยได้เหตุผล', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    expect(executeCommand('K1', 'healSick', {}, { source: 'ai' }).ok).toBe(false);
    const people = world.agents.filter((a) => a.kingdom === 'K1');
    people.forEach((a) => { a.isSick = true; a.sickDays = 1; });
    k.resources.herbs = S.sickness.herbCostPerPerson * 2;
    const res = executeCommand('K1', 'healSick', {}, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(people.filter((a) => a.isSick).length).toBe(people.length - 2);
    expect(k.resources.herbs).toBe(0);
    expect(k.sickCount).toBe(people.length - 2);
  });

  it('setLaborFocus: เปลี่ยนงานที่เน้น และปฏิเสธค่าที่ไม่รู้จัก', () => {
    setup();
    expect(executeCommand('K1', 'setLaborFocus', { focus: 'nope' }).ok).toBe(false);
    expect(executeCommand('K1', 'setLaborFocus', { focus: 'wood' }, { source: 'ai' }).ok).toBe(true);
    expect(gameState.kingdoms.K1.society.laborFocus).toBe('wood');
  });

  it('homeless เป็นค่าระดับเมือง (ออนไลน์ client ไม่มี homeId) และตรงกับชาวเมืองที่ไม่มีบ้านจริง', () => {
    const { sim, world } = setup();
    const k = gameState.kingdoms.K1;
    const mine = world.agents.filter((a) => a.kingdom === 'K1');
    expect(k.homeless).toBe(mine.filter((a) => !a.homeId).length);
    for (const a of mine.slice(0, 2)) a.homeId = null;
    sim.reset();
    expect(k === gameState.kingdoms.K1 ? k.homeless : gameState.kingdoms.K1.homeless).toBe(mine.filter((a) => !a.homeId).length);
  });

  it('เน้นทองแต่แผนที่ไม่มีแร่ทอง: ชาวเมืองยังไปเก็บอย่างอื่น ไม่ยืนนิ่งทั้งวัน (QA รอบใหญ่ 28×28)', () => {
    const { sim, world } = setup({ seed: 777, mapSize: 28, n: 5 });
    for (const row of world.grid) for (const t of row) if (t.object?.type === 'gold_ore') t.object = null;
    executeCommand('K1', 'setLaborFocus', { focus: 'gold' }, { source: 'ai' });
    sim.runMinutes(8 * 60 - (gameState.minutes % 1440) + 1440); // ไปถึง 8 โมงเช้าวันถัดไป
    const idleHours = new Map();
    for (let h = 0; h < 10; h++) {
      sim.runMinutes(60);
      for (const a of world.agents.filter((x) => x.kingdom === 'K1' && x.age >= S.age.adultAge && !x.isSick)) {
        idleHours.set(a.id, a.task === 'idle' ? (idleHours.get(a.id) || 0) + 1 : idleHours.get(a.id) || 0);
      }
    }
    const stuck = [...idleHours].filter(([, n]) => n >= 10);
    expect(stuck).toEqual([]);
  });
});

describe('ประชากรลดได้จริง (QA 10)', () => {
  beforeEach(() => clearListeners());

  it('อดอาหารนานๆ มีคนเสียชีวิต/ย้ายออก และ damageAgent ทำให้เสียชีวิตเมื่อ health ถึง 0', () => {
    const { sim, world } = setup({ seed: 8080 });
    const k = gameState.kingdoms.K1;
    const pop0 = k.pop;
    // ทิ้งอาหาร/สมุนไพรทุกชั่วโมง (ของที่ชาวเมืองขนมาก็ไม่พอกิน) → ขาดอาหารทุกเที่ยงคืน
    let worstHunger = 0;
    const deathDays = new Set();
    let lastPop = pop0;
    for (let hour = 0; hour < 12 * 24; hour++) {
      for (const key of ['food', 'herbs']) k.resources[key] = 0;
      sim.runMinutes(60);
      worstHunger = Math.max(worstHunger, k.econ.hungryDays ?? 0);
      if (k.pop < lastPop) deathDays.add(Math.floor(gameState.minutes / 1440));
      lastPop = k.pop;
    }
    expect(worstHunger).toBeGreaterThan(3);
    expect(k.pop).toBeLessThan(pop0);
    expect(deathDays.size).toBeGreaterThan(1); // ไม่ได้หายไปพร้อมกันทั้งเมืองในวันเดียว
    expect(gameState.eventLogs.some((e) => /เสียชีวิต|ย้ายออก/.test(e.text))).toBe(true);

    const victim = world.agents.find((a) => a.kingdom === 'K2');
    const r = damageAgent(simulation.context(), victim, 1000, 'injury');
    expect(r.died).toBe(true);
    expect(world.agents.includes(victim)).toBe(false);
    expect(gameState.kingdoms.K2.pop).toBe(world.agents.filter((a) => a.kingdom === 'K2').length);
  }, 60_000);
});

describe('ประสิทธิภาพ', () => {
  beforeEach(() => clearListeners());

  it('ชาวเมือง 200 คน ใช้เวลาเฉลี่ย ≤ 2 ms ต่อ step', () => {
    const { sim, world } = setup({ seed: 4321, mapSize: 64, n: 5 });
    const ctx = simulation.context();
    for (const kId of ids(5)) {
      while (world.agents.filter((a) => a.kingdom === kId).length < 40) spawnCitizen(ctx, kId, { age: 25 });
    }
    expect(world.agents.length).toBe(200);
    sim.runMinutes(240); // อุ่นเครื่อง
    const steps = 1440;
    const t0 = performance.now();
    sim.runMinutes(steps);
    const msPerStep = (performance.now() - t0) / steps;
    expect(msPerStep).toBeLessThanOrEqual(2);
  }, 60_000);
});

describe('Simulation แยก (ไม่ใช้ singleton) ก็ใช้ระบบได้', () => {
  it('สร้าง Simulation ใหม่แล้ว reset/step ได้โดยไม่ error', () => {
    clearListeners();
    setGameState(cloneDefaultState());
    const world = { grid: [], agents: [], monsters: [], drops: [] };
    generateWorld(world, { seed: 5, mapSize: 28, kingdomIds: ids(2) });
    const sim = new Simulation();
    sim.register(...SYSTEMS);
    sim.attachWorld(world);
    sim.reset();
    sim.runMinutes(300);
    expect(world.agents.length).toBeGreaterThan(0);
  });
});

describe('indoors (ตัววาดข้ามคนที่อยู่ในบ้าน — ระบบเกมไม่อ่าน)', () => {
  const runTo = (sim, hourOfDay) => sim.runMinutes(((hourOfDay * 60 - (gameState.minutes % 1440)) + 1440) % 1440 || 1440);

  it('กลางคืนคนที่พักในบ้านตัวเอง indoors = true, เช้าออกมาทำงาน indoors = false และตรงกับ isSheltered เสมอ', () => {
    const { sim, world } = setup({ seed: 97531 });
    sim.runMinutes(1440);
    runTo(sim, 23);
    for (const a of world.agents) expect(a.indoors, a.id).toBe(isSheltered(a));
    const night = world.agents.filter((a) => a.indoors).length;
    expect(night).toBeGreaterThan(world.agents.length / 2);
    runTo(sim, 10);
    for (const a of world.agents) expect(a.indoors, a.id).toBe(isSheltered(a));
    const working = world.agents.filter((a) => a.task !== 'rest');
    expect(working.length).toBeGreaterThan(0);
    for (const a of working) expect(a.indoors, a.id).toBe(false);
    expect(world.agents.filter((a) => a.indoors).length).toBeLessThan(night);
  });

  it('ผลเกมไม่ขึ้นกับ indoors: กลับค่าทุกนาทีแล้วแฮชผลเกม (ไม่นับ indoors) ยังเท่าเดิม', () => {
    const hash = (world) => crypto.createHash('sha256').update(JSON.stringify({ s: gameState, a: world.agents, g: world.grid, m: world.monsters, d: world.drops }, (key, value) => (key === 'indoors' ? undefined : value))).digest('hex');
    const runA = setup({ seed: 4242, mapSize: 28, n: 3 });
    runA.sim.runMinutes(2 * 1440);
    const a = hash(runA.world);
    const runB = setup({ seed: 4242, mapSize: 28, n: 3 });
    for (let m = 0; m < 2 * 1440; m++) {
      for (const ag of runB.world.agents) ag.indoors = !ag.indoors;
      runB.sim.runMinutes(1);
    }
    expect(hash(runB.world)).toBe(a);
  });

  it('ไม่มีไฟล์ระบบเกมอ่าน indoors (นอกจากตัวตั้งค่าใน agents.js / citizens.js)', () => {
    const roots = ['game/sim', 'game/ai', 'game/commands', 'game/core', 'game/persistence', 'server'].map((p) => path.resolve(p));
    const offenders = [];
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(js|ts)$/.test(e.name) && /indoors/.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(process.cwd(), p).split(path.sep).join('/'));
      }
    };
    roots.forEach(walk);
    // server/net.ts ส่งฟิลด์นี้ให้ client (AGENT_FIELDS) = อนุญาต
    expect(offenders.filter((p) => !['game/sim/systems/agents.js', 'game/sim/world/citizens.js', 'server/net.ts'].includes(p))).toEqual([]);
  });
});

describe('ตื่นไม่พร้อมกันทั้งบ้าน (กันคนทั้งบ้านเดินซ้อนเป็นตัวเดียว)', () => {
  it('ช่วงเช้าแต่ละคนออกจากบ้านตามเวลาตื่นของตัวเอง และคนในบ้านเดียวกันไม่ออกพร้อมกันเกิน 2 คนต่อนาที', () => {
    const { sim, world } = setup({ seed: 97531 });
    for (let d = 0; d < 6; d++) executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' });
    sim.runMinutes(1440);
    const toMinute = (hh, mm) => ((hh * 60 + mm - (gameState.minutes % 1440)) + 1440) % 1440;
    sim.runMinutes(toMinute(4, 59));
    const restingAt = new Map(world.agents.filter((a) => a.task === 'rest' && a.homeId).map((a) => [a.id, a]));
    expect(restingAt.size).toBeGreaterThan(5);
    const leftAt = new Map();
    for (let m = 0; m < 75; m++) {
      sim.runMinutes(1);
      for (const [id, a] of restingAt) if (!leftAt.has(id) && a.task !== 'rest') leftAt.set(id, (gameState.minutes % 1440) - A.restEndHour * 60);
    }
    const healthy = [...restingAt.values()].filter((a) => !a.isSick && leftAt.has(a.id));
    expect(healthy.length).toBeGreaterThan(5);
    // ออกตรงเวลาตื่นของตัวเอง (restEndHour + wakeDelayMinutes)
    for (const a of healthy) expect(leftAt.get(a.id), a.id).toBe(wakeDelayMinutes(a, A));
    const byHomeMinute = new Map();
    for (const a of healthy) { const key = `${a.homeId}@${leftAt.get(a.id)}`; byHomeMinute.set(key, (byHomeMinute.get(key) || 0) + 1); }
    expect(Math.max(...byHomeMinute.values())).toBeLessThanOrEqual(2);
    expect(new Set(healthy.map((a) => leftAt.get(a.id))).size).toBeGreaterThan(healthy.length / 3);
  });
});

describe('บ้านอัปเกรด (docs/ENGINE.md §18)', () => {
  const H = BUILDING_BLUEPRINTS.house;
  const rich = (k) => { k.resources.wood = 500; k.resources.stone = 500; k.resources.gold = 500; };
  const buildHouse = (world) => {
    const res = executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' });
    expect(res.ok, res.reason).toBe(true);
    return buildingById(world, res.data.buildingId);
  };

  it('บ้านมี 4 ระดับ | สร้างใหม่ = ระดับ 1 | อัปเกรด 1→4 เตียง/ราคาตรงตามระดับ | ระดับที่ต้องมีเทคต้องวิจัยก่อน | เกินระดับสูงสุดไม่ได้', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    expect(maxLevel('house')).toBe(H.levels.length);
    expect(H.levels.length).toBe(4);
    rich(k);
    const b = buildHouse(world);
    expect(b.type).toBe('house');
    expect(b.level).toBe(1);
    expect(bedsOfBuilding(b)).toBe(H.levels[0].beds);
    for (let level = 2; level <= H.levels.length; level++) {
      const tech = H.levels[level - 1].tech;
      if (tech) {
        k.techs = (k.techs || []).filter((t) => t !== tech);
        const blocked = executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' });
        expect(blocked.ok).toBe(false);
        expect(blocked.reason).toContain('ต้องวิจัย');
        expect(b.level).toBe(level - 1);
        k.techs = [...(k.techs || []), tech];
      }
      rich(k);
      const bedsBefore = bedsOf(world, 'K1');
      const cost = buildingCost(simulation.context(), 'K1', 'house', level);
      const before = { ...k.resources };
      const up = executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' });
      expect(up.ok, up.reason).toBe(true);
      expect(b.level).toBe(level);
      expect(buildingLevel(b)).toBe(level);
      expect(bedsOfBuilding(b)).toBe(H.levels[level - 1].beds);
      expect(bedsOf(world, 'K1') - bedsBefore).toBe(H.levels[level - 1].beds - H.levels[level - 2].beds);
      expect(k.beds).toBe(bedsOf(world, 'K1'));
      for (const [r, v] of Object.entries(cost)) expect(before[r] - k.resources[r], r).toBeCloseTo(v, 5);
      expect(up.message).toContain(`อัปเกรดบ้านเป็นระดับ ${level}`);
      expect(up.data).toMatchObject({ buildingId: b.id, fromLevel: level - 1, level });
    }
    const top = executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' });
    expect(top.ok).toBe(false);
    expect(top.reason).toContain('ระดับสูงสุด');
    expect(b.level).toBe(H.levels.length);
  });

  it('ของไม่พอ / บ้านของคนอื่น / อาคารที่ไม่มีระดับ / ไม่มีอาคารนี้ = ไม่ได้ | dryRun ไม่แตะ state และไม่ใช้ rng | สร้างชนิดเดิมไม่ได้แล้ว', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    rich(k);
    const b = buildHouse(world);
    k.resources.wood = 0; k.resources.stone = 0; k.resources.gold = 0;
    const poor = executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' });
    expect(poor.ok).toBe(false);
    expect(poor.reason).toContain('ไม่พอ');
    expect(b.level).toBe(1);
    expect(executeCommand('K2', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' }).reason).toContain('อาณาจักรตัวเอง');
    expect(executeCommand('K1', 'upgradeBuilding', { buildingId: townHallOf(world, 'K1').id }, { source: 'ai' }).reason).toContain('อัปเกรดไม่ได้');
    expect(executeCommand('K1', 'upgradeBuilding', { buildingId: 'bld_nope' }, { source: 'ai' }).ok).toBe(false);

    rich(k);
    const snap = snapshot(world);
    const rngBefore = JSON.stringify(simulation.rng.getState());
    const dry = canExecute('K1', 'upgradeBuilding', { buildingId: b.id });
    expect(dry.ok).toBe(true);
    expect(dry.data).toMatchObject({ level: 2, fromLevel: 1, beds: H.levels[1].beds, bedsGain: H.levels[1].beds - H.levels[0].beds });
    expect(snapshot(world)).toBe(snap);
    expect(JSON.stringify(simulation.rng.getState())).toBe(rngBefore);

    for (const legacy of ['hut', 'stone_house', 'mansion']) {
      const r = executeCommand('K1', 'build', { buildingType: legacy }, { source: 'ai' });
      expect(r.ok, legacy).toBe(false);
      expect(r.reason).toContain('สร้างใหม่ไม่ได้');
    }
  });

  it('อัปเกรดแล้วคนในบ้านเดิมไม่ถูกย้าย และบ้านรับคนเพิ่มตามเตียงใหม่ (จัดบ้านใหม่)', () => {
    const { world } = setup();
    const k = gameState.kingdoms.K1;
    rich(k);
    const b = buildHouse(world);
    const residentsBefore = world.agents.filter((a) => a.homeId === b.id).map((a) => a.id);
    executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' });
    for (const id of residentsBefore) expect(world.agents.find((a) => a.id === id).homeId).toBe(b.id);
    expect(world.agents.filter((a) => a.homeId === b.id).length).toBeLessThanOrEqual(bedsOfBuilding(b));
    expect(k.homeless).toBe(world.agents.filter((a) => a.kingdom === 'K1' && !a.homeId).length);
  });

  it('กำหนดผลได้แน่นอน: ลำดับสร้าง/อัปเกรดเดิม 2 รอบได้ state เดิมทุกไบต์', () => {
    const run = () => {
      const { sim, world } = setup({ seed: 4242 });
      const k = gameState.kingdoms.K1;
      k.techs = [...(k.techs || []), ...H.levels.map((l) => l.tech).filter(Boolean)];
      for (let i = 0; i < 3; i++) {
        rich(k);
        const b = buildHouse(world);
        for (let n = 0; n < i + 1; n++) { rich(k); executeCommand('K1', 'upgradeBuilding', { buildingId: b.id }, { source: 'ai' }); }
        sim.runMinutes(180);
      }
      return snapshot(world);
    };
    expect(run()).toBe(run());
  });
});
