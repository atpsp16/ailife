// ผู้ดูแล: ผู้ช่วย2 — ข้อความไทยของรอบ C "การทูตมีเรื่องราว + ทางชนะ" (docs/ENGINE.md §21) สำหรับบันทึก/toast
// - diploText(state, key, slots) = ประโยคประกาศแบบไม่สุ่ม (ผลเดิมทุกครั้ง) ใช้ชื่อ [ชื่อ] ตาม §16 — ระบบการทูต (ผู้ช้วย6),
//   ระบบทางชนะ (ผู้ช่วย2) และ server จบซีซั่น (ai-01) เรียกตัวนี้ ไม่ต่อสตริงเอง
// - relationReasons(...) = เหตุผลของความสัมพันธ์ต่อคู่ให้ relationView (หน้าการทูต)
// บทพูดของ AI ในแชท (สุ่มตามบุคลิก) อยู่ใน chat.js — ไฟล์นี้ไม่ใช้ rng ไม่เก็บ state | ผลเป็นข้อความล้วน (UI escapeHtml เอง)
import { VICTORY_BY_KIND, victoryLabel } from '@/game/config/victory';
import { dayNumber } from '@/game/core/clock';
import { MAX_TEXT, amountText, cleanText, kingdomName, lootText, resourceName, waitText } from '@/game/ai/dialogue/text';

/**
 * ช่องว่างที่ใช้ได้ (ผู้เรียกส่งรหัสเมือง ไม่ต้องแปลงเอง):
 *   เมือง → "[ชื่อ]": {a} {b} {from} {to} {attacker} {defender} {ally} {target} {friend} {enemy} {winner}
 *     ally_joined: ส่ง side = 'attacker'|'defender' (ฝั่งที่ ally ไปช่วย) แทน friend/enemy ได้
 *   ตัวเลข: {gold} {tiles} {amount} {days} {day} {wars} {season} | wait = นาที → {wait} "อีก 1 วัน 3 ชม." / {within} "1 วัน 3 ชม."
 *   {until} = นาทีเกม → เลขวัน
 *   {resource} = รหัสทรัพยากร | {loot}/{demand} = { gold, food, ... } → "ทอง 12 และอาหาร 8" | {kind} = ทางชนะ → {victory} "💰 นครทองคำ"
 * แต่ละ key มีหลายประโยคเรียงจากละเอียดสุด → ใช้ประโยคแรกที่ช่องครบ (ไม่สุ่ม)
 */
export const DIPLO_TEMPLATES = Object.freeze({
  // ---- ② สงครามแบบประกาศล่วงหน้า ----
  war_declared: [
    '⚔️ {attacker} ประกาศสงครามกับ {defender} พร้อมคำขาด: จ่าย{demand} ภายใน {within} ไม่งั้นทัพจะบุก',
    '⚔️ {attacker} ประกาศสงครามกับ {defender} — ทัพจะบุกใน{wait}',
    '⚔️ {attacker} ประกาศสงครามกับ {defender}',
  ],
  war_demand: [
    '📜 คำขาดจาก {attacker} ถึง {defender}: จ่าย{demand} ภายใน {within} ไม่งั้นทัพจะบุก',
    '📜 คำขาดจาก {attacker} ถึง {defender}: จ่าย{demand} ไม่งั้นทัพจะบุก',
  ],
  war_paid: [
    '💰 {defender} ยอมจ่าย{demand} ตามคำขาดของ {attacker} — ทัพถอยกลับ สงครามยุติ',
    '💰 {defender} ยอมจ่ายตามคำขาดของ {attacker} — ทัพถอยกลับ สงครามยุติ',
  ],
  war_refused: [
    '🛡️ {defender} ไม่ยอมจ่ายตามคำขาดของ {attacker} — เตรียมรบใน{wait}',
    '🛡️ {defender} ไม่ยอมจ่ายตามคำขาดของ {attacker} — เตรียมรับมือทัพ',
  ],
  war_cancelled: ['🏳️ {attacker} ถอนการประกาศสงครามกับ {defender}'],
  war_ally_joined: ['🤝 {ally} ส่งทัพเข้าร่วมรบข้าง {friend} สู้กับ {enemy}', '🤝 {ally} ส่งทัพไปช่วย {friend}'],
  war_ally_declined: ['{ally} ไม่ส่งทัพไปช่วย {friend}'],
  war_countdown: ['⏳ ทัพของ {attacker} จะบุก {defender} ใน{wait}', '⏳ สงครามระหว่าง {attacker} กับ {defender} ใกล้ปะทุแล้ว'],
  battle_won: [
    '⚔️ {attacker} ชนะศึก ยึดดินแดนจาก {defender} ได้ {tiles} ช่อง (ยึดของได้ {loot})',
    '⚔️ {attacker} ชนะศึก ยึดดินแดนจาก {defender} ได้ {tiles} ช่อง',
    '⚔️ {attacker} ชนะศึกกับ {defender}',
  ],
  battle_lost: ['🛡️ {defender} ต้านทัพของ {attacker} ได้สำเร็จ — ทัพผู้บุกแตกพ่ายกลับไป'],

  // ---- ③ พันธมิตร / สัญญา ----
  pact_alliance: ['🤝 {a} กับ {b} เป็นพันธมิตรกันแล้ว (ถึงวันที่ {until})', '🤝 {a} กับ {b} เป็นพันธมิตรกันแล้ว'],
  pact_nonaggression: ['🕊️ {a} กับ {b} ลงนามสัญญาไม่รุกรานกัน (ถึงวันที่ {until})', '🕊️ {a} กับ {b} ลงนามสัญญาไม่รุกรานกัน'],
  'pact_ended:alliance': ['📜 พันธมิตรระหว่าง {a} กับ {b} ครบกำหนดแล้ว'],
  'pact_ended:nonaggression': ['📜 สัญญาไม่รุกรานระหว่าง {a} กับ {b} ครบกำหนดแล้ว'],
  pact_ended: ['📜 สัญญาระหว่าง {a} กับ {b} ครบกำหนดแล้ว'],

  // ---- ③ เหตุการณ์การทูต (ข้อเสนอในคิว §17: from = ผู้เสนอ, to = ผู้รับ) ----
  help_request: [
    '🆘 {from} ขอความช่วยเหลือจาก {to}: {resource} {amount} หน่วย',
    '🆘 {from} ขอให้ {to} ส่งทัพไปช่วยรบกับ {enemy}',
    '🆘 {from} ขอความช่วยเหลือจาก {to}',
  ],
  help_given: ['🎁 {from} ส่ง{resource} {amount} หน่วยไปช่วย {to}', '🎁 {from} ส่งความช่วยเหลือไปให้ {to}'],
  help_refused: ['🙅 {to} ปฏิเสธคำขอความช่วยเหลือของ {from}'],
  alliance_offer: ['🤝 {from} ชวน {to} เป็นพันธมิตร {days} วัน', '🤝 {from} ชวน {to} เป็นพันธมิตร'],
  alliance_accepted: ['🤝 {to} ตอบรับเป็นพันธมิตรกับ {from}'],
  alliance_declined: ['{to} ปฏิเสธการเป็นพันธมิตรกับ {from}'],
  tribute_offer: [
    '📜 คำขาดจาก {from} ถึง {to}: จ่ายทอง {gold} ภายใน {within} ไม่งั้นทัพจะบุก',
    '📜 คำขาดจาก {from} ถึง {to}: จ่ายทอง {gold} ไม่งั้นทัพจะบุก',
  ],
  peace_offer: [
    '🕊️ {from} ขอสงบศึกกับ {to} {days} วัน พร้อมชดเชยทอง {gold}',
    '🕊️ {from} ขอสงบศึกกับ {to} พร้อมชดเชยทอง {gold}',
    '🕊️ {from} ขอสงบศึกกับ {to} {days} วัน',
    '🕊️ {from} ขอสงบศึกกับ {to}',
  ],
  peace_accepted: ['🕊️ {to} ตอบรับการสงบศึกกับ {from} — สงครามยุติ'],
  peace_rejected: ['{to} ปฏิเสธการสงบศึกของ {from}'],

  // ---- ④ ทางชนะ / ซีซั่น ----
  victory_near: ['⚠️ {a} เข้าเงื่อนไขทางชนะ {victory} ครบแล้ว — ถ้ารักษาไว้ได้ครบ {days} วันจะชนะ'],
  victory_countdown: ['⏳ อีก {days} วัน {a} จะชนะแบบ {victory} ถ้ายังรักษาเงื่อนไขไว้ได้'],
  victory_lost: ['📉 {a} หลุดเงื่อนไขทางชนะ {victory} (รักษาไว้ได้ {days} วัน)', '📉 {a} หลุดเงื่อนไขทางชนะ {victory}'],
  victory_won: ['🏆 {a} ชนะแบบ {victory} ในวันที่ {day}!', '🏆 {a} ชนะแบบ {victory}!'],
  season_end: [
    '🏁 ซีซั่นนี้จบแล้ว — ผู้ชนะคือ {winner} ({victory}) · โลกใหม่จะเริ่มใน{wait}',
    '🏁 ซีซั่นนี้จบแล้ว — ผู้ชนะคือ {winner} ({victory})',
    '🏁 ซีซั่นนี้จบแล้ว · โลกใหม่จะเริ่มใน{wait}',
    '🏁 ซีซั่นนี้จบแล้ว',
  ],
  season_new: ['🌅 โลกใหม่เริ่มแล้ว — ซีซั่นที่ {season}', '🌅 โลกใหม่เริ่มแล้ว'],
});

export const DIPLO_TEXT_KEYS = Object.freeze(Object.keys(DIPLO_TEMPLATES).filter((k) => !k.includes(':')));

const NAME_SLOTS = ['a', 'b', 'from', 'to', 'attacker', 'defender', 'ally', 'target', 'friend', 'enemy', 'winner'];
const NUMBER_SLOTS = ['gold', 'tiles', 'amount', 'days', 'day', 'wars', 'season'];
const SLOT = /\{(\w+)\}/g;

/** "[ชื่อ]" จากรหัสเมือง (ส่งชื่อมาก็ได้) */
const bracketName = (state, id) => {
  const name = kingdomName(state, id);
  return name ? `[${name}]` : undefined;
};

function textSlots(state, s) {
  const out = {};
  for (const key of NAME_SLOTS) out[key] = bracketName(state, s[key]);
  // ally_joined: side = ฝั่งที่ ally ไปช่วย → friend/enemy จาก attacker/defender
  if (s.side === 'attacker' || s.side === 'defender') {
    const other = s.side === 'attacker' ? 'defender' : 'attacker';
    out.friend ??= bracketName(state, s[s.side]);
    out.enemy ??= bracketName(state, s[other]);
  }
  for (const key of NUMBER_SLOTS) out[key] = amountText(s[key]);
  out.wait = waitText(s.wait); // "อีก 1 วัน 3 ชม." — ใช้หลัง "ใน": "ทัพจะบุกในอีก 1 วัน"
  out.within = out.wait?.replace('อีก ', ''); // "1 วัน 3 ชม." — ใช้หลัง "ภายใน "
  out.until = typeof s.until === 'number' && Number.isFinite(s.until) ? String(dayNumber(s.until)) : undefined;
  out.resource = resourceName(s.resource);
  out.loot = lootText(s.loot);
  out.demand = lootText(s.demand) ?? (amountText(s.gold) ? `ทอง ${amountText(s.gold)}` : undefined);
  out.victory = VICTORY_BY_KIND[s.kind] ? victoryLabel(s.kind) : undefined;
  return out;
}

function fill(template, values) {
  let missing = false;
  const text = template.replace(SLOT, (_, name) => {
    const v = values[name];
    if (v === undefined || v === null || v === '') missing = true;
    return v ?? '';
  });
  return missing ? null : cleanText(text, MAX_TEXT);
}

/**
 * ข้อความประกาศ/บันทึกของรอบ C (ไม่สุ่ม)
 * @param {object} state gameState (ใช้แปลงรหัสเมืองเป็นชื่อ)
 * @param {string} key เช่น 'war_declared', 'battle_won', 'pact_alliance', 'victory_won' (รายชื่อใน DIPLO_TEXT_KEYS)
 * @param {object} [slots] { attacker: 'K2', defender: 'K1', wait: 2160, demand: { gold: 80 } } ...
 *   pact_ended รับ type: 'alliance'|'nonaggression' เลือกประโยคเฉพาะชนิด
 * @returns {string|null} null = key ไม่รู้จัก หรือช่องที่ประโยคทุกแบบต้องใช้ขาด
 */
export function diploText(state, key, slots = {}) {
  if (!DIPLO_TEXT_KEYS.includes(key)) return null;
  const s = slots && typeof slots === 'object' ? slots : {};
  const values = textSlots(state, s);
  const variant = typeof s.type === 'string' ? DIPLO_TEMPLATES[`${key}:${s.type}`] : null;
  for (const template of [...(variant ?? []), ...DIPLO_TEMPLATES[key]]) {
    const text = fill(template, values);
    if (text) return text;
  }
  return null;
}

// ---------------------------------------------------------------------------
// เหตุผลของความสัมพันธ์ (relationView ของผู้ช้วย6 — หน้าการทูต)
// ---------------------------------------------------------------------------
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
// ระดับความรู้สึก: ค่า 0–100 ของ ledger — ต่ำกว่า MIN_FEELING ถือว่าไม่ติดใจแล้ว (ไม่แสดง)
const MIN_FEELING = 5;
const grudgeWord = (v) => (v >= 60 ? 'แค้นฝังใจ' : v >= 25 ? 'ยังแค้น' : 'ยังขุ่นเคือง');
const gratitudeWord = (v) => (v >= 60 ? 'ซาบซึ้งในบุญคุณมาก' : v >= 25 ? 'ยังจำบุญคุณ' : 'ประทับใจ');

/**
 * เหตุผลสั้นๆ ว่าทำไมความสัมพันธ์ของเรากับอีกฝ่ายเป็นแบบนี้ (มุมมองของเมือง self)
 * @param {{ self?: string, other?: string, relation?: number, target?: number,
 *   ledger?: { grudge?, gratitude?, wars?, tilesLost? }, pact?: { type, until? } | null, war?: { attacker, defender, battleAt? } | null,
 *   minutes?: number }} info ledger = บัญชีของ self ที่จดเรื่องของ other | war = สงครามที่ยังไม่จบระหว่างสองเมือง
 * @returns {string[]} เรียงจากเรื่องหนักสุด — ไม่มีเรื่องอะไร = ["ยังไม่มีเรื่องติดค้างกัน"]
 */
export function relationReasons(info = {}) {
  const out = [];
  const war = info.war && typeof info.war === 'object' ? info.war : null;
  if (war) {
    const left = typeof info.minutes === 'number' && num(war.battleAt) > info.minutes ? waitText(war.battleAt - info.minutes) : undefined;
    const tail = left ? ` (ทัพจะปะทะใน${left})` : '';
    if (info.self && war.attacker === info.self) out.push(`⚔️ เราประกาศสงครามกับอีกฝ่ายอยู่${tail}`);
    else if (info.self && war.defender === info.self) out.push(`⚔️ อีกฝ่ายประกาศสงครามกับเรา${tail}`);
    else out.push(`⚔️ กำลังทำสงครามกันอยู่${tail}`);
  }
  const L = info.ledger && typeof info.ledger === 'object' ? info.ledger : {};
  const grudge = num(L.grudge);
  if (grudge >= MIN_FEELING) {
    const what = num(L.tilesLost) > 0 ? `ที่ถูกยึดดินแดนไป ${Math.round(L.tilesLost)} ช่อง`
      : num(L.wars) > 0 ? `จากสงคราม ${Math.round(L.wars)} ครั้ง` : 'ที่เคยถูกข่มขู่';
    out.push(`😠 ${grudgeWord(grudge)}${what}`);
  }
  const gratitude = num(L.gratitude);
  if (gratitude >= MIN_FEELING) out.push(`💝 ${gratitudeWord(gratitude)}ที่อีกฝ่ายเคยมีน้ำใจช่วยเหลือ`);
  const pact = info.pact && typeof info.pact === 'object' ? info.pact : null;
  if (pact) {
    const until = typeof pact.until === 'number' && Number.isFinite(pact.until) ? ` (ถึงวันที่ ${dayNumber(pact.until)})` : '';
    out.push(pact.type === 'alliance' ? `🤝 เป็นพันธมิตรกัน${until}` : `🕊️ มีสัญญาไม่รุกรานกัน${until}`);
  }
  if (typeof info.relation === 'number' && typeof info.target === 'number') {
    const diff = Math.round(info.target) - Math.round(info.relation);
    if (diff >= 2) out.push('📈 ความสัมพันธ์ค่อยๆ ดีขึ้น');
    else if (diff <= -2) out.push('📉 ความสัมพันธ์ค่อยๆ แย่ลง');
  }
  return out.length ? out : ['ยังไม่มีเรื่องติดค้างกัน'];
}
