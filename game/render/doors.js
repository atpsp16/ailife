// ============================================================================
// บันไดหน้าประตูอาคาร (แผ่นหินเล็กบนช่องประตู ชิดด้านที่ติดอาคาร) ใช้ร่วมกันทั้ง Pixi และ Canvas2D
// - ช่องประตูคือช่องที่ติดกับอาคาร (building.door, ENGINE.md §5.3) วาดในชั้นพื้น ชาวเมืองที่ยืนบนช่องนั้นจึงทับได้ถูก
// - ประตูด้านหลัง (มองไม่เห็นบนผนัง) ยังเห็นแผ่นหินโผล่ข้างอาคาร ผู้เล่นจึงรู้ว่าทางเข้าอยู่ฝั่งไหน
// ============================================================================

// ทิศของอาคารเทียบช่องประตู → bit
const DIRS = [[1, 0, 1], [-1, 0, 2], [0, 1, 4], [0, -1, 8]];

import { buildingSprite } from '@/game/render/assets';

export const DOORSTEP_COLORS = { base: '#a8a29e', top: '#d6d3d1', baseWinter: '#d6d3d1', topWinter: '#f5f5f4' };

let cache = new Uint8Array(0);

/**
 * mask ต่อช่อง (index gx*N+gy): bit บอกว่ามีอาคารฝั่งไหนใช้ช่องนี้เป็นประตู (ช่องเดียวเป็นประตูให้หลายอาคารได้)
 * คืน array ตัวเดิมที่ใช้ซ้ำทุกเฟรม (ห้ามเก็บไว้ข้ามเฟรม)
 */
export function computeDoorMasks(grid) {
  const N = grid.length;
  if (cache.length !== N * N) cache = new Uint8Array(N * N);
  else cache.fill(0);
  for (let gx = 0; gx < N; gx++) {
    const col = grid[gx];
    for (let gy = 0; gy < N; gy++) {
      const b = col[gy].building;
      const d = b?.door;
      // อาคารที่ใช้ภาพวาดสำเร็จรูป (assets.js) มีบันไดหน้าประตูในภาพแล้ว ไม่ต้องวาดแผ่นหินซ้ำ
      if (!d || buildingSprite(b)) continue;
      const bx = gx - d.gx, by = gy - d.gy; // อาคารเทียบช่องประตู
      if (d.gx < 0 || d.gy < 0 || d.gx >= N || d.gy >= N) continue;
      for (const [dx, dy, bit] of DIRS) if (bx === dx && by === dy) cache[d.gx * N + d.gy] |= bit;
    }
  }
  return cache;
}

/**
 * แผ่นหินหน้าประตูของช่องประตูที่มุมบนอยู่ที่ (x, y): fn(cx, cy, dir)
 * dir = { ux, uy } 1 ช่องไปทางอาคาร และ { vx, vy } 1 ช่องตามแนวผนัง (พิกัดโลก)
 * - ประตูผนังหน้า (มองเห็นบนผนัง): แผ่นหินคร่อมขอบช่อง ยื่นเข้าไปถึงฐานผนัง (ผนังอาคารวาดทับส่วนที่เกิน)
 *   จึงติดประตูเสมอไม่ว่าอาคารกว้างแค่ไหน (ฐานอาคารอยู่กลางช่อง objects.js drawBuilding)
 * - ประตูด้านหลัง: แผ่นหินอยู่บนช่องประตูทั้งแผ่น (ช่องอาคารวาดทีหลังจะทับส่วนที่ยื่นเข้าไป)
 */
export function forEachDoorStep(x, y, mask, fn) {
  for (const [dx, dy, bit] of DIRS) {
    if (!(mask & bit)) continue;
    const ux = (dx - dy) * 32, uy = (dx + dy) * 16;
    const dir = dx !== 0 ? { ux, uy, vx: -32, vy: 16 } : { ux, uy, vx: 32, vy: 16 };
    const t = dx < 0 || dy < 0 ? 0.6 : 0.3;
    fn(x + ux * t, y + 16 + uy * t, dir);
  }
}

/** มุมของแผ่นหินตามแนวช่อง: ยาว ±along ช่องไปทางอาคาร กว้าง ±across ช่องตามแนวผนัง */
export function doorStepPoints(cx, cy, dir, along = 0.2, across = 0.15) {
  const ax = dir.ux * along, ay = dir.uy * along, bx = dir.vx * across, by = dir.vy * across;
  return [cx + ax + bx, cy + ay + by, cx + ax - bx, cy + ay - by, cx - ax - bx, cy - ay - by, cx - ax + bx, cy - ay + by];
}
