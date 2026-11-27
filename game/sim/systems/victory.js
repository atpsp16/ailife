// ผู้ดูแล: ผู้ช่วย2 — ระบบทางชนะ (docs/ENGINE.md §21 ④) | ทาง/เงื่อนไข/ชื่อ: game/config/victory.js | ตัวเลข: BALANCE.victory (ผู้ช้วย5)
// ทุกเที่ยงคืน (onDay) ตรวจทุกเมือง (AI ด้วย) ทุกทาง: ครบทุกเงื่อนไข → นับวันติดกัน | หลุด → เริ่มนับใหม่
//   ครบ needDays วัน → gameState.victory = { kingdomId, kind, day } + EVENTS.VICTORY + ประกาศทั้งโลก (ผู้ชนะคนแรกคนเดียว)
//   ชนะแล้วยังนับความคืบหน้าต่อ (แผงทางชนะดูได้) แต่ไม่ตัดสินผู้ชนะใหม่ | คนเดียว: เล่นต่อได้ | ออนไลน์: server จบซีซั่น (ai-01)
// kingdom.victoryProgress = { <kind>: { streak, value, noticeDay? } }
//   streak = วันติดกันที่ครบทุกเงื่อนไข | value = ความคืบหน้า 0–100 (เฉลี่ยของแต่ละเงื่อนไข, 100 = ครบตอนนี้)
//   noticeDay = วันที่ประกาศ "เข้าเงื่อนไขแล้ว" ครั้งล่าสุด (กันเงื่อนไขกระพริบแล้วประกาศรัว)
// ไม่ใช้ rng / ไม่อ่าน playerKingdom/activeKingdom → ผลเหมือนเดิมหลังเซฟ/โหลดกลางทาง และ server ได้ผลเดียวกัน
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { VICTORIES, VICTORY_BY_KIND, VICTORY_KINDS, victoryNumbers, victorySetting } from '@/game/config/victory';
import { KINGDOM_IDS } from '@/game/config/kingdoms';
import { dayNumber } from '@/game/core/clock';
import { EVENTS } from '@/game/core/events';
import { pushEventLog, pushKingdomLog } from '@/game/core/logs';
import { diploText } from '@/game/ai/dialogue/diplomacy';
import { kingdomName } from '@/game/ai/dialogue/text';
import { speak } from '@/game/ai/speech';
import { getRelation } from '@/game/sim/systems/diplomacy';
import { HOUSING_TYPES, buildingLevel, forEachTile } from '@/game/sim/world/grid';

const isBox = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const orderOf = (id) => (KINGDOM_IDS.includes(id) ? KINGDOM_IDS.indexOf(id) : KINGDOM_IDS.length);
const kingdomIds = (state) => Object.keys(state?.kingdoms ?? {}).sort((a, b) => orderOf(a) - orderOf(b) || (a < b ? -1 : 1));
const houseLevel = (b) => BUILDING_BLUEPRINTS[b.type]?.legacyOf?.level ?? buildingLevel(b);

// ---------------------------------------------------------------------------
// ข้อเท็จจริง (อ่านอย่างเดียว)
// ---------------------------------------------------------------------------
/**
 * สรุปโลกครั้งเดียวให้ทุกเมือง: ช่องที่ไม่ใช่น้ำ, ดินแดน (ไม่นับน้ำ)/บ้านระดับ 4 ต่อเมือง, ชาวเมือง/ปรมาจารย์ต่อเมือง
 *   owned/ownedAll = ช่องที่มีเจ้าของทุกชนิดพื้น (ทางจักรวรรดิแบบส่วนแบ่ง) | tiles/land = ไม่นับน้ำ (แบบสัดส่วนแผนที่)
 * @returns {{ hasWorld: boolean, land: number, tiles: Record<string, number>, owned: Record<string, number>, ownedAll: number,
 *   level4: Record<string, number>, pop: Record<string, number>, rank3: Record<string, number> }}
 */
export function scanWorld(world) {
  const out = { hasWorld: Boolean(world?.grid?.length), land: 0, tiles: {}, owned: {}, ownedAll: 0, level4: {}, pop: {}, rank3: {} };
  if (!out.hasWorld) return out;
  const add = (box, id) => { box[id] = (box[id] ?? 0) + 1; };
  forEachTile(world, (t) => {
    if (!t) return;
    if (t.owner) {
      add(out.owned, t.owner);
      out.ownedAll++;
    }
    if (t.terrain === 'water') return;
    out.land++;
    if (t.owner) add(out.tiles, t.owner);
    const b = t.building;
    if (b && HOUSING_TYPES.has(b.type) && houseLevel(b) >= 4) add(out.level4, b.kingdom);
  });
  for (const a of world.agents ?? []) {
    if (!a?.kingdom) continue;
    add(out.pop, a.kingdom);
    if (a.profession && a.profession !== 'villager' && num(a.rank) >= 3) add(out.rank3, a.kingdom);
  }
  return out;
}

const popOf = (state, scan, id) => (scan.hasWorld ? scan.pop[id] ?? 0 : num(state.kingdoms[id]?.pop));

/** สงครามที่ยังไม่จบที่เมืองนี้เกี่ยวข้อง (คู่กรณีหรือพันธมิตรที่เข้าร่วม) */
export function activeWarsOf(state, kId) {
  return (Array.isArray(state?.wars) ? state.wars : []).filter((w) => isBox(w) && w.status === 'declared'
    && (w.attacker === kId || w.defender === kId || w.allies?.attacker?.includes?.(kId) || w.allies?.defender?.includes?.(kId)));
}

/**
 * ข้อเท็จจริงที่ทางชนะใช้วัด (checks ใน config รับตัวนี้)
 * @returns {{ gold, pop, level4Houses, techs, rank3, happiness, kingdoms, rivals, minRelation, wars, tiles, land, share, ownedShare }}
 *   share = ดินแดน/แผนที่ไม่นับน้ำ | ownedShare = ช่องของเรา/ช่องที่มีเจ้าของทั้งหมด
 */
export function victoryFacts(state, scan, kId) {
  const k = state.kingdoms[kId];
  const rivals = kingdomIds(state).filter((id) => id !== kId && popOf(state, scan, id) > 0);
  const tiles = scan.tiles[kId] ?? 0;
  return {
    gold: num(k?.resources?.gold),
    pop: popOf(state, scan, kId),
    level4Houses: scan.level4[kId] ?? 0,
    techs: Array.isArray(k?.techs) ? k.techs.length : 0,
    rank3: scan.rank3[kId] ?? 0,
    happiness: num(k?.happiness),
    kingdoms: kingdomIds(state).length,
    rivals: rivals.length,
    minRelation: rivals.length ? Math.min(...rivals.map((id) => getRelation(state, kId, id))) : 0,
    wars: activeWarsOf(state, kId).length,
    tiles,
    land: scan.land,
    share: scan.land > 0 ? tiles / scan.land : 0,
    ownedShare: scan.ownedAll > 0 ? (scan.owned[kId] ?? 0) / scan.ownedAll : 0,
  };
}

/** ข้อความของเงื่อนไขหนึ่งบรรทัด เช่น "ทองในคลัง 210/350", "ดินแดน 22% / 35%", "ไม่มีสงคราม" */
function checkText(c, ok) {
  if (ok && c.okText) return c.okText;
  if (!ok && c.failText) return c.failText;
  if (c.unit === '%') return `${c.label} ${c.cur}% / ${c.need}%`;
  return `${c.label} ${c.cur}/${c.need}${c.unit ? ` ${c.unit}` : ''}`;
}

/**
 * วัดทางชนะหนึ่งทาง
 * @returns {{ ok: boolean, value: number, checks: Array<{ label, cur, need, unit?, ok, text }> }}
 *   value 0–100: ครบทุกข้อ = 100 | ยังไม่ครบ = เฉลี่ยของแต่ละข้อ (สูงสุด 99)
 */
export function evaluateVictory(def, f, V) {
  const checks = def.checks(f, V).map((c) => {
    const ok = !c.never && (c.atMost ? c.cur <= c.need : c.cur >= c.need);
    const ratio = c.never ? 0 : c.atMost ? (ok ? 1 : 0) : c.need > 0 ? clamp(c.cur / c.need, 0, 1) : 1;
    const out = { label: c.label, cur: c.cur, need: c.need, ok, ratio, text: checkText(c, ok) };
    if (c.unit) out.unit = c.unit;
    return out;
  });
  const ok = checks.length > 0 && checks.every((c) => c.ok);
  const avg = checks.length ? checks.reduce((s, c) => s + c.ratio, 0) / checks.length : 0;
  for (const c of checks) delete c.ratio;
  return { ok, value: ok ? 100 : Math.min(99, Math.floor(avg * 100)), checks };
}

/** วัดทางชนะของเมืองจาก ctx (ใช้ใน probe/batch ของผู้ช้วย5) */
export function victoryCheck(ctx, kId, kind) {
  const def = VICTORY_BY_KIND[kind];
  if (!def || !ctx?.state?.kingdoms?.[kId]) return null;
  return evaluateVictory(def, victoryFacts(ctx.state, scanWorld(ctx.world), kId), victoryNumbers(kind, ctx.balance));
}

// ---------------------------------------------------------------------------
// ระบบ
// ---------------------------------------------------------------------------
function progressBox(k) {
  if (!isBox(k.victoryProgress)) k.victoryProgress = {};
  return k.victoryProgress;
}

function entryOf(box, kind) {
  if (!isBox(box[kind])) box[kind] = { streak: 0, value: 0 };
  return box[kind];
}

/** ประกาศถึงทุกคน (บันทึกโลก + toast) */
function announce(ctx, kId, key, slots, tone = 'warn') {
  const text = diploText(ctx.state, key, { a: kId, ...slots });
  if (!text) return null;
  pushEventLog(text, kId);
  ctx.emit(EVENTS.TOAST, { message: text, tone });
  return text;
}

function declareWinner(ctx, c, day) {
  const def = VICTORY_BY_KIND[c.kind];
  ctx.state.victory = { kingdomId: c.kingdomId, kind: c.kind, day };
  const text = announce(ctx, c.kingdomId, 'victory_won', { kind: c.kind, day }, 'ok')
    ?? `🏆 [${kingdomName(ctx.state, c.kingdomId) ?? c.kingdomId}] ชนะแบบ ${def.icon} ${def.title}!`;
  ctx.emit(EVENTS.VICTORY, { kingdomId: c.kingdomId, kind: c.kind, day, title: def.title, text });
  speak(ctx, c.kingdomId, 'victory_win', { kind: c.kind });
}

/**
 * ตรวจทางชนะทุกเมือง (ระบบเรียกทุกเที่ยงคืน) — export ให้เทสต์/probe เรียกตรง
 * @returns {{ kingdomId, kind } | null} ผู้ชนะที่เพิ่งตัดสินในรอบนี้
 */
export function updateVictory(ctx) {
  const state = ctx.state;
  const day = dayNumber(ctx.minutes);
  const decided = isBox(state.victory);
  const scan = scanWorld(ctx.world);
  const gap = victorySetting('noticeGapDays', ctx.balance);
  const countdown = victorySetting('countdownDays', ctx.balance);
  const candidates = [];
  for (const kId of kingdomIds(state)) {
    const k = state.kingdoms[kId];
    const box = progressBox(k);
    const f = victoryFacts(state, scan, kId);
    const alive = f.pop > 0;
    for (const def of VICTORIES) {
      const V = victoryNumbers(def.kind, ctx.balance);
      const r = evaluateVictory(def, f, V);
      const p = entryOf(box, def.kind);
      const before = num(p.streak);
      const ok = alive && r.ok;
      p.streak = ok ? before + 1 : 0;
      p.value = alive ? r.value : 0;
      if (decided) continue;
      if (ok && p.streak >= V.needDays) {
        candidates.push({ kingdomId: kId, kind: def.kind, over: p.streak - V.needDays });
      } else if (ok && before === 0) {
        if (!(num(p.noticeDay) > 0) || day - p.noticeDay >= gap) {
          p.noticeDay = day;
          announce(ctx, kId, 'victory_near', { kind: def.kind, days: V.needDays });
        }
      } else if (ok && V.needDays - p.streak === countdown && V.needDays > countdown + 1) {
        announce(ctx, kId, 'victory_countdown', { kind: def.kind, days: countdown });
      } else if (!ok && before >= 2) {
        const text = diploText(state, 'victory_lost', { a: kId, kind: def.kind, days: before });
        if (text) pushEventLog(text, kId);
      }
    }
  }
  if (decided || !candidates.length) return null;
  // หลายเมือง/หลายทางครบพร้อมกัน: นับเกินมากสุด → ความคืบหน้ารวมทุกทางมากสุด → ลำดับเมือง → ลำดับทาง
  const total = (id) => VICTORY_KINDS.reduce((s, kind) => s + num(state.kingdoms[id].victoryProgress?.[kind]?.value), 0);
  candidates.sort((a, b) => b.over - a.over || total(b.kingdomId) - total(a.kingdomId)
    || orderOf(a.kingdomId) - orderOf(b.kingdomId) || VICTORY_KINDS.indexOf(a.kind) - VICTORY_KINDS.indexOf(b.kind));
  const winner = candidates[0];
  declareWinner(ctx, winner, day);
  if (!candidates.every((c) => c.kingdomId === winner.kingdomId)) {
    // เมืองอื่นที่ครบพร้อมกันแต่แพ้การตัดสิน — บอกในบันทึกของเมืองนั้น
    for (const c of candidates) {
      if (c.kingdomId === winner.kingdomId) continue;
      pushKingdomLog(`🥈 [${kingdomName(state, c.kingdomId) ?? c.kingdomId}] ครบเงื่อนไขพร้อมกัน แต่ [${kingdomName(state, winner.kingdomId) ?? winner.kingdomId}] ไปได้ไกลกว่า`, c.kingdomId);
    }
  }
  return { kingdomId: winner.kingdomId, kind: winner.kind };
}

export const victorySystem = {
  id: 'victory',
  // เมืองที่ยังไม่มีกล่องความคืบหน้า (เกมใหม่/เซฟก่อน v8): ใส่ค่าความคืบหน้าปัจจุบัน วันติดกันเริ่ม 0 — กล่องที่มีแล้วไม่แตะ
  onReset(ctx) {
    const scan = scanWorld(ctx.world);
    for (const kId of kingdomIds(ctx.state)) {
      const k = ctx.state.kingdoms[kId];
      if (isBox(k.victoryProgress)) continue;
      const box = progressBox(k);
      const f = victoryFacts(ctx.state, scan, kId);
      for (const def of VICTORIES) {
        const r = evaluateVictory(def, f, victoryNumbers(def.kind, ctx.balance));
        box[def.kind] = { streak: 0, value: f.pop > 0 ? r.value : 0 };
      }
    }
  },
  onDay(ctx) {
    updateVictory(ctx);
  },
};

export const victoryCommands = {};

// ---------------------------------------------------------------------------
// อ่านอย่างเดียวสำหรับ UI / AI (pure: ไม่แก้ state/world)
// ---------------------------------------------------------------------------
const needDaysOf = (kind) => victoryNumbers(kind).needDays;

/** ใกล้ชนะแค่ไหน 0..1 (ความคืบหน้าครึ่งหนึ่ง + วันติดกันครึ่งหนึ่ง) — 1 = ชนะ */
const shareOf = (p, needDays) => clamp(num(p?.value) / 200 + (needDays > 0 ? num(p?.streak) / needDays : 1) / 2, 0, 1);

/**
 * ทุกเมือง × ทุกทาง เรียงจากใกล้ชนะสุดก่อน (AI ไล่ทางชนะ/รวมหัวสกัดผู้นำ — ผู้ช้วย6)
 * @returns {Array<{ kingdomId, kind, value, streak, needDays, share }>} share 0..1 = ใกล้ชนะแค่ไหน (รวมวันติดกัน)
 */
export function victoryLeader(state) {
  const rows = [];
  for (const kingdomId of kingdomIds(state)) {
    const prog = state.kingdoms[kingdomId]?.victoryProgress;
    for (const kind of VICTORY_KINDS) {
      const p = isBox(prog) ? prog[kind] : null;
      const needDays = needDaysOf(kind);
      rows.push({ kingdomId, kind, value: clamp(num(p?.value), 0, 100), streak: num(p?.streak), needDays, share: shareOf(p, needDays) });
    }
  }
  return rows.sort((a, b) => b.share - a.share || b.streak - a.streak || orderOf(a.kingdomId) - orderOf(b.kingdomId)
    || VICTORY_KINDS.indexOf(a.kind) - VICTORY_KINDS.indexOf(b.kind));
}

/** เมืองที่ไปได้ไกลสุดในทางนี้ { kingdomId, name, value, days } | null (ยังไม่มีใครเริ่ม) */
function leaderOf(state, kind) {
  const row = victoryLeader(state).find((r) => r.kind === kind && (r.value > 0 || r.streak > 0));
  return row ? { kingdomId: row.kingdomId, name: kingdomName(state, row.kingdomId) ?? row.kingdomId, value: row.value, days: row.streak } : null;
}

/**
 * แผงทางชนะของเมือง (4 แถว ลำดับคงที่ economy, culture, peace, empire)
 * @param {object} state gameState
 * @param {string} kingdomId
 * @param {{ grid: any[], agents: any[] } | null} [world] โลกปัจจุบัน — มี = เงื่อนไขทีละบรรทัด + ความคืบหน้าสด | ไม่มี = ค่าที่ระบบนับไว้ตอนเที่ยงคืน (checks = [])
 * @returns {Array<{ kind, icon, title, blurb, desc, ok, progress: { cur, max, days, needDays }, checks: Array<{ label, cur, need, unit?, ok, text }>,
 *   leader: { kingdomId, name, value, days } | null }>} progress.cur = เปอร์เซ็นต์ 0–100 | days = วันติดกันที่ครบแล้ว | [] = ไม่มีเมืองนี้
 */
export function victoryView(state, kingdomId, world = null) {
  const k = state?.kingdoms?.[kingdomId];
  if (!k) return [];
  const scan = world?.grid?.length ? scanWorld(world) : null;
  const f = scan ? victoryFacts(state, scan, kingdomId) : null;
  return VICTORIES.map((def) => {
    const V = victoryNumbers(def.kind);
    const stored = isBox(k.victoryProgress) ? k.victoryProgress[def.kind] : null;
    const r = f ? evaluateVictory(def, f, V) : null;
    const alive = f ? f.pop > 0 : true;
    return {
      kind: def.kind,
      icon: def.icon,
      title: def.title,
      blurb: def.blurb,
      desc: `${def.desc(V, kingdomIds(state).length)} — รักษาไว้ติดกัน ${V.needDays} วัน`,
      ok: r ? alive && r.ok : num(stored?.streak) > 0,
      progress: { cur: r ? (alive ? r.value : 0) : clamp(num(stored?.value), 0, 100), max: 100, days: num(stored?.streak), needDays: V.needDays },
      checks: r ? r.checks : [],
      leader: leaderOf(state, def.kind),
    };
  });
}

/** ผู้ชนะของโลก (แบนเนอร์/หน้าจอประกาศ) — null = ยังไม่มี */
export function victoryWinner(state) {
  const v = state?.victory;
  const def = isBox(v) ? VICTORY_BY_KIND[v.kind] : null;
  if (!def || !state.kingdoms?.[v.kingdomId]) return null;
  const name = kingdomName(state, v.kingdomId) ?? v.kingdomId;
  return {
    kingdomId: v.kingdomId,
    name,
    kind: v.kind,
    icon: def.icon,
    title: def.title,
    day: v.day,
    text: diploText(state, 'victory_won', { a: v.kingdomId, kind: v.kind, day: v.day }) ?? `🏆 [${name}] ชนะแบบ ${def.icon} ${def.title}!`,
  };
}
