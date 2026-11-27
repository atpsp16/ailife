// ผู้ดูแล: ผู้ช่วย3 — query ของกริดโลก (รับ world ตรงๆ ให้ UI / AI / ระบบอื่น / เทสต์เรียกได้โดยไม่ต้องมี ctx)
// world = { grid: tile[gx][gy], agents, monsters, drops } ขนาดแผนที่ใช้ world.grid.length เป็นหลัก
// ฟังก์ชันในไฟล์นี้อ่านอย่างเดียว ไม่แก้ state
import { bedsOfBuilding } from '@/game/config/buildings';
import { findPath } from '@/game/sim/world/pathfinding';

/** อาคารที่เดินผ่านได้ (ไม่กั้นทางเดิน) */
export const WALKABLE_BUILDINGS = new Set(['farm']);
/** อาคารที่เป็นที่อยู่อาศัย (มีเตียง): 'house' ระดับ 1–4 (docs/ENGINE.md §18) | hut/stone_house/mansion = เซฟเก่าที่ยังไม่ migrate */
export const HOUSING_TYPES = new Set(['house', 'hut', 'stone_house', 'mansion']);

// ระดับอาคาร (§18): ตัวช่วยอยู่ใน config/buildings.js (ข้อมูล config ล้วน economy ใช้ร่วม) — ส่งต่อชื่อเดิมจากไฟล์นี้ด้วย
// ทุกระบบที่คิดเตียง/ความสบาย/ค่าบำรุงต่ออาคารให้อ่านผ่าน buildingSpec(b) แทน BUILDING_BLUEPRINTS[b.type]
export { maxLevel, buildingLevel, buildingSpec, bedsOfBuilding, buildingLevelLabel } from '@/game/config/buildings';
/** 4 ทิศที่ชาวเมืองเดินได้ (ลำดับคงที่เพื่อให้ผลเหมือนเดิมทุกครั้ง) */
export const NEIGHBORS4 = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

export const mapSizeOf = (world) => world?.grid?.length ?? 0;
export const chebyshev = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
export const manhattan = (ax, ay, bx, by) => Math.abs(ax - bx) + Math.abs(ay - by);

/** tile ที่ (gx, gy) หรือ null ถ้านอกแผนที่ (gx/gy ต้องเป็นจำนวนเต็ม) */
export function getTile(world, gx, gy) {
  const grid = world?.grid;
  if (!grid || gx < 0 || gy < 0 || gx >= grid.length) return null;
  const column = grid[gx];
  if (!column || gy >= column.length) return null;
  return column[gy] ?? null;
}

/** tile นี้เดินผ่านได้ไหม: เป็นหญ้า และไม่มีอาคารที่กั้นทาง (วัตถุอย่างต้นไม้/หินเดินทับได้) */
export function tileIsWalkable(tile) {
  return !!tile && tile.terrain === 'grass' && (!tile.building || WALKABLE_BUILDINGS.has(tile.building.type));
}

export function isWalkable(world, gx, gy) {
  return tileIsWalkable(getTile(world, gx, gy));
}

/** วนทุก tile ตามลำดับ gx แล้ว gy (ลำดับคงที่) */
export function forEachTile(world, fn) {
  const grid = world?.grid ?? [];
  for (let gx = 0; gx < grid.length; gx++) {
    const column = grid[gx];
    for (let gy = 0; gy < column.length; gy++) fn(column[gy], gx, gy);
  }
}

export function territoryTiles(world, kingdomId) {
  const list = [];
  forEachTile(world, (t) => { if (t.owner === kingdomId) list.push(t); });
  return list;
}

export function territoryCount(world, kingdomId) {
  let n = 0;
  forEachTile(world, (t) => { if (t.owner === kingdomId) n++; });
  return n;
}

/** ช่องที่วางอาคารได้ในเชิงพื้นที่ (หญ้า ว่าง ไม่มีวัตถุ ไม่ใช่ลาน) — ยังไม่รวมการตรวจทางออก */
export function isBuildableTile(tile) {
  return !!tile && tile.terrain === 'grass' && !tile.building && !tile.object && !tile.reserved;
}

/** จำนวนช่องว่างในเขตตัวเองที่ยังวางอาคารได้ (ประมาณการ ใช้กับ UI/AI) */
export function freeBuildSlots(world, kingdomId) {
  let n = 0;
  forEachTile(world, (t) => { if (t.owner === kingdomId && isBuildableTile(t)) n++; });
  return n;
}

/** อาคารทั้งหมดของเมือง (Building objects: { id, type, kingdom, door, gx, gy }) กรองชนิดได้ */
export function kingdomBuildings(world, kingdomId, type = null) {
  const list = [];
  forEachTile(world, (t) => {
    const b = t.building;
    if (b && b.kingdom === kingdomId && (!type || b.type === type)) list.push(b);
  });
  return list;
}

export function hasBuilding(world, kingdomId, type) {
  const grid = world?.grid ?? [];
  for (let gx = 0; gx < grid.length; gx++) {
    const column = grid[gx];
    for (let gy = 0; gy < column.length; gy++) {
      const b = column[gy].building;
      if (b && b.kingdom === kingdomId && b.type === type) return true;
    }
  }
  return false;
}

/** ศาลากลางของเมือง (Building) หรือ null */
export function townHallOf(world, kingdomId) {
  return kingdomBuildings(world, kingdomId, 'townhall')[0] ?? null;
}

/** ผลรวมเตียงจากอาคารที่อยู่อาศัยของเมือง (ค่าจริงสำหรับ kingdom.beds) */
export function bedsOf(world, kingdomId) {
  let beds = 0;
  for (const b of kingdomBuildings(world, kingdomId)) beds += bedsOfBuilding(b);
  return beds;
}

/** ช่องลานรอบศาลากลางของเมือง (เดินได้เสมอ) */
export function plazaTiles(world, kingdomId) {
  const hall = townHallOf(world, kingdomId);
  if (!hall) return [];
  const list = [];
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -3; dy <= 3; dy++) {
      const t = getTile(world, hall.gx + dx, hall.gy + dy);
      if (t && t.reserved === 'plaza') list.push(t);
    }
  }
  return list;
}

/**
 * ช่องของ fromKId ที่อยู่ติด (4 ทิศ) กับเขตของ toKId — ใช้กับการซื้อที่ดิน/สงคราม (ระบบดินแดน)
 * @param {{ emptyOnly?: boolean }} [options] emptyOnly = เฉพาะช่องที่ไม่มีอาคารและไม่ใช่ลาน
 */
export function borderTiles(world, fromKId, toKId, options = {}) {
  const { emptyOnly = false } = options;
  const list = [];
  forEachTile(world, (t, gx, gy) => {
    if (t.owner !== fromKId) return;
    if (emptyOnly && (t.building || t.reserved)) return;
    for (const [dx, dy] of NEIGHBORS4) {
      if (getTile(world, gx + dx, gy + dy)?.owner === toKId) { list.push(t); return; }
    }
  });
  return list;
}

/**
 * ช่องที่ยังไม่มีเจ้าของซึ่งติด (4 ทิศ) กับเขตของ kingdomId — ใช้กับการผนวกที่ว่าง
 * @param {{ buildableOnly?: boolean }} [options] buildableOnly = เฉพาะหญ้าว่างที่วางอาคารได้
 */
export function frontierTiles(world, kingdomId, options = {}) {
  const { buildableOnly = false } = options;
  const list = [];
  forEachTile(world, (t, gx, gy) => {
    if (t.owner) return;
    if (buildableOnly && !isBuildableTile(t)) return;
    for (const [dx, dy] of NEIGHBORS4) {
      if (getTile(world, gx + dx, gy + dy)?.owner === kingdomId) { list.push(t); return; }
    }
  });
  return list;
}

/** เดินจาก from ไป to ได้ไหม ({gx, gy} ทั้งคู่) options ส่งต่อให้ findPath */
export function isReachable(world, from, to, options = {}) {
  return findPath(world, from, to, options) !== null;
}

/** ตัวเลขลำดับจาก id แบบ "prefix_12" (ใช้เรียงตามลำดับที่สร้าง) */
export function idOrder(id) {
  const n = Number(String(id).split('_').pop());
  return Number.isFinite(n) ? n : 0;
}
