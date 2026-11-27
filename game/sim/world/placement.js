// ผู้ดูแล: ผู้ช่วย3 — หาที่วางอาคารโดยไม่ปิดทางเดินของเมือง (แก้ QA ข้อ 1: ศาลากลางถูกล้อมจนชาวเมืองติด)
// กติกา:
//   1) ลานรอบศาลากลาง (tile.reserved === 'plaza', Chebyshev ≤ plazaRadius) ห้ามสร้าง และเดินได้เสมอ
//   2) อาคารทุกหลังมี "ประตู" = ช่องเดินได้ที่ติดกัน 4 ทิศ ห้ามสร้างทับประตูของอาคารอื่น
//   3) อาคารที่กั้นทางจะวางได้ก็ต่อเมื่อไม่ทำให้ช่องเดินได้ช่องไหนถูกตัดขาดจากลาน (เทียบ BFS ก่อน/หลังวาง)
//   4) ชอบวางชิดเมือง แต่เลี่ยงแนวทางเดินทุก roadSpacing ช่อง เพื่อให้มีถนนในเมือง
// ฟังก์ชันเหล่านี้ไม่ใช้ RNG (ผลขึ้นกับแผนที่อย่างเดียว) และไม่หักทรัพยากร (เป็นหน้าที่ของ construction)
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import {
  NEIGHBORS4, WALKABLE_BUILDINGS, chebyshev, getTile, isBuildableTile, kingdomBuildings, manhattan, tileIsWalkable, townHallOf,
} from '@/game/sim/world/grid';
import { countReachable } from '@/game/sim/world/pathfinding';

const mod = (a, n) => ((a % n) + n) % n;

/** ช่องลานที่เดินได้ช่องแรกของเมือง (จุดเริ่ม BFS ตรวจทางออก) */
function plazaStart(world, hall) {
  for (const [dx, dy] of NEIGHBORS4) {
    const t = getTile(world, hall.gx + dx, hall.gy + dy);
    if (t && tileIsWalkable(t)) return t;
  }
  return null;
}

/** เลือกประตู: ช่องเดินได้ 4 ทิศรอบ (gx, gy) ที่ใกล้ศาลากลางที่สุด (null ถ้าไม่มี) */
export function pickDoor(world, gx, gy, hall) {
  let best = null;
  let bestDist = Infinity;
  for (const [dx, dy] of NEIGHBORS4) {
    const nx = gx + dx, ny = gy + dy;
    const t = getTile(world, nx, ny);
    if (!t || !tileIsWalkable(t)) continue;
    const d = manhattan(nx, ny, hall.gx, hall.gy);
    if (d < bestDist) { bestDist = d; best = { gx: nx, gy: ny }; }
  }
  return best;
}

/**
 * หาช่องสำหรับวางอาคาร
 * @param {object} world
 * @param {string} kingdomId
 * @param {string} buildingType
 * @param {object} worldBalance ctx.balance.world
 * @returns {{ ok: true, gx: number, gy: number, door: {gx:number, gy:number} } | { ok: false, reason: string }}
 */
export function findBuildSite(world, kingdomId, buildingType, worldBalance) {
  const hall = townHallOf(world, kingdomId);
  if (!hall) return { ok: false, reason: 'ไม่พบศาลากลางของเมืองนี้' };
  const { plazaRadius } = worldBalance.town;
  const { maxRadius, roadSpacing, roadPenalty, maxSiteChecks, checkMargin } = worldBalance.build;
  const blocksWalking = !WALKABLE_BUILDINGS.has(buildingType);
  const needsShore = BUILDING_BLUEPRINTS[buildingType]?.placement === 'shore';

  // ประตูของอาคารที่มีอยู่ (ห้ามสร้างทับ)
  const doorKeys = new Set();
  for (const b of kingdomBuildings(world, kingdomId)) if (b.door) doorKeys.add(`${b.door.gx},${b.door.gy}`);
  // อาคารเมืองอื่นที่อยู่ใกล้ก็ห้ามทับประตูเช่นกัน
  for (let gx = hall.gx - maxRadius - 1; gx <= hall.gx + maxRadius + 1; gx++) {
    for (let gy = hall.gy - maxRadius - 1; gy <= hall.gy + maxRadius + 1; gy++) {
      const b = getTile(world, gx, gy)?.building;
      if (b?.door) doorKeys.add(`${b.door.gx},${b.door.gy}`);
    }
  }

  const candidates = [];
  for (let gx = hall.gx - maxRadius; gx <= hall.gx + maxRadius; gx++) {
    for (let gy = hall.gy - maxRadius; gy <= hall.gy + maxRadius; gy++) {
      const t = getTile(world, gx, gy);
      if (!isBuildableTile(t)) continue;
      if (chebyshev(gx, gy, hall.gx, hall.gy) <= plazaRadius) continue;
      // สร้างได้เฉพาะในเขตตัวเอง (การขยายเขตทำผ่านคำสั่ง claimLand / buyLand / conquer ของระบบดินแดน)
      if (t.owner !== kingdomId) continue;
      if (doorKeys.has(`${gx},${gy}`)) continue;
      if (needsShore && !NEIGHBORS4.some(([dx, dy]) => getTile(world, gx + dx, gy + dy)?.terrain === 'water')) continue;
      const onRoad = mod(gx - hall.gx, roadSpacing) === 0 || mod(gy - hall.gy, roadSpacing) === 0;
      const score = Math.hypot(gx - hall.gx, gy - hall.gy) + (blocksWalking && onRoad ? roadPenalty : 0);
      candidates.push({ gx, gy, score });
    }
  }
  if (!candidates.length) {
    return { ok: false, reason: needsShore ? 'ไม่มีที่ว่างริมน้ำในเขตเมือง' : 'พื้นที่ในเขตเมืองเต็ม ต้องขยายดินแดนก่อน' };
  }
  candidates.sort((a, b) => a.score - b.score || a.gx - b.gx || a.gy - b.gy);

  const size = world.grid.length;
  const reach = Math.min(size - 1, maxRadius + checkMargin);
  const bounds = {
    minX: Math.max(0, hall.gx - reach), minY: Math.max(0, hall.gy - reach),
    maxX: Math.min(size - 1, hall.gx + reach), maxY: Math.min(size - 1, hall.gy + reach),
  };
  const start = plazaStart(world, hall);
  if (!start) return { ok: false, reason: 'ลานศาลากลางถูกปิด' };
  let baseline = -1;

  let checks = 0;
  for (const c of candidates) {
    const door = pickDoor(world, c.gx, c.gy, hall);
    if (!door) continue;
    if (!blocksWalking) return { ok: true, gx: c.gx, gy: c.gy, door };
    if (checks++ >= maxSiteChecks) break;
    if (baseline < 0) baseline = countReachable(world, start, { bounds });
    // ช่องที่วางต้องเดินถึงจากลานอยู่แล้ว และวางแล้วต้องหายไปแค่ช่องนั้นช่องเดียว (ไม่มีพื้นที่ไหนถูกตัดขาด)
    // เมื่อเป็นแบบนี้ ประตู (ช่องเดินได้ที่ติดกัน) ย่อมยังเดินถึงจากลานเสมอ
    const after = countReachable(world, start, { bounds, blocked: c.gx * size + c.gy });
    if (after === baseline - 1) return { ok: true, gx: c.gx, gy: c.gy, door };
  }
  return { ok: false, reason: 'ไม่มีที่ว่างที่สร้างได้โดยไม่ปิดทางเดินของเมือง' };
}

// ---------------------------------------------------------------------------
// ผู้เล่นเลือกช่องเอง (docs/ENGINE.md §19): กติกาเดียวกับการหาที่อัตโนมัติ (ข้อ 1–3 ด้านบน) ตรวจทีละช่องพร้อมเหตุผล
// checkBuildSite = ช่องเดียว (คำสั่ง build ที่ส่งพิกัด) | listBuildSites = ทุกช่องในครั้งเดียว (ไฮไลต์โหมดวาง)
// สองตัวนี้ใช้ขอบเขต BFS เดียวกันจึงตอบตรงกันเสมอ (เทสต์ world.test.js) — findBuildSite ของ AI ไม่เปลี่ยน
// ---------------------------------------------------------------------------
const OBJECT_NAME_TH = {
  oak: 'ต้นโอ๊ก', pine: 'ต้นสน', jungle_tree: 'ต้นไม้ป่า', berry: 'พุ่มเบอร์รี่', herb: 'สมุนไพร',
  stone: 'หิน', gold_ore: 'แร่ทอง', fish_spot: 'ฝูงปลา',
};

/** ประตูของอาคารทุกหลังในบริเวณ (ห้ามสร้างทับ) */
function doorKeysNear(world, kingdomId, hall, radius) {
  const keys = new Set();
  for (const b of kingdomBuildings(world, kingdomId)) if (b.door) keys.add(`${b.door.gx},${b.door.gy}`);
  for (let gx = hall.gx - radius - 1; gx <= hall.gx + radius + 1; gx++) {
    for (let gy = hall.gy - radius - 1; gy <= hall.gy + radius + 1; gy++) {
      const b = getTile(world, gx, gy)?.building;
      if (b?.door) keys.add(`${b.door.gx},${b.door.gy}`);
    }
  }
  return keys;
}

/** ระยะ (Chebyshev) ไกลสุดของเขตเมืองจากศาลากลาง — ขอบเขต BFS ครอบทั้งเขตแม้เขตจะกว้างกว่า maxRadius */
function territoryReach(world, kingdomId, hall) {
  let far = 0;
  for (const col of world.grid) for (const t of col) if (t.owner === kingdomId) far = Math.max(far, chebyshev(t.gx, t.gy, hall.gx, hall.gy));
  return far;
}

/** ขอบเขตที่ใช้ตรวจทางเดินเมื่อผู้เล่นเลือกช่องเอง */
function playerBounds(world, kingdomId, hall, worldBalance) {
  const { maxRadius, checkMargin } = worldBalance.build;
  const size = world.grid.length;
  const reach = Math.min(size - 1, Math.max(maxRadius, territoryReach(world, kingdomId, hall)) + checkMargin);
  return {
    reach,
    bounds: {
      minX: Math.max(0, hall.gx - reach), minY: Math.max(0, hall.gy - reach),
      maxX: Math.min(size - 1, hall.gx + reach), maxY: Math.min(size - 1, hall.gy + reach),
    },
  };
}

/** เหตุผลที่ช่องนี้วางไม่ได้ (ไม่รวมทางเข้า/ทางเดิน) หรือ null */
function tileBlockReason(world, kingdomId, buildingType, gx, gy, hall, plazaRadius, doorKeys) {
  const t = getTile(world, gx, gy);
  if (!t) return 'อยู่นอกแผนที่';
  if (t.building) return t.building.type === 'townhall' ? 'เป็นศาลากลาง' : 'มีอาคารอยู่แล้ว';
  if (t.reserved === 'plaza' || chebyshev(gx, gy, hall.gx, hall.gy) <= plazaRadius) return 'เป็นลานศาลากลาง ต้องเว้นไว้ให้เดิน';
  if (t.owner !== kingdomId) return t.owner ? 'เป็นดินแดนของอาณาจักรอื่น' : 'อยู่นอกเขตเมือง ต้องขยายดินแดนก่อน';
  if (t.terrain === 'water') return 'เป็นน้ำ สร้างไม่ได้';
  if (t.terrain !== 'grass') return 'เป็นภูเขา สร้างไม่ได้';
  if (t.object) return `มี${OBJECT_NAME_TH[t.object.type] ?? 'สิ่งของ'}อยู่ ต้องเก็บให้หมดก่อน`;
  if (t.reserved) return 'ช่องนี้กันไว้แล้ว สร้างไม่ได้';
  if (doorKeys.has(`${gx},${gy}`)) return 'เป็นทางเข้าของอาคารอื่น';
  if (BUILDING_BLUEPRINTS[buildingType]?.placement === 'shore' && !NEIGHBORS4.some(([dx, dy]) => getTile(world, gx + dx, gy + dy)?.terrain === 'water')) {
    return 'ต้องสร้างติดน้ำ';
  }
  return null;
}

/** ช่องเดินได้ที่เดินถึงจากลาน (ภายใน bounds) → Uint8Array ตาม index gx × size + gy */
function reachMask(world, start, bounds) {
  const size = world.grid.length;
  const mask = new Uint8Array(size * size);
  const s = start.gx * size + start.gy;
  mask[s] = 1;
  const queue = [s];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const cx = (cur / size) | 0, cy = cur % size;
    for (const [dx, dy] of NEIGHBORS4) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < bounds.minX || ny < bounds.minY || nx > bounds.maxX || ny > bounds.maxY) continue;
      const ni = nx * size + ny;
      if (mask[ni] || !tileIsWalkable(world.grid[nx][ny])) continue;
      mask[ni] = 1;
      queue.push(ni);
    }
  }
  return { mask, count: queue.length };
}

/**
 * จุดตัด (articulation point) ของกราฟช่องเดินได้ใน mask: เอาช่องนั้นออกแล้วบางช่องเดินกลับลานไม่ได้
 * DFS แบบวนลูป (Tarjan) รอบเดียว — เท่ากับเทียบ countReachable ก่อน/หลังวางทีละช่อง แต่เร็วกว่ามาก
 */
function cutTiles(world, startIdx, mask, bounds) {
  const size = world.grid.length;
  const n = size * size;
  const disc = new Int32Array(n), low = new Int32Array(n), parent = new Int32Array(n).fill(-1);
  const dir = new Uint8Array(n);
  const cut = new Uint8Array(n);
  let time = 0, rootChildren = 0;
  const stack = [startIdx];
  disc[startIdx] = low[startIdx] = ++time;
  while (stack.length) {
    const v = stack[stack.length - 1];
    if (dir[v] < 4) {
      const [dx, dy] = NEIGHBORS4[dir[v]++];
      const nx = ((v / size) | 0) + dx, ny = (v % size) + dy;
      if (nx < bounds.minX || ny < bounds.minY || nx > bounds.maxX || ny > bounds.maxY) continue;
      const w = nx * size + ny;
      if (!mask[w]) continue;
      if (!disc[w]) {
        parent[w] = v;
        disc[w] = low[w] = ++time;
        if (v === startIdx) rootChildren++;
        stack.push(w);
      } else if (w !== parent[v]) low[v] = Math.min(low[v], disc[w]);
    } else {
      stack.pop();
      const p = parent[v];
      if (p >= 0) {
        low[p] = Math.min(low[p], low[v]);
        if (p !== startIdx && low[v] >= disc[p]) cut[p] = 1;
      }
    }
  }
  if (rootChildren > 1) cut[startIdx] = 1;
  return cut;
}

/**
 * ตรวจช่องที่ผู้เล่นเลือก (กติกาเดียวกับ findBuildSite ทุกข้อ ยกเว้นคะแนนแนวถนนซึ่งเป็นแค่ความชอบของการวางอัตโนมัติ)
 * @returns {{ ok: true, gx, gy, door } | { ok: false, reason: string }}
 */
export function checkBuildSite(world, kingdomId, buildingType, gx, gy, worldBalance) {
  const hall = townHallOf(world, kingdomId);
  if (!hall) return { ok: false, reason: 'ไม่พบศาลากลางของเมืองนี้' };
  const { plazaRadius } = worldBalance.town;
  const { reach, bounds } = playerBounds(world, kingdomId, hall, worldBalance);
  const reason = tileBlockReason(world, kingdomId, buildingType, gx, gy, hall, plazaRadius, doorKeysNear(world, kingdomId, hall, reach));
  if (reason) return { ok: false, reason };
  const door = pickDoor(world, gx, gy, hall);
  if (!door) return { ok: false, reason: 'ไม่มีช่องว่างข้างๆ ไว้เป็นทางเข้า' };
  const start = plazaStart(world, hall);
  if (!start) return { ok: false, reason: 'ลานศาลากลางถูกปิด' };
  const size = world.grid.length;
  const { mask, count } = reachMask(world, start, bounds);
  if (!mask[gx * size + gy]) return { ok: false, reason: 'เดินจากลานศาลากลางมาไม่ถึง' };
  if (!WALKABLE_BUILDINGS.has(buildingType)) {
    const after = countReachable(world, start, { bounds, blocked: gx * size + gy });
    if (after !== count - 1) return { ok: false, reason: 'วางตรงนี้จะปิดทางเดินของเมือง (มีพื้นที่ถูกตัดขาด)' };
  }
  return { ok: true, gx, gy, door };
}

/** ทุกช่องที่วางอาคารชนิดนี้ได้ตอนนี้ → [{ gx, gy }] (ผลตรงกับ checkBuildSite ทีละช่อง) */
export function listBuildSites(world, kingdomId, buildingType, worldBalance) {
  const hall = townHallOf(world, kingdomId);
  if (!hall || !world?.grid?.length) return [];
  const { plazaRadius } = worldBalance.town;
  const { reach, bounds } = playerBounds(world, kingdomId, hall, worldBalance);
  const doorKeys = doorKeysNear(world, kingdomId, hall, reach);
  const start = plazaStart(world, hall);
  if (!start) return [];
  const size = world.grid.length;
  const { mask } = reachMask(world, start, bounds);
  const blocks = !WALKABLE_BUILDINGS.has(buildingType);
  const cut = blocks ? cutTiles(world, start.gx * size + start.gy, mask, bounds) : null;
  const sites = [];
  for (let gx = bounds.minX; gx <= bounds.maxX; gx++) {
    for (let gy = bounds.minY; gy <= bounds.maxY; gy++) {
      const i = gx * size + gy;
      if (!mask[i] || (cut && cut[i])) continue;
      if (world.grid[gx][gy].owner !== kingdomId) continue;
      if (tileBlockReason(world, kingdomId, buildingType, gx, gy, hall, plazaRadius, doorKeys)) continue;
      if (!pickDoor(world, gx, gy, hall)) continue;
      sites.push({ gx, gy });
    }
  }
  return sites;
}

/**
 * วางอาคารลงกริด (ไม่ตรวจเงื่อนไข/ไม่หักทรัพยากร — เรียกหลัง findBuildSite)
 * @param {object} world
 * @param {string} kingdomId
 * @param {string} buildingType
 * @param {{ gx: number, gy: number, door: {gx:number, gy:number} }} site
 * @param {{ id: string, claimRadius?: number }} options
 * @returns {object} Building
 */
export function placeBuilding(world, kingdomId, buildingType, site, { id, claimRadius = 0, level = null }) {
  const tile = getTile(world, site.gx, site.gy);
  const building = { id, type: buildingType, kingdom: kingdomId, door: { gx: site.door.gx, gy: site.door.gy }, gx: site.gx, gy: site.gy };
  // อาคารที่มีระดับ (§18) เริ่มที่ระดับที่กำหนด (สร้างใหม่ = 1) | อาคารไม่มีระดับไม่ใส่ฟิลด์นี้ (เซฟ/แฮชเดิมไม่เปลี่ยน)
  if (level != null) building.level = level;
  tile.building = building;
  tile.object = null;
  // ระบบอื่น (เช่น เศรษฐกิจ) ใช้ตัวเลขนี้เป็น key ของ cache อาคาร — ใครเพิ่ม/ลบ/เปลี่ยนเจ้าของอาคารต้องเพิ่มค่านี้
  world.buildingsVersion = (world.buildingsVersion || 0) + 1;
  if (!tile.owner) tile.owner = kingdomId;
  tile.explored = true;
  if (claimRadius > 0) {
    for (let gx = site.gx - claimRadius; gx <= site.gx + claimRadius; gx++) {
      for (let gy = site.gy - claimRadius; gy <= site.gy + claimRadius; gy++) {
        const t = getTile(world, gx, gy);
        if (t && !t.owner && Math.hypot(gx - site.gx, gy - site.gy) <= claimRadius) {
          t.owner = kingdomId;
          t.explored = true;
        }
      }
    }
  }
  return building;
}

/** ย้ายชาวเมือง/มอนสเตอร์ที่ยืนบนช่องที่เพิ่งกลายเป็นอาคาร ไปที่ประตู (หรือช่องเดินได้ข้างๆ) */
export function evictFromTile(world, gx, gy, door) {
  for (const list of [world.agents ?? [], world.monsters ?? []]) {
    for (const unit of list) {
      if (Math.round(unit.gx) === gx && Math.round(unit.gy) === gy) {
        unit.gx = door.gx;
        unit.gy = door.gy;
        if (Array.isArray(unit.path)) unit.path = [];
      }
    }
  }
}

/** จำนวนเตียงของอาคารชนิดนี้ */
export const bedsOfType = (type) => BUILDING_BLUEPRINTS[type]?.beds || 0;
