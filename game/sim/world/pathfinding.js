// ผู้ดูแล: ผู้ช่วย3 — หาเส้นทางบนกริด 4 ทิศ
// - findPath: A* + binary heap บน typed array (ใช้ซ้ำทุกครั้ง ไม่จองหน่วยความจำใหม่) แทนของเดิมที่ sort/find ทุกรอบ (O(n²))
// - findNearest: BFS หาเป้าหมายที่ใกล้ที่สุดตามเงื่อนไข และได้เส้นทางไปด้วยในรอบเดียว (ไม่ต้องสแกนทั้งแผนที่แล้ว A* ซ้ำ)
// ลำดับการขยายโหนดคงที่ ผลจึงเหมือนเดิมทุกครั้งเมื่อแผนที่เหมือนเดิม
// path ที่คืน = [{gx, gy}, ...] ไม่รวมจุดเริ่ม รวมจุดหมาย | [] = อยู่ที่จุดหมายแล้ว | null = ไปไม่ถึง (หรือเกินงบโหนด)
import { NEIGHBORS4, getTile, tileIsWalkable } from '@/game/sim/world/grid';

// ---- buffer ที่ใช้ซ้ำ (cache ภายในโมดูล สร้างใหม่ได้เสมอ ไม่ใช่ state ของเกม) ----
let capacity = 0;
let gScore = new Int32Array(0);
let parent = new Int32Array(0);
let seenStamp = new Uint32Array(0);
let closedStamp = new Uint32Array(0);
let heapNodes = new Int32Array(0);
let heapKeys = new Float64Array(0);
let queue = new Int32Array(0);
let stamp = 0;

function ensureCapacity(n) {
  if (n > capacity) {
    capacity = n;
    gScore = new Int32Array(n);
    parent = new Int32Array(n);
    seenStamp = new Uint32Array(n);
    closedStamp = new Uint32Array(n);
    queue = new Int32Array(n);
    // A* แบบ lazy (ใส่ซ้ำได้) ขนาด heap จึงอาจเกิน n
    heapNodes = new Int32Array(n * 4);
    heapKeys = new Float64Array(n * 4);
  }
  stamp++;
  if (stamp >= 0xfffffff0) {
    seenStamp.fill(0);
    closedStamp.fill(0);
    stamp = 1;
  }
}

// ---- binary min-heap (key, node) ----
let heapSize = 0;
function heapPush(node, key) {
  if (heapSize >= heapNodes.length) {
    const nodes = new Int32Array(heapNodes.length * 2);
    const keys = new Float64Array(heapKeys.length * 2);
    nodes.set(heapNodes);
    keys.set(heapKeys);
    heapNodes = nodes;
    heapKeys = keys;
  }
  let i = heapSize++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heapKeys[p] <= key) break;
    heapNodes[i] = heapNodes[p];
    heapKeys[i] = heapKeys[p];
    i = p;
  }
  heapNodes[i] = node;
  heapKeys[i] = key;
}
function heapPop() {
  const top = heapNodes[0];
  const lastNode = heapNodes[--heapSize];
  const lastKey = heapKeys[heapSize];
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= heapSize) break;
    if (c + 1 < heapSize && heapKeys[c + 1] < heapKeys[c]) c++;
    if (heapKeys[c] >= lastKey) break;
    heapNodes[i] = heapNodes[c];
    heapKeys[i] = heapKeys[c];
    i = c;
  }
  heapNodes[i] = lastNode;
  heapKeys[i] = lastKey;
  return top;
}

function buildPath(endIndex, size) {
  const path = [];
  for (let cur = endIndex; parent[cur] !== -1; cur = parent[cur]) {
    path.push({ gx: (cur / size) | 0, gy: cur % size });
  }
  return path.reverse();
}

/**
 * A* 4 ทิศ จาก from ไป to (ตำแหน่งปัดเป็นช่องที่ใกล้ที่สุด)
 * @param {object} world
 * @param {{gx:number, gy:number}} from
 * @param {{gx:number, gy:number}} to
 * @param {{ maxNodes?: number, allowGoalBlocked?: boolean, stats?: { expanded?: number } }} [options]
 *   allowGoalBlocked (ค่าตั้งต้น true) = จุดหมายเป็นช่องที่เดินไม่ได้ก็ไปถึงได้ (เช่น ยืนชิดอาคาร/มอนสเตอร์)
 *   stats = ถ้าส่งมา จะบวกจำนวนโหนดที่ขยายไว้ใน stats.expanded (ใช้คุมงบต่อ step)
 * @returns {{gx:number, gy:number}[] | null}
 */
export function findPath(world, from, to, options = {}) {
  const size = world?.grid?.length ?? 0;
  if (!size) return null;
  const sx = Math.round(from.gx), sy = Math.round(from.gy);
  const tx = Math.round(to.gx), ty = Math.round(to.gy);
  if (!getTile(world, sx, sy) || !getTile(world, tx, ty)) return null;
  if (sx === tx && sy === ty) return [];
  const { maxNodes = 4000, allowGoalBlocked = true, stats } = options;
  if (!allowGoalBlocked && !tileIsWalkable(getTile(world, tx, ty))) return null;

  ensureCapacity(size * size);
  heapSize = 0;
  const start = sx * size + sy;
  const goal = tx * size + ty;
  seenStamp[start] = stamp;
  gScore[start] = 0;
  parent[start] = -1;
  // key = f × 1024 + h (เสมอกันให้โหนดที่ใกล้เป้ามาก่อน) — h ไม่เกิน 160 บนแผนที่ 80 ช่อง
  heapPush(start, (Math.abs(sx - tx) + Math.abs(sy - ty)) * 1025);

  let expanded = 0;
  let found = false;
  while (heapSize > 0) {
    const cur = heapPop();
    if (closedStamp[cur] === stamp) continue;
    closedStamp[cur] = stamp;
    expanded++;
    if (cur === goal) { found = true; break; }
    if (expanded > maxNodes) break;
    const cx = (cur / size) | 0, cy = cur % size;
    const ng = gScore[cur] + 1;
    for (let d = 0; d < 4; d++) {
      const nx = cx + NEIGHBORS4[d][0], ny = cy + NEIGHBORS4[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = nx * size + ny;
      if (closedStamp[ni] === stamp) continue;
      if (ni !== goal && !tileIsWalkable(world.grid[nx][ny])) continue;
      if (seenStamp[ni] === stamp && gScore[ni] <= ng) continue;
      seenStamp[ni] = stamp;
      gScore[ni] = ng;
      parent[ni] = cur;
      const h = Math.abs(nx - tx) + Math.abs(ny - ty);
      heapPush(ni, (ng + h) * 1024 + h);
    }
  }
  if (stats) stats.expanded = (stats.expanded || 0) + expanded;
  return found ? buildPath(goal, size) : null;
}

/**
 * BFS จาก from หา tile ที่ใกล้ที่สุดที่ isTarget(tile, gx, gy) เป็นจริง พร้อมเส้นทาง
 * เดินผ่านเฉพาะช่องที่เดินได้ ส่วนช่องเป้าหมายเองจะเดินได้หรือไม่ก็ได้ (allowBlockedTarget)
 * @param {object} world
 * @param {{gx:number, gy:number}} from
 * @param {(tile: object, gx: number, gy: number) => boolean} isTarget
 * @param {{ maxNodes?: number, maxDistance?: number, allowBlockedTarget?: boolean, stats?: { expanded?: number } }} [options]
 * @returns {{ gx: number, gy: number, tile: object, path: {gx:number, gy:number}[] } | null}
 */
export function findNearest(world, from, isTarget, options = {}) {
  const size = world?.grid?.length ?? 0;
  if (!size) return null;
  const sx = Math.round(from.gx), sy = Math.round(from.gy);
  const startTile = getTile(world, sx, sy);
  if (!startTile) return null;
  if (isTarget(startTile, sx, sy)) return { gx: sx, gy: sy, tile: startTile, path: [] };
  const { maxNodes = 3000, maxDistance = Infinity, allowBlockedTarget = false, stats } = options;

  ensureCapacity(size * size);
  const start = sx * size + sy;
  seenStamp[start] = stamp;
  parent[start] = -1;
  gScore[start] = 0;
  let head = 0, tail = 0;
  queue[tail++] = start;
  let expanded = 0;
  let result = null;

  while (head < tail && !result) {
    const cur = queue[head++];
    expanded++;
    if (expanded > maxNodes) break;
    const cx = (cur / size) | 0, cy = cur % size;
    const nd = gScore[cur] + 1;
    if (nd > maxDistance) continue;
    for (let d = 0; d < 4; d++) {
      const nx = cx + NEIGHBORS4[d][0], ny = cy + NEIGHBORS4[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = nx * size + ny;
      if (seenStamp[ni] === stamp) continue;
      seenStamp[ni] = stamp;
      const tile = world.grid[nx][ny];
      const walkable = tileIsWalkable(tile);
      if ((walkable || allowBlockedTarget) && isTarget(tile, nx, ny)) {
        parent[ni] = cur;
        result = { gx: nx, gy: ny, tile, path: buildPath(ni, size) };
        break;
      }
      if (!walkable) continue;
      parent[ni] = cur;
      gScore[ni] = nd;
      queue[tail++] = ni;
    }
  }
  if (stats) stats.expanded = (stats.expanded || 0) + expanded;
  return result;
}

/**
 * BFS รอบเดียวสำหรับเป้าหมายหลายระดับความชอบ: rankOf คืน 0 (ดีที่สุด), 1, 2, … หรือ -1 (ไม่ใช่เป้าหมาย)
 * ผลเท่ากับเรียก findNearest ทีละระดับตามลำดับ (ลำดับการค้นและขอบเขต maxNodes/maxDistance เหมือนกันทุกประการ)
 * แต่ถ้าไม่มีเป้าหมายระดับต้นๆ จะไม่ต้องค้นซ้ำทั้งแผนที่หลายรอบ — สำคัญตอนเมืองใหญ่ที่ทรัพยากรใกล้หมด
 * เป้าหมายระดับรองไม่หยุดการค้น (ช่องนั้นเดินต่อได้ตามปกติ) หยุดทันทีเมื่อเจอระดับ 0
 * @param {(tile: object, gx: number, gy: number) => number} rankOf
 * @param {{ maxNodes?: number, maxDistance?: number, stats?: { expanded?: number } }} [options]
 * @returns {{ gx: number, gy: number, tile: object, path: {gx:number, gy:number}[], rank: number } | null}
 */
export function findNearestRanked(world, from, rankOf, options = {}) {
  const size = world?.grid?.length ?? 0;
  if (!size) return null;
  const sx = Math.round(from.gx), sy = Math.round(from.gy);
  const startTile = getTile(world, sx, sy);
  if (!startTile) return null;
  const startRank = rankOf(startTile, sx, sy);
  if (startRank === 0) return { gx: sx, gy: sy, tile: startTile, path: [], rank: 0 };
  // avoid(gx, gy) = true → ไม่เดินผ่านช่องนั้น (เช่น เขตที่มีมอน) — ช่องเริ่มต้นไม่นับ
  const { maxNodes = 3000, maxDistance = Infinity, stats, avoid = null } = options;

  ensureCapacity(size * size);
  const start = sx * size + sy;
  seenStamp[start] = stamp;
  parent[start] = -1;
  gScore[start] = 0;
  // ระดับที่ดีที่สุดที่เจอแล้ว (ตัวแรกของระดับนั้นในลำดับ BFS = ใกล้ที่สุดของระดับนั้น)
  let best = startRank > 0 ? { index: start, tile: startTile, rank: startRank } : null;
  let head = 0, tail = 0;
  queue[tail++] = start;
  let expanded = 0;
  let done = false;

  while (head < tail && !done) {
    const cur = queue[head++];
    expanded++;
    if (expanded > maxNodes) break;
    const cx = (cur / size) | 0, cy = cur % size;
    const nd = gScore[cur] + 1;
    if (nd > maxDistance) continue;
    for (let d = 0; d < 4; d++) {
      const nx = cx + NEIGHBORS4[d][0], ny = cy + NEIGHBORS4[d][1];
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const ni = nx * size + ny;
      if (seenStamp[ni] === stamp) continue;
      seenStamp[ni] = stamp;
      const tile = world.grid[nx][ny];
      if (!tileIsWalkable(tile) || (avoid && avoid(nx, ny))) continue;
      parent[ni] = cur;
      const rank = !best || best.rank > 0 ? rankOf(tile, nx, ny) : -1;
      if (rank >= 0 && (!best || rank < best.rank)) {
        best = { index: ni, tile, rank };
        if (rank === 0) { done = true; break; }
      }
      gScore[ni] = nd;
      queue[tail++] = ni;
    }
  }
  if (stats) stats.expanded = (stats.expanded || 0) + expanded;
  if (!best) return null;
  const gx = (best.index / size) | 0, gy = best.index % size;
  return { gx, gy, tile: best.tile, path: best.index === start ? [] : buildPath(best.index, size), rank: best.rank };
}

/**
 * นับช่องที่เดินถึงได้จาก from (BFS) ภายในกรอบ bounds และช่องที่ถือว่าปิดชั่วคราว
 * ใช้ตรวจว่าการวางอาคารจะตัดพื้นที่ออกจากเมืองไหม
 * @param {{ blocked?: number, bounds?: { minX: number, minY: number, maxX: number, maxY: number } }} [options]
 *   blocked = index (gx × size + gy) ของช่องที่ทำเป็นเดินไม่ได้ชั่วคราว
 * @returns {number}
 */
export function countReachable(world, from, options = {}) {
  const size = world?.grid?.length ?? 0;
  if (!size) return 0;
  const { blocked = -1, bounds = { minX: 0, minY: 0, maxX: size - 1, maxY: size - 1 } } = options;
  const sx = Math.round(from.gx), sy = Math.round(from.gy);
  const start = sx * size + sy;
  if (start === blocked || !tileIsWalkable(getTile(world, sx, sy))) return 0;
  ensureCapacity(size * size);
  seenStamp[start] = stamp;
  let head = 0, tail = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const cx = (cur / size) | 0, cy = cur % size;
    for (let d = 0; d < 4; d++) {
      const nx = cx + NEIGHBORS4[d][0], ny = cy + NEIGHBORS4[d][1];
      if (nx < bounds.minX || ny < bounds.minY || nx > bounds.maxX || ny > bounds.maxY) continue;
      const ni = nx * size + ny;
      if (ni === blocked || seenStamp[ni] === stamp) continue;
      seenStamp[ni] = stamp;
      if (!tileIsWalkable(world.grid[nx][ny])) continue;
      queue[tail++] = ni;
    }
  }
  return tail;
}
