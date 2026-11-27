// ตัวสุ่มแบบมี seed (mulberry32) — ทุกอย่างใน sim/ai ต้องสุ่มผ่านตัวนี้ ห้ามใช้ Math.random
// เพื่อให้ seed เดิมเล่นซ้ำได้ผลเดิม และเซฟ/โหลดแล้วสุ่มต่อจากจุดเดิม (เก็บ state ไว้ใน gameState.rngState)

/** แปลง seed (ตัวเลขหรือข้อความ) เป็นเลข 32 บิต ด้วย FNV-1a ("ab" กับ "ba" ได้ค่าต่างกัน) */
export function hashSeed(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value >>> 0;
  const str = String(value ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * @param {number|string} seedOrState seed หรือ state ที่ได้จาก getState()
 * @returns {{ next(): number, float(min?: number, max?: number): number, int(min: number, max: number): number,
 *   chance(p: number): boolean, pick<T>(list: T[]): T|undefined, shuffle<T>(list: T[]): T[],
 *   getState(): number, setState(state: number): void }}
 */
export function createRng(seedOrState = 1) {
  let s = hashSeed(seedOrState);

  /** ค่าสุ่มในช่วง [0, 1) */
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    float: (min = 0, max = 1) => min + next() * (max - min),
    /** จำนวนเต็มในช่วง [min, max] รวมทั้งสองฝั่ง */
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (list) => (list.length ? list[Math.floor(next() * list.length)] : undefined),
    /** สลับลำดับในที่ (Fisher–Yates) แล้วคืน list เดิม */
    shuffle: (list) => {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      return list;
    },
    getState: () => s,
    setState: (state) => { s = state >>> 0; },
  };
}
