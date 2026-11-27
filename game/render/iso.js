import { TILE_H, TILE_W } from '@/game/config/constants';

// ============================================================================
// คณิตศาสตร์ isometric ที่ตัววาดทุกตัวใช้ร่วมกัน (ไม่พึ่งเมธอดของ IsometricWorld)
// พิกัดโลก: (0,0) = มุมบนของช่อง (0,0) | จอ = translate(width/2 + camera.x, camera.y) แล้ว scale(zoom)
// ============================================================================

export const HALF_W = TILE_W / 2;
export const HALF_H = TILE_H / 2;

/** มุมบนของช่อง (gx, gy) ในพิกัดโลก (เหมือน IsometricWorld.gridToScreen) */
export function gridToScreen(gx, gy) {
  return { x: (gx - gy) * HALF_W, y: (gx + gy) * HALF_H };
}

/** จุดบนจอ → พิกัดโลก */
export function screenToWorld(camera, sx, sy, width) {
  return { x: (sx - width / 2 - camera.x) / camera.zoom, y: (sy - camera.y) / camera.zoom };
}

/** พิกัดโลก → พิกัดช่องแบบทศนิยม (floor แล้วได้ช่องที่จุดนั้นอยู่บนระนาบพื้น) */
export function worldToGrid(wx, wy) {
  return { gx: (wx / HALF_W + wy / HALF_H) / 2, gy: (wy / HALF_H - wx / HALF_W) / 2 };
}

/** ช่องในกริด หรือ null ถ้าอยู่นอกแผนที่ */
export function tileAt(grid, gx, gy) {
  if (gx < 0 || gy < 0 || gx >= grid.length) return null;
  const col = grid[gx];
  return gy < col.length ? col[gy] : null;
}

/** มองเห็นตำแหน่งนี้ไหม (เปิดหมอกแล้วช่องยังไม่สำรวจ = มองไม่เห็น) เหมือน scene.js */
export function isVisibleAt(grid, gx, gy, fog) {
  if (!fog) return true;
  const t = tileAt(grid, Math.round(gx), Math.round(gy));
  return !!(t && t.explored);
}

/** ช่องภูเขาที่ถูกยกสูงอยู่บนจอ (ในหมอกที่ยังไม่สำรวจ ภูเขาจะแบนราบ) */
export function isRaisedMountain(tile, fog) {
  return tile.terrain === 'mountain' && !(fog && !tile.explored);
}
