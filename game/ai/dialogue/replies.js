// ผู้ดูแล: ผู้ช่วย2 — ตอบข้อความของเมืองอื่นตาม intent ขาเข้า + ความสัมพันธ์ + บุคลิก
// เป็นบทพูดตามอารมณ์เท่านั้น ไม่ได้ตัดสินว่าค้าขาย/ซื้อที่สำเร็จ (สมอง AI ตัดสินผ่าน executeCommand แล้วเรียก composeChat เอง)
// {addr} = คำเรียกผู้ส่งตามบุคลิก, {target} = ชื่อผู้ส่ง

export const REPLY_TEMPLATES = {
  greet_back: {
    any: ['สวัสดีเช่นกัน {addr}', 'ยินดีที่ได้คุยกัน {addr} ทาง {me} ก็สบายดี', 'ทักทายกลับนะ {addr} ขอให้วันนี้เป็นวันที่ดี'],
    monarchy: ['{self} ขอตอบรับไมตรีของ {addr}'],
    merchant: ['สวัสดี {addr} มีอะไรน่าแลกเปลี่ยนก็บอกได้เลยนะ'],
    empire: ['จักรวรรดิรับคำทักทายของ {addr}'],
  },
  // ท่าทีไม่เป็นมิตร (cold/hostile_reject/skeptical/defy) เรียกอีกฝ่ายด้วยชื่อเปล่า ไม่ใช้คำเรียกแบบเป็นมิตรของบุคลิก
  cold: {
    any: ['อืม รับทราบ {target}', '{me} ไม่มีอะไรจะพูดกับ {target} ตอนนี้'],
  },
  considering: {
    any: ['ขอพิจารณาข้อเสนอของ {addr} ก่อนนะ', 'ข้อเสนอน่าสนใจ ขอคิดดูสักครู่ {addr}', 'ทาง {me} รับเรื่องไว้แล้ว เดี๋ยวแจ้งผล'],
    merchant: ['ขอคิดเลขก่อนนะ {addr} ถ้าคุ้มก็ตกลง'],
  },
  hostile_reject: {
    any: ['ไม่สนใจข้อเสนอจาก {target}', 'กับ {target} {me} ยังไม่ทำการค้าด้วย'],
  },
  welcome: {
    any: ['ยินดีเสมอ {addr}', 'ไม่ต้องเกรงใจ {addr} เพื่อนบ้านต้องช่วยกัน'],
    federation: ['มิตรต้องช่วยมิตร ไม่ต้องขอบคุณหรอก {addr}'],
  },
  warm: {
    any: ['ยินดีอย่างยิ่ง {addr} มาเป็นมิตรกันตลอดไป', '{me} ก็คิดเหมือนกัน {addr}'],
    federation: ['สหพันธ์ยินดีจับมือกับ {addr} เสมอ'],
  },
  skeptical: {
    any: ['จะดูที่การกระทำ ไม่ใช่คำพูด {target}', 'คำพูดสวยหรู แต่ {me} ยังไม่เชื่อใจ'],
    empire: ['จักรวรรดิไม่เชื่อคำพูดง่ายๆ {target}'],
  },
  defy: {
    any: ['คิดว่า {me} จะกลัวหรือ {target}', 'ลองดูสิ {target} เราพร้อมรับมือ', 'คำขู่ของ {target} ไม่มีผลกับ {me}'],
    monarchy: ['ราชอาณาจักรไม่หวั่นคำขู่ของ {target}'],
    empire: ['จักรวรรดิไม่เคยก้มหัวให้ใคร {target}'],
  },
  apologize: {
    any: ['ขออภัย {addr} {me} ไม่ได้ตั้งใจสร้างความขัดแย้ง', 'เรามาคุยกันดีๆ ได้ไหม {addr}', '{me} ไม่อยากมีเรื่อง ขอโทษหากทำให้ไม่พอใจ'],
    merchant: ['ใจเย็นก่อน {addr} มีอะไรตกลงกันได้เสมอ'],
  },
  worried: {
    any: ['สงครามระหว่างเพื่อนบ้านทำให้ทุกอาณาจักรไม่สบายใจ', 'หวังว่าความขัดแย้งจะจบลงเร็วๆ นะ'],
    federation: ['สหพันธ์ขอให้ทุกฝ่ายหยุดรบแล้วหันมาคุยกัน'],
    empire: ['น่าสนใจ จักรวรรดิจับตาดูอยู่'],
  },
  congratulate: {
    any: ['ยินดีด้วยนะ {addr}', 'ข่าวดีจริงๆ {addr} ขอให้รุ่งเรืองยิ่งขึ้น', '{me} ขอแสดงความยินดีกับ {addr}'],
    merchant: ['ยินดีด้วย {addr} มีอะไรน่าค้าขายก็บอกนะ'],
    empire: ['ไม่เลว {addr} แต่จักรวรรดิยังนำหน้าเสมอ'],
  },
  // ข้อความจากผู้เล่น (classifyPlayerText): ชม / ถามข่าว / ขอความช่วยเหลือ
  flattered: {
    any: ['ขอบคุณที่ชมนะ {addr}', '{me} ดีใจที่ {target} ชอบ', 'คำชมของ {addr} ทำให้ชาวเมือง {me} มีกำลังใจ'],
    merchant: ['คำชมจาก {addr} มีค่ากว่าทองเสียอีก'],
    empire: ['แน่นอน จักรวรรดิ {me} ย่อมยอดเยี่ยมเสมอ'],
  },
  news: {
    any: ['ช่วงนี้ {me} มีประชากร {pop} คน อาหารในคลัง {food} หน่วย', 'ทาง {me} สบายดี ชาวเมืองมีความสุข {happy}%', '{me} ยังเรียบร้อยดี ขอบคุณที่ถามนะ {addr}'],
    monarchy: ['ราชอาณาจักร {me} สงบเรียบร้อยดี ประชากร {pop} คน'],
    merchant: ['ตลาดของ {me} ยังคึกคัก อาหารในคลังมี {food} หน่วย'],
    empire: ['จักรวรรดิ {me} แข็งแกร่งดี ไม่ต้องห่วง'],
  },
  hurt: {
    any: ['คำพูดแบบนี้ไม่ช่วยให้เราเป็นมิตรกันนะ {target}', '{me} ไม่ถือสา แต่ขอให้พูดกันดีๆ {target}'],
    federation: ['สหพันธ์ไม่ตอบโต้ด้วยคำหยาบ หวังว่า {target} จะใจเย็นลง'],
    merchant: ['ด่ากันไปก็ไม่ได้กำไร {target}'],
  },
  willing: {
    any: ['ถ้าช่วยได้ {me} ยินดีช่วย {addr} บอกมาได้เลยว่าขาดอะไร', 'เพื่อนบ้านต้องช่วยกัน {addr} ต้องการอะไรบ้าง'],
    federation: ['สหพันธ์ไม่ทิ้งเพื่อน {addr} บอกมาได้เลย'],
    merchant: ['ช่วยได้ {addr} แต่ขอเป็นการแลกเปลี่ยนที่ยุติธรรมนะ'],
  },
  // อีกฝ่ายซื้อวัสดุมาก่อสร้าง (market_buy purpose 'build')
  admire: {
    any: ['ลงทุนสร้างเมืองแบบนี้ดีจริงๆ {addr}', 'เมืองของ {target} คงโตเร็วขึ้นอีกเยอะ', 'ขยันสร้างจริงๆ นะ {addr}'],
    merchant: ['ซื้อวัสดุเยอะแบบนี้ ตลาดคึกคักเลย {addr}'],
    empire: ['สร้างไปเถอะ {target} จักรวรรดิก็ไม่น้อยหน้า'],
  },
  sympathy: {
    any: ['เข้าใจเลย {addr} ช่วงนี้ทุกอาณาจักรก็ลำบาก', 'ขอให้ผ่านไปได้ด้วยดีนะ {addr}', 'ถ้ามีอะไรให้ช่วยบอก {me} ได้'],
  },
  alert_agree: {
    any: ['จริงด้วย {addr} {me} ก็กำลังเตรียมตัว', 'ขอบคุณที่เตือน {addr}'],
  },
  ack: {
    any: ['รับทราบ {addr}', 'เข้าใจแล้ว {addr}'],
  },
  // รอบ C (§21): ถอนทัพ/สงบศึกสำเร็จ — โล่งใจ
  relieved: {
    any: ['ดีแล้วที่ไม่ต้องรบกัน', 'โล่งใจที่ความขัดแย้งจบลงได้', 'หวังว่าความสงบจะอยู่กับทุกอาณาจักรไปนานๆ'],
    federation: ['สหพันธ์ยินดีที่ทุกฝ่ายเลือกคุยกันแทนการรบ'],
    empire: ['ความสงบนี้จะอยู่ได้นานแค่ไหน จักรวรรดิจะคอยดู'],
  },
  // มีคนเตือนว่าเมืองหนึ่งใกล้ชนะ
  rally: {
    any: ['จริงด้วย {addr} เราต้องจับตาดูให้ดี', '{me} เห็นด้วย ปล่อยให้ใครนำโด่งคนเดียวไม่ได้', 'ถ้าต้องร่วมมือกันสกัด {me} ก็พร้อม'],
    empire: ['จักรวรรดิไม่ต้องให้ใครเตือน เราจับตาอยู่แล้ว'],
  },
  // เมืองอื่นช่วยเหลือกัน
  kind_deed: {
    any: ['น้ำใจแบบนี้หาได้ยากจริงๆ {addr}', 'ช่วยเหลือกันแบบนี้ แผ่นดินเราจะได้สงบสุข', 'เป็นตัวอย่างที่ดีของเพื่อนบ้านเลยนะ {addr}'],
    merchant: ['ใจกว้างแบบนี้ ค้าขายกันได้ยาวแน่ {addr}'],
  },
  // อีกฝ่ายชนะ แต่เราไม่ชอบหน้า
  sour: {
    any: ['ชนะครั้งนี้ไม่ได้แปลว่าจะชนะตลอดไป {target}', '{me} ยังไม่ยอมแพ้หรอก {target}', 'รอดูซีซั่นหน้าเถอะ {target}'],
    empire: ['จักรวรรดิจะกลับมาทวงตำแหน่งนี้คืน {target}'],
  },
};

/** intent ขาออกของ replyToMessage */
export const REPLY_INTENTS = Object.freeze(['greet_back', 'accept', 'reject', 'thank', 'apologize', 'defy', 'congratulate', 'offer_help', 'agree', 'neutral']);

// demand_tribute/refuse_tribute/grudge_remind (§21) = ท่าทีเป็นศัตรูเหมือนการขู่
const HOSTILE = new Set(['warn', 'threaten', 'declare_war', 'condemn', 'demand_tribute', 'refuse_tribute', 'grudge_remind']);
const PROPOSALS = new Set(['propose_trade', 'propose_land']);
const NEWS = new Set(['announce_build', 'announce_upgrade', 'announce_research', 'announce_festival', 'announce_immigrant', 'announce_heal', 'announce_policy', 'announce_land', 'announce_training', 'celebrate', 'monster_victory', 'conquer_win', 'ally_accept']);
const WARMTH = new Set(['ally', 'peace', 'ally_invite', 'peace_offer', 'gratitude_remind']);
const RELIEF = new Set(['cancel_war', 'peace_accept', 'pay_tribute']);
const TROUBLE = new Set(['ally_join_war', 'peace_reject', 'help_refused', 'ally_decline']);
const TOUGH = new Set(['empire', 'monarchy']);

/**
 * เลือกชนิดบทตอบ
 * @returns {{ pool: string, intent: string } | { chat: string, intent: string, slots?: object } | null}
 *   pool = key ใน REPLY_TEMPLATES | chat = intent ของ composeChat (ใช้เทมเพลตแชท)
 */
export function chooseReply({ incoming, relation, personality, food, mentionsUs, purpose }) {
  if (incoming === 'market_buy' && purpose === 'build') {
    return relation >= 0 ? { pool: 'admire', intent: 'congratulate' } : { pool: 'ack', intent: 'neutral' };
  }
  // ข้อความจากผู้เล่นที่ classifyPlayerText แยกได้
  if (incoming === 'insult') {
    return TOUGH.has(personality) || relation < -20 ? { pool: 'defy', intent: 'defy' } : { pool: 'hurt', intent: 'neutral' };
  }
  if (incoming === 'praise') return relation >= -20 ? { pool: 'flattered', intent: 'thank' } : { pool: 'skeptical', intent: 'neutral' };
  if (incoming === 'ask_news') return relation >= -40 ? { pool: 'news', intent: 'neutral' } : { pool: 'cold', intent: 'neutral' };
  if (incoming === 'ask_help') return relation >= 0 ? { pool: 'willing', intent: 'agree' } : { pool: 'cold', intent: 'neutral' };
  if (incoming === 'greet' || incoming === 'smalltalk') {
    return relation >= -20 ? { pool: 'greet_back', intent: 'greet_back' } : { pool: 'cold', intent: 'neutral' };
  }
  if (PROPOSALS.has(incoming)) {
    return relation >= -30 ? { pool: 'considering', intent: 'neutral' } : { pool: 'hostile_reject', intent: 'reject' };
  }
  if (incoming === 'gift' || incoming === 'offer_help') return { chat: 'thank', intent: 'thank' };
  // รอบ C (§21)
  if (incoming === 'help_given') return mentionsUs ? { chat: 'thank', intent: 'thank' } : { pool: 'kind_deed', intent: 'neutral' };
  if (incoming === 'victory_win') {
    if (mentionsUs || relation < -20) return { pool: 'sour', intent: 'defy' };
    return { pool: 'congratulate', intent: 'congratulate' };
  }
  if (incoming === 'near_victory') return relation >= -20 ? { pool: 'rally', intent: 'agree' } : { pool: 'ack', intent: 'neutral' };
  if (RELIEF.has(incoming)) return { pool: 'relieved', intent: 'neutral' };
  if (TROUBLE.has(incoming)) return { pool: 'worried', intent: 'neutral' };
  if (incoming === 'thank') return { pool: 'welcome', intent: 'neutral' };
  if (WARMTH.has(incoming)) {
    const open = relation >= -10 || (personality !== 'empire' && relation >= -40);
    return open ? { pool: 'warm', intent: 'agree' } : { pool: 'skeptical', intent: 'neutral' };
  }
  if (HOSTILE.has(incoming)) {
    const defiant = TOUGH.has(personality) || relation < -40;
    return defiant ? { pool: 'defy', intent: 'defy' } : { pool: 'apologize', intent: 'apologize' };
  }
  if (incoming === 'conquer_win') {
    if (mentionsUs) return { pool: 'defy', intent: 'defy' };
    return relation >= 30 ? { pool: 'congratulate', intent: 'congratulate' } : { pool: 'worried', intent: 'neutral' };
  }
  if (NEWS.has(incoming)) {
    return relation >= 0 ? { pool: 'congratulate', intent: 'congratulate' } : { pool: 'ack', intent: 'neutral' };
  }
  if (incoming === 'complain_food') {
    if (relation >= 0 && food >= 80) {
      return { chat: 'offer_help', intent: 'offer_help', slots: { resource: 'food', amount: Math.min(20, Math.floor(food * 0.1)) } };
    }
    return { pool: 'sympathy', intent: 'neutral' };
  }
  if (incoming === 'complain_crowded' || incoming === 'complain_unrest' || incoming === 'complain_wages' || incoming === 'conquer_lose' || incoming === 'market_buy') {
    return { pool: 'sympathy', intent: 'neutral' };
  }
  if (incoming === 'winter_prep' || incoming === 'monster_alert') return { pool: 'alert_agree', intent: 'agree' };
  if (incoming === 'defend_win') return { pool: 'worried', intent: 'neutral' };
  return { pool: 'ack', intent: 'neutral' };
}
