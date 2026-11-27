// ผู้ดูแล: ผู้ช้วย5 — ผลผลิต การบริโภค คลัง ภาษี/ปันส่วน ความสุข/ความไม่สงบ อัตราต่อวัน + addResource/spend + command setTax/setRation
//
// กติกา: ทุกการเพิ่ม/ลดทรัพยากรของเมือง "ต้อง" ผ่าน addResource / removeResource / spend / transferResource
//   - ไม่มีทางเกินคลัง ไม่ติดลบ ไม่เป็น NaN
//   - ลงบัญชีรายวันแยกตามแหล่ง (source) ใน kingdom.econ.ledger ปิดบัญชีตอนเที่ยงคืน (history system เรียก closeDay)
//   - kingdom.rates = ยอดสุทธิ 24 ชม.ล่าสุด อัปเดตทุกชั่วโมงเกม (econ.roll) — UI แสดงเป็น "/วัน" | econ.lastDay = ยอดของวันก่อนแยกแหล่ง
//
// ข้อมูลภายในของระบบนี้อยู่ใน kingdom.econ (เซฟไปกับเกม):
//   ledger   { in: { food: { gather: 12, building: 30 } }, out: { food: { eat: 20 } }, wasted: { food: 3 } } ของวันปัจจุบัน
//   lastDay  ledger ของวันก่อน + net
//   roll     ยอดสุทธิรายชั่วโมง 24 ช่องล่าสุด (ที่มาของ kingdom.rates) | basis ตัวเลขจากโลกให้ forecastPolicy
//   summary  สรุปการคำนวณรายวันล่าสุด (แรงงาน ผลผลิต การบริโภค ภาษี การขาดแคลน) ให้ UI/AI อ่าน
//   mood     ค่าเป้าหมายความสุข/ความไม่สงบ + รายการปัจจัย (UI แสดงที่มาได้)
//   effects  ผลชั่วคราว (เหตุการณ์ เทศกาล สงคราม) [{ key, label, until, happiness?, unrest?, production? }]
//   foodShortage / coldShortage (0..1 ของวันก่อน), hungryDays (อดติดกันกี่วัน) — health/population ใช้ตัดสินการตาย/ย้ายออก
import { BUILDING_BLUEPRINTS, RESOURCE_KEYS, RESOURCE_LABELS, buildingSpec, techEffect } from '@/game/config/buildings';
import { PROFESSIONS, professionEffectValue } from '@/game/config/professions';
import { seasonOf } from '@/game/core/clock';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { BALANCE } from '@/game/config/balance';
import { pushEventLog } from '@/game/core/logs';
import { EVENTS } from '@/game/core/events';
import { manualOf } from '@/game/ai/mode';

export { RESOURCE_KEYS, RESOURCE_LABELS };

const round2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const isResKey = (key) => RESOURCE_KEYS.includes(key);
const kingdomOf = (ctx, kId) => ctx?.state?.kingdoms?.[kId] ?? null;

// ============================================================================
// อาคารของแต่ละเมือง (cache ต่อนาทีในเกม หรือต่อ world.buildingsVersion ถ้าผู้ดูแลโลกเพิ่มตัวนับนี้)
// ============================================================================
const EMPTY_COUNTS = Object.freeze({});
const EMPTY_HOUSING = Object.freeze({ beds: 0, comfort: 0, upkeepGold: 0, houses: 0, byLevel: Object.freeze({}) });
let buildingCache = { grid: null, key: null, byKingdom: null };

/** ล้าง cache อาคาร (เรียกได้หลังวาง/ลบอาคารถ้าต้องการให้เห็นผลทันทีในนาทีเดียวกัน) */
export function invalidateBuildingCache() {
  buildingCache = { grid: null, key: null, byKingdom: null };
}

/** อาคารที่สร้างเสร็จและใช้งานได้ (อาคารที่กำลังก่อสร้างไม่นับ) */
export function isBuildingActive(b) {
  return Boolean(b) && !b.underConstruction && !(typeof b.progress === 'number' && b.progress < 1);
}

function buildingIndex(ctx) {
  const world = ctx?.world;
  const grid = world?.grid;
  if (!Array.isArray(grid)) return null;
  const key = typeof world.buildingsVersion === 'number' ? `v${world.buildingsVersion}` : `m${ctx.minutes}`;
  if (buildingCache.grid !== grid || buildingCache.key !== key || !buildingCache.byKingdom) {
    const byKingdom = new Map();
    for (let x = 0; x < grid.length; x++) {
      const col = grid[x];
      if (!col) continue;
      for (let y = 0; y < col.length; y++) {
        const b = col[y]?.building;
        if (!b || !b.kingdom || !isBuildingActive(b)) continue;
        let entry = byKingdom.get(b.kingdom);
        if (!entry) byKingdom.set(b.kingdom, (entry = { counts: {}, housing: { beds: 0, comfort: 0, upkeepGold: 0, houses: 0, byLevel: {} } }));
        entry.counts[b.type] = (entry.counts[b.type] || 0) + 1;
        // ที่อยู่อาศัยคิดตามระดับจริงของแต่ละหลัง (บ้านอัปเกรดได้ §18)
        if (BUILDING_BLUEPRINTS[b.type]?.category === 'housing') {
          const spec = buildingSpec(b);
          const h = entry.housing;
          h.beds += num(spec?.beds);
          h.comfort += num(spec?.comfort);
          h.upkeepGold += num(spec?.upkeep?.gold);
          h.houses += 1;
          h.byLevel[spec.level] = (h.byLevel[spec.level] || 0) + 1;
        }
      }
    }
    buildingCache = { grid, key, byKingdom };
  }
  return buildingCache;
}

/** จำนวนอาคารที่ใช้งานได้ของเมือง แยกตามชนิด { farm: 2, house: 3, townhall: 1 } */
export function buildingCounts(ctx, kId) {
  return buildingIndex(ctx)?.byKingdom.get(kId)?.counts || EMPTY_COUNTS;
}

/** ที่อยู่อาศัยของเมืองตามระดับจริง { beds, comfort, upkeepGold, houses, byLevel: { 1: n, 2: n } } */
export function housingOf(ctx, kId) {
  return buildingIndex(ctx)?.byKingdom.get(kId)?.housing || EMPTY_HOUSING;
}

// ============================================================================
// กล่องข้อมูล econ
// ============================================================================
const newLedger = () => ({ in: {}, out: {}, wasted: {} });

/** สร้าง/ซ่อมกล่อง kingdom.econ ให้ครบ (เรียกซ้ำได้ ปลอดภัยกับเซฟเก่า) */
export function ensureEcon(kingdom) {
  if (!kingdom.econ || typeof kingdom.econ !== 'object') kingdom.econ = {};
  const e = kingdom.econ;
  if (!e.ledger || typeof e.ledger !== 'object') e.ledger = newLedger();
  for (const part of ['in', 'out', 'wasted']) if (!e.ledger[part] || typeof e.ledger[part] !== 'object') e.ledger[part] = {};
  if (!Array.isArray(e.effects)) e.effects = [];
  if (typeof e.foodShortage !== 'number') e.foodShortage = 0;
  if (typeof e.coldShortage !== 'number') e.coldShortage = 0;
  if (typeof e.hungryDays !== 'number') e.hungryDays = 0;
  if (!kingdom.resources || typeof kingdom.resources !== 'object') kingdom.resources = {};
  for (const key of RESOURCE_KEYS) {
    const v = kingdom.resources[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) kingdom.resources[key] = 0;
  }
  if (!kingdom.rates || typeof kingdom.rates !== 'object') kingdom.rates = {};
  for (const key of RESOURCE_KEYS) if (typeof kingdom.rates[key] !== 'number') kingdom.rates[key] = 0;
  return e;
}

function record(kingdom, part, key, source, amount) {
  if (!amount) return;
  const led = ensureEcon(kingdom).ledger;
  if (part === 'wasted') {
    led.wasted[key] = round2((led.wasted[key] || 0) + amount);
    return;
  }
  const bucket = (led[part][key] ||= {});
  bucket[source] = round2((bucket[source] || 0) + amount);
}

// ============================================================================
// API กลาง (docs/ENGINE.md หัวข้อ 7)
// ============================================================================

/** ความจุคลังของเมือง { food, wood, stone, gold, herbs } */
export function storageCap(ctx, kId) {
  const bal = ctx.balance.economy.storage;
  const cap = { ...bal.base };
  const counts = buildingCounts(ctx, kId);
  for (const [type, count] of Object.entries(counts)) {
    const extra = BUILDING_BLUEPRINTS[type]?.storage;
    if (!extra) continue;
    for (const [key, v] of Object.entries(extra)) cap[key] = (cap[key] || 0) + v * count;
  }
  const mult = 1 + techEffect(kingdomOf(ctx, kId)?.techs, 'storageMult');
  for (const key of RESOURCE_KEYS) {
    const base = num(cap[key]);
    cap[key] = Math.floor(key === 'gold' ? base : base * mult);
  }
  return cap;
}

/** ที่ว่างในคลังของทรัพยากรหนึ่ง */
export function freeSpace(ctx, kId, key) {
  const k = kingdomOf(ctx, kId);
  if (!k || !isResKey(key)) return 0;
  return Math.max(0, storageCap(ctx, kId)[key] - num(k.resources?.[key]));
}

/**
 * เพิ่มทรัพยากรให้เมือง (ตัดส่วนที่เกินคลังทิ้ง ลงบัญชีว่าเสียไป)
 * amount ติดลบ = เอาออก (เหมือน removeResource แต่คืนค่าติดลบ)
 * @returns {number} จำนวนที่เพิ่มได้จริง
 */
export function addResource(ctx, kId, key, amount, source = 'other') {
  const k = kingdomOf(ctx, kId);
  const amt = Number(amount);
  if (!k || !isResKey(key) || !Number.isFinite(amt) || amt === 0) return 0;
  if (amt < 0) return -removeResource(ctx, kId, key, -amt, source);
  ensureEcon(k);
  const cur = num(k.resources[key]);
  const space = Math.max(0, storageCap(ctx, kId)[key] - cur);
  const added = round2(Math.min(amt, space));
  if (added > 0) {
    k.resources[key] = round2(cur + added);
    record(k, 'in', key, source, added);
  }
  if (amt - added > 0.0001) record(k, 'wasted', key, source, amt - added);
  return added;
}

/**
 * เอาทรัพยากรออกเท่าที่มี (เช่น การกิน ของเน่า ความเสียหาย) ไม่ติดลบ
 * @returns {number} จำนวนที่เอาออกได้จริง (บวก)
 */
export function removeResource(ctx, kId, key, amount, source = 'other') {
  const k = kingdomOf(ctx, kId);
  const amt = Number(amount);
  if (!k || !isResKey(key) || !Number.isFinite(amt) || amt <= 0) return 0;
  ensureEcon(k);
  const cur = num(k.resources[key]);
  const removed = round2(Math.min(cur, amt));
  if (removed > 0) {
    k.resources[key] = Math.max(0, round2(cur - removed));
    record(k, 'out', key, source, removed);
  }
  return removed;
}

/** แปลง cost ให้เป็น { key: จำนวนบวก } เฉพาะทรัพยากรที่รู้จัก (null ถ้า cost ผิดรูปแบบ) */
function normalizeCost(cost) {
  if (!cost || typeof cost !== 'object') return null;
  const out = {};
  for (const [key, v] of Object.entries(cost)) {
    if (v === 0 || v == null) continue;
    const n = Number(v);
    if (!isResKey(key) || !Number.isFinite(n) || n < 0) return null;
    out[key] = n;
  }
  return out;
}

/** มีของพอจ่าย cost ไหม (cost = { wood: 10, ... }) */
export function canAfford(kingdom, cost) {
  const c = normalizeCost(cost);
  if (!kingdom || !c) return false;
  return Object.entries(c).every(([key, v]) => num(kingdom.resources?.[key]) + 1e-9 >= v);
}

/** ทรัพยากรที่ยังขาด { wood: 5 } (ว่าง = พอ) */
export function missingResources(kingdom, cost) {
  const c = normalizeCost(cost) || {};
  const out = {};
  for (const [key, v] of Object.entries(c)) {
    const lack = round2(v - num(kingdom?.resources?.[key]));
    if (lack > 0) out[key] = lack;
  }
  return out;
}

/** "ไม้ 25, หิน 5" */
export function formatCost(cost) {
  const c = normalizeCost(cost) || {};
  const parts = Object.entries(c).map(([key, v]) => `${RESOURCE_LABELS[key]} ${round2(v)}`);
  return parts.length ? parts.join(', ') : 'ฟรี';
}

/** ข้อความเหตุผลเมื่อจ่ายไม่พอ "ทรัพยากรไม่พอ (ขาด ไม้ 5, ทอง 2)" */
export function notEnoughReason(kingdom, cost, prefix = 'ทรัพยากรไม่พอ') {
  const lack = missingResources(kingdom, cost);
  const text = Object.entries(lack).map(([key, v]) => `${RESOURCE_LABELS[key]} ${Math.ceil(v)}`).join(', ');
  return text ? `${prefix} (ขาด ${text})` : prefix;
}

/** จ่ายทั้งก้อน: พอ → หักแล้วคืน true | ไม่พอ → ไม่หักอะไรเลยและคืน false */
export function spend(ctx, kId, cost, source = 'other') {
  const k = kingdomOf(ctx, kId);
  const c = normalizeCost(cost);
  if (!k || !c || !canAfford(k, c)) return false;
  ensureEcon(k);
  for (const [key, v] of Object.entries(c)) {
    if (v <= 0) continue;
    k.resources[key] = Math.max(0, round2(num(k.resources[key]) - v));
    record(k, 'out', key, source, v);
  }
  return true;
}

/**
 * โอนทรัพยากรระหว่างเมือง เท่าที่ผู้ให้มีและผู้รับเก็บได้ (ไม่มีของหายระหว่างทาง)
 * @returns {number} จำนวนที่โอนได้จริง
 */
export function transferResource(ctx, fromId, toId, key, amount, source = 'transfer') {
  const from = kingdomOf(ctx, fromId);
  const to = kingdomOf(ctx, toId);
  const amt = Number(amount);
  if (!from || !to || fromId === toId || !isResKey(key) || !Number.isFinite(amt) || amt <= 0) return 0;
  const movable = round2(Math.min(amt, num(from.resources?.[key]), freeSpace(ctx, toId, key)));
  if (movable <= 0) return 0;
  const removed = removeResource(ctx, fromId, key, movable, source);
  const added = addResource(ctx, toId, key, removed, source);
  if (added < removed) addResource(ctx, fromId, key, removed - added, source); // กันพลาด: คืนส่วนที่รับไม่ได้
  return added;
}

/** แปลง { resource, amount } หรือ { food: 10, wood: 5 } เป็นชุดทรัพยากร (null = ผิดรูปแบบ, ว่างได้) */
function toBundle(x) {
  if (!x || typeof x !== 'object') return null;
  if (typeof x.resource === 'string') {
    const n = Number(x.amount);
    if (!isResKey(x.resource) || !Number.isFinite(n) || n < 0) return null;
    return n > 0 ? { [x.resource]: n } : {};
  }
  return normalizeCost(x);
}

/**
 * ตรวจว่าการแลก "a ให้ give แก่ b และ b ให้ get แก่ a" ทำได้ครบทั้งสองฝั่งไหม (ไม่แก้ state)
 * คิดคลังแบบสุทธิ (ของที่ให้ออกไปคืนที่ว่างก่อนรับของเข้า) ใช้ตรวจซ้ำตอนผู้รับกด "รับ" ข้อเสนอที่ค้างในคิว
 * @param {{resource: string, amount: number} | Record<string, number>} give ของที่ a ให้
 * @param {{resource: string, amount: number} | Record<string, number>} get ของที่ b ให้
 * @returns {{ ok: boolean, reason?: string }}
 */
export function exchangeStatus(ctx, aId, bId, give, get) {
  const a = kingdomOf(ctx, aId);
  const b = kingdomOf(ctx, bId);
  if (!a || !b) return { ok: false, reason: 'ไม่พบอาณาจักร' };
  if (aId === bId) return { ok: false, reason: 'แลกกับอาณาจักรตัวเองไม่ได้' };
  const g = toBundle(give);
  const r = toBundle(get);
  if (!g || !r) return { ok: false, reason: 'ข้อเสนอแลกเปลี่ยนไม่ถูกต้อง' };
  if (!Object.keys(g).length && !Object.keys(r).length) return { ok: false, reason: 'ข้อเสนอแลกเปลี่ยนว่างเปล่า' };
  const sides = [[a, aId, g, r], [b, bId, r, g]];
  for (const [k, kId, out, inc] of sides) {
    for (const [key, v] of Object.entries(out)) {
      const lack = v - num(k.resources?.[key]);
      if (lack > 1e-9) return { ok: false, reason: `[${k.name}] มี${RESOURCE_LABELS[key]}ไม่พอ (ขาด ${Math.ceil(lack)})` };
    }
    const cap = storageCap(ctx, kId);
    for (const [key, v] of Object.entries(inc)) {
      const after = num(k.resources?.[key]) - num(out[key]) + v;
      if (after > cap[key] + 1e-9) return { ok: false, reason: `คลัง${RESOURCE_LABELS[key]}ของ [${k.name}] เก็บไม่พอ (เกิน ${Math.ceil(after - cap[key])})` };
    }
  }
  return { ok: true };
}

/**
 * แลกทรัพยากรสองทางแบบ "ทั้งหมดหรือไม่มีเลย" (ตรวจ exchangeStatus ก่อน) ลงบัญชีทั้งสองฝั่งด้วย source
 * @returns {{ ok: boolean, reason?: string, given?: Record<string, number>, received?: Record<string, number> }}
 */
export function exchangeResources(ctx, aId, bId, give, get, source = 'trade') {
  const status = exchangeStatus(ctx, aId, bId, give, get);
  if (!status.ok) return status;
  const g = toBundle(give);
  const r = toBundle(get);
  // เอาของออกก่อนทั้งสองฝั่ง แล้วจึงใส่เข้า (ที่ว่างที่คืนมาจากของที่ให้ไปใช้รับของได้)
  for (const [key, v] of Object.entries(g)) removeResource(ctx, aId, key, v, source);
  for (const [key, v] of Object.entries(r)) removeResource(ctx, bId, key, v, source);
  for (const [key, v] of Object.entries(g)) addResource(ctx, bId, key, v, source);
  for (const [key, v] of Object.entries(r)) addResource(ctx, aId, key, v, source);
  return { ok: true, given: g, received: r };
}

/** ราคาสร้างอาคารจริงของเมืองนี้ (หลังผลเทค เช่น masonry) — construction ต้องใช้ตัวนี้ */
/**
 * ราคาจริงของเมืองนี้ (หลังผลเทค masonry) — construction ต้องใช้ตัวนี้
 * level = ระดับที่จะได้ (อาคารที่มีระดับ เช่นบ้าน): 1 = ค่าสร้างใหม่, 2..4 = ค่าอัปเกรดจากระดับก่อนหน้า | ระดับเกิน/อาคารไม่มีระดับแต่ขอ > 1 → null
 */
export function buildingCost(ctx, kId, type, level = 1) {
  const bp = BUILDING_BLUEPRINTS[type];
  if (!bp) return null;
  const lv = Math.floor(Number(level) || 1);
  let base = bp.cost;
  if (bp.levels) {
    if (lv < 1 || lv > bp.levels.length) return null;
    base = bp.levels[lv - 1].cost;
  } else if (lv !== 1) return null;
  const techs = kingdomOf(ctx, kId)?.techs;
  const discounted = (bp.levels && lv >= 2) || type === 'stone_house' || type === 'mansion';
  const mult = discounted ? 1 + techEffect(techs, 'housingCost') : 1;
  const out = {};
  for (const [key, v] of Object.entries(base)) out[key] = v > 0 ? Math.max(1, Math.ceil(v * mult)) : 0;
  return out;
}

// ============================================================================
// ผลชั่วคราว (เหตุการณ์/เทศกาล/สงคราม) — รวมเข้าค่าเป้าหมายความสุข/ความไม่สงบ และตัวคูณผลผลิต
// ============================================================================

/**
 * เพิ่มผลชั่วคราวให้เมือง (key เดิมจะถูกแทนที่/ต่อเวลา)
 * @param {{ key: string, label: string, days?: number, minutes?: number, happiness?: number, unrest?: number,
 *   production?: Partial<Record<'food'|'wood'|'stone'|'gold'|'herbs'|'all', number>> }} effect production = ตัวคูณ เช่น { food: 0.7 }
 */
export function addEffect(ctx, kId, effect) {
  const k = kingdomOf(ctx, kId);
  if (!k || !effect?.key) return null;
  const econ = ensureEcon(k);
  const duration = Number.isFinite(effect.minutes) ? effect.minutes : Math.round((Number(effect.days) || 1) * 1440);
  const entry = {
    key: String(effect.key),
    label: String(effect.label || effect.key),
    until: ctx.minutes + Math.max(1, duration),
  };
  if (Number.isFinite(effect.happiness)) entry.happiness = effect.happiness;
  if (Number.isFinite(effect.unrest)) entry.unrest = effect.unrest;
  if (effect.production && typeof effect.production === 'object') {
    entry.production = {};
    for (const [key, v] of Object.entries(effect.production)) {
      if ((isResKey(key) || key === 'all') && Number.isFinite(v)) entry.production[key] = Math.max(0, v);
    }
  }
  econ.effects = econ.effects.filter((x) => x.key !== entry.key);
  econ.effects.push(entry);
  return entry;
}

export function removeEffect(ctx, kId, key) {
  const k = kingdomOf(ctx, kId);
  if (!k) return;
  const econ = ensureEcon(k);
  econ.effects = econ.effects.filter((x) => x.key !== key);
}

const activeEffects = (ctx, k) => ensureEcon(k).effects.filter((x) => x.until > ctx.minutes);

/** ขยับความสุข/ความไม่สงบทันที (clamp 0–100) แล้วค่อยๆ กลับหาค่าเป้าหมายตามกลไกรายวัน */
export function adjustMood(ctx, kId, { happiness = 0, unrest = 0 } = {}) {
  const k = kingdomOf(ctx, kId);
  if (!k) return;
  if (Number.isFinite(happiness) && happiness) k.happiness = clamp(Math.round(num(k.happiness) + happiness), 0, 100);
  if (Number.isFinite(unrest) && unrest) k.unrest = clamp(Math.round(num(k.unrest) + unrest), 0, 100);
}

// ============================================================================
// ตัวช่วยที่ระบบอื่นใช้
// ============================================================================
const workingAge = (ctx) => ctx.balance.society?.workingAge ?? ctx.balance.economy.labor.workingAge;

/** ชาวเมืองของเมืองนี้ */
export const citizensOf = (ctx, kId) => (ctx.world?.agents || []).filter((a) => a.kingdom === kId);

/** ทำงานได้ไหม (ผู้ใหญ่ ไม่ป่วย ไม่บาดเจ็บ) */
export function canWork(ctx, agent) {
  if (!agent) return false;
  if (num(agent.age) < workingAge(ctx)) return false;
  if (agent.isSick) return false;
  if (typeof agent.injuredUntil === 'number' && agent.injuredUntil > ctx.minutes) return false;
  return true;
}

/** ตัวคูณผลผลิตจากความสุขและความไม่สงบ (ใช้กับอาคารและการเก็บของ) */
export function productivityFactor(ctx, kingdom) {
  const u = ctx.balance.economy.unrest;
  const p = ctx.balance.economy.productivity;
  let f = 1 - (Math.max(0, num(kingdom?.unrest) - u.productivityFrom) / 100) * u.productivityLoss;
  const h = num(kingdom?.happiness);
  if (h >= p.happyFrom) f += p.happyBonus;
  else if (h < p.sadBelow) f -= p.sadPenalty;
  return clamp(f, p.min, 1.5);
}

/** ตัวคูณผลผลิตจากผลชั่วคราว (เหตุการณ์) ของทรัพยากรหนึ่ง */
export function effectProductionMult(ctx, kingdom, key) {
  let m = 1;
  for (const e of activeEffects(ctx, kingdom)) {
    if (!e.production) continue;
    if (typeof e.production.all === 'number') m *= e.production.all;
    if (typeof e.production[key] === 'number') m *= e.production[key];
  }
  return m;
}

/** อาหารที่ต้องใช้ต่อวันตามปันส่วนปัจจุบัน */
export function foodNeedPerDay(ctx, kId) {
  const k = kingdomOf(ctx, kId);
  if (!k) return 0;
  const bal = ctx.balance.economy;
  const ration = bal.rations[k.rationKey] || bal.rations.normal;
  const age = workingAge(ctx);
  let need = 0;
  for (const a of citizensOf(ctx, kId)) need += num(a.age) < age ? ration.perAdult * bal.consumption.childFoodMult : ration.perAdult;
  return round2(need * bal.timeScale.consumption);
}

export function rationLabel(ctx, key) {
  const r = ctx.balance.economy.rations[key];
  return r ? `${r.label} (คนละ ${r.perAdult} หน่วย/วัน)` : '';
}

/** มืออาชีพที่ทำงานได้จริงของเมือง (อาชีพไม่ใช่ villager, ทำงานได้, อาคารประจำอาชีพยังอยู่, ไม่ได้อยู่กิลด์) */
export function activeProfessionals(ctx, kId) {
  const counts = buildingCounts(ctx, kId);
  return citizensOf(ctx, kId).filter((a) => {
    const p = PROFESSIONS[a.profession];
    if (!p || p.id === 'villager' || a.inGuild) return false;
    if (p.reqBuilding && !(counts[p.reqBuilding] > 0)) return false;
    return canWork(ctx, a);
  });
}

/**
 * สัดส่วนค่าจ้างมืออาชีพที่จ่ายได้ล่าสุด (0..1) — โบนัสอาชีพทุกชนิดและ XP คูณค่านี้
 * ยังไม่เคยจ่าย/ไม่มีมืออาชีพ = 1
 */
export function wageFactor(kingdom) {
  const r = kingdom?.econ?.wages?.ratio;
  return typeof r === 'number' && Number.isFinite(r) ? clamp(r, 0, 1) : 1;
}

/** ค่าจ้างต่อวันของมืออาชีพ 1 คน (ก่อน timeScale) */
export function wageOf(ctx, agent) {
  return ctx.balance.economy.professions.wagePerRank * clamp(Math.floor(agent?.rank || 1), 1, 3);
}

/** ผลรวม effect ของอาชีพทั้งเมือง เช่น professionTotal(ctx, 'K1', 'unrest') (คูณสัดส่วนค่าจ้างที่จ่ายได้แล้ว) */
export function professionTotal(ctx, kId, kind, filter = null, pros = null) {
  let sum = 0;
  for (const a of pros || activeProfessionals(ctx, kId)) sum += professionEffectValue(a.profession, a.rank, kind, filter);
  return sum * wageFactor(kingdomOf(ctx, kId));
}

/** รัศมี "เขตเมือง" ที่มอนสเตอร์ที่ไม่ได้บุกจะไม่เดินเข้า (guild ใช้ค่าเดียวกัน) */
export function townKeepOutRadius(ctx, kId) {
  const spawn = KINGDOM_SPAWNS[kId];
  const safe = ctx.balance.world?.monsters?.safeDistanceFromTown ?? 6;
  return Math.max(safe, (spawn?.radius || 0) + (ctx.balance.guild?.monsters?.townKeepOutMargin ?? 2));
}

/** มอนสเตอร์ที่อยู่ในเขตเมือง (ทำให้ชาวเมืองหวาดกลัว = สิ่งรบกวน) — ตัวที่วนอยู่นอกเขตไม่นับ */
function monstersNear(ctx, kId) {
  const spawn = KINGDOM_SPAWNS[kId];
  const r = townKeepOutRadius(ctx, kId);
  if (!spawn) return 0;
  let n = 0;
  for (const m of ctx.world?.monsters || []) if (Math.hypot(m.gx - spawn.gx, m.gy - spawn.gy) < r) n++;
  return n;
}

// ============================================================================
// รอบรายวัน
// ============================================================================
function seasonMultFor(bp, season, techs) {
  if (!bp.season) return 1;
  if (bp.season === 'farm') return Math.max(season.farmMult, season.id === 'winter' ? techEffect(techs, 'winterFarm') : 0);
  if (bp.season === 'herb') return season.herbMult;
  if (bp.season === 'fish') return season.fishMult;
  return 1;
}

const TECH_YIELD_KEY = {
  farm: 'farmYield', restaurant: 'restaurantYield', herb_garden: 'herbYield', hospital: 'herbYield',
  lumber_camp: 'toolYield', quarry: 'toolYield', workshop: 'toolYield',
};

function dailyEconomy(ctx, kId, k) {
  const bal = ctx.balance.economy;
  const ts = bal.timeScale;
  const econ = ensureEcon(k);
  const techs = k.techs || [];
  // onDay ถูกเรียกตอน 00:00 ของวันใหม่ คำนวณผลของ "วันที่เพิ่งจบ"
  const season = seasonOf(Math.max(0, ctx.minutes - 1));
  const counts = buildingCounts(ctx, kId);
  const citizens = citizensOf(ctx, kId);
  const age = workingAge(ctx);
  const adults = citizens.filter((a) => num(a.age) >= age);
  const children = citizens.length - adults.length;
  const workers = citizens.filter((a) => canWork(ctx, a));
  const laborers = workers.filter((a) => !a.inGuild);
  const pros = activeProfessionals(ctx, kId);
  const productivity = productivityFactor(ctx, k);

  // ---- ค่าบำรุงอาคาร ----
  let upkeepNeed = 0;
  for (const [type, count] of Object.entries(counts)) {
    if (BUILDING_BLUEPRINTS[type]?.category === 'housing') continue; // บ้านคิดตามระดับด้านล่าง
    upkeepNeed += num(BUILDING_BLUEPRINTS[type]?.upkeep?.gold) * count;
  }
  upkeepNeed += housingOf(ctx, kId).upkeepGold;
  // ค่าบริหารเมืองเมื่อประชากรเกินเกณฑ์ความแออัด
  const crowd = Math.max(0, citizens.length - bal.crowding.from);
  const adminGold = crowd * bal.crowding.adminGoldPerPerson * (1 + crowd * bal.crowding.adminGrowth);
  upkeepNeed += adminGold;
  upkeepNeed = round2(upkeepNeed * ts.consumption);
  const upkeepPaid = upkeepNeed > 0 ? removeResource(ctx, kId, 'gold', upkeepNeed, 'upkeep') : 0;
  const upkeepRatio = upkeepNeed > 0 ? upkeepPaid / upkeepNeed : 1;

  // ---- แรงงานประจำอาคาร ----
  let staffDemand = 0;
  for (const [type, count] of Object.entries(counts)) staffDemand += num(BUILDING_BLUEPRINTS[type]?.staff) * count;
  const laborPool = laborers.length * bal.labor.buildingShare;
  const staffing = staffDemand <= 0 ? 1 : laborers.length === 0 ? 0 : clamp(laborPool / staffDemand, bal.labor.minStaffing, 1);

  // ---- ผลผลิตอาคาร ----
  const production = {};
  const proBonusByBuilding = {};
  const wf = wageFactor(k); // ค่าจ้างเมื่อวานจ่ายได้แค่ไหน โบนัสอาชีพวันนี้ได้เท่านั้น
  for (const a of pros) {
    for (const e of PROFESSIONS[a.profession].effects) {
      if (e.kind !== 'building') continue;
      proBonusByBuilding[e.building] = (proBonusByBuilding[e.building] || 0) + e.perRank * clamp(Math.floor(a.rank || 1), 1, 3) * wf;
    }
  }
  for (const [type, count] of Object.entries(counts)) {
    const bp = BUILDING_BLUEPRINTS[type];
    if (!bp?.yield) continue;
    const techMult = 1 + (TECH_YIELD_KEY[type] ? techEffect(techs, TECH_YIELD_KEY[type]) : 0);
    const upkeepMult = bp.upkeep ? upkeepRatio : 1;
    const mult = staffing * productivity * seasonMultFor(bp, season, techs) * techMult * upkeepMult;
    // มืออาชีพแต่ละคนเพิ่มผลผลิตของอาคาร 1 หลัง (เท่ากับ yield ของ 1 หลัง × โบนัส)
    const effectiveCount = count + num(proBonusByBuilding[type]);
    for (const [key, v] of Object.entries(bp.yield)) {
      const amount = v * effectiveCount * mult * effectProductionMult(ctx, k, key) * ts.production;
      if (amount > 0) production[key] = round2((production[key] || 0) + amount);
    }
  }
  // ทองจากอาชีพ (เช่น บาริสต้า)
  const proGold = professionTotal(ctx, kId, 'gold', null, pros) * productivity * ts.production;
  for (const [key, amount] of Object.entries(production)) addResource(ctx, kId, key, amount, 'building');
  if (proGold > 0) addResource(ctx, kId, 'gold', proGold, 'profession');

  // ---- ภาษี ----
  const t = bal.tax;
  const taxRate = clamp(Math.round(num(k.tax)), t.min, t.max);
  const taxBonus = professionTotal(ctx, kId, 'tax', null, pros);
  const grossTax = adults.length * (taxRate / 100) * t.goldPerWorkerAtFull * (1 + taxBonus) * (1 - (num(k.unrest) / 100) * t.unrestLoss) * ts.production;
  const corruption = clamp(t.corruption - techEffect(techs, 'corruptionReduction') + professionTotal(ctx, kId, 'corruption', null, pros), t.minCorruption, 1);
  const taxLost = round2(grossTax * corruption);
  const taxNet = round2(Math.max(0, grossTax - taxLost));
  const taxAdded = addResource(ctx, kId, 'gold', taxNet, 'tax');
  econ.lastGoldLost = taxLost; // คอร์รัปชันเมื่อวาน (HUD)
  if ('lastGoldLost' in k) delete k.lastGoldLost; // ฟิลด์ระดับบนเดิม ไม่อยู่ใน state v5

  // ---- ค่าจ้างมืออาชีพ (จ่ายหลังรายรับของวัน) ----
  const wageDue = round2(pros.reduce((sum, a) => sum + wageOf(ctx, a), 0) * ts.consumption);
  const wagePaid = wageDue > 0 ? removeResource(ctx, kId, 'gold', wageDue, 'wages') : 0;
  const wageRatio = wageDue > 0 ? round2(clamp(wagePaid / wageDue, 0, 1)) : 1;
  econ.wages = {
    due: wageDue,
    paid: wagePaid,
    ratio: wageRatio,
    workers: pros.length,
    unpaidDays: wageRatio < 0.999 ? (Number(econ.wages?.unpaidDays) || 0) + 1 : 0,
  };
  // แจ้งวันแรกที่ค้าง และทุก unpaidLogEvery วันถ้ายังค้าง (กัน log ล้น) — ตัวเลขจำนวนเต็มตาม §16
  const W = econ.wages;
  if (W.unpaidDays > 0 && (W.unpaidDays === 1 || W.unpaidDays % bal.professions.unpaidLogEvery === 0)) {
    const owed = Math.max(1, Math.ceil(W.due - W.paid));
    const text = `💰 [${k.name}] จ่ายค่าจ้างมืออาชีพได้ ${Math.floor(W.ratio * 100)}% (ค้าง ${owed} ทอง) โบนัสอาชีพพรุ่งนี้ลดลง`;
    pushEventLog(text, kId);
    // เตือนเฉพาะเจ้าของอาณาจักร (ENGINE.md §8: ระบบเกมห้ามเช็ค activeKingdom เอง)
    if (W.unpaidDays === 1) ctx.emit(EVENTS.TOAST, { message: text, tone: 'warn', kingdomId: kId, ownerOnly: true });
  }

  // ---- การบริโภค ----
  const ration = bal.rations[k.rationKey] || bal.rations.normal;
  const foodNeed = round2((adults.length * ration.perAdult + children * ration.perAdult * bal.consumption.childFoodMult) * ts.consumption);
  const eaten = removeResource(ctx, kId, 'food', foodNeed, 'eat');
  const foodShortage = foodNeed > 0 ? clamp((foodNeed - eaten) / foodNeed, 0, 1) : 0;
  const firewoodNeed = round2(citizens.length * num(season.firewoodPerPerson) * ts.consumption);
  const burned = removeResource(ctx, kId, 'wood', firewoodNeed, 'firewood');
  const coldShortage = firewoodNeed > 0 ? clamp((firewoodNeed - burned) / firewoodNeed, 0, 1) : 0;
  econ.foodShortage = round2(foodShortage);
  econ.coldShortage = round2(coldShortage);
  econ.hungryDays = foodShortage > 0.05 ? econ.hungryDays + 1 : 0;

  // ---- ของเน่าเสีย / ของเกินคลัง ----
  const cap = storageCap(ctx, kId);
  const spoilMult = 1 - clamp(techEffect(techs, 'spoilReduction'), 0, 1);
  for (const key of RESOURCE_KEYS) {
    const stock = num(k.resources[key]);
    const rate = Math.min(1, num(bal.storage.spoilPerDay[key]) * spoilMult * ts.consumption);
    if (rate > 0 && stock > 0) removeResource(ctx, kId, key, stock * rate, 'spoil');
    const over = num(k.resources[key]) - cap[key];
    if (over > 0) removeResource(ctx, kId, key, Math.max(1, over * bal.storage.overflowLossPerDay), 'overflow');
  }

  // ---- ความสุข / ความไม่สงบ ----
  const sickCount = citizens.filter((a) => a.isSick).length;
  updateMood(ctx, kId, k, { counts, citizens, pros, foodShortage, coldShortage, taxRate, sickCount, upkeepRatio, ration, season, crowd, wageRatio });

  econ.summary = {
    day: Math.floor(ctx.minutes / 1440),
    season: season.id,
    pop: citizens.length,
    adults: adults.length,
    children,
    workers: workers.length,
    staffDemand,
    staffing: round2(staffing),
    productivity: round2(productivity),
    production,
    professionGold: round2(proGold),
    foodNeed,
    foodEaten: eaten,
    firewoodNeed,
    firewoodBurned: burned,
    foodShortage: econ.foodShortage,
    coldShortage: econ.coldShortage,
    tax: { rate: taxRate, gross: round2(grossTax), lost: taxLost, net: taxAdded, corruption: round2(corruption) },
    upkeep: { need: upkeepNeed, paid: upkeepPaid, admin: round2(adminGold * ts.consumption) },
    wages: { due: wageDue, paid: wagePaid, ratio: wageRatio },
    crowd,
  };
}

function updateMood(ctx, kId, k, d) {
  const bal = ctx.balance.economy;
  const H = bal.happiness;
  const U = bal.unrest;
  const econ = ensureEcon(k);
  const pop = d.citizens.length;
  const techs = k.techs || [];

  const housing = housingOf(ctx, kId);
  const beds = housing.beds;
  let comfort = housing.comfort;
  let noise = 0;
  let bHappy = 0;
  let bUnrest = 0;
  for (const [type, count] of Object.entries(d.counts)) {
    const bp = BUILDING_BLUEPRINTS[type];
    if (!bp) continue;
    if (bp.category === 'housing') continue; // เตียง/ความสบายของบ้านคิดตามระดับจริง (housingOf)
    noise += num(bp.noise) * count;
    const stack = bp.moodStack ? Math.min(count, bp.moodStack) : count;
    bHappy += num(bp.happiness) * stack;
    bUnrest += num(bp.unrest) * stack;
  }
  comfort *= 1 + techEffect(techs, 'housingComfort');
  const homeless = Math.max(0, pop - beds);
  const homelessPct = pop > 0 ? (homeless / pop) * 100 : 0;
  const sickPct = pop > 0 ? (d.sickCount / pop) * 100 : 0;
  const disturbance = Math.max(0, noise + monstersNear(ctx, kId) * 2 + professionTotal(ctx, kId, 'disturbance', null, d.pros));
  const effects = activeEffects(ctx, k);

  const factors = [];
  const add = (key, label, value) => { if (value) factors.push({ key, label, value: round2(value) }); };
  add('housing', homeless === 0 && pop > 0 ? 'ทุกคนมีที่อยู่อาศัย' : 'คนไร้บ้าน',
    homeless === 0 && pop > 0 ? H.housedBonus : Math.max(H.homelessPenaltyMax, homelessPct * H.homelessPenaltyPerPct));
  if (pop > 0) add('comfort', 'ความสบายของบ้าน', Math.min(H.housingComfortMax, (comfort / Math.max(pop, beds)) * H.comfortScale));
  add('ration', `ปันส่วนอาหาร${d.ration.label}`, d.ration.happiness * (1 - d.foodShortage));
  if (d.foodShortage > 0) {
    add('starvation', 'ขาดอาหาร', d.foodShortage * H.starvationPenalty
      + Math.max(H.starvationStreakMax, Math.max(0, econ.hungryDays - 1) * H.starvationStreakPenalty));
  }
  if (d.coldShortage > 0) add('cold', 'ขาดฟืนให้ความอบอุ่น', d.coldShortage * H.coldPenalty);
  add('tax', `ภาษี ${d.taxRate}%`, (bal.tax.happiness.find((r) => d.taxRate <= r.upTo) || bal.tax.happiness.at(-1)).value);
  if (sickPct > 0) add('sick', 'ชาวเมืองเจ็บป่วย', Math.max(H.sickPenaltyMax, sickPct * H.sickPenaltyPerPct));
  if (disturbance > 0) add('disturbance', 'เสียงรบกวน/มอนสเตอร์ใกล้เมือง', Math.max(H.disturbanceMax, disturbance * H.disturbancePerPoint));
  add('buildings', 'อาคารบริการ', bHappy);
  add('professions', 'มืออาชีพในเมือง', professionTotal(ctx, kId, 'happiness', null, d.pros));
  if (d.crowd > 0) add('crowding', 'ความแออัดของเมือง', d.crowd * bal.crowding.happinessPerPerson);
  if (d.upkeepRatio < 1) add('upkeep', 'ค้างค่าบำรุงอาคาร', H.unpaidHappiness * (1 - d.upkeepRatio));
  if (d.wageRatio < 1) add('wages', 'ค้างค่าจ้างมืออาชีพ', bal.professions.unpaidWagesHappiness * (1 - d.wageRatio));
  add('unrest', 'ความไม่สงบในเมือง', num(k.unrest) * H.unrestPenaltyPerPoint);
  for (const e of effects) if (e.happiness) add(`effect:${e.key}`, e.label, e.happiness);

  const happinessTarget = clamp(H.base + factors.reduce((s, f) => s + f.value, 0), 0, 100);
  k.happiness = approach(num(k.happiness), happinessTarget, H.approach);

  const unrestFactors = [];
  const addU = (key, label, value) => { if (value) unrestFactors.push({ key, label, value: round2(value) }); };
  addU('lowHappiness', 'ความสุขต่ำ', Math.max(0, U.lowHappinessThreshold - k.happiness) * U.perHappinessBelow);
  addU('homeless', 'คนไร้บ้าน', homelessPct * U.homelessPerPct);
  addU('starvation', 'ขาดอาหาร', d.foodShortage * U.starvation);
  addU('tax', 'ภาษีสูง', Math.max(0, d.taxRate - U.highTaxFrom) * U.perTaxAbove);
  if (d.crowd > 0) addU('crowding', 'ความแออัดของเมือง', d.crowd * bal.crowding.unrestPerPerson);
  if (d.wageRatio < 1) addU('wages', 'ค้างค่าจ้างมืออาชีพ', bal.professions.unpaidWagesUnrest * (1 - d.wageRatio));
  addU('buildings', 'สถานีตำรวจ/โรงพยาบาล', bUnrest);
  addU('professions', 'ตำรวจ/แพทย์', professionTotal(ctx, kId, 'unrest', null, d.pros));
  for (const e of effects) if (e.unrest) addU(`effect:${e.key}`, e.label, e.unrest);
  // แรงกดดัน (บวก) ถูกหักล้างด้วยตำรวจ/โรงพยาบาล (ลบ) ได้ไม่เกิน reliefCap
  const pressure = unrestFactors.reduce((s, f) => s + Math.max(0, f.value), 0);
  const relief = -unrestFactors.reduce((s, f) => s + Math.min(0, f.value), 0);
  const unrestTarget = clamp(pressure - Math.min(relief, pressure * U.reliefCap), 0, 100);
  k.unrest = approach(num(k.unrest), unrestTarget, U.approach);

  econ.mood = { happinessTarget: round2(happinessTarget), unrestTarget: round2(unrestTarget), factors, unrestFactors, beds, homeless, disturbance: round2(disturbance) };
}

/** ขยับเข้าหาเป้าหมายแบบจำนวนเต็ม (ห่าง ≥ 1 ขยับอย่างน้อย 1) */
function approach(cur, target, rate) {
  const diff = target - cur;
  if (Math.abs(diff) < 1) return clamp(Math.round(cur), 0, 100);
  let step = diff * rate;
  if (Math.abs(step) < 1) step = Math.sign(diff);
  return clamp(Math.round(cur + step), 0, 100);
}

// ============================================================================
// ยอด "/วัน" บนจอ = ยอดสุทธิ 24 ชม.ล่าสุด อัปเดตทุกชั่วโมงเกม (docs/ENGINE.md §19)
//   econ.roll = { h: [[อาหาร, ไม้, หิน, ทอง, สมุนไพร], …] ยอดสุทธิรายชั่วโมง (ลำดับ RESOURCE_KEYS) ≤ 24 ช่อง ใหม่สุดอยู่ท้าย,
//                 mark: [...] ยอดสุทธิของบัญชีวันนี้ ณ ชั่วโมงที่บันทึกล่าสุด }
//   ผลผลิต/ภาษี/การกินตอนเที่ยงคืนถูกรวมเข้าช่องของชั่วโมงเที่ยงคืน → ใน 24 ช่องมีรอบเที่ยงคืนพอดี 1 รอบเสมอ
//   โลกใหม่ = ยังไม่ครบ 24 ช่องก็รวมเท่าที่มี (ก่อนเริ่มโลกไม่มีอะไร) | เซฟเก่าที่ยังไม่มี roll = เติม 24 ช่องด้วยค่าเฉลี่ยรายชั่วโมงของเมื่อวานก่อน
// econ.basis = { adults, children, taxPerPoint } ตัวเลขจากโลกที่ forecastPolicy ต้องใช้ อัปเดตทุกชั่วโมงเกม
// ============================================================================
const ROLL_HOURS = 24;

function ledgerNet(led) {
  return RESOURCE_KEYS.map((key) => {
    const ins = Object.values(led?.in?.[key] || {}).reduce((s, v) => s + num(v), 0);
    const outs = Object.values(led?.out?.[key] || {}).reduce((s, v) => s + num(v), 0);
    return round2(ins - outs);
  });
}

const isNumRow = (row) => Array.isArray(row) && row.length === RESOURCE_KEYS.length && row.every((v) => typeof v === 'number' && Number.isFinite(v));
const validRoll = (roll) => Boolean(roll) && typeof roll === 'object' && Array.isArray(roll.h) && roll.h.every(isNumRow) && isNumRow(roll.mark);

/** k.rates จาก econ.roll (ไม่มี roll = ไม่แตะ) */
function applyRollingRates(k) {
  const roll = k.econ.roll;
  if (!validRoll(roll)) return;
  k.rates = Object.fromEntries(RESOURCE_KEYS.map((key, i) => [key, round2(roll.h.reduce((s, row) => s + row[i], 0))]));
}

/** ทุกต้นชั่วโมงเกม: บันทึกยอดสุทธิของชั่วโมงที่ผ่านมา แล้วคิด k.rates ใหม่ */
function rollHour(ctx, kId, k) {
  const econ = ensureEcon(k);
  const net = ledgerNet(econ.ledger);
  if (!validRoll(econ.roll)) {
    // ยังไม่มีวันก่อนหน้า (โลกใหม่) = บัญชีวันนี้เริ่มพร้อมโลก นับได้ทั้งหมด
    // เซฟเก่าที่โหลดกลางวัน = เริ่มนับจากชั่วโมงนี้ ช่องก่อนหน้าใช้ค่าเฉลี่ยรายชั่วโมงของเมื่อวาน (หลุดออกไปเองภายใน 24 ชม.)
    const lastNet = econ.lastDay?.net;
    const avg = RESOURCE_KEYS.map((key) => round2(num(lastNet?.[key]) / ROLL_HOURS));
    econ.roll = { h: lastNet ? Array.from({ length: ROLL_HOURS }, () => [...avg]) : [net], mark: net };
  } else {
    const roll = econ.roll;
    roll.h.push(net.map((v, i) => round2(v - roll.mark[i])));
    if (roll.h.length > ROLL_HOURS) roll.h.splice(0, roll.h.length - ROLL_HOURS);
    roll.mark = net;
  }
  refreshBasis(ctx, kId, k);
  applyRollingRates(k);
}

/** ตัวเลขจากโลกที่ forecastPolicy ต้องใช้ (สูตรภาษีเดียวกับ dailyEconomy) */
function refreshBasis(ctx, kId, k) {
  const bal = ctx.balance.economy;
  const t = bal.tax;
  const age = workingAge(ctx);
  const citizens = citizensOf(ctx, kId);
  const adults = citizens.filter((a) => num(a.age) >= age).length;
  const pros = activeProfessionals(ctx, kId);
  const taxBonus = professionTotal(ctx, kId, 'tax', null, pros);
  const corruption = clamp(t.corruption - techEffect(k.techs || [], 'corruptionReduction') + professionTotal(ctx, kId, 'corruption', null, pros), t.minCorruption, 1);
  const perPoint = adults * 0.01 * t.goldPerWorkerAtFull * (1 + taxBonus) * (1 - (num(k.unrest) / 100) * t.unrestLoss) * bal.timeScale.production * (1 - corruption);
  const basis = { adults, children: citizens.length - adults, taxPerPoint: Math.round(perPoint * 10000) / 10000 };
  const old = k.econ.basis;
  if (!old || old.adults !== basis.adults || old.children !== basis.children || old.taxPerPoint !== basis.taxPerPoint) k.econ.basis = basis;
}

/**
 * ปิดบัญชีของวัน: econ.lastDay = ยอดของวัน (แยกแหล่ง) แล้วเริ่มบัญชีใหม่ | k.rates = ยอด 24 ชม.ล่าสุด (ยังไม่มี econ.roll = ยอดของวันนี้)
 * history system เรียกตอนท้าย onDay (หลังทุกระบบทำงานของเที่ยงคืนแล้ว)
 */
export function closeDay(ctx, kId) {
  const k = kingdomOf(ctx, kId);
  if (!k) return;
  const econ = ensureEcon(k);
  const led = econ.ledger;
  const netRow = ledgerNet(led);
  const net = Object.fromEntries(RESOURCE_KEYS.map((key, i) => [key, netRow[i]]));
  const roll = econ.roll;
  if (validRoll(roll)) {
    // รอบเที่ยงคืน (ผลผลิต ภาษี การกิน ค่าบำรุง ฯลฯ) เกิดหลังบันทึกชั่วโมงเที่ยงคืน → รวมเข้าช่องนั้น
    const extra = netRow.map((v, i) => round2(v - roll.mark[i]));
    if (roll.h.length) roll.h[roll.h.length - 1] = roll.h[roll.h.length - 1].map((v, i) => round2(v + extra[i]));
    else roll.h.push(extra);
    roll.mark = RESOURCE_KEYS.map(() => 0);
  }
  econ.lastDay = { day: Math.floor((ctx.minutes - 1) / 1440) + 1, in: led.in, out: led.out, wasted: led.wasted, net };
  econ.ledger = newLedger();
  econ.effects = econ.effects.filter((e) => e.until > ctx.minutes);
  if (validRoll(roll)) {
    refreshBasis(ctx, kId, k);
    applyRollingRates(k);
  } else k.rates = { ...net };
}

// ============================================================================
// ตัวเลขพยากรณ์ให้ UI (pure: อ่าน state อย่างเดียว ไม่ใช้ world/rng) — docs/ENGINE.md §19
// ============================================================================
const taxHappiness = (bal, rate) => (bal.tax.happiness.find((r) => rate <= r.upTo) || bal.tax.happiness.at(-1)).value;
const round1 = (v) => Math.round(v * 10) / 10;

/**
 * ผลของนโยบาย "ต่อวัน" ถ้าตั้งภาษี/ปันส่วนตามนี้ (ไม่ส่ง = ใช้ค่าปัจจุบัน) — คิดจากยอด 24 ชม.ล่าสุดแล้วแทนส่วนภาษี/การกินด้วยค่าใหม่
 * @param {object} state gameState
 * @param {string} kId
 * @param {{ tax?: number, rationKey?: string }} [opts]
 * @returns {{ goldPerDay: number, foodPerDay: number, happinessTarget: number, unrestTarget: number, taxGold: number, foodNeed: number, tax: number, rationKey: string } | null}
 *   goldPerDay / foodPerDay = ยอดสุทธิต่อวันที่คาด (รวมทุกแหล่ง) | happinessTarget / unrestTarget = ค่าที่ความสุข/ความไม่สงบจะค่อยๆ เข้าหา
 *   taxGold = ทองภาษีต่อวัน (หลังคอร์รัปชัน) | foodNeed = อาหารที่ชาวเมืองกินต่อวัน
 */
export function forecastPolicy(state, kId, opts = {}) {
  const k = state?.kingdoms?.[kId];
  if (!k) return null;
  const bal = BALANCE.economy;
  const econ = k.econ || {};
  const t = bal.tax;
  const rawTax = opts?.tax ?? k.tax;
  const tax = clamp(Math.round(Number(rawTax) || 0), t.min, t.max);
  const rationKey = typeof opts?.rationKey === 'string' && Object.hasOwn(bal.rations, opts.rationKey) ? opts.rationKey
    : Object.hasOwn(bal.rations, k.rationKey) ? k.rationKey : 'normal';
  const ration = bal.rations[rationKey];
  const basis = econ.basis || {};
  const summary = econ.summary || {};

  const taxGold = num(basis.taxPerPoint) * tax;
  const foodNeed = (num(basis.adults) + num(basis.children) * bal.consumption.childFoodMult) * ration.perAdult * bal.timeScale.consumption;
  // ยอด 24 ชม. มีรอบเที่ยงคืนล่าสุด 1 รอบ = ภาษี/การกินใน econ.summary → แทนด้วยค่าที่คาด
  const goldPerDay = num(k.rates?.gold) - num(summary.tax?.net) + taxGold;
  const foodPerDay = num(k.rates?.food) + num(summary.foodEaten) - foodNeed;

  const shortage = clamp(num(econ.foodShortage), 0, 1);
  const factors = Array.isArray(econ.mood?.factors) ? econ.mood.factors : [];
  let happinessTarget = bal.happiness.base;
  for (const f of factors) if (f.key !== 'tax' && f.key !== 'ration') happinessTarget += num(f.value);
  happinessTarget += taxHappiness(bal, tax) + ration.happiness * (1 - shortage);

  const U = bal.unrest;
  const uf = (Array.isArray(econ.mood?.unrestFactors) ? econ.mood.unrestFactors : []).filter((f) => f.key !== 'tax').map((f) => num(f.value));
  uf.push(Math.max(0, tax - U.highTaxFrom) * U.perTaxAbove);
  const pressure = uf.reduce((s, v) => s + Math.max(0, v), 0);
  const relief = -uf.reduce((s, v) => s + Math.min(0, v), 0);
  const unrestTarget = clamp(pressure - Math.min(relief, pressure * U.reliefCap), 0, 100);

  return {
    goldPerDay: round1(goldPerDay),
    foodPerDay: round1(foodPerDay),
    happinessTarget: Math.round(clamp(happinessTarget, 0, 100)),
    unrestTarget: Math.round(unrestTarget),
    taxGold: round1(taxGold),
    foodNeed: round1(foodNeed),
    tax,
    rationKey,
  };
}

/** อาหารในคลังพอกินอีกกี่วัน ตามยอดสุทธิที่คาด (ปันส่วนปัจจุบัน) | อาหารไม่ลดลง = Infinity */
export function foodDaysLeft(state, kId) {
  const k = state?.kingdoms?.[kId];
  if (!k) return Infinity;
  const perDay = forecastPolicy(state, kId)?.foodPerDay ?? 0;
  if (perDay >= 0) return Infinity;
  return round1(Math.max(0, num(k.resources?.food)) / -perDay);
}

/**
 * ยอด "/วัน" (k.rates) เก็บมากี่ชั่วโมงแล้ว — โลกใหม่ยังไม่ครบ 24 ชม. ยอดคือของที่ได้/ใช้เท่าที่ผ่านมา
 * @returns {{ hours: number, ready: boolean }} hours 0–24 | ready = ครบ 24 ชม. (เซฟเก่าที่เพิ่งโหลด = ครบทันที เพราะเติมด้วยค่าเฉลี่ยของเมื่อวาน)
 */
export function rateCoverage(state, kId) {
  const h = state?.kingdoms?.[kId]?.econ?.roll?.h;
  const hours = Array.isArray(h) ? Math.min(ROLL_HOURS, h.length) : 0;
  return { hours, ready: hours >= ROLL_HOURS };
}

// ============================================================================
// ตลาดกลาง: ซื้อ/ขายอาหาร ไม้ หิน สมุนไพร ด้วยทอง (ทางฟื้นเมื่ออาหารหมดแต่มีทอง)
// marketQuote อ่านจาก state อย่างเดียว (UI/AI เรียกได้) — ข้อมูลที่ต้องรู้จากโลก (จำนวนร้านค้า ความจุคลัง)
// ถูกสำเนาไว้ใน kingdom.econ.market ทุกนาทีโดย economySystem.onTick ราคาบนจอจึงเท่าราคาที่หักจริงเสมอ
//   econ.market = { day, bought: { food: n }, sold: { ... }, shops, cap: { food, wood, stone, gold, herbs } }
// ============================================================================
export const MARKET_CLIP_TEXT = Object.freeze({ limit: 'ตัดตามเพดานวันนี้', storage: 'ตัดตามที่ว่างในคลัง', stock: 'ตัดตามของที่มี', goldCap: 'ตัดตามที่ว่างในคลังทอง' });

function ensureMarket(kingdom, today) {
  const econ = ensureEcon(kingdom);
  if (!econ.market || typeof econ.market !== 'object') econ.market = { day: today, bought: {}, sold: {}, shops: 0, cap: null };
  const mk = econ.market;
  if (mk.day !== today) { mk.day = today; mk.bought = {}; mk.sold = {}; }
  if (!mk.bought || typeof mk.bought !== 'object') mk.bought = {};
  if (!mk.sold || typeof mk.sold !== 'object') mk.sold = {};
  return mk;
}

function refreshMarket(ctx, kId, k) {
  const mk = ensureMarket(k, Math.floor(ctx.minutes / 1440));
  const shops = buildingCounts(ctx, kId).shop || 0;
  if (mk.shops !== shops) mk.shops = shops;
  const cap = storageCap(ctx, kId);
  if (!mk.cap || RESOURCE_KEYS.some((r) => mk.cap[r] !== cap[r])) mk.cap = cap;
}

/**
 * มีพันธมิตรที่ยังมีผลอย่างน้อย 1 เมืองไหม — อ่าน gameState.pacts ตามสัญญา §21 ({ a, b, type, until }, until null = ไม่มีกำหนด)
 * (ไม่ import alliesOf จาก diplomacy เพราะ diplomacy import economy อยู่แล้ว)
 */
export function hasAlliance(state, kId) {
  const minutes = num(state?.minutes);
  const pacts = Array.isArray(state?.pacts) ? state.pacts : [];
  return pacts.some((p) => p && p.type === 'alliance' && (p.a === kId || p.b === kId)
    && (p.until === null || p.until === undefined || p.until > minutes)
    && Boolean(state.kingdoms?.[p.a === kId ? p.b : p.a]));
}

/**
 * ราคาซื้อขายกับตลาดกลาง (ไม่แก้ state ไม่ใช้ rng) — คำสั่ง market ใช้ตัวนี้คิดราคา ราคาบนจอจึงเท่าที่หักจริง
 * @returns {{ ok: boolean, reason?: string, side: string, resource: string, requested: number, amount: number, gold: number,
 *   unitPrice: number, basePrice: number, fee: number, remainingToday: number, limitToday: number, maxAmount: number,
 *   clippedBy?: 'limit'|'storage'|'stock'|'goldCap', allianceDiscount: number }}
 *   unitPrice = ราคาต่อหน่วยที่จ่าย/ได้จริง (รวมค่าธรรมเนียมแล้ว) | basePrice = ราคากลางก่อนค่าธรรมเนียม
 *   allianceDiscount = สัดส่วนที่ค่าธรรมเนียมลดเพราะมีพันธมิตร (0 = ไม่มีพันธมิตร) ให้ UI บอก "ส่วนลดพันธมิตร"
 *   amount = จำนวนที่จะซื้อ/ขายจริง (อาจถูกตัด ดู clippedBy) | gold = ทองที่จ่าย (ซื้อ) / ได้รับ (ขาย) จำนวนเต็ม รวมค่าธรรมเนียมแล้ว
 *   fee = ค่าธรรมเนียมเป็นทอง (ส่วนต่างจากราคากลาง) | remainingToday = หน่วยที่ยังซื้อ/ขายได้วันนี้ (แยกตาม side+resource)
 *   maxAmount = ทำได้สูงสุดตอนนี้ (รวมเงื่อนไขทอง/คลัง/ของที่มี) | ok:false ยังมี unitPrice และ gold ของจำนวนที่ขอ (ให้ UI แสดงราคาบนปุ่มที่ปิด)
 */
export function marketQuote(state, kingdomId, side, resource, amount) {
  const M = BALANCE.economy.market;
  const k = state?.kingdoms?.[kingdomId];
  const requested = typeof amount === 'string' && amount.trim() !== '' ? Number(amount) : amount;
  const base = { ok: false, side, resource, requested, amount: 0, gold: 0, unitPrice: 0, basePrice: 0, fee: 0, remainingToday: 0, limitToday: 0, maxAmount: 0, allianceDiscount: 0 };
  if (!k) return { ...base, reason: 'ไม่พบอาณาจักรนี้' };
  if (side !== 'buy' && side !== 'sell') return { ...base, reason: 'เลือกว่าจะซื้อหรือขาย' };
  if (typeof resource !== 'string' || !M.resources.includes(resource)) {
    return { ...base, reason: `ตลาดซื้อขายได้เฉพาะ${M.resources.map((r) => RESOURCE_LABELS[r]).join(' ')}` };
  }
  const label = RESOURCE_LABELS[resource];
  const today = Math.floor((Number(state.minutes) || 0) / 1440);
  const mk = k.econ?.market;
  const shops = Math.min(M.maxShops, Math.max(0, Number(mk?.shops) || 0));
  const limit = Math.floor((side === 'buy' ? M.dailyBuy : M.dailySell)[resource] * (1 + M.capPerShop * shops));
  const used = mk && mk.day === today ? Number((side === 'buy' ? mk.bought : mk.sold)?.[resource]) || 0 : 0;
  const remaining = Math.max(0, limit - used);
  const allianceDiscount = hasAlliance(state, kingdomId) ? Math.min(1, Math.max(0, num(M.allianceFeeCut))) : 0;
  const feeRate = (side === 'buy' ? (shops > 0 ? M.shopBuyFee : M.buyFee) : (shops > 0 ? M.shopSellFee : M.sellFee)) * (1 - allianceDiscount);
  const basePrice = M.basePrice[resource];
  const unitPrice = round2(basePrice * (side === 'buy' ? 1 + feeRate : 1 - feeRate));
  const priceOf = (n) => (side === 'buy' ? Math.ceil(round2(n * unitPrice)) : Math.floor(round2(n * unitPrice)));
  const info = { ...base, unitPrice, basePrice, remainingToday: remaining, limitToday: limit, allianceDiscount };
  if (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 1 || requested > M.maxAmount) {
    return { ...info, reason: `จำนวนต้องเป็นจำนวนเต็ม 1–${M.maxAmount}` };
  }
  const cap = mk?.cap ?? BALANCE.economy.storage.base;
  const stock = num(k.resources?.[resource]);
  const gold = num(k.resources?.gold);
  const failed = (reason, maxAmount) => ({ ...info, gold: priceOf(requested), maxAmount, reason });

  if (side === 'buy') {
    const space = Math.max(0, Math.floor(num(cap[resource]) - stock));
    let affordable = Math.floor(Math.floor(gold) / unitPrice);
    while (affordable > 0 && priceOf(affordable) > gold) affordable--;
    const maxAmount = Math.max(0, Math.min(remaining, space, affordable, M.maxAmount));
    let qty = requested;
    let clippedBy;
    if (qty > remaining) { qty = remaining; clippedBy = 'limit'; }
    if (qty > space) { qty = space; clippedBy = 'storage'; }
    if (qty <= 0) {
      return failed(remaining <= 0 ? `วันนี้ซื้อ${label}ครบเพดานแล้ว (${limit} หน่วย/วัน) รอพรุ่งนี้` : `คลัง${label}เต็ม ซื้อเพิ่มไม่ได้`, maxAmount);
    }
    const total = priceOf(qty);
    if (total > gold) {
      // คืนจำนวน/ราคาหลังตัดเพดาน/คลังแล้ว ให้ปุ่มบนจอตรงกับเหตุผล
      return { ...info, amount: qty, gold: total, maxAmount, ...(clippedBy ? { clippedBy } : {}),
        reason: `ทองไม่พอ (ต้องใช้ ทอง ${total} มี ${Math.floor(gold)}${maxAmount > 0 ? ` ซื้อได้สูงสุด ${maxAmount} หน่วย` : ''})` };
    }
    return { ...info, ok: true, amount: qty, gold: total, fee: round2(total - qty * basePrice), maxAmount, ...(clippedBy ? { clippedBy } : {}) };
  }

  const available = Math.floor(stock);
  const goldSpace = Math.max(0, Math.floor(num(cap.gold) - gold));
  let byGold = Math.floor(goldSpace / unitPrice);
  while (byGold > 0 && priceOf(byGold) > goldSpace) byGold--;
  const maxAmount = Math.max(0, Math.min(remaining, available, byGold, M.maxAmount));
  let qty = requested;
  let clippedBy;
  if (qty > remaining) { qty = remaining; clippedBy = 'limit'; }
  if (qty > available) { qty = available; clippedBy = 'stock'; }
  if (priceOf(qty) > goldSpace) { qty = Math.min(qty, byGold); clippedBy = 'goldCap'; }
  if (qty <= 0) {
    const reason = remaining <= 0 ? `วันนี้ขาย${label}ครบเพดานแล้ว (${limit} หน่วย/วัน) รอพรุ่งนี้`
      : available <= 0 ? `ไม่มี${label}ในคลังให้ขาย` : 'คลังทองเต็ม รับทองเพิ่มไม่ได้';
    return failed(reason, maxAmount);
  }
  const total = priceOf(qty);
  return { ...info, ok: true, amount: qty, gold: total, fee: round2(qty * basePrice - total), maxAmount, ...(clippedBy ? { clippedBy } : {}) };
}

function market(ctx, params) {
  const { kingdom: k, kingdomId } = ctx;
  const q = marketQuote(ctx.state, kingdomId, params?.side, params?.resource, params?.amount);
  if (!q.ok) return { ok: false, reason: q.reason, data: q };
  if (ctx.dryRun) return { ok: true, data: q };
  const label = RESOURCE_LABELS[q.resource];
  const mk = ensureMarket(k, Math.floor(ctx.minutes / 1440));
  if (q.side === 'buy') {
    if (!spend(ctx, kingdomId, { gold: q.gold }, 'market')) return { ok: false, reason: 'ทองไม่พอ' };
    addResource(ctx, kingdomId, q.resource, q.amount, 'market');
    mk.bought[q.resource] = (mk.bought[q.resource] || 0) + q.amount;
  } else {
    if (!spend(ctx, kingdomId, { [q.resource]: q.amount }, 'market')) return { ok: false, reason: `${label}ไม่พอ` };
    addResource(ctx, kingdomId, 'gold', q.gold, 'market');
    mk.sold[q.resource] = (mk.sold[q.resource] || 0) + q.amount;
  }
  const clip = q.clippedBy ? ` (ขอ ${q.requested} หน่วย ${MARKET_CLIP_TEXT[q.clippedBy]})` : '';
  const message = q.side === 'buy'
    ? `🏪 [${k.name}] ซื้อ${label} ${q.amount} หน่วย จ่ายทอง ${q.gold}${clip}`
    : `🏪 [${k.name}] ขาย${label} ${q.amount} หน่วย ได้ทอง ${q.gold}${clip}`;
  return { ok: true, message, data: q };
}

// ============================================================================
// ระบบ + คำสั่ง
// ============================================================================
export const economySystem = {
  id: 'economy',
  onReset(ctx) {
    invalidateBuildingCache();
    for (const k of Object.values(ctx.state.kingdoms)) {
      ensureEcon(k);
      // มียอด 24 ชม. (econ.roll) = k.rates ที่เซฟไว้ถูกอยู่แล้ว | เซฟเก่า = ใช้ยอดของวันก่อนไปจนกว่าจะครบชั่วโมงแรก
      if (validRoll(k.econ.roll)) applyRollingRates(k);
      else if (k.econ.lastDay?.net) k.rates = { ...k.rates, ...k.econ.lastDay.net };
      k.tax = clamp(Math.round(num(k.tax)), ctx.balance.economy.tax.min, ctx.balance.economy.tax.max);
      if (!ctx.balance.economy.rations[k.rationKey]) k.rationKey = 'normal';
      k.ration = rationLabel(ctx, k.rationKey);
    }
  },
  onTick(ctx) {
    // สำเนาข้อมูลจากโลกที่ marketQuote ต้องใช้ (จำนวนร้านค้า ความจุคลัง) — เขียนเฉพาะเมื่อเปลี่ยน
    for (const [kId, k] of Object.entries(ctx.state.kingdoms)) refreshMarket(ctx, kId, k);
  },
  onHour(ctx) {
    // ยอด "/วัน" = 24 ชม.ล่าสุด (เห็นผลภายใน 1 ชม. แทนการรอเที่ยงคืน) + ตัวเลขให้ forecastPolicy
    for (const [kId, k] of Object.entries(ctx.state.kingdoms)) rollHour(ctx, kId, k);
  },
  onDay(ctx) {
    for (const [kId, k] of Object.entries(ctx.state.kingdoms)) dailyEconomy(ctx, kId, k);
  },
};

function setTax(ctx, params) {
  const { kingdom: k } = ctx;
  const t = ctx.balance.economy.tax;
  const raw = params?.rate;
  const rate = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
  if (typeof rate !== 'number' || !Number.isInteger(rate) || rate < t.min || rate > t.max) {
    return { ok: false, reason: `อัตราภาษีต้องเป็นจำนวนเต็ม ${t.min}–${t.max}%` };
  }
  // ผู้เล่นกดค่าเดิมซ้ำได้ครั้งแรก = ยึดสิทธิ์ตั้งภาษีเอง (ai.manual.tax §19)
  if (rate === k.tax && !(ctx.source === 'player' && !manualOf(k).tax)) {
    return { ok: false, reason: `ภาษีเป็น ${rate}% อยู่แล้ว` };
  }
  if (ctx.dryRun) return { ok: true };
  const before = k.tax;
  k.tax = rate; // ผู้เล่นสั่ง → executeCommand ตั้ง ai.manual.tax เอง (markManual §19)
  const text = rate > before ? `ขึ้นภาษีเป็น ${rate}%` : rate < before ? `ลดภาษีเป็น ${rate}%` : `คงภาษีไว้ที่ ${rate}%`;
  return { ok: true, message: `[${k.name}] ${text}`, data: { rate, before } };
}

function setRation(ctx, params) {
  const { kingdom: k } = ctx;
  const rations = ctx.balance.economy.rations;
  const key = params?.key;
  if (typeof key !== 'string' || !Object.hasOwn(rations, key)) {
    return { ok: false, reason: `ไม่รู้จักรูปแบบการปันส่วนนี้ (เลือก ${Object.values(rations).map((r) => r.label).join(' / ')})` };
  }
  if (key === k.rationKey && !(ctx.source === 'player' && !manualOf(k).ration)) {
    return { ok: false, reason: `ปันส่วนแบบ${rations[key].label}อยู่แล้ว` };
  }
  if (ctx.dryRun) return { ok: true };
  k.rationKey = key;
  k.ration = rationLabel(ctx, key); // ผู้เล่นสั่ง → executeCommand ตั้ง ai.manual.ration เอง
  return { ok: true, message: `[${k.name}] เปลี่ยนการปันส่วนอาหารเป็นแบบ${k.ration}`, data: { key } };
}

export const economyCommands = { setTax, setRation, market };

// ใช้ในเทสต์
export const _internal = { dailyEconomy, approach };
