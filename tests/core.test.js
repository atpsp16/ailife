import { describe, expect, it, beforeEach } from 'vitest';
import { createRng, hashSeed } from '@/game/core/rng';
import { dayNumber, hourOf, formatClock, START_MINUTES } from '@/game/core/clock';
import { gameState, setGameState, cloneDefaultState } from '@/game/core/state';
import { Simulation, simulation } from '@/game/sim/Simulation';
import { executeCommand, registerCommands } from '@/game/commands';
import { clearListeners, on } from '@/game/core/events';
import { pushEventLog, pushKingdomLog, pushChat, LOG_LIMITS } from '@/game/core/logs';

describe('rng', () => {
  it('ให้ลำดับเดิมเมื่อ seed เดิม และต่อได้จาก state', () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = [a.next(), a.next(), a.next()];
    expect([b.next(), b.next(), b.next()]).toEqual(seqA);
    const saved = a.getState();
    const nextA = a.next();
    const c = createRng(1);
    c.setState(saved);
    expect(c.next()).toBe(nextA);
  });

  it('hash ข้อความไม่ชนกันเมื่อสลับตัวอักษร', () => {
    expect(hashSeed('ab')).not.toBe(hashSeed('ba'));
    expect(hashSeed(123)).toBe(123);
  });

  it('int อยู่ในช่วงรวมทั้งสองฝั่ง', () => {
    const r = createRng('x');
    for (let i = 0; i < 500; i++) {
      const v = r.int(2, 4);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(4);
    }
  });
});

describe('clock', () => {
  it('เริ่มวันที่ 1 06:30 และวันใหม่ตอนเที่ยงคืน', () => {
    expect(dayNumber(START_MINUTES)).toBe(1);
    expect(formatClock(START_MINUTES)).toBe('06:30');
    expect(dayNumber(1439)).toBe(1);
    expect(dayNumber(1440)).toBe(2);
    expect(hourOf(1440 + 61)).toBe(1);
  });
});

describe('Simulation', () => {
  beforeEach(() => setGameState(cloneDefaultState()));

  it('เรียก hook ถูกจำนวนใน 1 วัน และเดินเท่ากันไม่ว่า dt ต่อเฟรมเป็นเท่าไร', () => {
    const counts = () => ({ tick: 0, hour: 0, day: 0 });
    const run = (dts) => {
      setGameState(cloneDefaultState());
      gameState.minutes = 0;
      const c = counts();
      const sim = new Simulation();
      sim.register({ id: 't', onTick: () => c.tick++, onHour: () => c.hour++, onDay: () => c.day++ });
      sim.reset();
      for (const dt of dts) sim.advance(dt);
      return { c, minutes: gameState.minutes };
    };
    // 1440 นาทีในเกม = 96 วินาทีจริงที่ 1x
    const smooth = run(Array(96 * 60).fill(1 / 60));
    const choppy = run(Array(96 * 4).fill(1 / 4));
    expect(smooth.c).toEqual({ tick: 1440, hour: 24, day: 1 });
    expect(choppy.c).toEqual(smooth.c);
    expect(choppy.minutes).toBe(smooth.minutes);
  });

  it('หยุดเวลาเมื่อ speed = 0', () => {
    const sim = new Simulation();
    gameState.speed = 0;
    expect(sim.advance(10)).toBe(0);
  });
});

describe('commands', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });

  it('คำสั่งที่ไม่รู้จัก / อาณาจักรที่ไม่มี คืน ok:false', () => {
    expect(executeCommand('K1', 'nope').ok).toBe(false);
    registerCommands({ testOk: () => ({ ok: true, message: 'ทำแล้ว' }) });
    expect(executeCommand('K9', 'testOk').ok).toBe(false);
  });

  it('คำสั่งที่ใช้ rng นอก step บันทึก rngState ทันที (เซฟก่อน step ถัดไปแล้วสุ่มต่อได้ถูก)', () => {
    registerCommands({ testRoll: (ctx) => ({ ok: true, data: ctx.rng.next() }) });
    gameState.rngState = 123;
    executeCommand('K1', 'testRoll');
    expect(gameState.rngState).not.toBe(123);
    expect(gameState.rngState).toBe(simulation.rng.getState());
  });

  it('dryRun ไม่บันทึก log และไม่ส่ง toast', () => {
    const toasts = [];
    on('toast', (t) => toasts.push(t));
    registerCommands({ testOk: (ctx) => { if (!ctx.dryRun) ctx.kingdom.touched = true; return { ok: true, message: 'ทำแล้ว' }; } });
    executeCommand('K1', 'testOk', {}, { dryRun: true });
    expect(gameState.kingdoms.K1.touched).toBeUndefined();
    expect(gameState.eventLogs.length).toBe(0);
    expect(toasts.length).toBe(0);
    executeCommand('K1', 'testOk');
    expect(gameState.kingdoms.K1.touched).toBe(true);
    expect(gameState.eventLogs[0].text).toBe('ทำแล้ว');
    expect(toasts[0].message).toBe('ทำแล้ว');
  });
});

describe('บันทึกแยกต่ออาณาจักร', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });

  it('เหตุการณ์ที่มี kingdomId เก็บในบันทึกของอาณาจักรนั้นด้วย และอยู่รอดหลังบันทึกรวมทั้งโลกเต็ม', () => {
    pushEventLog('K1 ถูกบุก', 'K1');
    for (let i = 0; i < LOG_LIMITS.eventLogs + 5; i++) pushEventLog(`ข่าวทั่วไป ${i}`);
    expect(gameState.eventLogs.some((e) => e.text === 'K1 ถูกบุก')).toBe(false);
    expect(gameState.kingdomLogs.K1[0].text).toBe('K1 ถูกบุก');
    expect(gameState.kingdomLogs.K2).toBeUndefined();
  });

  it('มีเพดานต่ออาณาจักร และไม่สร้างบันทึกให้อาณาจักรที่ไม่มีจริง', () => {
    for (let i = 0; i < LOG_LIMITS.kingdomLogs + 10; i++) pushEventLog(`เหตุการณ์ ${i}`, 'K2');
    pushEventLog('ไม่มีเมืองนี้', 'K9');
    expect(gameState.kingdomLogs.K2.length).toBe(LOG_LIMITS.kingdomLogs);
    expect(gameState.kingdomLogs.K2[0].text).toBe(`เหตุการณ์ ${LOG_LIMITS.kingdomLogs + 9}`);
    expect(gameState.kingdomLogs.K9).toBeUndefined();
  });
});

describe('pushKingdomLog', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });

  it('เข้าเฉพาะบันทึกของอาณาจักร ไม่เข้าบันทึกรวม และส่ง event ให้ server ส่งต่อ', () => {
    const seen = [];
    on('kingdom:log', (e) => seen.push(e.entry));
    pushKingdomLog('ได้ของขวัญ', 'K2');
    pushKingdomLog('ไม่มีเมืองนี้', 'K9');
    expect(gameState.eventLogs.length).toBe(0);
    expect(gameState.kingdomLogs.K2[0].text).toBe('ได้ของขวัญ');
    expect(seen.map((e) => e.text)).toEqual(['ได้ของขวัญ']);
  });
});

describe('pushChat ฟิลด์แชทผู้เล่น', () => {
  beforeEach(() => {
    setGameState(cloneDefaultState());
    clearListeners();
  });

  it('ใส่ fromPlayer/author/to เฉพาะเมื่อส่งมา และตัด author ให้ปลอดภัย', () => {
    const ai = pushChat({ kingdomId: 'K1', message: 'สวัสดี' });
    expect('fromPlayer' in ai || 'author' in ai || 'to' in ai).toBe(false);
    const seen = [];
    on('chat', (e) => seen.push(e.entry));
    const p = pushChat({ kingdomId: 'K2', message: 'ค้าขายกันไหม', intent: 'player', fromPlayer: true, author: '  ผู้\u202eเล่น\u0007 ' + 'ก'.repeat(60), to: 'K3' });
    expect(p.fromPlayer).toBe(true);
    expect(p.author.startsWith('ผู้เล่น')).toBe(true);
    expect([...p.author].length).toBe(40);
    expect(p.to).toBe('K3');
    expect(pushChat({ kingdomId: 'K2', message: 'x', to: 'K9' }).to).toBeUndefined();
    expect(seen[0].author).toBe(p.author);
  });
});
