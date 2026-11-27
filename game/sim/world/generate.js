// ผู้ดูแล: ผู้ช่วย3 — สร้างแผนที่ใหม่ทั้งหมด (grid / agents / monsters / drops) แบบเล่นซ้ำได้จาก seed
// ใช้ RNG stream ของแผนที่: createRng(hashSeed(`${seed}:world`)) (ไม่ใช่ ctx.rng ของ sim) → seed เดิมได้แผนที่เดิมเสมอ
// สิ่งที่การันตี:
//   - ลานรอบศาลากลาง (Chebyshev ≤ plazaRadius) เป็นหญ้าเดินได้ ห้ามสร้าง และศาลากลางมีประตูบนลาน
//   - ทุกเมืองเดินถึงพื้นที่กว้างพอ และเดินถึงกันได้ (ขุดทางให้ถ้าถูกน้ำ/ภูเขากั้น)
//   - ทุกเมืองเดินถึงต้นไม้/หิน/เบอร์รี่/สมุนไพรขั้นต่ำในรัศมีที่กำหนด และมีบ่อปลาติดลาน
//   - เริ่มด้วยกระท่อมตามระดับความยาก (อย่างน้อย 1 หลัง) และชาวเมืองได้บ้านตามลำดับ
//   - มีภูเขาอย่างน้อย 1–2 ลูกแม้มีหลายอาณาจักร (ผ่อนขนาด/ระยะเป็นขั้น) | ไม่มีเกาะที่ไม่มีเมืองไหนเดินถึง
//   - ทุกอาณาจักรมีแร่ทองที่เดินถึง และทรัพยากรใกล้เมือง (ระยะเดิน ≤ 20) ต่างกันไม่เกิน maxRatio เท่า ต่อชนิด
//   - §20: 7 เขต (tile.biome) เป็นผืนธรรมชาติขอบกลืนกัน ทุกเมืองเริ่มในเขตอยู่อาศัยได้ (โอเอซิส/สะวันนา/ป่าปาล์ม)
//     ต้นไม้/หินหน้าตาตามเขต ให้ทรัพยากรเท่าเดิม | ภูเขาเอนไปทางหุบผา/ที่ราบสูง | ทะเลสาบมาก-น้อยตามเขต
import { BALANCE } from '@/game/config/balance';
import { createRng, hashSeed } from '@/game/core/rng';
import { nextId } from '@/game/core/ids';
import { START_MINUTES } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { KINGDOM_SPAWNS, MAP_SIZE, updateKingdomSpawnsForMapSize } from '@/game/core/map';
import { NEIGHBORS4, chebyshev, getTile, tileIsWalkable } from '@/game/sim/world/grid';
import { countReachable, findPath } from '@/game/sim/world/pathfinding';
import { findBuildSite, placeBuilding } from '@/game/sim/world/placement';
import { START_JOBS, createCitizen, pickCitizenName } from '@/game/sim/world/citizens';
import { BIOME_IDS, HABITABLE_BIOMES, kindOfObject } from '@/game/config/mapObjects';
import { assignHomes } from '@/game/sim/world/housing';

/** หมวดทรัพยากรที่การันตีต่อเมือง → ฟังก์ชันตรวจชนิดวัตถุ (ชนิด/หมวดมาจาก game/config/mapObjects.js) */
const CATEGORY_MATCH = {
  tree: (type) => kindOfObject(type) === 'tree',
  stone: (type) => kindOfObject(type) === 'stone' || type === 'gold_ore',
  berry: (type) => type === 'berry',
  herb: (type) => type === 'herb',
};

/** ต้นไม้ของเขตนี้ (หลายชนิด = สุ่ม) | เขตไม่มีต้นไม้ = fallbackTree */
function treeOf(biome, W, rng) {
  const list = W.objects[biome]?.trees;
  if (!list?.length) return W.objects.fallbackTree ?? 'pine';
  return list.length === 1 ? list[0] : rng.pick(list);
}
/** หินของเขตนี้ (ทุ่งเกลือ = ผลึกเกลือ) */
function stoneOf(biome, W, rng) {
  const list = W.objects[biome]?.stones;
  if (!list?.length) return 'stone';
  return list.length === 1 ? list[0] : rng.pick(list);
}
/** ชนิดวัตถุที่จะวางสำหรับหมวด kind บนช่อง t (เติมตอนการันตี/ความยุติธรรม) */
const typeForKind = (kind, t, W, rng) => (kind === 'tree' ? treeOf(t.biome, W, rng) : kind === 'stone' ? stoneOf(t.biome, W, rng) : kind);

// ---------------------------------------------------------------------------
// value noise แบบมี seed (เรียบกว่าการสุ่มรายช่อง ใช้กับ biome และทะเลสาบ)
// ---------------------------------------------------------------------------
function hash2(ix, iy, seed) {
  let h = (seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function valueNoise(x, y, seed) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}
const fbm = (x, y, seed) => 0.65 * valueNoise(x, y, seed) + 0.35 * valueNoise(x * 2.1 + 17.3, y * 2.1 - 9.1, seed ^ 0x9e3779b9);

function makeObject(type, worldBalance) {
  const cfg = worldBalance.resources[type];
  const amount = cfg ? cfg.amount : 999;
  return { type, amount, maxAmount: amount };
}

/** เปลี่ยนช่องให้เป็นหญ้าเดินได้ (ใช้ตอนเคลียร์เมืองและขุดทาง) */
function clearToGrass(tile) {
  tile.terrain = 'grass';
  tile.elevation = 0;
  tile.hasWaterfall = false;
}

/** ขุดทางรูปตัว L จาก a ไป b (ไม่แตะขอบแผนที่) */
function carveCorridor(world, a, b) {
  const size = world.grid.length;
  const visit = (gx, gy) => {
    if (gx <= 0 || gy <= 0 || gx >= size - 1 || gy >= size - 1) return;
    const t = world.grid[gx][gy];
    if (t.terrain !== 'grass') clearToGrass(t);
  };
  let { gx, gy } = a;
  while (gx !== b.gx) { visit(gx, gy); gx += Math.sign(b.gx - gx); }
  while (gy !== b.gy) { visit(gx, gy); gy += Math.sign(b.gy - gy); }
  visit(gx, gy);
}

/** ช่องเดินได้ทั้งหมดที่ไปถึงจาก start ภายในระยะ Chebyshev ≤ radius จาก center (BFS ธรรมดา ใช้ตอนสร้างโลกครั้งเดียว) */
function reachableWithin(world, start, center, radius) {
  const seen = new Set([`${start.gx},${start.gy}`]);
  const out = [start];
  for (let i = 0; i < out.length; i++) {
    const { gx, gy } = out[i];
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = gx + dx, ny = gy + dy;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (chebyshev(nx, ny, center.gx, center.gy) > radius) continue;
      const t = getTile(world, nx, ny);
      if (!tileIsWalkable(t)) continue;
      out.push({ gx: nx, gy: ny });
    }
  }
  return out;
}

const kindOf = (type) => kindOfObject(type);
const FISH_SPOT = () => ({ type: 'fish_spot', amount: 999, maxAmount: 999 });
const RING8 = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
/** บ่อรูปตัว L 3 ช่อง (ไม่มีน้ำช่องเดี่ยว) — ช่องแรก 2 ช่องมีจุดตกปลา */
const POND_SHAPE = [[0, 0], [1, 0], [0, 1]];
const POND_FISH = 2; // บ่อหน้าเมือง (แหล่งอาหารช่วงแรก) — ข้อยกเว้นของกฎเว้นระยะ
const FILL_POND_FISH = 1; // บ่อที่ขุดเพิ่มตอนเติมปลา: 1 จุด (ทุกช่องในบ่อ L ติดกัน 8 ทิศ)

/** มีจุดตกปลาอยู่ในช่องรอบๆ (8 ทิศ) ไหม — กฎเว้นระยะ ไม่ให้ทะเลสาบเต็มปลาทุกช่อง */
const fishNearby = (world, gx, gy) => RING8.some(([dx, dy]) => getTile(world, gx + dx, gy + dy)?.object?.type === 'fish_spot');

/** ช่องว่างสำหรับวางวัตถุ (หญ้า ไม่มีของ/อาคาร/ลาน และไม่ใช่รอบบ่อที่กันไว้) */
const isFreeGrass = (t) => !!t && t.terrain === 'grass' && !t.object && !t.building && !t.reserved && !t.keepClear;

/** ขุดบ่อ L ที่ (gx, gy) ได้ไหม: ทุกช่องว่าง และวงรอบบ่อเป็นหญ้าไม่มีอาคารทั้งหมด (เดินอ้อมได้เสมอ = ไม่ตัดทาง) */
function canDigPond(world, gx, gy) {
  const cells = POND_SHAPE.map(([dx, dy]) => getTile(world, gx + dx, gy + dy));
  if (!cells.every(isFreeGrass)) return false;
  const inPond = (x, y) => POND_SHAPE.some(([dx, dy]) => gx + dx === x && gy + dy === y);
  for (const [dx, dy] of POND_SHAPE) {
    for (const [rx, ry] of RING8) {
      const x = gx + dx + rx, y = gy + dy + ry;
      if (inPond(x, y)) continue;
      const n = getTile(world, x, y);
      if (!n || n.terrain !== 'grass' || n.building) return false;
    }
  }
  return true;
}

/** ขุดบ่อ L คืนจำนวนจุดตกปลาที่ได้ */
function digPond(world, gx, gy, fishCount) {
  POND_SHAPE.forEach(([dx, dy], i) => {
    const t = getTile(world, gx + dx, gy + dy);
    t.terrain = 'water';
    t.elevation = 0;
    t.object = i < fishCount ? FISH_SPOT() : null;
  });
  return Math.min(fishCount, POND_SHAPE.length);
}

/** น้ำกลุ่มเล็ก (< minSize ช่อง ไม่แตะขอบแผนที่) กลายเป็นหญ้า — ไม่มีรูน้ำช่องเดี่ยวกลางทุ่ง */
function removeSmallWater(world, minSize) {
  const size = world.grid.length;
  const seen = new Uint8Array(size * size);
  for (let gx = 0; gx < size; gx++) {
    for (let gy = 0; gy < size; gy++) {
      if (seen[gx * size + gy] || world.grid[gx][gy].terrain !== 'water') continue;
      const group = [[gx, gy]];
      seen[gx * size + gy] = 1;
      let edge = false;
      for (let i = 0; i < group.length; i++) {
        const [x, y] = group[i];
        if (Math.min(x, y, size - 1 - x, size - 1 - y) === 0) edge = true;
        for (const [dx, dy] of NEIGHBORS4) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size || seen[nx * size + ny] || world.grid[nx][ny].terrain !== 'water') continue;
          seen[nx * size + ny] = 1;
          group.push([nx, ny]);
        }
      }
      if (edge || group.length >= minSize) continue;
      for (const [x, y] of group) {
        const t = world.grid[x][y];
        t.terrain = 'grass';
        t.object = null;
      }
    }
  }
}

/** ระยะเดิน (4 ทิศ ช่องเดินได้) จาก start ไปทุกช่อง (-1 = ไปไม่ถึง) — ใช้ตอนสร้างโลกเท่านั้น */
function walkDistances(world, start) {
  const size = world.grid.length;
  const dist = new Int32Array(size * size).fill(-1);
  const first = start.gx * size + start.gy;
  dist[first] = 0;
  const queue = [first];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    const x = (cur / size) | 0, y = cur % size;
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = nx * size + ny;
      if (dist[ni] >= 0 || !tileIsWalkable(world.grid[nx][ny])) continue;
      dist[ni] = dist[cur] + 1;
      queue.push(ni);
    }
  }
  return dist;
}

/** ระยะเดินถึงวัตถุบนช่องนี้ = ระยะของตัวช่องหรือช่องข้างเคียงที่เดินได้ (ยืนข้างๆ แล้วเก็บ/ตกปลา) */
function reachDistOf(dist, size, gx, gy) {
  let best = -1;
  for (const [dx, dy] of [[0, 0], ...NEIGHBORS4]) {
    const nx = gx + dx, ny = gy + dy;
    if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
    const d = dist[nx * size + ny];
    if (d >= 0 && (best < 0 || d < best)) best = d;
  }
  return best;
}

/**
 * แผนที่เขต (§20): ใจกลางเขต = ศาลากลางทุกเมือง (เขตอยู่อาศัยได้ สลับกัน) + จุดสุ่มอื่นๆ ห่างกันราว cellSize
 * เขตที่อยู่อาศัยไม่ได้วางห่างเขตเมือง | ช่องแต่ละช่องเป็นของใจกลางที่ใกล้ที่สุดหลังบิดพิกัดด้วย noise (ขอบเป็นคลื่น)
 * เขตเมืองได้โบนัสระยะ (กว้างกว่า) และรัศมีเขตเมืองบังคับเป็นเขตของเมืองเสมอ
 * @returns {{ at: (gx: number, gy: number) => string, centers: { x: number, y: number, biome: string, town: boolean }[] }}
 */
function buildBiomes(rng, spawns, size, W, noiseSeed) {
  const B = W.map.biomes;
  const k = size / 48;
  const cell = B.cellSize * Math.sqrt(k);
  const habit = rng.shuffle([...HABITABLE_BIOMES]);
  const centers = spawns.map((sp, i) => ({ x: sp.gx, y: sp.gy, biome: habit[i % habit.length], town: true, bonus: B.townBonus * k }));
  const harshFree = (x, y) => spawns.every((sp) => Math.hypot(x - sp.gx, y - sp.gy) >= sp.radius + B.townMargin);
  const spaced = (x, y) => centers.every((c) => Math.hypot(x - c.x, y - c.y) >= cell * 0.75);
  const weighted = (ids) => {
    const total = ids.reduce((sum, id) => sum + (B.weights[id] ?? 1), 0);
    let r = rng.float(0, total);
    for (const id of ids) { r -= B.weights[id] ?? 1; if (r <= 0) return id; }
    return ids[ids.length - 1];
  };
  const harsh = BIOME_IDS.filter((b) => !HABITABLE_BIOMES.includes(b));
  // 1) เขตที่ต้องมี: หาที่ห่างเมือง (สุ่มหลายครั้ง ไม่ได้ = แผนที่แน่นเกิน ข้าม)
  for (const biome of rng.shuffle([...(B.mustHave ?? [])])) {
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = rng.int(1, size - 2), y = rng.int(1, size - 2);
      if (harshFree(x, y) && spaced(x, y)) { centers.push({ x, y, biome, town: false, bonus: 0 }); break; }
    }
  }
  // 2) เติมเขตสุ่มจนเต็มแผนที่ (ใกล้เมือง = เขตอยู่อาศัยได้เท่านั้น)
  const target = Math.max(centers.length + 2, Math.round((size / cell) ** 2));
  for (let attempt = 0; attempt < 600 && centers.length < target; attempt++) {
    const x = rng.int(0, size - 1), y = rng.int(0, size - 1);
    if (!spaced(x, y)) continue;
    const biome = harshFree(x, y) ? weighted([...harsh, ...HABITABLE_BIOMES]) : weighted(HABITABLE_BIOMES);
    centers.push({ x, y, biome, town: false, bonus: 0 });
  }
  // 3) ช่องละเขต: ใจกลางที่ใกล้สุดหลังบิดพิกัด
  const amp = B.warp * size;
  const ws = B.warpNoiseScale;
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const col = [];
    for (let gy = 0; gy < size; gy++) {
      // บิด 2 ชั้น: คลื่นใหญ่ (ผืนเขตไม่เป็นเหลี่ยม) + หยักละเอียด (ขอบกลืนกัน ไม่เป็นเส้นตรงยาว)
      const js = B.edgeJitterScale ?? 0.3, ja = B.edgeJitter ?? 0;
      const wx = gx + (fbm(gx * ws + 3.1, gy * ws - 7.7, noiseSeed ^ 0x2b7e1516) - 0.5) * 2 * amp + (valueNoise(gx * js + 41.7, gy * js - 3.3, noiseSeed ^ 0x15881ad7) - 0.5) * 2 * ja;
      const wy = gy + (fbm(gx * ws - 11.3, gy * ws + 5.9, noiseSeed ^ 0x7e151628) - 0.5) * 2 * amp + (valueNoise(gx * js - 9.1, gy * js + 27.5, noiseSeed ^ 0x3c6ef372) - 0.5) * 2 * ja;
      let best = null, bestScore = Infinity;
      for (const c of centers) {
        const score = Math.hypot(wx - c.x, wy - c.y) - c.bonus;
        if (score < bestScore) { bestScore = score; best = c; }
      }
      col.push(best.biome);
    }
    grid.push(col);
  }
  // 4) เขตเมืองบังคับ (รัศมีอาณาเขตเริ่มต้น + 1) — เมืองเริ่มในเขตอยู่อาศัยได้เสมอ
  spawns.forEach((sp, i) => {
    const r = sp.radius + 1;
    for (let gx = Math.max(0, sp.gx - r); gx <= Math.min(size - 1, sp.gx + r); gx++) {
      for (let gy = Math.max(0, sp.gy - r); gy <= Math.min(size - 1, sp.gy + r); gy++) {
        if (Math.hypot(gx - sp.gx, gy - sp.gy) <= r) grid[gx][gy] = centers[i].biome;
      }
    }
  });
  return { at: (gx, gy) => grid[gx]?.[gy] ?? 'oasis', centers };
}

/**
 * วางหน้าผา/ภูเขา: ตามเงื่อนไขเดิมก่อน (ห่างเขตเมือง) ถ้าได้น้อยกว่าขั้นต่ำ ผ่อนรัศมี/ระยะห่างเป็นขั้น
 * แล้วสุดท้ายสแกนทุกตำแหน่งหาช่องว่างระหว่างเมืองที่กว้างที่สุด (แผนที่ 5 อาณาจักรเดิมไม่มีภูเขาเลย)
 */
function placeCliffs(rng, spawns, size, W, scale, biomes = null) {
  const M = W.map;
  const bias = (x, y) => (biomes ? (M.biomes?.cliffBias?.[biomes.at(x, y)] ?? 1) : 1);
  const baseRadius = M.cliffRadius * scale;
  const cliffs = [];
  const fits = (cx, cy, r, clearance) => spawns.every((sp) => Math.hypot(cx - sp.gx, cy - sp.gy) > sp.radius + r + clearance)
    && cliffs.every((c) => Math.hypot(cx - c.x, cy - c.y) > r + c.r + 2);
  const add = (cx, cy, r) => cliffs.push({ x: cx, y: cy, r, wfDx: rng.int(-1, 1) });
  const randomTry = (radius, clearance, attempts, vary = false) => {
    for (let attempt = 0; attempt < attempts; attempt++) {
      // ขนาดต่างกันในแต่ละลูก (ลูกปกติเท่านั้น ขั้นผ่อนใช้ขนาดคงที่)
      const r = vary ? radius * rng.float(M.cliffSizeVary?.[0] ?? 1, M.cliffSizeVary?.[1] ?? 1) : radius;
      const cx = rng.int(Math.ceil(r) + 2, size - Math.ceil(r) - 3);
      const cy = rng.int(Math.ceil(r) + 2, size - Math.ceil(r) - 3);
      if (fits(cx, cy, r, clearance)) { add(cx, cy, r); return true; }
    }
    return false;
  };
  const minR = M.cliffMinRadius ?? 2;
  // ใจกลางเขตภูเขา (หุบผา = เมซา, ที่ราบสูง = ยอดหิมะ) ได้ลองวางก่อน
  const mountainCenters = (biomes?.centers ?? []).filter((c) => (M.biomes?.mountainBiomes ?? []).includes(c.biome));
  // (ไม่นับรวมในโควตา cliffCount — หุบผา/ที่ราบสูงมีภูเขาของตัวเองเสมอถ้าวางได้)
  for (const c of mountainCenters) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const r = Math.max(minR, baseRadius) * rng.float(M.cliffSizeVary?.[0] ?? 1, M.cliffSizeVary?.[1] ?? 1);
      const cx = Math.round(c.x + rng.float(-2, 2)), cy = Math.round(c.y + rng.float(-2, 2));
      if (cx < Math.ceil(r) + 2 || cy < Math.ceil(r) + 2 || cx > size - Math.ceil(r) - 3 || cy > size - Math.ceil(r) - 3) continue;
      if (fits(cx, cy, r, M.cliffClearanceFromTown)) { add(cx, cy, r); break; }
    }
  }
  // ที่เหลือสุ่ม: ยอมรับตามโอกาสของเขต (ทะเลทราย/สะวันนามีบ้าง โอเอซิส/ป่าน้อยมาก)
  const fromCenters = cliffs.length;
  for (let i = 0; i < M.cliffCount - Math.min(fromCenters, 1); i++) {
    for (let attempt = 0; attempt < 60; attempt++) {
      const r = Math.max(minR, baseRadius) * rng.float(M.cliffSizeVary?.[0] ?? 1, M.cliffSizeVary?.[1] ?? 1);
      const cx = rng.int(Math.ceil(r) + 2, size - Math.ceil(r) - 3);
      const cy = rng.int(Math.ceil(r) + 2, size - Math.ceil(r) - 3);
      if (fits(cx, cy, r, M.cliffClearanceFromTown) && rng.chance(bias(cx, cy))) { add(cx, cy, r); break; }
    }
  }

  const minCliffs = size >= (M.cliffLargeMapFrom ?? Infinity) ? (M.cliffMinLarge ?? 1) : (M.cliffMinSmall ?? 0);
  for (const [frac, clearance] of M.cliffRelax ?? []) {
    while (cliffs.length < minCliffs && randomTry(Math.max(minR, baseRadius * frac), clearance, 80));
  }
  // สแกนแบบกำหนดผลได้: ตำแหน่งที่ห่างเขตเมือง/ภูเขาอื่นมากที่สุด (รัศมีขั้นสุดท้าย)
  const relax = M.cliffRelax ?? [];
  const [lastFrac, lastClear] = relax.length ? relax[relax.length - 1] : [1, M.cliffClearanceFromTown];
  const r = Math.max(minR, baseRadius * lastFrac);
  while (cliffs.length < minCliffs) {
    let best = null;
    for (let cx = Math.ceil(r) + 2; cx <= size - Math.ceil(r) - 3; cx++) {
      for (let cy = Math.ceil(r) + 2; cy <= size - Math.ceil(r) - 3; cy++) {
        const margin = Math.min(
          ...spawns.map((sp) => Math.hypot(cx - sp.gx, cy - sp.gy) - (sp.radius + r + lastClear)),
          ...cliffs.map((c) => Math.hypot(cx - c.x, cy - c.y) - (r + c.r + 2)),
        );
        if (margin > 0 && (!best || margin > best.margin)) best = { cx, cy, margin };
      }
    }
    if (!best) break;
    add(best.cx, best.cy, r);
  }
  return cliffs;
}

/** เกาะ (หญ้าที่ไม่มีเมืองไหนเดินถึง): เล็ก = ถมเป็นน้ำ (ของบนเกาะหายไปด้วย) | ใหญ่ = ขุดทางไปเมืองที่ใกล้ที่สุด */
function fixIslands(world, spawns, plazaOf, maxFill) {
  const size = world.grid.length;
  const reached = new Uint8Array(size * size);
  for (const sp of spawns) {
    const dist = walkDistances(world, plazaOf(sp));
    for (let i = 0; i < dist.length; i++) if (dist[i] >= 0) reached[i] = 1;
  }
  const seen = new Uint8Array(size * size);
  for (let gx = 0; gx < size; gx++) {
    for (let gy = 0; gy < size; gy++) {
      const idx = gx * size + gy;
      if (reached[idx] || seen[idx] || !tileIsWalkable(world.grid[gx][gy])) continue;
      const island = [idx];
      seen[idx] = 1;
      for (let i = 0; i < island.length; i++) {
        const x = (island[i] / size) | 0, y = island[i] % size;
        for (const [dx, dy] of NEIGHBORS4) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const ni = nx * size + ny;
          if (seen[ni] || reached[ni] || !tileIsWalkable(world.grid[nx][ny])) continue;
          seen[ni] = 1;
          island.push(ni);
        }
      }
      if (island.length <= maxFill) {
        for (const i of island) {
          const t = world.grid[(i / size) | 0][i % size];
          t.terrain = 'water';
          t.elevation = 0;
          t.object = null;
        }
      } else {
        const a = { gx: (island[0] / size) | 0, gy: island[0] % size };
        let near = spawns[0];
        for (const sp of spawns) if (Math.hypot(a.gx - sp.gx, a.gy - sp.gy) < Math.hypot(a.gx - near.gx, a.gy - near.gy)) near = sp;
        carveCorridor(world, a, plazaOf(near));
      }
    }
  }
}

/**
 * ช่องหญ้าว่างที่วางวัตถุได้สำหรับอาณาจักร sp (ระยะเดิน lo–hi จากประตูศาลากลาง)
 * เรียงตาม: ไม่มีใครอื่นเดินถึง → อาณาจักรอื่น (ที่ไม่ใช่ตัวมากสุด) เดินถึงด้วย → อาณาจักรที่มากสุดเดินถึงด้วย
 * แล้วรองลงมาตามเจ้าของช่อง (นอกเขตทุกเมือง → เขตตัวเอง → เขตคนอื่น) | strict = ตัดช่องที่อาณาจักรมากสุดเดินถึง
 */
function freeSpots(world, sp, dist, lo, hi, spawns, clearRadius, rng, { otherDists = [], avoidDists = [], strict = false } = {}) {
  const size = world.grid.length;
  const reaches = (list, idx) => list.some((od) => od[idx] >= 0 && od[idx] <= hi);
  const out = [];
  for (let gx = 0; gx < size; gx++) {
    for (let gy = 0; gy < size; gy++) {
      const idx = gx * size + gy;
      const d = dist[idx];
      if (d < lo || d > hi) continue;
      const t = world.grid[gx][gy];
      if (!isFreeGrass(t)) continue;
      if (spawns.some((o) => chebyshev(gx, gy, o.gx, o.gy) <= clearRadius + 1)) continue;
      const share = reaches(avoidDists, idx) ? 2 : reaches(otherDists, idx) ? 1 : 0;
      if (strict && share === 2) continue;
      out.push({ t, share });
    }
  }
  rng.shuffle(out);
  const ownerRank = (t) => (!t.owner ? 0 : t.owner === sp.id ? 1 : 2);
  return out.sort((a, b) => a.share * 3 + ownerRank(a.t) - (b.share * 3 + ownerRank(b.t))).map((x) => x.t);
}

/** นับวัตถุแต่ละชนิดที่แต่ละอาณาจักรเดินถึงในระยะ ≤ radius */
function nearCounts(world, dists, kinds, radius) {
  const size = world.grid.length;
  const counts = dists.map(() => Object.fromEntries(kinds.map((k) => [k, 0])));
  for (let gx = 0; gx < size; gx++) {
    for (let gy = 0; gy < size; gy++) {
      const o = world.grid[gx][gy].object;
      if (!o) continue;
      const kind = kindOf(o.type);
      if (!(kind in counts[0])) continue;
      dists.forEach((dist, i) => {
        const d = reachDistOf(dist, size, gx, gy);
        if (d >= 0 && d <= radius) counts[i][kind]++;
      });
    }
  }
  return counts;
}

/**
 * เติมทรัพยากรให้อาณาจักรที่ได้น้อย จนทุกอาณาจักรมีอย่างน้อย max / maxRatio ต่อชนิด (ระยะเดิน ≤ radius)
 * กันค่าสูงสุดพอง: ของที่เติมให้คนหนึ่งเลี่ยงช่องที่อาณาจักร "มากสุดของชนิดนั้น" เดินถึง (ทุกรอบยกเว้นรอบสุดท้าย)
 * จุดตกปลา: เติมในน้ำที่เดินถึงก่อน แล้วค่อยขุดบ่อเดี่ยวที่ล้อมด้วยหญ้าทั้ง 8 ทิศ (ไม่ตัดทางเดิน)
 */
function balanceNearResources(world, spawns, plazaOf, F, W, clearRadius, rng) {
  const size = world.grid.length;
  const passes = F.passes ?? 4;
  const targets = {};
  for (let pass = 0; pass < passes; pass++) {
    const dists = spawns.map((sp) => walkDistances(world, plazaOf(sp)));
    const counts = nearCounts(world, dists, F.kinds, F.radius);
    const strict = pass < passes - 1;
    let added = 0;
    for (const kind of F.kinds) {
      const top = Math.max(...counts.map((c) => c[kind]));
      targets[kind] = Math.max(targets[kind] ?? 0, Math.ceil(top / F.maxRatio), F.minPerKind?.[kind] ?? 0);
      const topIdx = counts.map((c, j) => (c[kind] >= top ? j : -1)).filter((j) => j >= 0);
      spawns.forEach((sp, i) => {
        let need = targets[kind] - counts[i][kind];
        if (need <= 0) return;
        const otherDists = dists.filter((_, j) => j !== i && !topIdx.includes(j));
        const avoidDists = dists.filter((_, j) => j !== i && topIdx.includes(j));
        const opts = { otherDists, avoidDists, strict };
        if (kind === 'fish_spot') {
          const reachBy = (list, gx, gy) => list.some((od) => { const x = reachDistOf(od, size, gx, gy); return x >= 0 && x <= F.radius; });
          const water = [];
          for (let gx = 0; gx < size; gx++) {
            for (let gy = 0; gy < size; gy++) {
              const t = world.grid[gx][gy];
              if (t.terrain !== 'water' || t.object || t.hasWaterfall) continue;
              const d = reachDistOf(dists[i], size, gx, gy);
              if (d < 0 || d > F.radius) continue;
              const share = reachBy(avoidDists, gx, gy) ? 2 : reachBy(otherDists, gx, gy) ? 1 : 0;
              if (strict && share === 2) continue;
              const edge = Math.min(gx, gy, size - 1 - gx, size - 1 - gy) === 0 ? 1 : 0;
              water.push({ t, d, share, edge });
            }
          }
          rng.shuffle(water);
          // วงขอบแผนที่ใช้ทีหลัง (ไม่ให้กลับไปเป็นลายปลาเรียงรอบขอบ)
          water.sort((a, b) => a.share - b.share || a.edge - b.edge || a.d - b.d);
          // 1) น้ำที่ไม่ติดจุดปลาอื่น (เช็คใหม่ทุกครั้ง เพราะจุดที่เพิ่งวางก็นับ)
          for (const { t } of water) {
            if (need <= 0) break;
            if (t.object || fishNearby(world, t.gx, t.gy)) continue;
            t.object = FISH_SPOT();
            need--; added++;
          }
          // 2) ขุดบ่อ L ใหม่
          for (const t of freeSpots(world, sp, dists[i], F.minDist, F.radius, spawns, clearRadius, rng, opts)) {
            if (need <= 0) break;
            if (!canDigPond(world, t.gx, t.gy)) continue;
            const got = digPond(world, t.gx, t.gy, Math.min(FILL_POND_FISH, need));
            need -= got; added += got;
          }
          // 3) ทางสุดท้าย: น้ำที่ติดจุดปลาอื่น
          for (const { t } of water) {
            if (need <= 0) break;
            if (t.object) continue;
            t.object = FISH_SPOT();
            need--; added++;
          }
          return;
        }
        for (const t of freeSpots(world, sp, dists[i], F.minDist, F.radius, spawns, clearRadius, rng, opts)) {
          if (need <= 0) break;
          t.object = makeObject(typeForKind(kind, t, W, rng), W);
          need--; added++;
        }
      });
    }
    if (!added && !strict) break;
  }
}

/** แร่ทองอย่างน้อย G.count ก้อนที่แต่ละอาณาจักรเดินถึงในระยะ ≤ G.maxDist (วางที่ระยะ G.minDist ขึ้นไปถ้าทำได้) */
function guaranteeGold(world, spawns, plazaOf, G, W, plazaRadius, clearRadius, rng) {
  const size = world.grid.length;
  for (const sp of spawns) {
    const dist = walkDistances(world, plazaOf(sp));
    let have = 0;
    for (let gx = 0; gx < size; gx++) {
      for (let gy = 0; gy < size; gy++) {
        if (world.grid[gx][gy].object?.type !== 'gold_ore') continue;
        const d = reachDistOf(dist, size, gx, gy);
        if (d >= 0 && d <= G.maxDist) have++;
      }
    }
    if (have >= G.count) continue;
    let spots = freeSpots(world, sp, dist, G.minDist, Math.max(G.minDist, G.maxDist - (G.margin ?? 4)), spawns, clearRadius, rng);
    if (spots.length < G.count - have) spots = freeSpots(world, sp, dist, G.minDist, G.maxDist, spawns, clearRadius, rng);
    if (spots.length < G.count - have) spots = freeSpots(world, sp, dist, plazaRadius + 2, G.maxDist, spawns, clearRadius, rng);
    for (let n = have; n < G.count && spots.length; n++) spots.shift().object = makeObject('gold_ore', W);
  }
}

/**
 * สร้างโลกใหม่ทั้งหมด (แทนข้อมูลเดิมใน world)
 * @param {object} world ภาชนะข้อมูลโลก ({ grid, agents, monsters, drops } ในเกมคือ isoWorld)
 * @param {{ seed: number|string, mapSize?: number, kingdomIds?: string[], difficulty?: 'normal'|'rich'|'hard',
 *   minutes?: number, balance?: object }} options
 * @returns {object} world
 */
export function generateWorld(world, options = {}) {
  const balance = options.balance ?? BALANCE;
  const W = balance.world;
  const seed = options.seed ?? gameState.seed;
  const kingdomIds = options.kingdomIds?.length ? options.kingdomIds : Object.keys(gameState.kingdoms);
  const difficulty = options.difficulty ?? 'normal';
  const minutes = options.minutes ?? gameState.minutes ?? START_MINUTES;

  const requestedSize = Math.round(Number(options.mapSize ?? gameState.mapSize) || W.map.defaultSize);
  updateKingdomSpawnsForMapSize(Math.max(W.map.minSize, Math.min(W.map.maxSize, requestedSize)), kingdomIds);
  const size = MAP_SIZE;
  const spawns = kingdomIds.map((id) => ({ id, ...KINGDOM_SPAWNS[id] }));
  const rng = createRng(hashSeed(`${seed}:world`));
  const noiseSeed = rng.int(0, 0x7fffffff);
  const scale = size / 48;

  // ---- เขตภูมิประเทศ (§20) แล้วหน้าผา/น้ำตก: วางห่างจากเมือง เอนไปทางเขตภูเขา (ผ่อนเป็นขั้นจนได้ขั้นต่ำ) ----
  const biomes = buildBiomes(rng, spawns, size, W, noiseSeed);
  const cliffs = placeCliffs(rng, spawns, size, W, scale, biomes);
  const nearTown = (gx, gy, extra) => spawns.some((s) => chebyshev(gx, gy, s.gx, s.gy) <= W.town.clearRadius + extra);

  // ---- ภูมิประเทศ + วัตถุ ----
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const column = [];
    for (let gy = 0; gy < size; gy++) {
      const distEdge = Math.min(gx, gy, size - 1 - gx, size - 1 - gy);
      const deco = rng.next();
      const biome = biomes.at(gx, gy);

      let terrain = 'grass';
      let elevation = 0;
      let hasWaterfall = false;
      let nearCliff = false;
      for (const c of cliffs) {
        const d = Math.hypot(gx - c.x, gy - c.y);
        // รัศมีแกนภูเขาแกว่ง ±(cliffRoughness/2) ตาม noise → ก้อนขอบขรุขระ ไม่เป็นวงกลม/กากบาท
        const rough = 1 + (valueNoise(gx * 0.6 + c.x * 3.7, gy * 0.6 - c.y * 2.9, noiseSeed ^ 0x6b43a9) - 0.5) * (W.map.cliffRoughness ?? 0);
        // แกนขั้นต่ำ: แผนที่เล็กได้ภูเขาอย่างน้อย ~9 ช่อง ไม่ใช่กากบาท 5 ช่อง
        if (d <= Math.max(c.r * W.map.cliffCoreFrac, W.map.cliffMinCore ?? 0) * rough) {
          terrain = 'mountain';
          elevation = W.map.cliffElevation;
          if (Math.abs(gx - (c.x + c.wfDx)) <= 1 && gy >= c.y) hasWaterfall = true;
          break;
        } else if (d <= c.r) {
          nearCliff = true;
          if (gy > c.y && Math.abs(gx - (c.x + c.wfDx)) <= 1) terrain = 'water';
        }
      }
      if (terrain === 'grass') {
        const lake = fbm(gx * W.map.lakeNoiseScale + 101.7, gy * W.map.lakeNoiseScale - 33.3, noiseSeed ^ 0x51ed27);
        if (distEdge === 0) terrain = 'water';
        else if (distEdge > 2 && !nearTown(gx, gy, 3) && lake > W.map.lakeThreshold + (W.map.biomes?.lakeShift?.[biome] ?? 0)) terrain = 'water';
      }

      let object = null;
      if (terrain === 'water') {
        // วงน้ำรอบขอบแผนที่: ปลาน้อย (เดิม 45% เห็นเป็นลายเรียงรอบขอบ และตกได้ทุกที่ริมขอบ)
        const fishMult = distEdge === 0 ? 1 : (W.map.biomes?.fishMult?.[biome] ?? 1); // ทะเลสาบเกลือไม่มีปลา
        const fishHere = rng.chance((distEdge === 0 ? (W.map.edgeFishSpotChance ?? W.map.fishSpotChance) : W.map.fishSpotChance) * fishMult);
        // เว้นระยะ: ไม่วางติดจุดปลาที่สร้างไปแล้ว (ช่องที่ยังไม่สร้างจะเช็คกับช่องนี้ตอนถึงคิวของมัน)
        const prev = grid[gx - 1];
        const touching = (prev && [gy - 1, gy, gy + 1].some((y) => prev[y]?.object?.type === 'fish_spot')) || column[gy - 1]?.object?.type === 'fish_spot';
        if (fishHere && !touching) object = FISH_SPOT();
      } else if (terrain === 'grass') {
        if (nearCliff && rng.chance(W.objects.nearCliffOre)) {
          object = makeObject(rng.chance(W.objects.nearCliffGoldShare) ? 'gold_ore' : stoneOf(biome, W, rng), W);
        } else {
          const p = W.objects[biome] ?? W.objects.oasis;
          const r = rng.next();
          let acc = p.tree ?? 0;
          if (r < acc) object = makeObject(treeOf(biome, W, rng), W);
          else if (r < (acc += p.stone ?? 0)) object = makeObject(stoneOf(biome, W, rng), W);
          else if (r < (acc += p.berry ?? 0)) object = makeObject('berry', W);
          else if (r < (acc += p.herb ?? 0)) object = makeObject('herb', W);
          else if (r < (acc += p.gold ?? 0)) object = makeObject('gold_ore', W);
        }
      }
      column.push({ gx, gy, terrain, biome, deco, elevation, hasWaterfall, object, building: null, owner: null, explored: false, reserved: null });
    }
    grid.push(column);
  }
  world.grid = grid;
  removeSmallWater(world, W.map.minWaterGroup ?? 1);
  world.agents = [];
  world.monsters = [];
  world.drops = [];

  // ---- เมือง: เคลียร์พื้นที่ ลาน ศาลากลาง บ่อปลา ----
  const { plazaRadius, clearRadius } = W.town;
  for (const s of spawns) {
    for (let dx = -clearRadius; dx <= clearRadius; dx++) {
      for (let dy = -clearRadius; dy <= clearRadius; dy++) {
        const t = getTile(world, s.gx + dx, s.gy + dy);
        if (!t) continue;
        clearToGrass(t);
        t.object = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) <= plazaRadius && (dx || dy)) t.reserved = 'plaza';
      }
    }
    const hallTile = getTile(world, s.gx, s.gy);
    hallTile.building = { id: nextId('bld'), type: 'townhall', kingdom: s.id, door: { gx: s.gx, gy: s.gy + 1 }, gx: s.gx, gy: s.gy };
    const [px, py] = W.town.pondOffset;
    const pondCells = POND_SHAPE.map(([dx, dy]) => getTile(world, s.gx + px + dx, s.gy + py + dy))
      .filter((t) => t && !t.building && !t.reserved && t.terrain !== 'mountain');
    pondCells.forEach((t, i) => {
      t.terrain = 'water';
      t.elevation = 0;
      t.object = i < POND_FISH ? FISH_SPOT() : null;
    });
    // เคลียร์วัตถุรอบบ่อ 1 วง (+1 ด้าน gx+1/gy+1 ที่ตัววาดวาดทับหน้าบ่อ) และกันไม่ให้ขั้นตอนหลังวางของกลับมา
    const [clo, chi] = W.town.pondClearRing ?? [1, 2];
    for (const p of pondCells) {
      for (let dx = -clo; dx <= chi; dx++) {
        for (let dy = -clo; dy <= chi; dy++) {
          const t = getTile(world, p.gx + dx, p.gy + dy);
          if (!t || t.terrain === 'water' || t.building) continue;
          t.object = null;
          t.keepClear = true;
        }
      }
    }
  }

  // ---- อาณาเขตเริ่มต้น (ไม่แย่งช่องที่มีเจ้าของแล้ว) ----
  for (const s of spawns) {
    for (let gx = s.gx - s.radius; gx <= s.gx + s.radius; gx++) {
      for (let gy = s.gy - s.radius; gy <= s.gy + s.radius; gy++) {
        const t = getTile(world, gx, gy);
        if (t && !t.owner && Math.hypot(gx - s.gx, gy - s.gy) <= s.radius) {
          t.owner = s.id;
          t.explored = true;
        }
      }
    }
  }

  // ---- ทุกเมืองต้องเดินถึงพื้นที่กว้างพอ และเดินถึงกันได้ ----
  const center = { gx: Math.floor(size / 2), gy: Math.floor(size / 2) };
  const plazaOf = (s) => ({ gx: s.gx, gy: s.gy + 1 });
  for (const s of spawns) {
    if (countReachable(world, plazaOf(s)) < W.town.minWalkableArea) carveCorridor(world, plazaOf(s), center);
  }
  for (let i = 1; i < spawns.length; i++) {
    if (!findPath(world, plazaOf(spawns[0]), plazaOf(spawns[i]), { maxNodes: size * size, allowGoalBlocked: false })) {
      carveCorridor(world, plazaOf(spawns[i]), plazaOf(spawns[0]));
    }
  }
  fixIslands(world, spawns, plazaOf, W.map.islandFillMax ?? 12);

  // ---- การันตีทรัพยากรที่เดินถึงได้ของทุกเมือง ----
  const { guaranteeRadius, guaranteed } = W.town;
  for (const s of spawns) {
    const reachable = reachableWithin(world, plazaOf(s), s, guaranteeRadius);
    const counts = Object.fromEntries(Object.keys(guaranteed).map((c) => [c, 0]));
    const free = [];
    for (const p of reachable) {
      const t = world.grid[p.gx][p.gy];
      if (t.object) {
        for (const [cat, match] of Object.entries(CATEGORY_MATCH)) if (match(t.object.type)) counts[cat]++;
      } else if (!t.building && !t.reserved && !t.keepClear && chebyshev(p.gx, p.gy, s.gx, s.gy) > plazaRadius + 1) {
        free.push(t);
      }
    }
    rng.shuffle(free);
    for (const [cat, need] of Object.entries(guaranteed)) {
      for (let n = counts[cat]; n < need && free.length; n++) {
        const t = free.pop();
        t.object = makeObject(typeForKind(cat, t, W, rng), W);
      }
    }
  }

  // ---- กระท่อมเริ่มต้น ----
  const hutCount = Math.max(1, W.town.startHuts[difficulty] ?? W.town.startHuts.normal);
  for (const s of spawns) {
    for (let i = 0; i < hutCount; i++) {
      // บ้านเริ่มต้น = บ้านระดับ 1 (§18 แทนกระท่อมเดิม)
      const site = findBuildSite(world, s.id, 'house', W);
      if (!site.ok) break;
      placeBuilding(world, s.id, 'house', site, { id: nextId('bld'), claimRadius: 0, level: 1 });
    }
  }

  // ---- แร่ทองที่เดินถึงทุกอาณาจักร (ไม่ขึ้นกับภูเขา) + ทรัพยากรใกล้เมืองยุติธรรม ----
  // หลังวางกระท่อม: อาคารกั้นทางเดิน ระยะเดินต้องวัดจากแผนที่สุดท้าย
  if (W.town.goldGuarantee?.count > 0) guaranteeGold(world, spawns, plazaOf, W.town.goldGuarantee, W, plazaRadius, clearRadius, rng);
  if (W.town.fairness && spawns.length > 1) balanceNearResources(world, spawns, plazaOf, W.town.fairness, W, clearRadius, rng);

  // ---- ชาวเมืองเริ่มต้น (ยืนบนลาน) ----
  for (const s of spawns) {
    const plaza = [];
    for (let dx = -plazaRadius; dx <= plazaRadius; dx++) {
      for (let dy = -plazaRadius; dy <= plazaRadius; dy++) {
        const t = getTile(world, s.gx + dx, s.gy + dy);
        if (t?.reserved === 'plaza' && tileIsWalkable(t)) plaza.push(t);
      }
    }
    for (let i = 0; i < W.town.startCitizens; i++) {
      const spot = plaza[i % plaza.length] ?? { gx: s.gx, gy: s.gy + 1 };
      world.agents.push(createCitizen({
        id: nextId('agent'),
        name: pickCitizenName(rng, world.agents),
        kingdom: s.id,
        gx: spot.gx,
        gy: spot.gy,
        age: rng.int(W.town.startAgeMin, W.town.startAgeMax),
        minutes,
        job: START_JOBS[i % START_JOBS.length],
        rng,
        balance,
      }));
    }
    assignHomes(world, s.id);
  }

  // ---- มอนสเตอร์เริ่มต้น (ชนิดมาจาก balance.guild.monsterTypes ของระบบกิลด์) ----
  const monsterTypes = balance.guild?.monsterTypes ?? [];
  if (monsterTypes.length) {
    const count = Math.max(balance.world.monsters.initialMin, Math.round(size * balance.world.monsters.initialFactor));
    for (let m = 0; m < count; m++) {
      for (let attempt = 0; attempt < 30; attempt++) {
        const gx = rng.int(3, size - 4), gy = rng.int(3, size - 4);
        const t = getTile(world, gx, gy);
        if (!tileIsWalkable(t) || t.reserved) continue;
        if (spawns.some((s) => Math.hypot(gx - s.gx, gy - s.gy) < balance.world.monsters.safeDistanceFromTown)) continue;
        const pick = rng.pick(monsterTypes);
        world.monsters.push({
          id: nextId('mon'), type: pick.type, name: pick.name, gx, gy,
          hp: pick.hp, maxHp: pick.maxHp ?? pick.hp, atk: pick.atk, tier: pick.tier,
          hitFlash: 0, animOffset: rng.float(0, 6),
        });
        break;
      }
    }
  }
  for (const col of world.grid) for (const t of col) delete t.keepClear;
  return world;
}
