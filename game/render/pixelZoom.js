// ============================================================================
// ซูมเป็นขั้นสำหรับชุดพิกเซลอาร์ต (docs/ENGINE.md §20)
// 1 พิกเซลศิลป์ = 2 หน่วยโลก → พิกเซลจอจริงต่อพิกเซลศิลป์ = 2 · zoom · devicePixelRatio ต้องเป็นจำนวนเต็ม ภาพจึงคมเท่ากันทุกจุด
// - ขั้นซูม (dpr 1): 0.5, 1, 1.5, 2, 2.5, 3 | ต่ำกว่า 1 พิกเซลจอต่อพิกเซลศิลป์ (ดูทั้งแผนที่) ซูมได้ต่อเนื่องตามเดิม
// - ชุดภาพเดิม (ไม่ใช่พิกเซล): ไม่ทำอะไร
// - camera.zoom เป็นค่าที่ปัดแล้วเสมอ (ตัววาด / hitTest / input ใช้ค่าเดียวกัน) | camera.zoomRaw = ค่าสะสมของล้อเมาส์/นิ้ว
// ============================================================================
import { isPixelArt } from '@/game/render/assets';

export const PIXEL_MAX_ZOOM = 3;

const dpr = () => (typeof window !== 'undefined' && window.devicePixelRatio) || 1;

/** ปัดซูมเป็นขั้นพิกเซล (ไม่ใช่ชุดพิกเซล = คืนค่าเดิม) */
export function snapZoom(z) {
  if (!isPixelArt() || !(z > 0)) return z;
  const d = dpr();
  const t = 2 * z * d;
  if (t < 1) return z;
  return (t < 1.5 ? 1 : Math.round(t)) / (2 * d);
}

/** ซูมสูงสุดของชุดภาพปัจจุบัน */
export const maxZoom = (base) => (isPixelArt() ? Math.max(base, PIXEL_MAX_ZOOM) : base);

/**
 * ซูมที่ตั้งจากทางอื่น (เริ่มเกม, ดูทั้งแผนที่, เปลี่ยนชุดภาพ) ยังไม่อยู่บนขั้น → ปัดเข้าขั้นโดยกลางจอคงที่
 * ตัววาดเรียกต้นเฟรม (ก่อน followTick) | คืน true ถ้าเปลี่ยน
 */
export function snapCameraZoom(camera, width, height) {
  const z = camera.zoom;
  const s = snapZoom(z);
  if (s === z || !(z > 0)) return false;
  const k = s / z;
  camera.x *= k;
  camera.y = height / 2 - (height / 2 - camera.y) * k;
  camera.zoom = s;
  return true;
}

/** ตำแหน่งจอที่ปัดเต็มพิกเซลจอจริง (กล้องเลื่อนแล้วภาพไม่สั่น/ไม่เบลอ) */
export function snapScreen(v) {
  if (!isPixelArt()) return v;
  const d = dpr();
  return Math.round(v * d) / d;
}
