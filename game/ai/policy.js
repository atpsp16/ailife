// ผู้ดูแล: ผู้ช้วย6 — นโยบายประจำของ AI: ภาษี ปันส่วน จุดเน้นแรงงาน โหมดล่ามอน (ไม่นับเป็นคำสั่งหลักของรอบคิด)
// กันตัดสินใจกลับไปกลับมาด้วย: ช่วงห่างขั้นต่ำ (hysteresis), cooldown, และห้ามกลับไปค่าก่อนหน้าภายใน revertDays
// เคารพ ai.manual (§19): ผู้เล่นตั้งภาษี/ปันส่วน/จุดเน้นแรงงาน/ล่ามอนเองแล้ว AI ไม่แตะเรื่องนั้นจนกว่าจะคืนสิทธิ์
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { manualOf } from '@/game/ai/mode';
import { DEFENSE_BUILDINGS } from '@/game/ai/options';

const RATION_ORDER = ['frugal', 'normal', 'generous'];
const FOCUS_KEYS = ['food', 'wood', 'stone', 'gold', 'herbs'];
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function recentlyChanged(ctx, at, days) {
  return typeof at === 'number' && ctx.minutes - at < days * MINUTES_PER_DAY;
}

/** ภาษีเป้าหมายตามบุคลิกและสภาพเมือง */
export function targetTax(ctx, s, needs) {
  const P = ctx.balance.ai.policy;
  const N = ctx.balance.ai.needs;
  const t = s.personality.tax;
  let target = t.base;
  if ((needs.gold ?? 0) > 0.6 && s.happiness >= P.raiseTaxMinHappiness && s.pop >= N.minPopulation) target += P.goldNeedTax;
  if (s.happiness < N.happinessLow) target += P.unhappyTax;
  if (s.unrest > N.unrestHigh) target += P.unrestTax;
  if (s.happiness >= 80) target += P.happyTax;
  // ทองล้นคลัง ไม่ต้องเก็บภาษีเพิ่ม: ลด richTax ตั้งแต่ richGoldFill แล้วลดมากขึ้นจนถึง richTaxFull เมื่อคลังเต็ม
  const goldFill = num(s.fill?.gold);
  if (goldFill >= P.richGoldFill) {
    const over = Math.min(1, (goldFill - P.richGoldFill) / Math.max(0.01, 1 - P.richGoldFill));
    target += P.richTax + (P.richTaxFull - P.richTax) * over;
  }
  const econ = ctx.balance.economy?.tax ?? { min: 0, max: 30 };
  return Math.round(Math.min(t.max, econ.max, Math.max(t.min, econ.min, target)));
}

/** ปันส่วนเป้าหมาย (ขยับทีละขั้น) */
export function targetRation(ctx, s, needs) {
  const P = ctx.balance.ai.policy;
  const cur = Math.max(0, RATION_ORDER.indexOf(s.rationKey));
  const pref = Math.max(0, RATION_ORDER.indexOf(s.personality.rationPref));
  if ((s.foodDays < P.rationDownFoodDays || (needs.food ?? 0) > 0.7) && cur > 0) return RATION_ORDER[cur - 1];
  if (s.foodDays > P.rationUpFoodDays && (needs.food ?? 0) === 0 && cur < pref) return RATION_ORDER[cur + 1];
  return RATION_ORDER[cur];
}

/** จุดเน้นแรงงานที่ต้องการ */
export function targetFocus(ctx, s, needs, current, planLack, { defensePlan = false } = {}) {
  const P = ctx.balance.ai.policy;
  // เน้นได้เฉพาะทรัพยากรที่มีแหล่งให้เดินไปเก็บจริง (เช่น ไม่มีแร่ทองที่เดินถึง → ไม่เน้นทอง)
  const minNodes = ctx.balance.ai.sources.minNodes;
  const minAmount = ctx.balance.ai.sources.minAmount;
  const gatherable = (key) => !s.sources || num(s.sources[key]?.nodes) >= minNodes || num(s.sources[key]?.amount) >= minAmount;
  const keys = FOCUS_KEYS.filter(gatherable);
  if (current !== 'balanced' && !gatherable(current)) current = 'balanced';
  // มอนขโมยอาหารอยู่และกำลังเก็บของสร้างกิลด์/ตำรวจ → เก็บของที่ขาดก่อน (เน้นอาหารตลอด = ไม่มีวันได้สร้าง มอนก็ขโมยต่อ) ยกเว้นอดจริง
  if (defensePlan && planLack && keys.includes(planLack) && num(s.foodDays) >= P.raidPlanMinFoodDays) return planLack;
  if ((needs.food ?? 0) >= P.focusEmergency && gatherable('food')) return 'food'; // อดอาหารสำคัญกว่าแผนเก็บของ
  if (planLack && keys.includes(planLack)) return planLack;
  if (!keys.length) return 'balanced';
  let best = null;
  for (const key of keys) if (!best || (needs[key] ?? 0) > (needs[best] ?? 0)) best = key;
  const bestNeed = needs[best] ?? 0;
  if (bestNeed < P.focusThreshold) {
    // เลิกเน้นเมื่อความต้องการของจุดเดิมต่ำลงชัดเจน
    if (current !== 'balanced' && (needs[current] ?? 0) > P.focusThreshold - P.focusMargin) return current;
    return 'balanced';
  }
  if (current !== 'balanced' && current !== best && bestNeed < (needs[current] ?? 0) + P.focusMargin) return current;
  return best;
}

// ป้ายปันส่วนใช้ของเศรษฐกิจ (balance.economy.rations[key].label) ค่านี้เป็นสำรองตาม ENGINE §16
const RATION_TH = { frugal: 'ประหยัด', normal: 'ปกติ', generous: 'อิ่มหนำ' };
const rationName = (ctx, key) => ctx.balance.economy?.rations?.[key]?.label ?? RATION_TH[key] ?? key;

/**
 * คำสั่งนโยบายที่ควรทำรอบนี้ (ยังไม่ตรวจ canExecute)
 * - เรื่องที่ผู้เล่นตั้งเอง (ai.manual) ไม่แตะเลย ทั้งโหมด auto และที่ปรึกษา จนกว่าจะคืนสิทธิ์
 * - chore = งานจุกจิกที่โหมดที่ปรึกษาทำเองได้ (จุดเน้นแรงงาน, ล่ามอน, ลดปันส่วนตอนอาหารวิกฤต)
 *   ที่เหลือ (ภาษี, ปันส่วนปกติ) โหมดที่ปรึกษาเสนอเป็นคำแนะนำ (key = adviceKey)
 * @returns {Array<{ type, params, label, memo: object, chore: boolean, adviceKey: string, reason?: string }>}
 *   memo = สิ่งที่ต้องจำลง ai.memory.policy เมื่อทำสำเร็จ
 */
export function policyActions(ctx, s, needs, k, mem, { advisor = false } = {}) {
  const P = ctx.balance.ai.policy;
  const pol = mem.policy;
  const manual = manualOf(k);
  const out = [];
  const rationAction = (ration, chore, reason) => ({
    type: 'setRation', params: { key: ration }, label: `เปลี่ยนการปันส่วนอาหารเป็นแบบ${rationName(ctx, ration)}`, memo: { rationAt: ctx.minutes, prevRation: k.rationKey },
    chore, adviceKey: 'policy:ration', reason,
  });

  if (!manual.tax) {
    const tax = targetTax(ctx, s, needs);
    const moved = Math.abs(tax - num(k.tax)) >= P.taxStep;
    const reverting = tax === pol.prevTax && recentlyChanged(ctx, pol.taxAt, P.revertDays);
    if (moved && !reverting && !recentlyChanged(ctx, pol.taxAt, P.cooldownDays)) {
      out.push({
        type: 'setTax', params: { rate: tax }, label: `${tax > k.tax ? 'ขึ้น' : 'ลด'}ภาษีเป็น ${tax}%`, memo: { taxAt: ctx.minutes, prevTax: k.tax },
        chore: false, adviceKey: 'policy:tax', reason: taxReason(ctx, s, tax > k.tax),
      });
    }
  }

  if (advisor) {
    // ที่ปรึกษา (เมืองผู้เล่น) ไม่ยึดปันส่วนที่บุคลิกชอบ: อาหารพอ → เสนอปกติ (ประหยัดทำให้ความสุขต่ำ คนเกิดช้า) | ใกล้หมด → เสนอกลับเป็นประหยัด
    // วิกฤตจริง (< foodDaysCritical) ลดเอง | ผู้เล่นตั้งปันส่วนเอง → ไม่ลดเองและไม่เสนอเพิ่ม แต่ยังเตือนให้ลดตอนอาหารใกล้หมด
    const r = advisorRation(ctx, s, needs, k);
    if (r && (!manual.ration || r.down) && (r.emergency || !recentlyChanged(ctx, pol.rationAt, P.cooldownDays))) {
      out.push(rationAction(r.key, r.emergency && !manual.ration, r.reason));
    }
  } else if (!manual.ration) {
    const ration = targetRation(ctx, s, needs);
    if (ration !== k.rationKey) {
      const emergency = s.foodDays < ctx.balance.ai.needs.foodDaysCritical;
      const reverting = ration === pol.prevRation && recentlyChanged(ctx, pol.rationAt, P.revertDays);
      if (emergency || (!reverting && !recentlyChanged(ctx, pol.rationAt, P.cooldownDays))) {
        const down = RATION_ORDER.indexOf(ration) < RATION_ORDER.indexOf(k.rationKey);
        out.push(rationAction(ration, emergency && down,
          down ? `อาหารพอกินอีกราว ${Math.max(0, Math.floor(s.foodDays))} วัน` : `อาหารพอกินอีกราว ${Math.floor(s.foodDays)} วัน ชาวเมืองจะได้กินอิ่มขึ้น`));
      }
    }
  }

  if (!manual.labor) {
    const currentFocus = k.society?.laborFocus ?? pol.focus ?? 'balanced';
    const defensePlan = DEFENSE_BUILDINGS.has(mem.plan?.building) && num(s.raidLoss) > 0;
    const focus = targetFocus(ctx, s, needs, currentFocus, mem.plan?.lack, { defensePlan });
    if (focus !== currentFocus && !recentlyChanged(ctx, pol.focusAt, P.focusHoldDays)) {
      const label = focus === 'balanced' ? 'ให้ชาวเมืองกลับไปทำงานแบบสมดุล' : `ให้ชาวเมืองเน้นเก็บ${RESOURCE_LABELS[focus]}`;
      out.push({ type: 'setLaborFocus', params: { focus }, label, memo: { focusAt: ctx.minutes, focus }, chore: true, adviceKey: 'policy:labor' });
    }
  }

  if (!manual.hunt && s.activeBuildings.guild_hall > 0 && s.guildMembers > 0 && !recentlyChanged(ctx, pol.huntAt, P.huntHoldDays)) {
    const safety = needs.safety ?? 0;
    if (!s.huntMode && safety >= P.huntOn) out.push({ type: 'toggleHunt', params: { on: true }, label: 'เปิดโหมดล่ามอนสเตอร์', memo: { huntAt: ctx.minutes }, chore: true, adviceKey: 'policy:hunt' });
    else if (s.huntMode && safety <= P.huntOff) out.push({ type: 'toggleHunt', params: { on: false }, label: 'ปิดโหมดล่ามอนสเตอร์', memo: { huntAt: ctx.minutes }, chore: true, adviceKey: 'policy:hunt' });
  }
  return out;
}

/**
 * ปันส่วนที่ที่ปรึกษาเสนอ (ทีละขั้น ไม่เกิน "ปกติ") → { key, down, emergency, reason } | null = ดีอยู่แล้ว
 * ขึ้น: ประหยัด + อาหารพอ ≥ advisor.rationUpFoodDays และไม่ขาดอาหาร | ลง: อาหารพอ < advisor.rationDownFoodDays (วิกฤต < needs.foodDaysCritical)
 */
export function advisorRation(ctx, s, needs, k) {
  const A = ctx.balance.ai.advisor;
  const cur = Math.max(0, RATION_ORDER.indexOf(k.rationKey));
  const days = num(s.foodDays);
  if (cur > 0 && days < A.rationDownFoodDays) {
    const emergency = days < ctx.balance.ai.needs.foodDaysCritical;
    return { key: RATION_ORDER[cur - 1], down: true, emergency, reason: `อาหารพอกินอีกราว ${Math.max(0, Math.floor(days))} วัน ลดปันส่วนก่อนอาหารหมด` };
  }
  const up = RATION_ORDER.indexOf('normal');
  if (cur < up && days >= A.rationUpFoodDays && (needs.food ?? 0) < A.rationUpMaxFoodNeed) {
    const gain = num(ctx.balance.economy?.rations?.normal?.happiness) - num(ctx.balance.economy?.rations?.[k.rationKey]?.happiness);
    const why = gain > 0 ? ` ชาวเมืองจะมีความสุขขึ้น (+${Math.round(gain)}) และมีลูกง่ายขึ้น` : ' ชาวเมืองจะได้กินอิ่มขึ้น';
    return { key: RATION_ORDER[up], down: false, emergency: false, reason: `อาหารพอกินอีกราว ${Math.floor(days)} วัน${why}` };
  }
  return null;
}

/** เหตุผลสั้นๆ ของคำแนะนำปรับภาษี (ภาษาไทยล้วน) */
function taxReason(ctx, s, raising) {
  const N = ctx.balance.ai.needs;
  const goldFill = num(s.fill?.gold);
  if (raising) return s.happiness >= 80 ? `ชาวเมืองมีความสุขมาก (${Math.round(s.happiness)}) เก็บภาษีเพิ่มได้` : 'คลังทองเหลือน้อย ต้องการรายได้เพิ่ม';
  if (goldFill >= ctx.balance.ai.policy.richGoldFill) return `ทองเกือบเต็มคลังแล้ว (${Math.round(goldFill * 100)}%) ลดภาษีให้ชาวเมืองมีความสุขขึ้น`;
  if (s.unrest > N.unrestHigh) return `ความไม่สงบสูง (${Math.round(s.unrest)}) ลดภาษีช่วยให้เมืองสงบลง`;
  return `ความสุขของชาวเมืองต่ำ (${Math.round(s.happiness)}) ลดภาษีช่วยได้`;
}
