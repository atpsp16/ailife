// ผู้ดูแล: ผู้ช่วย2 (รายการ/ข้อความ/เงื่อนไข) | ตัวเลขรางวัล (reward) และเป้า (max): ผู้ช้วย5 — docs/ENGINE.md §19
// หลักรางวัล (ผู้ช้วย5): แต่ละข้อพอจ่าย "สิ่งที่ข้อถัดไปต้องใช้" รวมทั้งสาย ไม้ 125 หิน 60 ทอง 105 อาหาร 65 สมุนไพร 10
// สายภารกิจช่วงต้นเกม: พาผู้เล่นรู้จักระบบทีละอย่าง ทำทีละข้อตามลำดับในรายการนี้ (ระบบอยู่ที่ game/sim/systems/quests.js)
//
// ฟิลด์ของแต่ละข้อ:
//   id      รหัสถาวร (อยู่ในไฟล์เซฟ: kingdom.quest.done/active) — ห้ามเปลี่ยนชื่อ ถ้าเลิกใช้ให้ลบ (เซฟเก่าตัดทิ้งเอง)
//   icon, title, desc  ข้อความไทยบนจอ (desc บอกว่าต้องทำอะไร ที่ปุ่มไหน — ชื่อปุ่ม/หน้าต่างตาม ENGINE.md §16)
//   ui      คีย์ของ QUEST_UI/QUEST_GOTO = หมวด/แท็บที่ต้องเปิดไปทำ (ไม่มี = ไม่มีปุ่มพาไปทำ)
//   uiWhen(f, k) → คีย์ ui ตามสภาพเมืองตอนนี้ (เช่น ยังไม่มีโรงเรียน → 'build') ใช้เมื่อ questView ได้ world
//   checks(f, k, box) → [{ label, cur, max?, need?, ok }] เงื่อนไขย่อยทีละบรรทัด (UI แสดงแทนแถบเดียว)
//           max = เป้าเป็นตัวเลข (แสดง cur/max) | need = เป้าเป็นข้อความ (แสดง "cur → need") | ok = ผ่านแล้ว
//   max     เป้า: สำเร็จเมื่อ measure(...) >= max (UI แสดงเป็น cur/max)
//   unit    หน่วยของตัวเลขความคืบหน้า (ไม่มี = ไม่แสดงหน่วย)
//   relative true = นับจากค่าตอนเริ่มภารกิจ (base) จึงไม่นับให้ย้อนหลังตอนเริ่มระบบกับเซฟกลางเกม
//   measure(f, k, base, streak) → ตัวเลข  f = ข้อเท็จจริงของเมืองที่ระบบนับให้ (ดู factsOf ในระบบ), k = kingdom,
//           base = kingdom.quest.base, streak = kingdom.quest.streak (นาทีเกมที่เงื่อนไขเป็นจริงต่อเนื่อง)
//   streak  { key, test(f, k) } ข้อแบบต่อเนื่อง: ระบบบวก streak[key] ทีละรอบตรวจเมื่อ test เป็นจริง เป็นเท็จ = 0
//   actions [ชื่อคำสั่ง] + actionOk?(type, result) ข้อที่ต้องลงมือเอง: นับ base.acts เมื่อผู้เล่นสั่ง (หรือกดรับคำแนะนำ) ระหว่างทำข้อนั้น
//   timed   true = ข้อรอเวลา นับคู่ขนานกับสายหลักตลอด (ไม่ขวางข้ออื่น) — สายหลักคือข้อที่ไม่มี timed เรียงตามลำดับ
//   reward  { food?, wood?, stone?, gold?, herbs?, happiness? } ทรัพยากรเข้าคลังผ่าน addResource(..., 'quest')
//
// ห้ามใช้ rng / เวลาจริง ในนี้ (ผลต้องเหมือนเดิมหลังเซฟ/โหลดกลางทาง)
import { BUILDING_BLUEPRINTS, RESOURCE_LABELS } from '@/game/config/buildings';
import { BALANCE } from '@/game/config/balance';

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
  // รอบ C (§21) แท็บการทูตเหลือชื่อสั้น: ความสัมพันธ์ · สงคราม · เจรจา · ทางชนะ · แชท · สภา
  relations: 'กด "การทูต" ที่แถบล่าง แท็บ "ความสัมพันธ์"',
  trade: 'แท็บ "เจรจา"',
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
const RATION_NAMES = { frugal: 'ประหยัด', normal: 'ปกติ', generous: 'อิ่มหนำ' }; // ป้ายตาม ENGINE.md §16
/** "ไม้ 40 • หิน 20 • ทอง 5" จากราคาใน config (ไม่เขียนตัวเลขซ้ำในข้อความ) */
function costText(cost) {
  return Object.entries(cost ?? {}).filter(([, v]) => v > 0).map(([key, v]) => `${RESOURCE_LABELS[key] ?? key} ${Math.round(v)}`).join(' • ');
}
// ประชากรขั้นต่ำของข้อผ่านหนาว (ผู้ช้วย5: เริ่ม 7 คน, AI มีราว 25 คนที่วัน 28 — มือใหม่ 12 คนทำได้)
const WINTER_MIN_POP = 12;
// ราคาเทศกาล (balance.society.festival) ใช้ในข้อความของ happy_day
const FESTIVAL_COST = { food: BALANCE.society?.festival?.foodCost ?? 0, gold: BALANCE.society?.festival?.goldCost ?? 0 };
// ความสุขขั้นต่ำของข้อ happy_day (productivity.happyFrom = 70 → ผลผลิต +10%)
const HAPPY_DAY_MIN = 70;
// ค่าประสบการณ์กิลด์ระดับ 3 (balance.guild.levels[2] = 160) — ระดับ 2 (60) ถึงเองราววัน 15 เร็วไป
const GUILD_LV3_EXP = 160;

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
    // ผู้เล่นที่ไม่อ่านติดข้อนี้ (ผู้ช้วย5 วัดรอบ A+B) → เหลือขั้นเดียว บอกที่กดให้ชัด ส่วนการตุนอาหารย้ายไปข้อ winter_stock
    desc: `${UI.ration} แล้วเลือกการปันส่วนอาหารเป็น "ปกติ" (คนละ 1.5 หน่วย/วัน) หรือ "อิ่มหนำ" — ชาวเมืองกินอิ่มขึ้นและมีความสุขขึ้น`,
    max: 1,
    unit: '',
    measure: (f, k) => (RATION_OK.has(k.rationKey) ? 1 : 0),
    checks: (f, k) => [
      { label: 'การปันส่วนอาหาร', cur: RATION_NAMES[k.rationKey] ?? '—', need: 'ปกติ หรือ อิ่มหนำ', ok: RATION_OK.has(k.rationKey) },
    ],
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
    reward: { wood: 35, stone: 20, gold: 5 },
  },
  {
    id: 'first_professional',
    icon: '🎓',
    title: 'มืออาชีพคนแรก',
    ui: 'school',
    // ยังไม่มีโรงเรียน → ปุ่มพาไปหมวดสร้างก่อน (playtest: ผู้เล่นไม่รู้ว่าต้องสร้างโรงเรียน)
    uiWhen: (f) => (f.count.school ? 'school' : 'build'),
    desc: `${UI.build} สร้างโรงเรียนฝึกอาชีพก่อน (${costText(BUILDING_BLUEPRINTS.school?.cost)}) แล้ว${UI.school} ฝึกชาวเมืองเป็นมืออาชีพ 1 คน (อาชีพนั้นต้องมีอาคารประจำอาชีพด้วย)`,
    max: 1,
    unit: 'คน',
    measure: (f) => f.professionals,
    checks: (f) => [
      { label: 'โรงเรียนฝึกอาชีพ', cur: f.count.school ?? 0, max: 1, ok: (f.count.school ?? 0) >= 1 },
      { label: 'มืออาชีพ', cur: f.professionals, max: 1, ok: f.professionals >= 1 },
    ],
    reward: { stone: 15, gold: 10 },
  },
  {
    id: 'stone_house',
    icon: '⬆️',
    title: 'บ้านหิน',
    ui: 'build',
    desc: `${UI.build} แล้วกด ⬆️ อัปเกรด ในส่วน "🏠 บ้านในเมือง" ให้บ้านระดับ 1 กลายเป็นระดับ 2 อย่างน้อย 1 หลัง`,
    max: 1,
    unit: 'หลัง',
    // นับจากตอนเริ่มข้อ (ผู้ช้วย5 วัด: ที่ปรึกษาอัปเกรดไว้ก่อน ข้อนี้เลยสำเร็จพร้อมข้ออื่นเป็นชุด)
    relative: true,
    measure: (f, k, base) => f.upgradedHouses - (base?.upgraded ?? f.upgradedHouses),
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
    // นับคำสั่งที่ผู้เล่นสั่ง (หรือกดรับคำแนะนำ) ระหว่างที่ข้อนี้ทำอยู่ — งานที่ AI ทำเองไม่นับ
    actions: ['market'],
    relative: true,
    measure: (f, k, base) => base?.acts ?? 0,
    reward: { food: 15, gold: 10 },
  },
  {
    id: 'neighbor',
    icon: '🤝',
    title: 'เพื่อนบ้าน',
    ui: 'relations',
    desc: `${UI.relations} แล้วส่งของขวัญ หรือค้าขายที่${UI.trade} กับอาณาจักรอื่น 1 ครั้ง (ตอบรับข้อเสนอที่อาณาจักรอื่นส่งมาก็นับ)`,
    max: 1,
    unit: 'ครั้ง',
    actions: ['gift', 'trade', 'respondOffer'],
    actionOk: (type, result) => type !== 'respondOffer' || result?.data?.accepted === true,
    relative: true,
    measure: (f, k, base) => base?.acts ?? 0,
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
    reward: { wood: 25, gold: 10 },
  },
  // ---------- ช่วงกลางเกม (เป้าใหม่ทุก ~2–3 วันเกม จนถึงฤดูหนาว) ----------
  {
    id: 'warehouse',
    icon: '📦',
    title: 'คลังเสบียง',
    ui: 'build',
    desc: `${UI.build} แล้วสร้างคลังเสบียง 1 หลัง ให้คลังเก็บอาหาร ไม้ หิน ได้มากขึ้น (ของเกินคลังจะเสียไป)`,
    max: 1,
    unit: 'หลัง',
    measure: (f) => f.count.warehouse ?? 0,
    reward: { wood: 25, stone: 10 },
  },
  {
    id: 'town_20',
    icon: '🏘️',
    title: 'เมืองขนาดกลาง',
    ui: 'people',
    desc: `มีประชากร 20 คน — สร้าง/อัปเกรดบ้านให้มีเตียงว่าง และรักษาความสุขไว้ (เชิญผู้อพยพได้: ${UI.people})`,
    max: 20,
    unit: 'คน',
    measure: (f) => f.pop,
    reward: { wood: 15, gold: 25 },
  },
  {
    id: 'three_techs',
    icon: '📚',
    title: 'นักวิทยาการ',
    ui: 'research',
    desc: `${UI.research} แล้ววิจัยให้ครบ 3 อย่าง (เช่น เรือนกระจกฤดูหนาว ช่วยให้มีผักกินตอนหนาว)`,
    max: 3,
    unit: 'อย่าง',
    measure: (f) => f.techs,
    reward: { stone: 10, gold: 15 },
  },
  {
    id: 'skilled_worker',
    icon: '⭐',
    title: 'ช่างฝีมือ',
    ui: 'school',
    desc: `ให้มืออาชีพ 1 คนเลื่อนขั้นเป็นระดับ 2 — มืออาชีพได้ประสบการณ์ทุกวันที่ทำงาน (มีโรงเรียนได้เร็วขึ้น) ดูได้ที่ ${UI.school}`,
    max: 2,
    unit: 'ขั้น',
    measure: (f) => f.maxRank,
    reward: { wood: 15, stone: 15, gold: 10 },
  },
  {
    id: 'brick_house',
    icon: '🏡',
    title: 'บ้านอิฐสองชั้น',
    ui: 'build',
    desc: `${UI.build} แล้วอัปเกรดบ้าน 1 หลังเป็นระดับ 3 (11 เตียง สบายขึ้นมาก)`,
    max: 1,
    unit: 'หลัง',
    measure: (f) => f.level3Houses,
    reward: { food: 30 },
  },
  {
    id: 'winter_stock',
    icon: '🥫',
    title: 'ตุนเสบียงหน้าหนาว',
    ui: 'build',
    desc: `ตุนอาหารในคลังให้ถึง 250 ก่อนฤดูหนาว (ฤดูหนาวแปลงเกษตรไม่ผลิต) — สร้างแปลงเกษตร/ท่าเรือประมงเพิ่ม หรือซื้อที่ตลาด`,
    max: 250,
    unit: 'อาหาร',
    measure: (f) => f.food,
    reward: { wood: 30, stone: 10 },
  },
  {
    id: 'happy_day',
    icon: '😊',
    title: 'เมืองแห่งความสุข',
    ui: 'people',
    desc: `รักษาความสุขของเมืองให้ถึง ${HAPPY_DAY_MIN} ต่อเนื่อง 24 ชั่วโมงในเกม — ปันส่วนอิ่มหนำ อัปเกรดบ้าน หรือจัดเทศกาล (${UI.people}) เทศกาลใช้${costText(FESTIVAL_COST)} และต้องมีเตียงว่าง เพราะจะมีคนย้ายเข้ามาร่วมงาน`,
    max: 24,
    unit: 'ชั่วโมง',
    // นับต่อเนื่องเฉพาะตอนที่ข้อนี้กำลังทำอยู่ ความสุขตกต่ำกว่าเกณฑ์ = เริ่มนับใหม่
    streak: { key: 'happy', test: (f) => f.happiness >= HAPPY_DAY_MIN },
    measure: (f, k, base, streak) => Math.floor((streak?.happy ?? 0) / 60),
    checks: (f, k, box) => [
      { label: 'ความสุขตอนนี้', cur: Math.round(f.happiness), need: `≥ ${HAPPY_DAY_MIN}`, ok: f.happiness >= HAPPY_DAY_MIN },
      { label: 'ต่อเนื่องแล้ว', cur: Math.floor((box?.streak?.happy ?? 0) / 60), max: 24, ok: (box?.streak?.happy ?? 0) >= 1440 },
    ],
    reward: { wood: 25, gold: 15 },
  },
  {
    id: 'town_30',
    icon: '🏙️',
    title: 'เมืองใหญ่',
    ui: 'people',
    desc: 'มีประชากร 30 คน — เมืองใหญ่ต้องมีอาหาร เตียง และงานพอสำหรับทุกคน',
    max: 30,
    unit: 'คน',
    measure: (f) => f.pop,
    reward: { wood: 25, stone: 20, gold: 20 },
  },
  // ---------- ช่วงปลาย (วัน ~15–40) ลำดับ/รางวัล: ผู้ช้วย5 วัดเวลาที่เงื่อนไขเกิดเอง (คฤหาสน์ต้องสั่งเองเสมอ) ----------
  {
    id: 'five_techs',
    icon: '🧪',
    title: 'สถาบันวิทยาการ',
    ui: 'research',
    desc: `${UI.research} แล้ววิจัยให้ครบ 5 อย่าง`,
    max: 5,
    unit: 'อย่าง',
    measure: (f) => f.techs,
    reward: { wood: 30, stone: 10, gold: 10 },
  },
  {
    id: 'second_warehouse',
    icon: '🏬',
    title: 'คลังหลังที่สอง',
    ui: 'build',
    desc: `${UI.build} แล้วสร้างคลังเสบียงให้ครบ 2 หลัง (เมืองใหญ่ต้องเก็บของมากขึ้น)`,
    max: 2,
    unit: 'หลัง',
    measure: (f) => f.count.warehouse ?? 0,
    reward: { gold: 20, food: 20 },
  },
  {
    id: 'skilled_3',
    icon: '🌟',
    title: 'ทีมช่างฝีมือ',
    ui: 'school',
    desc: `มีมืออาชีพระดับชำนาญการขึ้นไป 3 คน — ${UI.school} ฝึกคนเพิ่ม แล้วให้ทำงานต่อเนื่องเพื่อเลื่อนขั้น`,
    max: 3,
    unit: 'คน',
    measure: (f) => f.skilledCount,
    reward: { stone: 25, gold: 30 },
  },
  {
    id: 'mansion',
    icon: '🏰',
    title: 'คฤหาสน์',
    ui: 'build',
    desc: `${UI.research} วิจัย "สถาปัตยกรรมขั้นสูง" ก่อน แล้ว${UI.build} อัปเกรดบ้าน 1 หลังเป็นระดับ 4 (คฤหาสน์ 14 เตียง)`,
    max: 1,
    unit: 'หลัง',
    uiWhen: (f, k) => (Array.isArray(k?.techs) && k.techs.includes('masonry') ? 'build' : 'research'),
    measure: (f) => f.level4Houses,
    checks: (f, k) => [
      { label: 'วิจัยสถาปัตยกรรมขั้นสูง', cur: Array.isArray(k?.techs) && k.techs.includes('masonry') ? 'แล้ว' : 'ยัง', need: 'แล้ว', ok: Array.isArray(k?.techs) && k.techs.includes('masonry') },
      { label: 'บ้านระดับ 4', cur: f.level4Houses, max: 1, ok: f.level4Houses >= 1 },
    ],
    reward: { wood: 30, stone: 15 },
  },
  {
    id: 'town_45',
    icon: '🌆',
    title: 'นครใหญ่',
    ui: 'people',
    desc: 'มีประชากร 45 คน — ต้องมีบ้าน อาหาร และงานพอสำหรับทุกคน',
    max: 45,
    unit: 'คน',
    measure: (f) => f.pop,
    reward: { wood: 30, stone: 20, gold: 20 },
  },
  {
    id: 'town_60',
    icon: '👑',
    title: 'มหานคร',
    ui: 'people',
    desc: 'มีประชากร 60 คน — มหานครต้องมีบ้าน อาหาร และความสุขพอสำหรับทุกคน',
    max: 60,
    unit: 'คน',
    measure: (f) => f.pop,
    reward: { gold: 20, herbs: 15 },
  },
  {
    id: 'guild_lv3',
    icon: '🛡️',
    title: 'กิลด์ระดับ 3',
    ui: 'guild',
    desc: `ล่ามอนสเตอร์จนกิลด์ได้ค่าประสบการณ์ ${GUILD_LV3_EXP} (กิลด์ระดับ 3: รับสมาชิกเพิ่ม โจมตีแรงขึ้น และล่าได้ไกลขึ้น) — เป้าหมายสุดท้ายของสายภารกิจ — ${UI.guild}`,
    max: GUILD_LV3_EXP,
    unit: 'exp',
    measure: (f) => f.guildExp,
    reward: { gold: 40, food: 40, happiness: 5 },
  },
  // ---------- ภารกิจรอเวลา (timed): นับคู่ขนานตั้งแต่เริ่ม ไม่ขวางสายหลัก UI แสดงเป็นบรรทัดเล็ก ----------
  {
    id: 'first_winter',
    icon: '❄️',
    title: 'ผ่านฤดูหนาวแรก',
    timed: true,
    desc: 'อยู่รอดครบ 1 ปี (28 วัน รวมฤดูหนาว) โดยไม่มีใครอดอาหาร และมีประชากรอย่างน้อย 12 คน',
    max: 28,
    unit: 'วัน',
    // ระหว่างปี: นับวันที่ผ่านไป | ครบปีแล้วแต่ยังอด/คนน้อย: ค้างที่ max - 1 จนกว่าจะผ่านเงื่อนไข
    measure: (f) => {
      const days = Math.min(28, Math.max(0, f.day - 1));
      if (days < 28) return days;
      return f.hungryDays === 0 && f.pop >= WINTER_MIN_POP ? 28 : 27;
    },
    checks: (f) => [
      { label: 'วันที่ผ่านไป', cur: Math.min(28, Math.max(0, f.day - 1)), max: 28, ok: f.day - 1 >= 28 },
      { label: 'ประชากร', cur: f.pop, max: WINTER_MIN_POP, ok: f.pop >= WINTER_MIN_POP },
      { label: 'คนอดอาหาร', cur: f.hungryDays > 0 ? `อดมา ${Math.round(f.hungryDays)} วัน` : 'ไม่มี', need: 'ไม่มี', ok: f.hungryDays === 0 },
    ],
    reward: { gold: 25, happiness: 5 },
  },
]);

/** ทุกข้อ (สายหลัก + รอเวลา) — ใช้กรอง kingdom.quest.done */
export const QUEST_IDS = Object.freeze(QUESTS.map((q) => q.id));
/** สายหลัก: ทำทีละข้อตามลำดับ (kingdom.quest.active) */
export const MAIN_QUEST_IDS = Object.freeze(QUESTS.filter((q) => !q.timed).map((q) => q.id));
/** รอเวลา: นับคู่ขนานตลอด (kingdom.quest.timed[id] = ความคืบหน้า) */
export const TIMED_QUEST_IDS = Object.freeze(QUESTS.filter((q) => q.timed).map((q) => q.id));
export const QUEST_BY_ID = new Map(QUESTS.map((q) => [q.id, q]));
/** ค่าที่ระบบจดไว้ตอนเริ่มแต่ละภารกิจ (kingdom.quest.base) */
// houses/tiles/upgraded = ค่าตอนเริ่มข้อ | acts = จำนวนคำสั่งตาม actions ของข้อนั้นที่ผู้เล่นสั่งระหว่างทำข้อนั้น
export const QUEST_BASE_KEYS = Object.freeze(['houses', 'tiles', 'upgraded', 'acts']);

/** ภารกิจสายหลักข้อถัดไปที่ยังไม่ได้ทำ (ตามลำดับ) — null = สายหลักครบแล้ว */
export function nextQuestId(done) {
  const set = done instanceof Set ? done : new Set(done ?? []);
  return MAIN_QUEST_IDS.find((id) => !set.has(id)) ?? null;
}
