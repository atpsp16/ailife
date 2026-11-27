// ผู้ดูแล: ผู้ช่วย2 — ตอบหัวข้อที่ผู้เล่นโยนให้ AI คุย: ตัดหัวข้อให้ปลอดภัย, จับคำสำคัญ (ไทย/อังกฤษ) → ประเภทหัวข้อ,
// ความรู้สึกตามบุคลิก + สภาพเมือง → ท่าที (agree/disagree/concern/neutral) และประโยคตอบ
import { cleanText } from '@/game/ai/dialogue/text';

export const MAX_TOPIC_LENGTH = 200;
const QUOTE_LENGTH = 40;

// เรียงตามลำดับความสำคัญ: ถ้าจำนวนคำที่เจอเท่ากัน ประเภทที่อยู่ก่อนชนะ
// เลี่ยงคำสั้นที่เป็นส่วนของคำอื่นบ่อย (เช่น "ยา" ใน "พยายาม", "ล่า" ใน "ล่าสุด", "รบ" ใน "รบกวน")
export const TOPIC_KEYWORDS = [
  ['war', ['สงคราม', 'สู้รบ', 'การรบ', 'รบกัน', 'บุก', 'ยึด', 'โจมตี', 'ทหาร', 'กองทัพ', 'ศัตรู', 'war', 'attack', 'army', 'fight', 'invade']],
  ['peace', ['สันติ', 'สงบศึก', 'พันธมิตร', 'ร่วมมือ', 'มิตรภาพ', 'คืนดี', 'ปรองดอง', 'peace', 'ally', 'alliance', 'friend', 'truce']],
  ['trade', ['ค้าขาย', 'การค้า', 'พ่อค้า', 'แม่ค้า', 'คู่ค้า', 'แลก', 'ตลาด', 'ขาย', 'ซื้อ', 'ราคา', 'สินค้า', 'trade', 'market', 'sell', 'buy', 'price']],
  ['land', ['ที่ดิน', 'ดินแดน', 'พื้นที่', 'ชายแดน', 'เขตแดน', 'อาณาเขต', 'land', 'border', 'territory']],
  ['food', ['อาหาร', 'หิว', 'ข้าว', 'ปลา', 'เสบียง', 'ฟาร์ม', 'เกษตร', 'ผลไม้', 'food', 'hungry', 'hunger', 'farm', 'fish']],
  ['tax', ['ภาษี', 'tax']],
  ['health', ['ป่วย', 'โรค', 'คุณหมอ', 'หมอยา', 'แพทย์', 'สมุนไพร', 'โรงพยาบาล', 'สุขภาพ', 'ยารักษา', 'sick', 'disease', 'doctor', 'health', 'herb', 'medicine']],
  ['monster', ['มอนสเตอร์', 'ปีศาจ', 'สัตว์ประหลาด', 'สไลม์', 'มังกร', 'ภูต', 'แมงป่อง', 'หนอนทราย', 'โกเลม', 'ญิน', 'พายุฝุ่น', 'ล่ามอน', 'ออกล่า', 'monster', 'dragon', 'slime', 'scorpion', 'sandworm', 'golem']],
  ['festival', ['เทศกาล', 'ฉลอง', 'ปาร์ตี้', 'ดนตรี', 'งานรื่นเริง', 'festival', 'party', 'celebrat']],
  ['season', ['หนาว', 'ฤดู', 'หิมะ', 'ฝนตก', 'อากาศ', 'winter', 'season', 'snow', 'rain', 'weather']],
  ['education', ['โรงเรียน', 'เรียน', 'การศึกษา', 'อาชีพ', 'ฝึกงาน', 'school', 'educat', 'learn', 'job']],
  ['economy', ['ทอง', 'เงิน', 'เศรษฐกิจ', 'รายได้', 'ร่ำรวย', 'gold', 'money', 'econom', 'rich']],
  ['happiness', ['ความสุข', 'มีสุข', 'สนุก', 'รอยยิ้ม', 'happy', 'happiness', 'fun']],
  ['building', ['สร้าง', 'บ้าน', 'อาคาร', 'ก่อสร้าง', 'build', 'house', 'home']],
];

export const TOPIC_KINDS = Object.freeze([...TOPIC_KEYWORDS.map(([k]) => k), 'general']);

// วลีที่ทำให้นับผิด ลบออกก่อนจับคำ ("เพื่อนบ้าน" ไม่ใช่เรื่องบ้าน, "สุขภาพ" ไม่ใช่ "ความสุข")
const NOISE = [/เพื่อนบ้าน/g, /ล่าสุด/g];

/** ความรู้สึกตั้งต้นต่อหัวข้อแต่ละประเภท (-1..1) ตามบุคลิก */
export const TOPIC_SENTIMENT = {
  trade:     { monarchy: 0.3,  republic: 0.4,  federation: 0.5,  merchant: 0.9,  empire: 0.1 },
  war:       { monarchy: -0.1, republic: -0.6, federation: -0.8, merchant: -0.5, empire: 0.8 },
  peace:     { monarchy: 0.4,  republic: 0.7,  federation: 0.9,  merchant: 0.6,  empire: -0.3 },
  land:      { monarchy: 0.3,  republic: 0.0,  federation: -0.1, merchant: 0.5,  empire: 0.8 },
  food:      { monarchy: 0.4,  republic: 0.5,  federation: 0.5,  merchant: 0.3,  empire: 0.3 },
  tax:       { monarchy: 0.2,  republic: -0.6, federation: -0.1, merchant: -0.3, empire: 0.6 },
  health:    { monarchy: 0.5,  republic: 0.7,  federation: 0.6,  merchant: 0.4,  empire: 0.3 },
  monster:   { monarchy: 0.3,  republic: 0.2,  federation: 0.4,  merchant: -0.3, empire: 0.7 },
  festival:  { monarchy: 0.4,  republic: 0.8,  federation: 0.6,  merchant: 0.5,  empire: 0.2 },
  season:    { monarchy: 0.2,  republic: 0.2,  federation: 0.3,  merchant: 0.1,  empire: 0.1 },
  education: { monarchy: 0.4,  republic: 0.7,  federation: 0.6,  merchant: 0.5,  empire: 0.3 },
  economy:   { monarchy: 0.4,  republic: 0.3,  federation: 0.4,  merchant: 0.9,  empire: 0.4 },
  happiness: { monarchy: 0.4,  republic: 0.9,  federation: 0.6,  merchant: 0.4,  empire: 0.1 },
  building:  { monarchy: 0.5,  republic: 0.5,  federation: 0.5,  merchant: 0.5,  empire: 0.6 },
  general:   { monarchy: 0.1,  republic: 0.1,  federation: 0.1,  merchant: 0.1,  empire: 0.0 },
};

/** คำเรียกหัวข้อแต่ละประเภทในประโยคตอบ */
export const TOPIC_PHRASE = {
  trade: 'การค้าขาย', war: 'สงคราม', peace: 'สันติภาพ', land: 'เรื่องที่ดิน', food: 'เรื่องเสบียงอาหาร', tax: 'เรื่องภาษี',
  health: 'สุขภาพของผู้คน', monster: 'การล่ามอนสเตอร์', festival: 'งานเทศกาล', season: 'ฤดูกาลที่เปลี่ยนไป', education: 'การศึกษา',
  economy: 'เศรษฐกิจ', happiness: 'ความสุขของประชาชน', building: 'เรื่องบ้านและอาคาร', general: 'เรื่องนี้',
};

// {topic} = หัวข้อแบบย่อในเครื่องหมายคำพูด, {topicPhrase} = คำเรียกประเภทหัวข้อ, {food} {sick} = สภาพเมือง
export const TOPIC_TEMPLATES = {
  agree: {
    any: ['เรื่อง "{topic}" {me} เห็นด้วยเต็มที่', '{me} สนับสนุนเรื่องนี้ {topicPhrase}สำคัญกับทุกอาณาจักร', 'เห็นด้วยกับหัวข้อ "{topic}" มาลงมือทำกันเลย'],
    monarchy: ['{self} เห็นชอบเรื่อง "{topic}"'],
    republic: ['ประชาชนของ {me} คงชอบเรื่อง "{topic}" แน่นอน'],
    federation: ['สหพันธ์ {me} ยินดีร่วมมือเรื่อง "{topic}"'],
    merchant: ['เรื่อง "{topic}" น่าลงทุน {me} เอาด้วย'],
    empire: ['จักรวรรดิเห็นด้วยกับ "{topic}" และจะนำหน้าทุกอาณาจักร'],
  },
  disagree: {
    any: ['เรื่อง "{topic}" {me} ขอค้าน', '{me} ไม่เห็นด้วยกับ{topicPhrase}แบบนี้', 'ขอแย้งเรื่อง "{topic}" สักหน่อย มันไม่ดีกับเมืองเรา'],
    monarchy: ['ราชสำนัก {me} ไม่อนุมัติเรื่อง "{topic}"'],
    republic: ['สภาของ {me} คงไม่ผ่านเรื่อง "{topic}" แน่'],
    empire: ['จักรวรรดิไม่สนใจเรื่องไร้สาระอย่าง "{topic}"'],
  },
  concern: {
    any: ['เรื่อง "{topic}" เป็นสิ่งที่ {me} กังวลอยู่พอดี', '{topicPhrase}กำลังเป็นปัญหาใน {me} ต้องรีบหาทางออก'],
  },
  neutral: {
    any: ['เรื่อง "{topic}" {me} ขอฟังความเห็นอาณาจักรอื่นก่อน', '{topicPhrase}ก็น่าคิดอยู่ ขอเวลาพิจารณา', 'รับทราบเรื่อง "{topic}" ไว้แล้ว'],
    merchant: ['เรื่อง "{topic}" ถ้ามีกำไร {me} ก็สนใจ'],
  },
  // ไม่มีหัวข้อ (ผู้เล่นกดคุยเฉยๆ)
  empty: {
    any: ['วันนี้มีเรื่องอะไรน่าคุยบ้าง', '{me} พร้อมรับฟังทุกอาณาจักร', 'ใครมีข่าวอะไรเล่าให้ฟังหน่อย'],
  },
  // ประโยคเฉพาะประเภทหัวข้อ (key = "<kind>:<stance>")
  'trade:agree': {
    any: ['{me} พร้อมค้าขายกับทุกอาณาจักร ใครมีของดีเอามาแลกได้เลย'],
    merchant: ['เรื่องการค้าต้องยกให้ {me} ตลาดของเราเปิดตลอดเวลา'],
  },
  'trade:disagree': { any: ['ตอนนี้ {me} อยากพึ่งพาตัวเองมากกว่าค้าขาย'] },
  'war:agree': { any: ['ถ้าต้องรบ {me} ก็พร้อม'], empire: ['ถ้าพูดเรื่องสงคราม จักรวรรดิ {me} พร้อมเสมอ', 'กองทัพของ {me} รอคำสั่งอยู่แล้ว'] },
  'war:disagree': {
    any: ['สงครามไม่เคยทำให้ใครอิ่มท้อง {me} ขอค้าน', 'ชีวิตของชาวเมืองมีค่าเกินกว่าจะเสียไปกับสงคราม'],
    federation: ['สหพันธ์ {me} ยืนหยัดเพื่อสันติภาพ ไม่เอาสงคราม'],
    merchant: ['สงครามทำให้การค้าพัง {me} ไม่เอาด้วย'],
  },
  'peace:agree': { any: ['สันติภาพคือสิ่งที่ {me} ต้องการที่สุด', 'มาจับมือกันเถอะ ทุกอาณาจักรจะได้เติบโตอย่างปลอดภัย'] },
  'peace:disagree': { empire: ['สันติภาพมีไว้สำหรับคนอ่อนแอ', 'จักรวรรดิไม่ทำสัญญากับใครง่ายๆ'] },
  'land:agree': { any: ['ที่ดินคือความมั่งคั่ง {me} อยากได้เพิ่ม'], empire: ['แผ่นดินยิ่งกว้าง จักรวรรดิยิ่งยิ่งใหญ่'] },
  'land:disagree': { any: ['แผ่นดินของใครก็ของคนนั้น {me} ไม่อยากแย่งใคร'] },
  'food:agree': { any: ['ทุกอาณาจักรควรมีฟาร์มและท่าเรือประมงให้พอ {me} เห็นด้วย'] },
  'food:concern': { any: ['อาหารของ {me} เหลือแค่ {food} หน่วย เรื่องนี้สำคัญมาก', 'เรากำลังขาดอาหาร ใครช่วยได้ {me} จะขอบคุณมาก'] },
  'tax:agree': { any: ['ภาษีที่พอดีช่วยให้เมืองพัฒนา'], empire: ['ภาษีคือรากฐานของจักรวรรดิ ต้องเก็บให้ครบ'] },
  'tax:disagree': { any: ['ภาษีที่สูงเกินไปทำร้ายชาวเมือง'], republic: ['ภาษีที่สูงเกินไปทำร้ายประชาชน {me} ไม่เห็นด้วย'] },
  'health:agree': { any: ['สุขภาพของชาวเมืองต้องมาก่อน {me} จะปลูกสมุนไพรเพิ่ม'] },
  'health:concern': { any: ['ตอนนี้มีคนป่วยใน {me} {sick} คน ต้องดูแลด่วน'] },
  'monster:agree': { any: ['มาร่วมกันล่ามอนสเตอร์ให้หมดไปจากแผ่นดินนี้'], empire: ['นักรบของจักรวรรดิจะจัดการมอนสเตอร์เอง'] },
  'monster:disagree': { any: ['ล่ามอนสเตอร์เปลืองทั้งคนทั้งทอง ไว้ก่อนดีกว่า'] },
  'festival:agree': { any: ['งานเทศกาลทำให้ทุกคนมีความสุข {me} ขอร่วมด้วย'], republic: ['ประชาชนชอบงานฉลองที่สุด จัดเลย!'] },
  'season:concern': { any: ['หน้าหนาวนี้ {me} ต้องตุนอาหารและฟืนให้พอ', 'ลมหนาวมาแล้ว ทุกอาณาจักรเตรียมเสบียงกันด้วย'] },
  'education:agree': { any: ['การศึกษาทำให้ชาวเมืองเก่งขึ้น {me} สนับสนุนเต็มที่'] },
  'economy:agree': { any: ['เศรษฐกิจดี ทุกคนก็อยู่ดีกินดี'], merchant: ['ทองไหลเวียนดีเมื่อไหร่ {me} ก็รุ่งเรือง'] },
  'happiness:agree': { any: ['ความสุขของชาวเมืองคือเป้าหมายสูงสุดของ {me}'] },
  'building:agree': { any: ['{me} กำลังสร้างบ้านและอาคารเพิ่มอยู่พอดี'] },
};

/** หัวข้อที่ปลอดภัย: ข้อความล้วนบรรทัดเดียว ไม่เกิน 200 ตัวอักษร */
export const sanitizeTopic = (topic) => cleanText(topic, MAX_TOPIC_LENGTH);

/** หัวข้อแบบย่อสำหรับยกมาพูด */
export function quoteTopic(topic) {
  const chars = [...topic];
  return chars.length > QUOTE_LENGTH ? `${chars.slice(0, QUOTE_LENGTH - 1).join('').trim()}…` : topic;
}

/** ประเภทหัวข้อจากคำสำคัญ (นับจำนวนคำที่เจอ ถ้าเท่ากันใช้ลำดับใน TOPIC_KEYWORDS) */
export function classifyTopic(topic) {
  let text = String(topic).toLowerCase();
  for (const re of NOISE) text = text.replace(re, ' ');
  let best = 'general';
  let bestCount = 0;
  for (const [kind, words] of TOPIC_KEYWORDS) {
    const count = words.reduce((n, w) => n + (text.includes(w) ? 1 : 0), 0);
    if (count > bestCount) {
      best = kind;
      bestCount = count;
    }
  }
  return best;
}
