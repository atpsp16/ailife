// ผู้ดูแล: ผู้ช่วย2 (รายการ/ข้อความ/เงื่อนไข) | ตัวเลขรางวัล (reward) และเป้า (max): ผู้ช้วย5 — docs/ENGINE.md §19
// หลักรางวัล (ผู้ช้วย5): แต่ละข้อพอจ่าย "สิ่งที่ข้อถัดไปต้องใช้" รวมทั้งสาย ไม้ 125 หิน 60 ทอง 105 อาหาร 65 สมุนไพร 10
// สายภารกิจช่วงต้นเกม: พาผู้เล่นรู้จักระบบทีละอย่าง ทำทีละข้อตามลำดับในรายการนี้ (ระบบอยู่ที่ game/sim/systems/quests.js)
//
// ฟิลด์ของแต่ละข้อ:
//   id      รหัสถาวร (อยู่ในไฟล์เซฟ: kingdom.quest.done/active) — ห้ามเปลี่ยนชื่อ ถ้าเลิกใช้ให้ลบ (เซฟเก่าตัดทิ้งเอง)
//   icon, title, desc  ข้อความไทยบนจอ (desc บอกว่าต้องทำอะไร ที่ปุ่มไหน — ชื่อปุ่ม/หน้าต่างตาม ENGINE.md §16)
//   ui      คีย์ของ QUEST_UI/QUEST_GOTO = หมวด/แท็บที่ต้องเปิดไปทำ (ไม่มี = ไม่มีปุ่มพาไปทำ)
//   max     เป้า: สำเร็จเมื่อ measure(...) >= max (UI แสดงเป็น cur/max)
//   unit    หน่วยของตัวเลขความคืบหน้า (ไม่มี = ไม่แสดงหน่วย)
//   relative true = นับจากค่าตอนเริ่มภารกิจ (base) จึงไม่นับให้ย้อนหลังตอนเริ่มระบบกับเซฟกลางเกม
//   measure(f, k, base) → ตัวเลข  f = ข้อเท็จจริงของเมืองที่ระบบนับให้ (ดู factsOf ในระบบ), k = kingdom, base = kingdom.quest.base
//   reward  { food?, wood?, stone?, gold?, herbs?, happiness? } ทรัพยากรเข้าคลังผ่าน addResource(..., 'quest')
//
// ห้ามใช้ rng / เวลาจริง ในนี้ (ผลต้องเหมือนเดิมหลังเซฟ/โหลดกลางทาง)

// ที่อยู่ของคำสั่งบนจอ (UI แบบ A: แถบล่าง "สร้าง · ประชาชน · นโยบาย · วิจัย · การทูต" — game/ui/drawer.js CATEGORIES)
// UI เปลี่ยนชื่อหมวด/แท็บเมื่อไร แก้ที่นี่ที่เดียว (desc ทุกข้อใช้ตัวนี้)
export const QUEST_UI = Object.freeze({
  build: 'กด "สร้าง" ที่แถบล่าง',
  people: 'กด "ประชาชน" ที่แถบล่าง',
  school: 'กด "ประชาชน" ที่แถบล่าง แท็บ "โรงเรียน & อาชีพ"',
  guild: 'กด "ประชาชน" ที่แถบล่าง แท็บ "กิลด์ & ล่ามอน"',
  ration: 'กด "นโยบาย" ที่แถบล่าง แท็บ "ภาษี & ปันส่วน"',
  market: 'กด "นโยบาย" ที่แถบล่าง แท็บ "คลัง & ตลาด"',
  research: 'กด "วิจัย" ที่แถบล่าง',
  relations: 'กด "การทูต" ที่แถบล่าง แท็บ "ความสัมพันธ์ & ดินแดน"',
  trade: 'แท็บ "เจรจา & ข้อเสนอ"',
});
const UI = QUEST_UI;
// รหัสหมวด/แท็บสำหรับปุ่ม "พาไปทำ" บนการ์ดภารกิจ: UI เรียก openCategory(goto.cat, goto.tab) (game/ui/drawer.js)
// คีย์เดียวกับ QUEST_UI — ภารกิจแต่ละข้อเลือกด้วยฟิลด์ ui
export const QUEST_GOTO = Object.freeze({
  build: Object.freeze({ cat: 'build', tab: 'build' }),
  people: Object.freeze({ cat: 'people', tab: 'people' }),
  school: Object.freeze({ cat: 'people', tab: 'school' }),
  guild: Object.freeze({ cat: 'people', tab: 'guild' }),
  ration: Object.freeze({ cat: 'policy', tab: 'policy' }),
  market: Object.freeze({ cat: 'policy', tab: 'storage' }),
  research: Object.freeze({ cat: 'research', tab: 'tech' }),
  relations: Object.freeze({ cat: 'diplomacy', tab: 'relations' }),
  trade: Object.freeze({ cat: 'diplomacy', tab: 'trade' }),
});

const RATION_OK = new Set(['normal', 'generous']);
// ประชากรขั้นต่ำของข้อผ่านหนาว (ผู้ช้วย5: เริ่ม 7 คน, AI มีราว 25 คนที่วัน 28 — มือใหม่ 12 คนทำได้)
const WINTER_MIN_POP = 12;

export const QUESTS = Object.freeze([
  {
    id: 'first_house',
    icon: '🏠',
    title: 'บ้านหลังใหม่',
    ui: 'build',
    desc: `${UI.build} แล้วสร้างบ้านเพิ่ม 1 หลัง ให้ชาวเมืองมีเตียงพอ (คนย้ายเข้าเมื่อมีเตียงว่าง)`,
    max: 1,
    unit: 'หลัง',
    relative: true,
    measure: (f, k, base) => f.houses - (base?.houses ?? f.houses),
    reward: { wood: 20, stone: 10 },
  },
  {
    id: 'food_source',
    icon: '🌾',
    title: 'แหล่งอาหารถาวร',
    ui: 'build',
    desc: `${UI.build} แล้วสร้างแปลงเกษตรหรือท่าเรือประมง 1 แห่ง (ฤดูหนาวแปลงเกษตรไม่ผลิต ตุนไว้ก่อน)`,
    max: 1,
    unit: 'แห่ง',
    measure: (f) => (f.count.farm ?? 0) + (f.count.fishing_dock ?? 0),
    reward: { food: 30 },
  },
  {
    id: 'well_fed',
    icon: '🍞',
    title: 'กินอิ่ม',
    ui: 'ration',
    desc: `${UI.ration} ตั้งปันส่วนอาหารเป็น "ปกติ" ขึ้นไป แล้วตุนอาหารในคลังให้ถึง 80`,
    max: 80,
    unit: 'อาหาร',
    measure: (f, k) => (RATION_OK.has(k.rationKey) ? f.food : 0),
    reward: { wood: 25 },
  },
  {
    id: 'growing_town',
    icon: '👪',
    title: 'เมืองโตขึ้น',
    ui: 'people',
    desc: `มีประชากร 10 คน — ต้องมีเตียงว่าง อาหารพอ และชาวเมืองมีความสุข (เชิญผู้อพยพได้: ${UI.people})`,
    max: 10,
    unit: 'คน',
    measure: (f) => f.pop,
    reward: { wood: 20, food: 20 },
  },
  {
    id: 'first_research',
    icon: '🔬',
    title: 'วิจัยแรก',
    ui: 'research',
    desc: `${UI.research} แล้ววิจัยเทคโนโลยี 1 อย่าง`,
    max: 1,
    unit: 'อย่าง',
    measure: (f) => f.techs,
    reward: { wood: 20, stone: 15, gold: 10 },
  },
  {
    id: 'first_professional',
    icon: '🎓',
    title: 'มืออาชีพคนแรก',
    ui: 'school',
    desc: `${UI.school} แล้วฝึกชาวเมืองเป็นมืออาชีพ 1 คน (ต้องมีอาคารประจำอาชีพนั้นก่อน)`,
    max: 1,
    unit: 'คน',
    measure: (f) => f.professionals,
    reward: { stone: 15, gold: 10 },
  },
  {
    id: 'stone_house',
    icon: '⬆️',
    title: 'บ้านหิน',
    ui: 'build',
    desc: `${UI.build} แล้วกด ⬆️ อัปเกรด ในส่วน "🏠 บ้านในเมือง" ให้บ้าน 1 หลังเป็นระดับ 2`,
    max: 1,
    unit: 'หลัง',
    measure: (f) => f.upgradedHouses,
    reward: { gold: 15 },
  },
  {
    id: 'market',
    icon: '⚖️',
    title: 'ตลาดกลาง',
    ui: 'market',
    desc: `${UI.market} แล้วซื้อหรือขายของ 1 ครั้ง — ทางรอดเมื่ออาหารขาดแต่มีทอง`,
    max: 1,
    unit: 'ครั้ง',
    measure: (f) => (f.marketTraded ? 1 : 0),
    reward: { food: 15, gold: 10 },
  },
  {
    id: 'neighbor',
    icon: '🤝',
    title: 'เพื่อนบ้าน',
    ui: 'relations',
    desc: `${UI.relations} แล้วส่งของขวัญ หรือค้าขายที่${UI.trade} กับอาณาจักรอื่น 1 ครั้ง (ความสัมพันธ์ดีขึ้น)`,
    max: 1,
    unit: 'ครั้ง',
    measure: (f) => (f.diplomacyDone ? 1 : 0),
    reward: { wood: 15, gold: 10 },
  },
  {
    id: 'expand_land',
    icon: '🚩',
    title: 'ขยายดินแดน',
    ui: 'relations',
    desc: `${UI.relations} แล้วผนวกที่ว่างหรือซื้อที่ดินอย่างน้อย 1 ช่อง ให้มีที่สร้างอาคารเพิ่ม`,
    max: 1,
    unit: 'ช่อง',
    relative: true,
    measure: (f, k, base) => f.tiles - (base?.tiles ?? f.tiles),
    reward: { wood: 25, stone: 20, gold: 10 },
  },
  {
    id: 'hunter',
    icon: '⚔️',
    title: 'นักล่ามอนสเตอร์',
    ui: 'guild',
    desc: `${UI.guild} รับชาวเมืองเข้ากิลด์ (ต้องสร้างกิลด์นักผจญภัยก่อน) แล้วปราบมอนสเตอร์ให้ได้คริสตัลหรือค่าประสบการณ์กิลด์`,
    max: 1,
    unit: '',
    measure: (f) => (f.guildExp > 0 || f.crystals > 0 ? 1 : 0),
    reward: { gold: 15, herbs: 10 },
  },
  {
    id: 'first_winter',
    icon: '❄️',
    title: 'ผ่านฤดูหนาวแรก',
    desc: 'อยู่รอดครบ 1 ปี (28 วัน รวมฤดูหนาว) โดยไม่มีใครอดอาหาร และมีประชากรอย่างน้อย 12 คน',
    max: 28,
    unit: 'วัน',
    // ระหว่างปี: นับวันที่ผ่านไป | ครบปีแล้วแต่ยังอด/คนน้อย: ค้างที่ max - 1 จนกว่าจะผ่านเงื่อนไข
    measure: (f) => {
      const days = Math.min(28, Math.max(0, f.day - 1));
      if (days < 28) return days;
      return f.hungryDays === 0 && f.pop >= WINTER_MIN_POP ? 28 : 27;
    },
    reward: { gold: 25, happiness: 5 },
  },
]);

export const QUEST_IDS = Object.freeze(QUESTS.map((q) => q.id));
export const QUEST_BY_ID = new Map(QUESTS.map((q) => [q.id, q]));
/** ค่าที่ระบบจดไว้ตอนเริ่มแต่ละภารกิจ (kingdom.quest.base) */
export const QUEST_BASE_KEYS = Object.freeze(['houses', 'tiles']);

/** ภารกิจข้อถัดไปที่ยังไม่ได้ทำ (ตามลำดับ) — null = ครบแล้ว */
export function nextQuestId(done) {
  const set = done instanceof Set ? done : new Set(done ?? []);
  return QUEST_IDS.find((id) => !set.has(id)) ?? null;
}
