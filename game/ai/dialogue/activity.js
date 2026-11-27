// ผู้ดูแล: ผู้ช่วย2 — ป้ายภาษาไทยของกิจกรรมชาวเมือง (agent.activity, docs/ENGINE.md §19 และ §16)
// sim (ผู้ช่วย3) ตั้งรหัสสั้นทุก step: gather:<objectType> work:<buildingType> carry:<resource> build:<buildingType>
//   home sleep school guild flee idle play — ไฟล์นี้แปลงเป็นป้าย "🪓 ไปตัดต้นโอ๊ก" ให้ UI (ผู้ช่วย1) แสดงบนการ์ดชาวเมือง
// ไม่มี state ไม่ใช้ rng | ผลเป็นข้อความล้วน (UI escapeHtml เอง) | รหัสที่ไม่รู้จักได้ป้าย "ว่างอยู่" เสมอ (ไม่โชว์รหัสอังกฤษ)
import { BUILDING_INFO } from '@/game/config/buildingNames';

export const ACTIVITY_PLAIN = Object.freeze(['home', 'sleep', 'school', 'guild', 'flee', 'idle', 'play']);
export const ACTIVITY_PREFIXES = Object.freeze(['gather', 'work', 'carry', 'build']);
/** รูปแบบรหัสที่ถูกต้อง (schema ของเซฟใช้ตัวนี้ตรวจ agent.activity) */
export const ACTIVITY_PATTERN = new RegExp(`^(?:(?:${ACTIVITY_PREFIXES.join('|')}):[a-z][a-z0-9_]{0,31}|${ACTIVITY_PLAIN.join('|')})$`);

export const ACTIVITY_LABELS = Object.freeze({
  home: '🏠 กลับบ้าน / พักที่บ้าน',
  sleep: '😴 นอนหลับ',
  school: '📚 เรียนที่โรงเรียน',
  guild: '⚔️ ล่ามอนสเตอร์',
  flee: '😱 หนีมอนสเตอร์',
  idle: '💤 ว่างอยู่',
  play: '🪁 เล่นกับเพื่อน',
});

// gather:<objectType> — กริยาตามชนิดแหล่ง (ชื่อตรงกับป้ายวัตถุบนแผนที่ใน game/engine/input.js)
export const GATHER_LABELS = Object.freeze({
  oak: '🪓 ไปตัดต้นโอ๊ก',
  pine: '🪓 ไปตัดต้นสน',
  jungle_tree: '🪓 ไปตัดต้นไม้ป่า',
  stone: '⛏️ ไปขุดหิน',
  gold_ore: '⛏️ ไปขุดแร่ทอง',
  berry: '🫐 ไปเก็บเบอร์รี่',
  herb: '🌿 ไปเก็บสมุนไพร',
  fish: '🎣 ไปตกปลา',
  fish_spot: '🎣 ไปตกปลา',
});

// carry:<resource> — ขนของไปคลัง/ลานเมือง
export const CARRY_LABELS = Object.freeze({
  food: '🧺 ขนอาหารเข้าคลัง',
  wood: '🪵 ขนไม้เข้าคลัง',
  stone: '🪨 ขนหินเข้าคลัง',
  gold: '🪙 ขนทองเข้าคลัง',
  herbs: '🌿 ขนสมุนไพรเข้าคลัง',
  crystal: '💎 นำคริสตัลกลับเมือง',
});

// work:<buildingType> — กริยาเฉพาะอาคารที่มีคนประจำ (ไม่มีในตาราง = "ทำงานที่<ชื่ออาคาร>")
export const WORK_LABELS = Object.freeze({
  farm: '🌾 ทำนาที่แปลงเกษตร',
  fishing_dock: '🎣 ออกเรือที่ท่าเรือประมง',
  herb_garden: '🌿 ปลูกสมุนไพร',
  lumber_camp: '🪵 เลื่อยไม้ที่โรงตัดไม้',
  quarry: '⛏️ สกัดหินที่เหมืองหิน',
  workshop: '🛠️ ประดิษฐ์ของที่โรงช่าง',
  shop: '🏪 ขายของที่ร้านค้า',
  restaurant: '🍳 ทำอาหารที่ร้านอาหาร',
  hospital: '🏥 ดูแลคนไข้ที่โรงพยาบาล',
  police_station: '🚓 ตรวจตราที่สถานีตำรวจ',
  school: '🏫 สอนที่โรงเรียน',
  guild_hall: '⚔️ ประจำการที่กิลด์',
  warehouse: '📦 จัดของในคลังเสบียง',
});

const nameOf = (type) => BUILDING_INFO[type]?.name;
const iconOf = (type) => BUILDING_INFO[type]?.icon ?? '🛠️';

/**
 * ป้ายภาษาไทยของรหัสกิจกรรม เช่น 'gather:oak' → '🪓 ไปตัดต้นโอ๊ก', 'work:quarry' → '⛏️ สกัดหินที่เหมืองหิน'
 * @param {string} code agent.activity
 * @returns {string} ป้ายพร้อมอีโมจิ (รหัสผิด/ไม่รู้จัก → ป้ายของ 'idle')
 */
export function activityLabel(code) {
  if (typeof code !== 'string' || !ACTIVITY_PATTERN.test(code)) return ACTIVITY_LABELS.idle;
  if (ACTIVITY_LABELS[code]) return ACTIVITY_LABELS[code];
  const [kind, arg] = code.split(':');
  if (kind === 'gather') return GATHER_LABELS[arg] ?? '🧺 ออกไปหาของ';
  if (kind === 'carry') return CARRY_LABELS[arg] ?? '🧺 ขนของเข้าคลัง';
  if (kind === 'work') return WORK_LABELS[arg] ?? (nameOf(arg) ? `${iconOf(arg)} ทำงานที่${nameOf(arg)}` : '🛠️ ทำงานในเมือง');
  if (kind === 'build') return nameOf(arg) ? `🔨 สร้าง${nameOf(arg)}` : '🔨 ก่อสร้าง';
  return ACTIVITY_LABELS.idle;
}
