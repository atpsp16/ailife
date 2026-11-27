// ผู้ดูแล: ผู้ช้วย5 — ชื่อและไอคอนของอาคาร (แยกไฟล์ไม่ import อะไร เพื่อให้ config อื่นใช้ได้โดยไม่ import วนกัน)
// ตาม docs/ENGINE.md §16: name = ชื่อล้วน (ไม่มีอีโมจิ ไม่มี "(ไม่จำกัด)") | ป้ายบนจอใช้ buildingLabel(type) = "🏠 กระท่อมไม้"
export const BUILDING_INFO = Object.freeze({
  townhall: { icon: '👑', name: 'ศาลากลาง' },
  house: { icon: '🏠', name: 'บ้าน' },
  hut: { icon: '🏠', name: 'กระท่อมไม้' },
  stone_house: { icon: '🏡', name: 'บ้านหิน' },
  mansion: { icon: '🏰', name: 'คฤหาสน์หรู' },
  farm: { icon: '🌾', name: 'แปลงเกษตร' },
  fishing_dock: { icon: '🎣', name: 'ท่าเรือประมง' },
  herb_garden: { icon: '🌿', name: 'สวนสมุนไพรและร้านยา' },
  lumber_camp: { icon: '🪵', name: 'โรงตัดไม้' },
  quarry: { icon: '⛏️', name: 'เหมืองหิน' },
  workshop: { icon: '🛠️', name: 'โรงช่างวิศวกรรม' },
  shop: { icon: '🏪', name: 'ร้านค้าตลาดกลาง' },
  restaurant: { icon: '🍳', name: 'ร้านอาหารชุมชน' },
  hospital: { icon: '🏥', name: 'โรงพยาบาลหลวง' },
  police_station: { icon: '🚓', name: 'สถานีตำรวจ' },
  school: { icon: '🏫', name: 'โรงเรียนฝึกอาชีพ' },
  guild_hall: { icon: '⚔️', name: 'กิลด์นักผจญภัย' },
  warehouse: { icon: '📦', name: 'คลังเสบียง' },
});

/** ชื่อล้วน "กระท่อมไม้" (ชนิดที่ไม่รู้จักคืน type เดิม) */
export function buildingName(type) {
  return BUILDING_INFO[type]?.name ?? String(type);
}

/** ป้ายบนจอ "🏠 กระท่อมไม้" (อีโมจิ + เว้นวรรค + ชื่อ) */
export function buildingLabel(type) {
  const info = BUILDING_INFO[type];
  return info ? `${info.icon} ${info.name}` : String(type);
}
