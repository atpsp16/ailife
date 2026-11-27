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
import { _internal, activityOf, agentsSystem, agentsCommands, isRestTime, isRestTimeFor, isSheltered, quitMinuteOfDay, wakeDelayMinutes } from '@/game/sim/systems/agents';
import { constructionSystem, constructionCommands, freeBeds, listBuildSites, staffing } from '@/game/sim/systems/construction';
import { buildingCost, economySystem } from '@/game/sim/systems/economy';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { populationSystem, populationCommands, spawnCitizen } from '@/game/sim/systems/population';
import { healthSystem, healthCommands, damageAgent } from '@/game/sim/systems/health';
import { generateWorld } from '@/game/sim/world/generate';
import { bedsOf, bedsOfBuilding, borderTiles, buildingLevel, getTile, maxLevel, tileIsWalkable, townHallOf } from '@/game/sim/world/grid';
import { pickClaimTiles } from '@/game/sim/systems/territory';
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

  // indoors = พักในบ้านตัวเอง (isSheltered) หรืออยู่ในอาคารที่ทำงาน/โรงเรียน (task staff ที่ประตู) — §19
  const inside = (a) => isSheltered(a) || (a.task === 'staff' && a.gx === a.target?.gx && a.gy === a.target?.gy);

  it('กลางคืนคนที่พักในบ้านตัวเอง indoors = true, เช้าออกมาทำงาน indoors = false (ยกเว้นคนที่อยู่ในอาคารที่ทำงาน)', () => {
    const { sim, world } = setup({ seed: 97531 });
    sim.runMinutes(1440);
    runTo(sim, 23);
    for (const a of world.agents) expect(a.indoors, a.id).toBe(inside(a));
    const night = world.agents.filter((a) => a.indoors).length;
    expect(night).toBeGreaterThan(world.agents.length / 2);
    runTo(sim, 10);
    for (const a of world.agents) expect(a.indoors, a.id).toBe(inside(a));
    const working = world.agents.filter((a) => a.task !== 'rest' && a.task !== 'staff');
    expect(working.length).toBeGreaterThan(0);
    for (const a of working) expect(a.indoors, a.id).toBe(false);
    expect(world.agents.filter((a) => a.indoors).length).toBeLessThan(night);
  });

  it('ผลเกมไม่ขึ้นกับ indoors / activity: เปลี่ยนค่าทุกนาทีแล้วแฮชผลเกม (ไม่นับสองฟิลด์นี้) ยังเท่าเดิม', () => {
    const hash = (world) => crypto.createHash('sha256').update(JSON.stringify({ s: gameState, a: world.agents, g: world.grid, m: world.monsters, d: world.drops }, (key, value) => (key === 'indoors' || key === 'activity' ? undefined : value))).digest('hex');
    const runA = setup({ seed: 4242, mapSize: 28, n: 3 });
    runA.sim.runMinutes(2 * 1440);
    const a = hash(runA.world);
    const runB = setup({ seed: 4242, mapSize: 28, n: 3 });
    for (let m = 0; m < 2 * 1440; m++) {
      for (const ag of runB.world.agents) { ag.indoors = !ag.indoors; ag.activity = m % 2 ? 'flee' : 'work:farm'; }
      runB.sim.runMinutes(1);
    }
    expect(hash(runB.world)).toBe(a);
  });

  it('ไม่มีไฟล์ระบบเกมอ่าน activity (นอกจากตัวตั้งค่าใน agents.js / citizens.js, ป้าย/ตรวจเซฟ และ server ที่ส่งให้ client)', () => {
    const roots = ['game/sim', 'game/ai', 'game/commands', 'game/core', 'game/persistence', 'server'].map((p) => path.resolve(p));
    const offenders = [];
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(js|ts)$/.test(e.name) && /\.activity\b/.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(process.cwd(), p).split(path.sep).join('/'));
      }
    };
    roots.forEach(walk);
    // game/core/protocol.js = รายชื่อฟิลด์ที่ server ส่งให้ client (AGENT_FIELDS) เท่านั้น
    const allowed = ['game/sim/systems/agents.js', 'game/sim/world/citizens.js', 'game/core/protocol.js', 'server/net.ts'];
    // ป้ายภาษาไทย (game/ai/dialogue — ผู้ช่วย2) และตัวตรวจเซฟอ่านเพื่อแสดง/ตรวจรูปแบบเท่านั้น
    expect(offenders.filter((p) => !allowed.includes(p) && !p.startsWith('game/ai/dialogue/') && !p.startsWith('game/persistence/'))).toEqual([]);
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

// ---------------------------------------------------------------------------
// §19 รอบ "ผู้เล่นเล่นเอง": ชาวเมืองดูมีเหตุผล + build เลือกช่อง + ข้อมูลให้ UI
// ---------------------------------------------------------------------------
const toMinuteOfDay = (hh, mm = 0) => ((hh * 60 + mm - (gameState.minutes % 1440)) + 1440) % 1440 || 1440;
const plenty = (k) => { Object.assign(k.resources, { wood: 500, stone: 500, gold: 500, food: 300, herbs: 50 }); };

describe('ชาวเมือง §19: ทำงานในอาคาร / ทยอยเลิกงาน / จำจุดอันตราย / activity', () => {
  const ACTIVITY = /^(gather:[a-z_]+|work:[a-z_]+|carry:(food|wood|stone|gold|herbs|crystal)|home|sleep|school|guild|flee|idle|play)$/;

  it('ประชากรเริ่มต้น 7 คนต่อเมือง มีเตียงพอ ไม่มีคนไร้บ้าน ทุกระดับความยาก', () => {
    for (const difficulty of ['normal', 'rich', 'hard']) {
      const { world } = setup({ seed: 97531, difficulty });
      for (const kId of ids(3)) {
        const people = world.agents.filter((a) => a.kingdom === kId);
        expect(people.length, `${difficulty} ${kId}`).toBe(7);
        expect(bedsOf(world, kId)).toBeGreaterThanOrEqual(7);
        expect(people.filter((a) => !a.homeId).length, `${difficulty} ${kId} ไร้บ้าน`).toBe(0);
      }
    }
  });

  it('คนประจำอาคารอยู่ในอาคาร (indoors) ไม่ยืนซ้อนหน้าประตู | ครบกะเดินขนผลผลิตไปลานแล้วกลับเข้าอาคาร', () => {
    const { sim, world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    for (const type of ['farm', 'farm', 'lumber_camp']) { plenty(k); expect(executeCommand('K1', 'build', { buildingType: type }, { source: 'ai' }).ok).toBe(true); }
    sim.runMinutes(toMinuteOfDay(9));
    const carried = new Set();
    const backInside = new Set();
    const tripped = new Set();
    let insideStaff = 0;
    for (let m = 0; m < 8 * 60; m++) {
      sim.runMinutes(1);
      for (const a of world.agents) {
        if (a.task === 'staff') {
          expect(a.indoors, a.id).toBe(true);
          expect(a.activity, a.id).toMatch(/^(work:|school$)/);
          insideStaff++;
          if (tripped.has(a.id)) backInside.add(a.id);
        }
        if (a.task === 'toStore' && a.workplaceId && a.carryAmount === 0 && a.carrying) {
          carried.add(a.carrying);
          tripped.add(a.id);
          expect(a.activity).toMatch(/^carry:(food|wood)$/);
        }
      }
      // คนที่ตัววาดเห็นไม่มีใครยืนหน้าประตูอาคารที่ทำงาน (staff ทั้งหมดอยู่ข้างใน)
      expect(world.agents.filter((a) => a.task === 'staff' && !a.indoors).length).toBe(0);
    }
    expect(insideStaff).toBeGreaterThan(100);
    expect([...carried].sort()).toEqual(['berry', 'oak']);
    expect(backInside.size).toBeGreaterThan(0);
  });

  it('ของที่คนประจำอาคารขน (carryAmount 0) ส่งแล้วไม่บวกทรัพยากรซ้ำ | ของจากการเก็บจริงยังบวกตามเดิม', () => {
    setup({ seed: 97531 });
    const ctx = simulation.context();
    const k = gameState.kingdoms.K1;
    const agent = simulation.world.agents.find((a) => a.kingdom === 'K1');
    const food0 = k.resources.food;
    Object.assign(agent, { carrying: 'berry', carryAmount: 0 });
    _internal.deliver(ctx, agent);
    expect(k.resources.food).toBe(food0);
    expect(agent.carrying).toBeNull();
    Object.assign(agent, { carrying: 'berry', carryAmount: 1 });
    _internal.deliver(ctx, agent);
    expect(k.resources.food).toBeGreaterThan(food0);
  });

  it('เลิกงานทยอยช่วง 20–21 น. ตามคน: ไม่มีใครทำงานหลังเวลาเลิกของตัวเอง ไม่ทิ้งงานเก็บกลางคัน และคนบ้านเดียวกันไม่ออกเดินพร้อมกันเกิน 2 คน', () => {
    const { sim, world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    for (let i = 0; i < 4; i++) { plenty(k); executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' }); }
    sim.runMinutes(1440 + toMinuteOfDay(17));
    const quits = world.agents.map((a) => quitMinuteOfDay(a, A));
    for (const q of quits) {
      expect(q).toBeGreaterThanOrEqual(A.restStartHour * 60 - A.quitSpreadMinutes);
      expect(q).toBeLessThan(A.restStartHour * 60);
    }
    expect(new Set(quits).size).toBeGreaterThan(world.agents.length / 3);
    const prevTask = new Map(world.agents.map((a) => [a.id, a.task]));
    const homeStart = new Map();
    const problems = [];
    for (let m = 0; m < 5 * 60; m++) {
      sim.runMinutes(1);
      for (const a of world.agents) {
        const before = prevTask.get(a.id);
        const healthy = !a.isSick && !(a.injuredUntil > gameState.minutes);
        if (isRestTimeFor(a, gameState.minutes, A) && ['gather', 'toGather', 'staff', 'toStaff'].includes(a.task)) problems.push(`${a.id} ${a.task} หลังเลิกงาน`);
        // เก็บของจบได้ทางเดียว: เก็บเสร็จแล้วขนไปส่ง (หนีมอน = toStore ไม่ถือของ ก็นับว่าไม่ใช่ทิ้งเพราะเลิกงาน)
        if (healthy && before === 'gather' && a.task !== 'gather' && a.task !== 'toStore') problems.push(`${a.id} ทิ้งงาน gather → ${a.task}`);
        if (before !== 'toHome' && a.task === 'toHome' && a.homeId) {
          const k2 = `${a.homeId}@${gameState.minutes}`;
          homeStart.set(k2, (homeStart.get(k2) || 0) + 1);
        }
        prevTask.set(a.id, a.task);
      }
    }
    expect(problems).toEqual([]);
    expect(Math.max(0, ...homeStart.values())).toBeLessThanOrEqual(2);
  });

  it('หนีมอนแล้วจำจุดอันตราย: activity flee, agent.danger มีเวลาหมด และรอบถัดไปไม่เลือกแหล่งในระยะจุดนั้นจนกว่าจะหมดเวลา', () => {
    const { sim, world } = setup({ seed: 97531 });
    sim.runMinutes(toMinuteOfDay(9));
    let a = null;
    for (let m = 0; m < 240 && !a; m++) {
      sim.runMinutes(1);
      a = world.agents.find((x) => x.kingdom === 'K1' && x.task === 'gather' && !x.workplaceId && x.target?.objType !== 'fish') ?? null;
    }
    expect(a, 'มีคนกำลังเก็บของ').toBeTruthy();
    const mon = { id: 'mon_test', type: 'slime', name: 'สไลม์', gx: a.gx + 1, gy: a.gy, hp: 10, maxHp: 10 };
    world.monsters.push(mon);
    sim.runMinutes(1);
    expect(a.task).toBe('toStore');
    expect(a.target.flee).toBe(true);
    expect(a.activity).toBe('flee');
    expect(a.danger).toMatchObject({ gx: Math.round(mon.gx), gy: Math.round(mon.gy) });
    expect(a.danger.until).toBeGreaterThanOrEqual(gameState.minutes - 1 + A.dangerMemoryMinutes);
    expect(a.danger.until).toBeLessThanOrEqual(gameState.minutes + A.dangerMemoryMinutes);
    world.monsters.length = 0;
    const R = A.dangerMemoryRadius;
    const targets = [];
    for (let m = 0; m < 150; m++) {
      sim.runMinutes(1);
      if (a.task === 'toGather' && a.danger && gameState.minutes < a.danger.until) targets.push({ ...a.target });
    }
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) expect(Math.max(Math.abs(t.gx - a.danger.gx), Math.abs(t.gy - a.danger.gy)), `${t.gx},${t.gy}`).toBeGreaterThan(R);
  });

  it('ถือของยืนบนช่องส่งของอยู่แล้ว (ตกปลาจากลาน) → เดินไปส่งที่ประตูศาลากลาง/ช่องอื่น ไม่ส่งที่ช่องเดิม', () => {
    const { sim, world } = setup({ seed: 97531 });
    sim.runMinutes(toMinuteOfDay(9));
    const hall = townHallOf(world, 'K1');
    const a = world.agents.find((x) => x.kingdom === 'K1');
    const spot = [[2, 2], [-2, 2], [2, -2], [-2, -2]].map(([dx, dy]) => getTile(world, hall.gx + dx, hall.gy + dy)).find((t) => t?.reserved === 'plaza' && tileIsWalkable(t));
    expect(spot).toBeTruthy();
    Object.assign(a, { gx: spot.gx, gy: spot.gy, carrying: 'fish', carryAmount: 1, task: 'idle', target: null, path: [], waitUntil: 0 });
    sim.runMinutes(1);
    expect(a.task).toBe('toStore');
    expect(Math.abs(a.target.gx - spot.gx) + Math.abs(a.target.gy - spot.gy)).toBeGreaterThanOrEqual(2);
    expect(a.activity).toBe('carry:food');
  });

  it('เด็กไปโรงเรียนช่วงเวลาเรียนถ้าเมืองมีโรงเรียน (อยู่ในอาคาร activity school) นอกเวลาเรียนไม่อยู่โรงเรียน', () => {
    const { sim, world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    plenty(k);
    expect(executeCommand('K1', 'build', { buildingType: 'school' }, { source: 'ai' }).ok).toBe(true);
    const kids = world.agents.filter((a) => a.kingdom === 'K1').slice(0, 3);
    for (const kid of kids) { kid.age = 6; kid.workplaceId = null; }
    sim.runMinutes(toMinuteOfDay(10));
    sim.runMinutes(120);
    for (const kid of kids) {
      expect(kid.task, kid.id).toBe('staff');
      expect(kid.target.kind).toBe('school');
      expect(kid.indoors).toBe(true);
      expect(kid.activity).toBe('school');
    }
    sim.runMinutes(toMinuteOfDay(17));
    for (const kid of kids) expect(kid.activity, kid.id).not.toBe('school');
  });

  it('activity ทุกคนตรงรูปแบบรหัสและตรงกับสิ่งที่ทำ (เก็บของ = gather:<วัตถุ>, กลางคืนในบ้าน = sleep, ประจำอาคาร = work:<อาคาร>)', () => {
    const { sim, world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    plenty(k);
    executeCommand('K1', 'build', { buildingType: 'farm' }, { source: 'ai' });
    const seen = new Set();
    for (let m = 0; m < 2 * 1440; m += 7) {
      sim.runMinutes(7);
      const ctx = simulation.context();
      for (const a of world.agents) {
        expect(a.activity, `${a.id} ${a.task}`).toMatch(ACTIVITY);
        expect(a.activity).toBe(activityOf(ctx, a));
        if (a.task === 'gather') expect(a.activity).toBe(`gather:${a.target.objType}`);
        if (a.task === 'staff' && a.target?.kind === 'staff') expect(a.activity).toBe(`work:${buildingById(world, a.target.buildingId).type}`);
        if (a.task === 'rest' && a.homeId && (gameState.minutes % 1440) >= 22 * 60) expect(a.activity).toBe('sleep');
        seen.add(a.activity.split(':')[0]);
      }
    }
    for (const kind of ['gather', 'work', 'carry', 'home', 'sleep']) expect(seen.has(kind), kind).toBe(true);
  });
});

describe('build เลือกช่อง + ข้อมูลให้ UI (§19)', () => {
  it('build ส่งพิกัด: วางตรงช่องที่เลือก | dryRun ไม่แตะ state/rng ได้ประตู | ช่องผิดบอกเหตุผลของช่องก่อนเรื่องราคา | พิกัดผิดรูป | needsLand ไม่เปลี่ยน', () => {
    const { world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    plenty(k);
    const sites = listBuildSites(gameState, 'K1', 'house', world);
    expect(sites.length).toBeGreaterThan(3);
    const pick = sites[sites.length - 1];
    const before = snapshot(world);
    const rng0 = JSON.stringify(simulation.rng.getState());
    const dry = canExecute('K1', 'build', { buildingType: 'house', gx: pick.gx, gy: pick.gy });
    expect(dry.ok, dry.reason).toBe(true);
    expect(dry.data).toMatchObject({ gx: pick.gx, gy: pick.gy });
    expect(dry.data.door).toBeTruthy();
    expect(snapshot(world)).toBe(before);
    expect(JSON.stringify(simulation.rng.getState())).toBe(rng0);
    k.society = { ...(k.society ?? {}), needsLand: true };
    const res = executeCommand('K1', 'build', { buildingType: 'house', gx: pick.gx, gy: pick.gy }, { source: 'player' });
    expect(res.ok, res.reason).toBe(true);
    expect(getTile(world, pick.gx, pick.gy).building).toMatchObject({ type: 'house', kingdom: 'K1', level: 1 });
    expect(k.society.needsLand).toBe(true);
    expect(canExecute('K1', 'build', { buildingType: 'house', gx: pick.gx, gy: pick.gy }).reason).toMatch(/มีอาคาร/);
    // ไม่มีเงิน: ช่องผิด → เหตุผลของช่อง | ช่องถูก → เหตุผลเรื่องราคา
    Object.assign(k.resources, { wood: 0, stone: 0, gold: 0 });
    const hall = townHallOf(world, 'K1');
    expect(canExecute('K1', 'build', { buildingType: 'house', gx: hall.gx + 1, gy: hall.gy }).reason).toMatch(/ลาน/);
    const good = listBuildSites(gameState, 'K1', 'house', world)[0];
    expect(canExecute('K1', 'build', { buildingType: 'house', gx: good.gx, gy: good.gy }).reason).toMatch(/ไม่พอ/);
    for (const bad of [{ gx: 1.5, gy: 2 }, { gx: 'a', gy: 2 }, { gx: 3 }]) expect(canExecute('K1', 'build', { buildingType: 'house', ...bad }).reason).toMatch(/ตำแหน่ง/);
  });

  it('listBuildSites / freeBeds / staffing: รับ gameState หรือ ctx | ไม่แก้ state | ค่าตรงกับโลกจริง', () => {
    const { sim, world } = setup({ seed: 97531 });
    const k = gameState.kingdoms.K1;
    for (const type of ['farm', 'lumber_camp']) { plenty(k); executeCommand('K1', 'build', { buildingType: type }, { source: 'ai' }); }
    sim.runMinutes(3 * 60);
    const before = snapshot(world);
    const ctx = simulation.context();
    expect(listBuildSites(ctx, 'K1', 'house')).toEqual(listBuildSites(gameState, 'K1', 'house', world));
    expect(listBuildSites(gameState, 'K9', 'house', world)).toEqual([]);
    expect(listBuildSites(gameState, 'K1', 'townhall', world)).toEqual([]);
    const pop = world.agents.filter((a) => a.kingdom === 'K1').length;
    expect(freeBeds(gameState, 'K1', world)).toBe(Math.max(0, bedsOf(world, 'K1') - pop));
    expect(freeBeds(ctx, 'K1')).toBe(freeBeds(gameState, 'K1', world));
    const st = staffing(gameState, 'K1', world);
    expect(st.slots).toBe((BUILDING_BLUEPRINTS.farm.staff || 0) + (BUILDING_BLUEPRINTS.lumber_camp.staff || 0));
    expect(st.staffed).toBe(Math.min(st.slots, k.society.staffed));
    expect(st.staffed).toBe(world.agents.filter((a) => a.kingdom === 'K1' && a.workplaceId).length);
    expect(snapshot(world)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// §21 ชาวเมืองตอนสงคราม: อ่าน gameState.wars (ของผู้ช้วย6) — เทสต์ใส่ war เองตามสัญญา
// { id, attacker, defender, status, declaredAt, battleAt, allies, front, endedAt, result }
// ---------------------------------------------------------------------------
describe('ชาวเมืองตอนสงคราม (§21)', () => {
  const WA = A.war;
  const cheb = (a, b) => Math.max(Math.abs(Math.round(a.gx) - b.gx), Math.abs(Math.round(a.gy) - b.gy));
  const isFighterish = (a) => a.profession === 'police' || a.inGuild;

  /** K1 ผนวกแนวเข้าหา K2 จนติดชายแดน → front = ช่องชายแดนของ K2 ที่ใกล้ศาลากลาง K1 ที่สุด | ตำรวจฝั่งละ 3 คน | battleAt = +hours */
  function warSetup({ hours = 7, seed = 97531 } = {}) {
    const { sim, world } = setup({ seed });
    sim.runMinutes(toMinuteOfDay(9));
    const ctx = simulation.context();
    for (let n = 0; !borderTiles(world, 'K2', 'K1').length && n < 400;) {
      const tiles = pickClaimTiles(ctx, 'K1', 4, { toward: 'K2' });
      if (!tiles.length) break;
      for (const t of tiles) t.owner = 'K1';
      n += tiles.length;
    }
    const hall1 = townHallOf(world, 'K1');
    const md = (t) => Math.abs(t.gx - hall1.gx) + Math.abs(t.gy - hall1.gy);
    const front = borderTiles(world, 'K2', 'K1').sort((p, q) => md(p) - md(q) || p.gx - q.gx || p.gy - q.gy)[0];
    for (const kId of ['K1', 'K2']) {
      for (const a of world.agents.filter((x) => x.kingdom === kId && x.age >= S.age.adultAge).slice(0, 3)) {
        Object.assign(a, { profession: 'police', isSick: false, health: 100, injuredUntil: 0 });
      }
    }
    const war = {
      id: 'war_t1', attacker: 'K1', defender: 'K2', status: 'declared', declaredAt: gameState.minutes,
      battleAt: gameState.minutes + hours * 60, allies: { attacker: [], defender: [] }, front: { gx: front.gx, gy: front.gy },
    };
    gameState.wars = [war];
    return { sim, world, war, front: war.front };
  }
  const runTo = (sim, war, left) => sim.runMinutes(Math.max(0, war.battleAt - left - gameState.minutes));
  /** จำลอง territory ตัดสินผล (onHour) */
  const resolve = (war, status, won) => {
    const w = gameState.wars.find((x) => x.id === war.id);
    w.status = status;
    w.endedAt = gameState.minutes;
    if (won !== undefined) w.result = { won, gained: 3, loot: { gold: 0, food: 0 }, attack: 10, defense: 8 };
  };

  it('นับถอยหลัง: 6 ชม.เลี่ยงแนวรบ → 4 ชม.ตำรวจสองฝ่ายรวมพลฝั่งเขตตัวเอง → 2 ชม.ฝ่ายรับหลบภัย → ชม.สุดท้ายประจันหน้า', () => {
    const { sim, world, war, front } = warSetup();
    const fighters = world.agents.filter((a) => a.profession === 'police' && ['K1', 'K2'].includes(a.kingdom));
    expect(fighters.length).toBe(6);
    const hallIn = (kId) => cheb(townHallOf(world, kId), front) <= WA.avoidRadius;
    // ยังไม่ถึงช่วงเลี่ยง: ไม่มีพฤติกรรมพิเศษ
    runTo(sim, war, WA.avoidHours * 60 + 1);
    expect(world.agents.filter((a) => /^(muster|battle|shelter)$/.test(a.activity))).toEqual([]);
    // ช่วงเลี่ยงแนวรบ (6 → 4 ชม.): หลังนาทีแรกไม่มีพลเรือนเก็บของในแนวรบ (เมืองที่ศาลากลางอยู่นอกแนว)
    sim.runMinutes(2);
    let zoneGather = 0;
    while (war.battleAt - gameState.minutes > WA.musterHours * 60) {
      sim.runMinutes(1);
      for (const a of world.agents) {
        if (isFighterish(a) || hallIn(a.kingdom) || !['gather', 'toGather'].includes(a.task)) continue;
        if (cheb(a.target, front) <= WA.avoidRadius || cheb(a, front) <= WA.avoidRadius) zoneGather++;
      }
    }
    expect(zoneGather).toBe(0);
    // ช่วงรวมพล: ภายใน 1 ชม. ตำรวจทุกคนกำลังไป/ยืนรวมพลของสงครามนี้ (คนถือของไปส่งก่อน)
    sim.runMinutes(60);
    for (const a of fighters) {
      expect(['toMuster', 'muster'], `${a.id} ${a.task}`).toContain(a.task);
      expect(a.target.warId).toBe(war.id);
      expect(a.activity).toBe('muster');
    }
    // ช่วงหลบภัยของฝ่ายรับ + ชม.สุดท้าย
    runTo(sim, war, 30);
    const slots = { K1: new Set(), K2: new Set() };
    for (const a of fighters) {
      if (a.task !== 'muster') continue;
      const tile = getTile(world, Math.round(a.gx), Math.round(a.gy));
      expect(tile.owner, `${a.id} ยืนฝั่งเขตตัวเอง`).toBe(a.kingdom);
      expect(cheb(a, front)).toBeLessThanOrEqual(WA.musterSlotRadius * 2);
      slots[a.kingdom].add(`${a.gx},${a.gy}`);
      expect(a.activity).toBe('battle');
      expect(a.state).toBe('WORKING');
    }
    expect(fighters.filter((a) => a.task === 'muster').length, 'ไปถึงจุดรวมพลทันส่วนใหญ่').toBeGreaterThanOrEqual(4);
    for (const kId of ['K1', 'K2']) expect(slots[kId].size, `${kId} ยืนไม่ซ้อนกัน`).toBe(fighters.filter((a) => a.kingdom === kId && a.task === 'muster').length);
    // ฝ่ายรับ (K2) ที่ไม่ใช่ตำรวจ: ไม่มีใครออกไปทำงานนอกอาคาร ส่วนใหญ่อยู่บ้านหลบภัย (ป้าย shelter)
    const civ = world.agents.filter((a) => a.kingdom === 'K2' && !isFighterish(a));
    for (const a of civ) expect(['gather', 'toGather', 'toStaff', 'wander'], `${a.id}`).not.toContain(a.task);
    const sheltered = civ.filter((a) => (a.task === 'rest' || a.task === 'toHome') && a.target?.shelter);
    expect(sheltered.length).toBeGreaterThan(civ.length / 2);
    for (const a of sheltered) expect(a.activity).toBe('shelter');
    // ฝ่ายบุก (K1) พลเรือนยังทำงานตามปกติ
    expect(world.agents.filter((a) => a.kingdom === 'K1' && a.target?.shelter && a.task === 'rest').length).toBe(0);
    expect(world.agents.some((a) => a.kingdom === 'K1' && ['gather', 'toGather', 'staff'].includes(a.task))).toBe(true);
  });

  it('ฝ่ายบุกชนะ: อาคารฝ่ายรับรอบ front เสียหาย ≤ 2 หลัง (ไม่รวมศาลากลาง) → ทุกคนเลิกรวมพล/หลบภัย → ชาวเมืองซ่อมจนเสร็จ', () => {
    const { sim, world, war, front } = warSetup();
    runTo(sim, war, 0);
    const near = world.grid.flat().map((t) => t.building)
      .filter((b) => b && b.kingdom === 'K2' && b.type !== 'townhall' && Math.max(Math.abs(b.gx - front.gx), Math.abs(b.gy - front.gy)) <= WA.damageRadius);
    expect(near.length, 'ฉากทดสอบต้องมีอาคารฝ่ายรับใกล้ front').toBeGreaterThan(0);
    resolve(war, 'won', true);
    const logs0 = gameState.eventLogs.length;
    sim.runMinutes(1);
    const damaged = world.grid.flat().map((t) => t.building).filter((b) => b?.damage);
    expect(damaged.length).toBe(Math.min(WA.damageMaxBuildings, near.length));
    for (const b of damaged) {
      expect(b.kingdom).toBe('K2');
      expect(b.type).not.toBe('townhall');
      expect(b.damage).toEqual({ left: WA.repairMinutes, total: WA.repairMinutes });
    }
    expect(gameState.eventLogs.slice(logs0).some((e) => e.kingdomId === 'K2' && e.text.includes('เสียหายจากสงคราม'))).toBe(true);
    // ผลรบออกแล้ว: นาทีถัดไปไม่มีใครรวมพล | คนหลบภัยออกมาทำงานต่อ (กลางวัน)
    sim.runMinutes(1);
    expect(world.agents.filter((a) => ['toMuster', 'muster'].includes(a.task))).toEqual([]);
    sim.runMinutes(2);
    expect(world.agents.filter((a) => a.task === 'rest' && a.target?.shelter && !a.isSick && !(a.injuredUntil > gameState.minutes))).toEqual([]);
    // ซ่อม: มีคนซ่อม (ไม่เกินที่กำหนดต่อหลัง) จนเสร็จภายใน 2 วัน | ผลหลังรบทำครั้งเดียว (ไม่มีอาคารเสียหายเพิ่ม)
    const firstHit = new Set(damaged.map((b) => b.id));
    let sawRepair = false;
    for (let m = 0; m < 2 * 1440 && world.grid.flat().some((t) => t.building?.damage); m++) {
      sim.runMinutes(1);
      for (const t of world.grid.flat()) if (t.building?.damage) expect(firstHit.has(t.building.id)).toBe(true);
      const byBuilding = {};
      for (const a of world.agents) {
        if (a.task !== 'repair' && a.task !== 'toRepair') continue;
        sawRepair = true;
        expect(a.kingdom).toBe('K2');
        expect(a.activity).toBe(`repair:${a.target.buildingType}`);
        byBuilding[a.target.buildingId] = (byBuilding[a.target.buildingId] || 0) + 1;
      }
      for (const n of Object.values(byBuilding)) expect(n).toBeLessThanOrEqual(WA.repairersPerBuilding);
    }
    expect(sawRepair).toBe(true);
    expect(world.grid.flat().some((t) => t.building?.damage)).toBe(false);
    expect(gameState.eventLogs.filter((e) => e.kingdomId === 'K2' && /ซ่อม.+เสร็จแล้ว/.test(e.text)).length).toBe(damaged.length);
  }, 60_000);

  it('จ่ายคำขาด/ยกเลิก → เลิกรวมพลทันที ไม่มีความเสียหาย | ฝ่ายบุกแพ้ → ไม่มีความเสียหาย', () => {
    for (const [status, won] of [['paid'], ['cancelled'], ['lost', false]]) {
      const { sim, world, war } = warSetup();
      runTo(sim, war, 60);
      expect(world.agents.some((a) => a.task === 'muster' || a.task === 'toMuster'), status).toBe(true);
      resolve(war, status, won);
      sim.runMinutes(2);
      expect(world.agents.filter((a) => ['toMuster', 'muster'].includes(a.task)), status).toEqual([]);
      expect(world.grid.flat().some((t) => t.building?.damage), status).toBe(false);
      sim.runMinutes(5);
      expect(world.agents.filter((a) => a.task === 'rest' && a.target?.shelter && !a.isSick && !(a.injuredUntil > gameState.minutes)), status).toEqual([]);
    }
  });

  it('สงครามที่ยังไกล (เกิน avoidHours) / front null ไม่มีผลกับชาวเมืองเลย', () => {
    const run = (wars) => {
      const { sim, world } = warSetup();
      gameState.wars = wars(gameState.minutes);
      sim.runMinutes(1440);
      return JSON.stringify(world.agents);
    };
    const none = run(() => []);
    expect(run((now) => [{ id: 'war_far', attacker: 'K1', defender: 'K2', status: 'declared', declaredAt: now, battleAt: now + 3 * 1440, allies: { attacker: [], defender: [] }, front: { gx: 5, gy: 5 } }])).toBe(none);
    expect(run((now) => [{ id: 'war_nofront', attacker: 'K1', defender: 'K2', status: 'declared', declaredAt: now, battleAt: now + 120, allies: { attacker: [], defender: [] }, front: null }])).toBe(none);
  });

  it('พันธมิตรของทั้งสองฝ่ายส่งตำรวจไปรวมพลด้วย (ยืนฝั่งเขตของฝ่ายที่ช่วย)', () => {
    const { sim, world, war } = warSetup();
    war.allies.defender = ['K3'];
    for (const a of world.agents.filter((x) => x.kingdom === 'K3' && x.age >= S.age.adultAge).slice(0, 2)) Object.assign(a, { profession: 'police', isSick: false, health: 100, injuredUntil: 0 });
    runTo(sim, war, WA.musterHours * 60 - 30);
    const allies = world.agents.filter((a) => a.kingdom === 'K3' && a.profession === 'police');
    for (const a of allies) {
      expect(['toMuster', 'muster']).toContain(a.task);
      const dest = getTile(world, a.target.gx, a.target.gy);
      // ไปไม่ถึง (ไกลเกินงบค้นทาง) = ยืนรวมพลที่เมืองตัวเอง | ปกติไปยืนเขตฝ่ายรับ
      if (a.task === 'toMuster') expect(dest.owner).toBe('K2');
    }
  });

  it('determinism: เซฟ/โหลดกลางทางช่วงรวมพล / ประจันหน้า / ซ่อม ได้ state เท่ากันทุกไบต์', () => {
    const play = (saveAt) => {
      const { sim, world, war } = warSetup();
      const marks = [war.battleAt - 200, war.battleAt - 30, war.battleAt + 60, war.battleAt + 90];
      for (const at of marks) {
        sim.runMinutes(Math.max(0, at - gameState.minutes));
        if (at === war.battleAt + 60) resolve(war, 'won', true);
        if (saveAt) saveLoad(sim, world);
      }
      sim.runMinutes(30);
      return snapshot(world);
    };
    const a = play(false);
    expect(a).toContain('"damage"');
    expect(play(true)).toBe(a);
  }, 60_000);
});
