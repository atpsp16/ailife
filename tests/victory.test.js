// ผู้ดูแล: ผู้ช่วย2 — ระบบทางชนะ (docs/ENGINE.md §21 ④)
import { beforeEach, describe, expect, it } from 'vitest';
import { BALANCE } from '@/game/config/balance';
import { TECH_TREE } from '@/game/config/buildings';
import { VICTORIES, VICTORY_BY_KIND, VICTORY_KINDS, empireNeed, victoryLabel, victoryNumbers } from '@/game/config/victory';
import { gameState } from '@/game/core/state';
import { clearListeners, EVENTS, on } from '@/game/core/events';
import {
  scanWorld, updateVictory, victoryCheck, victoryFacts, victoryLeader, victorySystem, victoryView, victoryWinner,
} from '@/game/sim/systems/victory';
import { addAgent, freshGame, makeCtx, placeBuilding } from './helpers/econWorld.js';

const THAI = /[฀-๿]/;
// ตัวเลขทดสอบเล็กๆ (ไม่ผูกกับตัวเลขจริงของผู้ช้วย5 ที่ปรับได้เรื่อยๆ)
const TEST_V = Object.freeze({
  economy: { needDays: 3, gold: 100, pop: 3, level4Houses: 1 },
  culture: { needDays: 3, techs: 1, rank3: 1, happiness: 70 },
  peace: { needDays: 3, relation: 60, pop: 3 },
  empire: { needDays: 3, aboveFairShare: 0.2 },
  noticeGapDays: 3,
  countdownDays: 1,
});

let world;
let events;

function ctxWith(v = TEST_V) {
  const ctx = makeCtx(world);
  ctx.balance = { ...BALANCE, victory: v };
  return ctx;
}

/** เดินไปเที่ยงคืนถัดไปแล้วตรวจทางชนะ */
function nextDay(v = TEST_V) {
  gameState.minutes += 1440;
  return updateVictory(ctxWith(v));
}

/** K1 ครบทาง economy ของ TEST_V: ทอง 100+, ชาวเมือง 3+, บ้านระดับ 4 ≥ 1 */
function makeRich(kId = 'K1') {
  gameState.kingdoms[kId].resources.gold = 150;
  placeBuilding(world, kId, 'house', { level: 4 });
}

const of = (type) => events.filter((e) => e.type === type);

beforeEach(() => {
  clearListeners();
  ({ world } = freshGame());
  events = [];
  on(EVENTS.TOAST, (e) => events.push({ type: 'toast', ...e }));
  on(EVENTS.LOG, (e) => events.push({ type: 'log', ...e }));
  on(EVENTS.VICTORY, (e) => events.push({ type: 'victory', ...e }));
  placeBuilding(world, 'K1', 'townhall');
  for (let i = 0; i < 4; i++) addAgent(world, 'K1');
  placeBuilding(world, 'K2', 'townhall');
  for (let i = 0; i < 4; i++) addAgent(world, 'K2');
  gameState.kingdoms.K1.resources.gold = 10;
  gameState.kingdoms.K2.resources.gold = 10;
  gameState.wars = [];
  gameState.victory = null;
  // K3 (ไม่มีชาวเมือง) ถือที่ดินว่างไว้ 20 ช่อง ไม่ให้ทางจักรวรรดิผ่านเองในโลกเล็กๆ นี้
  for (const t of world.grid.flat().filter((x) => !x.owner).slice(-20)) t.owner = 'K3';
});

describe('config/victory.js', () => {
  it('4 ทาง ลำดับคงที่ มีไอคอน/ชื่อไทย/คำอธิบาย และตัวเลขใน BALANCE.victory (ผู้ช้วย5) ครบ', () => {
    expect(VICTORY_KINDS).toEqual(['economy', 'culture', 'peace', 'empire']);
    expect(VICTORIES.map((v) => v.kind)).toEqual(VICTORY_KINDS);
    for (const def of VICTORIES) {
      expect(def.icon).toBeTruthy();
      expect(def.title).toMatch(THAI);
      expect(def.blurb).toMatch(THAI);
      const V = victoryNumbers(def.kind);
      expect(V.needDays, def.kind).toBeGreaterThan(0);
      expect(def.desc(V, 3)).toMatch(THAI);
      expect(def.desc(V, 3)).not.toMatch(/undefined|NaN/);
    }
    expect(victoryLabel('economy')).toBe('💰 นครทองคำ');
    expect(VICTORY_BY_KIND.peace.title).toBe('สันติภาพ');
    expect(victoryLabel('nope')).toBe('ทางชนะ');
  });

  it('จักรวรรดิ: ส่วนแบ่งดินแดน ≥ 1/จำนวนอาณาจักร + aboveFairShare (3 เมือง 53%, 5 เมือง 40%) | territoryShare = สัดส่วนแผนที่แทน', () => {
    expect(Math.round(empireNeed({ aboveFairShare: 0.2 }, 3) * 100)).toBe(53);
    expect(Math.round(empireNeed({ aboveFairShare: 0.2 }, 5) * 100)).toBe(40);
    expect(empireNeed({ territoryShare: 0.35 }, 3)).toBe(0.35);
  });

  it('ctx.balance ทับตัวเลขได้ (probe/batch ปรับค่าได้โดยไม่แก้ config)', () => {
    expect(victoryNumbers('economy', { victory: TEST_V }).gold).toBe(100);
    expect(victoryNumbers('economy').gold).toBe(BALANCE.victory.economy.gold);
  });
});

describe('ข้อเท็จจริง + เงื่อนไข', () => {
  it('scanWorld/victoryFacts: ทอง ชาวเมือง บ้านระดับ 4 ปรมาจารย์ ดินแดน สงครามที่ยังไม่จบ', () => {
    makeRich();
    addAgent(world, 'K1', { profession: 'chef', rank: 3 });
    addAgent(world, 'K1', { profession: 'chef', rank: 2 });
    gameState.wars = [
      { id: 'war_1', attacker: 'K2', defender: 'K1', status: 'declared', allies: { attacker: [], defender: [] } },
      { id: 'war_2', attacker: 'K1', defender: 'K2', status: 'won', allies: { attacker: [], defender: [] } },
    ];
    const f = victoryFacts(gameState, scanWorld(world), 'K1');
    expect(f).toMatchObject({ gold: 150, pop: 6, level4Houses: 1, rank3: 1, wars: 1, rivals: 1, kingdoms: 3 });
    expect(f.ownedShare).toBeCloseTo(2 / 23); // K1 2 ช่อง (ศาลากลาง + บ้าน) จาก 23 ช่องที่มีเจ้าของ
    // K3 ไม่มีชาวเมือง = ไม่นับเป็นคู่แข่ง (ทางสันติภาพไม่ต้องคืนดีกับเมืองที่ไม่เหลือใคร)
    expect(victoryFacts(gameState, scanWorld(world), 'K2').rivals).toBe(1);
  });

  it('victoryCheck: ข้อความไทยทีละบรรทัด ความคืบหน้า = เฉลี่ยแต่ละข้อ (ยังไม่ครบสูงสุด 99) ครบ = 100', () => {
    const ctx = ctxWith();
    const before = victoryCheck(ctx, 'K1', 'economy');
    expect(before.ok).toBe(false);
    expect(before.checks.map((c) => c.text)).toEqual(['ทองในคลัง 10/100', 'ชาวเมือง 4/3 คน', 'บ้านระดับ 4 0/1 หลัง']);
    expect(before.value).toBe(Math.floor(((0.1 + 1 + 0) / 3) * 100));
    makeRich();
    const after = victoryCheck(ctxWith(), 'K1', 'economy');
    expect(after).toMatchObject({ ok: true, value: 100 });
    expect(after.checks.every((c) => c.ok)).toBe(true);
    expect(victoryCheck(ctx, 'K1', 'nope')).toBeNull();
  });

  it('สันติภาพ: ความสัมพันธ์กับทุกเมืองที่ยังอยู่ ≥ เกณฑ์ + ไม่มีสงคราม | สงครามที่ยังไม่จบ = ไม่ผ่าน', () => {
    gameState.relations['K1-K2'] = 70;
    expect(victoryCheck(ctxWith(), 'K1', 'peace').ok).toBe(true);
    gameState.wars = [{ id: 'war_3', attacker: 'K3', defender: 'K2', status: 'declared', allies: { attacker: [], defender: ['K1'] } }];
    const r = victoryCheck(ctxWith(), 'K1', 'peace');
    expect(r.ok).toBe(false);
    expect(r.checks.find((c) => !c.ok).text).toBe('ยังมีสงคราม 1 ครั้ง');
    gameState.wars = [];
    gameState.relations['K1-K2'] = 40;
    expect(victoryCheck(ctxWith(), 'K1', 'peace').checks[0].text).toBe('ความสัมพันธ์ต่ำสุดกับอาณาจักรอื่น 40/60');
  });

  it('จักรวรรดิ: นับส่วนแบ่งของช่องที่มีเจ้าของ', () => {
    expect(victoryCheck(ctxWith(), 'K1', 'empire').ok).toBe(false); // 1/22 ช่อง
    for (const t of world.grid.flat().filter((x) => !x.owner).slice(0, 40)) t.owner = 'K1';
    const r = victoryCheck(ctxWith(), 'K1', 'empire');
    expect(r.ok).toBe(true); // 41/62 ช่อง
    expect(r.checks[0].text).toBe(`ส่วนแบ่งดินแดน ${Math.floor((41 / 62) * 100)}% / 53%`);
  });

  it('วัฒนธรรม: techs null = ต้องวิจัยครบทุกวิทยาการ', () => {
    gameState.kingdoms.K1.techs = [TECH_TREE[0].id];
    const v = { ...TEST_V, culture: { needDays: 3, techs: null, rank3: 0, happiness: 0 } };
    const r = victoryCheck(ctxWith(v), 'K1', 'culture');
    expect(r.checks[0]).toMatchObject({ cur: 1, need: TECH_TREE.length, ok: false });
  });
});

describe('ระบบ (onDay)', () => {
  it('นับวันติดกัน → ประกาศเข้าเงื่อนไข → นับถอยหลัง → ชนะ: gameState.victory + EVENTS.VICTORY + toast ทุกคน', () => {
    makeRich();
    expect(nextDay()).toBeNull();
    expect(gameState.kingdoms.K1.victoryProgress.economy).toMatchObject({ streak: 1, value: 100 });
    expect(of('toast').at(-1).message).toMatch(/^⚠️ \[.+\] เข้าเงื่อนไขทางชนะ 💰 นครทองคำ ครบแล้ว — ถ้ารักษาไว้ได้ครบ 3 วันจะชนะ$/);
    expect(of('toast').at(-1).kingdomId).toBeUndefined(); // ประกาศถึงทุกคน
    expect(nextDay()).toBeNull();
    expect(of('toast').at(-1).message).toMatch(/^⏳ อีก 1 วัน \[.+\] จะชนะแบบ 💰 นครทองคำ/);
    const won = nextDay();
    expect(won).toEqual({ kingdomId: 'K1', kind: 'economy' });
    const day = gameState.victory.day;
    expect(gameState.victory).toEqual({ kingdomId: 'K1', kind: 'economy', day });
    const v = of('victory');
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ kingdomId: 'K1', kind: 'economy', day, title: 'นครทองคำ' });
    expect(v[0].text).toBe(`🏆 [${gameState.kingdoms.K1.name}] ชนะแบบ 💰 นครทองคำ ในวันที่ ${day}!`);
    expect(gameState.eventLogs.some((e) => e.text === v[0].text)).toBe(true);
  });

  it('ชนะแล้ว: ไม่มีผู้ชนะใหม่และไม่ประกาศอีก แต่ความคืบหน้ายังนับต่อ', () => {
    makeRich();
    for (let i = 0; i < 3; i++) nextDay();
    expect(gameState.victory.kingdomId).toBe('K1');
    makeRich('K2');
    const toastsBefore = of('toast').length;
    for (let i = 0; i < 4; i++) expect(nextDay()).toBeNull();
    expect(gameState.victory.kingdomId).toBe('K1');
    expect(of('victory')).toHaveLength(1);
    expect(of('toast')).toHaveLength(toastsBefore);
    expect(gameState.kingdoms.K2.victoryProgress.economy.streak).toBe(4);
  });

  it('หลุดเงื่อนไข = เริ่มนับใหม่ (+ บันทึกเมื่อรักษาได้ ≥ 2 วัน) | ประกาศเข้าเงื่อนไขซ้ำได้เมื่อห่าง noticeGapDays วัน', () => {
    makeRich();
    nextDay();
    nextDay();
    gameState.kingdoms.K1.resources.gold = 0;
    nextDay();
    expect(gameState.kingdoms.K1.victoryProgress.economy.streak).toBe(0);
    expect(gameState.eventLogs.some((e) => /^📉 \[.+\] หลุดเงื่อนไขทางชนะ 💰 นครทองคำ \(รักษาไว้ได้ 2 วัน\)$/.test(e.text))).toBe(true);
    const near = () => of('toast').filter((t) => t.message.startsWith('⚠️')).length;
    expect(near()).toBe(1);
    gameState.kingdoms.K1.resources.gold = 150;
    nextDay(); // วันที่ 4 นับจากประกาศครั้งแรก → ห่าง 3 วัน ประกาศได้
    expect(near()).toBe(2);
    gameState.kingdoms.K1.resources.gold = 0;
    nextDay();
    gameState.kingdoms.K1.resources.gold = 150;
    nextDay(); // ห่างครั้งก่อน 2 วัน → ไม่ประกาศซ้ำ (กันกระพริบ)
    expect(near()).toBe(2);
    expect(gameState.kingdoms.K1.victoryProgress.economy.streak).toBe(1);
  });

  it('เมือง AI ก็ชนะได้ | ไม่มีชาวเมืองเหลือ = ไม่นับ', () => {
    makeRich('K2');
    for (let i = 0; i < 3; i++) nextDay();
    expect(gameState.victory).toMatchObject({ kingdomId: 'K2', kind: 'economy' });
    // K3 ไม่มีชาวเมือง: ทุกทางเป็น 0 แม้มีทอง
    expect(gameState.kingdoms.K3.victoryProgress.economy).toEqual({ streak: 0, value: 0 });
  });

  it('ครบพร้อมกันหลายเมือง: ตัดสินแน่นอน (ความคืบหน้ารวมมากกว่าชนะ) อีกเมืองได้บันทึกบอก', () => {
    makeRich('K1');
    makeRich('K2');
    gameState.kingdoms.K2.happiness = 95; // ทางอื่นของ K2 ไปได้ไกลกว่า
    gameState.kingdoms.K2.techs = TECH_TREE.map((t) => t.id);
    for (let i = 0; i < 3; i++) nextDay();
    expect(gameState.victory.kingdomId).toBe('K2');
    expect((gameState.kingdomLogs.K1 ?? []).some((e) => e.text.startsWith('🥈'))).toBe(true);
  });

  it('onReset: เมืองที่ยังไม่มีกล่อง → ใส่ความคืบหน้าปัจจุบัน วันติดกัน 0 | กล่องเดิมไม่แตะ (ผลหลังโหลด = เล่นต่อเนื่อง)', () => {
    makeRich();
    gameState.kingdoms.K2.victoryProgress = { economy: { streak: 2, value: 40, noticeDay: 3 } };
    delete gameState.kingdoms.K1.victoryProgress;
    victorySystem.onReset(ctxWith());
    expect(gameState.kingdoms.K1.victoryProgress.economy).toEqual({ streak: 0, value: 100 });
    expect(Object.keys(gameState.kingdoms.K1.victoryProgress)).toEqual(VICTORY_KINDS);
    expect(gameState.kingdoms.K2.victoryProgress).toEqual({ economy: { streak: 2, value: 40, noticeDay: 3 } });
  });

  it('ผลเหมือนเดิมทุกครั้ง (ไม่ใช้ rng)', () => {
    makeRich();
    const run = () => {
      const ctx = ctxWith();
      ctx.rng = { next: () => { throw new Error('ไม่ควรใช้ rng'); } };
      gameState.minutes += 1440;
      return updateVictory(ctx);
    };
    expect(() => run()).not.toThrow();
  });
});

describe('ข้อมูลให้ UI / AI (pure)', () => {
  it('victoryView: 4 แถวลำดับคงที่ | ส่ง world = เงื่อนไขทีละบรรทัดสด | ไม่ส่ง = ค่าที่เก็บไว้ (checks ว่าง) | ไม่แก้ state', () => {
    makeRich();
    nextDay(BALANCE.victory);
    const snapshot = JSON.stringify(gameState);
    const live = victoryView(gameState, 'K1', world);
    expect(live.map((r) => r.kind)).toEqual(VICTORY_KINDS);
    const eco = live[0];
    expect(eco).toMatchObject({ icon: '💰', title: 'นครทองคำ', progress: { max: 100, days: 0, needDays: BALANCE.victory.economy.needDays } });
    expect(eco.desc).toMatch(new RegExp(`รักษาไว้ติดกัน ${BALANCE.victory.economy.needDays} วัน$`));
    expect(eco.checks.length).toBeGreaterThan(0);
    for (const c of eco.checks) expect(c.text).toMatch(THAI);
    const stored = victoryView(gameState, 'K1');
    expect(stored[0].checks).toEqual([]);
    expect(stored[0].progress.cur).toBe(gameState.kingdoms.K1.victoryProgress.economy.value);
    expect(JSON.stringify(gameState)).toBe(snapshot);
    expect(victoryView(gameState, 'K9')).toEqual([]);
  });

  it('leader / victoryLeader: เมืองที่ไปได้ไกลสุด (รวมวันติดกัน) เรียงจากใกล้ชนะสุด', () => {
    makeRich('K2');
    nextDay();
    nextDay();
    const rows = victoryLeader(gameState);
    expect(rows).toHaveLength(3 * VICTORY_KINDS.length);
    expect(rows[0]).toMatchObject({ kingdomId: 'K2', kind: 'economy', streak: 2, needDays: BALANCE.victory.economy.needDays });
    for (let i = 1; i < rows.length; i++) expect(rows[i - 1].share).toBeGreaterThanOrEqual(rows[i].share);
    expect(rows[0].share).toBeGreaterThan(0);
    expect(rows[0].share).toBeLessThanOrEqual(1);
    const eco = victoryView(gameState, 'K1', world)[0];
    expect(eco.leader).toEqual({ kingdomId: 'K2', name: gameState.kingdoms.K2.name, value: 100, days: 2 });
  });

  it('victoryWinner: null ก่อนมีผู้ชนะ | หลังชนะ = ข้อความพร้อมแสดง', () => {
    expect(victoryWinner(gameState)).toBeNull();
    gameState.victory = { kingdomId: 'K2', kind: 'peace', day: 80 };
    expect(victoryWinner(gameState)).toEqual({
      kingdomId: 'K2', name: gameState.kingdoms.K2.name, kind: 'peace', icon: '🕊️', title: 'สันติภาพ', day: 80,
      text: `🏆 [${gameState.kingdoms.K2.name}] ชนะแบบ 🕊️ สันติภาพ ในวันที่ 80!`,
    });
    gameState.victory = { kingdomId: 'K2', kind: 'bogus', day: 80 };
    expect(victoryWinner(gameState)).toBeNull();
  });
});
