// ผู้ดูแล: ผู้ช้วย6 — ทางเลือกตลาดกลางของสมอง AI (คำสั่ง market ของผู้ช้วย5)
// - ซื้ออาหารจากตลาดเมื่ออาหารใกล้หมด (ก่อนชาวเมืองหิว) และมีทอง — คะแนนต่ำกว่าการค้ากับเพื่อนบ้านที่ยอม
// - ขายของล้นคลัง หรือขายของเหลือเพื่อหาทองให้แผนสำคัญที่ขาดทอง
// - กันปั๊มซื้อ-ขายวน: เกณฑ์ซื้อ/ขายห่างกัน, cooldown ต่อฝั่งต่อทรัพยากร, ห้ามขายของที่เพิ่งซื้อ (และกลับกัน) ภายใน noFlipDays
// ไฟล์นี้ไม่แก้ state และไม่สุ่ม (ราคาจาก marketQuote / canExecute ซึ่งอ่านอย่างเดียว)
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { canExecute } from '@/game/commands';
import * as economy from '@/game/sim/systems/economy';

export const MARKET_RESOURCES = Object.freeze(['food', 'wood', 'stone', 'herbs']);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const resName = (key) => RESOURCE_LABELS[key] ?? key;

/**
 * ราคาซื้อ/ขายจากตลาด (อ่านอย่างเดียว) → { ok, reason?, gold, unitPrice?, fee?, remainingToday? }
 * ใช้ marketQuote ของผู้ช้วย5 ถ้ามี ไม่งั้นถามคำสั่ง market แบบ dryRun
 */
export function quoteMarket(ctx, kId, side, resource, amount) {
  const fn = economy.marketQuote;
  if (typeof fn === 'function') {
    const q = fn(ctx.state, kId, side, resource, amount);
    return q ?? { ok: false, reason: 'ตลาดไม่ตอบ' };
  }
  const r = canExecute(kId, 'market', { side, resource, amount });
  if (!r?.ok) return { ok: false, reason: r?.reason };
  return { ok: true, gold: num(r.data?.gold), unitPrice: r.data?.unitPrice, fee: r.data?.fee, remainingToday: r.data?.remainingToday };
}

/** เมืองนี้เพิ่งซื้อ/ขายทรัพยากรนี้ภายใน noFlipDays ไหม (จาก ai.memory.market) */
export function tradedRecently(ctx, s, side, resource) {
  const at = s.aiMemory?.market?.[side]?.[resource];
  return typeof at === 'number' && ctx.minutes - at < ctx.balance.ai.market.noFlipDays * MINUTES_PER_DAY;
}

/**
 * จำนวนที่ตลาดยอมจริงพร้อมราคา
 * marketQuote ของผู้ช้วย5 ตัดจำนวนให้พอดีเพดาน/คลัง/ของที่มีเอง (amount) และบอก maxAmount เมื่อทองไม่พอ
 * ถ้าไม่มีข้อมูลนั้น (เช่น ตัวจำลองในเทสต์) ลองจำนวนตาม lotSteps
 */
function firstQuote(ctx, kId, side, resource, amount) {
  const M = ctx.balance.ai.market;
  const q = quoteMarket(ctx, kId, side, resource, amount);
  const got = num(q.amount) || (q.ok ? amount : 0);
  if (q.ok && got >= M.minLot) return { amount: got, gold: Math.round(num(q.gold)) };
  const max = Math.floor(num(q.maxAmount));
  if (!q.ok && max >= M.minLot && max < amount) {
    const q2 = quoteMarket(ctx, kId, side, resource, max);
    if (q2.ok) return { amount: num(q2.amount) || max, gold: Math.round(num(q2.gold)) };
  }
  const tried = new Set([amount]);
  for (const step of M.lotSteps) {
    const n = Math.max(M.minLot, Math.floor(amount * step));
    if (n > amount || tried.has(n)) continue;
    tried.add(n);
    const q = quoteMarket(ctx, kId, side, resource, n);
    if (q.ok) return { amount: n, gold: Math.round(num(q.gold)) };
  }
  return null;
}

function buyFoodOption(ctx, s, needs) {
  const M = ctx.balance.ai.market;
  if ((needs.food ?? 0) < M.buyFoodNeed) return null;
  if (tradedRecently(ctx, s, 'sell', 'food')) return null;
  const want = Math.ceil(s.dailyFood * M.buyFoodDays - num(s.res.food));
  const space = Math.floor(num(s.cap.food) - num(s.res.food));
  const amount = Math.min(M.maxLot, space, Math.max(M.minLot, want));
  if (amount < M.minLot) return null;
  const deal = firstQuote(ctx, s.id, 'buy', 'food', amount);
  if (!deal) return null;
  return {
    type: 'market', params: { side: 'buy', resource: 'food', amount: deal.amount }, key: 'market:buy:food',
    label: `ซื้ออาหาร ${deal.amount} หน่วยจากตลาด (${deal.gold} ทอง)`,
    contrib: { food: (needs.food ?? 0) >= ctx.balance.ai.think.urgentNeed ? M.urgentFoodContrib : M.foodContrib },
    cost: { gold: deal.gold }, tags: ['trade', 'food'],
    announce: { intent: 'market_buy', slots: { resource: 'food', amount: deal.amount, gold: deal.gold } },
  };
}

function sellOptions(ctx, s, needs) {
  const M = ctx.balance.ai.market;
  const high = ctx.balance.ai.needs.storageHigh;
  const planGold = s.aiMemory?.plan?.lack === 'gold';
  const list = [];
  for (const resource of MARKET_RESOURCES) {
    if ((needs[resource] ?? 0) > M.sellMaxNeed) continue;
    if (tradedRecently(ctx, s, 'buy', resource)) continue;
    const nearCap = num(s.fill[resource]) >= high;
    if (!nearCap && !planGold) continue;
    const extra = nearCap
      ? Math.floor(num(s.res[resource]) - num(s.cap[resource]) * M.sellKeepFill)
      : Math.floor(num(s.surplus?.[resource]));
    const amount = Math.min(M.maxLot, extra);
    if (amount < M.minLot) continue;
    const deal = firstQuote(ctx, s.id, 'sell', resource, amount);
    if (!deal) continue;
    const contrib = {};
    if (nearCap) contrib.storage = M.sellStorageContrib;
    if (planGold) contrib.gold = M.sellGoldContrib;
    list.push({
      type: 'market', params: { side: 'sell', resource, amount: deal.amount }, key: `market:sell:${resource}`,
      label: `ขาย${resName(resource)} ${deal.amount} หน่วยให้ตลาด (ได้ ${deal.gold} ทอง)`,
      contrib, tags: ['trade', 'economy'],
      announce: { intent: 'market_sell', slots: { resource, amount: deal.amount, gold: deal.gold } },
    });
  }
  return list;
}

/**
 * ทางใช้ทอง: ทองเหลือ (≥ goldRichFill ของคลัง) และมีแผนที่รอวัสดุ (ai.memory.plan.cost) → ซื้อไม้/หินเท่าที่ขาด (+margin)
 * ไม่มีแผน = ไม่ซื้อ (กันซื้อมาล้นคลัง) | ไม่ซื้อจนทองไม่พอจ่ายส่วนทองของแผนเอง | เคารพ noFlipDays เหมือนการซื้อขายอื่น
 */
function materialOptions(ctx, s) {
  const M = ctx.balance.ai.market;
  const plan = s.aiMemory?.plan;
  if (!plan?.cost || !(plan.until > ctx.minutes)) return [];
  const S = ctx.balance.ai.sources;
  const scarce = (res) => s.sources && num(s.sources[res]?.nodes) < S.minNodes; // ชาวเมืองเก็บเองแทบไม่ได้
  const list = [];
  for (const resource of ['wood', 'stone']) {
    if (num(s.fill?.gold) < (scarce(resource) ? S.scarceGoldFill : M.goldRichFill)) continue;
    const lack = Math.ceil(num(plan.cost[resource]) - num(s.res[resource]));
    if (lack <= 0 || tradedRecently(ctx, s, 'sell', resource)) continue;
    const amount = Math.min(M.maxLot, Math.max(M.minLot, Math.ceil(lack * (1 + M.materialMargin))));
    const deal = firstQuote(ctx, s.id, 'buy', resource, amount);
    if (!deal || num(s.res.gold) - deal.gold < num(plan.cost.gold)) continue;
    const purpose = plan.label ? `เพื่อ${plan.label}` : 'เพื่อก่อสร้าง';
    list.push({
      type: 'market', params: { side: 'buy', resource, amount: deal.amount }, key: `market:buy:${resource}`,
      label: `ซื้อ${resName(resource)} ${deal.amount} หน่วยจากตลาด${purpose}`,
      base: Math.max(M.materialBase, num(plan.utility) * M.materialShare), contrib: {},
      cost: { gold: deal.gold }, tags: ['trade', 'build'],
      announce: {
        intent: 'market_buy', logIntent: 'market_buy_build',
        slots: { resource, amount: deal.amount, gold: deal.gold, purpose: 'build', ...(plan.building ? { building: plan.building } : {}) },
      },
    });
  }
  return list;
}

/**
 * ซื้อ/ขายเล็กน้อยสำหรับภารกิจ "ตลาดกลาง" ของเมืองผู้เล่น (ที่ปรึกษา §19) เมื่อทางเลือกตลาดปกติไม่มี
 * ขายของที่เหลือมากที่สุด minLot หน่วย | ไม่มีของเหลือ → ซื้ออาหาร minLot หน่วย | ไม่มี contrib (utility มาจากโบนัสภารกิจ)
 */
export function questMarketOption(ctx, s) {
  const M = ctx.balance.ai.market;
  const sellable = MARKET_RESOURCES
    .filter((r) => num(s.surplus?.[r]) >= M.minLot && !tradedRecently(ctx, s, 'buy', r))
    .sort((a, b) => num(s.surplus[b]) - num(s.surplus[a]) || (a < b ? -1 : 1));
  for (const resource of sellable) {
    const deal = firstQuote(ctx, s.id, 'sell', resource, M.minLot);
    if (!deal) continue;
    return {
      type: 'market', params: { side: 'sell', resource, amount: deal.amount }, key: `market:sell:${resource}`,
      label: `ขาย${resName(resource)} ${deal.amount} หน่วยให้ตลาด (ได้ ${deal.gold} ทอง)`, contrib: {}, cost: { [resource]: deal.amount }, tags: ['trade', 'economy'],
    };
  }
  if (tradedRecently(ctx, s, 'sell', 'food')) return null;
  const deal = firstQuote(ctx, s.id, 'buy', 'food', M.minLot);
  if (!deal) return null;
  return {
    type: 'market', params: { side: 'buy', resource: 'food', amount: deal.amount }, key: 'market:buy:food',
    label: `ซื้ออาหาร ${deal.amount} หน่วยจากตลาด (${deal.gold} ทอง)`, contrib: {}, cost: { gold: deal.gold }, tags: ['trade', 'food'],
  };
}

/** ทางเลือกตลาดทั้งหมดของเมือง (ไม่มีคำสั่ง market ในเกม → ไม่มีทางเลือก) */
export function marketOptions(ctx, s, needs) {
  const list = [];
  const buy = buyFoodOption(ctx, s, needs);
  if (buy) list.push(buy);
  list.push(...materialOptions(ctx, s));
  list.push(...sellOptions(ctx, s, needs));
  return list;
}
