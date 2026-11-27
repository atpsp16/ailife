// ============================================================================
// ฟองน้ำตามตลิ่ง (ฤดูหนาว = ขอบน้ำแข็ง) — ใช้ร่วม Pixi GroundLayer และ Canvas2D ground.js (แบบเดียวกับ doors.js)
// - ช่องน้ำที่ติดบก (4 ทิศ) วาดฟองบนผิวน้ำตามขอบที่ติดบก: เส้นนุ่ม 2 ชั้น + จุดฟองเล็ก (ตำแหน่งคงที่จาก hash ของช่อง)
// - อยู่ในชั้นพื้น (แถบ Graphics / ภาพพื้น cache) → ไม่มีต้นทุนต่อเฟรม | mask อยู่ใน tileSig → ภูมิประเทศเปลี่ยนแล้ววาดใหม่เอง
// - ผิวน้ำต่ำกว่าพื้น 4: ขอบด้านหลัง (ติดบกด้านบนจอ) วาดตามขอบผิวน้ำ | ขอบด้านหน้า (บกอยู่หน้า วาดทับทีหลัง) วาดใต้ขอบบก
// - เปิดหมอก: ไม่วาดขอบที่ติดช่องที่ยังไม่สำรวจ (ไม่บอกรูปแผ่นดินในหมอก)
// ============================================================================

const HW = 32;
const HH = 16;
const SINK = 4;

// บิตทิศของบกเทียบช่องน้ำ: ขอบบนขวา (gy-1) / บนซ้าย (gx-1) / ล่างขวา (gx+1) / ล่างซ้าย (gy+1)
const DIRS = [[0, -1, 1], [-1, 0, 2], [1, 0, 4], [0, 1, 8]];

let cache = new Uint8Array(0);

const isLand = (t) => !!t && t.terrain !== 'water';

/** mask ต่อช่อง (index gx*N+gy) เฉพาะช่องน้ำ | คืน array เดิมที่ใช้ซ้ำทุกเฟรม (ห้ามเก็บข้ามเฟรม) */
export function computeShoreMasks(grid, fog = false) {
  const N = grid.length;
  if (cache.length !== N * N) cache = new Uint8Array(N * N);
  else cache.fill(0);
  for (let gx = 0; gx < N; gx++) {
    const col = grid[gx];
    for (let gy = 0; gy < N; gy++) {
      const t = col[gy];
      if (t.terrain !== 'water' || (fog && !t.explored)) continue;
      let m = 0;
      for (const [dx, dy, bit] of DIRS) {
        const n = grid[gx + dx]?.[gy + dy];
        if (isLand(n) && !(fog && !n.explored)) m |= bit;
      }
      cache[gx * N + gy] = m;
    }
  }
  return cache;
}

/**
 * เส้นขอบตลิ่งของช่องน้ำที่มุมบนอยู่ที่ (x, y) (พิกัดโลก ระนาบพื้น): fn(x1, y1, x2, y2, front, bit)
 * ขอบหน้าถูกบกด้านหน้าทับครึ่งล่าง จึงเลื่อนขึ้นไปใต้ขอบบก | inset = ระยะร่นเข้าในผิวน้ำ (หน่วยโลก)
 */
export function forEachShoreEdge(x, y, mask, fn, inset = 2) {
  if (!mask) return;
  const cx = x, cy = y + HH + SINK; // กลางผิวน้ำ
  const T = [x, y + SINK], R = [x + HW, y + HH + SINK], B = [x, y + 2 * HH + SINK], L = [x - HW, y + HH + SINK];
  const edges = [[T, R, false, 1], [L, T, false, 2], [R, B, true, 4], [B, L, true, 8]];
  for (const [p, q, front, bit] of edges) {
    if (!(mask & bit)) continue;
    // ขอบหน้า: ผิวน้ำที่มองเห็นสิ้นสุดที่ขอบบก (สูงกว่าขอบผิวน้ำ SINK)
    const lift = front ? SINK : 0;
    let x1 = p[0], y1 = p[1] - lift, x2 = q[0], y2 = q[1] - lift;
    // ร่นเข้ากลางช่อง + หดปลายเล็กน้อย (มุมที่ไม่มีบกต่อไม่โผล่ปลายแหลม)
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const k = inset / Math.hypot(cx - mx, cy - my);
    const ox = (cx - mx) * k, oy = (cy - my) * k;
    const shrink = (a, b) => [a[0] + (b[0] - a[0]) * 0.06, a[1] + (b[1] - a[1]) * 0.06];
    const a = shrink([x1 + ox, y1 + oy], [x2 + ox, y2 + oy]);
    const b = shrink([x2 + ox, y2 + oy], [x1 + ox, y1 + oy]);
    fn(a[0], a[1], b[0], b[1], front, bit);
  }
}

/** จุดฟองเล็กตามขอบ (คงที่ต่อช่อง/ขอบ): fn(cx, cy, r, alpha) */
export function forEachFoamDot(gx, gy, x1, y1, x2, y2, bit, fn) {
  let h = (Math.imul(gx + 31, 2654435761) ^ Math.imul(gy + 17, 40503) ^ Math.imul(bit, 97)) >>> 0;
  const next = () => { h = (Math.imul(h ^ (h >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return h / 4294967296; };
  const n = 3 + (h % 3);
  // ทิศเข้ากลางผิวน้ำ (ตั้งฉากกับขอบ)
  const ex = x2 - x1, ey = y2 - y1, len = Math.hypot(ex, ey) || 1;
  let nx = -ey / len, ny = ex / len;
  if ((bit === 1 || bit === 2) ? ny < 0 : ny > 0) { nx = -nx; ny = -ny; }
  for (let i = 0; i < n; i++) {
    const t = 0.12 + next() * 0.76;
    const off = 2 + next() * 3.2;
    fn(x1 + ex * t + nx * off, y1 + ey * t + ny * off, 0.8 + next() * 0.9, 0.55 + next() * 0.35);
  }
}

/** สีฟอง/ขอบน้ำแข็ง: เส้นนอกกว้างจาง + เส้นในแคบเข้ม + จุด */
export const SHORE_STYLE = {
  summer: { outer: 'rgba(255, 255, 255, 0.30)', outerW: 5.2, inner: 'rgba(255, 255, 255, 0.80)', innerW: 1.9, dot: '#ffffff' },
  winter: { outer: 'rgba(219, 234, 254, 0.62)', outerW: 7.5, inner: 'rgba(248, 250, 252, 0.97)', innerW: 3, dot: '#f8fafc' },
};
