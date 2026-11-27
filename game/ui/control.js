// ผู้ดูแล: ผู้ช่วย1 — "1 ผู้เล่น = 1 อาณาจักร" (docs/ENGINE.md §19)
// - เมืองของผู้เล่น = myKingdomId() (คนเดียว = gameState.playerKingdom, ออนไลน์ = เมืองที่ claim)
// - gameState.activeKingdom = เมืองที่ "กำลังดู" เท่านั้น — ดูเมืองอื่น = อ่านอย่างเดียว
// ทุกปุ่มสั่งงานถามที่นี่ว่าตอนนี้สั่งได้ไหม (คืนเหตุผลภาษาไทย หรือ null = สั่งได้)
import { gameState } from '@/game/core/state';
import { isConnected, isOnline, myKingdomId } from '@/game/client/dispatch';

const nameOf = (kId) => gameState.kingdoms?.[kId]?.name ?? kId;

/**
 * โหมด AI ของเมือง (§19: ai.mode = 'auto' | 'advisor' | 'off') — เซฟ/เอนจิ้นเก่ายังมีแค่ ai.enabled
 * @returns {'auto'|'advisor'|'off'}
 */
export function aiModeOf(kd) {
  const mode = kd?.ai?.mode;
  if (mode === 'auto' || mode === 'advisor' || mode === 'off') return mode;
  return kd?.ai?.enabled === false ? 'off' : 'auto';
}
export const AI_MODE_LABELS = { advisor: 'ที่ปรึกษา', off: 'เล่นเองทั้งหมด', auto: 'AI เล่นแทน' };

/** ผู้เล่นตั้งเองแล้ว AI ไม่ทับ (§19 ai.manual = { tax, ration, labor, hunt }) — เซฟเก่าใช้ ai.manualPolicy */
const MANUAL_LABELS = { tax: 'ภาษี', ration: 'ปันส่วน', labor: 'จุดเน้นแรงงาน', hunt: 'ล่ามอนสเตอร์' };
export function manualList(kd) {
  const m = kd?.ai?.manual;
  if (m && typeof m === 'object') return Object.keys(MANUAL_LABELS).filter((key) => m[key]).map((key) => MANUAL_LABELS[key]);
  return kd?.ai?.manualPolicy ? ['ภาษี', 'ปันส่วน'] : [];
}

/** เมืองของผู้เล่น (null = ออนไลน์ยังไม่ได้เลือก/ยังไม่เชื่อมต่อ) */
export const myKingdom = () => {
  const id = myKingdomId();
  return id && gameState.kingdoms?.[id] ? id : null;
};

/** เมืองที่กำลังดูอยู่ */
export const viewedKingdom = () => gameState.activeKingdom;

/** กำลังดูเมืองอื่นที่ไม่ใช่ของเรา (มีเมืองของเราแล้วเท่านั้น) */
export function isViewingOther() {
  const mine = myKingdom();
  return Boolean(mine && gameState.activeKingdom && gameState.activeKingdom !== mine);
}

/**
 * เหตุผลที่สั่งงานจากหน้าจอนี้ไม่ได้ตอนนี้ (null = สั่งได้)
 * @param {string} [kId] เมืองที่ปุ่มนั้นจะสั่ง (ค่าเริ่มต้น = เมืองที่กำลังดู)
 */
export function controlBlockReason(kId = gameState.activeKingdom) {
  if (isOnline() && !isConnected()) return 'ยังไม่ได้เชื่อมต่อโลกออนไลน์';
  const mine = myKingdom();
  if (!mine) return isOnline() ? 'เลือกอาณาจักรของคุณก่อนจึงสั่งงานได้' : 'ยังไม่มีเมืองของคุณในโลกนี้';
  if (kId && kId !== mine) return `ดูอยู่: ${nameOf(kId)} (เมืองคู่แข่ง) — สั่งงานได้เฉพาะ ${nameOf(mine)} เมืองของคุณ`;
  return null;
}
