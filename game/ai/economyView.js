// ผู้ดูแล: ผู้ช้วย6 — มุมมองเศรษฐกิจที่สมอง AI ใช้ตัดสินใจ (อ่านอย่างเดียว ไม่แก้ state)
// ใช้ร่วมกันระหว่างการรับรู้ของ AI (perception) และการประเมินข้อเสนอ (negotiation)
import { RESOURCE_KEYS } from '@/game/config/buildings';
import { foodNeedPerDay, storageCap } from '@/game/sim/systems/economy';

export const clamp01 = (v) => (v <= 0 ? 0 : v >= 1 ? 1 : v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** อาหารที่เมืองกินต่อวัน (อย่างน้อย 1 กันหารศูนย์) */
export function dailyFood(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const fromEconomy = num(foodNeedPerDay(ctx, kId));
  if (fromEconomy > 0) return fromEconomy;
  const per = ctx.balance.ai.needs.foodPerPerson[k?.rationKey] ?? 1.5;
  return Math.max(1, num(k?.pop) * per);
}

/**
 * อาหารพอกินกี่วัน
 * - ถ้าอัตราสุทธิของเมืองติดลบ = คงคลัง ÷ ยอดที่ขาดต่อวัน
 * - ถ้าไม่ติดลบ = คงคลัง ÷ อาหารที่กินต่อวัน (กันกรณีวันแรกที่ยังไม่มีอัตรา) ปัดขึ้นเป็นอย่างน้อย foodDaysComfort
 */
export function foodDays(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const food = num(k?.resources?.food);
  const net = num(k?.rates?.food);
  const comfort = ctx.balance.ai.needs.foodDaysComfort;
  const buffer = food / dailyFood(ctx, kId);
  if (net < 0) return Math.min(buffer, food / -net);
  return net > 0 ? Math.max(buffer, comfort) : buffer;
}

/** สัดส่วนคงคลังต่อความจุ { food: 0..1, ... } */
export function fillRatios(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  const cap = storageCap(ctx, kId);
  const out = {};
  for (const key of RESOURCE_KEYS) out[key] = cap[key] > 0 ? clamp01(num(k?.resources?.[key]) / cap[key]) : 1;
  return out;
}

/** คงคลังที่ถือว่า "พอ" ของทรัพยากรหนึ่ง */
export function comfortLevel(ctx, kId, key) {
  const N = ctx.balance.ai.needs;
  if (key === 'food') return dailyFood(ctx, kId) * N.foodDaysComfort;
  if (key === 'herbs') {
    const sick = num(ctx.state.kingdoms[kId]?.sickCount);
    return Math.max(N.comfort.herbs, sick * N.herbsPerSick * 2);
  }
  return N.comfort[key] ?? 50;
}

/**
 * ความขาดแคลนของทรัพยากรหนึ่ง 0..1 (0 = พอ, 1 = ขาดหนัก) ใช้ทั้งกับเมืองตัวเองและการประเมินข้อเสนอของเมืองอื่น
 */
export function resourceNeed(ctx, kId, key) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return 0;
  if (key === 'food') {
    const N = ctx.balance.ai.needs;
    const days = foodDays(ctx, kId);
    let need = clamp01((N.foodDaysComfort - days) / (N.foodDaysComfort - N.foodDaysCritical));
    // คลังแทบว่าง (สำรองไม่ถึง foodBufferDays วัน) อันตรายแม้อัตราสุทธิเป็นบวก — ฤดูหนาว/เก็บของไม่ทันก็หิวได้
    const buffer = num(k.resources?.food) / dailyFood(ctx, kId);
    if (buffer < N.foodBufferDays) need = Math.max(need, N.foodBufferNeed * (1 - buffer / N.foodBufferDays));
    // เมื่อวานมีคนได้กินไม่พอ (ระบบเศรษฐกิจบันทึกไว้) = วิกฤตจริง
    if (num(k.econ?.foodShortage) > 0) need = Math.max(need, ctx.balance.ai.think.urgentNeed);
    return clamp01(need);
  }
  const amount = num(k.resources?.[key]);
  const comfort = comfortLevel(ctx, kId, key);
  let need = clamp01(1 - amount / Math.max(1, comfort));
  if (num(k.rates?.[key]) < 0) need = clamp01(need + 0.2);
  return need;
}

/** ส่วนที่ "เหลือ" ของทรัพยากรหนึ่ง (ให้/ขายได้โดยไม่เดือดร้อน) */
export function surplusAmount(ctx, kId, key) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return 0;
  const amount = num(k.resources?.[key]);
  const keep = comfortLevel(ctx, kId, key);
  return Math.max(0, Math.floor(amount - keep));
}
