// ผู้ดูแล: ผู้ช้วย5 — เก็บสถิติรายวันลง gameState.history (กราฟ) + ปิดบัญชีรายวันของเศรษฐกิจ
// ทำงานเป็นระบบสุดท้ายของ onDay: ทุกระบบทำงานของเที่ยงคืนเสร็จแล้ว จึงปิดบัญชี (kingdom.rates) ได้ครบ
//
// รูปแบบ 1 รายการ: { day, minutes, K1: { food, wood, stone, gold, herbs, pop, beds, happiness, unrest, territory, sick }, K2: ... }
//   day = วันที่ที่เพิ่งจบ (เริ่ม 1)
import { RESOURCE_KEYS, closeDay, citizensOf, ensureEcon } from '@/game/sim/systems/economy';

function territoryCounts(world) {
  const counts = {};
  for (const col of world?.grid || []) {
    for (const t of col) if (t?.owner) counts[t.owner] = (counts[t.owner] || 0) + 1;
  }
  return counts;
}

/** สถิติของวันนี้ (ไม่บันทึก) */
export function snapshot(ctx) {
  const terr = territoryCounts(ctx.world);
  const snap = { day: Math.floor((ctx.minutes - 1) / 1440) + 1, minutes: ctx.minutes };
  for (const [kId, k] of Object.entries(ctx.state.kingdoms)) {
    const citizens = citizensOf(ctx, kId);
    const row = {};
    for (const key of RESOURCE_KEYS) row[key] = Math.round(k.resources?.[key] || 0);
    row.pop = citizens.length;
    row.beds = ensureEcon(k).mood?.beds ?? k.beds ?? 0;
    row.happiness = Math.round(k.happiness || 0);
    row.unrest = Math.round(k.unrest || 0);
    row.territory = terr[kId] || 0;
    row.sick = citizens.filter((a) => a.isSick).length;
    snap[kId] = row;
  }
  return snap;
}

export const historySystem = {
  id: 'history',
  onReset(ctx) {
    if (!Array.isArray(ctx.state.history)) ctx.state.history = [];
    const max = ctx.balance.economy.history.maxDays;
    if (ctx.state.history.length > max) ctx.state.history.splice(0, ctx.state.history.length - max);
  },
  onDay(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms)) closeDay(ctx, kId);
    if (!Array.isArray(ctx.state.history)) ctx.state.history = [];
    ctx.state.history.push(snapshot(ctx));
    const max = ctx.balance.economy.history.maxDays;
    if (ctx.state.history.length > max) ctx.state.history.splice(0, ctx.state.history.length - max);
  },
};

export const historyCommands = {};
