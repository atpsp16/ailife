// ผู้ดูแล: ผู้ช่วย3 — วัตถุบนแผนที่ (ต้นไม้/หิน/แร่/พืช/จุดปลา) และเขตภูมิประเทศ (biome) ในที่เดียว (docs/ENGINE.md §20)
// ทุกระบบอ่านจากที่นี่: ชาวเมืองเก็บของ (agents.js), สร้างแผนที่ (generate.js), AI (perception), ป้ายไทย (UI/ข้อความ), ตัววาด
// ต้นไม้ทุกชนิดให้ "ไม้" เท่ากันต่อรอบ (ต่างกันแค่หน้าตาและปริมาณต่อต้นใน balance.world.resources) — เศรษฐกิจไม่เปลี่ยน
// ผลึกเกลือ = หินแบบหนึ่ง (ให้หิน) | look = ภาพสำรองที่ตัววาดใช้ได้จนกว่าภาพใหม่ของชนิดนั้นจะมา

/** kind = หมวดที่ใช้นับความยุติธรรม/การันตีรอบเมือง | resource = ทรัพยากรที่ได้ | group = หมวดเวลาเก็บ (balance.world.agents.gatherMinutes) */
export const MAP_OBJECTS = Object.freeze({
  // ---- ต้นไม้ (ไม้) ----
  date_palm: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ปาล์มอินทผลัม', icon: '🌴', look: 'jungle_tree' },
  jungle_tree: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ปาล์มป่า', icon: '🌴', look: 'jungle_tree' },
  acacia: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ต้นอะคาเซีย', icon: '🌳', look: 'oak' },
  olive: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ต้นมะกอก', icon: '🫒', look: 'oak' },
  pine: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ต้นสน', icon: '🌲', look: 'pine' },
  cactus: { kind: 'tree', resource: 'wood', group: 'tree', name: 'กระบองเพชร', icon: '🌵', look: 'pine' },
  oak: { kind: 'tree', resource: 'wood', group: 'tree', name: 'ต้นโอ๊ก', icon: '🌳', look: 'oak', legacy: true }, // เซฟเก่า (แผนที่ใหม่ไม่สร้างแล้ว)
  // ---- หิน/แร่ ----
  stone: { kind: 'stone', resource: 'stone', group: 'ore', name: 'หิน', icon: '🪨', look: 'stone' },
  salt_crystal: { kind: 'stone', resource: 'stone', group: 'ore', name: 'ผลึกเกลือ', icon: '🧂', look: 'stone' },
  gold_ore: { kind: 'gold_ore', resource: 'gold', group: 'ore', name: 'แร่ทอง', icon: '🪙', look: 'gold_ore' },
  // ---- พืช ----
  berry: { kind: 'berry', resource: 'food', group: 'berry', name: 'พุ่มเบอร์รี่', icon: '🫐', look: 'berry' },
  herb: { kind: 'herb', resource: 'herbs', group: 'herb', name: 'สมุนไพร', icon: '🌿', look: 'herb' },
  // ---- น้ำ ----
  fish_spot: { kind: 'fish_spot', resource: 'food', group: 'fish', name: 'ฝูงปลา', icon: '🐟', look: 'fish_spot' },
});

const typesOfKind = (kind) => Object.freeze(Object.keys(MAP_OBJECTS).filter((t) => MAP_OBJECTS[t].kind === kind));

/** ต้นไม้ทุกชนิด (รวมชนิดเดิมจากเซฟเก่า) */
export const TREE_TYPES = typesOfKind('tree');
/** หินทุกชนิด (ไม่รวมแร่ทอง) */
export const STONE_TYPES = typesOfKind('stone');

/** ทรัพยากรที่ได้จากวัตถุชนิดนี้ ('fish' = ตกปลาจากริมน้ำ) */
export const resourceOfObject = (type) => (type === 'fish' ? 'food' : MAP_OBJECTS[type]?.resource ?? null);
/** หมวดความยุติธรรม/การันตี: tree / stone / gold_ore / berry / herb / fish_spot (ชนิดที่ไม่รู้จัก = ชื่อเดิม) */
export const kindOfObject = (type) => MAP_OBJECTS[type]?.kind ?? type;
/** ชื่อไทยของวัตถุ (ไม่มีอีโมจิ) */
export const objectName = (type) => MAP_OBJECTS[type]?.name ?? 'สิ่งของ';
/** ป้ายพร้อมอีโมจิ เช่น "🌵 กระบองเพชร" (ไม่รู้จัก = "📦 สิ่งของ" ไม่ให้รหัสอังกฤษหลุดขึ้นจอ) */
export const objectLabel = (type) => (MAP_OBJECTS[type] ? `${MAP_OBJECTS[type].icon} ${MAP_OBJECTS[type].name}` : '📦 สิ่งของ');

// ---------------------------------------------------------------------------
// เขตภูมิประเทศ (tile.biome) — เป็นหน้าตาและการกระจายวัตถุ/น้ำ/ภูเขาเท่านั้น (terrain ยังเป็น grass/water/mountain เหมือนเดิม)
// ---------------------------------------------------------------------------
export const BIOMES = Object.freeze({
  oasis: { name: 'โอเอซิส', habitable: true },
  savanna: { name: 'ทุ่งหญ้าสะวันนา', habitable: true },
  jungle: { name: 'ป่าปาล์ม', habitable: true },
  desert: { name: 'ทะเลทราย', habitable: false },
  canyon: { name: 'หุบผาแดง', habitable: false },
  saltflat: { name: 'ทุ่งเกลือ', habitable: false },
  highland: { name: 'ที่ราบสูง', habitable: false },
});
export const BIOME_IDS = Object.freeze(Object.keys(BIOMES));
/** เขตที่อาณาจักรเริ่มต้นได้ */
export const HABITABLE_BIOMES = Object.freeze(BIOME_IDS.filter((b) => BIOMES[b].habitable));
/** biome ของเซฟเก่า → ใหม่ (ผู้ช่วย2 ใช้ใน migrate) */
export const LEGACY_BIOME = Object.freeze({ mint: 'oasis', amber: 'desert', jungle: 'jungle' });
