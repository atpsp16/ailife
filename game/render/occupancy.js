import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';

// ============================================================================
// ชาวเมืองที่อยู่ในบ้าน (agent.indoors) — ตัววาดไม่วาดตัว แต่บอกด้วยไฟหน้าต่างบ้านตอนกลางคืน
// - ใช้ตำแหน่งของคนที่อยู่ในบ้าน (ช่องประตู หรือช่องของบ้าน) จับคู่กับอาคาร ใช้ได้ทั้งโหมดคนเดียวและออนไลน์
//   (tick ออนไลน์ส่ง indoors แต่ไม่ส่ง homeId)
// - เฉพาะบ้าน (อาคารที่มีเตียง ไม่นับศาลากลาง): กลางคืนไฟติดเมื่อมีคนอยู่ ไม่มีคน = ไฟดับ
//   อาคารอื่น (ศาลากลาง ที่ทำงาน) ไฟติดกลางคืนเหมือนเดิม
// ============================================================================

let occ = new Uint8Array(0);

/** ช่องที่มีคนอยู่ในบ้าน (index gx*N+gy) คืน array ตัวเดิมที่ใช้ซ้ำทุกเฟรม */
export function markIndoors(agents, N) {
  if (occ.length !== N * N) occ = new Uint8Array(N * N);
  else occ.fill(0);
  if (!agents) return occ;
  for (const a of agents) {
    if (!a.indoors) continue;
    const gx = Math.round(a.gx), gy = Math.round(a.gy);
    if (gx >= 0 && gy >= 0 && gx < N && gy < N) occ[gx * N + gy] = 1;
  }
  return occ;
}

export function isHome(type) {
  // บ้าน (ENGINE.md §18) เตียงอยู่ใน levels[] ของ blueprint
  if (type === 'house') return true;
  return type !== 'townhall' && (BUILDING_BLUEPRINTS[type]?.beds ?? 0) > 0;
}

/** ไฟอาคารนี้ติดไหมตอนกลางคืน (บ้านต้องมีคนอยู่ที่ประตูหรือในช่องของบ้าน) */
export function buildingLit(building, gx, gy, N, occupancy) {
  if (!isHome(building.type)) return true;
  if (occupancy[gx * N + gy]) return true;
  const d = building.door;
  return !!d && d.gx >= 0 && d.gy >= 0 && d.gx < N && d.gy < N && occupancy[d.gx * N + d.gy] === 1;
}
