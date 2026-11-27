// ทางเดียวที่ UI และสมอง AI ใช้เปลี่ยนสถานะเกม: executeCommand(kingdomId, type, params, { source })
// - ตรวจเงื่อนไขทั้งหมดใน handler (ไม่พึ่งการ disable ปุ่มใน UI)
// - source: 'player' จะแสดง toast ผลลัพธ์ | 'ai' จะไม่แสดง toast (AI บันทึก log เอง)
//   'advice' = ผู้เล่นกดรับคำแนะนำของที่ปรึกษา (respondAdvice เป็นคนรายงานผล → ไม่บันทึก/ไม่ toast ซ้ำที่นี่)
// - dryRun: true = ตรวจอย่างเดียว ห้ามแก้ state (สมอง AI ใช้เช็คว่าทำได้ไหม)
// - ผู้เล่นสั่ง setTax/setRation/setLaborFocus/toggleHunt เองสำเร็จ → ai.manual ช่องนั้น = true (AI ไม่ทับ, §19)
//
// handler: (ctx, params) => { ok: boolean, reason?: string, message?: string, sfx?: string, data?: any }
//   ctx = simulation.context() + { kingdomId, kingdom, source, dryRun }
//   reason (ไทย) เมื่อทำไม่ได้ | message (ไทย) เมื่อทำสำเร็จ จะถูกบันทึกลง eventLogs ให้อัตโนมัติ
import { gameState } from '@/game/core/state';
import { emit, EVENTS } from '@/game/core/events';
import { pushEventLog } from '@/game/core/logs';
import { simulation } from '@/game/sim/Simulation';
import { markManual } from '@/game/ai/mode';

const handlers = Object.create(null);

/** ลงทะเบียนหลายคำสั่งพร้อมกัน: registerCommands({ build: fn, inviteImmigrant: fn }) */
export function registerCommands(map) {
  for (const [type, fn] of Object.entries(map || {})) {
    if (typeof fn !== 'function') throw new Error(`command ${type} ต้องเป็นฟังก์ชัน`);
    handlers[type] = fn;
  }
}

export const listCommands = () => Object.keys(handlers);

/**
 * @param {string} kingdomId
 * @param {string} type
 * @param {object} [params]
 * @param {{ source?: 'player'|'ai', dryRun?: boolean }} [options]
 * @returns {{ ok: boolean, reason?: string, message?: string, sfx?: string, data?: any }}
 */
const afterCommandHooks = [];

/**
 * ระบบที่ต้องตรวจทันทีหลังคำสั่งของผู้เล่นสำเร็จ (เช่น ภารกิจ — เกมหยุดอยู่ก็เห็นผล)
 * fn(ctx, type, result) ห้ามสุ่มนอก ctx.rng และต้องได้ผลเดิมทุกเครื่อง (server รันคำสั่งเดียวกัน) | ลงทะเบียนซ้ำ = ไม่เพิ่ม
 * @returns {() => void} ยกเลิกการลงทะเบียน
 */
export function onAfterCommand(fn) {
  if (typeof fn === 'function' && !afterCommandHooks.includes(fn)) afterCommandHooks.push(fn);
  return () => {
    const i = afterCommandHooks.indexOf(fn);
    if (i >= 0) afterCommandHooks.splice(i, 1);
  };
}

export function executeCommand(kingdomId, type, params = {}, options = {}) {
  const { source = 'player', dryRun = false } = options;
  const handler = handlers[type];
  if (!handler) return { ok: false, reason: 'ไม่รู้จักคำสั่งนี้' };
  const kingdom = gameState.kingdoms[kingdomId];
  if (!kingdom) return { ok: false, reason: 'ไม่พบอาณาจักรนี้' };

  const ctx = { ...simulation.context(), kingdomId, kingdom, source, dryRun };
  let result;
  try {
    result = handler(ctx, params ?? {}) ?? { ok: true };
  } catch (err) {
    console.error(`command ${type} error`, err);
    return { ok: false, reason: 'เกิดข้อผิดพลาดในเกม' };
  }
  if (dryRun) return result;

  // คำสั่งของผู้เล่นทำงานนอก step และอาจใช้ ctx.rng (เช่น สงคราม) เก็บ state ไว้ทันที เซฟก่อน step ถัดไปจะได้สุ่มต่อถูก
  gameState.rngState = simulation.rng.getState();
  if (result.ok && result.message && source !== 'advice') pushEventLog(result.message, kingdomId);
  if (result.ok && source === 'player') markManual(kingdom, type);
  if (source === 'player') {
    const message = result.ok ? result.message : result.reason && `⚠️ ${result.reason}`;
    if (message) emit(EVENTS.TOAST, { message, tone: result.ok ? 'ok' : 'warn', kingdomId });
  }
  if (result.ok && result.sfx) emit(EVENTS.SFX, { kind: result.sfx });
  // ตรวจต่อทันที (ภารกิจ ฯลฯ) เฉพาะคำสั่งจากผู้เล่น/ที่ปรึกษา — คำสั่งของ AI รอรอบ tick ตามปกติ
  if (result.ok && source !== 'ai' && afterCommandHooks.length) {
    for (const fn of afterCommandHooks) {
      try {
        fn(ctx, type, result);
      } catch (err) {
        console.error(`after-command hook (${type}) error`, err);
      }
    }
    gameState.rngState = simulation.rng.getState();
  }
  return result;
}

/** ตรวจว่าทำคำสั่งนี้ได้ไหม โดยไม่แก้ state */
export function canExecute(kingdomId, type, params = {}) {
  return executeCommand(kingdomId, type, params, { source: 'ai', dryRun: true });
}
