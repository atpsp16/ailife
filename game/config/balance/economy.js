// ผู้ดูแล: ผู้ช้วย5 — ค่าปรับสมดุลเศรษฐกิจ (คลัง ผลผลิต การบริโภค ภาษี ปันส่วน ความสุข/ความไม่สงบ อาชีพ เทคโนโลยี เหตุการณ์)
// ตัวเลขผลผลิตของแต่ละอาคาร/อาชีพ/เทคโนโลยีอยู่ใน game/config/buildings.js และ game/config/professions.js
export const ECONOMY = {
  // ---------- ตัวคูณตามเวลา (ปรับทีเดียวเมื่อเปลี่ยนความเร็วของโลก เช่นโลกถาวร 24 ชม.) ----------
  // ผลผลิตอาคาร/อาชีพต่อวัน, การบริโภคต่อวัน และ XP ต่อวัน คูณด้วยค่าเหล่านี้
  timeScale: {
    production: 1,
    consumption: 1,
    xp: 1,
  },

  // ---------- คลัง ----------
  storage: {
    // ความจุตั้งต้นของศาลากลาง (แยกตามทรัพยากร)
    base: { food: 250, wood: 250, stone: 250, gold: 400, herbs: 80 },
    // ของที่เน่า/เสื่อมต่อวัน (สัดส่วนของที่มีในคลัง) ทำให้คลังไม่เต็มง่ายและการกักตุนมีต้นทุน
    spoilPerDay: { food: 0.02, wood: 0, stone: 0, gold: 0, herbs: 0.03 },
    // ของที่เกินคลัง (เช่นคลังเสบียงถูกยึด) หายไปวันละเท่านี้ของส่วนที่เกิน
    overflowLossPerDay: 0.5,
  },

  // ---------- แรงงาน ----------
  labor: {
    workingAge: 15,          // ใช้เมื่อ balance.society.workingAge ไม่ได้กำหนด
    // สัดส่วนของคนวัยทำงานที่ประจำอาคารผลิต (ที่เหลือออกไปเก็บของบนแผนที่)
    buildingShare: 0.6,
    // ประสิทธิภาพขั้นต่ำของอาคารเมื่อคนงานไม่พอ (กันเมืองเล็กผลิตเป็นศูนย์)
    minStaffing: 0.25,
  },

  // ---------- การบริโภค ----------
  consumption: {
    childFoodMult: 0.5,       // เด็กกินครึ่งหนึ่งของผู้ใหญ่
    // ไม้ที่ใช้ก่อไฟต่อคนต่อวัน อยู่ใน SEASONS (config/buildings.js) ฟิลด์ firewoodPerPerson
  },

  rations: {
    frugal:   { label: 'ประหยัด', perAdult: 1.0, happiness: -6 },
    normal:   { label: 'ปกติ',    perAdult: 1.5, happiness: 2 },
    generous: { label: 'อิ่มหนำ', perAdult: 2.0, happiness: 7 },
  },

  // ---------- ภาษี ----------
  tax: {
    min: 0,
    max: 30,
    // ทองต่อคนวัยทำงานต่อวันเมื่อภาษี 100% (ภาษี 10% → 0.3 ทอง/คน/วัน)
    goldPerWorkerAtFull: 3,
    corruption: 0.08,          // ทองภาษีที่รั่วไหล (เทค anti_corrupt / อาชีพ office ลดลง)
    minCorruption: 0.01,
    // ความไม่สงบทำให้เก็บภาษีได้น้อยลง: ตัวคูณ = 1 - unrest/100 × ค่านี้
    unrestLoss: 0.5,
    // ผลต่อความสุขตามอัตราภาษี (ใช้ช่วงแรกที่ rate <= upTo)
    happiness: [
      { upTo: 0, value: 6 },
      { upTo: 5, value: 3 },
      { upTo: 10, value: 0 },
      { upTo: 15, value: -4 },
      { upTo: 20, value: -9 },
      { upTo: 25, value: -15 },
      { upTo: 30, value: -22 },
    ],
  },

  // ---------- ค่าบำรุงอาคาร ----------
  upkeep: {
    // จ่ายไม่ครบ → อาคารผลิตได้ตามสัดส่วนที่จ่าย และความสุขลด
    unpaidHappiness: -8,
  },

  // ---------- ความสุข (เข้าหาค่าเป้าหมายทีละน้อย ไม่ใช่บวกสะสมจนชนเพดาน) ----------
  happiness: {
    base: 50,
    approach: 0.4,             // ต่อวัน ขยับเข้าหาเป้าหมาย 40% ของระยะห่าง (§19: เดิม 0.25 ผู้เล่นรู้สึกช้า)
    // ที่อยู่อาศัย
    housedBonus: 6,            // ทุกคนมีเตียง
    // ความสบายจากบ้าน = (comfort รวมของบ้าน ÷ max(ประชากร, เตียง)) × comfortScale สูงสุด housingComfortMax
    // กระท่อม ≈ +5, บ้านหิน ≈ +7.5, คฤหาสน์ ≈ +11
    comfortScale: 10,
    housingComfortMax: 14,
    homelessPenaltyPerPct: -0.6, // ต่อ 1% ของประชากรที่ไร้บ้าน
    homelessPenaltyMax: -30,
    // อาหาร/ความหนาว: ตามขนาดการขาดดุล (สัดส่วนที่ขาด 0..1)
    starvationPenalty: -45,    // ขาดอาหาร 100% ของความต้องการ
    starvationStreakPenalty: -3, // เพิ่มต่อวันที่อดติดกัน
    starvationStreakMax: -15,
    coldPenalty: -25,          // ขาดฟืน 100% ในฤดูที่ต้องใช้
    // สุขภาพ
    sickPenaltyPerPct: -0.4,   // ต่อ 1% ของประชากรที่ป่วย
    sickPenaltyMax: -20,
    // สิ่งรบกวน (เสียงจากเหมือง/โรงตัดไม้, มอนสเตอร์ใกล้เมือง)
    disturbancePerPoint: -1.5,
    disturbanceMax: -20,
    // ความไม่สงบสูงทำให้ทุกคนเครียด
    unrestPenaltyPerPoint: -0.15,
  },

  // ---------- ความไม่สงบ ----------
  unrest: {
    approach: 0.3,
    // สถานีตำรวจ/โรงพยาบาล/ตำรวจ/แพทย์ หักล้างแรงกดดันได้ไม่เกินสัดส่วนนี้ (เมืองใหญ่จึงยังมีความไม่สงบเหลือเสมอ)
    reliefCap: 0.6,
    // เป้าหมาย = จุดที่คำนวณจากปัจจัยต่างๆ (0..100)
    lowHappinessThreshold: 45, // ความสุขต่ำกว่านี้ทำให้ความไม่สงบเพิ่ม
    perHappinessBelow: 1.4,
    homelessPerPct: 0.3,
    starvation: 35,            // ขาดอาหาร 100%
    highTaxFrom: 20,           // ภาษีเกินนี้
    perTaxAbove: 1.5,
    // ผลของความไม่สงบต่อผลผลิต: ตัวคูณ = 1 - max(0, unrest - from)/100 × perPoint
    productivityFrom: 10,
    productivityLoss: 0.7,
  },

  // ---------- ความแออัด (ชะลอการโตช่วงท้ายเกม) ----------
  // ประชากรเกิน from คน: ทุกคนที่เกินเพิ่มความไม่สงบ ลดความสุข และมีค่าบริหารเมืองเป็นทองต่อวัน
  // ค่าบริหาร = เกิน × adminGoldPerPerson × (1 + เกิน × adminGrowth) → โตเร็วกว่าเส้นตรง
  // เช่น 100 คน → ไม่สงบ +26, สุข −13.5, ทอง −22.5/วัน
  crowding: {
    from: 25,
    unrestPerPerson: 0.35,
    happinessPerPerson: -0.18,
    adminGoldPerPerson: 0.12,
    adminGrowth: 0.02,
  },

  // ผลของความสุขต่อผลผลิต
  productivity: {
    happyFrom: 70, happyBonus: 0.1,   // ความสุข ≥ 70 → +10%
    sadBelow: 30, sadPenalty: 0.15,   // ความสุข < 30 → -15%
    min: 0.3,
  },

  // ---------- การเลื่อนขั้นอาชีพ ----------
  professions: {
    xpToRank: [0, 120, 300],     // XP ที่ต้องมีเพื่อขึ้น rank 2 และ 3 (ต่อจาก rank ก่อนหน้า)
    dailyXp: 10,                 // ทำงานครบวัน (ผู้ใหญ่ ไม่ป่วย อาคารประจำอาชีพยังอยู่)
    workXp: 1,                   // ต่อการทำงาน 1 ครั้ง (ผู้ช่วย3 เรียกตอนส่งของ)
    schoolXpMult: 1.5,           // มีโรงเรียน XP ×1.5
    slotsPerBuilding: 3,         // อาคารประจำอาชีพ 1 หลังรับได้กี่คน
    trainingCost: { gold: 5 },
    // ค่าจ้างมืออาชีพที่ทำงานอยู่ = wagePerRank × ขั้น ทอง/วัน (จ่ายหลังเก็บภาษีทุกเที่ยงคืน ลงบัญชีแหล่ง 'wages')
    // จ่ายได้ไม่ครบ → วันถัดไปโบนัสอาชีพ/XP เหลือตามสัดส่วนที่จ่ายได้ + ความสุข/ความไม่สงบตามส่วนที่ค้าง (ไม่มีใครลาออก)
    wagePerRank: 0.25,
    unpaidWagesHappiness: -6,    // ค้าง 100%
    unpaidWagesUnrest: 4,
    unpaidLogEvery: 3,           // ค้างค่าจ้างต่อเนื่อง แจ้งใน log ทุกกี่วัน (วันแรกแจ้งเสมอ)
  },

  // ---------- ตลาดกลาง (คำสั่ง market / marketQuote) ----------
  // ราคาจริงต่อหน่วย: ซื้อ = base × (1 + buyFee), ขาย = base × (1 - sellFee) → ซื้อแล้วขายคืนขาดทุนเสมอ
  // มีร้านค้าตลาดกลาง ≥ 1 หลัง: ค่าธรรมเนียมลด และเพดานต่อวัน × (1 + capPerShop × จำนวนร้าน สูงสุด maxShops)
  market: {
    resources: ['food', 'wood', 'stone', 'herbs'], // ทองซื้อขายเองไม่ได้
    basePrice: { food: 0.5, wood: 0.5, stone: 0.8, herbs: 1.2 },
    buyFee: 0.5,
    sellFee: 0.4,
    shopBuyFee: 0.3,
    shopSellFee: 0.25,
    // เพดานหน่วยต่อวันต่ออาณาจักร (กันปั๊มทอง/เงินเฟ้อ) รีเซ็ตเที่ยงคืน
    dailyBuy: { food: 60, wood: 40, stone: 30, herbs: 15 },
    dailySell: { food: 60, wood: 60, stone: 40, herbs: 20 },
    capPerShop: 0.5,
    maxShops: 2,
    // มีพันธมิตร (gameState.pacts type alliance §21) ≥ 1 เมือง → ค่าธรรมเนียมตลาด × (1 − ค่านี้) ไม่ซ้อนตามจำนวนพันธมิตร
    //   เช่น ซื้อ 50% → 40%, มีร้านค้า 30% → 24% | ผลทางเศรษฐกิจอีกอย่างของพันธมิตรคือเกณฑ์ค้าขายระหว่างกันลด (diplomacy.pact.alliance.tradeDiscount ของผู้ช้วย6)
    allianceFeeCut: 0.2,
    maxAmount: 500,               // จำนวนต่อคำสั่งสูงสุด
  },

  // ---------- เหตุการณ์สุ่ม ----------
  // ช่วงตัวเลข [min, max] สุ่มแบบจำนวนเต็ม | seasons ไม่ระบุ = ทุกฤดู | requires = ต้องมีอาคารนี้
  events: {
    dailyChance: 0.5,            // โอกาสเกิดเหตุการณ์ต่อวันต่อเมือง (กระจายเป็นรายชั่วโมง 07:00–18:59)
    activeHours: [7, 18],
    defs: {
      merchant:       { weight: 3, seasons: ['spring', 'summer', 'autumn'], food: [12, 22] },
      gold_vein:      { weight: 2, gold: [8, 15], requires: 'quarry' },
      lost_purse:     { weight: 1, gold: [4, 8] },
      storm:          { weight: 2, seasons: ['spring', 'summer', 'autumn'], wood: [8, 16] },
      drought:        { weight: 2, seasons: ['summer'], foodMult: 0.7, days: 2, requires: 'farm' },
      bumper_harvest: { weight: 2, seasons: ['autumn'], foodMult: 1.3, days: 2, requires: 'farm' },
      blizzard:       { weight: 3, seasons: ['winter'], wood: [10, 20], happiness: -4, days: 1 },
      herb_bloom:     { weight: 2, seasons: ['spring'], herbs: [6, 10] },
      lanterns:       { weight: 1, happiness: 5, days: 2, minHappiness: 50 },
      scholar:        { weight: 1, xp: 25, requires: 'school' },
      caravan:        { weight: 2, gold: [8, 14], requires: 'shop' },
      pests:          { weight: 1, seasons: ['spring', 'summer'], food: [8, 15], requires: 'farm' },
    },
    // จลาจลเมื่อความไม่สงบสูง (เช็กทุกเที่ยงคืน)
    riot: { unrestFrom: 70, chancePerDay: 0.25, goldLoss: 0.15, foodLoss: 0.05, happiness: -6, days: 2, unrestRelief: -8 },
  },

  // ---------- สถิติ ----------
  history: {
    maxDays: 400,
  },
};
