import { beforeEach, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners, on, EVENTS } from '@/game/core/events';
import { executeCommand } from '@/game/commands';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { BALANCE } from '@/game/config/balance';
import * as health from '@/game/sim/systems/health';
import { guildInfo, guildSystem, lastRaid, pickHuntTask, spawnMonster } from '@/game/sim/systems/guild';
import { foodNeedPerDay, storageCap } from '@/game/sim/systems/economy';
import { simulation } from '@/game/sim/Simulation';
import { addAgent, freshGame, placeBuilding, registerEconSystems } from './helpers/econWorld.js';

let world;
let ctx;
const K = () => gameState.kingdoms.K1;
const town = () => KINGDOM_SPAWNS.K1;

function monster(type, gx, gy) {
  const def = BALANCE.guild.monsterTypes.find((m) => m.type === type);
  const m = { id: `mon_t_${type}_${gx}_${gy}`, type, name: def.name, gx, gy, hp: def.hp, maxHp: def.hp, atk: def.atk, tier: def.tier, hitFlash: 0, animOffset: 0 };
  world.monsters.push(m);
  guildSystem.onReset(ctx());
  return m;
}

beforeEach(async () => {
  clearListeners();
  ({ world, ctx } = freshGame());
  await registerEconSystems();
  K().resources = { food: 100, wood: 100, stone: 100, gold: 100, herbs: 20 };
  gameState.minutes = 600; // 10:00 กลางวัน
});

describe('recruitGuild / toggleHunt (QA 13: เดิมล่าได้โดยไม่มีกิลด์)', () => {
  it('ต้องมีอาคารกิลด์ ผู้ใหญ่ที่แข็งแรง จ่ายค่าอุปกรณ์ และกิลด์มีที่ว่าง', () => {
    const a = addAgent(world, 'K1');
    let r = executeCommand('K1', 'recruitGuild', { agentId: a.id });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('กิลด์');
    expect(executeCommand('K1', 'toggleHunt', { on: true }).ok).toBe(false);

    placeBuilding(world, 'K1', 'guild_hall');
    expect(executeCommand('K1', 'toggleHunt', { on: true }).reason).toContain('สมาชิก');
    expect(executeCommand('K1', 'recruitGuild', { agentId: addAgent(world, 'K1', { age: 9 }).id }).reason).toContain('เด็ก');
    expect(executeCommand('K1', 'recruitGuild', { agentId: addAgent(world, 'K1', { isSick: true }).id }).ok).toBe(false);
    r = executeCommand('K1', 'recruitGuild', { agentId: a.id });
    expect(r.ok).toBe(true);
    expect(a.inGuild).toBe(true);
    expect(K().resources.gold).toBe(95);

    const max = guildInfo(ctx(), 'K1').maxMembers;
    for (let i = 1; i < max; i++) expect(executeCommand('K1', 'recruitGuild', { agentId: addAgent(world, 'K1').id }).ok).toBe(true);
    r = executeCommand('K1', 'recruitGuild', { agentId: addAgent(world, 'K1').id });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('เต็ม');

    expect(executeCommand('K1', 'toggleHunt', { on: true }).ok).toBe(true);
    expect(K().huntMode).toBe(true);
    expect(executeCommand('K1', 'toggleHunt', { on: true }).ok).toBe(false);
    expect(executeCommand('K1', 'toggleHunt', {}).ok).toBe(true);
    expect(K().huntMode).toBe(false);
    expect(executeCommand('K1', 'recruitGuild', { agentId: a.id, leave: true }).ok).toBe(true);
    expect(a.inGuild).toBe(false);
  });
});

describe('pickHuntTask: ล่าไม่ทิ้งงานทั้งเมือง', () => {
  it('เฉพาะสมาชิกกิลด์ ป้องกันเมืองเสมอ ล่าไกลเฉพาะโหมดล่าตอนกลางวัน', () => {
    placeBuilding(world, 'K1', 'guild_hall');
    const villager = addAgent(world, 'K1', { gx: town().gx, gy: town().gy });
    const hunter = addAgent(world, 'K1', { gx: town().gx, gy: town().gy, inGuild: true });
    const far = monster('slime_blue', town().gx, town().gy + 11); // นอกระยะคุกคามเมือง แต่อยู่ในระยะล่า
    expect(pickHuntTask(ctx(), villager)).toBeNull();
    expect(pickHuntTask(ctx(), hunter)).toBeNull(); // ปิดโหมดล่า
    K().huntMode = true;
    expect(pickHuntTask(ctx(), hunter)).toMatchObject({ kind: 'monster', id: far.id });
    gameState.minutes = 1440 + 22 * 60; // กลางคืน
    expect(pickHuntTask(ctx(), hunter)).toBeNull();
    const near = monster('mushroom', town().gx + 4, town().gy);
    expect(pickHuntTask(ctx(), hunter)).toMatchObject({ kind: 'monster', id: near.id }); // ป้องกันเมืองแม้กลางคืน
    hunter.isSick = true;
    expect(pickHuntTask(ctx(), hunter)).toBeNull();
  });
});

describe('การต่อสู้', () => {
  it('นักผจญภัยปราบมอน ได้ drop → เก็บ → ฝากเข้าคลังคริสตัล และ guildExp เพิ่ม', () => {
    placeBuilding(world, 'K1', 'guild_hall');
    const { gx, gy } = town();
    const h1 = addAgent(world, 'K1', { gx: gx + 0.5, gy, inGuild: true });
    const h2 = addAgent(world, 'K1', { gx: gx + 1.5, gy, inGuild: true });
    const m = monster('slime_blue', gx + 1, gy);
    simulation.runMinutes(60);
    expect(world.monsters.includes(m)).toBe(false);
    expect(K().guildExp).toBeGreaterThanOrEqual(BALANCE.guild.expPerKill.small);
    expect(K().crystals.small).toBe(1);
    expect(world.drops.length).toBe(0);
    expect(gameState.eventLogs.some((l) => l.text.includes('ปราบ'))).toBe(true);
    expect(h1.carrying ?? h2.carrying).toBeNull();
  });

  it('มอน aggressive ทำร้ายชาวเมืองที่อยู่ใกล้ (QA 13: เดิมมอนไม่อันตราย)', () => {
    // นอกเขตเมือง (มอนที่ไม่ได้บุกจะไม่อยู่ในเขตเมือง) เช่นชาวเมืองออกไปเก็บของไกลๆ
    const { gx, gy } = town();
    const v = addAgent(world, 'K1', { gx: gx + 0.2, gy: gy + 12 });
    monster('baby_drake', gx, gy + 12);
    simulation.runMinutes(200);
    if (typeof health.damageAgent === 'function') expect(v.health).toBeLessThan(BALANCE.society.health.max);
    else expect((v.wounds || 0) > 0 || (v.injuredUntil || 0) > gameState.minutes).toBe(true);
  });

  it('มอนสเตอร์เดินอยู่บนหญ้าเท่านั้นและไม่ห่างจุดเกิดเกิน leash', () => {
    for (let i = 0; i < 6; i++) spawnMonster(ctx());
    const homes = world.monsters.map((m) => ({ m, hx: m.homeGx, hy: m.homeGy }));
    simulation.runMinutes(1440 * 2);
    for (const { m, hx, hy } of homes) {
      if (!world.monsters.includes(m)) continue;
      expect(Number.isFinite(m.gx) && Number.isFinite(m.gy)).toBe(true);
      expect(world.grid[Math.round(m.gx)][Math.round(m.gy)].terrain).toBe('grass');
      if (!m.raiding) expect(Math.hypot(m.gx - hx, m.gy - hy)).toBeLessThanOrEqual(BALANCE.guild.monsters.leash * Math.SQRT2 + 1);
    }
  });

  it('เกิดใหม่ไม่เกินเพดาน และห่างเมือง', () => {
    for (let d = 0; d < 20; d++) guildSystem.onDay(ctx());
    expect(world.monsters.length).toBeLessThanOrEqual(Math.max(BALANCE.guild.monsters.capMin, Math.round(24 * BALANCE.guild.monsters.capFactor)));
    expect(world.monsters.length).toBeGreaterThan(0);
    const ids = new Set(world.monsters.map((m) => m.id));
    expect(ids.size).toBe(world.monsters.length);
  });
});

describe('exchangeCrystal (QA: เดิมหลอมแล้วทองเกินคลัง)', () => {
  it('ผลการหลอมเข้าคลังผ่าน addResource และไม่ยอมหลอมถ้าคลังเต็ม', () => {
    K().crystals = { small: 4, medium: 2, rare: 0 };
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'small' }).ok).toBe(true);
    expect(K().crystals.small).toBe(1);
    expect(K().resources.gold).toBe(115);
    expect(K().econ.ledger.in.gold.crystal).toBe(15);
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'small' }).reason).toContain('ไม่พอ');
    K().resources.food = storageCap(ctx(), 'K1').food - 5;
    const r = executeCommand('K1', 'exchangeCrystal', { tier: 'medium' });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('คลังเต็ม');
    expect(K().crystals.medium).toBe(2);
  });

  it('คริสตัลแรร์เลื่อนขั้นมืออาชีพ ถ้าไม่มีใครให้เลื่อนจะไม่เสียคริสตัล', () => {
    K().crystals = { small: 0, medium: 0, rare: 1 };
    addAgent(world, 'K1');
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'rare' }).ok).toBe(false);
    expect(K().crystals.rare).toBe(1);
    const chef = addAgent(world, 'K1', { profession: 'chef', rank: 1, profXp: 10 });
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'rare' }).ok).toBe(true);
    expect(chef.rank).toBe(2);
    expect(K().crystals.rare).toBe(0);
  });

  it('tier ที่ไม่รู้จัก', () => {
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'epic' }).ok).toBe(false);
    expect(executeCommand('K1', 'exchangeCrystal', { tier: 'constructor' }).ok).toBe(false);
  });
});

describe('ความปลอดภัยของเมือง (สมดุลจากการรันรวมกับผู้ช่วย3)', () => {
  it('คนที่หลบอยู่ในบ้านไม่ถูกทำร้าย มอนที่บุกถึงลานจะขโมยอาหารแทน', () => {
    const { gx, gy } = town();
    const home = { gx: gx + 1, gy };
    const v = addAgent(world, 'K1', { gx: home.gx, gy: home.gy, task: 'rest', homeId: 'b_home', target: { kind: 'home', gx: home.gx, gy: home.gy } });
    const m = monster('slime_fire', gx + 1.5, gy);
    m.raiding = 'K1';
    m.raidUntil = gameState.minutes + 600;
    K().resources.food = 50;
    simulation.runMinutes(120);
    expect(v.wounds || 0).toBe(0);
    expect(v.injuredUntil).toBeUndefined();
    expect(K().resources.food).toBeLessThan(50);
    expect(K().econ.ledger.out.food.monster).toBeGreaterThan(0);
  });

  it('อาหารที่ถูกขโมยต่อคืนไม่เกินเพดาน (≈ 1 วันของที่เมืองกิน) ครบแล้วมอนถอย + เช้ามาสรุปให้เจ้าของเมือง', () => {
    const M = BALANCE.guild.monsters;
    const { gx, gy } = town();
    for (let i = 0; i < 9; i++) addAgent(world, 'K1', { gx: gx + 1, gy, task: 'rest', homeId: 'b_home', target: { kind: 'home', gx: gx + 1, gy } });
    const cap = Math.max(M.raidStealCapMin, Math.ceil(foodNeedPerDay(ctx(), 'K1') * M.raidStealCapDays));
    gameState.minutes = 9 * 1440 + 22 * 60; // คืนวันที่ 9 สี่ทุ่ม
    const ms = ['slime_fire', 'baby_drake', 'cloud_puff', 'mushroom'].map((t, i) => {
      const m = monster(t, gx + 1.5, gy + (i % 2) * 0.5);
      m.raiding = 'K1';
      m.raidUntil = gameState.minutes + 7 * 60;
      return m;
    });
    K().resources.food = 200;
    const toasts = [];
    on(EVENTS.TOAST, (e) => toasts.push(e));
    simulation.runMinutes(8 * 60 + 30); // ถึง 06:30
    const box = K().econ.raid;
    expect(box.cap).toBe(cap);
    expect(box.stolen).toBeGreaterThan(0);
    expect(box.stolen).toBeLessThanOrEqual(cap);
    const monsterOut = (K().econ.lastDay?.out?.food?.monster || 0) + (K().econ.ledger.out.food?.monster || 0);
    expect(monsterOut).toBeCloseTo(box.stolen, 1); // แหล่ง 'monster' ยังอยู่ (AI อ่าน)
    for (const m of ms) if (world.monsters.includes(m) && m.raiding) expect(m.raidUntil).toBeLessThanOrEqual(gameState.minutes);
    const log = gameState.kingdomLogs.K1.find((l) => l.text.startsWith('⚠️ [') && l.text.includes('ขโมยอาหาร'));
    expect(log.text).toContain(`${Math.ceil(box.stolen)} หน่วยเมื่อคืน`);
    expect(log.text).toMatch(/สร้างกิลด์นักผจญภัยหรือสถานีตำรวจ/);
    expect(toasts.filter((t) => t.message?.startsWith('⚠️ [') && t.message.includes('ขโมยอาหาร'))).toEqual([expect.objectContaining({ kingdomId: 'K1', ownerOnly: true, tone: 'warn' })]);
    // สรุปครั้งเดียวต่อคืน
    simulation.runMinutes(120);
    expect(gameState.kingdomLogs.K1.filter((l) => l.text.startsWith('⚠️ [') && l.text.includes('ขโมยอาหาร'))).toHaveLength(1);
    // lastRaid (UI): คืนนี้ยังนับเป็นคืนปัจจุบันถึงเที่ยง หลังเที่ยงไม่ใช่แล้ว
    expect(lastRaid(gameState, 'K1')).toEqual({ stolen: Math.ceil(box.stolen), cap, night: box.night, current: true });
    simulation.runMinutes(4 * 60);
    expect(lastRaid(gameState, 'K1').current).toBe(false);
    expect(lastRaid(gameState, 'K2')).toBe(null);
  });

  it('ไม่บุกเมืองก่อนวันที่กำหนด และไม่บุกเมืองที่คนน้อย', () => {
    const { gx, gy } = town();
    for (let i = 0; i < BALANCE.guild.monsters.raidMinPop; i++) addAgent(world, 'K1', { gx, gy });
    const m = monster('baby_drake', gx + 10, gy);
    const nightHours = (fromDay) => {
      for (let d = fromDay; d < fromDay + 3; d++) {
        for (let h = 19; h < 24; h++) {
          gameState.minutes = d * 1440 + h * 60;
          guildSystem.onHour(ctx());
        }
      }
    };
    nightHours(1);
    expect(m.raiding ?? null).toBeNull();
    world.agents = world.agents.slice(0, BALANCE.guild.monsters.raidMinPop - 1);
    nightHours(BALANCE.guild.monsters.raidFromDay + 1);
    expect(m.raiding ?? null).toBeNull();
  });

  it('หมดเวลาบุกแล้วเดินกลับรัง ไม่ค้างกลางเมือง และไม่โจมตีระหว่างถอย', () => {
    const { gx, gy } = town();
    const m = monster('cloud_puff', gx + 1, gy);
    m.homeGx = gx + 12;
    m.homeGy = gy;
    m.raiding = 'K1';
    m.raidUntil = gameState.minutes + 1;
    const v = addAgent(world, 'K1', { gx: gx + 1.3, gy });
    simulation.runMinutes(300);
    const keepOut = Math.max(BALANCE.world.monsters.safeDistanceFromTown, town().radius + BALANCE.guild.monsters.townKeepOutMargin);
    if (world.monsters.includes(m)) {
      expect(Math.hypot(m.gx - gx, m.gy - gy)).toBeGreaterThanOrEqual(keepOut);
      expect(m.returning).toBe(false);
    }
    expect(v.wounds || 0).toBe(0);
  });

  it('มอนที่ไม่ได้บุกไม่เดินเข้าเขตเมือง', () => {
    const { gx, gy } = town();
    const m = monster('mushroom', gx + 9, gy);
    simulation.runMinutes(1440 * 3);
    const keepOut = Math.max(BALANCE.world.monsters.safeDistanceFromTown, town().radius + BALANCE.guild.monsters.townKeepOutMargin);
    if (world.monsters.includes(m) && !m.raiding) expect(Math.hypot(m.gx - gx, m.gy - gy)).toBeGreaterThanOrEqual(keepOut - 0.05);
  });

  it('กิลด์ไม่ส่งคนเดียวไปล่ามอนแรร์ แต่ไปเป็นกลุ่มได้', () => {
    placeBuilding(world, 'K1', 'guild_hall');
    const { gx, gy } = town();
    const h = addAgent(world, 'K1', { gx, gy, inGuild: true });
    K().huntMode = true;
    monster('slime_fire', gx, gy + 11);
    expect(pickHuntTask(ctx(), h)).toBeNull();
    addAgent(world, 'K1', { gx, gy, inGuild: true });
    addAgent(world, 'K1', { gx, gy, inGuild: true });
    expect(pickHuntTask(ctx(), h)).toMatchObject({ kind: 'monster' });
  });
});

describe('มอนไม่ค้างในเมือง (QA UI: เมืองที่มอนค้างอยู่กลางเมืองชาวเมืองไม่กล้าออกเก็บของ)', () => {
  it('กลับรังไม่ได้เพราะอาคารล้อม → หายกลับป่า ไม่ค้างในเมืองเกิน returnTimeout', () => {
    const { gx, gy } = town();
    const m = monster('cloud_puff', gx + 1, gy);
    // ล้อมด้วยอาคารรอบตัวมอนทุกด้าน (เดินออกไม่ได้)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      world.grid[gx + 1 + dx][gy + dy].building = { id: `wall_${dx}_${dy}`, type: 'hut', kingdom: 'K1' };
    }
    world.buildingsVersion++;
    m.raiding = 'K1';
    m.raidUntil = gameState.minutes + 1;
    simulation.runMinutes(BALANCE.guild.monsters.returnTimeout + 60);
    expect(world.monsters.includes(m)).toBe(false);
  });

  it('มอนที่ไม่ได้บุกแต่อยู่ในเขตเมือง (เช่นเซฟเก่าที่ค้าง returning) เดินออกไปนอกเขตเอง', () => {
    const { gx, gy } = town();
    const m = monster('mushroom', gx + 2, gy + 1);
    m.returning = true; // ค่าค้างจากเซฟเก่า ไม่มี returnPath
    simulation.runMinutes(400);
    const keepOut = Math.max(BALANCE.world.monsters.safeDistanceFromTown, town().radius + BALANCE.guild.monsters.townKeepOutMargin);
    if (world.monsters.includes(m)) expect(Math.hypot(m.gx - gx, m.gy - gy)).toBeGreaterThanOrEqual(keepOut - 0.5);
  });
});

describe('มอนบนแผนที่เล็ก (กิลด์ต้องมีงาน)', () => {
  it('ขาดแคลน (ต่ำกว่าครึ่งเพดาน) → เกิดได้วันละมากขึ้น และเลือกจุดไกลเมือง', () => {
    world.monsters = [];
    guildSystem.onDay(ctx());
    expect(world.monsters.length).toBeGreaterThan(BALANCE.guild.monsters.respawnPerDay);
    expect(world.monsters.length).toBeLessThanOrEqual(BALANCE.guild.monsters.respawnPerDayScarce);
    const safe = BALANCE.world.monsters.safeDistanceFromTown;
    for (const m of world.monsters) {
      const nearest = Math.min(...Object.values(KINGDOM_SPAWNS).map((s) => Math.hypot(m.gx - s.gx, m.gy - s.gy)));
      expect(nearest).toBeGreaterThanOrEqual(safe);
    }
  });

  it('spawnMonster แบบ preferFar ได้จุดที่ไกลเมืองกว่าแบบปกติโดยเฉลี่ย', () => {
    const far = [];
    const any = [];
    const dist = (m) => Math.min(...Object.values(KINGDOM_SPAWNS).map((s) => Math.hypot(m.gx - s.gx, m.gy - s.gy)));
    for (let i = 0; i < 30; i++) {
      world.monsters = [];
      far.push(dist(spawnMonster(ctx(), { preferFar: true })));
      world.monsters = [];
      any.push(dist(spawnMonster(ctx())));
    }
    const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    expect(avg(far)).toBeGreaterThan(avg(any));
  });
});
