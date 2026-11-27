import { beforeEach, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners } from '@/game/core/events';
import { executeCommand } from '@/game/commands';
import { TECH_TREE } from '@/game/config/buildings';
import { researchOptions } from '@/game/sim/systems/research';
import { buildingCost, economySystem, storageCap } from '@/game/sim/systems/economy';
import { gatherMultiplier } from '@/game/sim/systems/professions';
import { hunterAttack } from '@/game/sim/systems/guild';
import { addAgent, freshGame, placeBuilding, registerEconSystems } from './helpers/econWorld.js';

let world;
let ctx;
const K = () => gameState.kingdoms.K1;

beforeEach(async () => {
  clearListeners();
  ({ world, ctx } = freshGame());
  await registerEconSystems();
  K().resources = { food: 200, wood: 200, stone: 200, gold: 300, herbs: 50 };
  K().happiness = 60;
  K().unrest = 0;
});

/** ผลิตอาหาร/สมุนไพร 1 วันในฤดูที่กำหนด คืน production ของวัน */
function produce(dayIndex) {
  gameState.minutes = dayIndex * 1440 + 1440;
  K().happiness = 60;
  K().unrest = 0;
  economySystem.onDay(ctx());
  return K().econ.summary.production;
}

describe('research', () => {
  it('จ่ายราคา ต้องมีเทคก่อนหน้า/อาคารที่ต้องใช้ และวิจัยซ้ำไม่ได้', () => {
    expect(executeCommand('K1', 'research', { techId: 'greenhouse' }).reason).toContain('เกษตรกรรมขั้นสูง');
    expect(executeCommand('K1', 'research', { techId: 'anti_corrupt' }).reason).toContain('โรงเรียน');
    expect(executeCommand('K1', 'research', { techId: 'nope' }).ok).toBe(false);
    expect(executeCommand('K1', 'research', { techId: 'agriculture' }, { dryRun: true }).ok).toBe(true);
    expect(K().techs).toEqual([]);
    expect(executeCommand('K1', 'research', { techId: 'agriculture' }).ok).toBe(true);
    expect(K().resources.gold).toBe(280);
    expect(executeCommand('K1', 'research', { techId: 'agriculture' }).ok).toBe(false);
    expect(executeCommand('K1', 'research', { techId: 'greenhouse' }).ok).toBe(true);
    K().resources.gold = 0;
    const r = executeCommand('K1', 'research', { techId: 'tools' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('ขาด ทอง');
    const opts = researchOptions(ctx(), 'K1');
    expect(opts.length).toBe(TECH_TREE.length);
    expect(opts.find((o) => o.id === 'agriculture').done).toBe(true);
  });
});

describe('ทุกเทคมีผลจริง (QA 8: masonry เดิมไม่มีผล)', () => {
  beforeEach(() => {
    for (let i = 0; i < 12; i++) addAgent(world, 'K1');
  });

  it('agriculture: ฟาร์ม +30% แต่ไม่เพิ่มท่าเรือประมง', () => {
    placeBuilding(world, 'K1', 'farm');
    placeBuilding(world, 'K1', 'fishing_dock');
    const before = produce(0).food; // ฤดูใบไม้ผลิ ฟาร์ม 14 + ท่าเรือ 10
    K().techs = ['agriculture'];
    const after = produce(1).food;
    expect(after - before).toBeCloseTo(14 * 0.3, 1);
  });

  it('greenhouse: ฟาร์มยังผลิต 60% ในฤดูหนาว', () => {
    placeBuilding(world, 'K1', 'farm');
    expect(produce(21).food || 0).toBe(0); // วันที่ 22 = ฤดูหนาว
    K().techs = ['agriculture', 'greenhouse'];
    expect(produce(22).food).toBeCloseTo(14 * 1.3 * 0.6, 1);
  });

  it('masonry: ลดราคาบ้านหิน/คฤหาสน์ และความสบายจากบ้านเพิ่ม', () => {
    placeBuilding(world, 'K1', 'stone_house');
    placeBuilding(world, 'K1', 'stone_house');
    produce(0);
    const comfort = K().econ.mood.factors.find((f) => f.key === 'comfort').value;
    K().techs = ['masonry'];
    produce(1);
    expect(K().econ.mood.factors.find((f) => f.key === 'comfort').value).toBeGreaterThan(comfort);
    expect(buildingCost(ctx(), 'K1', 'stone_house').stone).toBeLessThan(30);
  });

  it('anti_corrupt: คอร์รัปชันเหลือ 2%', () => {
    K().tax = 20;
    produce(0);
    expect(K().econ.summary.tax.corruption).toBe(0.08);
    K().techs = ['anti_corrupt'];
    produce(1);
    expect(K().econ.summary.tax.corruption).toBe(0.02);
  });

  it('granary: คลัง +25% และของเน่าช้าลง', () => {
    const cap = storageCap(ctx(), 'K1').food;
    K().techs = ['granary'];
    expect(storageCap(ctx(), 'K1').food).toBe(Math.floor(cap * 1.25));
  });

  it('tools: โรงตัดไม้ +25% และเก็บของ +15%', () => {
    placeBuilding(world, 'K1', 'lumber_camp');
    const before = produce(0).wood;
    const a = world.agents[0];
    const g = gatherMultiplier(ctx(), a, 'wood');
    K().techs = ['tools'];
    expect(produce(1).wood).toBeCloseTo(before * 1.25, 1);
    expect(gatherMultiplier(ctx(), a, 'wood')).toBeCloseTo(g * 1.15, 2);
  });

  it('herbal_medicine: สวนสมุนไพร +50%', () => {
    placeBuilding(world, 'K1', 'herb_garden');
    const before = produce(7).herbs; // ฤดูร้อน
    K().techs = ['herbal_medicine'];
    expect(produce(8).herbs).toBeCloseTo(before * 1.5, 1);
  });

  it('weaponry: นักผจญภัยตีแรงขึ้น 40%', () => {
    const before = hunterAttack(ctx(), K());
    K().techs = ['tools', 'weaponry'];
    expect(hunterAttack(ctx(), K())).toBeCloseTo(before * 1.4, 2);
  });
});
