import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { BALANCE } from '@/game/config/balance';
import { gameState } from '@/game/core/state';
import { clearListeners, on, EVENTS } from '@/game/core/events';
import { executeCommand } from '@/game/commands';
import { PROFESSIONS, RANK_LABELS, getAgentRankTitle, professionLabel, rankLabel } from '@/game/config/professions';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { awardWorkXp, gatherMultiplier, professionSlots, professionsSystem } from '@/game/sim/systems/professions';
import { economySystem } from '@/game/sim/systems/economy';
import { addAgent, freshGame, placeBuilding, registerEconSystems, runDays } from './helpers/econWorld.js';

let world;
let ctx;
const K = () => gameState.kingdoms.K1;

beforeEach(async () => {
  clearListeners();
  ({ world, ctx } = freshGame());
  await registerEconSystems();
  K().resources = { food: 200, wood: 200, stone: 200, gold: 200, herbs: 50 };
});

describe('assignProfession', () => {
  it('ต้องมีโรงเรียนและอาคารประจำอาชีพ (QA: เดิมเป็นหมอได้โดยไม่มีโรงพยาบาล)', () => {
    const a = addAgent(world, 'K1');
    let r = executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'doctor' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('โรงเรียน');
    placeBuilding(world, 'K1', 'school');
    r = executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'doctor' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('โรงพยาบาล');
    placeBuilding(world, 'K1', 'hospital');
    r = executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'doctor' });
    expect(r.ok).toBe(true);
    expect(a.profession).toBe('doctor');
    expect(a.job).toBe(PROFESSIONS.doctor.job);
    expect(K().resources.gold).toBe(195);
  });

  it('ตำแหน่งจำกัดตามจำนวนอาคาร เด็กฝึกไม่ได้ และ dryRun ไม่แก้ state', () => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'restaurant');
    const kids = addAgent(world, 'K1', { age: 8 });
    expect(executeCommand('K1', 'assignProfession', { agentId: kids.id, profession: 'chef' }).reason).toContain('เด็ก');
    const cooks = [0, 1, 2, 3].map(() => addAgent(world, 'K1'));
    expect(executeCommand('K1', 'assignProfession', { agentId: cooks[0].id, profession: 'chef' }, { dryRun: true }).ok).toBe(true);
    expect(cooks[0].profession).toBe('villager');
    for (const c of cooks.slice(0, 3)) expect(executeCommand('K1', 'assignProfession', { agentId: c.id, profession: 'chef' }).ok).toBe(true);
    const r = executeCommand('K1', 'assignProfession', { agentId: cooks[3].id, profession: 'chef' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('เต็ม');
    expect(professionSlots(ctx(), 'K1', 'chef')).toEqual({ used: 3, max: 3 });
  });

  it('ชาวเมืองของเมืองอื่น / อาชีพที่ไม่รู้จัก / ค่าฝึกไม่พอ', () => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'townhall');
    const other = addAgent(world, 'K2');
    const a = addAgent(world, 'K1');
    expect(executeCommand('K1', 'assignProfession', { agentId: other.id, profession: 'office' }).ok).toBe(false);
    expect(executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'wizard' }).ok).toBe(false);
    expect(executeCommand('K1', 'assignProfession', { agentId: a.id, profession: '__proto__' }).ok).toBe(false);
    K().resources.gold = 1;
    const r = executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'office' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ทอง');
  });
});

describe('การเลื่อนขั้น (QA 12: เดิมถึง Master ใน 12 ชั่วโมงเกม)', () => {
  it('มีโรงเรียน: ขั้น 2 ในวันที่ 8, Master ราววันที่ 28 จาก XP รายวันอย่างเดียว', () => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'fishing_dock');
    const a = addAgent(world, 'K1');
    expect(executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'fisherman' }).ok).toBe(true);
    const chance = BALANCE.economy.events.dailyChance;
    BALANCE.economy.events.dailyChance = 0; // ไม่ให้เหตุการณ์นักปราชญ์ (+XP) มาปน
    onTestFinished(() => { BALANCE.economy.events.dailyChance = chance; });
    gameState.minutes = 0;
    runDays(7);
    expect(a.rank).toBe(1);
    expect(a.achProgress).toBeGreaterThan(80);
    runDays(1);
    expect(a.rank).toBe(2);
    runDays(18);
    expect(a.rank).toBe(2);
    runDays(3);
    expect(a.rank).toBe(3);
    expect(a.achProgress).toBe(100);
    expect(gameState.eventLogs.some((l) => l.text.includes('เลื่อนขั้น'))).toBe(true);
  });

  it('awardWorkXp ให้ XP ต่อการทำงาน แต่ไม่ให้ถ้าอาคารประจำอาชีพหายไป', () => {
    placeBuilding(world, 'K1', 'school');
    const dock = placeBuilding(world, 'K1', 'fishing_dock');
    const a = addAgent(world, 'K1');
    executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'fisherman' });
    awardWorkXp(ctx(), a);
    expect(a.profXp).toBe(1.5);
    for (const col of world.grid) for (const t of col) if (t.building === dock) t.building = null;
    world.buildingsVersion++;
    awardWorkXp(ctx(), a);
    expect(a.profXp).toBe(1.5);
  });

  it('เซฟเก่าที่มีแต่ achProgress แปลงเป็น XP ตอนได้ XP ครั้งแรก และอาชีพที่ไม่รู้จักกลายเป็นชาวบ้าน', () => {
    placeBuilding(world, 'K1', 'restaurant');
    const a = addAgent(world, 'K1', { profession: 'chef', rank: 1, achProgress: 50 });
    const b = addAgent(world, 'K1', { profession: 'pirate', rank: 7 });
    professionsSystem.onReset(ctx());
    expect(b.profession).toBe('villager');
    expect(b.rank).toBe(3);
    awardWorkXp(ctx(), a, 1);
    expect(a.profXp).toBe(61);
    expect(a.achProgress).toBe(50);
  });

  it('onReset ไม่เติมฟิลด์ให้ชาวเมืองที่ไม่มี (เซฟ/โหลดต้องได้ state เท่ากับเดินรวดเดียว)', () => {
    const a = addAgent(world, 'K1');
    delete a.profXp;
    const before = JSON.stringify(world.agents);
    professionsSystem.onReset(ctx());
    expect(JSON.stringify(world.agents)).toBe(before);
  });
});

describe('โบนัสตรงกับคำอธิบาย', () => {
  it('ชาวประมง Lv.2 เก็บอาหาร +60% (คำอธิบายบอกต่อขั้น +30%)', () => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'fishing_dock');
    const a = addAgent(world, 'K1');
    executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'fisherman' });
    a.rank = 2;
    K().happiness = 60;
    K().unrest = 0;
    expect(gatherMultiplier(ctx(), a, 'food')).toBe(1.6);
    expect(gatherMultiplier(ctx(), a, 'wood')).toBe(1);
    expect(PROFESSIONS.fisherman.bonusDesc).toContain('เก็บอาหาร +30%');
  });

  it('เชฟ Lv.1 เพิ่มผลผลิตร้านอาหาร 1 หลัง +20%', () => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'restaurant');
    for (let i = 0; i < 6; i++) addAgent(world, 'K1');
    K().happiness = 60;
    K().unrest = 0;
    gameState.minutes = 1440 * 3;
    economySystem.onDay(ctx());
    const base = K().econ.summary.production.food;
    const chef = world.agents[0];
    executeCommand('K1', 'assignProfession', { agentId: chef.id, profession: 'chef' });
    economySystem.onDay(ctx());
    expect(K().econ.summary.production.food).toBeCloseTo(base * 1.2, 1);
    expect(BUILDING_BLUEPRINTS.restaurant.desc).toContain(`อาหาร ${BUILDING_BLUEPRINTS.restaurant.yield.food}`);
  });
});

describe('ค่าจ้างมืออาชีพ (ทางใช้ทองช่วงท้ายเกม)', () => {
  const W = () => BALANCE.economy.professions.wagePerRank;
  const day = (n) => { gameState.minutes = 1440 * n; economySystem.onDay(ctx()); };
  let chefs;
  beforeEach(() => {
    placeBuilding(world, 'K1', 'school');
    placeBuilding(world, 'K1', 'restaurant');
    for (let i = 0; i < 8; i++) addAgent(world, 'K1');
    chefs = [1, 2, 3].map((rank) => addAgent(world, 'K1', { profession: 'chef', rank, profXp: 0 }));
    K().happiness = 60;
    K().unrest = 0;
    K().tax = 0; // ไม่มีรายรับทองระหว่างวัน → คุมได้ว่าจ่ายค่าจ้างได้เท่าไร
  });

  it('จ่ายตามขั้นทุกวัน ลงบัญชีแหล่ง wages และคำอธิบายอาชีพบอกค่าจ้าง', () => {
    K().resources.gold = 100;
    day(3);
    const due = W() * (1 + 2 + 3);
    expect(K().econ.wages).toMatchObject({ due, paid: due, ratio: 1, workers: 3, unpaidDays: 0 });
    expect(K().econ.ledger.out.gold.wages).toBe(due);
    expect(K().econ.summary.wages).toMatchObject({ due, paid: due, ratio: 1 });
    expect(PROFESSIONS.chef.bonusDesc).toContain(`ค่าจ้าง ทอง ${W()}/วัน ต่อขั้น`);
  });

  it('ไม่มีมืออาชีพ = ไม่มีค่าจ้าง', () => {
    for (const c of chefs) c.profession = 'villager';
    K().resources.gold = 100;
    day(3);
    expect(K().econ.wages).toMatchObject({ due: 0, ratio: 1 });
  });

  it('จ่ายไม่ไหว: วันถัดไปโบนัสอาชีพ/XP ลดตามสัดส่วน มีปัจจัยค้างค่าจ้าง และฟื้นเมื่อจ่ายได้ (ไม่มีใครลาออก)', () => {
    K().resources.gold = 100;
    day(3);
    const fullFood = K().econ.summary.production.food;
    const xpFull = chefs[0].profXp;
    // ทองหมด: ค่าจ้างวันนี้ค้างทั้งหมด (เตือนเจ้าของแบบ ownerOnly)
    const toasts = [];
    on(EVENTS.TOAST, (t) => toasts.push(t));
    K().resources.gold = 0;
    day(4);
    expect(K().econ.wages.ratio).toBe(0);
    expect(K().econ.wages.unpaidDays).toBe(1);
    const due = BALANCE.economy.professions.wagePerRank * 6;
    expect(gameState.eventLogs[0].text).toBe(`💰 [${K().name}] จ่ายค่าจ้างมืออาชีพได้ 0% (ค้าง ${Math.ceil(due)} ทอง) โบนัสอาชีพพรุ่งนี้ลดลง`);
    expect(toasts.at(-1)).toMatchObject({ kingdomId: 'K1', tone: 'warn', ownerOnly: true });
    expect(K().econ.mood.factors.find((f) => f.key === 'wages').value).toBe(BALANCE.economy.professions.unpaidWagesHappiness);
    expect(K().econ.mood.unrestFactors.some((f) => f.key === 'wages')).toBe(true);
    // วันถัดไป: โบนัสเชฟ (ผลผลิตร้านอาหาร) หายไป และ XP รายวันไม่ขึ้น
    K().happiness = 60;
    K().unrest = 0;
    const xpBefore = chefs[0].profXp;
    professionsSystem.onDay(ctx());
    expect(chefs[0].profXp).toBe(xpBefore);
    K().resources.gold = 0;
    day(5);
    const baseFood = BUILDING_BLUEPRINTS.restaurant.yield.food;
    expect(K().econ.summary.production.food).toBeCloseTo(baseFood, 1);
    expect(K().econ.summary.production.food).toBeLessThan(fullFood);
    expect(xpFull).toBeGreaterThanOrEqual(0);
    expect(chefs.every((c) => c.profession === 'chef')).toBe(true);
    // มีทองอีกครั้ง → จ่ายครบ → วันถัดไปโบนัสกลับมา
    K().resources.gold = 100;
    day(6);
    expect(K().econ.wages).toMatchObject({ ratio: 1, unpaidDays: 0 });
    K().happiness = 60;
    K().unrest = 0;
    day(7);
    expect(K().econ.summary.production.food).toBeCloseTo(fullFood, 1);
  });

  it('จ่ายได้ครึ่งเดียว → ตัวคูณการเก็บของของมืออาชีพได้โบนัสครึ่งเดียว', () => {
    placeBuilding(world, 'K1', 'fishing_dock');
    const fisher = addAgent(world, 'K1', { profession: 'fisherman', rank: 2 });
    const due = W() * (1 + 2 + 3 + 2);
    K().resources.gold = due / 2 + BUILDING_BLUEPRINTS.school.upkeep.gold; // ค่าบำรุงอาคารถูกหักก่อนค่าจ้าง
    day(3);
    expect(K().econ.wages.ratio).toBe(0.5);
    K().happiness = 60;
    K().unrest = 0;
    expect(gatherMultiplier(ctx(), fisher, 'food')).toBeCloseTo(1 + 0.6 * 0.5, 2);
  });
});

describe('ชื่ออาชีพบนจอ: ชื่อเดียวทุกที่ + ยศต่อท้าย (playtest: ช่องเลือกกับ toast ไม่ตรงกัน)', () => {
  it('ป้ายเต็ม = "ชื่ออาชีพ (ยศ)" ทุกอาชีพ ชาวบ้านไม่มียศ ไม่มี Lv./Master เหลือ', () => {
    expect(RANK_LABELS).toEqual(['ฝึกหัด', 'ชำนาญการ', 'ปรมาจารย์']);
    expect(professionLabel('office', 1)).toBe('เจ้าหน้าที่การคลัง (ฝึกหัด)');
    expect(professionLabel('chef', 2)).toBe('เชฟ (ชำนาญการ)');
    expect(professionLabel('doctor', 3)).toBe('แพทย์ (ปรมาจารย์)');
    expect(professionLabel('villager', 3)).toBe('ชาวบ้านทั่วไป');
    expect(professionLabel('ไม่มีจริง', 1)).toBe('ชาวบ้านทั่วไป');
    expect(rankLabel(0)).toBe('ฝึกหัด');
    expect(rankLabel(9)).toBe('ปรมาจารย์');
    for (const p of Object.values(PROFESSIONS)) {
      for (const [i, label] of p.ranks.entries()) {
        expect(label.startsWith(p.title), label).toBe(true);
        expect(label).not.toMatch(/Lv\.|Master/);
        expect(getAgentRankTitle({ profession: p.id, rank: i + 1 })).toBe(label);
      }
      expect(p.bonusDesc).not.toMatch(/Lv\./);
    }
  });

  it('toast ตอนฝึกใช้ชื่อเดียวกับช่องเลือก (title) + "(ฝึกหัด)"', () => {
    placeBuilding(world, 'K1', 'townhall');
    placeBuilding(world, 'K1', 'school');
    const a = addAgent(world, 'K1');
    K().resources.gold = 50;
    const res = executeCommand('K1', 'assignProfession', { agentId: a.id, profession: 'office' });
    expect(res.ok, res.reason).toBe(true);
    expect(res.message).toContain(`"${PROFESSIONS.office.title} (ฝึกหัด)"`);
  });
});
