// ผู้ดูแล: ผู้ช้วย5 — เหตุการณ์สุ่มในโลก (สุ่มด้วย ctx.rng, ขึ้นกับฤดู/อาคาร, ทรัพยากรผ่าน addResource/removeResource)
// - กลางวัน (balance.economy.events.activeHours) แต่ละเมืองมีโอกาสเกิดเหตุการณ์ได้ไม่เกินวันละ 1 ครั้ง
// - เที่ยงคืน: เมืองที่ความไม่สงบสูงมีโอกาสเกิดจลาจล
// เหตุการณ์แจ้ง toast + เสียงแบบ ownerOnly (ENGINE.md §8): คนเดียวขึ้นเมื่อเลือกอาณาจักรนั้นอยู่ ออนไลน์ส่งให้เจ้าของ
import { seasonOf } from '@/game/core/clock';
import { EVENTS } from '@/game/core/events';
import { pushEventLog } from '@/game/core/logs';
import {
  activeProfessionals, addEffect, addResource, adjustMood, buildingCounts, ensureEcon, removeResource,
} from '@/game/sim/systems/economy';
import { gainXp } from '@/game/sim/systems/professions';

const roll = (ctx, range) => (Array.isArray(range) ? ctx.rng.int(range[0], range[1]) : Number(range) || 0);
/** ตัวเลขใน log เป็นจำนวนเต็ม (docs/ENGINE.md §16) */
const n = (v) => Math.round(Number(v) || 0);

// แต่ละเหตุการณ์: apply(ctx, kId, k, def) → ข้อความ (ไม่มีข้อความ = ไม่เกิดผล ไม่บันทึก)
const HANDLERS = {
  merchant(ctx, kId, k, def) {
    const got = n(addResource(ctx, kId, 'food', roll(ctx, def.food), 'event'));
    return got > 0 ? `🎪 [${k.name}] พ่อค้าเร่แวะเยือน มอบอาหาร +${got}` : null;
  },
  gold_vein(ctx, kId, k, def) {
    const got = n(addResource(ctx, kId, 'gold', roll(ctx, def.gold), 'event'));
    return got > 0 ? `🌟 [${k.name}] คนงานเหมืองขุดพบสายแร่ทองคำ ทอง +${got}` : null;
  },
  lost_purse(ctx, kId, k, def) {
    const got = n(addResource(ctx, kId, 'gold', roll(ctx, def.gold), 'event'));
    return got > 0 ? `👛 [${k.name}] ชาวเมืองเก็บถุงเงินเก่าได้และนำมามอบให้คลัง ทอง +${got}` : null;
  },
  storm(ctx, kId, k, def) {
    const lost = n(removeResource(ctx, kId, 'wood', roll(ctx, def.wood), 'event'));
    return lost > 0 ? `🌧️ [${k.name}] พายุฝนถล่ม ไม้ในคลังเปียกเสียหาย -${lost}` : null;
  },
  drought(ctx, kId, k, def) {
    addEffect(ctx, kId, { key: 'drought', label: 'ภัยแล้ง', days: def.days, production: { food: def.foodMult } });
    return `☀️ [${k.name}] ภัยแล้งเยือน ผลผลิตอาหารลดลง ${Math.round((1 - def.foodMult) * 100)}% เป็นเวลา ${def.days} วัน`;
  },
  bumper_harvest(ctx, kId, k, def) {
    addEffect(ctx, kId, { key: 'bumper_harvest', label: 'ผลผลิตงอกงาม', days: def.days, production: { food: def.foodMult } });
    return `🌾 [${k.name}] ฤดูเก็บเกี่ยวงอกงามเป็นพิเศษ ผลผลิตอาหาร +${Math.round((def.foodMult - 1) * 100)}% เป็นเวลา ${def.days} วัน`;
  },
  blizzard(ctx, kId, k, def) {
    const lost = n(removeResource(ctx, kId, 'wood', roll(ctx, def.wood), 'event'));
    addEffect(ctx, kId, { key: 'blizzard', label: 'พายุหิมะ', days: def.days, happiness: def.happiness });
    return `❄️ [${k.name}] พายุหิมะพัดถล่ม${lost > 0 ? ` ต้องเผาฟืนเพิ่ม ไม้ -${lost}` : ''} ชาวเมืองหนาวสั่น`;
  },
  herb_bloom(ctx, kId, k, def) {
    const got = n(addResource(ctx, kId, 'herbs', roll(ctx, def.herbs), 'event'));
    return got > 0 ? `🌿 [${k.name}] สมุนไพรป่ารอบเมืองออกดอกเต็มทุ่ง สมุนไพร +${got}` : null;
  },
  lanterns(ctx, kId, k, def) {
    addEffect(ctx, kId, { key: 'lanterns', label: 'เทศกาลโคมไฟ', days: def.days, happiness: def.happiness });
    return `🏮 [${k.name}] ชาวเมืองจัดเทศกาลโคมไฟกันเอง บรรยากาศอบอุ่น ความสุข +${def.happiness}`;
  },
  scholar(ctx, kId, k, def) {
    const pros = activeProfessionals(ctx, kId);
    if (!pros.length) return null;
    for (const a of pros) gainXp(ctx, a, def.xp);
    return `📚 [${k.name}] นักปราชญ์พเนจรมาสอนที่โรงเรียน มืออาชีพ ${pros.length} คนได้ประสบการณ์ +${def.xp}`;
  },
  caravan(ctx, kId, k, def) {
    const got = n(addResource(ctx, kId, 'gold', roll(ctx, def.gold), 'event'));
    return got > 0 ? `🐫 [${k.name}] กองคาราวานแวะค้าขายที่ตลาด ทอง +${got}` : null;
  },
  pests(ctx, kId, k, def) {
    const lost = n(removeResource(ctx, kId, 'food', roll(ctx, def.food), 'event'));
    return lost > 0 ? `🦗 [${k.name}] ตั๊กแตนบุกแปลงเกษตร อาหารเสียหาย -${lost}` : null;
  },
};

function eligible(ctx, kId, k, def, season) {
  if (def.seasons && !def.seasons.includes(season.id)) return false;
  if (def.requires && !((buildingCounts(ctx, kId)[def.requires] || 0) > 0)) return false;
  if (typeof def.minHappiness === 'number' && (k.happiness || 0) < def.minHappiness) return false;
  return true;
}

function pickEvent(ctx, kId, k) {
  const season = seasonOf(ctx.minutes);
  const pool = Object.entries(ctx.balance.economy.events.defs)
    .filter(([id, def]) => HANDLERS[id] && eligible(ctx, kId, k, def, season));
  const total = pool.reduce((s, [, def]) => s + (def.weight || 1), 0);
  if (total <= 0) return null;
  let r = ctx.rng.next() * total;
  for (const [id, def] of pool) {
    r -= def.weight || 1;
    if (r < 0) return [id, def];
  }
  return pool[pool.length - 1];
}

function announce(ctx, kId, text) {
  pushEventLog(text, kId);
  ctx.emit(EVENTS.TOAST, { message: text, tone: 'info', kingdomId: kId, ownerOnly: true });
  ctx.emit(EVENTS.SFX, { kind: 'event', kingdomId: kId, ownerOnly: true });
}

/** ให้เกิดเหตุการณ์ id กับเมือง kId ทันที (เทสต์/ดีบัก) คืนข้อความหรือ null */
export function triggerEvent(ctx, kId, id) {
  const k = ctx.state.kingdoms[kId];
  const def = ctx.balance.economy.events.defs[id];
  if (!k || !def || !HANDLERS[id]) return null;
  const text = HANDLERS[id](ctx, kId, k, def);
  if (text) announce(ctx, kId, text);
  return text;
}

function riots(ctx) {
  const R = ctx.balance.economy.events.riot;
  for (const [kId, k] of Object.entries(ctx.state.kingdoms)) {
    if ((k.unrest || 0) < R.unrestFrom || !ctx.rng.chance(R.chancePerDay)) continue;
    const gold = n(removeResource(ctx, kId, 'gold', (k.resources.gold || 0) * R.goldLoss, 'riot'));
    const food = n(removeResource(ctx, kId, 'food', (k.resources.food || 0) * R.foodLoss, 'riot'));
    addEffect(ctx, kId, { key: 'riot', label: 'จลาจล', days: R.days, happiness: R.happiness });
    adjustMood(ctx, kId, { unrest: R.unrestRelief });
    const loot = [gold > 0 ? `ทอง -${gold}` : '', food > 0 ? `อาหาร -${food}` : ''].filter(Boolean).join(' ');
    announce(ctx, kId, `🔥 [${k.name}] เกิดจลาจล! ${loot ? `ฝูงชนบุกคลัง ${loot}` : 'ฝูงชนออกมาประท้วงทั่วเมือง'}`);
  }
}

export const worldEventsSystem = {
  id: 'worldEvents',
  onHour(ctx) {
    const E = ctx.balance.economy.events;
    const [from, to] = E.activeHours;
    if (ctx.hour < from || ctx.hour > to) return;
    const chance = E.dailyChance / (to - from + 1);
    const today = Math.floor(ctx.minutes / 1440);
    for (const [kId, k] of Object.entries(ctx.state.kingdoms)) {
      const econ = ensureEcon(k);
      if (econ.lastEventDay === today || !ctx.rng.chance(chance)) continue;
      const picked = pickEvent(ctx, kId, k);
      if (!picked) continue;
      econ.lastEventDay = today;
      const [id, def] = picked;
      const text = HANDLERS[id](ctx, kId, k, def);
      if (text) announce(ctx, kId, text);
    }
  },
  onDay(ctx) {
    riots(ctx);
  },
};

export const worldEventsCommands = {};
