// ผู้ดูแล: ผู้ช่วย2 — เซฟ/โหลด v5–v6 (game/persistence/**, game/schemas/save.js)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gameState, setGameState, cloneDefaultState } from '@/game/core/state';
import { clearListeners, on } from '@/game/core/events';
import { MAP_SIZE } from '@/game/core/map';
import { pushAiLog, pushChat, pushEventLog } from '@/game/core/logs';
import { Simulation } from '@/game/sim/Simulation';
import { createKingdomObject, SAVE_VERSION } from '@/game/core/defaults';
import { LEGACY_HOUSE_LEVEL, migrateV5toV6, migrateV6toV7, migrateV7toV8 } from '@/game/persistence/migrate';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { THEME_BIOMES_LIVE } from '@/game/schemas/save';
import { BALANCE } from '@/game/config/balance';

/** ชื่อมอนสเตอร์ตามชนิดใน config (ผู้ช้วย5 เปลี่ยนชื่อตามธีมได้) */
const MONSTER_NAME = Object.fromEntries(BALANCE.guild.monsterTypes.map((m) => [m.type, m.name]));
import { QUEST_IDS } from '@/game/config/quests';
import {
  cleanupLegacyStorage, loadGameFromText, MAX_SAVE_BYTES, parseSaveText, saveFileName, serializeGame,
} from '@/game/persistence/save';

const THAI = /[฀-๿]/;

function makeGrid(size, fill = () => ({})) {
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const row = [];
    for (let gy = 0; gy < size; gy++) {
      row.push({ gx, gy, terrain: 'grass', biome: 'jungle', deco: 0.5, elevation: 0, hasWaterfall: false, object: null, building: null, owner: null, explored: true, reserved: null, ...fill(gx, gy) });
    }
    grid.push(row);
  }
  return grid;
}

function makeWorld(size = 24, ids = ['K1', 'K2', 'K3']) {
  const grid = makeGrid(size);
  ids.forEach((id, i) => {
    const t = grid[3 + i * 6][3 + i * 6];
    t.building = { id: `bld_${i + 1}`, type: 'townhall', kingdom: id, door: { gx: t.gx, gy: t.gy + 1 }, gx: t.gx, gy: t.gy };
    t.owner = id;
  });
  grid[1][1].object = { type: 'oak', amount: 40, maxAmount: 50 };
  grid[1][2].regrow = { type: 'berry', at: 5000 };
  grid[2][2].reserved = 'plaza';
  grid[0][5].terrain = 'mountain';
  grid[0][5].elevation = 24; // หน้าผาเท่า balance.world.map.cliffElevation
  grid[0][6].explored = false;
  const agents = ids.flatMap((id, i) => [0, 1].map((j) => ({
    id: `agent_${10 + i * 2 + j}`, name: `ชาวเมือง${i}${j}`, kingdom: id, gx: 3 + i * 6, gy: 4 + j, dir: 'SE', walkPhase: 0, state: 'IDLE',
    profession: 'villager', rank: 1, achProgress: 0, inGuild: false, isSick: false, carrying: null,
    skinTone: '#ffedd5', hairColor: '#78350f', casualColor: '#60a5fa', age: 25, homeId: 'bld_1', path: [{ gx: 1, gy: 2 }],
  })));
  const monsters = [{ id: 'mon_30', type: 'slime_blue', name: MONSTER_NAME.slime_blue, gx: 20, gy: 20, hp: 25, maxHp: 25, atk: 3, tier: 'small', hitFlash: 0, animOffset: 0 }];
  const drops = [{ id: 'drop_31', gx: 19, gy: 19, tier: 'small', anim: 0 }];
  return { grid, agents, monsters, drops, camera: { x: 5, y: 6, zoom: 1.2 }, animTime: 99 };
}

function baseState(size = 24) {
  const s = cloneDefaultState();
  s.mapSize = size;
  s.nextId = 40;
  s.rngState = 12345;
  return s;
}

const emptyWorld = () => ({ grid: [], agents: [], monsters: [], drops: [], camera: { x: 0, y: 0, zoom: 1 } });

/** ไฟล์เซฟที่ถูกต้องเป็น object (แก้ฟิลด์ในเทสต์ได้) */
function validFile() {
  setGameState(baseState());
  return JSON.parse(serializeGame({ world: makeWorld() }));
}

/** โลกที่ simWith ล่าสุดใช้ (เทสต์อ่านผลการโหลดจากตรงนี้) */
let loadedWorld = null;

function simWith(world, ...systems) {
  loadedWorld = world;
  const sim = new Simulation();
  sim.register(...systems);
  sim.attachWorld(world);
  return sim;
}

beforeEach(() => setGameState(baseState()));
afterEach(() => {
  clearListeners();
  vi.unstubAllGlobals();
});

describe('serializeGame / saveFileName', () => {
  it('เซฟเฉพาะ gameState + grid/agents/monsters/drops ไม่มีข้อมูลกล้องและไม่มี apiKey', () => {
    gameState.kingdoms.K1.apiKey = 'sk-secret-123';
    const text = serializeGame({ world: makeWorld() });
    const obj = JSON.parse(text);
    expect(obj.version).toBe(SAVE_VERSION);
    expect(Object.keys(obj.world).sort()).toEqual(['agents', 'drops', 'grid', 'monsters']);
    expect(text).not.toContain('sk-secret-123');
    expect(text).not.toContain('camera');
    expect(text).not.toContain('animTime');
  });

  it('ไม่มีโลกให้เซฟ → throw ข้อความไทย', () => {
    expect(() => serializeGame({ world: null })).toThrow(THAI);
  });

  it('ชื่อไฟล์ปลอดภัยแม้ seed มีอักขระแปลก', () => {
    expect(saveFileName({ seed: 333913434, minutes: 1440 * 2 + 10 })).toBe('ailife_seed-333913434_day-3.json');
    expect(saveFileName({ seed: '../evil seed/<x>', minutes: 0 })).toBe('ailife_seed-evilseedx_day-1.json');
  });
});

describe('loadGameFromText: เซฟเวอร์ชันปัจจุบัน', () => {
  it('เซฟแล้วโหลดได้ข้อมูลเดิมทุกอย่าง (รวมบันทึก ประวัติ rngState nextId และฟิลด์ภายในของชาวเมือง)', () => {
    pushEventLog('สร้างกระท่อม', 'K1');
    // กล่องภายในของระบบ (เช่น ค่าจ้างมืออาชีพของผู้ช้วย5) ต้องอยู่รอดทั้งก้อน
    gameState.kingdoms.K1.econ = { wages: { due: 1.5, paid: 1, ratio: 0.67, workers: 3, unpaidDays: 2 } };
    // คิวข้อเสนอ (diplo.inbox) และแชทของผู้เล่น (ENGINE.md §17)
    const inbox = [{ id: 'offer_7', type: 'trade', from: 'K1', terms: { give: { resource: 'wood', amount: 20 }, get: { resource: 'food', amount: 10 } }, createdAt: 400, expiresAt: 1120 }];
    gameState.kingdoms.K2.diplo = { inbox };
    gameState.aiChatLogs.unshift({ day: 1.3, minutes: 420, id: 'c420_K1_9', kingdomId: 'K1', sender: 'Aurora', color: '#3b82f6', message: 'สวัสดี Solis', intent: 'player', replyTo: null, fromPlayer: true, author: 'ผู้เล่นหนึ่ง', to: 'K2' });
    pushAiLog({ kingdomId: 'K2', thought: 'คิด', action: 'สร้างฟาร์ม' });
    pushChat({ kingdomId: 'K3', message: 'สวัสดี', intent: 'greet' });
    gameState.history.push({ day: 1, kingdoms: { K1: { food: 40, pop: 5 } } });
    const text = serializeGame({ world: makeWorld() });

    const world2 = emptyWorld();
    const res = loadGameFromText(text, { sim: simWith(world2) });
    expect(res).toMatchObject({ ok: true, fromVersion: SAVE_VERSION });
    expect(res.message).toMatch(THAI);
    expect(JSON.parse(serializeGame({ world: world2 }))).toEqual(JSON.parse(text));
    // บันทึกแยกต่ออาณาจักร (pushEventLog ที่มี kingdomId เก็บลง kingdomLogs ด้วย) อยู่รอดหลังโหลด
    expect(gameState.kingdomLogs.K1[0]).toMatchObject({ text: 'สร้างกระท่อม', kingdomId: 'K1' });
    expect(gameState.kingdoms.K1.econ.wages).toEqual({ due: 1.5, paid: 1, ratio: 0.67, workers: 3, unpaidDays: 2 });
    expect(gameState.kingdoms.K2.diplo.inbox).toEqual(inbox);
    expect(gameState.aiChatLogs.find((c) => c.fromPlayer)).toMatchObject({ intent: 'player', fromPlayer: true, author: 'ผู้เล่นหนึ่ง', to: 'K2' });
    expect(world2.camera).toEqual({ x: 0, y: 0, zoom: 1 }); // ข้อมูลกล้องของโลกปลายทางไม่ถูกแตะ
    expect(world2.buildingsVersion).toBe(1); // cache อาคารของระบบอื่นต้องสร้างใหม่
    expect(world2.grid[0][5].elevation).toBe(24);
    expect(MAP_SIZE).toBe(24);
  });

  it('ไฟล์ผิดรูปแบบ → ok:false ข้อความไทย และไม่แตะเกมเดิมเลย', () => {
    const file = validFile();
    const before = gameState;
    const world = makeWorld();
    const snapshot = JSON.stringify(world);
    let resets = 0;
    on('world:reset', () => resets++);
    const sim = simWith(world, { id: 'spy', onReset: () => resets++ });

    const bad = {
      notJson: '{oops',
      empty: '   ',
      array: '[]',
      newer: JSON.stringify({ ...file, version: SAVE_VERSION + 1 }),
      noWorld: JSON.stringify({ version: 5, gameState: file.gameState }),
      notSquare: JSON.stringify({ ...file, world: { ...file.world, grid: file.world.grid.map((r, i) => (i === 3 ? r.slice(1) : r)) } }),
      tooSmall: JSON.stringify({ ...file, world: { ...file.world, grid: makeGrid(10) } }),
      tooBig: JSON.stringify({ ...file, world: { ...file.world, grid: makeGrid(81) } }),
      badKingdomId: JSON.stringify({ ...file, gameState: { ...file.gameState, kingdoms: { K1: {}, K9: {} } } }),
      oneKingdom: JSON.stringify({ ...file, gameState: { ...file.gameState, kingdoms: { K1: {} } } }),
      noKingdoms: JSON.stringify({ ...file, gameState: { ...file.gameState, kingdoms: [] } }),
      mostlyBrokenTiles: JSON.stringify({ ...file, world: { ...file.world, grid: file.world.grid.map((r, gx) => r.map((t) => (gx < 6 ? 7 : t))) } }),
      notSave: JSON.stringify({ hello: 'world' }),
    };
    for (const [name, text] of Object.entries(bad)) {
      const res = loadGameFromText(text, { sim });
      expect(res.ok, name).toBe(false);
      expect(res.reason, name).toMatch(THAI);
    }
    expect(loadGameFromText('x'.repeat(MAX_SAVE_BYTES + 1), { sim }).reason).toMatch(THAI);
    expect(gameState).toBe(before);
    expect(JSON.stringify(world)).toBe(snapshot);
    expect(resets).toBe(0);
  });

  it('QA ข้อ 5: เมืองที่มีแค่ชื่อถูกเติมค่าที่ขาดด้วยค่าตั้งต้น เกมจึงไม่ค้าง', () => {
    const file = validFile();
    file.gameState.kingdoms = { K1: { name: 'minimal' }, K2: 'ไม่ใช่ object' };
    file.gameState.relations = {};
    const res = loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) });
    expect(res.ok).toBe(true);
    const { K1, K2 } = gameState.kingdoms;
    expect(K1.name).toBe('minimal');
    expect(K1.resources).toEqual(createKingdomObject('K1').resources); // ค่าตั้งต้นจาก core/defaults (ผู้ช้วย5 ปรับตัวเลขได้)
    expect(K1.rates.food).toBe(0);
    expect(K1.ai).toMatchObject({ enabled: true, manualPolicy: false });
    expect(K2.name).toBe('Solis');
    expect(K2.personality).toBe('republic');
    expect(gameState.relations).toEqual({ 'K1-K2': 0 });
    expect(gameState.activeKingdom).toBe('K1');
  });

  it('QA ผู้ช่วย3 ข้อ 6: mapSize ในไฟล์ไม่ตรงกับกริด → ใช้ขนาดกริดจริงและบอกในข้อความ', () => {
    const file = validFile();
    file.gameState.mapSize = 48;
    const res = loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) });
    expect(res.ok).toBe(true);
    expect(gameState.mapSize).toBe(24);
    expect(MAP_SIZE).toBe(24);
    expect(res.message).toContain('ไม่ตรง');
  });

  it('ทำความสะอาดค่าที่ผิด/อันตรายรายฟิลด์', () => {
    const file = validFile();
    const gs = file.gameState;
    Object.assign(gs.kingdoms.K1, {
      name: `<img src=x onerror=alert(1)>‮abc${'ก'.repeat(60)}`,
      hex: 'red;background:url(javascript:alert(1))',
      tax: 12.7, happiness: 150, unrest: -3,
      resources: { food: -5, wood: 'abc', stone: 1e9, gold: 7, herbs: null },
      techs: ['agriculture', 'hack', 'agriculture'],
      rationKey: 'lavish',
      ai: { enabled: 'yes', nextThinkAt: 'soon', memory: [1], custom: 7 },
    });
    gs.kingdoms.K2.tax = 99;
    // ฟิลด์ v7 (§19) ที่ผิด
    const goodAdvice = { id: 'adv_1', key: 'build:farm', command: 'build', params: { buildingType: 'farm' }, title: 'สร้างแปลงเกษตร‮', reason: 'อาหารเหลือน้อย', cost: { wood: 20, gold: -5, mana: 3 }, createdAt: 400, expiresAt: 1840, extra: 'x' };
    gs.kingdoms.K2.ai = {
      mode: 'god', enabled: false, manual: { tax: 'yes', ration: true }, playerMode: 'auto', nextThinkAt: 5,
      memory: { recent: [1], advice: [goodAdvice, { id: 'adv_2', command: 'rm -rf', title: 'x', expiresAt: 1 }, { ...goodAdvice }, 'bad', { ...goodAdvice, id: 'adv_3', waitingFor: { wood: -1, mana: 4 }, etaHours: 5 }, { ...goodAdvice, id: 'adv_4', waitingFor: { stone: 2.2 }, etaHours: 3.5 }, { ...goodAdvice, id: 'adv_5' }] },
    };
    gs.kingdoms.K2.quest = { active: 'nope', done: ['first_house', 'zzz', 'first_house'], base: { houses: -3, tiles: 'x' }, streak: { economy: 2.6, 'BAD KEY': 1 }, progress: { cur: 'x', max: 1 } };
    gs.kingdoms.K3.quest = 'broken';
    gs.playerKingdom = 'K9';
    gs.victory = { kingdomId: 'K9', kind: 'economy', day: 3 };
    Object.assign(gs.kingdoms.K3, { rationKey: 'generous', ration: 'ฟุ่มเฟือย, คนละ 2 อาหาร' }); // ป้ายเก่า → ป้ายใหม่
    gs.relations = { 'K2-K1': 500, 'K1-K3': 'x', 'K1-K9': 3 };
    gs.activeKingdom = 'K4';
    gs.speed = 3;
    gs.eventLogs = [...Array.from({ length: 100 }, (_, i) => ({ day: 1, text: `e${i}` })), { day: 1 }];
    gs.kingdomLogs = {
      K1: [{ day: 1 }, ...Array.from({ length: 50 }, (_, i) => ({ day: 1, text: `k${i}`, kingdomId: 'K2' }))],
      K2: 'ไม่ใช่ array',
      K9: [{ day: 1, text: 'อาณาจักรที่ไม่มีอยู่' }],
    };
    gs.aiChatLogs = [
      { day: 1, sender: 'x', message: 'hi', color: 'javascript:alert(1)', intent: '<b>' },
      { day: 1, sender: 'x', message: 'จากผู้เล่น', intent: 'player', fromPlayer: 'yes', author: `ผู้เล่น‮${'ก'.repeat(150)}`, to: 'K9' },
    ];

    const w = file.world;
    w.grid[5][5].building = { id: 'bld_x', type: 'evil_tower', kingdom: 'K1' };
    w.grid[6][6].building = { id: 'bld_y', type: 'house', kingdom: 'K5', door: { gx: 999, gy: 0 } };
    w.grid[7][7].owner = 'K5';
    w.grid[8][8].building = { type: 'house', kingdom: 'K2', door: { gx: -1, gy: 3 } };
    w.agents.push(
      { id: 'agent_11', name: 'ซ้ำ', kingdom: 'K1', gx: 1, gy: 1, activity: '<script>' },
      { id: 'agent_12', name: 'คนตัดไม้', kingdom: 'K1', gx: 1, gy: 2, activity: 'gather:oak', danger: { gx: 3, gy: 3, until: 900 } },
      { id: '<b>bad</b>', name: 'x', kingdom: 'K1', gx: 999, gy: -5, dir: 'UP', skinTone: 'red;x', profession: 'wizard', rank: 9 },
      { id: 'agent_900', name: 'ไม่มีเมือง', kingdom: 'K9', gx: 1, gy: 1 },
      { id: 'agent_901', name: 'ไม่มีตำแหน่ง', kingdom: 'K1' },
    );
    w.monsters.push({ id: 'mon_31', type: 'x', gx: 2, gy: 2, hp: 500, maxHp: 10 });

    const res = loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) });
    expect(res.ok).toBe(true);
    const k1 = gameState.kingdoms.K1;
    expect(k1.name).not.toContain('‮');
    expect([...k1.name].length).toBeLessThanOrEqual(40);
    expect(k1.hex).toBe('#3b82f6');
    expect(k1).toMatchObject({ tax: 13, happiness: 100, unrest: 0, rationKey: 'frugal' });
    expect(k1.resources).toEqual({ food: 0, wood: 45, stone: 1e9, gold: 7, herbs: 5 });
    expect(k1.techs).toEqual(['agriculture']);
    // ไม่มี mode + enabled ไม่ใช่ boolean → ค่าตั้งต้น (auto) | ฟิลด์ภายในอื่นของ AI ส่งต่อ
    expect(k1.ai).toEqual({ mode: 'auto', enabled: true, manualPolicy: false, manual: { tax: false, ration: false, labor: false, hunt: false }, nextThinkAt: 0, memory: {}, custom: 7 });
    const ai2 = gameState.kingdoms.K2.ai;
    // mode ผิด → ดูจาก enabled (false = off) | manual ที่ไม่ใช่ boolean → false | playerMode 'auto' ไม่ใช่โหมดของผู้เล่น → ตัด
    expect(ai2).toMatchObject({ mode: 'off', enabled: false, manual: { tax: false, ration: true, labor: false, hunt: false }, nextThinkAt: 5 });
    expect(ai2).not.toHaveProperty('playerMode');
    expect(ai2.memory.recent).toEqual([1]);
    expect(ai2.memory.advice.map((a) => a.id)).toEqual(['adv_1', 'adv_3', 'adv_4']); // ผิดรูปแบบ/id ซ้ำตัดทิ้ง เก็บไม่เกิน 3
    expect(ai2.memory.advice[1]).not.toHaveProperty('waitingFor'); // ของที่ขาดผิดรูปแบบทั้งหมด → ตัดทั้งคู่
    expect(ai2.memory.advice[1]).not.toHaveProperty('etaHours');
    expect(ai2.memory.advice[2]).toMatchObject({ waitingFor: { stone: 3 }, etaHours: 4 }); // ปัดขึ้นเป็นจำนวนเต็ม
    expect(ai2.memory.advice[0]).toEqual({ id: 'adv_1', key: 'build:farm', command: 'build', params: { buildingType: 'farm' }, title: 'สร้างแปลงเกษตร', reason: 'อาหารเหลือน้อย', cost: { wood: 20 }, createdAt: 400, expiresAt: 1840 });
    expect(gameState.kingdoms.K2.quest).toEqual({ active: 'food_source', done: ['first_house'], base: { houses: 0, tiles: 0, upgraded: 0, acts: 0 }, streak: { economy: 3 } });
    expect(gameState.kingdoms.K3.quest).toBeNull();
    expect(gameState.kingdoms.K1).not.toHaveProperty('quest');
    expect(gameState.playerKingdom).toBe('K1');
    expect(gameState.victory).toBeNull();
    expect(gameState.kingdoms.K2.tax).toBe(30);
    expect(gameState.kingdoms.K3).toMatchObject({ rationKey: 'generous', ration: 'อิ่มหนำ (คนละ 2 หน่วย/วัน)' });
    expect(gameState.relations).toEqual({ 'K1-K2': 100, 'K1-K3': 0, 'K2-K3': 0 });
    expect(gameState.activeKingdom).toBe('K1');
    expect(gameState.speed).toBe(1);
    expect(gameState.eventLogs).toHaveLength(60);
    expect(Object.keys(gameState.kingdomLogs)).toEqual(['K1']);
    expect(gameState.kingdomLogs.K1).toHaveLength(40);
    expect(gameState.kingdomLogs.K1[0]).toMatchObject({ text: 'k0', kingdomId: 'K1' });
    expect(gameState.kingdomLogs.K1.every((e) => e.kingdomId === 'K1')).toBe(true);
    expect(gameState.aiChatLogs[0]).toMatchObject({ color: '#94a3b8', intent: 'chat' });
    const playerChat = gameState.aiChatLogs[1];
    expect(playerChat).not.toHaveProperty('fromPlayer'); // ไม่ใช่ boolean → ตัดทิ้ง
    expect(playerChat).not.toHaveProperty('to'); // อาณาจักรที่ไม่มีอยู่ → ตัดทิ้ง
    expect(playerChat.author).not.toContain('‮');
    expect([...playerChat.author].length).toBeLessThanOrEqual(100);

    const grid = loadedWorld.grid;
    expect(grid[5][5].building).toBeNull();
    expect(grid[6][6].building).toBeNull();
    expect(grid[7][7].owner).toBeNull();
    expect(grid[8][8].building).toMatchObject({ door: null, gx: 8, gy: 8 }); // ประตูผิด → null ให้ระบบโลกหาใหม่

    const agents = loadedWorld.agents;
    const ids = [...agents.map((a) => a.id), ...loadedWorld.monsters.map((m) => m.id), ...grid.flat().filter((t) => t.building).map((t) => t.building.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(agents.find((a) => a.name === 'ไม่มีเมือง')).toBeUndefined();
    expect(agents.find((a) => a.name === 'ไม่มีตำแหน่ง')).toBeUndefined();
    const weird = agents.find((a) => a.name === 'x');
    expect(weird).toMatchObject({ gx: 23, gy: 0, dir: 'SE', skinTone: '#ffedd5', profession: 'villager', rank: 3 });
    expect(weird.id).toMatch(/^agent_\d+$/);
    expect(weird).not.toHaveProperty('activity'); // ไม่มีในไฟล์ → ไม่ใส่ (ระบบตั้งให้)
    expect(agents.find((a) => a.name === 'ซ้ำ').activity).toBe('idle'); // รหัสผิดรูปแบบ → idle
    expect(agents.find((a) => a.name === 'คนตัดไม้')).toMatchObject({ activity: 'gather:oak', danger: { gx: 3, gy: 3, until: 900 } }); // danger ส่งต่อ (ฟิลด์ภายในของผู้ช่วย3)
    for (const id of ids) {
      const n = Number(/_(\d+)$/.exec(id)?.[1] ?? 0);
      expect(gameState.nextId).toBeGreaterThan(n);
    }
    expect(loadedWorld.monsters.find((m) => m.id === 'mon_31').hp).toBe(10);
    expect(res.message).toContain('ตัดข้อมูลที่เสียหาย');
  });

  it('owner (เจ้าของโหมดออนไลน์) อยู่รอดหลังเซฟ/โหลด และค่าผิดรูปแบบกลายเป็น null', () => {
    gameState.kingdoms.K1.owner = { userId: 'user_abc123', name: 'ผู้เล่นหนึ่ง' };
    gameState.kingdoms.K2.owner = { userId: 42, name: 'x' };
    gameState.kingdoms.K3.owner = { userId: 'u'.repeat(150), name: `ชื่อ‮ยาว${'ก'.repeat(150)}` };
    const res = loadGameFromText(serializeGame({ world: makeWorld() }), { sim: simWith(emptyWorld()) });
    expect(res.ok).toBe(true);
    expect(gameState.kingdoms.K1.owner).toEqual({ userId: 'user_abc123', name: 'ผู้เล่นหนึ่ง' });
    expect(gameState.kingdoms.K2.owner).toBeNull();
    const o3 = gameState.kingdoms.K3.owner;
    expect(o3.userId).toHaveLength(100);
    expect([...o3.name].length).toBeLessThanOrEqual(100);
    expect(o3.name).not.toContain('‮');
  });

  it('กัน prototype pollution จากคีย์ __proto__ ในไฟล์', () => {
    const text = serializeGame({ world: makeWorld() })
      .replace('"econ":{}', '"econ":{"__proto__":{"polluted":"yes"}}')
      .replace('"homeId":"bld_1"', '"homeId":"bld_1","__proto__":{"pollutedAgent":1}');
    expect(text).toContain('__proto__');
    const res = loadGameFromText(text, { sim: simWith(emptyWorld()) });
    expect(res.ok).toBe(true);
    expect({}.polluted).toBeUndefined();
    expect(gameState.kingdoms.K1.econ.polluted).toBeUndefined();
    expect(loadedWorld.agents[0].pollutedAgent).toBeUndefined();
  });
});

describe('loadGameFromText: ลำดับการสลับ state และการคืนเกมเดิม', () => {
  it('สลับ state ครบก่อน → simulation.reset() → emit world:reset', () => {
    const file = validFile();
    file.gameState.seed = 'loaded-seed';
    const order = [];
    const world = emptyWorld();
    const sim = simWith(world, { id: 'spy', onReset: (ctx) => order.push(['reset', ctx.state.seed, ctx.world.grid.length]) });
    on('world:reset', (p) => order.push(['event', gameState.seed, p.source]));
    expect(loadGameFromText(JSON.stringify(file), { sim }).ok).toBe(true);
    expect(order).toEqual([['reset', 'loaded-seed', 24], ['event', 'loaded-seed', 'load']]);
  });

  it('ถ้าระบบรับ state ใหม่ไม่ได้ (onReset throw) คืนเกมเดิมทั้งชุด', () => {
    const file = validFile();
    file.gameState.seed = 'poison';
    file.world.grid = makeGrid(30);
    const before = gameState;
    const world = makeWorld();
    const oldGrid = world.grid;
    const oldAgents = world.agents;
    let events = 0;
    on('world:reset', () => events++);
    const sim = simWith(world, { id: 'picky', onReset: (ctx) => { if (ctx.state.seed === 'poison') throw new Error('boom'); } });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = loadGameFromText(JSON.stringify(file), { sim });
    spy.mockRestore();
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(THAI);
    expect(gameState).toBe(before);
    expect(world.grid).toBe(oldGrid);
    expect(world.agents).toBe(oldAgents);
    expect(MAP_SIZE).toBe(24);
    expect(events).toBe(0);
  });

  it('เกมยังไม่ attach โลก → ok:false', () => {
    expect(loadGameFromText('{}', { sim: new Simulation() }).ok).toBe(false);
  });
});

describe('determinism', () => {
  it('เดินต่อหลังเซฟ/โหลดได้ผลเท่ากับเดินรวดเดียว', () => {
    const toy = {
      id: 'toy',
      onTick(ctx) {
        const k = ctx.state.kingdoms.K1;
        k.resources.food += ctx.rng.float(-1, 1);
        const a = ctx.world.agents[0];
        a.gx = Math.min(23, Math.max(0, a.gx + ctx.rng.float(-0.5, 0.5)));
        if (ctx.rng.chance(0.01)) ctx.state.nextId += 1;
      },
    };
    setGameState(baseState());
    const worldA = makeWorld();
    const simA = simWith(worldA, toy);
    simA.reset();
    simA.runMinutes(300);
    const mid = serializeGame({ world: worldA });
    simA.runMinutes(300);
    const finalA = serializeGame({ world: worldA });

    const worldB = emptyWorld();
    const simB = simWith(worldB, toy);
    expect(loadGameFromText(mid, { sim: simB }).ok).toBe(true);
    simB.runMinutes(300);
    expect(JSON.parse(serializeGame({ world: worldB }))).toEqual(JSON.parse(finalA));
  });
});

describe('ไฟล์ v4 (เกมเดิม/ยุค LLM)', () => {
  function v4File() {
    const grid = makeGrid(24, () => ({ owner: null }));
    for (const row of grid) for (const t of row) { delete t.explored; delete t.reserved; }
    grid[4][4].building = { type: 'townhall', kingdom: 'K1', cfg: { color: '#3b82f6' } };
    grid[12][12].building = { type: 'mansion', kingdom: 'K1', cfg: {} };
    grid[4][4].owner = 'K1';
    grid[4][5].terrain = 'water';
    grid[10][10].object = { type: 'oak', amount: 50 };
    return {
      gameState: {
        seed: 'old-seed', mapSize: 24, day: 3.5, minutes: 390 + 2.5 * 1440, speed: 2, activeKingdom: 'K2',
        overlays: { territory: true, grid: false, fog: false, sfx: true },
        telemetry: { requests: 9, tokensIn: 1000, tokensOut: 200 },
        relations: { 'K1-K2': 10 },
        kingdoms: {
          K1: { name: 'fiz', provider: 'godofapi', model: 'tp/glm', apiKey: 'sk-old', usedRealLLM: true, lastSourceLabel: '✅ LLM', statusText: '✅ LLM จริง', tax: 15, rationKey: 'normal', ration: 'ปกติ, คนละ 1.5 อาหาร', resources: { food: 70, wood: 12, stone: 3, gold: 9, herbs: 1 }, techs: ['masonry'], crystals: { small: 2, medium: 0, rare: 1 }, pop: 7, beds: 4 },
          K2: { name: 'Claude', provider: 'groq', model: 'qwen', apiKey: '' },
        },
        aiLogs: [{ day: '2.0', kingdom: 'fiz', model: 'GodOfAPI • tp/glm', thought: 'คิดแบบเก่า', action: 'สร้าง 🏠 กระท่อมไม้' }],
        aiChatLogs: [{ day: '1.0', sender: 'fiz', model: 'qwen2.5:7b', sourceBadge: '✅ LLM จริง', color: '#3b82f6', message: 'อรุณสวัสดิ์' }],
        eventLogs: [{ day: '2.0', text: 'เหตุการณ์เก่า' }],
      },
      grid,
      agents: [
        { id: 1700000000123, name: 'ต้นกล้า', kingdom: 'K1', gx: 5.5, gy: 6, dir: 'SW', job: 'forager', profession: 'chef', rank: 2, targetX: 3, state: 'MOVING' },
        { id: 1700000000123, name: 'ใบเตย', kingdom: 'K2', gx: 7, gy: 7 },
      ],
      monsters: [{ type: 'mushroom', name: 'ภูตเห็ดจิ๋ว', hp: 35, maxHp: 35, atk: 4, tier: 'small', gx: 10, gy: 11 }],
      drops: [{ gx: 1, gy: 1, tier: 'rare', anim: 0.3 }],
      history: [{ day: 1, food: 40 }],
    };
  }

  it('แปลงเป็นเวอร์ชันปัจจุบันได้ (v4 → v5 → v6) ตัด LLM/key ทิ้ง ออก id ใหม่ และบอกในข้อความ', () => {
    const world = emptyWorld();
    const res = loadGameFromText(JSON.stringify(v4File()), { sim: simWith(world) });
    expect(res).toMatchObject({ ok: true, fromVersion: 4 });
    expect(res.message).toContain('v4');

    expect(gameState).toMatchObject({ version: SAVE_VERSION, seed: 'old-seed', mapSize: 24, minutes: 390 + 2.5 * 1440, speed: 2, activeKingdom: 'K2', history: [] });
    expect(gameState.overlays.grid).toBe(false);
    expect(gameState.telemetry).toBeUndefined();
    const k1 = gameState.kingdoms.K1;
    for (const f of ['provider', 'model', 'apiKey', 'usedRealLLM', 'lastSourceLabel']) expect(k1).not.toHaveProperty(f);
    expect(k1).toMatchObject({ name: 'fiz', personality: 'monarchy', statusText: 'พร้อม', tax: 15, rationKey: 'normal', techs: ['masonry'], crystals: { small: 2, medium: 0, rare: 1 } });
    expect(k1.resources).toEqual({ food: 70, wood: 12, stone: 3, gold: 9, herbs: 1 });
    expect(gameState.kingdoms.K2.personality).toBe('republic');
    expect(gameState.relations).toEqual({ 'K1-K2': 10 });
    expect(serializeGame({ world })).not.toContain('sk-old');

    const th = world.grid[4][4];
    expect(th.building).toMatchObject({ type: 'townhall', kingdom: 'K1', door: { gx: 5, gy: 4 }, gx: 4, gy: 4 });
    expect(th.building.id).toMatch(/^bld_\d+$/);
    expect(th.building).not.toHaveProperty('cfg');
    expect(th.building).not.toHaveProperty('level'); // level มีเฉพาะบ้าน
    // v4 → v5 → v6: บ้านชนิดเดิมกลายเป็นบ้านแบบอัปเกรดได้ด้วย (ENGINE.md §18)
    if (SAVE_VERSION >= 6) {
      expect(world.grid[12][12].building).toMatchObject({ type: 'house', level: 4, kingdom: 'K1' });
      expect(res.message).toContain('บ้านเดิม 1 หลัง');
    }
    expect(world.grid[10][10].object).toEqual({ type: 'oak', amount: 50, maxAmount: 50 });
    expect(world.grid[0][0]).toMatchObject({ explored: true, reserved: null });

    expect(world.agents).toHaveLength(2);
    expect(new Set(world.agents.map((a) => a.id)).size).toBe(2);
    expect(world.agents[0]).toMatchObject({ name: 'ต้นกล้า', profession: 'chef', rank: 2, dir: 'SW', state: 'MOVING' });
    expect(world.agents[0]).not.toHaveProperty('job');
    expect(world.agents[0]).not.toHaveProperty('targetX');
    expect(world.monsters[0].id).toMatch(/^mon_\d+$/);
    expect(world.drops[0]).toMatchObject({ tier: 'rare' });

    expect(gameState.aiLogs[0]).toMatchObject({ kingdomId: 'K1', thought: 'คิดแบบเก่า', day: 2 });
    expect(gameState.aiLogs[0]).not.toHaveProperty('model');
    expect(gameState.aiChatLogs[0]).toMatchObject({ kingdomId: 'K1', sender: 'fiz', message: 'อรุณสวัสดิ์', intent: 'chat' });
    expect(gameState.eventLogs[0]).toMatchObject({ text: 'เหตุการณ์เก่า', day: 2 });
    expect(gameState.kingdomLogs).toEqual({});
  });

  it('v4 ที่กริดผิดก็ปฏิเสธพร้อมข้อความไทย', () => {
    const f = v4File();
    f.grid = f.grid.slice(0, 20);
    const res = parseSaveText(JSON.stringify(f));
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(THAI);
  });
});

describe('cleanupLegacyStorage', () => {
  it('ลบ autosave/config ของเกมเก่า และไม่พังถ้า localStorage ถูกบล็อก', () => {
    const removed = [];
    vi.stubGlobal('localStorage', { removeItem: (k) => removed.push(k) });
    cleanupLegacyStorage();
    expect(removed).toEqual(['ai_sim_autosave_v4', 'ai_sim_config_v4']);
    vi.stubGlobal('localStorage', { removeItem: () => { throw new Error('SecurityError'); } });
    expect(() => cleanupLegacyStorage()).not.toThrow();
  });
});

describe('ใช้กับ simulation จริงที่ลงทะเบียนทุกระบบ', () => {
  it('เซฟกลางทาง → โหลด → เดินต่อ ได้ state เท่ากับเดินรวดเดียว (ไม่มี error/NaN)', async () => {
    const { registerAllSystems } = await import('@/game/sim/systems/index.js');
    const { simulation } = await import('@/game/sim/Simulation');
    registerAllSystems();
    const gen = await import('@/game/sim/world/generate.js').catch(() => null);
    const world = emptyWorld();
    simulation.attachWorld(world);
    setGameState(baseState(gen ? 40 : 24));
    if (gen?.generateWorld) gen.generateWorld(world, { seed: gameState.seed, mapSize: 40, kingdomIds: Object.keys(gameState.kingdoms), difficulty: 'normal' });
    else Object.assign(world, makeWorld());
    simulation.reset();
    simulation.runMinutes(720);

    // A: เดินรวดเดียว | B: เซฟกลางทาง → โหลด → เดินต่อ — ต้องได้ state เดียวกัน (ENGINE.md หัวข้อ 13)
    const mid = serializeGame();
    simulation.runMinutes(1440);
    const finalA = serializeGame();
    expect(finalA).not.toMatch(/NaN|Infinity/);

    const res = loadGameFromText(mid);
    expect(res.ok, res.reason).toBe(true);
    simulation.runMinutes(1440);
    const finalB = serializeGame();
    expect(JSON.parse(finalB)).toEqual(JSON.parse(finalA));
    expect(parseSaveText(finalB).ok).toBe(true);
  });

  it('มีเมืองผู้เล่น (ภารกิจทำงาน): เซฟกลางทาง → โหลด → เดินต่อ ได้ state เท่ากับเดินรวดเดียว', async () => {
    const { registerAllSystems } = await import('@/game/sim/systems/index.js');
    const { simulation } = await import('@/game/sim/Simulation');
    const gen = await import('@/game/sim/world/generate.js');
    registerAllSystems();
    const world = emptyWorld();
    simulation.attachWorld(world);
    setGameState(baseState(40));
    gen.generateWorld(world, { seed: gameState.seed, mapSize: 40, kingdomIds: Object.keys(gameState.kingdoms), difficulty: 'normal' });
    Object.assign(gameState.kingdoms.K1.ai, { mode: 'off', enabled: false }); // ผู้เล่นคุม K1 (AI ไม่ช่วย)
    simulation.reset();
    expect(gameState.kingdoms.K1.quest).toMatchObject({ active: 'first_house', done: [] });
    expect(gameState.kingdoms.K2).not.toHaveProperty('quest'); // เมือง AI ไม่มีภารกิจ
    simulation.runMinutes(600);

    const mid = serializeGame();
    simulation.runMinutes(1440);
    const finalA = serializeGame();
    expect(finalA).not.toMatch(/NaN|Infinity/);

    expect(loadGameFromText(mid).ok).toBe(true);
    simulation.runMinutes(1440);
    expect(JSON.parse(serializeGame())).toEqual(JSON.parse(finalA));
  });

  it('หยุดเกมแล้วสั่งผนวกที่ดิน → ภารกิจ "ขยายดินแดน" สำเร็จทันที (ไม่ต้องเดินเวลา) | เซฟ/โหลดแล้วผลเดิม', async () => {
    const { registerAllSystems } = await import('@/game/sim/systems/index.js');
    const { simulation } = await import('@/game/sim/Simulation');
    const { executeCommand } = await import('@/game/commands');
    const { MAIN_QUEST_IDS } = await import('@/game/config/quests');
    const gen = await import('@/game/sim/world/generate.js');
    registerAllSystems();
    const world = emptyWorld();
    simulation.attachWorld(world);
    setGameState(baseState(40));
    gameState.speed = 0; // หยุดเกม
    gen.generateWorld(world, { seed: gameState.seed, mapSize: 40, kingdomIds: Object.keys(gameState.kingdoms), difficulty: 'normal' });
    const K1 = gameState.kingdoms.K1;
    Object.assign(K1.ai, { mode: 'advisor', enabled: false });
    K1.resources.gold = 200;
    simulation.reset();
    // ทำสายหลักมาถึงข้อขยายดินแดน (ค่าตั้งต้นที่ดิน = ตอนนี้)
    const idx = MAIN_QUEST_IDS.indexOf('expand_land');
    K1.quest = { ...K1.quest, active: 'expand_land', done: MAIN_QUEST_IDS.slice(0, idx), base: { ...K1.quest.base } };
    const minutes0 = gameState.minutes;
    const toasts = [];
    on('toast', (e) => toasts.push(e.message));

    const res = executeCommand('K1', 'claimLand', {}, { source: 'player' });
    expect(res.ok, res.reason).toBe(true);
    expect(gameState.minutes).toBe(minutes0); // เวลาไม่เดิน
    expect(K1.quest.done).toContain('expand_land');
    expect(K1.quest.active).toBe('hunter');
    expect(toasts.some((t) => t.includes('ภารกิจสำเร็จ: 🚩 ขยายดินแดน'))).toBe(true);
    // AI สั่งเอง (source ai) ไม่ทำให้ภารกิจของเมืองผู้เล่นขยับ
    const before = JSON.stringify(K1.quest);
    executeCommand('K2', 'claimLand', {}, { source: 'ai' });
    expect(JSON.stringify(K1.quest)).toBe(before);

    const text = serializeGame();
    expect(loadGameFromText(text).ok).toBe(true);
    expect(gameState.kingdoms.K1.quest).toEqual(JSON.parse(text).gameState.kingdoms.K1.quest);
    expect(JSON.parse(serializeGame())).toEqual(JSON.parse(text));
  });
});

describe('บ้านอัปเกรด (ENGINE.md §18): v5 → v6 และ Building.level', () => {
  function v5WithHouses() {
    setGameState(baseState());
    const file = JSON.parse(serializeGame({ world: makeWorld() }));
    file.version = 5;
    file.gameState.version = 5;
    const put = (gx, gy, type, id) => { file.world.grid[gx][gy].building = { id, type, kingdom: 'K1', door: { gx, gy: gy + 1 }, gx, gy }; };
    put(5, 5, 'hut', 'bld_51');
    put(6, 6, 'stone_house', 'bld_52');
    put(7, 7, 'mansion', 'bld_53');
    put(8, 8, 'farm', 'bld_54');
    return file;
  }

  it('migrateV5toV6: hut → house ระดับ 1, stone_house → 2, mansion → 4 อาคารอื่นไม่เปลี่ยน และไม่แก้ object เดิม', () => {
    const v5 = v5WithHouses();
    const before = JSON.stringify(v5);
    const { raw, upgraded } = migrateV5toV6(v5);
    expect(JSON.stringify(v5)).toBe(before);
    expect(upgraded).toBe(3);
    expect(raw.version).toBe(6);
    expect(raw.world.grid[5][5].building).toEqual({ id: 'bld_51', type: 'house', kingdom: 'K1', door: { gx: 5, gy: 6 }, gx: 5, gy: 5, level: 1 });
    expect(raw.world.grid[6][6].building).toMatchObject({ id: 'bld_52', type: 'house', level: 2 });
    expect(raw.world.grid[7][7].building).toMatchObject({ id: 'bld_53', type: 'house', level: 4 });
    expect(raw.world.grid[8][8].building).toMatchObject({ type: 'farm' });
    expect(raw.world.grid[8][8].building).not.toHaveProperty('level');
  });

  it('ตารางแปลงของ migrate ตรงกับ legacyOf ใน config (ตารางเก็บแยกไว้ เพราะเซฟเก่าต้องแปลงได้แม้ config ลบชนิดเดิมไปแล้ว)', () => {
    for (const [type, bp] of Object.entries(BUILDING_BLUEPRINTS)) {
      if (!bp.legacyOf) continue;
      expect(bp.legacyOf, type).toEqual({ type: 'house', level: LEGACY_HOUSE_LEVEL[type] });
    }
  });

  it('schema: บ้านไม่มีระดับ → 1, เกินช่วง → บีบ 1..4, อาคารอื่นไม่มี level', () => {
    const file = validFile();
    const set = (gx, gy, b) => { file.world.grid[gx][gy].building = { kingdom: 'K1', gx, gy, door: { gx, gy: gy + 1 }, ...b }; };
    set(5, 5, { type: 'house' });
    set(6, 6, { type: 'house', level: 9 });
    set(7, 7, { type: 'house', level: 0 });
    set(8, 8, { type: 'house', level: 3 });
    set(9, 9, { type: 'farm', level: 3 });
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    const g = loadedWorld.grid;
    expect([g[5][5], g[6][6], g[7][7], g[8][8]].map((t) => t.building.level)).toEqual([1, 4, 1, 3]);
    expect(g[9][9].building).not.toHaveProperty('level');
  });

  it('โหลดเซฟ v5 (และ snapshot ออนไลน์ v5) ได้บ้านแบบใหม่ พร้อมบอกในข้อความ', () => {
    const res = loadGameFromText(JSON.stringify(v5WithHouses()), { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: 5 });
    expect(res.message).toContain('บ้านเดิม 3 หลัง');
    expect(gameState.version).toBe(SAVE_VERSION);
    expect(loadedWorld.grid[5][5].building).toMatchObject({ type: 'house', level: 1 });
    expect(loadedWorld.grid[7][7].building).toMatchObject({ type: 'house', level: 4 });
  });

  it('เซฟเวอร์ชันปัจจุบันที่มีบ้านระดับ 3 → โหลดกลับได้ระดับเดิม ไม่แปลงซ้ำ และไม่มีข้อความแปลงบ้าน', () => {
    const w = makeWorld();
    w.grid[5][5].building = { id: 'bld_60', type: 'house', level: 3, kingdom: 'K1', door: { gx: 5, gy: 6 }, gx: 5, gy: 5 };
    gameState.nextId = 100; // สูงกว่า id ทุกตัวอยู่แล้ว ตัวกันชน id จึงไม่ต้องขยับ
    const text = serializeGame({ world: w });
    const res = loadGameFromText(text, { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: SAVE_VERSION });
    expect(res.message).not.toContain('บ้านเดิม');
    expect(loadedWorld.grid[5][5].building).toMatchObject({ id: 'bld_60', type: 'house', level: 3 });
    expect(JSON.parse(serializeGame({ world: loadedWorld }))).toEqual(JSON.parse(text));
  });
});

describe('เซฟ v7 (ENGINE.md §19): 1 ผู้เล่น 1 เมือง + ภารกิจ', () => {
  /** ไฟล์ v6 แบบที่เกมรุ่นก่อนเขียน: ai = { enabled, manualPolicy, ... } ไม่มี mode/manual/quest/playerKingdom/victory */
  function v6File({ offIds = [], manualIds = [] } = {}) {
    setGameState(baseState());
    const file = JSON.parse(serializeGame({ world: makeWorld() }));
    file.version = 6;
    file.gameState.version = 6;
    delete file.gameState.playerKingdom;
    delete file.gameState.victory;
    for (const [id, k] of Object.entries(file.gameState.kingdoms)) {
      k.ai = { enabled: !offIds.includes(id), manualPolicy: manualIds.includes(id), nextThinkAt: 120, memory: { recent: ['x'] } };
      delete k.quest;
    }
    return file;
  }

  it('migrateV6toV7: enabled → mode, manualPolicy → manual ภาษี+ปันส่วน, quest/victory = null, เมืองผู้เล่น = เมืองแรกที่ปิด AI | ไม่แก้ object เดิม', () => {
    const v6 = v6File({ offIds: ['K3', 'K2'], manualIds: ['K2'] });
    const before = JSON.stringify(v6);
    const { raw, playerKingdom } = migrateV6toV7(v6);
    expect(JSON.stringify(v6)).toBe(before);
    expect(raw.version).toBe(7);
    expect(playerKingdom).toBe('K2');
    expect(raw.gameState).toMatchObject({ playerKingdom: 'K2', victory: null });
    const { K1, K2, K3 } = raw.gameState.kingdoms;
    expect(K1.ai).toEqual({ enabled: true, manualPolicy: false, nextThinkAt: 120, memory: { recent: ['x'] }, mode: 'auto', manual: { tax: false, ration: false, labor: false, hunt: false } });
    expect(K2.ai).toMatchObject({ mode: 'off', enabled: false, manual: { tax: true, ration: true, labor: false, hunt: false } });
    expect(K3.ai.mode).toBe('off');
    for (const k of [K1, K2, K3]) expect(k.quest).toBeNull();
    // ไม่มีเมืองไหนปิด AI (ผู้เล่นดูอย่างเดียว) → K1
    expect(migrateV6toV7(v6File()).playerKingdom).toBe('K1');
  });

  it('โหลดเซฟ v6 (และ snapshot ออนไลน์ v6) ได้ v7 ครบ พร้อมบอกเมืองของผู้เล่นในข้อความ', () => {
    const res = loadGameFromText(JSON.stringify(v6File({ offIds: ['K2'] })), { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: 6 });
    expect(res.message).toContain('เมืองของคุณคือ Solis');
    expect(gameState.version).toBe(SAVE_VERSION);
    expect(gameState.playerKingdom).toBe('K2');
    expect(gameState.victory).toBeNull();
    expect(gameState.kingdoms.K2.ai).toMatchObject({ mode: 'off', enabled: false });
    expect(gameState.kingdoms.K1.ai).toMatchObject({ mode: 'auto', enabled: true, nextThinkAt: 120, memory: { recent: ['x'] } });
    expect(gameState.kingdoms.K1.quest).toBeNull(); // ระบบภารกิจเริ่มให้เมืองผู้เล่นเองใน onReset
  });

  it('ไฟล์ v5 และ v4 แปลงต่อจนถึง v7 ได้', () => {
    setGameState(baseState());
    const v5 = JSON.parse(serializeGame({ world: makeWorld() }));
    v5.version = 5;
    v5.gameState.version = 5;
    delete v5.gameState.playerKingdom;
    for (const k of Object.values(v5.gameState.kingdoms)) k.ai = { enabled: true, manualPolicy: true, nextThinkAt: 0, memory: {} };
    const res = loadGameFromText(JSON.stringify(v5), { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: 5 });
    expect(gameState.playerKingdom).toBe('K1');
    expect(gameState.kingdoms.K1.ai).toMatchObject({ mode: 'auto', manual: { tax: true, ration: true, labor: false, hunt: false } });
  });

  it('เซฟ → โหลด → เซฟ: ภารกิจ คำแนะนำ โหมด AI กิจกรรมชาวเมือง และ victory อยู่ครบเหมือนเดิม', () => {
    const w = makeWorld();
    w.agents[0].activity = 'work:farm';
    w.agents[1].activity = 'sleep';
    gameState.playerKingdom = 'K2';
    gameState.victory = null;
    const K2 = gameState.kingdoms.K2;
    Object.assign(K2.ai, { mode: 'advisor', enabled: false, playerMode: 'advisor', manual: { tax: true, ration: false, labor: true, hunt: false } });
    K2.ai.memory = { advice: [
      { id: 'adv_9', key: 'research:agriculture', command: 'research', params: { techId: 'agriculture' }, title: 'วิจัยเกษตรกรรมขั้นสูง', reason: 'อาหารต่อวันติดลบ', cost: { gold: 30, wood: 20 }, createdAt: 500, expiresAt: 2000 },
      // ยังขาดของ (ผู้ช้วย6): waitingFor + etaHours (null = ของไม่เพิ่ม)
      { id: 'adv_10', key: 'build:farm', command: 'build', params: { buildingType: 'farm' }, title: 'สร้างแปลงเกษตร', reason: 'อาหารเหลือน้อย — ยังขาดไม้ 12', cost: { wood: 20 }, createdAt: 500, expiresAt: 2000, waitingFor: { wood: 12 }, etaHours: 5 },
      { id: 'adv_11', key: 'build:quarry', command: 'build', params: { buildingType: 'quarry' }, title: 'สร้างเหมืองหิน', reason: 'หินเหลือน้อย', cost: { wood: 25 }, createdAt: 500, expiresAt: 2000, waitingFor: { wood: 3 }, etaHours: null },
    ] };
    K2.quest = { active: 'well_fed', done: ['first_house', 'food_source'], base: { houses: 3, tiles: 140, upgraded: 1, acts: 0 }, streak: { happy: 120 }, progress: { cur: 0, max: 1 }, timed: { first_winter: { cur: 4, max: 28 } } };
    const text = serializeGame({ world: w });
    const res = loadGameFromText(text, { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: SAVE_VERSION });
    expect(gameState.kingdoms.K2.quest).toEqual(K2.quest);
    expect(gameState.kingdoms.K2.ai.memory.advice).toEqual(K2.ai.memory.advice);
    expect(loadedWorld.agents[0].activity).toBe('work:farm');
    expect(JSON.parse(serializeGame({ world: loadedWorld }))).toEqual(JSON.parse(text));
  });

  it('ภารกิจ: id ที่ไม่รู้จัก (เลิกใช้แล้ว) ถูกตัด, active ที่ทำไปแล้ว → ข้อถัดไป, ทำครบ → null', () => {
    const file = validFile();
    const ks = file.gameState.kingdoms;
    ks.K1.quest = { active: 'first_house', done: ['first_house', 'old_quest'], base: { houses: 2, tiles: 9 }, streak: {} };
    ks.K2.quest = { active: 'old_quest', done: ['food_source'], base: {}, streak: {} };
    const all = [...QUEST_IDS];
    ks.K3.quest = { active: null, done: all, base: { houses: 1, tiles: 1 }, streak: {} };
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.kingdoms.K1.quest).toMatchObject({ active: 'food_source', done: ['first_house'] });
    expect(gameState.kingdoms.K2.quest).toMatchObject({ active: 'first_house', done: ['food_source'], base: { houses: 0, tiles: 0 } });
    expect(gameState.kingdoms.K3.quest).toMatchObject({ active: null, done: all });
  });

  it('ภารกิจหลังแยกสายหลัก/ข้อรอเวลา: เซฟ v7 รุ่นแรกที่ active = first_winter → ข้อสายหลักใหม่ถัดไป | timed เก็บเฉพาะข้อรอเวลาที่ยังไม่สำเร็จ', () => {
    const file = validFile();
    const early = ['first_house', 'food_source', 'well_fed', 'growing_town', 'first_research', 'first_professional', 'stone_house', 'market', 'neighbor', 'expand_land', 'hunter'];
    const ks = file.gameState.kingdoms;
    ks.K1.quest = { active: 'first_winter', done: early, base: { houses: 4, tiles: 120 }, streak: {}, progress: { cur: 9, max: 28 } };
    ks.K2.quest = { active: 'town_20', done: ['first_house'], base: {}, streak: {}, timed: { first_winter: { cur: 6, max: 28 }, town_20: { cur: 1, max: 1 }, old: { cur: 1, max: 1 }, first_house: 'x' } };
    ks.K3.quest = { active: 'town_20', done: ['first_winter'], base: {}, streak: {}, timed: { first_winter: { cur: 28, max: 28 } } };
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.kingdoms.K1.quest).toMatchObject({ active: 'warehouse', done: early });
    expect(gameState.kingdoms.K2.quest.timed).toEqual({ first_winter: { cur: 6, max: 28 } });
    expect(gameState.kingdoms.K3.quest.timed).toEqual({}); // สำเร็จแล้วไม่ต้องเก็บความคืบหน้า
  });
});

describe('เซฟ v8 (ENGINE.md §21): การทูตมีเรื่องราว + ทางชนะ', () => {
  /** ไฟล์ v7 แบบที่เกมรุ่นก่อนเขียน: ไม่มี wars/pacts/aiDifficulty/ledger/victoryProgress */
  function v7File() {
    setGameState(baseState());
    const file = JSON.parse(serializeGame({ world: makeWorld() }));
    file.version = 7;
    file.gameState.version = 7;
    for (const key of ['wars', 'pacts', 'aiDifficulty']) delete file.gameState[key];
    file.gameState.victory = null;
    for (const k of Object.values(file.gameState.kingdoms)) {
      k.diplo = { cooldowns: { war: 900 }, weariness: 2, recent: [], gifts: [], inbox: [] };
      delete k.victoryProgress;
    }
    return file;
  }

  const war = (extra = {}) => ({
    id: 'war_50', attacker: 'K2', defender: 'K1', demand: { gold: 80 }, declaredAt: 1000, battleAt: 3160, status: 'declared',
    allies: { attacker: [], defender: ['K3'] }, ...extra,
  });

  it('migrateV7toV8: wars/pacts = [], aiDifficulty = normal, victory คงเดิม, diplo.ledger = {} (diplo เดิมอยู่ครบ), victoryProgress = {} | ไม่แก้ object เดิม', () => {
    const v7 = v7File();
    v7.gameState.victory = { kingdomId: 'K2', kind: 'economy', day: 70 };
    const before = JSON.stringify(v7);
    const raw = migrateV7toV8(v7);
    expect(JSON.stringify(v7)).toBe(before);
    expect(raw.version).toBe(8);
    expect(raw.gameState).toMatchObject({ wars: [], pacts: [], aiDifficulty: 'normal', victory: { kingdomId: 'K2', kind: 'economy', day: 70 } });
    for (const k of Object.values(raw.gameState.kingdoms)) {
      expect(k.diplo).toEqual({ cooldowns: { war: 900 }, weariness: 2, recent: [], gifts: [], inbox: [], ledger: {} });
      expect(k.victoryProgress).toEqual({});
    }
  });

  it('โหลดเซฟ v7 ได้ v8 ครบ พร้อมบอกในข้อความ | v6 ต่อเป็น v8 ได้', () => {
    const res = loadGameFromText(JSON.stringify(v7File()), { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: 7 });
    expect(res.message).toContain('ทางชนะ 4 แบบ');
    expect(gameState).toMatchObject({ version: SAVE_VERSION, wars: [], pacts: [], aiDifficulty: 'normal', victory: null });
    expect(gameState.kingdoms.K1.diplo.ledger).toEqual({});
    expect(gameState.kingdoms.K1.victoryProgress).toEqual({});
    const v6 = v7File();
    v6.version = 6;
    v6.gameState.version = 6;
    expect(loadGameFromText(JSON.stringify(v6), { sim: simWith(emptyWorld()) })).toMatchObject({ ok: true, fromVersion: 6 });
    expect(gameState.aiDifficulty).toBe('normal');
  });

  it('เซฟ → โหลด → เซฟ: สงคราม สัญญา แค้น/บุญคุณ ความคืบหน้าทางชนะ ความยาก อาคารเสียหาย กิจกรรมตอนสงคราม อยู่ครบเหมือนเดิม', () => {
    const w = makeWorld();
    w.agents[0].activity = 'muster';
    w.agents[1].activity = 'repair:townhall';
    w.grid[3][3].building.damage = { left: 30, total: 90 };
    gameState.aiDifficulty = 'hard';
    gameState.nextId = 100; // เกมจริง nextId มากกว่าทุก id ที่ออกไปแล้วเสมอ
    gameState.victory = { kingdomId: 'K2', kind: 'empire', day: 95 };
    gameState.wars = [
      war({ stance: 'fight', front: { gx: 6, gy: 7 }, forecast: { attack: 30, defense: 22, attackerWin: 0.6, updatedAt: 1200 }, endedAt: null, result: null }),
      war({ id: 'war_51', status: 'won', demand: null, endedAt: 3160, result: { won: true, gained: 6, loot: { gold: 12, food: 8 }, attack: 31, defense: 20 } }),
      war({ id: 'war_52', status: 'paid', endedAt: 1500, result: { won: false, gained: 0, loot: {}, paid: true } }),
    ];
    gameState.pacts = [{ id: 'pact_53', a: 'K1', b: 'K3', type: 'alliance', since: 900, until: 9000 }, { a: 'K2', b: 'K3', type: 'nonaggression', since: 0, until: null }];
    gameState.kingdoms.K1.diplo = { cooldowns: {}, inbox: [{ id: 'offer_54', type: 'tribute', from: 'K2', terms: { warId: 'war_50', gold: 80 }, createdAt: 1000, expiresAt: 3160 }], eventOfferAt: 1000,
      ledger: { K2: { grudge: 42.5, gratitude: 0, wars: 2, tilesLost: 6, lastHostileAt: 1000, lastKindAt: null }, K3: { grudge: 0, gratitude: 30, wars: 0, tilesLost: 0, lastHostileAt: null, lastKindAt: 800 } } };
    gameState.kingdoms.K1.victoryProgress = { economy: { streak: 2, value: 100, noticeDay: 3 }, culture: { streak: 0, value: 41 }, peace: { streak: 0, value: 12 }, empire: { streak: 0, value: 30 } };
    const text = serializeGame({ world: w });
    const res = loadGameFromText(text, { sim: simWith(emptyWorld()) });
    expect(res).toMatchObject({ ok: true, fromVersion: SAVE_VERSION });
    expect(gameState.wars).toEqual(JSON.parse(text).gameState.wars);
    expect(gameState.kingdoms.K1.diplo.inbox[0].type).toBe('tribute');
    expect(loadedWorld.grid[3][3].building.damage).toEqual({ left: 30, total: 90 });
    expect(loadedWorld.agents[0].activity).toBe('muster');
    expect(JSON.parse(serializeGame({ world: loadedWorld }))).toEqual(JSON.parse(text));
  });

  it('สงคราม: ตัดรายการเสีย (สถานะไม่รู้จัก/คู่กรณีซ้ำหรือไม่มีอยู่/ไม่มี id/id ซ้ำ) | พันธมิตร ทรัพยากร จุดรบ ฟิลด์เพิ่มเติม ถูกทำความสะอาด', () => {
    const file = validFile();
    file.gameState.wars = [
      war({
        allies: { attacker: ['K3', 'K9', 'K2'], defender: ['K3', 'K1'] }, demand: { gold: 0, food: -5 }, battleAt: 10,
        front: { gx: 99, gy: 1 }, forecast: { attack: 'x', attackerWin: 7 }, result: { won: 'yes' }, note: 'ทัพใหญ่', nested: { a: 1 }, __bad: 1,
      }),
      war({ id: 'war_50' }), // id ซ้ำ
      war({ id: 'war_60', status: 'exploded' }),
      war({ id: 'war_61', attacker: 'K1', defender: 'K1' }),
      war({ id: 'war_62', defender: 'K5' }),
      war({ id: undefined }),
      war({ id: 'war_63', declaredAt: -1 }),
      'nope',
    ];
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.wars).toEqual([{
      id: 'war_50', attacker: 'K2', defender: 'K1', demand: null, declaredAt: 1000, battleAt: 1000, status: 'declared',
      allies: { attacker: ['K3'], defender: [] }, front: null, forecast: { attackerWin: 1 }, result: null, note: 'ทัพใหญ่',
    }]);
    // id สงครามที่อ้างอยู่ห้ามชนกับ id ใหม่
    expect(gameState.nextId).toBeGreaterThan(50);
  });

  it(`สงครามเกินเพดาน ${40} รายการ: เก็บที่ยังไม่จบทั้งหมดก่อน แล้วที่จบล่าสุด (ลำดับเดิม)`, () => {
    const file = validFile();
    const list = [];
    for (let i = 0; i < 45; i++) list.push(war({ id: `war_${100 + i}`, status: i % 3 === 0 ? 'declared' : 'won', endedAt: i % 3 === 0 ? null : 2000 + i }));
    file.gameState.wars = list;
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.wars).toHaveLength(40);
    expect(gameState.wars.filter((w) => w.status === 'declared')).toHaveLength(15);
    const ids = gameState.wars.map((w) => Number(w.id.slice(4)));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    for (const old of [101, 102, 104, 105, 107]) expect(ids).not.toContain(old); // ที่จบเก่าสุด 5 รายการถูกตัด
    expect(gameState.nextId).toBeGreaterThan(144);
  });

  it('สัญญา: ชนิด/คู่ผิดถูกตัด คู่+ชนิดซ้ำเก็บอันแรก (สลับ a/b ก็นับว่าซ้ำ) until ไม่มี = null, until < since = ตัด', () => {
    const file = validFile();
    file.gameState.pacts = [
      { id: 'pact_1', a: 'K1', b: 'K2', type: 'alliance', since: 100, until: 500 },
      { id: 'pact_2', a: 'K2', b: 'K1', type: 'alliance', since: 200, until: 900 },
      { a: 'K2', b: 'K1', type: 'nonaggression', since: 'x' },
      { a: 'K1', b: 'K1', type: 'alliance', since: 0, until: 9 },
      { a: 'K1', b: 'K3', type: 'vassal', since: 0, until: 9 },
      { a: 'K1', b: 'K3', type: 'alliance', since: 50, until: 10 },
      { id: 'bad id!', a: 'K1', b: 'K3', type: 'nonaggression', since: 0, until: 9 },
    ];
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.pacts).toEqual([
      { id: 'pact_1', a: 'K1', b: 'K2', type: 'alliance', since: 100, until: 500 },
      { a: 'K2', b: 'K1', type: 'nonaggression', since: 0, until: null },
    ]);
  });

  it('แค้น/บุญคุณ ความคืบหน้าทางชนะ ผู้ชนะ ความยาก อาคารเสียหาย: ค่าผิดถูกบีบ/ตัด', () => {
    const file = validFile();
    const ks = file.gameState.kingdoms;
    ks.K1.diplo = { ledger: { K1: { grudge: 5 }, K9: { grudge: 5 }, K2: { grudge: 250, gratitude: -3, wars: 2.6, tilesLost: 'x', lastHostileAt: -5, extra: { deep: 1 } }, K3: 'nope' } };
    ks.K2.victoryProgress = { economy: { streak: -2, value: 140, noticeDay: 4.4 }, culture: 'x', bogus: { streak: 3, value: 50 } };
    ks.K3.victoryProgress = 'oops';
    file.gameState.victory = { kingdomId: 'K2', kind: 'charisma', day: 50 };
    file.gameState.aiDifficulty = 'nightmare';
    file.world.grid[0][0].building = { id: 'bld_90', type: 'farm', kingdom: 'K1', door: { gx: 0, gy: 1 }, damage: { left: 50, total: 20 } };
    file.world.grid[0][1].building = { id: 'bld_91', type: 'farm', kingdom: 'K1', door: { gx: 1, gy: 1 }, damage: 'x' };
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(gameState.kingdoms.K1.diplo.ledger).toEqual({ K2: { grudge: 100, gratitude: 0, wars: 3, tilesLost: 0, lastHostileAt: null } });
    expect(gameState.kingdoms.K2.victoryProgress).toEqual({ economy: { streak: 0, value: 100, noticeDay: 4 } });
    expect(gameState.kingdoms.K3.victoryProgress).toEqual({});
    expect(gameState.victory).toBeNull();
    expect(gameState.aiDifficulty).toBe('normal');
    expect(loadedWorld.grid[0][0].building.damage).toBeUndefined();
    expect(loadedWorld.grid[0][1].building.damage).toBeUndefined();
  });
});

describe('ธีมโอเอซิส (ENGINE.md §20): ชื่อเขตในเซฟเก่า', () => {
  function withBiomes() {
    const file = validFile();
    const g = file.world.grid;
    g[0][0].biome = 'mint';
    g[0][1].biome = 'amber';
    g[0][2].biome = 'jungle';
    g[0][3].biome = 'saltflat';
    g[0][4].biome = 'NOT A SLUG';
    g[0][7].object = { type: 'cactus', amount: 30, maxAmount: 30 }; // วัตถุชนิดใหม่ผ่าน schema
    g[0][8].regrow = { type: 'date_palm', at: 9000 };
    return file;
  }

  it.runIf(THEME_BIOMES_LIVE)('เขตใหม่เปิดแล้ว: mint → oasis, amber → desert, jungle คงเดิม, ผิดรูปแบบ → oasis | วัตถุชนิดใหม่ผ่าน', () => {
    expect(loadGameFromText(JSON.stringify(withBiomes()), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    const g = loadedWorld.grid;
    expect([0, 1, 2, 3, 4].map((y) => g[0][y].biome)).toEqual(['oasis', 'desert', 'jungle', 'saltflat', 'oasis']);
    expect(g[0][7].object).toEqual({ type: 'cactus', amount: 30, maxAmount: 30 });
    expect(g[0][8].regrow).toEqual({ type: 'date_palm', at: 9000 });
  });

  it.runIf(!THEME_BIOMES_LIVE)('ก่อนตัวสร้างแผนที่เปลี่ยนเขต: ชื่อเดิมคงไว้ (เซฟ/โหลดกลางทางได้ผลเท่าเล่นต่อเนื่อง) | วัตถุชนิดใหม่ผ่าน', () => {
    expect(loadGameFromText(JSON.stringify(withBiomes()), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    const g = loadedWorld.grid;
    expect([0, 1, 2, 3, 4].map((y) => g[0][y].biome)).toEqual(['mint', 'amber', 'jungle', 'saltflat', 'mint']);
    expect(g[0][7].object).toEqual({ type: 'cactus', amount: 30, maxAmount: 30 });
  });
});

describe('ชื่อมอนสเตอร์ตามธีม (§20): type คงเดิม ชื่อมาจาก config', () => {
  it('เซฟเก่าที่ชื่อมอนสเตอร์เป็นชื่อธีมเดิม → ได้ชื่อปัจจุบันจาก config | ชนิดที่ไม่รู้จักคงชื่อในไฟล์', () => {
    const file = validFile();
    file.world.monsters = [
      { id: 'mon_40', type: 'slime_fire', name: 'ราชาพุดดิ้งส้ม', gx: 5, gy: 5, hp: 100, maxHp: 140, atk: 14, tier: 'rare' },
      { id: 'mon_41', type: 'mystery_beast', name: 'สัตว์ลึกลับ', gx: 6, gy: 6, hp: 10, maxHp: 10, atk: 1, tier: 'small' },
    ];
    expect(loadGameFromText(JSON.stringify(file), { sim: simWith(emptyWorld()) }).ok).toBe(true);
    expect(loadedWorld.monsters.map((m) => m.name)).toEqual([MONSTER_NAME.slime_fire, 'สัตว์ลึกลับ']);
  });
});
