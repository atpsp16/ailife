// ผู้ดูแล: ผู้ช้วย6 — ค่าปรับสมดุลสมอง AI (รอบคิด น้ำหนักความต้องการ ความสุ่ม บุคลิก)
// utility ของแต่ละทางเลือก = Σ(ความต้องการ × ผลที่ช่วยได้ × needWeights ของบุคลิก) × actionBias ของบุคลิก
//                          + สุ่มเล็กน้อย + โบนัสทำตามแผนเดิม − โทษทำซ้ำ
// ความต้องการ (need) ทุกตัวอยู่ในช่วง 0..1
export const AI = {
  think: {
    jitterMinutes: 90, // สุ่มเลื่อนรอบคิดถัดไป ± ค่านี้
    firstDelayMinutes: 60, // หลังโลกใหม่/โหลดเซฟ เมืองแรกคิดหลังจากนี้ แล้วเมืองถัดไปเว้นช่วงกันเท่าๆ กัน
    maxActionsPerThink: 2, // คำสั่งหลัก (ไม่นับภาษี/ปันส่วน/แรงงาน) ต่อรอบคิด
    minUtility: 0.12, // ต่ำกว่านี้ไม่ทำ (เก็บทรัพยากรไว้ก่อน)
    noise: 0.05,
    commitmentBonus: 0.12, // ทางเลือกที่ตรงกับแผนเดิม (เช่น กำลังเก็บของสร้างอาคาร) ได้เพิ่ม
    repeatPenalty: 0.2, // ต่อครั้งที่ทำสิ่งเดียวกันในช่วง repeatWindowDays
    repeatWindowDays: 1,
    saveRatio: 1.4, // ทางเลือกที่ยังจ่ายไม่ไหวแต่ดีกว่าทางที่ทำได้ ≥ เท่านี้ → เก็บทรัพยากรรอ
    urgentNeed: 0.8, // ความต้องการเพื่อความอยู่รอด (อาหาร/สุขภาพ) เกินนี้ ห้ามเก็บของรอสิ่งที่ไม่ช่วยเรื่องนั้น
    planDays: 2, // แผนเก็บทรัพยากรหมดอายุหลังจากนี้
    recentSize: 12, // จำการกระทำล่าสุด (ai.memory.recent)
    landBlockedDays: 1, // สร้างไม่ได้เพราะไม่มีที่ → ความต้องการที่ดินสูงขึ้นช่วงนี้
    topicInfluence: 0.3, // หัวข้อที่ผู้เล่นโยนมา: utility ของทางเลือกที่เกี่ยวข้อง × (1 ± ค่านี้ × sentiment) นาน 1 วัน
    topicDays: 1,
  },

  chat: {
    announceChance: 0.3, // โอกาสประกาศสิ่งที่ทำ (สร้าง/วิจัย/เทศกาล) ในแชท ต่อรอบคิด (การทูตพูดเสมอ)
    ambientChance: 0.2, // รอบคิดที่ไม่ได้พูดอะไร มีโอกาสคุยเล่นตามสถานการณ์
    replyWindow: 6, // ตอบข้อความของเมืองอื่นที่อยู่ในแชทล่าสุดกี่ข้อความ
  },

  // แชทผู้เล่น (คำสั่ง say — ENGINE §17) | server จำกัด say อีกชั้นต่อการเชื่อมต่อ
  playerChat: {
    maxLength: 200,
    cooldownMinutes: 10, // นาทีเกมต่ออาณาจักรระหว่างข้อความ
    maxPendingReplies: 3, // เมือง AI จำข้อความผู้เล่นที่รอตอบได้เท่านี้ (เก่ากว่านั้นทิ้ง)
    relationCooldownDays: 1, // คำพูดมีผลกับความสัมพันธ์ได้ครั้งเดียวต่อคู่ต่อช่วงนี้ (กันปั่น)
    // ผลต่อความสัมพันธ์ตามเจตนา (classifyPlayerText ของผู้ช่วย2) — ไม่อยู่ในตาราง = 0
    relation: { greet: 0.5, praise: 1, thank: 1, ally: 1, peace: 1, gift: 0.5, warn: -1, insult: -2, condemn: -2, threaten: -3 },
  },

  // โหมดที่ปรึกษา (docs/ENGINE.md §19): เมืองผู้เล่น AI ทำงานจุกจิกเอง ส่วนเรื่องใหญ่เสนอเป็นคำแนะนำ (ai.memory.advice)
  advisor: {
    maxAdvice: 3, // คำแนะนำค้างได้พร้อมกัน
    expireHours: 48, // ชั่วโมงเกมก่อนคำแนะนำหมดอายุ (ความเร็ว 1 ≈ 3 นาทีจริง)
    rejectDays: 2, // ไม่รับ → ไม่เสนอเรื่องเดิม (key เดิม) อีกช่วงนี้
    policyUtility: 0.3, // คะแนนของคำแนะนำภาษี/ปันส่วน (เทียบกับทางเลือกหลัก)
    policySlots: 1, // กันที่ในรายการให้คำแนะนำภาษี/ปันส่วนอย่างน้อยเท่านี้ (ถ้ามี)
    toastGapHours: 6, // แจ้ง "💡 ที่ปรึกษา" ได้ไม่ถี่กว่านี้ต่อเมือง (คำแนะนำใหม่ระหว่างนั้นเข้าบันทึกเมืองอย่างเดียว)
    reasonCount: 2, // เหตุผลที่ใส่ในคำแนะนำ
    // ยังจ่ายไม่ไหวแต่สำคัญ: เสนอได้ไม่เกิน maxWaiting เรื่อง (ปุ่มรับปิดไว้ บอกว่าขาดอะไรและอีกราวกี่ชั่วโมงจะพอจากยอด 24 ชม.)
    maxWaiting: 1,
    maxWaitHours: 24, // คาดว่าต้องรอนานกว่านี้ (หรือของชนิดนั้นไม่เพิ่มขึ้นเลย) → ยังไม่เสนอ
    // ปันส่วนของเมืองผู้เล่น (ไม่ยึดปันส่วนที่บุคลิกชอบ): อาหารพอ ≥ rationUpFoodDays วัน → เสนอ ปกติ | < rationDownFoodDays → เสนอลด
    rationUpFoodDays: 5,
    rationUpMaxFoodNeed: 0.5, // ความต้องการอาหารต้องต่ำกว่านี้ (เช่น ไม่ใช่ช่วงตุนก่อนหนาว)
    rationDownFoodDays: 2.5, // ต่ำกว่า needs.foodDaysCritical = ลดเองทันที (งานจุกจิก)
    // ภารกิจของเมืองผู้เล่น (kingdom.quest.active + ข้อรอเวลา) → เรื่องที่ตรงกับภารกิจได้ utility + questBonus และขึ้นเหตุผล ช่วยทำภารกิจ…
    // ค่า = key ของทางเลือก (ลงท้าย ':' = ขึ้นต้นด้วย) | 'build:<ชนิด>' ที่ทางเลือกปกติไม่มี จะสร้างทางเลือกให้ (questBuildOption)
    questBonus: 0.35,
    questTimedShare: 0.5, // ภารกิจรอเวลา (นับคู่ขนานกับข้อหลัก) ได้น้ำหนักเพิ่มแค่สัดส่วนนี้
    questGiftAmount: 10, // ของขวัญของภารกิจเพื่อนบ้าน (ทางเลือกที่สร้างให้เมื่อไม่มีของขวัญ/ค้าขายปกติ)
    buyFoodMinNeed: 0.7, // เสนอซื้ออาหารจากตลาดเมื่อความต้องการอาหารถึงนี้ (ทองต้นเกมของผู้เล่นมีน้อย; ตลาดปกติเริ่ม 0.45) | วิกฤต (urgentNeed) ซื้อเอง
    questSlots: 1, // กันที่ในรายการให้เรื่องที่ตรงกับภารกิจอย่างน้อยเท่านี้ (ถ้ามีเรื่องที่ทำได้/รอไม่นาน)
    quests: {
      first_house: ['build:house'],
      food_source: ['build:farm', 'build:fishing_dock'],
      well_fed: ['policy:ration'],
      growing_town: ['inviteImmigrant', 'holdFestival', 'build:house', 'upgrade:house'],
      first_research: ['research:'],
      first_professional: ['assignProfession:'],
      stone_house: ['upgrade:house'],
      market: ['market:'],
      neighbor: ['gift:', 'trade:'],
      expand_land: ['claimLand', 'buyLand:'],
      hunter: ['build:guild_hall', 'recruitGuild'],
      warehouse: ['build:warehouse'],
      town_20: ['inviteImmigrant', 'holdFestival', 'build:house', 'upgrade:house'],
      three_techs: ['research:'],
      skilled_worker: ['assignProfession:'],
      brick_house: ['upgrade:house'],
      winter_stock: ['build:farm', 'build:fishing_dock', 'market:buy:food'],
      happy_day: ['holdFestival', 'policy:ration', 'policy:tax', 'build:house', 'upgrade:house'], // เทศกาลต้องมีเตียงว่าง → บ้านด้วย
      town_30: ['inviteImmigrant', 'holdFestival', 'build:house', 'upgrade:house'],
      first_winter: ['build:farm', 'build:fishing_dock', 'market:buy:food', 'build:warehouse'],
      five_techs: ['research:'],
      second_warehouse: ['build:warehouse'],
      skilled_3: ['assignProfession:'],
      mansion: ['research:masonry', 'upgrade:house'],
      town_45: ['inviteImmigrant', 'holdFestival', 'build:house', 'upgrade:house'],
      town_60: ['inviteImmigrant', 'holdFestival', 'build:house', 'upgrade:house'],
      guild_lv3: ['recruitGuild', 'build:guild_hall'],
    },
  },

  // คำสั่งที่ผู้เล่นกด (aiThink / aiChat) กันกดรัว
  commands: {
    thinkCooldownMinutes: 60,
    chatCooldownMinutes: 60,
    topicMaxLength: 200,
  },

  // เกณฑ์ที่ใช้คำนวณความต้องการ
  needs: {
    foodDaysComfort: 10, // อาหารพอกิน ≥ 10 วัน = ไม่ต้องห่วง
    foodDaysCritical: 2,
    foodBufferDays: 2, // คลังอาหารสำรองน้อยกว่ากี่วัน (ของที่มี ÷ ที่กินต่อวัน) ถือว่าเสี่ยงแม้อัตราสุทธิเป็นบวก
    foodBufferNeed: 0.7, // ความต้องการอาหารตอนคลังว่างเปล่า (ลดลงตามสำรองที่มี)
    foodPerPerson: { frugal: 1, normal: 1.5, generous: 2 }, // ใช้เมื่อเศรษฐกิจไม่บอกอัตรากิน
    winterLeadDays: 3, // ใกล้ฤดูหนาวภายในกี่วันให้เริ่มตุนอาหาร/ไม้
    winterFoodBoost: 0.3,
    freeBedsComfort: 4,
    minPopulation: 6, // คนน้อยกว่านี้ = เมืองใกล้ร้าง ต้องรีบเชิญคนเข้า
    freeSlotsComfort: 14,
    freeSlotsCritical: 3,
    storageHigh: 0.85, // ทรัพยากรใดเกินสัดส่วนนี้ของความจุ = ควรขยายคลัง/ใช้/ขาย
    comfort: { wood: 80, stone: 60, gold: 60, herbs: 20 }, // คงคลังที่ถือว่าพอ
    herbsPerSick: 2,
    unrestHigh: 50,
    happinessLow: 50, // ต่ำกว่านี้ถือว่าไม่มีความสุข (คนเกิด/ย้ายเข้าต้องการความสุขสูงกว่านี้)
    monsterRadius: 10, // มอนสเตอร์ในระยะนี้จากศาลากลางนับเป็นภัย
    monstersDanger: 4,
    militaryMargin: 1.3, // บุคลิกก้าวร้าวอยากมีกำลัง ≥ กำลังตั้งรับของเพื่อนบ้าน × ค่านี้
    threatRelation: -30, // เพื่อนบ้านที่ความสัมพันธ์ต่ำกว่านี้นับเป็นภัย
    diplomacyTarget: 30, // อยากให้ความสัมพันธ์กับเพื่อนบ้านอย่างน้อยเท่านี้
    researchBase: 0.3,
    educationVillagerShare: 0.6, // ชาวบ้านทั่วไปเกินสัดส่วนนี้ของผู้ใหญ่ = ควรฝึกอาชีพ
    minGatherers: 3, // เหลือชาวบ้านทั่วไปไว้เก็บของอย่างน้อยเท่านี้
  },

  // รูปร่างของความต้องการบางด้าน (ดู game/ai/needs.js)
  shape: {
    homelessBase: 0.5, // มีคนไร้บ้าน: ความต้องการที่อยู่ = base + perHomeless × จำนวนคน
    perHomeless: 0.1,
    fullBeds: 0.55, // เตียงเต็มพอดี (คูณ 1 - ความต้องการอาหาร)
    lowBeds: 0.35, // เตียงว่างน้อยกว่า freeBedsComfort
    freeBedsPerPop: 0.08, // เตียงว่างที่ "พอ" = max(needs.freeBedsComfort, ประชากร × ค่านี้)
    housingCrowdFloor: 0.4, // ความแออัดลดความต้องการที่อยู่ได้ถึงเหลือสัดส่วนนี้ (การเพิ่มคนยังหยุดที่ crowdingSoftRange)
    housingFoodDamping: 1, // ความต้องการอาหาร × ค่านี้ กดความต้องการบ้าน (1 = กดเต็ม)
    growthBedsScale: 6, // เตียงว่างเท่านี้ = อยากเพิ่มคนเต็มที่
    minPopGrowth: 0.9, // เมืองใกล้ร้างอยากเพิ่มคนอย่างน้อยเท่านี้
    smallTownPop: 30, // เมืองที่คนน้อยกว่านี้ = เมืองเล็ก (ต้นเกม) ความต้องการบ้านเพิ่มตามความเล็ก
    smallTownHousing: 1, // ความต้องการที่อยู่ × (1 + ค่านี้ × (1 - ประชากร/smallTownPop))
    stalledGrowth: 0.6, // มีเตียงว่างแต่ความสุขต่ำกว่าเกณฑ์ที่คนจะเกิดเอง → อยากเชิญคนเข้าอย่างน้อยเท่านี้
    educationFullAdults: 10, // ผู้ใหญ่เท่านี้ขึ้นไปจึงอยากฝึกอาชีพ/สร้างโรงเรียนเต็มที่
    sickBase: 0.3, // มีคนป่วย: base + perSickShare × สัดส่วนคนป่วย
    perSickShare: 2,
    herbsIdleWeight: 0.6, // ไม่มีคนป่วย ความต้องการสมุนไพรคูณค่านี้
    stoneWeight: 0.8,
    stabilityUnrestFrom: 15, // unrest เกินนี้เริ่มนับ (หารด้วย stabilityUnrestRange)
    stabilityUnrestRange: 60,
    stabilityHappyMargin: 10, // ความสุขต่ำกว่า happinessLow + ค่านี้เริ่มนับ (หารด้วย stabilityHappyRange)
    stabilityHappyRange: 40,
    minAdultsForEducation: 4,
    landBlocked: 0.8, // สร้างไม่ได้เพราะไม่มีที่ → ความต้องการที่ดินอย่างน้อยเท่านี้
    unpaidWagesGoldNeed: 0.85, // จ่ายค่าจ้างมืออาชีพไม่ครบเมื่อคืน → ความต้องการทองอย่างน้อยเท่านี้
    crowdingSoftRange: 80, // เกินเกณฑ์ความแออัด (economy.crowding.from) กี่คนจึงหมดความอยากเพิ่มประชากร/สร้างบ้านขยายเมือง (25+80 ≈ 105 คน)
    growthUnrestFrom: 15, // ความไม่สงบเกินนี้ อยากโตน้อยลง (หมดที่ growthUnrestFrom + growthUnrestRange)
    growthUnrestRange: 35,
    policePerPop: 35, // สถานีตำรวจที่ "พอ" = 1 + floor(ประชากร ÷ ค่านี้)
    hospitalPerPop: 60, // โรงพยาบาลที่ "พอ" = 1 + floor(ประชากร ÷ ค่านี้)
    expansionSlotsMult: 6, // ความอยากขยายตามบุคลิกหายไปเมื่อที่ว่าง ≥ freeSlotsComfort × ค่านี้
    // ลัทธิทหาร (personality.militarism เช่น จักรวรรดิ): เมืองตั้งตัวได้แล้วจึงเริ่มสะสมกองทัพ
    armsFromPop: 20, // คนเท่านี้เริ่มสะสมกองทัพ (ก่อนหน้านี้โตก่อน)
    armsRampPop: 20, // แล้วจริงจังเต็มที่เมื่อคนเพิ่มอีกเท่านี้
    armsWinTarget: 0.85, // สะสมกองทัพจนโอกาสชนะเป้าหมายที่ง่ายที่สุดถึงค่านี้ (สูงกว่าเกณฑ์บุก opportunistWinChance)
    armsWinRange: 0.5, // ความต้องการกองทัพ = militarism × (armsWinTarget − โอกาสชนะ) ÷ ค่านี้
    armsGuildPerPop: 20, // กิลด์ที่ "พอ" = 1 + floor(ประชากร ÷ ค่านี้) (ปกติ 1 หลัง)
    armsPolicePerPop: 15, // สถานีตำรวจที่ "พอ" = 1 + floor(ประชากร ÷ ค่านี้) (ปกติ policePerPop)
  },

  // ผลที่ทางเลือกแต่ละแบบช่วย (contrib) ที่ไม่ได้มาจากตัวเลขของอาคาร
  contrib: {
    herbsHealth: 0.3, // สมุนไพรที่ผลิตช่วยด้านสุขภาพด้วย (ต่อหน่วยอ้างอิง)
    shopGold: 0.2, // ร้านค้าขยายคลังทอง
    comfortStability: 1 / 40, // ความสบายของบ้าน 1 แต้ม
    // อัปเกรดบ้านในที่เดิม (ENGINE §18)
    upgradeLand: 0.5, // ไม่ใช้ช่องว่าง → ช่วยเรื่องที่ดิน (× ความต้องการที่ดิน: ที่ว่างน้อย = อัปเกรดคุ้มกว่าสร้างใหม่)
    upgradeRichBase: 0.3, // ทองเหลือ (เกิน market.goldRichFill ถึงเต็มคลัง) → คะแนนพื้นฐานสูงสุดเท่านี้ (ทางใช้ทอง)
    upgradeSpareBeds: 2, // เตียงว่าง ≥ เท่านี้ × เตียงว่างที่พอ (shape.freeBedsPerPop) → เลิกให้คะแนนส่วนที่ดิน/ทองเหลือของการอัปเกรด
    upgradeVariants: 3, // ลองบ้านระดับต่ำสุดได้กี่หลังต่อรอบ (หลังแรกทำไม่ได้ → หลังถัดไป)
    school: { education: 1, research: 0.2 },
    guild_hall: { safety: 1, military: 0.5 },
    police_station: { safety: 0.7, military: 0.6 },
    hospital: { health: 0.6 },
    inviteImmigrant: { growth: 0.6 },
    holdFestival: { growth: 0.8, stability: 0.5 },
    healSick: { health: 1 },
    claimLand: { land: 1 },
    buyLand: { land: 0.9 },
    researchBase: 0.6,
    trainingEducation: 0.6,
    recruitGuild: { safety: 0.6, military: 0.8 },
    giftDiplomacy: 1.2, // × ช่องว่างความสัมพันธ์จากเป้า
    tradeWant: 0.7,
    tradeTrade: 0.6,
    warLand: 0.8, // × โอกาสชนะ
    warRevenge: 0.6, // ถูกบุกมาก่อน
    warSafety: 0.2,
    warFoodLimit: 0.6, // ความต้องการอาหารเกินนี้ไม่คิดเรื่องรบ
    tradeWantMin: 0.35, // ขาดของเกินนี้จึงคิดซื้อ
    tradeSpareMax: 0.2, // ความต้องการของที่จะเอาไปแลกต้องต่ำกว่านี้ (ยามปกติ)
    crisisSpareGap: 0.3, // ยามวิกฤต ของที่เอาไปแลกต้องต้องการน้อยกว่าของที่ขาดอย่างน้อยเท่านี้
    giftMinSurplus: 5,
    opportunistAggression: 0.6, // บุคลิกก้าวร้าวเกินนี้บุกเพื่อแย่งที่ได้แม้ไม่เป็นศัตรู
    opportunistLand: 0.4,
    opportunistRelation: 20,
    opportunistWinChance: 0.75, // บุคลิกก้าวร้าวบุกได้แม้ไม่ขาดที่ดิน ถ้าโอกาสชนะสูงขนาดนี้
    warAmbition: 0.5, // ลัทธิทหาร: คะแนนพื้นฐานของการบุก (× militarism) เมื่อผ่านเกณฑ์โอกาสชนะ — กองทัพที่สะสมไว้มีไว้ใช้
    warDemandGold: 0.4, // ประกาศสงครามพร้อมคำขาด: ช่วยเรื่องทองด้วย (อีกฝ่ายอาจยอมจ่าย)
    warSameTargetDays: 14, // ลัทธิทหารไม่บุกเมืองเดิมซ้ำภายในกี่วัน (นานกว่าพักรบ) กระจายสงคราม ไม่รุมเมืองเดียวจนล่ม
    // มอนสเตอร์ขโมยอาหารในคลัง (perception.raidLoss) → กิลด์/ตำรวจ/รับนักผจญภัย ช่วยเรื่องอาหารด้วย (× ยอดที่ถูกขโมย ÷ อาหารที่กินต่อวัน สูงสุด 1)
    // ทำให้เก็บของรอสร้างได้แม้อาหารวิกฤต (ไม่งั้นเน้นหาอาหารตลอด ไม้ไม่พอสร้างตำรวจ มอนก็ขโมยต่อ)
    raidDefenseFood: 0.8,
    warPathBase: 0.35, // ลัทธิทหารยังไม่ติดชายแดนใคร: คะแนนพื้นฐานของการผนวกที่ว่างเข้าหาเพื่อนบ้าน (× militarism)
    peaceAggressionMax: 0.5,
  },

  // ค่าอ้างอิงแปลงผลของอาคารเป็น "ช่วยได้เท่าไร" (ผลิต/วัน ÷ ค่านี้ สูงสุด 1.2)
  reference: {
    yield: { food: 12, wood: 12, stone: 8, gold: 6, herbs: 4 },
    beds: 4,
    storage: 250,
    unrest: 6,
    happiness: 3,
    maxContribution: 1.2,
    costWeight: 0.35, // ทางเลือกที่ใช้ทรัพยากรมากเมื่อเทียบกับคลัง ถูกหักสูงสุดเท่านี้
  },

  policy: {
    taxStep: 3, // ไม่ปรับภาษีถ้าต่างจากเป้าน้อยกว่านี้
    cooldownDays: 2, // ปรับภาษี/ปันส่วนได้ไม่ถี่กว่านี้
    revertDays: 4, // ห้ามกลับไปค่าก่อนหน้าภายในช่วงนี้ (กันกลับไปกลับมา)
    goldNeedTax: 3, // ทองขาดมาก → ภาษีเป้าหมาย + ค่านี้ (เฉพาะเมื่อความสุข ≥ raiseTaxMinHappiness และคนไม่น้อยเกิน)
    raiseTaxMinHappiness: 55,
    richGoldFill: 0.8, // ทองเกินสัดส่วนนี้ของคลัง → ลดภาษีเป้าหมาย (ไม่ต้องเก็บเพิ่ม คืนความสุขให้ประชาชน)
    richTax: -4,
    richTaxFull: -8, // ลดภาษีมากสุดเมื่อทองเต็มคลัง (ไล่จาก richTax ที่ richGoldFill; ไม่ต่ำกว่า tax.min ของบุคลิก)
    unhappyTax: -5, // ความสุขต่ำ → ภาษีเป้าหมาย + ค่านี้
    unrestTax: -3,
    happyTax: 2, // ความสุขสูงมาก (≥ 80) → ขึ้นภาษีได้เล็กน้อย
    rationUpFoodDays: 14, // อาหารพอเกินนี้ → เพิ่มปันส่วนได้
    rationDownFoodDays: 5, // อาหารพอน้อยกว่านี้ → ลดปันส่วน
    focusHoldDays: 2, // เปลี่ยนจุดเน้นแรงงานได้ไม่ถี่กว่านี้
    focusThreshold: 0.45, // ความต้องการทรัพยากรเกินนี้จึงเน้นแรงงานไปทางนั้น
    focusMargin: 0.2, // ต้องเกินจุดเน้นเดิมเท่านี้จึงเปลี่ยน
    raidPlanMinFoodDays: 1, // มอนขโมยอาหาร + กำลังเก็บของสร้างกิลด์/ตำรวจ: อาหารพอกิน ≥ เท่านี้ยังเก็บของที่ขาดต่อ (ไม่สลับไปเน้นอาหาร)
    focusEmergency: 0.7, // ความต้องการอาหารเกินนี้ → เน้นหาอาหารทันที (ชนะแผนเก็บของ)
    huntOn: 0.5, // ความต้องการความปลอดภัยเกินนี้ → เปิดล่ามอน
    huntOff: 0.15, // ต่ำกว่านี้ → ปิด
    huntHoldDays: 2,
  },

  diplomacy: {
    giftAmount: 20,
    tradeAmount: 20,
    tradeOfferSteps: [1, 1.15, 1.3], // ลองยื่นข้อเสนอที่ใจกว้างขึ้นทีละขั้นจนกว่าอีกฝ่ายจะยอม
    surplusFill: 0.6, // ทรัพยากรเกินสัดส่วนนี้ของคลังถือว่าเหลือ ให้/ขายได้
    helpFoodDays: 3, // เพื่อนบ้านที่อาหารพอน้อยกว่านี้วัน = ควรช่วย
    helpUtility: 0.5, // utility พื้นฐานของการช่วยเพื่อนบ้านที่อดอยาก (คูณ generosity) ไม่ขึ้นกับความต้องการด้านการทูต
    crisisSpareShare: 0.5, // ตอนขาดหนัก ยอมเอาของที่จำเป็นน้อยกว่าไปแลกได้ถึงสัดส่วนนี้ของคงคลัง
    warRelation: -25, // ความสัมพันธ์ต่ำกว่านี้จึงคิดเรื่องบุก (บุคลิกก้าวร้าวมีโบนัส)
    grudgeDays: 10, // จำว่าถูกบุกนานเท่านี้ (เพื่อแก้แค้น/สหพันธรัฐตอบโต้)
    peaceRelation: -20, // ต่ำกว่านี้และไม่อยากรบ → ส่งของขวัญขอคืนดี
  },

  // สงครามประกาศก่อน (ENGINE §21) — การตัดสินใจของ AI ระหว่างนับถอยหลัง (game/ai/war.js) ทุกชั่วโมงเกม
  war: {
    prepWin: 0.7, // ช่วงนับถอยหลัง: เร่งกองทัพ/ป้องกันจนโอกาสชนะของฝั่งเราถึงนี้
    prepRange: 0.5, // ความต้องการ = prepNeed × (prepWin − โอกาสชนะ) ÷ ค่านี้
    prepNeed: 0.9,
    askAllyWin: 0.4, // ฝ่ายรับขอพันธมิตรช่วยเมื่อโอกาสที่ฝ่ายบุกชนะถึงนี้
    maxAllyAsks: 2, // ขอได้กี่เมืองต่อสงคราม (ชั่วโมงละเมือง)
    cancelMargin: 0.2, // ฝ่ายบุกเลิกสงครามเมื่อโอกาสชนะต่ำกว่า min(minWinChance ของบุคลิก, โอกาสตอนประกาศ) − ค่านี้ (อีกฝ่ายได้พันธมิตร/เตรียมทัน)
    cancelMinHours: 6, // และประกาศมาแล้วอย่างน้อยเท่านี้ (ไม่ให้เห็นประกาศแล้วยกเลิกทันที)
    peaceOfferWin: 0.6, // ฝ่ายรับที่ไม่มีคำขาดให้จ่าย ยื่นขอสงบศึกด้วยทองเมื่อโอกาสที่ฝ่ายบุกชนะถึงนี้
    peaceGoldShare: 0.8, // × คำขาดที่แนะนำ (และไม่เกินครึ่งของทองที่มี)
  },

  // ข้อเสนอเหตุการณ์ที่ AI ยื่นเอง (§21) ผ่านคำสั่ง propose — ทางเลือกในรอบคิดปกติ
  events: {
    helpFoodNeed: 0.75, // ความต้องการอาหารถึงนี้ → ขอความช่วยเหลือจากเพื่อนบ้านที่มีอาหารเหลือ
    helpDays: 3, // ขออาหารพอกินกี่วัน
    helpContrib: 0.8,
    helpCooldownDays: 2,
    allianceRelation: 50, // สนิทถึงนี้ → ชวนเป็นพันธมิตร (มีศัตรูร่วม: ลดเกณฑ์ลง balance.diplomacy.alliance.commonEnemyBonus)
    allianceContrib: { safety: 0.5, diplomacy: 0.6 },
    allianceBase: 0.12, // × 2 เมื่อมีศัตรูร่วม
    allianceCooldownDays: 5,
    peaceGrudge: 35, // เมืองนั้นแค้นเราถึงนี้ และเป็นภัย/เราไม่อยากรบ → จ่ายทองขอคืนดี
    peaceThreat: 0.4,
    peaceGoldShare: 0.5, // ไม่จ่ายเกินสัดส่วนนี้ของทองที่มี
    peaceContrib: { safety: 0.6, diplomacy: 0.8 },
    peaceCooldownDays: 4,
  },

  // ทางชนะ (§21): AI ไล่ทางตามบุคลิก (personality.victoryKind) + รวมหัวสกัดเมืองที่ใกล้ชนะ
  // share 0..1 = ใกล้ชนะแค่ไหน (ความคืบหน้าครึ่งหนึ่ง + วันติดกันครึ่งหนึ่ง — victoryLeader ของผู้ช่วย2)
  victory: {
    pushFrom: 0.2, // ทางของบุคลิกคืบหน้าถึงนี้ → ทางเลือกที่ตรงทาง (tags) ได้ utility × (1 + pushBonus × share)
    // batch 28×5 × 5 seed (normal, 90 วัน): 0.6 → AI ชนะครบ 5/5 วันที่ 78–85 (เร็วกว่าเป้า 90–120) | 0.3 → 3/5 วันที่ 82–86
    pushBonus: 0.3,
    tags: {
      economy: ['gold', 'housing', 'trade'],
      culture: ['research', 'education', 'festival'],
      peace: ['peace', 'growth'],
      empire: ['land', 'war'],
    },
    peaceWarDamp: 0.4, // ทางสันติภาพคืบหน้า → utility ของการประกาศสงคราม × (1 − ค่านี้ × share) (สงครามทำให้ทางนี้พัง)
    blockFrom: 0.55, // เมืองอื่นใกล้ชนะถึงนี้ = ผู้นำ → เป็นศัตรูร่วม (ชวนกันเป็นพันธมิตร) บุกได้แม้ไม่เป็นศัตรู ชวนเมืองอื่นมารุม
    blockTradeFrom: 0.65, // ถึงนี้ → เมือง AI ไม่ค้าขาย/ไม่ขายที่/ไม่ช่วยเมืองนั้น (reasonKey 'leader')
    blockWar: 0.5, // คะแนนพื้นฐานของการประกาศสงครามกับผู้นำ × share
    nearChatFrom: 0.6, // ผู้นำใกล้ชนะถึงนี้ → คุยเตือนกันในแชท (near_victory)
  },

  // ระดับความยาก (gameState.aiDifficulty — ENGINE §21) ปรับเฉพาะเมือง AI คู่แข่ง (ai.mode auto) ไม่ใช่ที่ปรึกษาของผู้เล่น
  //   intervalMult คูณช่วงรอบคิด | extraActions เพิ่ม/ลดคำสั่งต่อรอบ | noiseMult คูณความสุ่มของการให้คะแนน (พลาดง่ายขึ้น)
  //   minWinShift เลื่อนโอกาสชนะขั้นต่ำก่อนบุก | aggressionMult คูณ utility ของการประกาศสงคราม
  difficulty: {
    easy: { intervalMult: 1.5, extraActions: -1, noiseMult: 3, minWinShift: 0.1, aggressionMult: 0.7 },
    normal: { intervalMult: 1, extraActions: 0, noiseMult: 1, minWinShift: 0, aggressionMult: 1 },
    hard: { intervalMult: 0.7, extraActions: 1, noiseMult: 0.5, minWinShift: -0.05, aggressionMult: 1.2 },
  },

  // วันที่ต้องรอก่อนทำสิ่งเดิมซ้ำ (key = ชื่อคำสั่ง หรือ ชื่อคำสั่ง:รายละเอียด)
  // ตลาดกลาง (คำสั่ง market ของผู้ช้วย5): ซื้ออาหารยามขาด, ขายของล้นคลัง/ขายเพื่อหาทองให้แผนสำคัญ
  market: {
    buyFoodNeed: 0.45, // ความต้องการอาหารเกินนี้ (≈ อาหารพอกิน ≤ 6 วัน) จึงคิดซื้อจากตลาด
    buyFoodDays: 4, // ซื้อให้พอกินอีกกี่วัน (หักของที่มีแล้ว)
    minLot: 10, // ซื้อ/ขายครั้งละอย่างน้อย
    maxLot: 60, // ครั้งละไม่เกิน
    lotSteps: [1, 0.5], // ถ้าตลาดรับไม่หมด/ทองไม่พอ ลองครึ่งหนึ่ง
    sellKeepFill: 0.7, // ขายของล้นคลังลงมาเหลือสัดส่วนนี้ของความจุ
    sellMaxNeed: 0.2, // ไม่ขายทรัพยากรที่ตัวเองต้องการเกินนี้
    noFlipDays: 3, // ห้ามขายของที่เพิ่งซื้อ (หรือซื้อของที่เพิ่งขาย) ภายในกี่วัน กันปั๊มวน
    foodContrib: 0.6, // ต่ำกว่าการค้ากับเพื่อนบ้าน (tradeWant 0.7 + tradeTrade 0.6) → ถ้ามีคนยอมค้า เลือกค้าก่อน
    urgentFoodContrib: 1.15, // อาหารวิกฤต (ความต้องการ ≥ think.urgentNeed) ต้องได้อาหารทันที — ยังต่ำกว่าการค้าที่มีคนยอม
    sellStorageContrib: 0.8,
    sellGoldContrib: 0.5, // ขายเพื่อหาทองตอนแผนสำคัญขาดทอง
    // ทางใช้ทอง: ทองเหลือ (≥ goldRichFill ของคลัง) และมีแผนก่อสร้าง/วิจัยที่รอไม้/หิน → ซื้อเท่าที่ขาด (+margin)
    goldRichFill: 0.6,
    materialMargin: 0.1,
    materialShare: 0.9, // คะแนน = คะแนนของแผน × ค่านี้ (ไม่ต่ำกว่า materialBase)
    materialBase: 0.4,
  },

  cooldownDays: {
    market: 0.5,
    holdFestival: 3,
    inviteImmigrant: 0.5,
    healSick: 0.5,
    gift: 2,
    trade: 1,
    buyLand: 2,
    claimLand: 1,
    conquer: 4,
    declareWar: 4,
    propose: 2, // ทางเลือกกำหนดเองได้ (events.*CooldownDays)
    research: 0.5,
    assignProfession: 0.5,
    recruitGuild: 1,
    exchangeCrystal: 1,
  },

  // ความต้องการที่การวิจัยแต่ละเทคช่วย (ไม่ระบุ = research)
  techNeeds: {
    agriculture: { food: 0.9 },
    tools: { wood: 0.6, stone: 0.6 },
    masonry: { housing: 0.6, stone: 0.3 },
    granary: { storage: 1 },
    greenhouse: { food: 0.8 },
    herbal_medicine: { herbs: 0.8, health: 0.4 },
    anti_corrupt: { gold: 0.8 },
    weaponry: { safety: 0.8 },
  },

  // เทคที่เสริมผลผลิตของอาคารเฉพาะ: ผลต่อความต้องการคูณ min(1, จำนวนอาคารเหล่านี้ ÷ techBuildingFull)
  // (เช่น เกษตรกรรมขั้นสูงไม่ช่วยถ้ายังไม่มีแปลงเกษตร/ร้านอาหาร)
  techBuildings: {
    agriculture: ['farm', 'restaurant'],
    greenhouse: ['farm'],
    tools: ['lumber_camp', 'quarry', 'workshop'],
    herbal_medicine: ['herb_garden', 'hospital'],
    weaponry: ['guild_hall'],
  },
  techBuildingFull: 2,

  // เทคที่คุ้มเฉพาะเมืองใหญ่: ผลต่อความต้องการคูณ min(1, ประชากร ÷ ค่านี้) (เช่น ลดคอร์รัปชันภาษีไม่คุ้มเมื่อเก็บภาษีได้น้อย)
  techPopScale: {
    anti_corrupt: 20,
    granary: 10,
  },

  // แหล่งทรัพยากรบนแผนที่ที่ชาวเมืองเดินถึง (perception.surveySources)
  sources: {
    minNodes: 3, // มีแหล่งน้อยกว่านี้ และปริมาณรวมน้อยกว่า minAmount = แทบไม่มี → ไม่ตั้งจุดเน้นแรงงานไปทางนั้น
    minAmount: 40, // เช่น แร่ทองที่ตัวสร้างแผนที่รับประกัน 2 ก้อน × 24 = 48 ก็ยังคุ้มให้เน้น
    richNodes: 15, // อาชีพที่เพิ่มผลการเก็บของได้ประโยชน์เต็มเมื่อมีแหล่งถึงเท่านี้
    minProfessionScale: 0.2,
    scarceGoldFill: 0.3, // ไม้/หินบนแผนที่แทบไม่มี → ยอมใช้ทองซื้อวัสดุให้แผนก่อสร้างตั้งแต่ทองถึงสัดส่วนนี้ (ปกติ goldRichFill)
    fallbackDistance: 40,
    fallbackNodes: 2500,
  },
  // อาชีพที่ผลหลักคือเก็บของจากแหล่งบนแผนที่ → คะแนนคูณตามจำนวนแหล่ง (fishSpots = จุดตกปลา)
  professionSources: { fisherman: 'fishSpots', herbalist: 'herbs', builder_eng: 'wood' },

  // ความต้องการที่แต่ละอาชีพช่วย
  professionNeeds: {
    fisherman: { food: 0.7 },
    herbalist: { herbs: 0.8, health: 0.3 },
    chef: { food: 0.5, stability: 0.3 },
    builder_eng: { wood: 0.7 },
    doctor: { health: 0.7, stability: 0.3 },
    police: { stability: 0.7, safety: 0.5, military: 0.6 },
    barista: { gold: 0.7 },
    office: { gold: 0.6 },
  },

  // บุคลิกตามระบอบ (game/ai/personalities.js อธิบายแต่ละแบบ)
  //   needWeights  คูณความต้องการแต่ละด้าน (ไม่ระบุ = 1)
  //   actionBias   คูณ utility ของคำสั่ง (ไม่ระบุ = 1)
  //   tax          { base, min, max } ภาษีเป้าหมาย | rationPref ปันส่วนที่ชอบเมื่ออาหารพอ
  //   expansion    0..1 ความอยากขยายดินแดนแม้ที่ดินยังพอ (ผนวกที่ว่าง/ซื้อที่)
  //   aggression   0..1 ความอยากบุก | firstStrike = บุกก่อนได้ไหม (false = ตอบโต้เท่านั้น)
  //   minWinChance โอกาสชนะที่ประเมินได้ขั้นต่ำก่อนบุก
  //   tradeGreed   อีกฝ่ายต้องให้มูลค่ามากกว่าที่เสียกี่เท่าจึงยอมค้า
  //   landSale     { minRelation, markup } เงื่อนไขขายที่ดิน | generosity ตัวคูณการให้ของขวัญ/ช่วยเหลือ
  //   relationBias เลื่อนค่ากลางที่ความสัมพันธ์ค่อยๆ กลับไปหา (รวมของสองเมือง) เช่น จักรวรรดิทำให้เพื่อนบ้านไม่ไว้ใจ
  //   tributePride 0..1 ความหยิ่งเมื่อถูกยื่นคำขาด (สูง = ไม่ค่อยยอมจ่าย) | demandShare สัดส่วนคำขาดตอนประกาศสงคราม (0 = ไม่ยื่นคำขาด บุกเอาดินแดน)
  //   victoryKind ทางชนะที่บุคลิกไล่ (economy | culture | peace | empire — §21)
  personalities: {
    monarchy: {
      needWeights: { stability: 1.3, safety: 1.2, food: 1.1, housing: 1.0, diplomacy: 0.9 },
      actionBias: { conquer: 0.8, buyLand: 1.0, gift: 0.9, trade: 1.0, holdFestival: 0.9 },
      tax: { base: 12, min: 6, max: 20 },
      rationPref: 'normal',
      aggression: 0.3,
      expansion: 0.15,
      firstStrike: true,
      minWinChance: 0.6,
      tradeGreed: 1.05,
      landSale: { minRelation: 20, markup: 1.2 },
      generosity: 0.8,
      relationBias: 0,
      tributePride: 0.5,
      demandShare: 0.3,
      victoryKind: 'economy',
    },
    republic: {
      needWeights: { stability: 1.3, health: 1.2, growth: 1.2, housing: 1.1, diplomacy: 1.1, safety: 0.9 },
      actionBias: { conquer: 0.4, holdFestival: 1.4, gift: 1.0, trade: 1.1, buyLand: 1.0 },
      tax: { base: 7, min: 3, max: 14 },
      rationPref: 'generous',
      aggression: 0.12,
      expansion: 0.05,
      firstStrike: true,
      minWinChance: 0.7,
      tradeGreed: 1.0,
      landSale: { minRelation: 10, markup: 1.0 },
      generosity: 1.0,
      relationBias: 5,
      tributePride: 0.3,
      demandShare: 0,
      victoryKind: 'culture',
    },
    federation: {
      needWeights: { diplomacy: 1.5, trade: 1.3, stability: 1.1, health: 1.1 },
      actionBias: { conquer: 0.5, gift: 1.4, trade: 1.3, buyLand: 0.9 },
      tax: { base: 10, min: 5, max: 16 },
      rationPref: 'normal',
      aggression: 0.05,
      expansion: 0.05,
      firstStrike: false,
      minWinChance: 0.65,
      tradeGreed: 0.92,
      landSale: { minRelation: 0, markup: 0.9 },
      generosity: 1.4,
      relationBias: 10,
      tributePride: 0.4,
      demandShare: 0,
      victoryKind: 'peace',
    },
    merchant: {
      needWeights: { gold: 1.5, trade: 1.6, land: 1.2, storage: 1.2, diplomacy: 1.1 },
      actionBias: { trade: 1.5, buyLand: 1.4, conquer: 0.5, gift: 0.8, exchangeCrystal: 1.3, market: 1.4 },
      tax: { base: 9, min: 4, max: 16 },
      rationPref: 'normal',
      aggression: 0.1,
      expansion: 0.25,
      firstStrike: true,
      minWinChance: 0.75,
      tradeGreed: 1.12,
      landSale: { minRelation: -10, markup: 1.3 },
      generosity: 0.7,
      relationBias: 5,
      tributePride: 0.2,
      demandShare: 0.5,
      victoryKind: 'economy',
    },
    empire: {
      needWeights: { land: 1.5, military: 1.4, safety: 1.2, growth: 1.1, gold: 1.1, diplomacy: 0.6, trade: 0.8 },
      actionBias: { conquer: 1.6, buyLand: 0.9, gift: 0.6, trade: 0.8, holdFestival: 0.8, market: 0.9 },
      tax: { base: 17, min: 10, max: 26 },
      rationPref: 'normal',
      aggression: 0.8,
      expansion: 0.45,
      firstStrike: true,
      minWinChance: 0.5,
      tradeGreed: 1.15,
      landSale: { minRelation: 50, markup: 1.5 },
      generosity: 0.5,
      relationBias: -20,
      tributePride: 0.9,
      demandShare: 0.2,
      victoryKind: 'empire',
      militarism: 1, // สะสมกองทัพจนได้เปรียบแล้วบุก (ดู shape.arms* และ contrib.war*) — บุคลิกอื่นเป็น 0
    },
  },
  defaultPersonality: 'monarchy',
};
