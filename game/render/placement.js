// ============================================================================
// สถานะโหมดวางอาคาร (docs/ENGINE.md §19) — game/engine/input.js เป็นคนตั้ง ตัววาดทั้งสอง (Pixi/Canvas2D) อ่านอย่างเดียว
// - sites: ช่องที่วางได้ (Set ของ gx*N+gy) → ทาสีเขียว | zone: ช่องอื่นในเขตเมืองที่วางไม่ได้ → แดงจาง
// - hover / picked: ช่องที่เมาส์ชี้ / แตะเลือกไว้ (มือถือ รอยืนยัน) → เงาอาคารโปร่ง + กรอบเขียว/แดง
// - version เพิ่มทุกครั้งที่ข้อมูลเปลี่ยน (Pixi วาด overlay ใหม่เฉพาะตอนนั้น)
// ============================================================================

export const placement = {
  active: false,
  type: null,
  kingdom: null,
  N: 0,
  sites: new Set(),
  zone: new Set(),
  hover: null,   // { gx, gy, ok, reason }
  picked: null,  // { gx, gy, ok, reason } (แตะบนมือถือ รอกดยืนยัน)
  version: 0,
};

// ผู้ฟังการเริ่ม/จบโหมด (UI ซ่อนการ์ด/แผงระหว่างวาง) — เรียกเฉพาะตอน active เปลี่ยน ไม่ใช่ทุกครั้งที่เมาส์ขยับ
const listeners = new Set();

/** onPlacementChange(({ active, type }) => …) → ฟังก์ชันยกเลิก | type = ชนิดอาคารตอนเริ่ม, null ตอนจบ */
export function onPlacementChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify() {
  const info = { active: placement.active, type: placement.active ? placement.type : null };
  for (const fn of [...listeners]) {
    try { fn(info); } catch (err) { console.error('placement listener error', err); }
  }
}

export function setPlacement(patch) {
  const was = placement.active;
  Object.assign(placement, patch);
  placement.version++;
  if (placement.active !== was) notify();
}

export function clearPlacement() {
  const was = placement.active;
  placement.active = false;
  placement.type = null;
  placement.sites = new Set();
  placement.zone = new Set();
  placement.hover = null;
  placement.picked = null;
  placement.version++;
  if (was) notify();
}

/** 'ok' | 'bad' | null ของช่อง (ใช้ทาสีพื้น) */
export function placementTint(gx, gy) {
  if (!placement.active) return null;
  const i = gx * placement.N + gy;
  if (placement.sites.has(i)) return 'ok';
  if (placement.zone.has(i)) return 'bad';
  return null;
}

/** ช่องที่จะวาดเงาอาคาร (แตะเลือกไว้ก่อน ไม่งั้นช่องใต้เมาส์) → { gx, gy, ok, reason, building } | null */
export function placementGhost() {
  if (!placement.active) return null;
  const t = placement.picked || placement.hover;
  if (!t) return null;
  return { ...t, building: { type: placement.type, kingdom: placement.kingdom, gx: t.gx, gy: t.gy, door: null, level: 1 } };
}

// พื้นเป็นภาพหญ้าสีเขียวอยู่แล้ว ช่องที่วางได้จึงใช้เขียวมิ้นต์สว่าง + ขอบขาว (เห็นชัดบนหญ้า/ทราย/หิมะ)
export const PLACEMENT_COLORS = {
  ok: 'rgba(110, 255, 170, 0.42)', okEdge: 'rgba(255, 255, 255, 0.75)', okStroke: 'rgba(22, 163, 74, 1)',
  bad: 'rgba(239, 68, 68, 0.30)', badEdge: 'rgba(185, 28, 28, 0.45)', badStroke: 'rgba(220, 38, 38, 1)',
  hoverOk: 'rgba(74, 222, 128, 0.62)', hoverBad: 'rgba(239, 68, 68, 0.6)',
};
