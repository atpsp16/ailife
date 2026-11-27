// ผู้ดูแล: ผู้ช่วย2 — ระบบภารกิจ (docs/ENGINE.md §19)
import { beforeEach, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners, EVENTS, on } from '@/game/core/events';
import { MAIN_QUEST_IDS, QUESTS, QUEST_GOTO, QUEST_IDS, QUEST_UI, TIMED_QUEST_IDS, nextQuestId } from '@/game/config/quests';
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { QUEST_CHECK_MINUTES, checkQuest, factsOf, questList, questView, questsSystem, rewardText } from '@/game/sim/systems/quests';
import { ACTIVITY_LABELS, activityLabel } from '@/game/ai/dialogue/activity';
import { addAgent, freshGame, makeCtx, placeBuilding } from './helpers/econWorld.js';

const THAI = /[฀-๿]/;
let world;
let events;

function setPlayer(kId, mode = 'advisor') {
  Object.assign(gameState.kingdoms[kId].ai, { mode, enabled: mode === 'auto' });
}

function check(kId = 'K1') {
  checkQuest(makeCtx(world), kId);
  return gameState.kingdoms[kId].quest;
}

/** กล่องภารกิจที่ทำสายหลักไปแล้วถึงก่อนข้อ id */
function boxAt(id, extra = {}) {
  const i = MAIN_QUEST_IDS.indexOf(id);
  return { active: id, done: MAIN_QUEST_IDS.slice(0, i), base: { houses: 2, tiles: 3 }, streak: {}, ...extra };
}

const toasts = () => events.filter((e) => e.type === 'toast');

beforeEach(() => {
  clearListeners();
  ({ world } = freshGame());
  events = [];
  on(EVENTS.QUEST, (e) => events.push({ type: 'quest', ...e }));
  on(EVENTS.TOAST, (e) => events.push({ type: 'toast', ...e }));
  // เมืองเริ่มต้นแบบเกมใหม่: บ้าน 2 หลัง ชาวเมือง 5 คน ที่ดิน (owner) ตามที่วาง
  placeBuilding(world, 'K1', 'townhall');
  placeBuilding(world, 'K1', 'house', { level: 1 });
  placeBuilding(world, 'K1', 'house', { level: 1 });
  for (let i = 0; i < 5; i++) addAgent(world, 'K1');
  gameState.kingdoms.K1.resources.food = 40;
  gameState.kingdoms.K1.rationKey = 'frugal';
  gameState.kingdoms.K1.happiness = 60;
});

describe('config/quests.js', () => {
  it('สายหลัก 26 ข้อ + ข้อรอเวลา 1 ข้อ id ไม่ซ้ำ ข้อความไทย เป้า > 0 รางวัลเป็นทรัพยากรที่รู้จัก', () => {
    expect(QUESTS).toHaveLength(27);
    expect(MAIN_QUEST_IDS).toHaveLength(26);
    expect(TIMED_QUEST_IDS).toEqual(['first_winter']);
    expect(new Set(QUEST_IDS).size).toBe(QUEST_IDS.length);
    // id เดิมของเซฟ v7 ยังอยู่ทุกตัว (ลำดับเปลี่ยนได้ แต่ห้ามเปลี่ยนชื่อ)
    for (const id of ['first_house', 'food_source', 'well_fed', 'growing_town', 'first_research', 'first_professional', 'stone_house', 'market', 'neighbor', 'expand_land', 'hunter', 'first_winter']) {
      expect(QUEST_IDS).toContain(id);
    }
    for (const q of QUESTS) {
      expect(q.id).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(q.title, q.id).toMatch(THAI);
      expect(q.desc, q.id).toMatch(THAI);
      expect(q.max, q.id).toBeGreaterThan(0);
      for (const key of Object.keys(q.reward)) expect([...Object.keys(RESOURCE_LABELS), 'happiness'], q.id).toContain(key);
      expect(typeof q.measure).toBe('function');
    }
    expect(nextQuestId([])).toBe('first_house');
    expect(nextQuestId(MAIN_QUEST_IDS)).toBeNull(); // ข้อรอเวลาไม่อยู่ในสายหลัก
  });

  it('ปุ่มพาไปทำ: ทุก ui ของภารกิจมีที่อยู่ และทุกหมวด/แท็บมีอยู่จริงใน UI (game/ui/drawer.js CATEGORIES)', async () => {
    const { CATEGORIES } = await import('@/game/ui/drawer');
    for (const q of QUESTS) if (q.ui) expect(QUEST_GOTO[q.ui], q.id).toBeTruthy();
    for (const [key, g] of Object.entries(QUEST_GOTO)) {
      expect(CATEGORIES[g.cat], key).toBeTruthy();
      expect(CATEGORIES[g.cat].tabs.map((t) => t.key), key).toContain(g.tab);
      expect(QUEST_UI[key], key).toMatch(THAI);
    }
    // ข้อ "กินอิ่ม" พาไปแท็บภาษี & ปันส่วนตรงๆ และบอกที่กดในข้อความ
    const wellFed = QUESTS.find((q) => q.id === 'well_fed');
    expect(QUEST_GOTO[wellFed.ui]).toEqual({ cat: 'policy', tab: 'policy' });
    expect(wellFed.desc).toContain('"นโยบาย"');
    expect(wellFed.desc).toContain('"ภาษี & ปันส่วน"');
    expect(wellFed.desc).toContain('"ปกติ"');
  });

  it('measure ทุกข้อคืนตัวเลขแม้เมืองยังไม่มีอะไรเลย', () => {
    const f = factsOf(makeCtx(world), 'K2');
    for (const q of QUESTS) expect(Number.isFinite(q.measure(f, gameState.kingdoms.K2, { houses: 0, tiles: 0 }, {})), q.id).toBe(true);
  });
});

describe('ระบบภารกิจ', () => {
  it('เมือง AI (mode auto) ไม่มีภารกิจ', () => {
    expect(check('K1')).toBeUndefined();
    expect(questView(gameState, 'K1')).toBeNull();
    expect(questList(gameState, 'K1')).toEqual([]);
  });

  it('เมืองผู้เล่น (advisor/off): เริ่มที่ข้อแรก จดค่าตั้งต้น แจ้ง start + ข้อรอเวลานับคู่ขนาน | onReset เริ่มให้เฉพาะเมืองผู้เล่น', () => {
    setPlayer('K1', 'off');
    questsSystem.onReset(makeCtx(world));
    expect(gameState.kingdoms.K1.quest).toEqual({
      active: 'first_house', done: [], base: { houses: 2, tiles: 3, upgraded: 0, acts: 0 }, streak: {},
      progress: { cur: 0, max: 1 }, timed: { first_winter: { cur: 0, max: 28 } },
    });
    expect(gameState.kingdoms.K2).not.toHaveProperty('quest');
    expect(events).toEqual([{ type: 'quest', kingdomId: 'K1', questId: 'first_house', kind: 'start' }]);
  });

  it('ทำตามลำดับ: สำเร็จ → รางวัลเข้าคลัง (ledger quest) + toast เฉพาะเจ้าของ + บันทึก + เริ่มข้อถัดไป | สำเร็จได้ครั้งละ 1 ข้อต่อรอบตรวจ', () => {
    setPlayer('K1');
    check();
    const k = gameState.kingdoms.K1;
    const wood0 = k.resources.wood;
    const stone0 = k.resources.stone;
    placeBuilding(world, 'K1', 'house', { level: 1 });
    placeBuilding(world, 'K1', 'farm'); // ข้อ 2 ทำไว้ล่วงหน้า
    events = [];
    let q = check();
    expect(q.done).toEqual(['first_house']);
    expect(q.active).toBe('food_source');
    expect(k.resources.wood).toBe(wood0 + 20);
    expect(k.resources.stone).toBe(stone0 + 10);
    expect(k.econ.ledger.in.wood.quest).toBe(20);
    const toast = toasts()[0];
    expect(toast).toMatchObject({ tone: 'ok', kingdomId: 'K1', ownerOnly: true });
    expect(toast.message).toContain('ภารกิจสำเร็จ: 🏠 บ้านหลังใหม่');
    expect(toast.message).toContain('ต่อไป: 🌾 แหล่งอาหารถาวร');
    expect(events.filter((e) => e.type === 'quest')).toEqual([
      { type: 'quest', kingdomId: 'K1', questId: 'first_house', kind: 'done' },
      { type: 'quest', kingdomId: 'K1', questId: 'food_source', kind: 'start' },
    ]);
    expect(gameState.kingdomLogs.K1[0].text).toMatch(/^📜 \[.+\] ภารกิจสำเร็จ: 🏠 บ้านหลังใหม่ — ได้รับ ไม้ 20 • หิน 10$/);
    // ข้อถัดไปทำไว้แล้ว: progress เต็มทันที แต่ได้รางวัลในรอบตรวจถัดไป
    expect(q.progress).toEqual({ cur: 1, max: 1 });
    q = check();
    expect(q.done).toEqual(['first_house', 'food_source']);
    expect(q.active).toBe('well_fed');
  });

  it('ข้อ "กินอิ่ม" เหลือขั้นเดียว: ตั้งปันส่วนปกติหรืออิ่มหนำก็ผ่าน ไม่ต้องตุนอาหาร', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('well_fed');
    k.resources.food = 5;
    expect(check().progress).toEqual({ cur: 0, max: 1 });
    k.rationKey = 'generous';
    expect(check().active).toBe('growing_town');
  });

  it('เริ่มระบบกับเมืองกลางเกม: ข้อที่ทำได้อยู่แล้วนับว่าผ่านโดยไม่ให้รางวัลย้อนหลัง ข้อ relative/ต่อเนื่องต้องทำใหม่', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    placeBuilding(world, 'K1', 'farm');
    placeBuilding(world, 'K1', 'house', { level: 3 });
    placeBuilding(world, 'K1', 'warehouse');
    k.techs = ['agriculture'];
    k.rationKey = 'normal';
    k.resources.food = 200;
    k.happiness = 90;
    const before = { ...k.resources };
    const q = check();
    // stone_house (ต้องอัปเกรดหลังเริ่มข้อ) และ winter_stock (อาหาร 250) ยังไม่ผ่าน
    expect(q.done).toEqual(['food_source', 'well_fed', 'first_research', 'warehouse', 'brick_house']);
    expect(q.active).toBe('first_house');
    expect(q.done).not.toContain('happy_day'); // ข้อต่อเนื่องต้องนับใหม่
    expect(k.resources).toEqual(before);
    expect(toasts()).toEqual([]);
    // ทำข้อ relative เสร็จ → ข้ามข้อที่ผ่านแล้ว ไปข้อแรกที่ยังไม่ผ่าน
    placeBuilding(world, 'K1', 'house', { level: 1 });
    expect(check().active).toBe('growing_town');
  });

  it('ข้อขยายดินแดนนับจากที่ดินตอนเริ่มข้อนั้น | สายกลาง: คน 20, วิจัย 3, มืออาชีพขั้น 2, บ้านระดับ 3', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    const tiles = factsOf(makeCtx(world), 'K1').tiles;
    k.quest = boxAt('expand_land', { base: { houses: 2, tiles } });
    expect(check().progress).toEqual({ cur: 0, max: 1 });
    world.grid[20][20].owner = 'K1';
    expect(check().active).toBe('hunter');
    k.crystals.small = 1;
    expect(check().active).toBe('warehouse');
    placeBuilding(world, 'K1', 'warehouse');
    expect(check().active).toBe('town_20');
    for (let i = 0; i < 15; i++) addAgent(world, 'K1');
    expect(check().active).toBe('three_techs');
    k.techs = ['agriculture', 'tools'];
    expect(check().progress).toEqual({ cur: 2, max: 3 });
    k.techs.push('masonry');
    expect(check().active).toBe('skilled_worker');
    const pro = addAgent(world, 'K1', { profession: 'chef', rank: 1 });
    expect(check().progress).toEqual({ cur: 1, max: 2 });
    pro.rank = 2;
    expect(check().active).toBe('brick_house');
    placeBuilding(world, 'K1', 'house', { level: 3 });
    expect(check().active).toBe('winter_stock');
  });

  it('ข้อต่อเนื่อง "เมืองแห่งความสุข": ความสุข ≥ 70 ติดกัน 24 ชม.เกม ตกต่ำกว่าเกณฑ์ = เริ่มนับใหม่ | desc บอกราคาเทศกาลและเรื่องเตียงว่าง', () => {
    const desc = QUESTS.find((q) => q.id === 'happy_day').desc;
    expect(desc).toContain('อาหาร 20 • ทอง 5');
    expect(desc).toContain('เตียงว่าง');
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('happy_day');
    k.happiness = 75;
    for (let i = 0; i < 12; i++) check(); // 120 นาที
    expect(k.quest.progress).toEqual({ cur: 2, max: 24 });
    expect(k.quest.streak.happy).toBe(120);
    k.happiness = 60;
    check();
    expect(k.quest.streak.happy).toBe(0);
    k.happiness = 80;
    for (let i = 0; i < 143; i++) check();
    expect(k.quest.active).toBe('happy_day');
    expect(k.quest.progress).toEqual({ cur: 23, max: 24 });
    check(); // ครบ 1440 นาที
    expect(k.quest.active).toBe('town_30');
    expect(k.quest.streak).not.toHaveProperty('happy');
  });

  it('ข้อรอเวลา (ผ่านหนาว) นับคู่ขนาน ไม่ขวางสายหลัก | ครบปีแต่ยังอด/คนน้อย → ค้าง | สำเร็จแล้ว questView ไม่โชว์ในบรรทัดเล็กอีก', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('growing_town');
    gameState.minutes = 10 * 1440 + 600; // วันที่ 11
    let q = check();
    expect(q.active).toBe('growing_town');
    expect(q.timed).toEqual({ first_winter: { cur: 10, max: 28 } });
    expect(questView(gameState, 'K1').side).toEqual([{ id: 'first_winter', icon: '❄️', title: 'ผ่านฤดูหนาวแรก', progress: { cur: 10, max: 28 }, unit: 'วัน' }]);

    gameState.minutes = 28 * 1440 + 600; // วันที่ 29 (ครบ 1 ปี) คนยังไม่ถึง 12
    expect(check().timed.first_winter).toEqual({ cur: 27, max: 28 });
    for (let i = 0; i < 7; i++) addAgent(world, 'K1'); // 12 คน
    k.econ.hungryDays = 2;
    q = check(); // สายหลัก (คน ≥ 10) สำเร็จ ส่วนข้อรอเวลายังติดเพราะอดอาหาร
    expect(q.done).toContain('growing_town');
    expect(q.timed.first_winter).toEqual({ cur: 27, max: 28 });
    k.econ.hungryDays = 0;
    k.techs = ['agriculture']; // ข้อสายหลักถัดไปก็ทำได้แล้วในรอบเดียวกัน
    const happy0 = k.happiness;
    // ทั้งสองข้อผ่านพร้อมกัน → สายหลักก่อน ข้อรอเวลาเลื่อนไปรอบถัดไป (ครั้งละ 1 ข้อ)
    q = check();
    expect(q.done).toContain('first_research');
    expect(q.done).not.toContain('first_winter');
    q = check();
    expect(q.done).toContain('first_winter');
    expect(q.active).toBe('first_professional'); // สายหลักไม่ถูกขยับ
    expect(q.timed).toEqual({});
    expect(k.happiness).toBe(Math.min(100, happy0 + 5));
    const v = questView(gameState, 'K1');
    expect(v).toMatchObject({ id: 'first_professional', timed: false, side: [] });
  });

  it('สายหลักครบแล้วแต่ข้อรอเวลายังเหลือ → ข้อรอเวลาขึ้นเป็นเป้าหมายหลัก | ครบทุกข้อ → null + toast/บันทึกครบ', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = { active: null, done: [...MAIN_QUEST_IDS], base: { houses: 2, tiles: 3 }, streak: {} };
    gameState.minutes = 5 * 1440 + 600;
    check();
    const v = questView(gameState, 'K1');
    expect(v).toMatchObject({ id: 'first_winter', timed: true, goto: null, side: [], progress: { cur: 5, max: 28 }, step: 27, total: 27, doneCount: 26 });
    for (let i = 0; i < 7; i++) addAgent(world, 'K1');
    gameState.minutes = 28 * 1440 + 600;
    check();
    expect(k.quest.done).toContain('first_winter');
    expect(questView(gameState, 'K1')).toBeNull();
    expect(toasts().at(-1).message).toContain('ทำภารกิจครบแล้ว');
    expect(gameState.kingdomLogs.K1[0].text).toContain('ครบทั้ง 27 ข้อ');
    expect(questList(gameState, 'K1').every((x) => x.status === 'done')).toBe(true);
  });

  it('ตรวจทุก QUEST_CHECK_MINUTES นาที (onTick) | active ที่ไม่รู้จัก/เป็นข้อรอเวลา ถูกแก้เป็นข้อสายหลักถัดไป', () => {
    setPlayer('K1');
    gameState.kingdoms.K1.quest = { active: 'gone', done: [], base: { houses: 2, tiles: 3 }, streak: {} };
    questsSystem.onTick({ ...makeCtx(world), minutes: QUEST_CHECK_MINUTES * 7 + 3 });
    expect(gameState.kingdoms.K1.quest.active).toBe('gone');
    questsSystem.onTick({ ...makeCtx(world), minutes: QUEST_CHECK_MINUTES * 8 });
    expect(gameState.kingdoms.K1.quest).toMatchObject({ active: 'first_house', progress: { cur: 0, max: 1 } });
    gameState.kingdoms.K1.quest.active = 'first_winter';
    expect(check().active).toBe('first_house');
  });

  it('questView / questList อ่านจาก state อย่างเดียว ได้ข้อความไทยพร้อมแสดง', () => {
    setPlayer('K1');
    check();
    const v = questView(gameState, 'K1');
    expect(v).toEqual({
      id: 'first_house', icon: '🏠', title: 'บ้านหลังใหม่', desc: expect.stringMatching(THAI), progress: { cur: 0, max: 1 }, unit: 'หลัง',
      reward: { wood: 20, stone: 10 }, rewardText: 'ไม้ 20 • หิน 10', goto: { cat: 'build', tab: 'build' }, timed: false, checks: [],
      side: [{ id: 'first_winter', icon: '❄️', title: 'ผ่านฤดูหนาวแรก', progress: { cur: 0, max: 28 }, unit: 'วัน' }],
      step: 1, total: 27, doneCount: 0,
    });
    const list = questList(gameState, 'K1');
    expect(list[0]).toMatchObject({ id: 'first_house', status: 'active', timed: false });
    expect(list.find((x) => x.id === 'first_winter')).toMatchObject({ status: 'active', timed: true });
    expect(list.filter((x) => x.status === 'locked')).toHaveLength(25);
    expect(rewardText({ gold: 25.4, happiness: 5, mana: 3 })).toBe('ทอง 25 • ความสุข +5');
  });
});

describe('questView สด (ส่ง world) + ตรวจหลังคำสั่งผู้เล่น (playtest รอบ A+B)', () => {
  it('ส่ง world: ความคืบหน้าสดแม้ยังไม่ถึงรอบตรวจ (เกมหยุดอยู่) | ไม่ส่ง world: ใช้ค่าที่นับไว้', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('expand_land', { base: { houses: 2, tiles: factsOf(makeCtx(world), 'K1').tiles } });
    check();
    world.grid[20][20].owner = 'K1'; // ผนวกที่ดินตอนเกมหยุด (ยังไม่มีรอบตรวจ)
    expect(questView(gameState, 'K1').progress).toEqual({ cur: 0, max: 1 });
    expect(questView(gameState, 'K1', world).progress).toEqual({ cur: 1, max: 1 });
    expect(k.quest.done).not.toContain('expand_land'); // questView ไม่แก้ state
  });

  it('afterPlayerCommand: สำเร็จทันทีหลังคำสั่ง ไม่บวกเวลาให้ข้อแบบต่อเนื่อง | dryRun ไม่ทำอะไร', async () => {
    const { afterPlayerCommand } = await import('@/game/sim/systems/quests');
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('expand_land', { base: { houses: 2, tiles: factsOf(makeCtx(world), 'K1').tiles } });
    world.grid[20][20].owner = 'K1';
    afterPlayerCommand({ ...makeCtx(world), kingdomId: 'K1', dryRun: true });
    expect(k.quest.active).toBe('expand_land');
    afterPlayerCommand({ ...makeCtx(world), kingdomId: 'K1' });
    expect(k.quest.active).toBe('hunter');
    expect(toasts().at(-1).message).toContain('ขยายดินแดน');
    k.quest = boxAt('happy_day', { streak: { happy: 600 } });
    k.happiness = 90;
    afterPlayerCommand({ ...makeCtx(world), kingdomId: 'K1' });
    expect(k.quest.streak.happy).toBe(600);
  });

  it('checks: ข้อหลายเงื่อนไขบอกทีละบรรทัดพร้อมข้อความไทย (ต้องส่ง world)', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('well_fed');
    let v = questView(gameState, 'K1', world);
    expect(v.checks).toEqual([{ label: 'การปันส่วนอาหาร', cur: 'ประหยัด', need: 'ปกติ หรือ อิ่มหนำ', ok: false, text: 'การปันส่วนอาหาร: ประหยัด → ต้อง ปกติ หรือ อิ่มหนำ' }]);
    k.rationKey = 'normal';
    expect(questView(gameState, 'K1', world).checks[0]).toMatchObject({ ok: true, text: 'การปันส่วนอาหาร: ปกติ' });
    expect(questView(gameState, 'K1').checks).toEqual([]); // ไม่ส่ง world = ไม่มีรายการเงื่อนไข

    k.quest = boxAt('growing_town');
    gameState.minutes = 3 * 1440 + 600;
    k.econ.hungryDays = 1;
    v = questView(gameState, 'K1', world);
    expect(v.side[0]).toMatchObject({ id: 'first_winter', progress: { cur: 3, max: 28 } });
    k.quest = { active: null, done: [...MAIN_QUEST_IDS], base: { houses: 2, tiles: 3 }, streak: {} };
    v = questView(gameState, 'K1', world);
    expect(v.checks.map((c) => [c.text, c.ok])).toEqual([
      ['วันที่ผ่านไป 3/28', false],
      ['ประชากร 5/12', false],
      ['คนอดอาหาร: อดมา 1 วัน → ต้อง ไม่มี', false],
    ]);
  });

  it('uiWhen: "มืออาชีพคนแรก" ยังไม่มีโรงเรียน → ปุ่มพาไปหมวดสร้าง มีแล้ว → แท็บโรงเรียน | desc บอกราคาโรงเรียนจาก config', () => {
    setPlayer('K1');
    gameState.kingdoms.K1.quest = boxAt('first_professional');
    let v = questView(gameState, 'K1', world);
    expect(v.goto).toEqual({ cat: 'build', tab: 'build' });
    expect(v.desc).toContain('โรงเรียนฝึกอาชีพ');
    expect(v.desc).toContain('ไม้ 40 • หิน 20 • ทอง 5');
    expect(v.checks.map((c) => c.ok)).toEqual([false, false]);
    placeBuilding(world, 'K1', 'school');
    v = questView(gameState, 'K1', world);
    expect(v.goto).toEqual({ cat: 'people', tab: 'school' });
    expect(questView(gameState, 'K1').goto).toEqual({ cat: 'people', tab: 'school' }); // ไม่ส่ง world = ui ตั้งต้น
  });
});

describe('ข้อที่ต้องลงมือเอง + ช่วงปลาย (ผู้ช้วย5 วัด: สำเร็จเป็นชุด)', () => {
  it('บ้านหิน นับจากตอนเริ่มข้อ: บ้านระดับ 2 ที่มีอยู่ก่อนไม่นับ ต้องอัปเกรดใหม่ 1 หลัง', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    placeBuilding(world, 'K1', 'house', { level: 2 });
    k.quest = boxAt('first_professional');
    placeBuilding(world, 'K1', 'school');
    addAgent(world, 'K1', { profession: 'chef' });
    let q = check();
    expect(q.active).toBe('stone_house');
    expect(q.base).toMatchObject({ upgraded: 1, acts: 0 });
    expect(check().progress).toEqual({ cur: 0, max: 1 });
    world.grid.flat().find((t) => t.building?.kingdom === 'K1' && t.building.type === 'house' && t.building.level === 1).building.level = 2;
    q = check();
    expect(q.active).toBe('market');
  });

  it('ตลาด/เพื่อนบ้าน: นับเฉพาะคำสั่งของผู้เล่นระหว่างทำข้อนั้น | ปฏิเสธข้อเสนอไม่นับ | ข้อถัดไปเริ่มนับใหม่', async () => {
    const { afterPlayerCommand } = await import('@/game/sim/systems/quests');
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('market', { base: { houses: 2, tiles: 3, upgraded: 0, acts: 0 } });
    const ctx = () => ({ ...makeCtx(world), kingdomId: 'K1' });
    // ข้อมูลตลาดในคลังมีอยู่แล้ว (เคยซื้อก่อนหน้า) ก็ยังไม่นับ
    k.econ.market = { day: 1, bought: { food: 10 }, sold: {}, shops: 0, cap: null };
    expect(check().progress).toEqual({ cur: 0, max: 1 });
    afterPlayerCommand(ctx(), 'setTax', { ok: true }); // คำสั่งอื่นไม่นับ
    expect(k.quest.active).toBe('market');
    afterPlayerCommand(ctx(), 'market', { ok: true });
    expect(k.quest.active).toBe('neighbor');
    expect(k.quest.base.acts).toBe(0); // ข้อใหม่เริ่มนับใหม่
    afterPlayerCommand(ctx(), 'respondOffer', { ok: true, data: { accepted: false } });
    expect(k.quest.active).toBe('neighbor');
    afterPlayerCommand(ctx(), 'respondOffer', { ok: true, data: { accepted: true } });
    expect(k.quest.active).toBe('expand_land');
  });

  it('ช่วงปลาย (ลำดับของผู้ช้วย5): วิจัย 5 → คลัง 2 หลัง → ชำนาญการ 3 คน → คฤหาสน์ (ต้องวิจัย masonry) → คน 45 → คน 60 → กิลด์ exp 160 (ข้อสุดท้าย)', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = boxAt('five_techs');
    k.techs = ['agriculture', 'tools', 'granary', 'herbal_medicine'];
    expect(check().progress).toEqual({ cur: 4, max: 5 });
    k.techs.push('anti_corrupt');
    expect(check().active).toBe('second_warehouse');
    placeBuilding(world, 'K1', 'warehouse');
    expect(check().progress).toEqual({ cur: 1, max: 2 });
    placeBuilding(world, 'K1', 'warehouse');
    expect(check().active).toBe('skilled_3');
    for (let i = 0; i < 3; i++) addAgent(world, 'K1', { profession: 'chef', rank: i === 0 ? 1 : 2 });
    expect(check().progress).toEqual({ cur: 2, max: 3 });
    addAgent(world, 'K1', { profession: 'doctor', rank: 3 });
    expect(check().active).toBe('mansion');
    let v = questView(gameState, 'K1', world);
    expect(v.goto).toEqual({ cat: 'research', tab: 'tech' }); // ยังไม่ได้วิจัย masonry
    expect(v.checks.map((c) => c.ok)).toEqual([false, false]);
    k.techs.push('masonry');
    v = questView(gameState, 'K1', world);
    expect(v.goto).toEqual({ cat: 'build', tab: 'build' });
    placeBuilding(world, 'K1', 'house', { level: 4 });
    expect(check().active).toBe('town_45');
    while (world.agents.filter((a) => a.kingdom === 'K1').length < 45) addAgent(world, 'K1');
    expect(check().active).toBe('town_60');
    while (world.agents.filter((a) => a.kingdom === 'K1').length < 60) addAgent(world, 'K1');
    expect(check().active).toBe('guild_lv3');
    k.guildExp = 159;
    expect(check().progress).toEqual({ cur: 159, max: 160 });
    k.guildExp = 160;
    expect(check().active).toBeNull();
    expect(questView(gameState, 'K1')).toMatchObject({ id: 'first_winter', timed: true });
  });
});

describe('ป้ายกิจกรรมชาวเมือง (agent.activity)', () => {
  it('ทุกรหัสได้ป้ายไทยพร้อมอีโมจิ ไม่มีรหัสอังกฤษหลุด', () => {
    const codes = [
      ...Object.keys(ACTIVITY_LABELS),
      ...['oak', 'pine', 'jungle_tree', 'stone', 'gold_ore', 'berry', 'herb', 'fish', 'fish_spot', 'date_palm', 'acacia', 'olive', 'cactus', 'salt_crystal'].map((t) => `gather:${t}`),
      ...['food', 'wood', 'stone', 'gold', 'herbs', 'crystal'].map((r) => `carry:${r}`),
      ...['farm', 'fishing_dock', 'herb_garden', 'lumber_camp', 'quarry', 'workshop', 'shop', 'restaurant', 'hospital', 'police_station', 'school'].map((b) => `work:${b}`),
      'build:house', 'work:new_building', 'gather:mystery',
    ];
    for (const code of codes) {
      const label = activityLabel(code);
      expect(label, code).toMatch(THAI);
      expect(label, code).not.toMatch(/[a-z]{3,}/);
    }
    expect(activityLabel('gather:oak')).toBe('🪓 ไปตัดต้นโอ๊ก');
    // ธีมโอเอซิส (§20): ชื่อจาก game/config/mapObjects.js ของผู้ช่วย3
    expect(activityLabel('gather:cactus')).toBe('🪓 ไปตัดกระบองเพชร');
    expect(activityLabel('gather:date_palm')).toBe('🪓 ไปตัดปาล์มอินทผลัม');
    expect(activityLabel('gather:salt_crystal')).toBe('⛏️ ไปขุดผลึกเกลือ');
    expect(activityLabel('gather:berry')).toBe('🫐 ไปเก็บเบอร์รี่');
    expect(activityLabel('gather:mystery')).toBe('🧺 ออกไปหาของ');
    expect(activityLabel('work:quarry')).toBe('⛏️ สกัดหินที่เหมืองหิน');
    expect(activityLabel('build:house')).toBe('🔨 สร้างบ้าน');
    for (const bad of [undefined, '', 'gather:', 'work:<b>', 'dance', 42]) expect(activityLabel(bad)).toBe(ACTIVITY_LABELS.idle);
  });
});
