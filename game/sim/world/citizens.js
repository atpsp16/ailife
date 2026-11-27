// ผู้ดูแล: ผู้ช่วย3 — สร้างข้อมูลชาวเมือง 1 คน (ใช้ทั้งตอนสร้างโลกและตอนเกิด/ย้ายเข้า)
// ฟิลด์ที่ renderer/UI อ่านต้องคงชื่อเดิม (ดู docs/ENGINE.md หัวข้อ 5.3) ฟิลด์ภายในของระบบชาวเมืองเพิ่มได้

export const START_JOBS = Object.freeze(['woodcutter', 'fisher', 'forager', 'miner', 'herbalist']);

const SKIN_TONES = ['#ffedd5', '#fed7aa', '#fde68a', '#f5d0a9'];
const HAIR_COLORS = ['#78350f', '#1e293b', '#b45309', '#451a03', '#6b21a8'];
const CASUAL_COLORS = ['#60a5fa', '#f472b6', '#34d399', '#fbbf24', '#a78bfa'];

export const CITIZEN_NAMES = Object.freeze([
  'ต้นกล้า', 'ใบบัว', 'ขุนพล', 'น้ำใส', 'สายลม', 'ทอฝัน', 'ภูผา', 'ดาวเหนือ', 'ก้อนเมฆ', 'ตะวัน',
  'อุ่นใจ', 'มีนา', 'สิงหา', 'พราวฟ้า', 'กล้าหาญ', 'ใบเฟิร์น', 'น่านฟ้า', 'ข้าวปั้น', 'ปันปัน', 'สายธาร',
  'แก้วตา', 'ภูมิ', 'ฟ้าใส', 'ข้าวหอม', 'ธารา', 'วายุ', 'รุ้ง', 'มะลิ', 'ชบา', 'ขวัญใจ',
  'พอใจ', 'ใบข้าว', 'ทองคำ', 'นภา', 'ศิลา', 'เมฆา', 'ลำธาร', 'ดอกแก้ว', 'ไผ่', 'จันทร์เจ้า',
]);

/** เลือกชื่อที่ยังไม่ซ้ำกับใครในโลก (ซ้ำหมดแล้วต่อท้ายด้วยตัวเลข) */
export function pickCitizenName(rng, agents = []) {
  const used = new Set(agents.map((a) => a.name));
  const free = CITIZEN_NAMES.filter((n) => !used.has(n));
  if (free.length) return rng.pick(free);
  const base = rng.pick(CITIZEN_NAMES);
  let n = 2;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

/**
 * @param {{ id: string, name: string, kingdom: string, gx: number, gy: number, age: number, minutes: number,
 *   job: string, rng: object, balance: object }} p balance = ctx.balance (ใช้ society.age และ society.health)
 */
export function createCitizen({ id, name, kingdom, gx, gy, age, minutes, job, rng, balance }) {
  const { daysPerYear } = balance.society.age;
  return {
    // ---- ฟิลด์ที่ renderer/UI อ่าน ----
    id,
    name,
    kingdom,
    gx,
    gy,
    dir: 'SE',
    walkPhase: rng.float(0, Math.PI * 2),
    state: 'IDLE',
    profession: 'villager',
    rank: 1,
    achProgress: 0,
    inGuild: false,
    isSick: false,
    carrying: null,
    skinTone: rng.pick(SKIN_TONES),
    hairColor: rng.pick(HAIR_COLORS),
    casualColor: rng.pick(CASUAL_COLORS),
    age,
    // ---- ฟิลด์ภายในของระบบชาวเมือง/สุขภาพ (ผู้ช่วย3) ----
    bornAt: minutes - Math.round(age * daysPerYear * 1440),
    health: balance.society.health.max,
    sickDays: 0,
    job,
    homeId: null,
    task: 'idle',
    path: [],
    target: null,
    workLeft: 0,
    waitUntil: 0,
    // ตัววาดข้ามคนที่อยู่ในบ้าน (agents.js อัปเดตทุก step) ระบบเกมไม่อ่าน — อยู่ท้ายสุดเพื่อให้ลำดับฟิลด์หลังเซฟ/โหลดเหมือนเดิม
    indoors: false,
    // §19: รหัสกิจกรรมสำหรับ UI/ตัววาด (agents.js อัปเดตทุก step ระบบเกมไม่อ่าน) | จุดที่เพิ่งหนีมอน { gx, gy, until } หรือ null
    activity: age < balance.society.age.adultAge ? 'play' : 'idle',
    danger: null,
  };
}
