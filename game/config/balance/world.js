// ผู้ดูแล: ผู้ช่วย3 — ค่าปรับสมดุลของโลก/แผนที่/ชาวเมือง (ความเร็วเดิน, ลานศาลากลาง, การงอกของทรัพยากร ฯลฯ)
// หน่วยเวลาเป็น "นาทีในเกม" เว้นแต่ชื่อบอกเป็นวัน (1 step ของ sim = 1 นาที)
export const WORLD = {
  map: {
    minSize: 24,
    maxSize: 80,
    defaultSize: 48,
    // ทะเลสาบจาก noise: ค่า noise > threshold กลายเป็นน้ำ (ไม่เกิดใกล้เมือง)
    // noise ความถี่ต่ำลง = ทะเลสาบน้อยลงแต่ใหญ่ขึ้น (ไม่มีน้ำช่องเดี่ยวสุ่มกลางทุ่งแล้ว)
    lakeNoiseScale: 0.08,
    lakeThreshold: 0.77,
    minWaterGroup: 3, // กลุ่มน้ำในแผ่นดินที่เล็กกว่านี้กลายเป็นหญ้า
    fishSpotChance: 0.15, // น้ำในแผ่นดิน (ภาพจุดปลามีวงน้ำ+ปลากระโดด 0.45 ดูแน่นเกิน) + จุดปลาไม่ติดกัน 8 ทิศ
    edgeFishSpotChance: 0.08, // วงน้ำรอบขอบแผนที่ (เดิม 45% เห็นเป็นลายเรียงและตกปลาได้ทุกที่ริมขอบ)
    // หน้าผา + น้ำตก (ขนาดเป็นสัดส่วนของ mapSize เทียบกับแผนที่ 48 ช่อง)
    cliffCount: 3,
    cliffRadius: 4.4,
    cliffCoreFrac: 0.6,
    cliffElevation: 24,
    cliffClearanceFromTown: 3,
    cliffMinRadius: 2.6, // แผนที่เล็กได้ภูเขาอย่างน้อย ~9–13 ช่อง (เดิม 5 ช่องเป็นกากบาท)
    cliffSizeVary: [0.85, 1.2], // ขนาดต่างกันต่อลูก
    cliffRoughness: 0.5, // ขอบภูเขาขรุขระ (รัศมีแกว่ง ±25%)
    cliffMinCore: 1.9, // รัศมีแกนภูเขาขั้นต่ำ (ต้องน้อยกว่า cliffMinRadius ÷ 1.25 ให้แกนอยู่ในวงที่ตรวจระยะจากเมือง)
    // ภูเขาขั้นต่ำต่อแผนที่ (5 อาณาจักรวางตามเงื่อนไขปกติไม่ได้เลย): แผนที่ ≥ cliffLargeMapFrom ต้องมีอย่างน้อย cliffMinLarge ลูก
    cliffMinSmall: 1,
    cliffMinLarge: 2,
    cliffLargeMapFrom: 40,
    // ผ่อนเป็นขั้นเมื่อวางไม่ได้: [สัดส่วนรัศมีภูเขา, ระยะห่างจากเขตเมือง] (สุดท้ายสแกนหาช่องว่างระหว่างเมืองที่กว้างที่สุด)
    cliffRelax: [[0.8, 2], [0.65, 1], [0.5, 0]],
    // เกาะ (หญ้าที่ไม่มีเมืองไหนเดินถึง) ขนาดไม่เกินนี้ถมเป็นน้ำ ใหญ่กว่านี้ขุดทางเชื่อม
    islandFillMax: 12,
    // ---- 7 เขต (§20 ธีมโอเอซิสทะเลทราย): Voronoi บิดด้วย noise → ผืนธรรมชาติ ขอบกลืนกัน ----
    // id/ชื่อไทย/เขตที่เริ่มเมืองได้ อยู่ใน game/config/mapObjects.js (BIOMES)
    biomes: {
      cellSize: 11, // ระยะห่างโดยประมาณระหว่างใจกลางเขต (ช่อง) บนแผนที่ 48 — แผนที่อื่นปรับตาม √(size/48)
      warp: 0.14, // บิดขอบเขต ±(สัดส่วน mapSize) → ขอบเป็นคลื่น ไม่ใช่เส้นตรง
      warpNoiseScale: 0.09,
      edgeJitter: 1.8, // ขอบหยักละเอียด ±ช่อง (noise ความถี่สูง) → ขอบกลืนกันไม่เป็นเส้น
      edgeJitterScale: 0.3,
      townBonus: 2, // เขตของเมืองกว้างกว่าเขตอื่นเล็กน้อย (ระยะถึงใจกลางเมือง − ค่านี้ × size/48)
      townMargin: 3, // ใจกลางเขตที่อยู่อาศัยไม่ได้ ห่างขอบอาณาเขตเมือง ≥ ค่านี้
      // เขตที่ต้องมีอย่างน้อย 1 แห่งถ้ามีที่ (วางก่อนเขตสุ่ม) และน้ำหนักสุ่มของเขตที่เหลือ
      mustHave: ['desert', 'canyon', 'highland', 'saltflat'],
      weights: { desert: 3, canyon: 2, highland: 2, saltflat: 1.6, savanna: 1.5, jungle: 1.2, oasis: 1 },
      // ทะเลสาบตามเขต: บวกกับ lakeThreshold (ลบ = น้ำมากขึ้น)
      lakeShift: { saltflat: -0.09, jungle: -0.06, oasis: -0.03, highland: 0, savanna: 0.02, canyon: 0.05, desert: 0.12 },
      fishMult: { saltflat: 0 }, // ทะเลสาบเกลือไม่มีปลา (เขตอื่น ×1)
      // ภูเขา: โอกาสยอมรับตำแหน่งตามเขต (หุบผา = เมซา, ที่ราบสูง = ยอดหิมะ) | ใจกลางเขตภูเขาได้ลองวางก่อน
      cliffBias: { canyon: 1, highland: 1, desert: 0.35, savanna: 0.25, saltflat: 0.12, oasis: 0.1, jungle: 0.1 },
      mountainBiomes: ['canyon', 'highland'],
    },
  },

  // วัตถุบนหญ้าต่อช่องตามเขต (รวมกันต้องไม่เกิน 1) + ชนิดต้นไม้/หินของเขต (หน้าตาต่างกัน ให้ไม้/หินเท่ากัน)
  objects: {
    oasis: { tree: 0.11, stone: 0.035, berry: 0.06, herb: 0.05, trees: ['date_palm'] },
    jungle: { tree: 0.22, stone: 0.03, berry: 0.06, herb: 0.06, trees: ['jungle_tree'] },
    savanna: { tree: 0.08, stone: 0.07, berry: 0.05, herb: 0.035, trees: ['acacia'] },
    desert: { tree: 0.035, stone: 0.05, berry: 0, herb: 0.01, trees: ['cactus'] },
    canyon: { tree: 0.015, stone: 0.1, berry: 0, herb: 0.01, gold: 0.02, trees: ['cactus'] },
    saltflat: { tree: 0, stone: 0.07, berry: 0, herb: 0, trees: [], stones: ['salt_crystal'] },
    highland: { tree: 0.14, stone: 0.07, berry: 0.02, herb: 0.05, gold: 0.012, trees: ['olive', 'pine'] },
    fallbackTree: 'cactus', // เขตที่ไม่มีต้นไม้ (ทุ่งเกลือ) แต่ต้องเติมต้นไม้ใกล้เมือง
    nearCliffOre: 0.35,
    nearCliffGoldShare: 0.35,
  },

  // ปริมาณต่อแหล่ง และวันที่ใช้งอกใหม่ (0 = หมดแล้วหายไปเลย) — ต้นไม้ทุกชนิดให้ไม้ 1/รอบ ต่างกันแค่ปริมาณต่อต้น
  resources: {
    oak: { amount: 40, regrowDays: 8 },
    pine: { amount: 40, regrowDays: 8 },
    jungle_tree: { amount: 50, regrowDays: 10 },
    date_palm: { amount: 40, regrowDays: 8 },
    acacia: { amount: 40, regrowDays: 8 },
    olive: { amount: 40, regrowDays: 8 },
    cactus: { amount: 30, regrowDays: 10 }, // ไม้น้อยต่อต้น (ทะเลทรายไม่ใช่เขตเริ่มเมือง)
    stone: { amount: 40, regrowDays: 0 },
    salt_crystal: { amount: 40, regrowDays: 0 },
    gold_ore: { amount: 24, regrowDays: 0 },
    berry: { amount: 24, regrowDays: 4 },
    herb: { amount: 20, regrowDays: 5 },
  },

  town: {
    plazaRadius: 2, // Chebyshev รอบศาลากลางที่ห้ามสร้าง (เป็นลานเดินได้เสมอ)
    clearRadius: 3, // เคลียร์ภูมิประเทศ/วัตถุรอบศาลากลาง
    territoryRadiusFrac: 0.13,
    territoryRadiusMin: 4,
    pondOffset: [3, 2],
    pondClearRing: [1, 2], // เคลียร์วัตถุรอบบ่อเมือง: ถอย 1 ช่อง / ไปด้านหน้า (gx+1, gy+1) 2 ช่อง
    startHuts: { normal: 2, rich: 3, hard: 2 }, // ทุกระดับต้องมีบ้านอย่างน้อย 1 หลัง (QA 16)
    startCitizens: 7, // §19 (ai-01): เริ่ม 7 คน — บ้านเริ่มต้น 2 หลัง × 4 เตียง พอทุกระดับ
    startAgeMin: 19,
    startAgeMax: 24,
    // ทรัพยากรขั้นต่ำที่ต้องเดินถึงได้จากลานภายในรัศมีนี้ (ความยุติธรรมของทุกเมือง)
    guaranteeRadius: 9,
    guaranteed: { tree: 6, stone: 3, berry: 3, herb: 3 },
    minWalkableArea: 90,
    // แร่ทองที่เดินถึงต่ออาณาจักร (ไม่ขึ้นกับภูเขา): อย่างน้อย count ก้อนในระยะเดิน ≤ maxDist วางที่ระยะ minDist–maxDist
    // (ผู้ช้วย5 วัดแล้ว: ทองจากการขุด ~4% ของรายรับทอง ไม่ทำให้ทองล้น)
    goldGuarantee: { count: 2, minDist: 8, maxDist: 20, margin: 4 },
    // ความยุติธรรมของทรัพยากรใกล้เมือง (ระยะเดินจากประตูศาลากลาง ≤ radius): เติมให้ทุกอาณาจักรมีอย่างน้อย max / maxRatio ต่อชนิด
    fairness: { radius: 20, maxRatio: 1.5, minDist: 4, kinds: ['tree', 'stone', 'berry', 'herb', 'fish_spot'], passes: 4, minPerKind: { fish_spot: 6 } },
  },

  build: {
    maxRadius: 18, // ระยะไกลสุดจากศาลากลางที่หาที่สร้าง (สร้างได้เฉพาะช่องในเขตตัวเอง)
    claimRadius: 0, // ไม่ยึดที่ดินให้ฟรีรอบอาคารใหม่ (ตกลงกับ ai-16: ขยายเขตด้วย claimLand/buyLand/conquer เท่านั้น)
    roadSpacing: 3, // เว้นแนวทางเดินทุก n แถว/คอลัมน์ (นับจากศาลากลาง)
    roadPenalty: 8, // คะแนนลบเมื่อวางบนแนวทางเดิน
    maxSiteChecks: 48, // จำนวนช่องสูงสุดที่ตรวจทางออกต่อการสร้าง 1 ครั้ง
    checkMargin: 6, // ขอบเขต BFS ตรวจทางออก = maxRadius + margin
    minReachableArea: 40,
  },

  monsters: {
    initialFactor: 0.35, // จำนวนเริ่มต้น = max(initialMin, mapSize × factor)
    initialMin: 8,
    safeDistanceFromTown: 6,
  },

  // ชาวเมือง (หน่วยเวลา = นาทีในเกม; 1x = 15 นาทีในเกมต่อวินาทีจริง)
  agents: {
    walkTilesPerMinute: 0.16, // เท่าความเร็วเดิมของเกม (2.4 ช่อง/วินาทีจริงที่ 1x)
    sickSpeedMult: 0.55,
    injuredSpeedMult: 0.6,
    childSpeedMult: 0.8,
    // จังหวะท่าเดินของ renderer เท่านั้น (ไม่กระทบความเร็วเดินจริง): 0.5 ≈ สลับเท้า 3.3 ก้าว/วินาทีที่ 1x
    // (0.87 เดิม ≈ 5.8 ก้าว/วินาที ดูเหมือนวิ่งซอยเท้า — ผู้ช่วย4 วัด)
    walkPhasePerMinute: 0.5,
    restStartHour: 21, // กลับบ้านพัก (QA 17)
    restEndHour: 5, // ออกไปทำงานได้ตั้งแต่เวลานี้
    // ตื่นไม่พร้อมกันทั้งบ้าน: แต่ละคนออกจากบ้านช้ากว่า restEndHour 0–(ค่านี้-1) นาที (คงที่ต่อคน จาก id)
    // กันคนทั้งบ้านเดินซ้อนกันเป๊ะเป็นตัวเดียวทั้งเช้า (เมืองใหญ่ คฤหาสน์ 14 คน)
    wakeSpreadMinutes: 60,
    // เลิกงานไม่พร้อมกัน: แต่ละคนเลิกช่วง (restStartHour − ค่านี้) ถึง restStartHour (คงที่ต่อคน) — กันทั้งบ้านเดินกลับซ้อนเป็นตัวเดียว (§19)
    quitSpreadMinutes: 60,
    // ไม่เริ่มเดินไปอาคารถ้าไปถึงแล้วเหลือเวลาทำงานน้อยกว่านี้ (กลับบ้านก่อนแทน) | เด็กไปโรงเรียนเมื่อเหลือเวลาเรียน ≥ ค่านี้
    minStaffMinutes: 30,
    schoolHours: [8, 15], // เด็กไปโรงเรียนช่วงนี้ถ้าเมืองมีโรงเรียน (ภาพเท่านั้น ไม่มีผลต่อเศรษฐกิจ)
    // เวลาที่ใช้เก็บของ 1 รอบ (ตามหมวดวัตถุ) — ตั้งให้คนเก็บของได้ราว 5–7 รอบต่อวัน
    // (ตกลงกับผู้ช้วย5: อาหารจากการเก็บราว 4–6 หน่วย/คน/วัน ให้ฟาร์ม/ท่าเรือเป็นแหล่งหลัก — QA 11)
    gatherMinutes: { tree: 110, ore: 120, berry: 90, herb: 100, fish: 100 },
    // จำนวนที่ขนกลับต่อรอบ (ก่อนคูณโบนัสอาชีพ/เทค/ความสุขของระบบอาชีพ)
    carry: { oak: 1, pine: 1, jungle_tree: 1, stone: 1, gold_ore: 1, berry: 1, herb: 1, fish: 1 },
    maxWorkersPerNode: 1, // คนที่จองแหล่งทรัพยากรเดียวกันได้พร้อมกัน
    maxWorkersPerFishSpot: 1, // ช่องยืนตกปลา 1 คน (เดิม 2 = สองคนยืนซ้อนพิกัดเดียวกันทั้งรอบ — §19 วัดแล้วปลาที่จับได้เท่าเดิม)
    searchMaxNodes: 2500, // งบ BFS ต่อการหาเป้า 1 ครั้ง
    searchMaxDistance: 40, // ระยะเดินไกลสุด (ช่อง) ที่ยอมไปเก็บของ
    idleRetryMinutes: 15, // หาเป้าไม่เจอ รอเท่านี้ก่อนหาใหม่ (ไม่ค้นทุก step)
    staffShiftMinutes: 120, // คนประจำอาคารทำงานเป็นกะ แล้วค่อยตัดสินใจใหม่
    staffShiftJitterMinutes: 20, // กะยาวต่างกันต่อคน ±ค่านี้ (คงที่ต่อคน) — คนประจำอาคารเดียวกันไม่เดินขนผลผลิตซ้อนกันทุกรอบ (§19)
    focusShare: 0.6, // ตั้ง setLaborFocus แล้ว คนเก็บของสัดส่วนนี้จะเปลี่ยนไปทำงานที่เน้น
    childWanderMinutes: [30, 120],
    monsterAvoidRadius: 4, // คนที่ไม่ใช่สมาชิกกิลด์ไม่เลือกแหล่งทรัพยากรที่มีมอนอยู่ใกล้ในระยะนี้
    fleeRadius: 2.5, // มอนเข้าใกล้ระยะนี้ → ทิ้งงานแล้ววิ่งกลับลาน
    // หนีแล้วจำจุดที่เจอมอน: ไม่เลือกแหล่งทรัพยากรในระยะ (Chebyshev) นี้ของจุดนั้นจนครบเวลา — กันวนกลับไปแล้วหนีอีก (§19)
    dangerMemoryMinutes: 180,
    dangerMemoryRadius: 5,
    huntRepathMinutes: 10,
    fightRange: 1.2,
    huntGiveUpMinutes: 240,
    // §21 ชาวเมืองตอนสงคราม (gameState.wars ของผู้ช้วย6) — นับจาก battleAt − นาทีตอนนี้ ขณะ status 'declared'
    // ภาพ/พฤติกรรมเท่านั้น: ผลรบคิดจาก militaryStrength เดิม (คนไปรวมพลไม่เปลี่ยนกำลัง)
    war: {
      avoidHours: 6, // ชาวเมืองทุกเมืองไม่ไปเก็บของ/เดินผ่านแนวรบ (war.front ± avoidRadius) | คนที่อยู่ในแนวรบวิ่งออกมาที่ลาน
      avoidRadius: 5, // Chebyshev (ช่อง)
      musterHours: 4, // ตำรวจ + นักผจญภัยของฝ่ายบุก/ฝ่ายรับ/พันธมิตรเดินไปรวมพลใกล้ war.front ฝั่งเขตตัวเอง (ทั้งคืน)
      shelterHours: 2, // ฝ่ายรับ (ไม่ใช่คนรวมพล) กลับบ้านหลบภัยจนผลรบออก — คนประจำอาคารทำกะที่ค้างจนจบก่อน
      battleMinutes: 60, // คนที่ยืนรวมพลแล้วประจันหน้ากัน (activity battle) จนผลรบออก
      musterSlotRadius: 7, // จุดยืนรวมพล = ช่องเดินได้ของฝั่งตัวเองในระยะเดินเท่านี้จาก front (เรียงใกล้ → ไกล) ไม่ซ้อนกัน
      musterMinSlots: 12, // ได้จุดยืนน้อยกว่านี้ (ฝั่งตัวเองแคบ) → ค้นต่อได้ถึง 2 เท่าของ musterSlotRadius
      // หลังฝ่ายบุกชนะ: อาคารฝ่ายรับในระยะ (Chebyshev) damageRadius จาก front เสียหายไม่เกิน damageMaxBuildings หลัง (ไม่รวมศาลากลาง)
      // เสียหาย = ภาพ + งานซ่อม (repairMinutes นาทีงานต่อหลัง ซ่อมได้พร้อมกัน repairersPerBuilding คน) ไม่มีผลเศรษฐกิจ
      damageRadius: 6,
      damageMaxBuildings: 2,
      repairMinutes: 180,
      repairersPerBuilding: 2,
    },
  },
};
