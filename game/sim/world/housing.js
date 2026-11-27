// ผู้ดูแล: ผู้ช่วย3 — จัดบ้านให้ชาวเมือง (homeId) และค้นอาคารจาก id
// บ้านเดิมที่ยังมีเตียงจะถูกเก็บไว้ (ไม่ย้ายคนไปมา) คนที่เหลือได้บ้านตามลำดับ id = คนที่มาก่อนได้ก่อน
import { HOUSING_TYPES, bedsOfBuilding, getTile, idOrder, kingdomBuildings } from '@/game/sim/world/grid';

/**
 * จัดบ้านให้ชาวเมืองของเมืองนี้ใหม่
 * @returns {number} จำนวนคนไร้บ้านหลังจัด
 */
export function assignHomes(world, kingdomId) {
  const houses = kingdomBuildings(world, kingdomId)
    .filter((b) => HOUSING_TYPES.has(b.type))
    .sort((a, b) => idOrder(a.id) - idOrder(b.id));
  const free = new Map(houses.map((h) => [h.id, bedsOfBuilding(h)])); // เตียงตามระดับบ้าน (§18)
  const people = (world.agents ?? []).filter((a) => a.kingdom === kingdomId).sort((a, b) => idOrder(a.id) - idOrder(b.id));
  const waiting = [];
  for (const a of people) {
    const left = a.homeId ? free.get(a.homeId) : undefined;
    if (left > 0) free.set(a.homeId, left - 1);
    else {
      a.homeId = null;
      waiting.push(a);
    }
  }
  let homeless = 0;
  for (const a of waiting) {
    const house = houses.find((h) => free.get(h.id) > 0);
    if (!house) { homeless++; continue; }
    a.homeId = house.id;
    free.set(house.id, free.get(house.id) - 1);
  }
  return homeless;
}

// cache id → Building ต่อกริด (สร้างใหม่อัตโนมัติเมื่อพบว่าข้อมูลเก่า)
let indexGrid = null;
let index = new Map();

function rebuildIndex(world) {
  index = new Map();
  indexGrid = world.grid;
  const grid = world.grid ?? [];
  for (let gx = 0; gx < grid.length; gx++) {
    for (let gy = 0; gy < grid[gx].length; gy++) {
      const b = grid[gx][gy].building;
      if (b?.id) index.set(b.id, b);
    }
  }
}

/** หาอาคารจาก id (null ถ้าไม่มีแล้ว) */
export function buildingById(world, id) {
  if (!id) return null;
  if (indexGrid !== world.grid) rebuildIndex(world);
  let b = index.get(id);
  if (!b || getTile(world, b.gx, b.gy)?.building !== b) {
    rebuildIndex(world);
    b = index.get(id);
  }
  return b ?? null;
}
