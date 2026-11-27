// ผู้ดูแล: ผู้ช้วย6 — ค่าปรับสมดุลการทูต/ดินแดน/สงคราม
// หน่วยเวลาเป็น "วันในเกม" (ระบบแปลงเป็นนาทีเอง) ความสัมพันธ์อยู่ในช่วง -100..100
export const DIPLOMACY = {
  resources: ['food', 'wood', 'stone', 'gold', 'herbs'],
  // มูลค่าของทรัพยากรเทียบเป็นหน่วยอาหาร (ใช้ตัดสินความคุ้มของการค้าและของขวัญ)
  resourceValue: { food: 1, wood: 1, stone: 1.2, gold: 2.5, herbs: 1.5 },

  relation: {
    min: -100,
    max: 100,
    baseline: 10, // ค่ากลางที่ความสัมพันธ์ค่อยๆ กลับไปหา (คู่ที่ยังไม่มีค่าเริ่มที่ค่านี้)
    decayPerDay: 1, // ลดลงต่อวันเมื่อสูงกว่าค่ากลาง (มิตรภาพต้องดูแล)
    recoverPerDay: 0.5, // เพิ่มขึ้นต่อวันเมื่อต่ำกว่าค่ากลาง (ความแค้นหายช้ากว่า)
    memorySize: 10, // จำเหตุการณ์ทางการทูตล่าสุดต่อเมือง (diplo.recent)
  },

  gift: {
    maxAmount: 100, // ต่อครั้ง
    relationPerValue: 0.35, // ความสัมพันธ์ที่ได้ต่อมูลค่า 1 หน่วย
    needBonus: 0.5, // ผู้รับขาดของชนิดนั้นมาก ได้ผลเพิ่มสูงสุด +50%
    minRelationGain: 1,
    maxRelationGain: 10,
    spamWindowDays: 2, // ส่งให้เมืองเดิมซ้ำในช่วงนี้ ผลลดลง
    spamFactor: 0.5, // ผลคูณลดลงต่อครั้งที่ส่งซ้ำในช่วง
  },

  trade: {
    maxAmount: 100,
    minRelation: -30, // ต่ำกว่านี้อีกฝ่ายไม่คุยการค้าด้วย
    relationOnAccept: 3,
    // อีกฝ่ายยอมเมื่อ มูลค่าที่ได้ ≥ มูลค่าที่เสีย × (greed ของบุคลิก) × ตัวคูณความสัมพันธ์
    relationDiscount: 0.002, // ทุกแต้มที่สูงกว่าค่ากลางลดเกณฑ์ลงเท่านี้ (สนิทกันยอมง่ายขึ้น)
    needWeight: 0.8, // ตัวคูณมูลค่าเพิ่มตามความขาดแคลน (0..1) ของทรัพยากรนั้น
    criticalKeep: 0.15, // ไม่ยอมจ่ายจนคงคลังเหลือต่ำกว่าสัดส่วนนี้ของความจุ
  },

  // คิวข้อเสนอถึงเมืองที่ผู้เล่นคุมอยู่ (ENGINE §17)
  offers: {
    maxInbox: 10, // ข้อเสนอค้างได้สูงสุดต่อเมือง (ผู้เสนอ+ชนิดเดิมซ้ำ = แทนที่ของเก่า)
    expireHours: 48, // ชั่วโมงเกมที่รอผู้เล่นตอบ ก่อนสภาเมืองตัดสินแทน (ความเร็ว 1 ≈ 3 นาทีจริง — §19 เดิม 12 = 48 วินาที ตอบไม่ทัน)
    aiTradeGapDays: 2, // เมือง AI ยื่นข้อเสนอการค้าถึงเมืองผู้เล่นเดียวกันได้ไม่ถี่กว่านี้ (กันข้อเสนอท่วม)
  },

  land: {
    tilesPerDeal: 10, // จำนวนช่องสูงสุดต่อการซื้อ 1 ครั้ง
    minTiles: 3, // ได้ช่องน้อยกว่านี้ถือว่าไม่มีที่ให้ซื้อ
    pricePerTile: 3, // ทองต่อช่อง (ก่อนคูณตัวปรับราคา)
    relationMarkup: 0.01, // ทุกแต้มที่ต่ำกว่าค่ากลางทำให้แพงขึ้น 1%
    scarcityMarkup: 0.5, // ผู้ขายเหลือที่ว่างน้อย แพงขึ้นสูงสุด +50%
    minRelation: 0, // ผู้ขายไม่คุยต่ำกว่านี้ (บุคลิกปรับเพิ่มได้)
    sellerKeepFreeSlots: 12, // ผู้ขายต้องเหลือช่องสร้างได้อย่างน้อยเท่านี้หลังขาย
    relationOnSale: 4,
    relationOnRefuse: -1,
    cooldownDays: 2, // ผู้ซื้อต้องรอก่อนซื้อจากเมืองเดิมอีก
  },

  // ผนวกที่ว่างไม่มีเจ้าของที่ติดเขต (คำสั่ง claimLand) — การก่อสร้างไม่ยึดที่ให้ฟรีแล้ว จึงเป็นทางขยายเขตหลักช่วงต้นเกม
  claim: {
    tilesPerClaim: 10, // จำนวนช่องสูงสุดต่อครั้ง (ราคาคิดตามสัดส่วนถ้าได้น้อยกว่านี้)
    minTiles: 1,
    baseCost: { gold: 4, wood: 8 }, // ต่อ tilesPerClaim ช่อง
    costPerOwnedTile: { gold: 0.04, wood: 0.05 }, // ยิ่งเขตใหญ่ยิ่งแพง (คูณจำนวนช่องที่มีอยู่)
    cooldownDays: 0.5,
    // แย่งที่ว่างที่ติดเขตเมืองอื่น → เมืองนั้นไม่พอใจ (ความตึงเครียดชายแดน ที่มาของความขัดแย้งในยามสงบ)
    contestedRelationPerTile: -0.5,
    contestedMaxPenalty: -4, // ต่อครั้ง ต่อเมือง
    towardHalfWidth: 2, // claimLand { toward }: แถบผนวกห่างจากเส้นแนวศาลากลาง→ศาลากลางเป้าหมายได้ไม่เกินนี้ (กว้างราว 4–5 ช่อง)
  },

  war: {
    foodCostBase: 15,
    foodCostPerStrength: 0.6, // เสบียงทัพตามขนาดกำลัง
    defenderBonus: 1.2, // ฝ่ายตั้งรับได้เปรียบ
    randomness: 0.3, // กำลังแต่ละฝ่ายคูณสุ่ม 1 ± ค่านี้
    tilesOnWin: 12,
    minTilesOnWin: 1,
    loot: { gold: 0.2, food: 0.15 }, // สัดส่วนคลังของผู้แพ้ที่ผู้ชนะได้ไป
    relationOnAttack: -35,
    attackerCooldownDays: 4, // ผู้บุกต้องพักทัพก่อนบุกครั้งใหม่ (ใครก็ได้)
    truceDays: 6, // คู่เดิมห้ามบุกกันซ้ำ (ทั้งสองฝ่าย)
    weariness: { attack: 25, defend: 12, decayPerDay: 3, max: 100 },
    // unrest/happiness เปลี่ยนแบบบวกตรง (clamp 0..100)
    unrest: { attack: 4, attackerLose: 10, defenderLose: 8, winner: -3 },
    happiness: { attackerWin: 3, attackerLose: -6, defenderWin: 4, defenderLose: -6 },
    // ผลต่อเนื่องหลังรบ (addEffect ของเศรษฐกิจ: ดึงค่าเป้าหมายความสุข/ความไม่สงบไว้ช่วงหนึ่ง)
    aftermath: {
      days: 3,
      attacker: { happiness: -3, unrest: 5 },
      defender: { happiness: -2, unrest: 3 },
      loserProduction: 0.9, // ฝ่ายแพ้ผลิตได้ลดลงช่วงนี้
    },
  },

  strength: {
    perAdult: 1,
    sickFactor: 0.3, // คนป่วยสู้ได้แค่สัดส่วนนี้
    lowHealthFactor: 0.6, // health < 50
    perGuildMember: 2,
    perPoliceRank: 2, // ตำรวจ: + rank × ค่านี้
    buildings: { townhall: 5, police_station: 6, guild_hall: 4 },
    unrestPenalty: 0.006, // ต่อแต้ม unrest (unrest 100 = กำลังลด 60%)
    wearinessPenalty: 0.004, // ต่อแต้มความเหนื่อยล้าจากสงคราม
    happinessBonus: 0.003, // ต่อแต้มความสุขที่ห่างจาก 50 (บวกหรือลบ)
    minMult: 0.25,
    maxMult: 1.3,
    adultAgeFallback: 15, // ใช้เมื่อ balance.society.age.adultAge ไม่มีค่า
  },

  // ความมั่นคง: unrest สูงมาก ชายแดนเริ่มแยกตัวเป็นที่ไม่มีเจ้าของ (QA ข้อ 9)
  security: {
    revoltUnrest: 75,
    revoltChancePerDay: 0.35,
    revoltTiles: 4,
  },
};
