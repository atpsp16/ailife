// ============================================================================
// ยอดเขา: พีระมิดหินบนหน้าบนของช่องภูเขา ภูเขาจึงไม่เป็นกล่องแบน (Pixi และ Canvas2D ใช้รูปทรง/สีชุดเดียวกัน)
// - ช่องด้านในเทือกเขา (มีภูเขารอบตัวมาก) ยอดสูงและมีหิมะปกยอด ช่องริมเป็นเนินหินเตี้ย
// - ช่องน้ำตกที่เห็นสายน้ำไม่มียอด (เป็นแอ่งต้นน้ำบนหน้าผา)
// - ความสูง/เอียงของยอดคงที่ตามตำแหน่ง (hash) ทุกเครื่องเห็นเหมือนกัน
// ใช้ทั้งในชั้นพื้นและในตัวบังตามลำดับความลึก (ยอดเขาบังตัวละครที่อยู่ข้างหลังได้)
// ============================================================================

const HW = 32;
const HH = 16;
const INSET = 0.86;
const SNOW_FRAC = 0.42;
// แสงมาจากซ้าย (เหมือนผนังอาคาร/หน้าผา): ด้านซ้ายสว่าง ด้านขวาเข้ม ด้านหลังสว่างกว่าด้านหน้า (หันขึ้นฟ้ามากกว่า)
const ROCK = { bl: '#b4c0cf', br: '#93a1b5', fl: '#8796ab', fr: '#66758b' };
const SNOW = { bl: '#f8fafc', br: '#e2e8f0', fl: '#eef2f7', fr: '#cfd8e3' };
const FACES = [['T', 'L', 'bl'], ['T', 'R', 'br'], ['L', 'B', 'fl'], ['B', 'R', 'fr']];

/** ยอดของช่องภูเขา { h: ความสูงเหนือหน้าบน (px โลก), ox: เยื้องซ้ายขวา, snow } หรือ null ถ้าไม่มียอด */
export function peakOf(grid, gx, gy) {
  const tile = grid?.[gx]?.[gy];
  if (!tile || tile.terrain !== 'mountain') return null;
  // ช่องน้ำตกที่สายน้ำมองเห็น (ช่องด้านหน้าไม่ใช่ภูเขาทั้งหมด) เป็นแอ่งต้นน้ำราบ | ที่ถูกภูเขาด้านหน้าบังหมดมียอดได้
  if (tile.hasWaterfall && !(grid[gx + 1]?.[gy]?.terrain === 'mountain' && grid[gx]?.[gy + 1]?.terrain === 'mountain' && grid[gx + 1]?.[gy + 1]?.terrain === 'mountain')) return null;
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if ((dx || dy) && grid[gx + dx]?.[gy + dy]?.terrain === 'mountain') n++;
    }
  }
  const hash = (Math.imul(gx + 1, 73856093) ^ Math.imul(gy + 1, 19349663)) >>> 0;
  const j = hash % 7;
  const h = n >= 7 ? 22 + 2 * j : n >= 4 ? 13 + 2 * j : 6 + j;
  return { h, ox: ((hash >>> 4) % 9) - 4, snow: h >= 20 };
}

/** ความสูงที่ยอดยื่นเหนือหน้าบนของช่อง (0 ถ้าไม่มียอด) ใช้กับกรอบ/การตัดนอกจอ */
export function peakHeight(grid, gx, gy) {
  return peakOf(grid, gx, gy)?.h ?? 0;
}

/**
 * รูปหน้าของยอดเขาเรียงจากหลังไปหน้า: [[x1, y1, x2, y2, x3, y3], สี]
 * x = จุดยึดของช่อง, top = y ของมุมบนของหน้าบน (y ของช่อง - elevation)
 */
export function peakFaces(x, top, peak, isWinter) {
  const cy = top + HH;
  const P = {
    T: [x, cy - HH * INSET],
    R: [x + HW * INSET, cy],
    B: [x, cy + HH * INSET],
    L: [x - HW * INSET, cy],
  };
  const ax = x + peak.ox, ay = cy - peak.h;
  const base = isWinter ? SNOW : ROCK;
  const out = [];
  for (const [a, b, k] of FACES) {
    const p = P[a], q = P[b];
    out.push([[p[0], p[1], q[0], q[1], ax, ay], base[k]]);
    if (peak.snow && !isWinter) {
      const f = SNOW_FRAC;
      out.push([[ax + (p[0] - ax) * f, ay + (p[1] - ay) * f, ax + (q[0] - ax) * f, ay + (q[1] - ay) * f, ax, ay], SNOW[k]]);
    }
  }
  return out;
}
