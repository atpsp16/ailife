// ผู้ดูแล: ผู้ช้วย6 — ความสัมพันธ์ ของขวัญ การค้า แค้น/บุญคุณ สัญญา + command gift/trade/respondOffer/cancelPact
// - ความสัมพันธ์ -100..100 เก็บใน gameState.relations (key เรียงตัวอักษร) ค่อยๆ กลับหาค่ากลางทุกเที่ยงคืน
//   ค่ากลาง = baseline + บุคลิก − แค้น + บุญคุณ + สัญญา (ENGINE §21)
// - ของขวัญ/การค้าโอนผ่าน transferResource ของเศรษฐกิจ จึงไม่เกินคลังผู้รับ (QA giftOverCap)
// - การค้า: อีกฝ่ายตัดสินด้วย utility ของตัวเอง (game/ai/negotiation.js) ไม่ใช่สำเร็จเสมอ
// กล่องข้อมูล kingdom.diplo = { cooldowns: { 'buyLand:K2': นาที, war: นาที, 'truce:K3': นาที }, weariness, recent[], gifts[], inbox[],
//   ledger: { [otherId]: { grudge, gratitude, wars, tilesLost, lastHostileAt, lastKindAt } }, eventOfferAt }
// gameState.pacts[] = { id, a, b, type: 'alliance'|'nonaggression', since, until } (นาทีเกม, until null = ไม่มีกำหนด)
import { BALANCE } from '@/game/config/balance';
import * as dialogue from '@/game/ai/dialogue';
import { RESOURCE_KEYS, RESOURCE_LABELS } from '@/game/config/buildings';
import { MINUTES_PER_DAY } from '@/game/core/clock';
import { resourceNeed } from '@/game/ai/economyView';
import { getPersonality } from '@/game/ai/personalities';
import { evaluateProposal, notifyPlayerKingdom } from '@/game/ai/negotiation';
import { pushEventLog, pushKingdomLog } from '@/game/core/logs';
import { EVENTS } from '@/game/core/events';
import { nextId } from '@/game/core/ids';
import { speak } from '@/game/ai/speech';
import { isAutoAi } from '@/game/ai/mode';
import { canAfford, exchangeResources, exchangeStatus, freeSpace, notEnoughReason, transferResource } from '@/game/sim/systems/economy';

const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ============================================================================
// ความสัมพันธ์
// ============================================================================

export function getRelationKey(a, b) {
  return [a, b].sort().join('-');
}

/** ความสัมพันธ์ปัจจุบัน (คู่ที่ยังไม่มีค่า = ค่ากลาง) */
export function getRelation(state, a, b) {
  const v = state?.relations?.[getRelationKey(a, b)];
  return typeof v === 'number' && Number.isFinite(v) ? v : BALANCE.diplomacy.relation.baseline;
}

/** สร้าง/ซ่อมกล่อง kingdom.diplo (เรียกซ้ำได้) */
export function ensureDiplo(kingdom) {
  if (!kingdom.diplo || typeof kingdom.diplo !== 'object') kingdom.diplo = {};
  const d = kingdom.diplo;
  if (!d.cooldowns || typeof d.cooldowns !== 'object') d.cooldowns = {};
  if (typeof d.weariness !== 'number' || !Number.isFinite(d.weariness)) d.weariness = 0;
  if (!Array.isArray(d.recent)) d.recent = [];
  if (!Array.isArray(d.gifts)) d.gifts = [];
  if (!Array.isArray(d.inbox)) d.inbox = []; // คิวข้อเสนอที่รอผู้เล่นตอบ (ดูหัวข้อคิวข้อเสนอ)
  if (!d.ledger || typeof d.ledger !== 'object' || Array.isArray(d.ledger)) d.ledger = {}; // แค้น/บุญคุณต่อเมืองอื่น (§21)
  return d;
}

// ============================================================================
// บัญชีแค้น/บุญคุณ (ENGINE §21): ledger[otherId] = มุมของเจ้าของบัญชีที่มีต่อ otherId
// แค้น/บุญคุณ 0–100 ลดลงแบบครึ่งชีวิตทุกเที่ยงคืน (balance.diplomacy.ledger) | wars/tilesLost = นับสะสม
// ============================================================================

const finiteOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** บัญชีของ kId ที่มีต่อ otherId (อ่านอย่างเดียว ไม่มี = ศูนย์ทั้งหมด) */
export function ledgerOf(state, kId, otherId) {
  const e = state?.kingdoms?.[kId]?.diplo?.ledger?.[otherId];
  const ok = e && typeof e === 'object';
  return {
    grudge: ok ? num(e.grudge) : 0,
    gratitude: ok ? num(e.gratitude) : 0,
    wars: ok ? num(e.wars) : 0,
    tilesLost: ok ? num(e.tilesLost) : 0,
    lastHostileAt: ok ? finiteOrNull(e.lastHostileAt) : null,
    lastKindAt: ok ? finiteOrNull(e.lastKindAt) : null,
  };
}

function ledgerEntry(ctx, kId, otherId) {
  const k = ctx.state.kingdoms[kId];
  if (!k || kId === otherId || !ctx.state.kingdoms[otherId]) return null;
  const d = ensureDiplo(k);
  if (!d.ledger[otherId] || typeof d.ledger[otherId] !== 'object') d.ledger[otherId] = ledgerOf(ctx.state, kId, otherId);
  return d.ledger[otherId];
}

/**
 * kId แค้น otherId เพิ่ม amount (ติดลบ = แค้นลดลง) | count.wars / count.tilesLost นับสะสมเพิ่ม (dryRun ไม่แก้)
 * @returns {number} แค้นใหม่
 */
export function addGrudge(ctx, kId, otherId, amount, count = {}) {
  if (ctx.dryRun) return 0;
  const e = ledgerEntry(ctx, kId, otherId);
  if (!e) return 0;
  e.grudge = round1(clamp(num(e.grudge) + num(amount), 0, ctx.balance.diplomacy.ledger.max));
  if (count.wars) e.wars = num(e.wars) + count.wars;
  if (count.tilesLost) e.tilesLost = num(e.tilesLost) + count.tilesLost;
  if (amount > 0) e.lastHostileAt = ctx.minutes;
  return e.grudge;
}

/** kId มีบุญคุณกับ otherId เพิ่ม amount (dryRun ไม่แก้) */
export function addGratitude(ctx, kId, otherId, amount) {
  if (ctx.dryRun) return 0;
  const e = ledgerEntry(ctx, kId, otherId);
  if (!e) return 0;
  e.gratitude = round1(clamp(num(e.gratitude) + num(amount), 0, ctx.balance.diplomacy.ledger.max));
  if (amount > 0) e.lastKindAt = ctx.minutes;
  return e.gratitude;
}

/** แค้น/บุญคุณจางลงแบบครึ่งชีวิต (เรียกทุกเที่ยงคืน) — รายการที่เหลือแต่ศูนย์ถูกลบ */
function decayLedgers(ctx) {
  const L = ctx.balance.diplomacy.ledger;
  const fg = 0.5 ** (1 / Math.max(1, L.grudgeHalfLifeDays));
  const ft = 0.5 ** (1 / Math.max(1, L.gratitudeHalfLifeDays));
  for (const [kId, k] of Object.entries(ctx.state.kingdoms)) {
    const ledger = ensureDiplo(k).ledger;
    for (const [otherId, e] of Object.entries(ledger)) {
      if (!e || typeof e !== 'object' || !ctx.state.kingdoms[otherId] || otherId === kId) { delete ledger[otherId]; continue; }
      e.grudge = num(e.grudge) * fg < 0.5 ? 0 : round1(num(e.grudge) * fg);
      e.gratitude = num(e.gratitude) * ft < 0.5 ? 0 : round1(num(e.gratitude) * ft);
      if (!e.grudge && !e.gratitude && !num(e.wars) && !num(e.tilesLost)) delete ledger[otherId];
    }
  }
}

// ============================================================================
// สัญญา (ENGINE §21): gameState.pacts[] = { id, a, b, type: 'alliance'|'nonaggression', since, until }
// พันธมิตร = บุกกันไม่ได้ ช่วยกันรบ ค้าขายเกณฑ์ลด | ไม่รุกราน = บุกกันไม่ได้ (ได้จากการสงบศึก)
// ============================================================================

export const PACT_LABELS = Object.freeze({ alliance: 'พันธมิตร', nonaggression: 'ไม่รุกราน' });

const pactLive = (p, minutes) => p && typeof p === 'object' && (p.until === null || p.until === undefined || p.until > minutes);

/** สัญญาที่ยังมีผลทั้งหมด (อ่านอย่างเดียว) */
export function activePacts(state) {
  const list = Array.isArray(state?.pacts) ? state.pacts : [];
  return list.filter((p) => pactLive(p, num(state.minutes)));
}

/** สัญญาระหว่าง a กับ b ที่ยังมีผล (type ไม่ใส่ = พันธมิตรก่อน แล้วไม่รุกราน) | null */
export function pactBetween(state, a, b, type = null) {
  if (!a || !b || a === b) return null;
  const pacts = activePacts(state).filter((p) => (p.a === a && p.b === b) || (p.a === b && p.b === a));
  if (type) return pacts.find((p) => p.type === type) ?? null;
  return pacts.find((p) => p.type === 'alliance') ?? pacts.find((p) => p.type === 'nonaggression') ?? null;
}

/** พันธมิตรทั้งหมดของ kId (เรียงตามรหัส) */
export function alliesOf(state, kId) {
  const out = new Set();
  for (const p of activePacts(state)) {
    if (p.type !== 'alliance') continue;
    if (p.a === kId) out.add(p.b);
    else if (p.b === kId) out.add(p.a);
  }
  return [...out].filter((id) => state.kingdoms?.[id]).sort();
}

// หลังทำสัญญาพันธมิตร: ระบบสงครามให้พันธมิตรเข้าร่วมสงครามที่ค้างอยู่ (ลงทะเบียนจาก territory.js กัน import วน)
const PACT_HOOKS = [];
export function onPactFormed(fn) {
  if (typeof fn === 'function' && !PACT_HOOKS.includes(fn)) PACT_HOOKS.push(fn);
}

/**
 * ทำสัญญา (คู่+ชนิดเดิมมีอยู่แล้ว = ต่ออายุ) | dryRun ไม่แก้
 * @returns {object|null} สัญญา
 */
export function addPact(ctx, a, b, type, days) {
  if (ctx.dryRun || a === b || !ctx.state.kingdoms[a] || !ctx.state.kingdoms[b] || !PACT_LABELS[type]) return null;
  if (!Array.isArray(ctx.state.pacts)) ctx.state.pacts = [];
  const until = days > 0 ? ctx.minutes + Math.round(days * MINUTES_PER_DAY) : null;
  const old = pactBetween(ctx.state, a, b, type);
  if (old) {
    old.until = old.until === null || until === null ? null : Math.max(old.until, until);
    return old;
  }
  const [x, y] = [a, b].sort();
  const pact = { id: nextId('pact'), a: x, b: y, type, since: ctx.minutes, until };
  ctx.state.pacts.push(pact);
  const max = ctx.balance.diplomacy.pact.maxPacts;
  if (ctx.state.pacts.length > max) ctx.state.pacts.splice(0, ctx.state.pacts.length - max);
  for (const fn of PACT_HOOKS) fn(ctx, pact);
  return pact;
}

/** ยกเลิกสัญญา (dryRun ไม่แก้) */
export function removePact(ctx, pactId) {
  if (ctx.dryRun || !Array.isArray(ctx.state.pacts)) return;
  ctx.state.pacts = ctx.state.pacts.filter((p) => p?.id !== pactId);
}

const pactName = (type) => PACT_LABELS[type] ?? type;

/** สัญญาหมดอายุ → ลบ + แจ้งทั้งสองเมือง */
function expirePacts(ctx) {
  if (!Array.isArray(ctx.state.pacts)) { ctx.state.pacts = []; return; }
  const ended = ctx.state.pacts.filter((p) => !pactLive(p, ctx.minutes) || !ctx.state.kingdoms[p?.a] || !ctx.state.kingdoms[p?.b]);
  if (!ended.length) return;
  ctx.state.pacts = ctx.state.pacts.filter((p) => !ended.includes(p));
  for (const p of ended) {
    const A = ctx.state.kingdoms[p?.a];
    const B = ctx.state.kingdoms[p?.b];
    if (!A || !B) continue;
    const text = diploText(ctx, 'pact_ended', { a: p.a, b: p.b, type: p.type }) ?? `📜 สัญญา${pactName(p.type)}ระหว่าง [${A.name}] กับ [${B.name}] สิ้นสุดแล้ว`;
    logForKingdom(ctx, p.a, text);
    logForKingdom(ctx, p.b, text);
  }
}

/** สงครามที่ยังไม่รบระหว่าง a กับ b (ฝั่งไหนบุกก็ได้) อ่านอย่างเดียว */
export function warBetween(state, a, b) {
  const wars = Array.isArray(state?.wars) ? state.wars : [];
  return wars.find((w) => w?.status === 'declared' && ((w.attacker === a && w.defender === b) || (w.attacker === b && w.defender === a))) ?? null;
}

/** ข้อความไทยแบบไม่สุ่มของรอบ C จากบทพูดของผู้ช่วย2 (dialogue.diploText) | ยังไม่มี/คืนว่าง → null ให้ผู้เรียกใช้ข้อความสำรอง */
export function diploText(ctx, key, slots = {}) {
  const fn = dialogue.diploText;
  if (typeof fn !== 'function') return null;
  try {
    const text = fn(ctx.state, key, slots);
    return typeof text === 'string' && text.trim() ? text : null;
  } catch (err) {
    console.error(`diploText ${key} error`, err);
    return null;
  }
}

function remember(ctx, kId, otherId, actorId, delta, reason) {
  const k = ctx.state.kingdoms[kId];
  if (!k) return;
  const d = ensureDiplo(k);
  d.recent.unshift({ with: otherId, actor: actorId, delta: round1(delta), reason, minutes: ctx.minutes });
  const limit = ctx.balance.diplomacy.relation.memorySize;
  if (d.recent.length > limit) d.recent.length = limit;
}

/**
 * ปรับความสัมพันธ์ (clamp -100..100) และจำเหตุการณ์ไว้ให้ AI ใช้ (ยกเว้นการ decay)
 * a = ฝ่ายที่ลงมือ (ผู้ให้/ผู้ซื้อ/ผู้บุก) จะถูกจำเป็น actor ใน diplo.recent ของทั้งสองเมือง
 * @param {string} reason key สั้นๆ เช่น 'gift' | 'trade' | 'land' | 'war' | 'refuse' | 'topic' (ไม่แสดงผู้เล่น)
 * @returns {number} ค่าใหม่
 */
export function adjustRelation(ctx, a, b, delta, reason = 'other') {
  const before = getRelation(ctx.state, a, b);
  if (a === b || !ctx.state.kingdoms[a] || !ctx.state.kingdoms[b] || !Number.isFinite(delta) || delta === 0) return before;
  const R = ctx.balance.diplomacy.relation;
  const after = round1(clamp(before + delta, R.min, R.max));
  ctx.state.relations[getRelationKey(a, b)] = after;
  if (reason !== 'decay' && after !== before) {
    remember(ctx, a, b, a, after - before, reason);
    remember(ctx, b, a, a, after - before, reason);
  }
  return after;
}

/**
 * ค่ากลางที่ความสัมพันธ์ของคู่นี้ค่อยๆ กลับไปหา (ENGINE §21)
 * = baseline + relationBias ของบุคลิกทั้งสองฝ่าย − grudgeWeight × แค้น (ทั้งสองทาง) + gratitudeWeight × บุญคุณ (ทั้งสองทาง) + โบนัสสัญญา
 */
export function relationTarget(ctx, a, b) {
  const R = ctx.balance.diplomacy.relation;
  const bias = getPersonality(ctx, ctx.state.kingdoms[a]).relationBias + getPersonality(ctx, ctx.state.kingdoms[b]).relationBias;
  const ab = ledgerOf(ctx.state, a, b);
  const ba = ledgerOf(ctx.state, b, a);
  const pact = pactBetween(ctx.state, a, b);
  const pactBonus = pact ? num(R.pactBonus?.[pact.type]) : 0;
  return clamp(R.baseline + bias - num(R.grudgeWeight) * (ab.grudge + ba.grudge) + num(R.gratitudeWeight) * (ab.gratitude + ba.gratitude) + pactBonus, R.min, R.max);
}

/** เหตุผลภาษาไทยของความสัมพันธ์ (สำรอง — ใช้ dialogue.relationReasons ของผู้ช่วย2 ถ้ามี) มุมของ a ("เรา") */
function fallbackReasons(state, a, b, { relation, target, mine, theirs, pact, war }) {
  const minutes = num(state.minutes);
  const nameB = `[${state.kingdoms[b]?.name ?? b}]`;
  const out = [];
  if (war) {
    const attacking = war.attacker === a;
    out.push(`${attacking ? `เราประกาศสงครามกับ ${nameB}` : `${nameB} ประกาศสงครามกับเรา`} — จะรบกัน${formatWait(num(war.battleAt) - minutes)}`);
  }
  if (pact) out.push(`เป็นสัญญา${pactName(pact.type)}กัน${pact.until === null || pact.until === undefined ? '' : ` (เหลือ${formatWait(pact.until - minutes)})`}`);
  if (mine.grudge >= 5) {
    out.push(mine.tilesLost > 0 ? `เรายังแค้นที่ ${nameB} เคยยึดดินแดนเราไป ${Math.round(mine.tilesLost)} ช่อง` : mine.wars > 0 ? `เรายังแค้นที่ ${nameB} เคยประกาศสงครามใส่เรา` : `เรายังขุ่นเคือง ${nameB} เรื่องที่ผ่านมา`);
  }
  if (theirs.grudge >= 5) {
    out.push(theirs.tilesLost > 0 ? `${nameB} ยังแค้นที่เราเคยยึดดินแดนไป ${Math.round(theirs.tilesLost)} ช่อง` : theirs.wars > 0 ? `${nameB} ยังแค้นที่เราเคยประกาศสงครามใส่` : `${nameB} ยังขุ่นเคืองเราเรื่องที่ผ่านมา`);
  }
  if (mine.gratitude >= 5) out.push(`เราซึ้งใจที่ ${nameB} เคยช่วยเหลือ`);
  if (theirs.gratitude >= 5) out.push(`${nameB} ซึ้งใจที่เราเคยช่วยเหลือ`);
  const bias = getPersonality(null, state.kingdoms[b]).relationBias;
  if (bias < 0) out.push(`${nameB} (${getPersonality(null, state.kingdoms[b]).label}) ไม่ค่อยไว้ใจเพื่อนบ้าน`);
  else if (bias >= 10) out.push(`${nameB} (${getPersonality(null, state.kingdoms[b]).label}) ชอบร่วมมือกับเพื่อนบ้าน`);
  if (relation < target - 1) out.push(`ความสัมพันธ์จะค่อยๆ ดีขึ้นจนถึงราว ${Math.round(target)}`);
  else if (relation > target + 1) out.push(`ความสัมพันธ์จะค่อยๆ ลดลงเหลือราว ${Math.round(target)} ถ้าไม่ดูแล`);
  return out;
}

/**
 * ความสัมพันธ์ของ a ที่มีต่อ b สำหรับ UI (อ่านอย่างเดียว ไม่สุ่ม) — ENGINE §21
 * @returns {{ relation, target, grudge, gratitude, theirGrudge, theirGratitude, ledger, pact, war, reasons: string[] }|null}
 *   grudge/gratitude = a ที่มีต่อ b | theirGrudge/theirGratitude = b ที่มีต่อ a | pact = สัญญาที่มีผล | war = สงครามที่ยังไม่รบ
 */
export function relationView(state, a, b) {
  if (!state?.kingdoms?.[a] || !state.kingdoms[b] || a === b) return null;
  const ctx = { state, balance: BALANCE, minutes: num(state.minutes) };
  const relation = getRelation(state, a, b);
  const target = round1(relationTarget(ctx, a, b));
  const mine = ledgerOf(state, a, b);
  const theirs = ledgerOf(state, b, a);
  const pactRaw = pactBetween(state, a, b);
  const warRaw = warBetween(state, a, b);
  const pact = pactRaw ? { ...pactRaw } : null;
  const war = warRaw ? structuredClone(warRaw) : null;
  let reasons = null;
  if (typeof dialogue.relationReasons === 'function') {
    try {
      const r = dialogue.relationReasons({ self: a, other: b, relation, target, ledger: mine, theirLedger: theirs, pact, war, minutes: num(state.minutes), state });
      if (Array.isArray(r)) reasons = r.filter((x) => typeof x === 'string' && x);
    } catch (err) {
      console.error('relationReasons error', err);
    }
  }
  if (!reasons) reasons = fallbackReasons(state, a, b, { relation, target, mine, theirs, pact, war });
  return {
    relation, target, grudge: mine.grudge, gratitude: mine.gratitude, theirGrudge: theirs.grudge, theirGratitude: theirs.gratitude,
    ledger: mine, pact, war, reasons,
  };
}

/**
 * บันทึกเหตุการณ์ลงบันทึกของอาณาจักรนั้นอย่างเดียว (ไม่ซ้ำในบันทึกรวมทั้งโลก) ให้ฝ่ายที่ถูกกระทำ
 * (ผู้รับของขวัญ คู่ค้า ผู้ขายที่ดิน) เห็นในแท็บ "อาณาจักรของคุณ" แม้ออฟไลน์อยู่
 */
export function logForKingdom(ctx, kingdomId, text) {
  if (ctx.dryRun || !ctx.state.kingdoms[kingdomId]) return;
  pushKingdomLog(text, kingdomId); // เข้าแท็บ "อาณาจักรของคุณ" ทันที (server ส่งต่อใน tick)
}

/** คู่อาณาจักรทั้งหมด (ลำดับคงที่) */
export function kingdomPairs(state) {
  const ids = Object.keys(state.kingdoms).sort();
  const pairs = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) pairs.push([ids[i], ids[j]]);
  return pairs;
}

// ============================================================================
// cooldown (เก็บเป็นนาทีที่หมดเวลาใน kingdom.diplo.cooldowns)
// ============================================================================

const cooldownKey = (type, otherId) => (otherId ? `${type}:${otherId}` : type);

/** นาทีที่ยังต้องรอ (0 = ทำได้) อ่านอย่างเดียว */
export function cooldownLeft(ctx, kingdomId, type, otherId = null) {
  const until = num(ctx.state.kingdoms[kingdomId]?.diplo?.cooldowns?.[cooldownKey(type, otherId)]);
  return Math.max(0, until - ctx.minutes);
}

export function setCooldown(ctx, kingdomId, type, otherId, days) {
  const k = ctx.state.kingdoms[kingdomId];
  if (!k || !(days > 0)) return;
  ensureDiplo(k).cooldowns[cooldownKey(type, otherId)] = ctx.minutes + Math.round(days * MINUTES_PER_DAY);
}

/** "อีก 1 วัน 3 ชม." */
export function formatWait(minutes) {
  const m = Math.max(0, Math.ceil(minutes));
  let days = Math.floor(m / MINUTES_PER_DAY);
  let hours = Math.ceil((m % MINUTES_PER_DAY) / 60);
  if (hours >= 24) { days += 1; hours = 0; } // เศษ 23 ชม.กว่า ปัดขึ้นเป็นวันถัดไป (ไม่ใช่ "8 วัน 24 ชม.")
  if (days > 0) return hours > 0 ? `อีก ${days} วัน ${hours} ชม.` : `อีก ${days} วัน`;
  return `อีก ${Math.max(1, hours)} ชม.`;
}

// ============================================================================
// ตัวช่วยตรวจ params
// ============================================================================

function checkTarget(ctx, to) {
  if (typeof to !== 'string' || !ctx.state.kingdoms[to]) return 'ไม่พบเมืองปลายทาง';
  if (to === ctx.kingdomId) return 'ทำกับเมืองตัวเองไม่ได้';
  return null;
}

/** ตรวจ { resource, amount } คืน { resource, amount } หรือ { error } */
function readBundle(bundle, maxAmount) {
  const resource = bundle?.resource;
  if (!RESOURCE_KEYS.includes(resource)) return { error: 'ไม่รู้จักทรัพยากรนี้' };
  const amount = Math.floor(Number(bundle?.amount));
  if (!Number.isFinite(amount) || amount < 1 || amount > maxAmount) return { error: `จำนวนต้องเป็นจำนวนเต็ม 1–${maxAmount}` };
  return { resource, amount };
}

const resName = (key) => RESOURCE_LABELS[key] ?? key;

// ============================================================================
// ของขวัญ
// ============================================================================

/** ความสัมพันธ์ที่ผู้รับจะเพิ่มให้เมื่อได้ของขวัญนี้ (ลดลงเมื่อส่งถี่) */
export function giftRelationGain(ctx, fromId, toId, resource, amount, receiverNeed = 0) {
  const G = ctx.balance.diplomacy.gift;
  const value = amount * (ctx.balance.diplomacy.resourceValue[resource] ?? 1) * (1 + G.needBonus * receiverNeed);
  const since = ctx.minutes - G.spamWindowDays * MINUTES_PER_DAY;
  const repeats = (ctx.state.kingdoms[fromId]?.diplo?.gifts || []).filter((g) => g.to === toId && g.minutes > since).length;
  const raw = value * G.relationPerValue * G.spamFactor ** repeats;
  return Math.round(clamp(raw, repeats > 0 ? 0 : G.minRelationGain, G.maxRelationGain));
}

function giftCommand(ctx, params) {
  const G = ctx.balance.diplomacy.gift;
  const fromId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.to);
  if (targetError) return { ok: false, reason: targetError };
  const bundle = readBundle(params, G.maxAmount);
  if (bundle.error) return { ok: false, reason: bundle.error };
  const toId = params.to;
  const from = ctx.kingdom;
  const to = ctx.state.kingdoms[toId];
  const { resource } = bundle;

  if (!canAfford(from, { [resource]: bundle.amount })) {
    return { ok: false, reason: notEnoughReason(from, { [resource]: bundle.amount }, `${resName(resource)}ในคลังไม่พอ`) };
  }
  const space = Math.floor(freeSpace(ctx, toId, resource));
  if (space < 1) return { ok: false, reason: `คลัง${resName(resource)}ของ ${to.name} เต็มแล้ว` };
  const amount = Math.min(bundle.amount, space);
  const gain = giftRelationGain(ctx, fromId, toId, resource, amount, resourceNeed(ctx, toId, resource));

  if (ctx.dryRun) return { ok: true, data: { amount, relationGain: gain } };

  const moved = transferResource(ctx, fromId, toId, resource, amount, 'gift');
  if (moved <= 0) return { ok: false, reason: `ส่ง${resName(resource)}ให้ ${to.name} ไม่สำเร็จ` };
  const d = ensureDiplo(from);
  d.gifts.push({ to: toId, minutes: ctx.minutes });
  const relation = adjustRelation(ctx, fromId, toId, gain, 'gift');
  // ผู้รับจำบุญคุณ และแค้นที่มีต่อผู้ให้ลดลง (ของขวัญคือทางคืนดีหลังสงคราม)
  const LG = ctx.balance.diplomacy.ledger.gratitude;
  addGratitude(ctx, toId, fromId, gain * LG.giftPerRelation);
  if (ledgerOf(ctx.state, toId, fromId).grudge > 0) addGrudge(ctx, toId, fromId, -gain * LG.giftGrudgeRelief);
  speak(ctx, toId, 'thank', { target: fromId, resource, amount: moved });
  const receivedText = `🎁 [${from.name}] ส่ง${resName(resource)} ${moved} หน่วยให้เมืองคุณ — ความสัมพันธ์ ${gain > 0 ? `+${gain}` : 'เท่าเดิม'}`;
  logForKingdom(ctx, toId, receivedText);
  notifyPlayerKingdom(ctx, toId, receivedText);
  return {
    ok: true,
    message: `🎁 [${from.name}] ส่ง${resName(resource)} ${moved} หน่วยให้ [${to.name}] — ความสัมพันธ์ ${gain > 0 ? `+${gain}` : 'เท่าเดิม'}`,
    data: { amount: moved, relationGain: gain, relation },
  };
}

// ============================================================================
// คิวข้อเสนอ (ENGINE §17): ข้อเสนอการค้า/ซื้อที่ดินถึงเมืองที่ผู้เล่นคุมอยู่ (ai.mode ไม่ใช่ auto — §19) รอผู้เล่นตอบ
// kingdom.diplo.inbox = [{ id, type: 'trade'|'land', from, terms, createdAt, expiresAt }] (นาทีเกม)
//   terms มุมผู้เสนอ: trade = { give: {resource, amount}, get: {resource, amount} } | land = { tiles, price }
// ตอบเองด้วยคำสั่ง respondOffer | หมดเวลา (offers.expireHours) → สภาเมืองตัดสินแทนด้วย evaluateProposal
// AI กลับมาดูแลเมือง (ai.mode = auto) → AI ตัดสินข้อเสนอที่ค้างทันทีในชั่วโมงถัดไป
// เมือง AI ยื่นข้อเสนอการค้าถึงเมืองผู้เล่นเดียวกันได้ ≤ 1 ครั้งต่อ offers.aiTradeGapDays (cooldown 'tradeOffer' ของผู้เสนอ)
// ============================================================================

/** เมืองนี้ผู้เล่นคุมอยู่ตอนนี้ (โหมดที่ปรึกษา/เล่นเอง) → ข้อเสนอเข้าคิวรอผู้เล่นตอบ */
export const isPlayerControlled = (kingdom) => Boolean(kingdom) && !isAutoAi(kingdom);

/** ข้อเสนอที่ fromId ยื่นถึง toId ที่ยังค้างอยู่ (type ไม่ใส่ = ชนิดไหนก็ได้) อ่านอย่างเดียว */
export function pendingOffer(state, toId, fromId, type = null) {
  const inbox = state?.kingdoms?.[toId]?.diplo?.inbox;
  if (!Array.isArray(inbox)) return null;
  return inbox.find((o) => o.from === fromId && (!type || o.type === type)) ?? null;
}

// ชนิดข้อเสนอ → { proposal(offer), describe(ctx, offer, toId), check(ctx, offer, toId), execute(ctx, offer, toId), onReject?(ctx, offer, toId) }
// ที่ดินลงทะเบียนจาก territory.js (กัน import วน)
const OFFER_HANDLERS = {};
export function registerOfferHandler(type, handler) {
  OFFER_HANDLERS[type] = handler;
}

/** แจ้งเจ้าของอาณาจักร: บันทึกของอาณาจักรนั้น + toast เฉพาะเจ้าของ */
function notifyOwner(ctx, kingdomId, message, tone = 'info') {
  if (ctx.dryRun || !ctx.state.kingdoms[kingdomId]) return;
  pushKingdomLog(message, kingdomId);
  ctx.emit(EVENTS.TOAST, { message, tone, kingdomId, ownerOnly: true });
}

/**
 * ยื่นข้อเสนอเข้าคิวของ toId (ผู้เสนอ+ชนิดเดิมซ้ำ = แทนที่ของเก่า) | dryRun ตรวจอย่างเดียว
 * @param {{ expiresAt?: number }} [opts] expiresAt = หมดเวลาเอง (เช่น คำขาดหมดเวลาตอนรบ) แทน offers.expireHours
 * @returns {{ ok: boolean, reason?: string, offer?: object }}
 */
export function queueOffer(ctx, toId, type, fromId, terms, opts = {}) {
  const O = ctx.balance.diplomacy.offers;
  const to = ctx.state.kingdoms[toId];
  const inbox = Array.isArray(to?.diplo?.inbox) ? to.diplo.inbox : [];
  // ชนิดเดียวกันแต่คนละสงคราม (เช่น ขอให้ช่วยรบ 2 สงคราม) ไม่แทนที่กัน
  const replacing = inbox.find((o) => o.from === fromId && o.type === type && (o.terms?.warId ?? null) === (terms?.warId ?? null));
  if (!replacing && inbox.length >= O.maxInbox) return { ok: false, reason: `${to.name} มีข้อเสนอค้างตอบเต็มคิวแล้ว (${O.maxInbox} รายการ) ลองใหม่ภายหลัง` };
  if (ctx.dryRun) return { ok: true };
  const d = ensureDiplo(to);
  const expiresAt = typeof opts.expiresAt === 'number' && opts.expiresAt > ctx.minutes ? opts.expiresAt : ctx.minutes + Math.round(O.expireHours * 60);
  const offer = { id: nextId('offer'), type, from: fromId, terms, createdAt: ctx.minutes, expiresAt };
  d.inbox = d.inbox.filter((o) => o !== replacing);
  d.inbox.push(offer);
  const text = OFFER_HANDLERS[type]?.describe(ctx, offer, toId) ?? 'ข้อเสนอใหม่';
  notifyOwner(ctx, toId, `📨 ${text} — ตอบได้ที่หน้าต่างการทูต (${formatWait(offer.expiresAt - ctx.minutes)} สภาเมืองจะตัดสินแทน)`);
  return { ok: true, offer };
}

function removeOffer(kingdom, offerId) {
  const d = ensureDiplo(kingdom);
  d.inbox = d.inbox.filter((o) => o.id !== offerId);
}

/** ลบข้อเสนอที่ตรงเงื่อนไขออกจากคิวทุกเมือง (เช่น คำขาด/ขอช่วยรบของสงครามที่จบแล้ว) ไม่แจ้งใคร */
export function dropOffers(ctx, pred) {
  if (ctx.dryRun) return;
  for (const k of Object.values(ctx.state.kingdoms)) {
    const inbox = k.diplo?.inbox;
    if (Array.isArray(inbox) && inbox.some(pred)) k.diplo.inbox = inbox.filter((o) => !pred(o));
  }
}

/** นาทีที่เมือง toId ยังรับข้อเสนอเหตุการณ์จากเมือง AI ไม่ได้ (offers.eventGapDays, รวมทุกผู้เสนอ) 0 = รับได้ */
export function eventOfferWait(ctx, toId) {
  const at = ctx.state.kingdoms[toId]?.diplo?.eventOfferAt;
  if (typeof at !== 'number' || !Number.isFinite(at)) return 0;
  return Math.max(0, at + Math.round(ctx.balance.diplomacy.offers.eventGapDays * MINUTES_PER_DAY) - ctx.minutes);
}

/** จดว่าเมือง toId เพิ่งได้รับข้อเสนอเหตุการณ์จากเมือง AI */
export function markEventOffer(ctx, toId) {
  if (ctx.dryRun || !ctx.state.kingdoms[toId]) return;
  ensureDiplo(ctx.state.kingdoms[toId]).eventOfferAt = ctx.minutes;
}

/** ส่งต่อให้ territory.js ใช้แจ้งเจ้าของเมืองแบบเดียวกับคิวข้อเสนอ */
export { notifyOwner };

/**
 * ตัดสินข้อเสนอที่ค้าง (ใช้ทั้งผู้เล่นกดเอง สภาเมืองตอนหมดเวลา และ AI ที่กลับมาดูแลเมือง)
 * ตอบรับแต่ทำไม่ได้แล้ว (ของ/ที่ดินไม่พอ) = ล้มพร้อมเหตุผล | ผลแจ้งทั้งสองฝั่ง
 * @param {'player'|'council'|'ai'} by
 * @returns {{ ok: boolean, accepted: boolean, text: string }} text = ข้อความฝั่งผู้ตัดสิน
 */
function settleOffer(ctx, toId, offer, accept, by, reason = '') {
  const handler = OFFER_HANDLERS[offer.type];
  const to = ctx.state.kingdoms[toId];
  const from = ctx.state.kingdoms[offer.from];
  removeOffer(to, offer.id);
  if (!handler || !from) return { ok: true, accepted: false, text: `ข้อเสนอถูกยกเลิก (ไม่พบผู้เสนอ)` };
  const deal = handler.describe(ctx, offer, toId);
  const who = by === 'council' ? `🏛️ สภาเมือง [${to.name}] ตัดสินแทน (ไม่มีคำตอบใน ${ctx.balance.diplomacy.offers.expireHours} ชม.): ` : by === 'ai' ? `🤖 [${to.name}] (AI ดูแลเมือง) ` : '';
  // ฝ่ายผู้เสนอ (ถ้าเป็นเมือง AI) พูดถึงผลในแชท — AI ที่เพิ่งรับช่วงเมืองพูดเองแทน (handler.speak) จึงไม่พูดซ้ำ
  const proposerSays = (accepted) => {
    if (by === 'ai') return;
    const intent = by === 'council' ? 'offer_expired' : accepted ? 'offer_accepted' : 'offer_declined';
    speak(ctx, offer.from, intent, { target: toId, kind: offer.type, ...(by === 'council' ? { accepted } : {}) });
  };
  if (accept) {
    const res = handler.execute(ctx, offer, toId);
    if (res.ok) {
      notifyOwner(ctx, offer.from, `✅ [${to.name}] ตอบรับข้อเสนอของคุณ: ${res.proposerText}`, 'ok');
      proposerSays(true);
      return { ok: true, accepted: true, text: `${who}${res.receiverText}` };
    }
    reason = res.reason;
  } else {
    handler.onReject?.(ctx, offer, toId, by);
  }
  const because = reason ? ` เพราะ${reason}` : '';
  notifyOwner(ctx, offer.from, `❌ [${to.name}] ไม่รับข้อเสนอของคุณ (${deal})${because}`, 'warn');
  proposerSays(false);
  return { ok: true, accepted: false, text: `${who}❌ [${to.name}] ไม่รับข้อเสนอ: ${deal}${because}` };
}

/** สภาเมือง/AI ตัดสินข้อเสนอด้วย utility ของเมืองเอง (evaluateProposal) */
function decideOffer(ctx, toId, offer, by) {
  const handler = OFFER_HANDLERS[offer.type];
  const verdict = handler ? evaluateProposal(ctx, toId, handler.proposal(offer)) : { accept: false, reason: 'ไม่รู้จักข้อเสนอนี้' };
  const result = settleOffer(ctx, toId, offer, verdict.accept, by, verdict.accept ? '' : verdict.reason);
  if (by === 'ai' && handler?.speak) handler.speak(ctx, offer, toId, result.accepted, verdict.reasonKey);
  pushEventLog(result.text, toId);
  if (by === 'council') ctx.emit(EVENTS.TOAST, { message: result.text, tone: 'info', kingdomId: toId, ownerOnly: true });
  return result;
}

/** คำสั่ง respondOffer { offerId, accept } — ตอบข้อเสนอในคิวของอาณาจักรตัวเอง (dryRun ไม่แก้ state ไม่สุ่ม) */
function respondOfferCommand(ctx, params) {
  const kId = ctx.kingdomId;
  const inbox = Array.isArray(ctx.kingdom.diplo?.inbox) ? ctx.kingdom.diplo.inbox : [];
  const offer = inbox.find((o) => o.id === params?.offerId);
  if (!offer) return { ok: false, reason: 'ไม่พบข้อเสนอนี้ (อาจตอบไปแล้วหรือหมดเวลาแล้ว)' };
  if (typeof params.accept !== 'boolean') return { ok: false, reason: 'ต้องเลือกรับหรือปฏิเสธข้อเสนอ' };
  if (!(offer.expiresAt > ctx.minutes)) return { ok: false, reason: 'ข้อเสนอนี้หมดเวลาแล้ว สภาเมืองกำลังตัดสินแทน' };
  const handler = OFFER_HANDLERS[offer.type];
  if (!handler) return { ok: false, reason: 'ไม่รู้จักข้อเสนอนี้' };
  if (!ctx.state.kingdoms[offer.from]) return { ok: false, reason: 'ไม่พบเมืองที่ยื่นข้อเสนอแล้ว' };
  if (params.accept) {
    const check = handler.check(ctx, offer, kId);
    if (!check.ok) return { ok: false, reason: check.reason };
  }
  if (ctx.dryRun) return { ok: true };
  const result = settleOffer(ctx, kId, offer, params.accept, 'player');
  return { ok: true, message: result.text, data: { accepted: result.accepted } };
}

// ============================================================================
// การค้า (อีกฝ่ายต้องยอม — เมืองที่ผู้เล่นคุมอยู่: เข้าคิวรอผู้เล่นตอบ)
// ============================================================================

/** แลกของทั้งสองทางแบบทั้งหมดหรือไม่มีเลย (exchangeResources ของเศรษฐกิจ) + ความสัมพันธ์ */
function doTrade(ctx, meId, partnerId, give, get) {
  const T = ctx.balance.diplomacy.trade;
  const res = exchangeResources(ctx, meId, partnerId, give, get, 'trade');
  if (!res.ok) return { ok: false, reason: res.reason };
  adjustRelation(ctx, meId, partnerId, T.relationOnAccept, 'trade');
  const thanks = ctx.balance.diplomacy.ledger.gratitude.trade;
  addGratitude(ctx, meId, partnerId, thanks);
  addGratitude(ctx, partnerId, meId, thanks);
  return { ok: true, sent: give.amount, received: get.amount };
}

const tradeText = (give, get) => `ให้${resName(give.resource)} ${give.amount} แลก${resName(get.resource)} ${get.amount}`;

registerOfferHandler('trade', {
  proposal: (offer) => ({ type: 'trade', from: offer.from, give: offer.terms.give, get: offer.terms.get }),
  describe: (ctx, offer) => `[${ctx.state.kingdoms[offer.from]?.name ?? offer.from}] ขอค้าขาย: ${tradeText(offer.terms.give, offer.terms.get)} ของเรา`,
  check: (ctx, offer, toId) => exchangeStatus(ctx, offer.from, toId, offer.terms.give, offer.terms.get),
  execute(ctx, offer, toId) {
    const { give, get } = offer.terms;
    const res = doTrade(ctx, offer.from, toId, give, get);
    if (!res.ok) return res;
    const T = ctx.balance.diplomacy.trade;
    const from = ctx.state.kingdoms[offer.from];
    const to = ctx.state.kingdoms[toId];
    return {
      ok: true,
      receiverText: `🤝 [${to.name}] ให้${resName(get.resource)} ${get.amount} แลก${resName(give.resource)} ${give.amount} กับ [${from.name}] — ความสัมพันธ์ +${T.relationOnAccept}`,
      proposerText: `ได้${resName(get.resource)} ${get.amount} แลก${resName(give.resource)} ${give.amount} — ความสัมพันธ์ +${T.relationOnAccept}`,
    };
  },
  speak(ctx, offer, toId, accepted, reasonKey) {
    const { give, get } = offer.terms;
    if (accepted) speak(ctx, toId, 'accept_trade', { target: offer.from, give: give.resource, giveAmount: give.amount, get: get.resource, getAmount: get.amount });
    else speak(ctx, toId, 'reject_trade', { target: offer.from, reason: reasonKey });
  },
});

function tradeCommand(ctx, params) {
  const T = ctx.balance.diplomacy.trade;
  const meId = ctx.kingdomId;
  const targetError = checkTarget(ctx, params.to);
  if (targetError) return { ok: false, reason: targetError };
  const give = readBundle(params.give, T.maxAmount);
  if (give.error) return { ok: false, reason: `ของที่ให้: ${give.error}` };
  const get = readBundle(params.get, T.maxAmount);
  if (get.error) return { ok: false, reason: `ของที่ขอ: ${get.error}` };
  if (give.resource === get.resource) return { ok: false, reason: 'ต้องแลกทรัพยากรต่างชนิดกัน' };

  const partnerId = params.to;
  const me = ctx.kingdom;
  const partner = ctx.state.kingdoms[partnerId];
  if (!canAfford(me, { [give.resource]: give.amount })) {
    return { ok: false, reason: notEnoughReason(me, { [give.resource]: give.amount }, `${resName(give.resource)}ในคลังไม่พอ`) };
  }
  if (!canAfford(partner, { [get.resource]: get.amount })) {
    return { ok: false, reason: `${partner.name} มี${resName(get.resource)}ไม่พอ` };
  }
  // ต้องรับของได้ครบทั้งสองฝั่ง (คิดคลังสุทธิ) ไม่งั้นจะแลกได้ข้างเดียว
  const status = exchangeStatus(ctx, meId, partnerId, give, get);
  if (!status.ok) return { ok: false, reason: status.reason };

  const proposal = { type: 'trade', from: meId, give, get };
  if (isPlayerControlled(partner)) {
    // ผู้เล่นคุมเมืองนั้นอยู่ → เข้าคิวรอผู้เล่นตอบ (advice = สภาเมืองจะตัดสินอย่างไรถ้าไม่มีคำตอบ)
    // เมือง AI ยื่นถึงผู้เล่นคนเดิมได้ไม่ถี่กว่า aiTradeGapDays (ผู้เล่นยื่นหากันเองไม่จำกัด — มีคิว/แทนที่ของเก่าอยู่แล้ว)
    const gapped = isAutoAi(me);
    const wait = gapped ? cooldownLeft(ctx, meId, 'tradeOffer', partnerId) : 0;
    if (wait > 0) return { ok: false, reason: `เพิ่งยื่นข้อเสนอการค้าถึง ${partner.name} ไป รอ${formatWait(wait)}` };
    const queued = queueOffer(ctx, partnerId, 'trade', meId, { give, get });
    if (!queued.ok) return queued;
    if (gapped && !ctx.dryRun) setCooldown(ctx, meId, 'tradeOffer', partnerId, ctx.balance.diplomacy.offers.aiTradeGapDays);
    if (ctx.dryRun) {
      const advice = evaluateProposal(ctx, partnerId, proposal);
      return { ok: true, data: { queued: true, advice: { accept: advice.accept, reason: advice.reason } } };
    }
    return {
      ok: true,
      message: `📨 [${me.name}] ยื่นข้อเสนอการค้าถึง [${partner.name}]: ${tradeText(give, get)} — รอคำตอบ (${formatWait(queued.offer.expiresAt - ctx.minutes)})`,
      data: { queued: true, offerId: queued.offer.id },
    };
  }

  const verdict = evaluateProposal(ctx, partnerId, proposal);
  if (!verdict.accept) {
    if (!ctx.dryRun) speak(ctx, partnerId, 'reject_trade', { target: meId, reason: verdict.reasonKey });
    return { ok: false, reason: `${partner.name} ปฏิเสธการค้า: ${verdict.reason}`, data: { rejected: true, reasonKey: verdict.reasonKey } };
  }
  if (ctx.dryRun) return { ok: true, data: { gain: verdict.gain, cost: verdict.cost } };

  const done = doTrade(ctx, meId, partnerId, give, get);
  if (!done.ok) return { ok: false, reason: done.reason };
  speak(ctx, partnerId, 'accept_trade', { target: meId, give: give.resource, giveAmount: done.sent, get: get.resource, getAmount: done.received });
  logForKingdom(ctx, partnerId, `🤝 [${partner.name}] ให้${resName(get.resource)} ${done.received} แลก${resName(give.resource)} ${done.sent} กับ [${me.name}] — ความสัมพันธ์ +${T.relationOnAccept}`);
  return {
    ok: true,
    message: `🤝 [${me.name}] แลก${resName(give.resource)} ${done.sent} กับ${resName(get.resource)} ${done.received} ของ [${partner.name}] — ความสัมพันธ์ +${T.relationOnAccept}`,
    data: { sent: done.sent, received: done.received },
  };
}

// ============================================================================
// พันธมิตร (ENGINE §21): ข้อเสนอ 'alliance' { days } ผ่านคิวข้อเสนอ/ตัดสินทันทีด้วย evaluateProposal
// ============================================================================

/** ทำสัญญาพันธมิตรระหว่างสองเมืองได้ไหมตอนนี้ (อ่านอย่างเดียว) */
export function allianceStatus(ctx, a, b) {
  const A = ctx.state.kingdoms[a];
  const B = ctx.state.kingdoms[b];
  if (!A || !B || a === b) return { ok: false, reason: 'ไม่พบเมืองที่จะทำสัญญาด้วย' };
  if (pactBetween(ctx.state, a, b, 'alliance')) return { ok: false, reason: `เป็นพันธมิตรกับ ${B.name} อยู่แล้ว` };
  if (warBetween(ctx.state, a, b)) return { ok: false, reason: `กำลังมีสงครามกับ ${B.name} อยู่` };
  return { ok: true };
}

/** ทำสัญญาพันธมิตร + ความสัมพันธ์ดีขึ้น (ใช้ทั้งข้อเสนอในคิวและการตอบรับทันทีของเมือง AI) */
export function formAlliance(ctx, a, b, days) {
  const P = ctx.balance.diplomacy;
  const pact = addPact(ctx, a, b, 'alliance', days > 0 ? days : P.pact.alliance.days);
  adjustRelation(ctx, a, b, num(P.alliance.relationOnForm), 'pact');
  return pact;
}

const kName = (ctx, id) => ctx.state.kingdoms[id]?.name ?? id;

/** ข้อความผลการเป็นพันธมิตร (มุมผู้รับ/ผู้เสนอ) */
function allianceTexts(ctx, fromId, toId, pact) {
  const left = pact?.until ? formatWait(pact.until - ctx.minutes) : '';
  const text = diploText(ctx, 'alliance_accepted', { from: fromId, to: toId })
    ?? `🤝 [${kName(ctx, toId)}] กับ [${kName(ctx, fromId)}] เป็นพันธมิตรกัน${left ? ` (${left})` : ''} — บุกกันไม่ได้ ช่วยกันรบ ค้าขายง่ายขึ้น`;
  return { receiverText: text, proposerText: `เป็นพันธมิตรกับ [${kName(ctx, toId)}]${left ? ` (${left})` : ''}` };
}

registerOfferHandler('alliance', {
  proposal: (offer) => ({ type: 'alliance', from: offer.from, days: offer.terms?.days }),
  describe: (ctx, offer, toId) => diploText(ctx, 'alliance_offer', { from: offer.from, to: toId, days: num(offer.terms?.days) || ctx.balance.diplomacy.pact.alliance.days })
    ?? `[${kName(ctx, offer.from)}] ชวนเป็นพันธมิตร ${Math.round(num(offer.terms?.days) || ctx.balance.diplomacy.pact.alliance.days)} วัน (บุกกันไม่ได้ ช่วยกันรบ ค้าขายง่ายขึ้น)`,
  check: (ctx, offer, toId) => allianceStatus(ctx, offer.from, toId),
  execute(ctx, offer, toId) {
    const st = allianceStatus(ctx, offer.from, toId);
    if (!st.ok) return st;
    const pact = formAlliance(ctx, offer.from, toId, num(offer.terms?.days));
    return { ok: true, ...allianceTexts(ctx, offer.from, toId, pact) };
  },
  speak(ctx, offer, toId, accepted) {
    speak(ctx, toId, accepted ? 'ally_accept' : 'ally_decline', { target: offer.from });
  },
});

/** ผู้เสนอเป็นพันธมิตรกับเมือง AI: ตัดสินทันที (เมืองผู้เล่น → เข้าคิว) — เรียกจากคำสั่ง propose ใน territory.js */
export function proposeAlliance(ctx, fromId, toId, days) {
  const st = allianceStatus(ctx, fromId, toId);
  if (!st.ok) return st;
  const terms = { days: days > 0 ? days : ctx.balance.diplomacy.pact.alliance.days };
  return proposeEvent(ctx, fromId, toId, 'alliance', terms, () => {
    const pact = formAlliance(ctx, fromId, toId, terms.days);
    speak(ctx, toId, 'ally_accept', { target: fromId });
    const texts = allianceTexts(ctx, fromId, toId, pact);
    logForKingdom(ctx, toId, texts.receiverText);
    return { ok: true, message: texts.receiverText, data: { pactId: pact?.id ?? null } };
  });
}

/**
 * ข้อเสนอเหตุการณ์ (help/alliance/peace) จาก fromId ถึง toId:
 * เมืองที่ผู้เล่นคุม → เข้าคิว (เมือง AI ยื่นถึงเมืองผู้เล่นได้ไม่ถี่กว่า offers.eventGapDays รวมทุกผู้เสนอ)
 * | เมือง AI → ตัดสินทันทีด้วย evaluateProposal แล้วเรียก onAccept (ทำจริง — dryRun ไม่เรียก)
 * @returns {{ ok, reason?, message?, data? }}
 */
export function proposeEvent(ctx, fromId, toId, type, terms, onAccept, opts = {}) {
  const from = ctx.state.kingdoms[fromId];
  const to = ctx.state.kingdoms[toId];
  const proposal = { type, from: fromId, ...terms };
  if (isPlayerControlled(to)) {
    const gapped = isAutoAi(from) && !opts.noGap;
    const wait = gapped ? eventOfferWait(ctx, toId) : 0;
    if (wait > 0) return { ok: false, reason: `${to.name} เพิ่งได้รับข้อเสนอจากเมืองอื่นไป รอ${formatWait(wait)}` };
    const queued = queueOffer(ctx, toId, type, fromId, terms, opts);
    if (!queued.ok) return queued;
    if (ctx.dryRun) {
      const advice = evaluateProposal(ctx, toId, proposal);
      return { ok: true, data: { queued: true, advice: { accept: advice.accept, reason: advice.reason } } };
    }
    if (gapped) markEventOffer(ctx, toId);
    const text = OFFER_HANDLERS[type]?.describe(ctx, queued.offer, toId) ?? 'ข้อเสนอใหม่';
    return { ok: true, message: `📨 ${text} — รอคำตอบจาก [${to.name}] (${formatWait(queued.offer.expiresAt - ctx.minutes)})`, data: { queued: true, offerId: queued.offer.id } };
  }
  const verdict = evaluateProposal(ctx, toId, proposal);
  if (!verdict.accept) {
    if (!ctx.dryRun) {
      OFFER_HANDLERS[type]?.onReject?.(ctx, { type, from: fromId, terms }, toId, 'ai');
      OFFER_HANDLERS[type]?.speak?.(ctx, { type, from: fromId, terms }, toId, false, verdict.reasonKey);
    }
    return { ok: false, reason: `${to.name} ไม่รับ: ${verdict.reason}`, data: { rejected: true, reasonKey: verdict.reasonKey } };
  }
  if (ctx.dryRun) return { ok: true, data: { accept: true } };
  return onAccept();
}

/** คำสั่ง cancelPact { pactId } — ยกเลิกสัญญาของเมืองตัวเองก่อนกำหนด (อีกฝ่ายไม่พอใจ) */
function cancelPactCommand(ctx, params) {
  const kId = ctx.kingdomId;
  const pact = activePacts(ctx.state).find((p) => p.id === params?.pactId);
  if (!pact) return { ok: false, reason: 'ไม่พบสัญญานี้ (อาจหมดอายุไปแล้ว)' };
  if (pact.a !== kId && pact.b !== kId) return { ok: false, reason: 'ยกเลิกได้เฉพาะสัญญาของเมืองตัวเอง' };
  const otherId = pact.a === kId ? pact.b : pact.a;
  if (ctx.dryRun) return { ok: true };
  removePact(ctx, pact.id);
  const P = ctx.balance.diplomacy.pact;
  adjustRelation(ctx, kId, otherId, num(P.breakRelation), 'pact');
  addGrudge(ctx, otherId, kId, num(P.breakGrudge));
  const text = diploText(ctx, 'pact_broken', { a: kId, b: otherId, type: pact.type })
    ?? `💔 [${ctx.kingdom.name}] ยกเลิกสัญญา${pactName(pact.type)}กับ [${kName(ctx, otherId)}] — ความสัมพันธ์ ${Math.round(num(P.breakRelation))}`;
  notifyOwner(ctx, otherId, text, 'warn');
  return { ok: true, message: text, data: { pactId: pact.id } };
}

// ============================================================================
// ระบบ
// ============================================================================

export const diplomacySystem = {
  id: 'diplomacy',

  onReset(ctx) {
    if (!Array.isArray(ctx.state.pacts)) ctx.state.pacts = [];
    if (!ctx.state.relations || typeof ctx.state.relations !== 'object') ctx.state.relations = {};
    for (const k of Object.values(ctx.state.kingdoms)) ensureDiplo(k);
    const baseline = ctx.balance.diplomacy.relation.baseline;
    for (const [a, b] of kingdomPairs(ctx.state)) {
      const key = getRelationKey(a, b);
      if (typeof ctx.state.relations[key] !== 'number' || !Number.isFinite(ctx.state.relations[key])) ctx.state.relations[key] = baseline;
    }
  },

  /** คิวข้อเสนอ: หมดเวลา → สภาเมืองตัดสินแทน | เมืองที่ AI กลับมาดูแลแล้ว → AI ตัดสินข้อเสนอที่ค้างทันที */
  onHour(ctx) {
    for (const kId of Object.keys(ctx.state.kingdoms).sort()) {
      const k = ctx.state.kingdoms[kId];
      const inbox = k.diplo?.inbox;
      if (!Array.isArray(inbox) || inbox.length === 0) continue;
      const aiNow = !isPlayerControlled(k);
      for (const offer of [...inbox]) {
        if (aiNow) decideOffer(ctx, kId, offer, 'ai');
        else if (!(offer.expiresAt > ctx.minutes)) decideOffer(ctx, kId, offer, 'council');
      }
    }
  },

  onDay(ctx) {
    const R = ctx.balance.diplomacy.relation;
    expirePacts(ctx);
    decayLedgers(ctx);
    for (const [a, b] of kingdomPairs(ctx.state)) {
      const v = getRelation(ctx.state, a, b);
      const target = relationTarget(ctx, a, b);
      if (v > target) adjustRelation(ctx, a, b, -Math.min(R.decayPerDay, v - target), 'decay');
      else if (v < target) adjustRelation(ctx, a, b, Math.min(R.recoverPerDay, target - v), 'decay');
    }
    const G = ctx.balance.diplomacy.gift;
    const giftSince = ctx.minutes - G.spamWindowDays * MINUTES_PER_DAY;
    for (const k of Object.values(ctx.state.kingdoms)) {
      const d = ensureDiplo(k);
      for (const [key, until] of Object.entries(d.cooldowns)) if (!(until > ctx.minutes)) delete d.cooldowns[key];
      d.gifts = d.gifts.filter((g) => g.minutes > giftSince);
    }
  },
};

export const diplomacyCommands = {
  gift: giftCommand,
  trade: tradeCommand,
  respondOffer: respondOfferCommand,
  cancelPact: cancelPactCommand,
};
