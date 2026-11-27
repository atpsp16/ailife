// ผู้ดูแล: ผู้ช่วย3 — ค่าปรับสมดุลประชากร/สุขภาพ (การเกิด ย้ายเข้า-ออก ป่วย เสียชีวิต อายุทำงาน)
// โอกาส (chance) เป็นค่าต่อวันในเกม เว้นแต่ระบุ
const ADULT_AGE = 15; // ต่ำกว่านี้เป็นเด็ก: ไม่ทำงาน ไม่นับเป็นกำลังรบ

export const SOCIETY = {
  workingAge: ADULT_AGE, // ระบบเศรษฐกิจอ่านค่านี้ (canWork)
  age: {
    daysPerYear: 2, // 1 ปีของชาวเมือง = 2 วันในเกม
    adultAge: ADULT_AGE,
    elderAge: 60, // ตั้งแต่อายุนี้มีโอกาสเสียชีวิตตามธรรมชาติ
    elderDeathChance: 0.015,
    elderDeathChancePerYear: 0.004, // เพิ่มต่อปีที่เกิน elderAge
  },

  births: {
    minAdults: 2,
    minHappiness: 55,
    minFoodDays: 3, // อาหารในคลังพอกินกี่วัน
    baseChance: 0.12,
    perFreeBed: 0.03,
    perHappiness: 0.004, // ต่อแต้มความสุขที่เกิน minHappiness
    maxChance: 0.45,
    maxPerDay: 2,
  },

  immigration: {
    minHappiness: 65,
    minFoodDays: 4,
    chance: 0.3,
    ageMin: 18,
    ageMax: 32,
  },

  emigration: {
    belowHappiness: 25,
    starvingDays: 3, // อดอาหารติดกันกี่วันถึงเริ่มมีคนย้ายออก
    chance: 0.5,
    maxPerDay: 2,
  },

  invite: { foodCost: 10 }, // เชิญผู้อพยพ: ต้องมีอาหารเท่ากับที่จ่าย (แก้เงื่อนไขเดิมที่ต้องมี 15 แต่จ่าย 10)
  festival: { foodCost: 20, goldCost: 5, minAdded: 1, maxAdded: 3, happiness: 8, effectDays: 3 },

  health: {
    max: 100,
    regenPerDay: 6, // ได้กิน มีบ้าน ไม่ป่วย
    homelessRegenPerDay: 2,
    hungerDamage: 20, // ต่อวัน ตอนขาดอาหารเต็มที่ (ลดตามสัดส่วนที่ขาด)
    coldDamage: 8, // ต่อวัน ตอนขาดฟืนเต็มที่ในฤดูหนาว
    hardshipVariance: 0.25, // ความเสียหายจากหิว/หนาวสุ่ม ±25% ต่อคนต่อวัน
    sickDamagePerDay: 7,
    untreatedSickExtraDamage: 3, // ป่วยเกิน maxDays แล้วยังไม่หาย
  },

  sickness: {
    base: 0.018,
    winter: 0.03,
    homeless: 0.035,
    crowded: 0.015, // pop > beds
    hungry: 0.04,
    child: 0.01,
    elder: 0.02,
    careMult: 0.5, // มีโรงพยาบาลหรือสวนสมุนไพร
    minDays: 2,
    maxDays: 5,
    herbCostPerPerson: 2,
    autoTreat: true, // ใช้สมุนไพรในคลังรักษาอัตโนมัติวันละครั้ง
    hospitalCureChance: 0.5, // โรงพยาบาลรักษาหายได้แม้ไม่มีสมุนไพร
    naturalRecoveryChance: 0.25, // ต่อวันหลังป่วยครบ minDays (หายเองได้)
  },
};
