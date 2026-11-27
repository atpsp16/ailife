// ตัวเดินเวลาของเกมแบบ fixed-step: 1 step = 1 นาทีในเกม ผลจึงเหมือนกันทุก FPS
// ระบบ (system) แต่ละตัวลงทะเบียนใน game/sim/systems/index.js และมี hook ได้ดังนี้
//   onReset(ctx)      หลังสร้างโลกใหม่/โหลดเซฟ: สร้าง cache ใหม่จาก state (ห้ามเก็บ state ที่ต้องเซฟไว้นอก gameState/world)
//   onTick(ctx)       ทุกนาทีในเกม (เดิน ทำงาน ต่อสู้)
//   onHour(ctx)       ทุกต้นชั่วโมง
//   onDay(ctx)        ทุกเที่ยงคืน (ผลผลิต/บริโภค ประชากร สุขภาพ ฯลฯ)
// ลำดับการเรียก = ลำดับที่ลงทะเบียน
// sim ห้าม import UI/render/IsometricWorld: โลกถูกส่งเข้ามาด้วย attachWorld() จาก game/index.js (เทสต์ส่งโลกเปล่าได้)
import { gameState } from '@/game/core/state';
import { createRng, hashSeed } from '@/game/core/rng';
import { emit } from '@/game/core/events';
import { BALANCE } from '@/game/config/balance';
import { dayFloat, dayIndex, dayNumber, hourOf } from '@/game/core/clock';

export const STEP_MINUTES = 1;
/** ที่ความเร็ว 1x: 1 วินาทีจริง = 15 นาทีในเกม (เท่าเกมเดิม) */
export const GAME_MINUTES_PER_REAL_SECOND = 15;
/** กันเครื่องช้าตามไม่ทัน: เกินนี้ทิ้งเวลาที่ค้าง (เกมจะช้าลงแทนการค้าง) */
export const MAX_STEPS_PER_FRAME = 240;

export class Simulation {
  constructor() {
    this.systems = [];
    this.accumulator = 0;
    this.rng = createRng(1);
    /** ข้อมูลโลก: { grid, agents, monsters, drops } (ในเกมคือ isoWorld) */
    this.world = null;
  }

  attachWorld(world) {
    this.world = world;
  }

  register(...systems) {
    for (const s of systems) {
      if (!s || !s.id) throw new Error('system ต้องมี id');
      if (this.systems.some((x) => x.id === s.id)) continue;
      this.systems.push(s);
    }
  }

  /**
   * ctx ที่ส่งให้ทุก system/command
   * @returns {{ state: object, world: object, rng: ReturnType<typeof createRng>, emit: typeof emit,
   *   balance: typeof BALANCE, minutes: number, day: number, hour: number }}
   */
  context() {
    const minutes = gameState.minutes;
    return { state: gameState, world: this.world, rng: this.rng, emit, balance: BALANCE, minutes, day: dayNumber(minutes), hour: hourOf(minutes) };
  }

  /** เรียกหลังสร้างโลกใหม่หรือโหลดเซฟ (state ใหม่อยู่ใน gameState/isoWorld แล้ว) */
  reset() {
    this.accumulator = 0;
    this.rng.setState(gameState.rngState ?? hashSeed(`${gameState.seed}:sim`));
    const ctx = this.context();
    for (const s of this.systems) s.onReset?.(ctx);
  }

  /**
   * เรียกทุกเฟรมจาก engine/loop.js (หรือทุกรอบของ game server) คืนจำนวน step ที่เดินไป
   * @param {number} realDtSeconds เวลาจริงที่ผ่านไป
   * @param {number} [minutesPerSecond] อัตราเวลาในเกม (ค่าตั้งต้น = 15 × gameState.speed; game server ส่ง time_scale ของโลกมาเอง)
   */
  advance(realDtSeconds, minutesPerSecond = GAME_MINUTES_PER_REAL_SECOND * gameState.speed) {
    if (!(minutesPerSecond > 0)) return 0;
    this.accumulator += realDtSeconds * minutesPerSecond;
    let steps = Math.floor(this.accumulator / STEP_MINUTES);
    if (steps > MAX_STEPS_PER_FRAME) {
      steps = MAX_STEPS_PER_FRAME;
      this.accumulator = 0;
    } else {
      this.accumulator -= steps * STEP_MINUTES;
    }
    for (let i = 0; i < steps; i++) this.step();
    return steps;
  }

  /** เดิน 1 นาทีในเกม (เทสต์เรียกตรงๆ ได้) */
  step() {
    const prev = gameState.minutes;
    const next = prev + STEP_MINUTES;
    gameState.minutes = next;
    gameState.day = dayFloat(next);
    const ctx = this.context();

    for (const s of this.systems) s.onTick?.(ctx);
    if (Math.floor(next / 60) !== Math.floor(prev / 60)) {
      for (const s of this.systems) s.onHour?.(ctx);
    }
    if (dayIndex(next) !== dayIndex(prev)) {
      for (const s of this.systems) s.onDay?.(ctx);
    }
    gameState.rngState = this.rng.getState();
  }

  /** เดินเร็วไปข้างหน้า n นาที (เทสต์/ดีบัก) */
  runMinutes(n) {
    for (let i = 0; i < n; i++) this.step();
  }
}

export const simulation = new Simulation();
