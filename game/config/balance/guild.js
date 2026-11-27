// ผู้ดูแล: ผู้ช้วย5 — ค่าปรับสมดุลกิลด์/มอนสเตอร์/คริสตัล
// หน่วยเวลาเป็น "นาทีในเกม" (1 step = 1 นาที) ระยะเป็นช่อง
export const GUILD = {
  // ชนิดมอนสเตอร์ (generateWorld ของผู้ช่วย3 อ่านรายการนี้ตอนสร้างโลก)
  //   aggressive = เข้าโจมตีชาวเมืองที่อยู่ใกล้เอง / ไม่ aggressive = สู้กลับเมื่อถูกตีเท่านั้น
  //   weight = โอกาสถูกสุ่มเกิด
  //   name = ชื่อบนจอ (ธีมทะเลทราย §20) — type คงเดิมเพราะภาพ/เซฟ/โค้ดวาดอ้าง type | เซฟเก่าได้ชื่อใหม่ตอนโหลด (schemas/save.js)
  //   icon = อีโมจิประจำชนิด แยกจากชื่อ ไม่ต้องตัดออกเวลาเอาชื่อไปต่อในประโยค | desc = คำบรรยายสั้นสำหรับการ์ด/tooltip (ข้อความโดยผู้ช่วย2)
  monsterTypes: [
    { type: 'slime_blue', name: 'สไลม์ทราย', icon: '🟡', desc: 'ก้อนวุ้นสีทรายกลิ้งไปตามเนินทราย ไม่ทำร้ายใครถ้าไม่ไปแหย่', hp: 25, atk: 3, tier: 'small', aggressive: false, weight: 30 },
    { type: 'mushroom', name: 'ภูตกระบองเพชร', icon: '🌵', desc: 'ภูตตัวจิ๋วหนามทู่ ชอบแอบนั่งในดงกระบองเพชร', hp: 35, atk: 4, tier: 'small', aggressive: false, weight: 25 },
    { type: 'cloud_puff', name: 'วิญญาณพายุฝุ่น', icon: '🌪️', desc: 'ลมหมุนที่มีชีวิต พัดฝุ่นใส่ชาวเมืองที่ออกไปไกลเมือง', hp: 55, atk: 6, tier: 'medium', aggressive: true, weight: 20 },
    { type: 'baby_drake', name: 'แมงป่องทรายยักษ์', icon: '🦂', desc: 'หางพิษยาวเท่าคน ออกล่าตอนกลางคืน', hp: 80, atk: 9, tier: 'medium', aggressive: true, weight: 15 },
    { type: 'slime_fire', name: 'ราชาหนอนทราย', icon: '🪱', desc: 'หนอนยักษ์ใต้ผืนทราย โผล่มาเมื่อไรเนินทรายสะเทือนไปทั้งแถบ', hp: 140, atk: 14, tier: 'rare', aggressive: true, weight: 10 },
  ],

  monsters: {
    // เพดานจำนวนบนแผนที่ = max(capMin, mapSize × capFactor) และเกิดใหม่วันละไม่เกิน respawnPerDay ตัว
    capFactor: 0.35,
    capMin: 8,
    respawnPerDay: 2,
    respawnChance: 0.6,           // ต่อตัวที่ขาดไป ต่อวัน (สูงสุด respawnPerDay)
    scarceBelow: 0.5,             // เหลือน้อยกว่าสัดส่วนนี้ของเพดาน = ขาดแคลน → เกิดเร็วขึ้น
    respawnPerDayScarce: 4,
    respawnChanceScarce: 0.8,
    spawnEdgeMargin: 1,           // เกิดห่างขอบแผนที่อย่างน้อยกี่ช่อง (ขอบนอกสุดเป็นน้ำ)
    spawnCandidates: 6,           // สุ่มจุดที่เกิดได้กี่จุดแล้วเลือกจุดที่ไกลเมืองที่สุด
    wanderSpeed: 0.03,            // ช่องต่อนาที
    chaseSpeed: 0.06,             // ตอนบุกเมือง/ไล่ตาม
    leash: 6,                     // เดินเล่นห่างจุดเกิดไม่เกิน
    townKeepOutMargin: 2,         // มอนที่ไม่ได้บุกไม่เดินเข้าใกล้ศาลากลางเกิน (รัศมีเขตเริ่มต้น + ค่านี้)
    wanderPauseMin: 30,           // หยุดพักก่อนเลือกจุดเดินใหม่ (นาที)
    wanderPauseMax: 120,
    raidChancePerNightHour: 0.02, // มอน aggressive ที่อยู่ใกล้เมือง ≤ raidRange มีโอกาสเดินเข้าเมืองตอนกลางคืน
    raidRange: 16,
    raidFromDay: 8,               // ก่อนวันนี้ไม่บุกเมือง (ให้เมืองตั้งตัว)
    raidMinPop: 8,                // เมืองที่มีคนน้อยกว่านี้ไม่ถูกบุก
    raidEndHour: 5,               // ถอยกลับตอนตี 5 ก่อนชาวเมืองออกจากบ้าน
    raidStealFood: 3,             // ทุกคนหลบในบ้าน → ขโมยอาหารครั้งละเท่านี้ (ทุก attackCooldown)
    // เพดานอาหารที่ถูกขโมยต่อคืนต่อเมือง = max(raidStealCapMin, อาหารที่เมืองกินต่อวัน × raidStealCapDays)
    // (เดิมไม่มีเพดาน เมืองเล็กโดนคืนละ ~70 ทั้งที่กินวันละ 12–18 → ซื้ออาหารคืนจนทองหมด) ถึงเพดานแล้วมอนถอยกลับ
    raidStealCapDays: 1,
    raidStealCapMin: 6,
    raidReportHour: 6,            // สรุปยอดที่ถูกขโมยเมื่อคืนตอนเช้า (หลัง raidEndHour)
    returnPathNodes: 3000,        // งบค้นเส้นทางกลับรัง (หาไม่เจอ → มอนหนีกลับป่า/หายไป)
    returnTimeout: 360,           // เดินกลับรังเกินกี่นาทีแล้วยังไม่ถึง → หายไป (กันค้างในเมือง)
    attackRange: 1.2,
    attackCooldown: 20,           // นาทีระหว่างการโจมตีของมอน
    hitFlashDecay: 0.25,          // ต่อนาที
  },

  // ระยะที่ถือว่ามอนสเตอร์ "ใกล้เมือง" (เพิ่มเสียงรบกวน + สมาชิกกิลด์ออกป้องกันแม้ปิดโหมดล่า)
  threatRadius: 9,

  hunters: {
    baseAttack: 8,
    attackCooldown: 10,           // นาทีระหว่างการโจมตีของนักผจญภัย
    attackRange: 1.2,
    huntRadiusBase: 10,           // ระยะล่าจากศาลากลาง + huntRadiusPerLevel ต่อเลเวลกิลด์
    huntRadiusPerLevel: 2,
    // เมื่อไม่มีฟังก์ชัน damageAgent ของระบบสุขภาพ: สะสมบาดแผล (agent.wounds) ถึง woundsToInjure แล้วพักรักษา (แผล × ค่านี้) นาที
    woundsToInjure: 30,
    injuryMinutesPerDamage: 16,
    woundsHealPerDay: 15,
    villagerDamageMult: 0.6,      // คนทั่วไปถูกตีเบากว่า (มอนไล่มากกว่าจะฆ่า)
    recruitCost: { gold: 5 },     // ค่าอุปกรณ์ตอนรับเข้ากิลด์
    retreatHealth: 0.4,
    safeHuntDamage: 0.35,         // ออกล่าตัวที่ประเมินว่าแต่ละคนจะเสีย health ไม่เกิน 35% (ป้องกันเมืองไม่สนค่านี้)           // health ต่ำกว่า 40% ของสูงสุด → ถอยกลับไม่สู้ต่อ (เมื่อระบบสุขภาพมี agent.health)
  },

  // ตำรวจ (อาชีพ police effect guard) ปกป้องเมือง: ทุกชั่วโมงทำความเสียหายรวม = guard × ค่านี้ ให้มอนในรัศมี townGuardRadius
  townGuard: { damagePerGuardPoint: 1, radius: 6 },

  // เลเวลกิลด์จาก guildExp (ค่าในรายการ = exp ขั้นต่ำของแต่ละเลเวล เริ่ม Lv.1)
  levels: [0, 60, 160, 320, 560],
  levelEffects: {
    attackPerLevel: 0.15,         // พลังโจมตี +15% ต่อเลเวลที่เกิน 1
    membersBase: 3,               // สมาชิกสูงสุด = membersBase + level (ต่อกิลด์ 1 หลัง)
  },
  expPerKill: { small: 4, medium: 10, rare: 25 },
  expPerDeposit: { small: 1, medium: 2, rare: 5 },

  drops: {
    claimMinutes: 360,            // เมืองที่ล่าได้มีสิทธิ์เก็บก่อน 6 ชั่วโมง
    expireMinutes: 2880,          // ไม่มีใครเก็บ 2 วันหายไป
    pickupRange: 0.8,
    depositRange: 2.5,            // ระยะจากศาลากลางที่ฝากคริสตัลได้ (กันกรณีระบบชาวเมืองไม่ได้เรียก depositCarried)
  },

  // หลอมคริสตัล
  exchange: {
    small: { need: 3, gives: { gold: 15 } },
    medium: { need: 2, gives: { gold: 30, food: 25 } },
    rare: { need: 1, promote: true },
  },
};
