// ผู้ดูแล: ผู้ช่วย2 — อ่านข้อความที่ผู้เล่นพิมพ์ในแชท (คำสั่ง say) ว่าตั้งใจอะไร เพื่อให้ AI ตอบด้วย replyToMessage (docs/ENGINE.md §17)
// จับคำสำคัญไทย/อังกฤษตามลำดับความสำคัญ (กฎแรกที่ตรงชนะ) + หาอาณาจักรที่ถูกเอ่ยชื่อ — ไม่สุ่ม ผลเดิมทุกครั้ง
import { cleanText } from '@/game/ai/dialogue/text';

export const MAX_PLAYER_TEXT = 200;

// คำปฏิเสธที่ทำให้คำขู่กลายเป็นการขอสันติ เช่น "เราจะไม่บุก", "อย่าทำสงครามกันเลย"
const NEGATION = /ไม่|อย่า|หยุด|เลิก|\bno\b|\bnot\b|\bdon'?t\b|\bstop\b/;
const THREAT = [/บุก/, /ยึด/, /โจมตี/, /ทำลาย/, /ถล่ม/, /ฆ่า/, /สงคราม/, /\battack/, /\bdestroy/, /\binvade/, /\bwar\b/, /\bkill/];

/**
 * กฎตามลำดับความสำคัญ: [intent ที่ replyToMessage รู้จัก, คำสำคัญ]
 * ข้อความเดียวมีหลายเรื่อง → เรื่องที่สำคัญกว่าชนะ (ขู่ > เตือน > … > ทักทาย)
 */
const RULES = [
  ['insult', [/โง่/, /งี่เง่า/, /ห่วย/, /กาก/, /ไร้ค่า/, /\bstupid\b/, /\bidiot/, /\bdumb\b/, /\bloser\b/, /\btrash\b/, /\bsucks?\b/]],
  ['condemn', [/ประณาม/, /ขี้โกง/, /\bcheat/]],
  ['peace', [/สงบศึก/, /คืนดี/, /สันติ/, /ขอโทษ/, /ขออภัย/, /\bsorry\b/, /\bpeace\b/, /\btruce\b/]],
  // ธีมโอเอซิส (§20): มอนสเตอร์ทะเลทราย สไลม์ทราย/ภูตกระบองเพชร/วิญญาณพายุฝุ่น/แมงป่องทรายยักษ์/ราชาหนอนทราย
  // ใช้ "ภูต" ไม่ใช้ "กระบองเพชร" เพราะกระบองเพชรเป็นต้นไม้ด้วย ("ไปตัดกระบองเพชร" ไม่ใช่การเตือนภัย)
  ['monster_alert', [/มอนสเตอร์/, /สไลม์/, /มังกร/, /ภูต/, /แมงป่อง/, /หนอนทราย/, /โกเลม/, /ญิน/, /พายุฝุ่น/, /\bmonster/]],
  ['warn', [/ระวัง/, /เตือน/, /อย่าล้ำ/, /\bwarn/, /\bcareful\b/]],
  ['ally', [/พันธมิตร/, /ร่วมมือ/, /เป็นเพื่อน/, /เป็นมิตร/, /\bally\b/, /\balliance\b/, /\bfriends?\b/]],
  ['propose_land', [/ที่ดิน/, /ดินแดน/, /\bland\b/]],
  ['propose_trade', [/แลก/, /ค้าขาย/, /การค้า/, /ซื้อ/, /ขาย/, /\btrade\b/, /\bbuy\b/, /\bsell\b/]],
  ['complain_food', [/หิว/, /ขออาหาร/, /อาหาร(ไม่พอ|หมด|น้อย)/, /ขาดอาหาร/, /\bhungry\b/, /\bneed food\b/]],
  ['ask_help', [/ช่วยด้วย/, /ช่วยหน่อย/, /ช่วยเรา/, /ขอความช่วยเหลือ/, /\bhelp\b/]],
  ['gift', [/ของขวัญ/, /\bgift\b/]],
  ['thank', [/ขอบคุณ/, /ขอบใจ/, /\bthank/, /\bthx\b/]],
  ['praise', [/เก่ง/, /สุดยอด/, /เยี่ยม/, /ดีมาก/, /ชอบ/, /\bgreat\b/, /\bnice\b/, /\bawesome\b/, /\bcool\b/, /\bgood job\b/]],
  ['ask_news', [/เป็นไง/, /เป็นอย่างไร/, /ข่าว/, /สบายดี(ไหม|มั้ย|หรือเปล่า)/, /\bhow are you\b/, /\bwhat'?s up\b/, /\bnews\b/]],
  ['greet', [/สวัสดี/, /หวัดดี/, /ทักทาย/, /อรุณ/, /\bhello\b/, /\bhi\b/, /\bhey\b/]],
];

/** intent ที่ classifyPlayerText คืนได้ (ไม่เข้าใจ = 'chat') */
export const PLAYER_INTENTS = Object.freeze(['threaten', ...RULES.map(([intent]) => intent), 'chat']);
const MONSTER_WORDS = RULES.find(([intent]) => intent === 'monster_alert')[1];

/** อาณาจักรที่ถูกเอ่ยชื่อเป็นคนแรกในข้อความ (เทียบชื่อปัจจุบันใน state ไม่สนตัวพิมพ์เล็ก/ใหญ่) */
function mentionedKingdom(lower, state) {
  let best = null;
  let bestAt = Infinity;
  for (const [id, k] of Object.entries(state?.kingdoms ?? {})) {
    const name = cleanText(k?.name ?? '', 40).toLowerCase();
    if ([...name].length < 2) continue;
    const at = lower.indexOf(name);
    if (at >= 0 && at < bestAt) {
      best = id;
      bestAt = at;
    }
  }
  return best;
}

/**
 * @param {string} text ข้อความที่ผู้เล่นพิมพ์
 * @param {object} [state] gameState (ใช้หาชื่ออาณาจักรที่ถูกเอ่ยถึง)
 * @returns {{ intent: string, target?: string }} intent ส่งต่อให้ replyToMessage ได้ตรงๆ | target = รหัสอาณาจักรที่ถูกเอ่ยชื่อ
 */
export function classifyPlayerText(text, state) {
  const lower = cleanText(text, MAX_PLAYER_TEXT).toLowerCase();
  const target = lower ? mentionedKingdom(lower, state) : null;
  let intent = 'chat';
  if (lower) {
    // พูดถึงมอนสเตอร์โดยไม่เอ่ยชื่ออาณาจักร = เตือนภัย แม้มีคำว่าบุก/โจมตี ("หนอนทรายบุกแล้ว") — "Solis จะบุก" ยังเป็นขู่
    if (!target && MONSTER_WORDS.some((re) => re.test(lower))) intent = 'monster_alert';
    else if (THREAT.some((re) => re.test(lower))) intent = NEGATION.test(lower) ? 'peace' : 'threaten';
    else intent = RULES.find(([, words]) => words.some((re) => re.test(lower)))?.[0] ?? 'chat';
  }
  return target ? { intent, target } : { intent };
}
