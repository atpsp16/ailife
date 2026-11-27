// ผู้ดูแล: ผู้ช่วย2 — ทางชนะ 4 แบบ (docs/ENGINE.md §21) — ชื่อ/ไอคอน/เงื่อนไข/ข้อความ
// ตัวเลขอยู่ที่ BALANCE.victory (ผู้ช้วย5) | ระบบตรวจ + ข้อมูลให้ UI: game/sim/systems/victory.js
// ทุกเมืองชนะได้ (AI ด้วย) ต้องครบทุกเงื่อนไขของทางนั้นติดกัน needDays วัน (ตรวจตอนเที่ยงคืน) — ผู้ชนะคนแรกคนเดียว
import { BALANCE } from '@/game/config/balance';
import { TECH_TREE } from '@/game/config/buildings';

export const VICTORY_KINDS = Object.freeze(['economy', 'culture', 'peace', 'empire']);

// จังหวะการประกาศ (ไม่ใช่ตัวเลขสมดุล — BALANCE.victory ใส่ทับได้)
const NOTICE = Object.freeze({
  // ประกาศ "เข้าเงื่อนไขแล้ว" ของเมือง+ทางเดิมซ้ำได้เมื่อห่างจากครั้งก่อนอย่างน้อยกี่วัน (กันเงื่อนไขกระพริบแล้ว toast ท่วม)
  noticeGapDays: 3,
  // ประกาศนับถอยหลังเมื่อเหลืออีกกี่วันจะชนะ (ทางที่ต้องรักษาเกินค่านี้ + 1 วันเท่านั้น)
  countdownDays: 2,
});

/** ตัวเลขของทางชนะแบบนั้น (game/config/balance/victory.js) — balance ที่ส่งมา (ctx.balance) ก่อน → BALANCE */
export function victoryNumbers(kind, balance = BALANCE) {
  return { ...(balance?.victory?.[kind] ?? BALANCE.victory?.[kind] ?? {}) };
}

/** ค่าตั้งค่ารวมของระบบทางชนะ (noticeGapDays, countdownDays) */
export function victorySetting(key, balance = BALANCE) {
  const v = balance?.victory?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : NOTICE[key];
}

const techNeed = (V) => (typeof V.techs === 'number' && V.techs > 0 ? Math.min(V.techs, TECH_TREE.length) : TECH_TREE.length);
const pct = (share) => Math.round(share * 100);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// จักรวรรดิ: aboveFairShare = สัดส่วนของ "ช่องที่มีเจ้าของทั้งหมด" ≥ 1/จำนวนอาณาจักร + ค่านี้ (3 เมือง ≥ 53%, 5 เมือง ≥ 40%)
//   territoryShare (ถ้ากำหนด) = สัดส่วนของทั้งแผนที่ไม่นับน้ำแทน
const empireOfOwned = (V) => typeof V.territoryShare !== 'number';
/** สัดส่วนที่ต้องครอง 0..1 (n = จำนวนอาณาจักรในโลก) */
export const empireNeed = (V, n) => (empireOfOwned(V) ? Math.min(0.95, 1 / Math.max(1, num(n) || 1) + num(V.aboveFairShare)) : V.territoryShare);

/**
 * เงื่อนไขของแต่ละทาง: checks(f, V) → [{ label, cur, need, unit?, atMost?, okText?, failText? }]
 *   f = ข้อเท็จจริงของเมือง (victoryFacts ใน game/sim/systems/victory.js) | V = victoryNumbers(kind)
 *   atMost = ต้องไม่เกิน need (เช่น จำนวนสงคราม) | ไม่มี = ต้องถึง need | never = ไม่ผ่านแน่นอน (เช่น ไม่มีเมืองอื่นเหลือ)
 *   okText/failText = ข้อความแทนรูปแบบ "ป้าย cur/need" ตอนผ่าน/ไม่ผ่าน
 * desc(V, n) = เงื่อนไขสั้นๆ บนแผงทางชนะ (n = จำนวนอาณาจักรในโลก, ไม่รวมจำนวนวัน — ระบบต่อท้ายให้)
 */
export const VICTORIES = Object.freeze([
  {
    kind: 'economy',
    icon: '💰',
    title: 'นครทองคำ',
    blurb: 'เมืองที่มั่งคั่งที่สุดในแผ่นดิน',
    desc: (V) => `ทองในคลัง ≥ ${V.gold} · ชาวเมือง ≥ ${V.pop} คน · บ้านระดับ 4 ≥ ${V.level4Houses} หลัง`,
    checks: (f, V) => [
      { label: 'ทองในคลัง', cur: Math.floor(f.gold), need: V.gold },
      { label: 'ชาวเมือง', cur: f.pop, need: V.pop, unit: 'คน' },
      { label: 'บ้านระดับ 4', cur: f.level4Houses, need: V.level4Houses, unit: 'หลัง' },
    ],
  },
  {
    kind: 'culture',
    icon: '🎭',
    title: 'ยุครุ่งเรือง',
    blurb: 'ศิลปวิทยาการเบ่งบาน ชาวเมืองมีความสุขถ้วนหน้า',
    desc: (V) => `วิจัยครบ ${techNeed(V)} วิทยาการ · มืออาชีพระดับปรมาจารย์ ≥ ${V.rank3} คน · ความสุข ≥ ${V.happiness}`,
    checks: (f, V) => [
      { label: 'วิทยาการที่วิจัยแล้ว', cur: f.techs, need: techNeed(V) },
      { label: 'มืออาชีพระดับปรมาจารย์', cur: f.rank3, need: V.rank3, unit: 'คน' },
      { label: 'ความสุข', cur: Math.round(f.happiness), need: V.happiness },
    ],
  },
  {
    kind: 'peace',
    icon: '🕊️',
    title: 'สันติภาพ',
    blurb: 'ทุกอาณาจักรเป็นมิตร ไม่มีใครคิดจับอาวุธ',
    desc: (V) => `ความสัมพันธ์กับทุกอาณาจักร ≥ ${V.relation} · ไม่มีสงคราม · ชาวเมือง ≥ ${V.pop} คน`,
    checks: (f, V) => [
      // ไม่มีเมืองอื่นเหลือ = ไม่มีใครให้คืนดีด้วย (ทางนี้ไม่ผ่าน — ดูทางจักรวรรดิแทน)
      f.rivals > 0
        ? { label: 'ความสัมพันธ์ต่ำสุดกับอาณาจักรอื่น', cur: Math.round(f.minRelation), need: V.relation }
        : { label: 'ความสัมพันธ์กับอาณาจักรอื่น', cur: 0, need: V.relation, never: true, failText: 'ไม่มีอาณาจักรอื่นเหลืออยู่' },
      { label: 'สงครามที่ยังไม่จบ', cur: f.wars, need: 0, atMost: true, okText: 'ไม่มีสงคราม', failText: `ยังมีสงคราม ${f.wars} ครั้ง` },
      { label: 'ชาวเมือง', cur: f.pop, need: V.pop, unit: 'คน' },
    ],
  },
  {
    kind: 'empire',
    icon: '👑',
    title: 'จักรวรรดิ',
    blurb: 'แผ่นดินกว้างใหญ่ไพศาล',
    desc: (V, n) => (empireOfOwned(V)
      ? `ครองดินแดน ≥ ${pct(empireNeed(V, n))}% ของดินแดนที่มีเจ้าของทั้งแผนที่`
      : `ครองดินแดน ≥ ${pct(empireNeed(V, n))}% ของแผนที่ (ไม่นับน้ำ)`),
    checks: (f, V) => [{
      label: empireOfOwned(V) ? 'ส่วนแบ่งดินแดน' : 'ดินแดน',
      cur: Math.floor((empireOfOwned(V) ? f.ownedShare : f.share) * 100),
      need: pct(empireNeed(V, f.kingdoms)),
      unit: '%',
    }],
  },
]);

export const VICTORY_BY_KIND = Object.freeze(Object.fromEntries(VICTORIES.map((v) => [v.kind, v])));

/** "💰 นครทองคำ" */
export const victoryLabel = (kind) => (VICTORY_BY_KIND[kind] ? `${VICTORY_BY_KIND[kind].icon} ${VICTORY_BY_KIND[kind].title}` : 'ทางชนะ');
