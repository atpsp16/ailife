import { dayNumber } from '@/game/core/clock';
import { EVENTS, on } from '@/game/core/events';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { gameState } from '@/game/core/state';

// ============================================================================
// สถานะสงคราม/พันธมิตร/ชัยชนะ ที่ตัววาดใช้ (docs/ENGINE.md §21) — อ่านอย่างเดียว ไม่แตะข้อมูลเกม
// - gameState.wars[] { id, attacker, defender, battleAt, status, front: {gx, gy}|null, endedAt, allies: { attacker, defender } }
//   เวลาเป็นนาทีเกม (หน่วยเดียวกับ gameState.minutes) | สงครามที่จบแล้วอยู่ใน wars[] อีก ~3 วันเกม
// - gameState.pacts[] { a, b, type: 'alliance'|'nonaggression', until (นาทีเกม | null = ไม่มีกำหนด) }
// - gameState.victory { kingdomId, kind, day }
// ตัววาดเรียก beginWarFrame() ต้นเฟรมครั้งเดียว (Canvas2D scene.js / Pixi PixiWorldRenderer.js) แล้วส่วนอื่นอ่าน warView
// ============================================================================

const EMPTY = Object.freeze([]);

/** เหลือเวลาก่อนรบไม่เกินนี้ (นาทีเกม) = ป้ายนับถอยหลังสีแดง */
export const WAR_URGENT_MINUTES = 6 * 60;
/** ดาบไขว้ + ฝุ่นตรงชายแดนหลังผลรบออก (มิลลิวินาทีจริง) */
export const BATTLE_FX_MS = 4200;
// เปิดเกม/โหลดเซฟ: สงครามที่เพิ่งจบไม่เกินเท่านี้ (นาทีเกม ~6 วินาทีที่ความเร็ว 1) ยังเล่นภาพรบ
const BATTLE_FRESH_MINUTES = 90;

/**
 * มุมมองของเฟรมปัจจุบัน
 * towns: kingdomId → { left (นาทีเกมก่อนรบ), role: 'attacker'|'defender'|'ally', war } (สงครามที่ใกล้รบที่สุดของเมืองนั้น)
 * allies: kingdomId → [kingdomId พันธมิตร เรียงตาม id]
 * victor: kingdomId ผู้ชนะ | null · celebrate: ยังจุดพลุอยู่ (วันที่ชนะและวันถัดไป)
 */
export const warView = { towns: new Map(), allies: new Map(), victor: null, celebrate: false, minutes: 0 };

/** สงคราม/พันธมิตร/ผู้ชนะของเฟรมนี้ + จับสงครามที่เพิ่งได้ผล (ภาพรบที่ชายแดน) */
export function beginWarFrame(now = performance.now()) {
  const s = gameState;
  const minutes = Number(s.minutes) || 0;
  const v = warView;
  v.towns.clear();
  v.allies.clear();
  v.minutes = minutes;

  const wars = Array.isArray(s.wars) ? s.wars : EMPTY;
  for (const w of wars) {
    if (!w || w.status !== 'declared') continue;
    const left = Math.max(0, (Number(w.battleAt) || 0) - minutes);
    const put = (id, role) => {
      if (!id || !KINGDOM_SPAWNS[id]) return;
      const cur = v.towns.get(id);
      if (!cur || left < cur.left) v.towns.set(id, { left, role, war: w });
    };
    put(w.attacker, 'attacker');
    put(w.defender, 'defender');
    for (const id of w.allies?.attacker || EMPTY) put(id, 'ally');
    for (const id of w.allies?.defender || EMPTY) put(id, 'ally');
  }

  const pacts = Array.isArray(s.pacts) ? s.pacts : EMPTY;
  const link = (a, b) => {
    if (!a || !b || a === b || !KINGDOM_SPAWNS[a] || !KINGDOM_SPAWNS[b]) return;
    let list = v.allies.get(a);
    if (!list) v.allies.set(a, (list = []));
    if (!list.includes(b)) list.push(b);
  };
  for (const p of pacts) {
    if (!p || p.type !== 'alliance') continue;
    if (p.until != null && Number(p.until) <= minutes) continue;
    link(p.a, p.b);
    link(p.b, p.a);
  }
  for (const list of v.allies.values()) list.sort();

  const vic = s.victory;
  v.victor = vic && KINGDOM_SPAWNS[vic.kingdomId] ? vic.kingdomId : null;
  v.celebrate = !!v.victor && (!(Number(vic.day) > 0) || dayNumber(minutes) - Number(vic.day) <= 1);

  trackBattles(wars, minutes, now);
  return v;
}

/** ป้ายชื่อเมือง: ผู้ชนะ (ถ้วย) + พันธมิตร (ไอคอน + จุดสีของแต่ละเมือง) */
export function labelBadges(kingdomId) {
  return { victory: warView.victor === kingdomId, allies: warView.allies.get(kingdomId) || EMPTY };
}

/** ส่วนของ key ภาพอาคารที่ขึ้นกับป้าย (Pixi TextureCache วาดป้ายใหม่เมื่อเปลี่ยน) */
export function labelBadgeKey(kingdomId) {
  const a = warView.allies.get(kingdomId);
  return `${warView.victor === kingdomId ? 'V' : ''}${a ? a.join(',') : ''}`;
}

/** สีของอาณาจักร (จุดพันธมิตร) */
export const kingdomColor = (id) => KINGDOM_SPAWNS[id]?.color || '#94a3b8';

/** ข้อความนับถอยหลังเหนือศาลากลาง (left = นาทีเกมก่อนรบ) */
export function warCountdownText(left) {
  if (!(left > 0)) return '⚔️ กำลังรบ!';
  const h = Math.ceil(left / 60);
  return h >= 2 ? `⚔️ อีก ${h} ชม.` : '⚔️ ใกล้รบแล้ว!';
}

// ---------------------------------------------------------------------------
// ภาพรบที่ชายแดน: เล่นครั้งเดียวต่อสงครามตอนสถานะเปลี่ยนจาก declared เป็น won/lost (ตรงช่อง war.front)
// ---------------------------------------------------------------------------
const seenStatus = new Map(); // warId → status ที่เห็นล่าสุด
/** ภาพรบที่กำลังเล่น [{ id, gx, gy, born }] */
export const battles = [];

function trackBattles(wars, minutes, now) {
  for (const w of wars) {
    if (!w || w.id == null) continue;
    const prev = seenStatus.get(w.id);
    if (prev === w.status) continue;
    seenStatus.set(w.id, w.status);
    if ((w.status !== 'won' && w.status !== 'lost') || !w.front) continue;
    const fresh = prev === 'declared' || (prev === undefined && minutes - (Number(w.endedAt) || -Infinity) <= BATTLE_FRESH_MINUTES);
    if (fresh && !battles.some((b) => b.id === w.id)) battles.push({ id: w.id, gx: w.front.gx, gy: w.front.gy, born: now });
  }
  for (let i = battles.length - 1; i >= 0; i--) if (now - battles[i].born > BATTLE_FX_MS || now < battles[i].born) battles.splice(i, 1);
  if (seenStatus.size > 64) {
    const live = new Set(wars.map((w) => w?.id));
    for (const id of seenStatus.keys()) if (!live.has(id)) seenStatus.delete(id);
  }
}

// โลกใหม่/โหลดเซฟ: ลืมสถานะเดิม (สงครามที่จบนานแล้วไม่เล่นภาพรบซ้ำ — ดู BATTLE_FRESH_MINUTES)
on(EVENTS.WORLD_RESET, () => {
  seenStatus.clear();
  battles.length = 0;
});
