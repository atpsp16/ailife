import { positionSmoother } from '@/game/render/interp';

// ============================================================================
// กล้องตามชาวเมือง (isoWorld.follow(agentId | null) — ผู้ช่วย4)
// - ตัววาด (Pixi / Canvas2D) เรียก followTick(world) ต้นทุกเฟรม ก่อนคำนวณส่วนที่อยู่บนจอ → กล้องลื่นทุกเฟรม
// - ตามตำแหน่งที่วาดจริง (positionSmoother) ค่อยๆ เลื่อนเข้าหาแบบอิงเวลาจริง (ลื่นเท่ากันทุก fps)
// - กึ่งกลาง = พื้นที่ที่ HUD ไม่บัง (world.viewInsets() = hudInsets ใน IsometricWorld: data-map-inset / top-bar / bottom-toolbar)
// - อยู่ในบ้าน/อาคาร (indoors) = กล้องรอที่เดิม | หายจากโลกเกิน 2 วินาที (ตาย/ย้ายออก) = หยุดเอง
// - ผู้เล่นลากแผนที่ / คลิกมินิแมพ / กลับเมือง / ดูทั้งแผนที่ = หยุด (input.js, IsometricWorld เรียก stopFollow)
// - onFollowChange(({ id, reason }) => …): id = คนที่ตามอยู่ (null = หยุด) | reason = 'start' | 'stop' | 'drag' | 'gone' | 'focus'
// ============================================================================

const EASE_PER_SEC = 9;      // ความไวในการเลื่อนเข้าหา (ยิ่งมากยิ่งติดตัว)
const GONE_AFTER_MS = 2000;
const BODY_OFFSET_Y = 6;     // เล็งกลางตัว (จุดยึดอยู่มุมบนของช่อง กลางตัวราว y + 6)

const state = { id: null, lastAt: 0, missingSince: 0 };
const listeners = new Set();

function notify(reason) {
  const info = { id: state.id, reason };
  for (const fn of [...listeners]) {
    try { fn(info); } catch (err) { console.error('follow listener error', err); }
  }
}

/** เริ่มตาม (id) / หยุด (null) */
export function follow(agentId) {
  const id = agentId == null || agentId === '' ? null : agentId;
  if (id === state.id) return;
  state.id = id;
  state.lastAt = 0;
  state.missingSince = 0;
  notify(id ? 'start' : 'stop');
}

/** หยุดตามเพราะผู้เล่นคุมกล้องเอง (ลาก/มินิแมพ/กลับเมือง) */
export function stopFollow(reason = 'stop') {
  if (state.id === null) return;
  state.id = null;
  notify(reason);
}

export const followingId = () => state.id;

/** สมัครฟังการเริ่ม/หยุดตาม → ฟังก์ชันยกเลิก */
export function onFollowChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** เรียกต้นทุกเฟรมจากตัววาด */
export function followTick(world, now = performance.now()) {
  if (state.id === null || !world?.camera) return;
  const dt = state.lastAt ? Math.min(0.1, Math.max(0, (now - state.lastAt) / 1000)) : 1 / 60;
  state.lastAt = now;
  const agent = world.agents?.find((a) => a.id === state.id);
  if (!agent) {
    if (!state.missingSince) state.missingSince = now;
    else if (now - state.missingSince > GONE_AFTER_MS) stopFollow('gone');
    return;
  }
  state.missingSince = 0;
  if (agent.indoors) return; // อยู่ในบ้าน/อาคาร: ไม่ได้วาด รอที่เดิม
  const p = positionSmoother.positionOf(agent);
  const cam = world.camera;
  const z = cam.zoom > 0 ? cam.zoom : 1;
  const w = window.innerWidth, h = window.innerHeight;
  const inset = typeof world.viewInsets === 'function' ? world.viewInsets() : null;
  const left = inset?.left || 0, right = inset?.right || 0, top = inset?.top || 0, bottom = inset?.bottom || 0;
  const cx = left + Math.max(0, w - left - right) / 2;
  const cy = top + Math.max(0, h - top - bottom) / 2;
  const tx = cx - w / 2 - (p.gx - p.gy) * 32 * z;
  const ty = cy - ((p.gx + p.gy) * 16 + BODY_OFFSET_Y) * z;
  const k = 1 - Math.exp(-EASE_PER_SEC * dt);
  cam.x += (tx - cam.x) * k;
  cam.y += (ty - cam.y) * k;
}
