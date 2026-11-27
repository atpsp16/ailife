// ผู้ดูแล: ผู้ช่วย3 — เทสต์โลก: สร้างแผนที่, query กริด, หาเส้นทาง, วางอาคารไม่ปิดทาง (QA ข้อ 1)
import { beforeEach, describe, expect, it } from 'vitest';
import { cloneDefaultState, setGameState } from '@/game/core/state';
import { BALANCE } from '@/game/config/balance';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { generateWorld } from '@/game/sim/world/generate';
import {
  NEIGHBORS4, bedsOf, borderTiles, chebyshev, freeBuildSlots, frontierTiles, getTile, isReachable, isWalkable,
  kingdomBuildings, plazaTiles, territoryCount, tileIsWalkable, townHallOf,
} from '@/game/sim/world/grid';
import { countReachable, findNearest, findNearestRanked, findPath } from '@/game/sim/world/pathfinding';
import { checkBuildSite, findBuildSite, listBuildSites, placeBuilding } from '@/game/sim/world/placement';
import { buildingById } from '@/game/sim/world/housing';
import { BIOME_IDS, HABITABLE_BIOMES, MAP_OBJECTS, kindOfObject } from '@/game/config/mapObjects';

const W = BALANCE.world;
const ids = (n) => Array.from({ length: n }, (_, i) => `K${i + 1}`);
const newWorld = () => ({ grid: [], agents: [], monsters: [], drops: [] });

function make(seed = 777, mapSize = 48, n = 3, difficulty = 'normal') {
  setGameState(cloneDefaultState());
  const world = newWorld();
  generateWorld(world, { seed, mapSize, kingdomIds: ids(n), difficulty });
  return world;
}

function hashWorld(world) {
  let h = 0;
  const mix = (s) => { for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; };
  for (const col of world.grid) {
    for (const t of col) mix(`${t.terrain}${t.object?.type ?? ''}${t.object?.amount ?? ''}${t.owner ?? ''}${t.building?.type ?? ''}${t.reserved ?? ''}${t.elevation}|`);
  }
  for (const a of world.agents) mix(`${a.id}${a.name}${a.gx},${a.gy}${a.homeId}${a.job}${a.skinTone}`);
  for (const m of world.monsters) mix(`${m.id}${m.type}${m.gx},${m.gy}`);
  return h;
}

/** โลกเล็กสำหรับทดสอบ: หญ้าทั้งหมด ยกเว้นช่องที่กำหนดเป็นน้ำ */
function flatWorld(size, water = []) {
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const col = [];
    for (let gy = 0; gy < size; gy++) col.push({ gx, gy, terrain: 'grass', object: null, building: null, owner: null, reserved: null });
    grid.push(col);
  }
  for (const [gx, gy] of water) grid[gx][gy].terrain = 'water';
  return { grid, agents: [], monsters: [], drops: [] };
}

function pathIsValid(world, from, path) {
  let prev = from;
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    if (Math.abs(p.gx - prev.gx) + Math.abs(p.gy - prev.gy) !== 1) return false;
    if (i < path.length - 1 && !isWalkable(world, p.gx, p.gy)) return false;
    prev = p;
  }
  return true;
}

describe('generateWorld', () => {
  beforeEach(() => setGameState(cloneDefaultState()));

  it('seed เดิมได้โลกเดิม seed ต่างได้โลกต่าง', () => {
    const a = hashWorld(make(12345));
    const b = hashWorld(make(12345));
    const c = hashWorld(make(12346));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(hashWorld(make('ab'))).not.toBe(hashWorld(make('ba')));
  });

  const combos = [];
  for (const n of [2, 3, 4, 5]) for (const size of [28, 40, 48, 64]) combos.push([n, size]);

  it.each(combos)('%i เมือง แผนที่ %i: ลาน ประตู บ้าน ชาวเมือง ทรัพยากร ครบทุกเมือง', (n, size) => {
    const world = make(4242, size, n);
    expect(world.grid.length).toBe(size);
    const allIds = new Set();
    for (const kId of ids(n)) {
      const spawn = KINGDOM_SPAWNS[kId];
      const hall = townHallOf(world, kId);
      expect(hall).toBeTruthy();
      expect([hall.gx, hall.gy]).toEqual([spawn.gx, spawn.gy]);

      // ลาน Chebyshev ≤ plazaRadius เดินได้ทุกช่อง (ยกเว้นตัวศาลากลาง) และประตูศาลากลางอยู่บนลาน
      const plaza = plazaTiles(world, kId);
      expect(plaza.length).toBe((2 * W.town.plazaRadius + 1) ** 2 - 1);
      expect(plaza.every((t) => tileIsWalkable(t) && !t.building && !t.object)).toBe(true);
      expect(getTile(world, hall.door.gx, hall.door.gy).reserved).toBe('plaza');

      // กระท่อมเริ่มต้น + ประตูเดินถึงจากลาน
      const huts = kingdomBuildings(world, kId, 'house');
      expect(huts.length).toBe(W.town.startHuts.normal);
      for (const b of kingdomBuildings(world, kId)) {
        expect(allIds.has(b.id)).toBe(false);
        allIds.add(b.id);
        expect(isWalkable(world, b.door.gx, b.door.gy)).toBe(true);
        expect(isReachable(world, hall.door, b.door, { allowGoalBlocked: false, maxNodes: size * size })).toBe(true);
        expect(chebyshev(b.gx, b.gy, hall.gx, hall.gy) > W.town.plazaRadius || b.type === 'townhall').toBe(true);
      }
      expect(bedsOf(world, kId)).toBe(huts.length * 4);

      // ชาวเมืองเริ่มต้นยืนบนลาน มีบ้าน
      const people = world.agents.filter((a) => a.kingdom === kId);
      expect(people.length).toBe(W.town.startCitizens);
      for (const a of people) {
        expect(allIds.has(a.id)).toBe(false);
        allIds.add(a.id);
        expect(getTile(world, a.gx, a.gy).reserved).toBe('plaza');
        expect(buildingById(world, a.homeId)?.kingdom).toBe(kId);
        expect(a.health).toBe(BALANCE.society.health.max);
      }

      // ทรัพยากรขั้นต่ำที่เดินถึงได้ในรัศมีที่การันตี + มีจุดตกปลา
      const found = { tree: 0, stone: 0, berry: 0, herb: 0 };
      let fishing = false;
      const seen = new Set();
      const queue = [hall.door];
      seen.add(`${hall.door.gx},${hall.door.gy}`);
      while (queue.length) {
        const { gx, gy } = queue.shift();
        for (const [dx, dy] of NEIGHBORS4) {
          const nx = gx + dx, ny = gy + dy, key = `${nx},${ny}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const t = getTile(world, nx, ny);
          if (!t) continue;
          if (t.terrain === 'water' && t.object?.type === 'fish_spot') fishing = true;
          if (!tileIsWalkable(t) || chebyshev(nx, ny, hall.gx, hall.gy) > W.town.guaranteeRadius) continue;
          const type = t.object?.type;
          if (kindOfObject(type) === 'tree') found.tree++;
          else if (kindOfObject(type) === 'stone' || type === 'gold_ore') found.stone++;
          else if (type === 'berry') found.berry++;
          else if (type === 'herb') found.herb++;
          queue.push({ gx: nx, gy: ny });
        }
      }
      for (const [cat, need] of Object.entries(W.town.guaranteed)) expect(found[cat]).toBeGreaterThanOrEqual(need);
      expect(fishing).toBe(true);
    }
    // ทุกเมืองเดินถึงกัน
    const first = townHallOf(world, 'K1').door;
    for (const kId of ids(n).slice(1)) {
      expect(isReachable(world, first, townHallOf(world, kId).door, { allowGoalBlocked: false, maxNodes: size * size })).toBe(true);
    }
  });

  it('ระดับความยากกำหนดจำนวนกระท่อมเริ่มต้น (อย่างน้อย 1 หลังเสมอ)', () => {
    expect(kingdomBuildings(make(9, 48, 3, 'hard'), 'K1', 'house').length).toBe(Math.max(1, W.town.startHuts.hard));
    expect(kingdomBuildings(make(9, 48, 3, 'rich'), 'K1', 'house').length).toBe(W.town.startHuts.rich);
  });
});

describe('pathfinding', () => {
  it('หาเส้นทางสั้นสุดบนพื้นโล่ง และอ้อมสิ่งกีดขวาง', () => {
    const open = flatWorld(20);
    const path = findPath(open, { gx: 1, gy: 1 }, { gx: 15, gy: 9 });
    expect(path.length).toBe(14 + 8);
    expect(pathIsValid(open, { gx: 1, gy: 1 }, path)).toBe(true);
    expect(findPath(open, { gx: 3, gy: 3 }, { gx: 3, gy: 3 })).toEqual([]);

    // กำแพงน้ำมีช่องว่างที่แถวล่างสุด
    const wall = [];
    for (let gy = 0; gy < 19; gy++) wall.push([10, gy]);
    const walled = flatWorld(20, wall);
    const around = findPath(walled, { gx: 5, gy: 2 }, { gx: 15, gy: 2 });
    expect(pathIsValid(walled, { gx: 5, gy: 2 }, around)).toBe(true);
    expect(around.some((p) => p.gx === 10 && p.gy === 19)).toBe(true);
  });

  it('ไปไม่ถึงคืน null และเคารพงบโหนด', () => {
    const wall = [];
    for (let gy = 0; gy < 20; gy++) wall.push([10, gy]);
    const closed = flatWorld(20, wall);
    expect(findPath(closed, { gx: 2, gy: 2 }, { gx: 15, gy: 2 })).toBeNull();
    expect(findPath(flatWorld(40), { gx: 0, gy: 0 }, { gx: 39, gy: 39 }, { maxNodes: 10 })).toBeNull();
    const stats = {};
    findPath(flatWorld(20), { gx: 0, gy: 0 }, { gx: 5, gy: 5 }, { stats });
    expect(stats.expanded).toBeGreaterThan(0);
  });

  it('findNearestRanked = เรียก findNearest ทีละระดับ (ผลเท่ากันทุกกรณี รวมงบโหนด/ระยะ/จุดเริ่มเป็นเป้า)', () => {
    // โลกสุ่ม (กำหนดผลได้) มีกำแพงน้ำ + เป้าหมาย 3 ระดับกระจาย
    let seed = 12345;
    const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let round = 0; round < 60; round++) {
      const size = 12 + Math.floor(rand() * 20);
      const water = [];
      for (let i = 0; i < size * size * 0.18; i++) water.push([Math.floor(rand() * size), Math.floor(rand() * size)]);
      const w = flatWorld(size, water);
      const marks = new Map();
      // แต่ละช่องเป็นเป้าของบางระดับ (ชุดอิสระ ไม่ซ้อนกัน เหมือนแผนงานเน้น/งานติดตัว) rankOf = ระดับดีที่สุดที่ช่องนั้นเป็นเป้า
      for (let i = 0; i < 8; i++) marks.set(`${Math.floor(rand() * size)},${Math.floor(rand() * size)}`, [0, 1, 2].filter(() => rand() < 0.4));
      const levelsAt = (gx, gy) => marks.get(`${gx},${gy}`) ?? [];
      const rankOf = (t, gx, gy) => (levelsAt(gx, gy).length ? Math.min(...levelsAt(gx, gy)) : -1);
      const from = { gx: Math.floor(rand() * size), gy: Math.floor(rand() * size) };
      const opts = { maxNodes: 5 + Math.floor(rand() * 400), maxDistance: rand() < 0.5 ? Infinity : 3 + Math.floor(rand() * 20) };
      let expected = null;
      for (let r = 0; r < 3 && !expected; r++) {
        const hit = findNearest(w, from, (t, gx, gy) => levelsAt(gx, gy).includes(r), opts);
        if (hit) expected = { gx: hit.gx, gy: hit.gy, path: hit.path, rank: r };
      }
      const got = findNearestRanked(w, from, rankOf, opts);
      expect(got ? { gx: got.gx, gy: got.gy, path: got.path, rank: got.rank } : null, `round ${round}`).toEqual(expected);
    }
  });

  it('findNearest ได้เป้าที่ใกล้ที่สุดพร้อมเส้นทาง', () => {
    const w = flatWorld(20);
    w.grid[12][5].object = { type: 'berry', amount: 5, maxAmount: 5 };
    w.grid[4][5].object = { type: 'berry', amount: 5, maxAmount: 5 };
    const hit = findNearest(w, { gx: 6, gy: 5 }, (t) => t.object?.type === 'berry');
    expect([hit.gx, hit.gy]).toEqual([4, 5]);
    expect(pathIsValid(w, { gx: 6, gy: 5 }, hit.path)).toBe(true);
    expect(findNearest(w, { gx: 6, gy: 5 }, (t) => t.object?.type === 'herb')).toBeNull();
  });

  it('countReachable นับช่องที่ถูกตัดขาดเมื่อปิดช่องคอขวด', () => {
    const wall = [];
    for (let gy = 0; gy < 10; gy++) if (gy !== 5) wall.push([5, gy]);
    const w = flatWorld(10, wall);
    const all = countReachable(w, { gx: 1, gy: 1 });
    const cut = countReachable(w, { gx: 1, gy: 1 }, { blocked: 5 * 10 + 5 });
    expect(all).toBe(91); // ซ้าย 50 + ขวา 40 + ช่องคอขวด 1
    expect(cut).toBe(50); // ปิดคอขวดแล้วเหลือแค่ฝั่งซ้าย
  });
});

describe('grid queries', () => {
  it('อาณาเขต ชายแดน ที่ว่างติดเขต เตียง', () => {
    const w = flatWorld(10);
    for (let gx = 0; gx < 5; gx++) for (let gy = 0; gy < 10; gy++) w.grid[gx][gy].owner = 'K1';
    for (let gx = 6; gx < 10; gx++) for (let gy = 0; gy < 10; gy++) w.grid[gx][gy].owner = 'K2';
    expect(territoryCount(w, 'K1')).toBe(50);
    expect(borderTiles(w, 'K1', 'K2').length).toBe(0); // คอลัมน์ 5 ไม่มีเจ้าของคั่นอยู่
    expect(frontierTiles(w, 'K1').every((t) => t.gx === 5)).toBe(true);
    expect(frontierTiles(w, 'K1').length).toBe(10);
    for (let gy = 0; gy < 10; gy++) w.grid[5][gy].owner = 'K2';
    const border = borderTiles(w, 'K1', 'K2');
    expect(border.length).toBe(10);
    expect(border.every((t) => t.gx === 4)).toBe(true);
    w.grid[4][3].building = { id: 'bld_1', type: 'hut', kingdom: 'K1', door: { gx: 3, gy: 3 }, gx: 4, gy: 3 };
    expect(borderTiles(w, 'K1', 'K2', { emptyOnly: true }).length).toBe(9);
    expect(bedsOf(w, 'K1')).toBe(4);
    expect(freeBuildSlots(w, 'K1')).toBe(49);
  });
});

describe('การวางอาคาร (QA 1: ศาลากลางต้องไม่ถูกล้อม)', () => {
  it.each([[28, 5], [48, 3], [64, 2]])('แผนที่ %i (%i เมือง): สร้างจนเต็ม ทุกช่องที่เคยเดินถึงยังเดินถึง ลานไม่ถูกปิด', (size, n) => {
    const world = make(31337, size, n);
    let nextBld = 1000;
    for (const kId of ids(n)) {
      const hall = townHallOf(world, kId);
      const reachableBefore = new Set();
      const seen = new Set([`${hall.door.gx},${hall.door.gy}`]);
      const q = [hall.door];
      while (q.length) {
        const p = q.shift();
        reachableBefore.add(`${p.gx},${p.gy}`);
        for (const [dx, dy] of NEIGHBORS4) {
          const nx = p.gx + dx, ny = p.gy + dy, key = `${nx},${ny}`;
          if (seen.has(key) || !isWalkable(world, nx, ny)) continue;
          seen.add(key);
          q.push({ gx: nx, gy: ny });
        }
      }
      let placed = 0;
      for (let i = 0; i < 400; i++) {
        const type = i % 5 === 4 ? 'farm' : 'house';
        const site = findBuildSite(world, kId, type, W);
        if (!site.ok) break;
        const tile = getTile(world, site.gx, site.gy);
        expect(tile.reserved).toBeNull();
        placeBuilding(world, kId, type, site, { id: `bld_${nextBld++}`, claimRadius: W.build.claimRadius });
        placed++;
      }
      expect(placed).toBeGreaterThan(10);
      // ลานเดินได้ทั้งหมด และทุกประตูเดินถึง
      expect(plazaTiles(world, kId).every((t) => tileIsWalkable(t))).toBe(true);
      for (const b of kingdomBuildings(world, kId)) {
        expect(isReachable(world, hall.door, b.door, { allowGoalBlocked: false, maxNodes: size * size })).toBe(true);
      }
      // ช่องที่เคยเดินถึงและยังเดินได้ ต้องยังเดินถึงจากลาน (ไม่มีพื้นที่ถูกตัดขาด)
      const after = new Set();
      const seen2 = new Set([`${hall.door.gx},${hall.door.gy}`]);
      const q2 = [hall.door];
      while (q2.length) {
        const p = q2.shift();
        after.add(`${p.gx},${p.gy}`);
        for (const [dx, dy] of NEIGHBORS4) {
          const nx = p.gx + dx, ny = p.gy + dy, key = `${nx},${ny}`;
          if (seen2.has(key) || !isWalkable(world, nx, ny)) continue;
          seen2.add(key);
          q2.push({ gx: nx, gy: ny });
        }
      }
      for (const key of reachableBefore) {
        const [gx, gy] = key.split(',').map(Number);
        if (isWalkable(world, gx, gy)) expect(after.has(key)).toBe(true);
      }
    }
  });

  it('อาคารริมน้ำ (placement: shore) ได้ที่ติดน้ำเสมอ และทุกครั้งที่วางเพิ่ม buildingsVersion', () => {
    const world = make(2024, 48, 3);
    for (const kId of ids(3)) {
      const site = findBuildSite(world, kId, 'fishing_dock', W);
      expect(site.ok).toBe(true);
      expect(NEIGHBORS4.some(([dx, dy]) => getTile(world, site.gx + dx, site.gy + dy)?.terrain === 'water')).toBe(true);
      const v = world.buildingsVersion ?? 0;
      placeBuilding(world, kId, 'fishing_dock', site, { id: `bld_dock_${kId}` });
      expect(world.buildingsVersion).toBe(v + 1);
    }
  });

  it('ไม่มีที่ว่าง → ok:false พร้อมเหตุผลภาษาไทย', () => {
    const world = make(5, 28, 2);
    for (const col of world.grid) for (const t of col) if (!t.building && !t.reserved && t.terrain === 'grass') t.object = { type: 'stone', amount: 1, maxAmount: 1 };
    const res = findBuildSite(world, 'K1', 'house', W);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/พื้นที่|ที่ว่าง/);
  });
});

// §19: ผู้เล่นเลือกช่องเอง — checkBuildSite (ช่องเดียว, BFS ก่อน/หลัง) กับ listBuildSites (Tarjan รอบเดียว) ต้องตอบตรงกันทุกช่อง
describe('ผู้เล่นเลือกช่องวางอาคารเอง (§19)', () => {
  const key = (p) => `${p.gx},${p.gy}`;
  const ownTiles = (world, kId) => world.grid.flat().filter((t) => t.owner === kId);

  it.each([[28, 5, 11], [48, 3, 777], [64, 2, 4242]])('แผนที่ %i (%i เมือง, seed %i): listBuildSites ตรงกับ checkBuildSite ทีละช่องทุกชนิด แม้หลังสร้างไปหลายหลัง', (size, n, seed) => {
    const world = make(seed, size, n);
    let next = 5000;
    for (const kId of ids(n)) {
      for (let round = 0; round < 2; round++) {
        for (const type of ['house', 'farm', 'fishing_dock']) {
          const listed = listBuildSites(world, kId, type, W).map(key).sort();
          const checked = ownTiles(world, kId).filter((t) => checkBuildSite(world, kId, type, t.gx, t.gy, W).ok).map(key).sort();
          expect(listed, `${kId} ${type} รอบ ${round}`).toEqual(checked);
          if (type === 'house') expect(listed.length, `${kId} มีที่วางบ้าน`).toBeGreaterThan(0);
        }
        // สร้างเพิ่มแบบอัตโนมัติแล้วตรวจใหม่ (ทางเดินแคบลง มีจุดตัดมากขึ้น)
        for (let i = 0; i < 8; i++) {
          const s = findBuildSite(world, kId, 'house', W);
          if (s.ok) placeBuilding(world, kId, 'house', s, { id: `bld_${next++}`, level: 1 });
        }
      }
    }
  });

  it('เหตุผลรายช่องเป็นภาษาไทย: ศาลากลาง / ลาน / นอกเขต / เมืองอื่น / มีของ / ทางเข้าอาคารอื่น / ต้องติดน้ำ / มีอาคารแล้ว', () => {
    const world = make(777, 48, 3);
    const kId = 'K1';
    const hall = townHallOf(world, kId);
    const r = (type, gx, gy) => checkBuildSite(world, kId, type, gx, gy, W);
    expect(r('house', hall.gx, hall.gy).reason).toMatch(/ศาลากลาง/);
    expect(r('house', hall.gx + 1, hall.gy).reason).toMatch(/ลาน/);
    const all = world.grid.flat();
    const other = all.find((t) => t.owner === 'K2' && t.terrain === 'grass' && !t.building && !t.reserved);
    expect(r('house', other.gx, other.gy).reason).toMatch(/อาณาจักรอื่น/);
    const wild = all.find((t) => !t.owner && t.terrain === 'grass');
    expect(r('house', wild.gx, wild.gy).reason).toMatch(/นอกเขต/);
    const obj = ownTiles(world, kId).find((t) => t.object && t.terrain === 'grass' && !t.reserved && chebyshev(t.gx, t.gy, hall.gx, hall.gy) > W.town.plazaRadius);
    expect(r('house', obj.gx, obj.gy).reason).toMatch(/ต้องเก็บให้หมดก่อน/);
    const house = kingdomBuildings(world, kId).find((b) => b.type === 'house');
    expect(r('farm', house.gx, house.gy).reason).toMatch(/มีอาคาร/);
    // ทางเข้าของอาคารที่อยู่นอกลาน
    let next = 7000, door = null;
    for (let i = 0; i < 30 && !door; i++) {
      const s = findBuildSite(world, kId, 'house', W);
      if (!s.ok) break;
      const b = placeBuilding(world, kId, 'house', s, { id: `bld_${next++}`, level: 1 });
      const dt = getTile(world, b.door.gx, b.door.gy);
      if (!dt.reserved && !dt.object && !dt.building && chebyshev(b.door.gx, b.door.gy, hall.gx, hall.gy) > W.town.plazaRadius) door = b.door;
    }
    expect(door).toBeTruthy();
    expect(r('house', door.gx, door.gy).reason).toMatch(/ทางเข้าของอาคารอื่น/);
    const inland = listBuildSites(world, kId, 'house', W).find((p) => !NEIGHBORS4.some(([dx, dy]) => getTile(world, p.gx + dx, p.gy + dy)?.terrain === 'water'));
    expect(r('fishing_dock', inland.gx, inland.gy).reason).toMatch(/ติดน้ำ/);
    expect(r('house', inland.gx, inland.gy)).toMatchObject({ ok: true, gx: inland.gx, gy: inland.gy });
    expect(r('house', inland.gx, inland.gy).door).toBeTruthy();
  });

  it('ช่องที่วางแล้วตัดทางเดิน (ทางเข้าซอยตัน) = ปิดทางเดินของเมือง ทั้งตรวจช่องเดียวและรายการรวม | ช่องปลายซอยวางได้', () => {
    const world = make(777, 48, 3);
    const kId = 'K1';
    const hall = townHallOf(world, kId);
    const free = (t) => t && t.owner === kId && t.terrain === 'grass' && !t.building && !t.object && !t.reserved && chebyshev(t.gx, t.gy, hall.gx, hall.gy) > W.town.plazaRadius + 1;
    // หาซอยตัน: c (ทางเข้า) → d (ปลาย) แล้วทำรอบ d ด้านอื่นเป็นน้ำ
    let found = null;
    for (const c of listBuildSites(world, kId, 'house', W)) {
      for (const [dx, dy] of NEIGHBORS4) {
        const d = getTile(world, c.gx + dx, c.gy + dy);
        if (!free(d)) continue;
        const walls = NEIGHBORS4.map(([ex, ey]) => getTile(world, d.gx + ex, d.gy + ey)).filter((t) => t && !(t.gx === c.gx && t.gy === c.gy));
        if (walls.length === 3 && walls.every(free)) { found = { c, d, walls }; break; }
      }
      if (found) break;
    }
    expect(found).toBeTruthy();
    for (const t of found.walls) t.terrain = 'water';
    const res = checkBuildSite(world, kId, 'house', found.c.gx, found.c.gy, W);
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/ปิดทางเดิน/);
    const listed = new Set(listBuildSites(world, kId, 'house', W).map(key));
    expect(listed.has(key(found.c))).toBe(false);
    expect(listed.has(key(found.d))).toBe(checkBuildSite(world, kId, 'house', found.d.gx, found.d.gy, W).ok);
    // ฟาร์มเดินผ่านได้ → วางที่ทางเข้าซอยได้
    expect(checkBuildSite(world, kId, 'farm', found.c.gx, found.c.gy, W).ok).toBe(true);
  });
});

// แผนที่ใหม่ต้องยุติธรรม (QA ผู้ใช้ "เช็คแผนที่ใหม่แบบละเอียด เรื่องน้ำ ทรัพยากร"): ทุกขนาด × 2–5 อาณาจักร × หลาย seed
describe('แผนที่ยุติธรรม: ภูเขา / แร่ทอง / ทรัพยากรใกล้เมือง / ไม่มีเกาะ', () => {
  const NEAR = 20; // ระยะเดินที่ถือว่าใกล้เมือง (ข้อกำหนด ai-01)
  const kindOf = (type) => kindOfObject(type);
  const walk = (world, start) => {
    const n = world.grid.length;
    const dist = Array.from({ length: n }, () => new Int32Array(n).fill(-1));
    const q = [[start.gx, start.gy]];
    dist[start.gx][start.gy] = 0;
    for (let i = 0; i < q.length; i++) {
      const [x, y] = q[i];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= n || ny >= n || dist[nx][ny] >= 0 || !isWalkable(world, nx, ny)) continue;
        dist[nx][ny] = dist[x][y] + 1;
        q.push([nx, ny]);
      }
    }
    return dist;
  };
  // ระยะเดินถึงวัตถุ = ระยะของตัวช่องหรือช่องข้างเคียงที่เดินได้
  const reach = (dist, gx, gy) => {
    let best = -1;
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const d = dist[gx + dx]?.[gy + dy];
      if (d !== undefined && d >= 0 && (best < 0 || d < best)) best = d;
    }
    return best;
  };
  // แผนที่ 28×28 5 อาณาจักร: เมืองกลางเดินถึงเกือบทั้งแผนที่ในระยะ 20 เติมให้เมืองมุมเท่าไรก็นับให้เมืองกลางด้วย → เกณฑ์หลวมกว่า
  const ratioLimit = (size, k) => (size < 40 && k >= 5 ? 2 : 1.51); // ข้อกำหนด ai-01: max/min ≤ ~1.5 (ไม่อ่านจาก balance เทสต์จะได้ไม่ผ่านเองเมื่อค่าปรับเปลี่ยน)

  for (const size of [28, 40, 48, 64]) {
    for (const k of [2, 3, 4, 5]) {
      it(`${size}×${size} ${k} อาณาจักร (3 seed)`, () => {
        for (const seed of [1000, 8919, 64352]) {
          const world = make(seed, size, k);
          const n = world.grid.length;
          const halls = {};
          let mountain = 0;
          for (const col of world.grid) for (const t of col) {
            if (t.building?.type === 'townhall') halls[t.building.kingdom] = t.building;
            if (t.terrain === 'mountain') mountain++;
          }
          expect(mountain, `ภูเขา seed ${seed}`).toBeGreaterThan(0);
          const dists = ids(k).map((id) => walk(world, halls[id].door));
          // ไม่มีเกาะ: หญ้าเดินได้ทุกช่องต้องมีอย่างน้อยหนึ่งเมืองเดินถึง | ทุกเมืองเดินถึงกัน
          for (let gx = 0; gx < n; gx++) for (let gy = 0; gy < n; gy++) {
            if (isWalkable(world, gx, gy)) expect(dists.some((d) => d[gx][gy] >= 0), `เกาะที่ ${gx},${gy} seed ${seed}`).toBe(true);
          }
          for (const id of ids(k)) expect(dists[0][halls[id].door.gx][halls[id].door.gy], `${id} ถูกตัดขาด seed ${seed}`).toBeGreaterThanOrEqual(0);
          // นับทรัพยากรที่เดินถึงในระยะ NEAR ต่ออาณาจักร
          const counts = dists.map(() => ({ tree: 0, stone: 0, berry: 0, herb: 0, fish_spot: 0, gold_ore: 0 }));
          for (let gx = 0; gx < n; gx++) for (let gy = 0; gy < n; gy++) {
            const o = world.grid[gx][gy].object;
            if (!o) continue;
            const kind = kindOf(o.type);
            dists.forEach((d, i) => { const r = reach(d, gx, gy); if (r >= 0 && r <= NEAR && kind in counts[i]) counts[i][kind]++; });
          }
          for (const [i, c] of counts.entries()) expect(c.gold_ore, `K${i + 1} แร่ทอง seed ${seed}`).toBeGreaterThanOrEqual(W.town.goldGuarantee.count);
          for (const kind of ['tree', 'stone', 'berry', 'herb', 'fish_spot']) {
            const v = counts.map((c) => c[kind]);
            expect(Math.min(...v), `${kind} ต่ำสุด seed ${seed}`).toBeGreaterThan(0);
            expect(Math.max(...v) / Math.min(...v), `${kind} max/min ${v.join(',')} seed ${seed}`).toBeLessThanOrEqual(ratioLimit(size, k));
          }
        }
      });
    }
  }

  it('สร้างซ้ำ seed เดิมได้แผนที่เดิมทุกช่อง (มีการเติมทรัพยากร/ภูเขาแบบผ่อน)', () => {
    expect(hashWorld(make(64352, 48, 5))).toBe(hashWorld(make(64352, 48, 5)));
    expect(hashWorld(make(1000, 28, 5))).toBe(hashWorld(make(1000, 28, 5)));
  });
});

// §20 ธีมโอเอซิสทะเลทราย: 7 เขตเป็นผืนธรรมชาติ เมืองเริ่มในเขตอยู่อาศัยได้ วัตถุตามเขต (ทรัพยากรเท่าเดิม)
describe('แผนที่ 7 เขต (§20)', () => {
  it.each([[28, 5], [40, 3], [48, 2], [48, 3], [48, 5], [64, 4]])('แผนที่ %i (%i เมือง): ทุกเมืองและอาณาเขตเริ่มต้นอยู่ในเขตอยู่อาศัยได้ | ทุกช่องมีเขตที่รู้จัก', (size, n) => {
    for (const seed of [11, 22, 33]) {
      const world = make(seed, size, n);
      for (const col of world.grid) for (const t of col) expect(BIOME_IDS, `${t.gx},${t.gy}`).toContain(t.biome);
      for (const kId of ids(n)) {
        const hall = townHallOf(world, kId);
        expect(HABITABLE_BIOMES, `${seed} ${kId}`).toContain(getTile(world, hall.gx, hall.gy).biome);
        const own = world.grid.flat().filter((t) => t.owner === kId);
        const habitable = own.filter((t) => HABITABLE_BIOMES.includes(t.biome)).length;
        expect(habitable / own.length, `${seed} ${kId} อาณาเขตเริ่มต้นเป็นเขตอยู่อาศัย`).toBeGreaterThanOrEqual(0.95);
      }
    }
  });

  it.each([[48, 3], [48, 4], [48, 5], [64, 3], [64, 5]])('แผนที่ %i (%i เมือง): มีครบทั้ง 7 เขต และแต่ละเขตเป็นผืน ไม่ใช่จุดกระจาย', (size, n) => {
    for (const seed of [11, 22, 33]) {
      const world = make(seed, size, n);
      const count = Object.fromEntries(BIOME_IDS.map((b) => [b, 0]));
      let sameNeighbor = 0, pairs = 0;
      for (const col of world.grid) {
        for (const t of col) {
          count[t.biome]++;
          const right = getTile(world, t.gx + 1, t.gy);
          if (right) { pairs++; if (right.biome === t.biome) sameNeighbor++; }
        }
      }
      for (const b of BIOME_IDS) expect(count[b], `${seed} ${b}`).toBeGreaterThan(size / 2);
      // ผืนต่อเนื่อง: ช่องติดกันเป็นเขตเดียวกันเกือบทั้งหมด (สุ่มรายช่องจะได้ราว 1/7)
      expect(sameNeighbor / pairs, `${seed}`).toBeGreaterThan(0.85);
    }
  });

  it('ต้นไม้/หินตรงกับเขตที่อยู่ (ทุ่งเกลือ = ผลึกเกลือ) และไม่สร้างต้นโอ๊กแบบเดิมแล้ว | ภูเขาอยู่ในหุบผา/ที่ราบสูงมากกว่าเขตเมือง', () => {
    const mountain = Object.fromEntries(BIOME_IDS.map((b) => [b, 0]));
    const area = Object.fromEntries(BIOME_IDS.map((b) => [b, 0]));
    for (const seed of [11, 22, 33, 44]) {
      const world = make(seed, 48, 3);
      for (const t of world.grid.flat()) {
        area[t.biome]++;
        if (t.terrain === 'mountain') mountain[t.biome]++;
        const type = t.object?.type;
        if (!type) continue;
        expect(type, `${t.gx},${t.gy}`).not.toBe('oak');
        if (kindOfObject(type) === 'tree') {
          const trees = W.objects[t.biome].trees.length ? W.objects[t.biome].trees : [W.objects.fallbackTree];
          expect(trees, `${t.biome} ${type}`).toContain(type);
        }
        if (kindOfObject(type) === 'stone') expect(type).toBe(t.biome === 'saltflat' ? 'salt_crystal' : 'stone');
      }
    }
    const share = (b) => mountain[b] / Math.max(1, area[b]);
    for (const hb of ['canyon', 'highland']) for (const town of HABITABLE_BIOMES) expect(share(hb), `${hb} vs ${town}`).toBeGreaterThan(share(town));
  });

  it('ทุกชนิดวัตถุให้ทรัพยากรที่ถูกต้อง และมีปริมาณในค่าสมดุล (ต้นไม้ชนิดใหม่ = ไม้เท่าเดิมต่อรอบ)', () => {
    for (const [type, o] of Object.entries(MAP_OBJECTS)) {
      if (type === 'fish_spot') continue;
      expect(['wood', 'stone', 'gold', 'food', 'herbs'], type).toContain(o.resource);
      expect(W.resources[type]?.amount, type).toBeGreaterThan(0);
      if (o.kind === 'tree') expect(o.resource).toBe('wood');
    }
    expect(MAP_OBJECTS.salt_crystal.resource).toBe('stone');
  });
});
