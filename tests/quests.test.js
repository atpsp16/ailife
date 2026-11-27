// ผู้ดูแล: ผู้ช่วย2 — ระบบภารกิจช่วงต้นเกม (docs/ENGINE.md §19)
import { beforeEach, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners, EVENTS, on } from '@/game/core/events';
import { QUESTS, QUEST_GOTO, QUEST_IDS, QUEST_UI, nextQuestId } from '@/game/config/quests';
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
});

describe('config/quests.js', () => {
  it('12 ข้อ id ไม่ซ้ำ ข้อความไทย เป้า > 0 รางวัลเป็นทรัพยากรที่รู้จัก', () => {
    expect(QUESTS).toHaveLength(12);
    expect(new Set(QUEST_IDS).size).toBe(QUEST_IDS.length);
    for (const q of QUESTS) {
      expect(q.id).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(q.title, q.id).toMatch(THAI);
      expect(q.desc, q.id).toMatch(THAI);
      expect(q.max, q.id).toBeGreaterThan(0);
      for (const key of Object.keys(q.reward)) expect([...Object.keys(RESOURCE_LABELS), 'happiness'], q.id).toContain(key);
      expect(typeof q.measure).toBe('function');
    }
    expect(nextQuestId([])).toBe('first_house');
    expect(nextQuestId(QUEST_IDS)).toBeNull();
  });

  it('ปุ่มพาไปทำ: ทุก ui ของภารกิจมีที่อยู่ และทุกหมวด/แท็บมีอยู่จริงใน UI (game/ui/drawer.js CATEGORIES)', async () => {
    const { CATEGORIES } = await import('@/game/ui/drawer');
    for (const q of QUESTS) if (q.ui) expect(QUEST_GOTO[q.ui], q.id).toBeTruthy();
    for (const [key, g] of Object.entries(QUEST_GOTO)) {
      expect(CATEGORIES[g.cat], key).toBeTruthy();
      expect(CATEGORIES[g.cat].tabs.map((t) => t.key), key).toContain(g.tab);
      expect(QUEST_UI[key], key).toMatch(THAI);
    }
  });

  it('measure ทุกข้อคืนตัวเลขแม้เมืองยังไม่มีอะไรเลย', () => {
    setPlayer('K1');
    const f = factsOf(makeCtx(world), 'K2');
    for (const q of QUESTS) expect(Number.isFinite(q.measure(f, gameState.kingdoms.K2, { houses: 0, tiles: 0 })), q.id).toBe(true);
  });
});

describe('ระบบภารกิจ', () => {
  it('เมือง AI (mode auto) ไม่มีภารกิจ', () => {
    expect(check('K1')).toBeUndefined();
    expect(questView(gameState, 'K1')).toBeNull();
    expect(questList(gameState, 'K1')).toEqual([]);
  });

  it('เมืองผู้เล่น (advisor/off): เริ่มที่ข้อแรก จดค่าตั้งต้น แจ้ง start | onReset เริ่มให้เฉพาะเมืองผู้เล่น', () => {
    setPlayer('K1', 'off');
    questsSystem.onReset(makeCtx(world));
    expect(gameState.kingdoms.K1.quest).toEqual({ active: 'first_house', done: [], base: { houses: 2, tiles: 3 }, streak: {}, progress: { cur: 0, max: 1 } });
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
    const toast = events.find((e) => e.type === 'toast');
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

  it('ข้อ "กินอิ่ม": ต้องตั้งปันส่วนปกติขึ้นไปก่อน ความคืบหน้าจึงนับอาหาร', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    k.quest = { active: 'well_fed', done: ['first_house', 'food_source'], base: { houses: 2, tiles: 3 }, streak: {} };
    k.resources.food = 90;
    expect(check().progress).toEqual({ cur: 0, max: 80 });
    k.rationKey = 'normal';
    k.resources.food = 50;
    expect(check().progress).toEqual({ cur: 50, max: 80 });
    k.resources.food = 85;
    expect(check().active).toBe('growing_town');
  });

  it('เริ่มระบบกับเมืองกลางเกม: ข้อที่ทำได้อยู่แล้วนับว่าผ่านโดยไม่ให้รางวัลย้อนหลัง ข้อ relative ต้องทำใหม่', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    placeBuilding(world, 'K1', 'farm');
    placeBuilding(world, 'K1', 'house', { level: 2 });
    k.techs = ['agriculture'];
    k.rationKey = 'normal';
    k.resources.food = 100;
    const before = { ...k.resources };
    const q = check();
    expect(q.done).toEqual(['food_source', 'well_fed', 'first_research', 'stone_house']);
    expect(q.active).toBe('first_house');
    expect(k.resources).toEqual(before);
    expect(events.filter((e) => e.type === 'toast')).toEqual([]);
    // ทำข้อ relative เสร็จ → ข้ามข้อที่ผ่านแล้ว ไปข้อแรกที่ยังไม่ผ่าน
    placeBuilding(world, 'K1', 'house', { level: 1 });
    expect(check().active).toBe('growing_town');
  });

  it('ข้อขยายดินแดนนับจากที่ดินตอนเริ่มข้อนั้น | ข้อผ่านหนาว: ครบปีแต่ยังอดอาหาร → ค้าง', () => {
    setPlayer('K1');
    const k = gameState.kingdoms.K1;
    const tiles = factsOf(makeCtx(world), 'K1').tiles;
    k.quest = { active: 'expand_land', done: QUEST_IDS.slice(0, 9), base: { houses: 2, tiles }, streak: {} };
    expect(check().progress).toEqual({ cur: 0, max: 1 });
    world.grid[20][20].owner = 'K1';
    expect(check().active).toBe('hunter');
    k.crystals.small = 1;
    expect(check().active).toBe('first_winter');

    for (let i = 0; i < 6; i++) addAgent(world, 'K1'); // 11 คน
    gameState.minutes = 10 * 1440 + 600; // วันที่ 11
    expect(check().progress).toEqual({ cur: 10, max: 28 });
    gameState.minutes = 28 * 1440 + 600; // วันที่ 29 (ครบ 1 ปี)
    expect(check().progress).toEqual({ cur: 27, max: 28 }); // คนยังไม่ถึง 12
    addAgent(world, 'K1');
    k.econ.hungryDays = 2;
    expect(check().progress).toEqual({ cur: 27, max: 28 }); // ยังอดอาหาร
    k.econ.hungryDays = 0;
    const happy0 = k.happiness;
    const q = check();
    expect(q.active).toBeNull();
    expect(q).not.toHaveProperty('progress');
    expect(k.happiness).toBe(Math.min(100, happy0 + 5));
    expect(events.filter((e) => e.type === 'toast').at(-1).message).toContain('ทำภารกิจช่วงต้นครบแล้ว');
    expect(gameState.kingdomLogs.K1[0].text).toContain('ครบทั้ง 12 ข้อ');
    expect(questView(gameState, 'K1')).toBeNull();
    expect(questList(gameState, 'K1').every((x) => x.status === 'done')).toBe(true);
  });

  it('ตรวจทุก QUEST_CHECK_MINUTES นาที (onTick) และ active ที่ไม่รู้จักถูกแก้เป็นข้อถัดไป', () => {
    setPlayer('K1');
    gameState.kingdoms.K1.quest = { active: 'gone', done: [], base: { houses: 2, tiles: 3 }, streak: {} };
    questsSystem.onTick({ ...makeCtx(world), minutes: QUEST_CHECK_MINUTES * 7 + 3 });
    expect(gameState.kingdoms.K1.quest.active).toBe('gone');
    questsSystem.onTick({ ...makeCtx(world), minutes: QUEST_CHECK_MINUTES * 8 });
    expect(gameState.kingdoms.K1.quest).toMatchObject({ active: 'first_house', progress: { cur: 0, max: 1 } });
  });

  it('questView / questList อ่านจาก state อย่างเดียว ได้ข้อความไทยพร้อมแสดง', () => {
    setPlayer('K1');
    check();
    const v = questView(gameState, 'K1');
    expect(v).toEqual({
      id: 'first_house', icon: '🏠', title: 'บ้านหลังใหม่', desc: expect.stringMatching(THAI), progress: { cur: 0, max: 1 }, unit: 'หลัง',
      reward: { wood: 20, stone: 10 }, rewardText: 'ไม้ 20 • หิน 10', goto: { cat: 'build', tab: 'build' }, step: 1, total: 12, doneCount: 0,
    });
    const list = questList(gameState, 'K1');
    expect(list[0]).toMatchObject({ id: 'first_house', status: 'active' });
    expect(list.slice(1).every((x) => x.status === 'locked')).toBe(true);
    expect(rewardText({ gold: 25.4, happiness: 5, mana: 3 })).toBe('ทอง 25 • ความสุข +5');
  });
});

describe('ป้ายกิจกรรมชาวเมือง (agent.activity)', () => {
  it('ทุกรหัสได้ป้ายไทยพร้อมอีโมจิ ไม่มีรหัสอังกฤษหลุด', () => {
    const codes = [
      ...Object.keys(ACTIVITY_LABELS),
      ...['oak', 'pine', 'jungle_tree', 'stone', 'gold_ore', 'berry', 'herb', 'fish'].map((t) => `gather:${t}`),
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
    expect(activityLabel('work:quarry')).toBe('⛏️ สกัดหินที่เหมืองหิน');
    expect(activityLabel('build:house')).toBe('🔨 สร้างบ้าน');
    for (const bad of [undefined, '', 'gather:', 'work:<b>', 'dance', 42]) expect(activityLabel(bad)).toBe(ACTIVITY_LABELS.idle);
  });
});
