// ผู้ดูแล: ผู้ช่วย1 — หมวดการทูต (รอบ C, docs/ENGINE.md §21): ความสัมพันธ์ & ดินแดน · สงคราม · เจรจา & ข้อเสนอ · ทางชนะ
// เนื้อหาลง #genericModal ผ่าน registerModal ของ game/ui/modals.js (ผู้ช่วย3) → data-reopen / refreshOpenModal ใช้ได้ตามเดิม
// อ่านข้อมูลจากเอนจิ้นอย่างเดียว: relationView (ผู้ช้วย6), gameState.wars / pacts, victoryView (ผู้ช่วย2), คิวข้อเสนอ §17
// ฟังก์ชันของรอบ C อ่านด้วยชื่อแบบ computed (ns[NAME]) — ถ้ายังไม่ได้ export หน้าจอยังทำงานด้วยข้อมูลเดิม (bundler ไม่ error)
// สั่งการได้เฉพาะเมืองของผู้เล่น (controlBlockReason) | ปุ่มทุกปุ่ม disabled + เหตุผลจาก canExecute (dryRun ของคำสั่งจริง)
// ข้อความทุกตัวผ่าน escapeHtml ก่อนใส่ HTML
import { RESOURCE_KEYS, RESOURCE_LABELS } from '@/game/config/buildings';
import { gameState } from '@/game/core/state';
import { isConnected, isOnline, myKingdomId } from '@/game/client/dispatch';
import { controlBlockReason } from '@/game/ui/control';
import { simulation } from '@/game/sim/Simulation';
import { canExecute, listCommands } from '@/game/commands';
import { formatCost } from '@/game/sim/systems/economy';
import * as diplomacySys from '@/game/sim/systems/diplomacy';
import { claimCost, landOffer, militaryStrength, pickClaimTiles, warOutlook } from '@/game/sim/systems/territory';
import * as territorySys from '@/game/sim/systems/territory';
import { PERSONALITY_INFO } from '@/game/ai/personalities';
import { evaluateProposal } from '@/game/ai/negotiation';
import { freeBuildSlots, territoryCount } from '@/game/sim/world/grid';
import { actionAttr, escapeHtml, kColorStyle } from '@/game/utils/dom';

/** id หน้าต่างของหมวดการทูต (drawer.js อ้างชื่อเหล่านี้) */
export const DIPLO_IDS = { relations: 'diploRelations', war: 'diploWar', trade: 'diploTrade', victory: 'diploVictory' };

// ---------------------------------------------------------------------------
// ชิ้นส่วน HTML
// ---------------------------------------------------------------------------
const pill = (tone, text) => `<span class="pill pill-${tone}">${escapeHtml(text)}</span>`;
const emptyState = (text) => `<p class="empty-state">${escapeHtml(text)}</p>`;
const sectionTitle = (text) => `<h4 class="section-title">${escapeHtml(text)}</h4>`;
const hint = (text) => `<p class="hint">${escapeHtml(text)}</p>`;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const meter = (percent, variant = '') => `<div class="meter"><div class="meter-fill${variant ? ` ${variant}` : ''}" style="--value:${Math.round(clamp(num(percent), 0, 100))}%"></div></div>`;
const fmt = (n) => (Number.isFinite(n) ? (Math.round(n * 10) / 10).toLocaleString('th-TH') : '0');
const resName = (key) => RESOURCE_LABELS[key] ?? key;
const nameOf = (id) => gameState.kingdoms?.[id]?.name ?? String(id ?? '?');
const now = () => num(gameState.minutes);
const fn = (ns, name) => (typeof ns?.[name] === 'function' ? ns[name] : null);
const formatWait = (m) => (fn(diplomacySys, 'formatWait') ? diplomacySys.formatWait(m) : `อีก ${Math.max(1, Math.ceil(m / 60))} ชม.`);
const hasCommand = (type) => {
  try {
    return listCommands().includes(type);
  } catch {
    return false;
  }
};

/** ออนไลน์แต่ยังไม่ได้ต่อเซิร์ฟเวอร์ */
const offline = () => isOnline() && !isConnected();
const NOT_CONNECTED = 'ยังไม่ได้เชื่อมต่อโลกออนไลน์ สั่งการไม่ได้ชั่วคราว';
const notYours = (kId) => (offline() ? NOT_CONNECTED : controlBlockReason(kId) || 'สั่งการได้เฉพาะอาณาจักรของคุณ');

/** ข้อมูลร่วม: เมืองที่ดูอยู่ + สั่งการได้ไหม */
function view() {
  const ctx = simulation.context();
  const kId = gameState.activeKingdom;
  const k = gameState.kingdoms[kId];
  return { ctx, kId, k, canControl: !controlBlockReason(kId) && !offline(), world: ctx.world };
}

/** เหตุผลที่กดคำสั่งไม่ได้ ('' = กดได้) — canExecute = dryRun ไม่แก้ state | คำสั่งยังไม่มีในเอนจิ้น = แจ้งว่ายังไม่พร้อม */
function block(kId, type, params, fallback) {
  if (!hasCommand(type)) return 'ยังไม่เปิดใช้ในเวอร์ชันนี้';
  const r = canExecute(kId, type, params);
  return r?.ok ? '' : r?.reason || fallback;
}

/** ปุ่มส่งคำสั่ง | why = เหตุผลที่กดไม่ได้ ('' = กดได้) */
function cmdButton(label, type, params, { tone = '', reopen = null, why = '', title = '', small = true } = {}) {
  const cls = ['btn', tone, small ? 'btn-sm' : ''].filter(Boolean).join(' ');
  const tip = why || title;
  return `<button type="button" class="${cls}"${why ? ' disabled' : ''}${tip ? ` title="${escapeHtml(tip)}"` : ''} ${actionAttr('runCommand', type, params)}${reopen ? ` data-reopen="${escapeHtml(reopen)}"` : ''}>${escapeHtml(label)}</button>`;
}
/** ปุ่มเปิดหน้าต่าง/แท็บอื่น */
const navButton = (label, id, tone = 'btn-ghost') => `<button type="button" class="btn btn-sm ${tone}" ${actionAttr('openModal', id)}>${escapeHtml(label)}</button>`;

function controlNote(kId, canControl, reopenId) {
  if (canControl) return '';
  if (offline()) return `<p class="hint text-warn">⏳ ${escapeHtml(NOT_CONNECTED)}</p>`;
  const back = myKingdomId() && kId !== myKingdomId()
    ? ` <button type="button" class="btn btn-sm btn-primary" ${actionAttr('returnToMyKingdom')} data-reopen="${escapeHtml(reopenId)}">👑 กลับเมืองของฉัน</button>`
    : '';
  return `<p class="hint text-warn">👁️ ${escapeHtml(notYours(kId))}${back}</p>`;
}

// ---------------------------------------------------------------------------
// ความสัมพันธ์ (§21 ①) — relationView ของผู้ช้วย6 ถ้ามี ไม่งั้นค่าเดิม (getRelation)
// ---------------------------------------------------------------------------
/** ป้ายจากค่าความสัมพันธ์ −100..100 (ปัดก่อน: 9.5 → 10 = "เป็นมิตร") */
export function relationLabel(value) {
  const v = Math.round(num(value));
  const s = v >= 50 ? { label: 'สนิทกัน', tone: 'ok', variant: 'meter-ok' }
    : v >= 10 ? { label: 'เป็นมิตร', tone: 'info', variant: '' }
      : v >= -20 ? { label: 'เฉยๆ', tone: 'muted', variant: '' }
        : v >= -60 ? { label: 'ตึงเครียด', tone: 'warn', variant: 'meter-danger' }
          : { label: 'ศัตรู', tone: 'danger', variant: 'meter-danger' };
  return { ...s, value: v, percent: (v + 100) / 2 };
}

/** { relation, target, grudge, gratitude, pact, war, reasons[] } ระหว่าง a กับ b (อ่านไม่พัง) */
export function relationInfo(a, b) {
  const rv = fn(diplomacySys, 'relationView');
  let r = null;
  if (rv) {
    try {
      r = rv(gameState, a, b);
    } catch {
      r = null;
    }
  }
  const relation = Number.isFinite(Number(r?.relation)) ? Number(r.relation) : diplomacySys.getRelation(gameState, a, b);
  return {
    relation,
    target: Number.isFinite(Number(r?.target)) ? Number(r.target) : null,
    grudge: num(r?.grudge),
    gratitude: num(r?.gratitude),
    pact: r?.pact ?? pactBetween(a, b),
    war: r?.war ?? activeWarBetween(a, b),
    reasons: Array.isArray(r?.reasons) ? r.reasons.filter((x) => typeof x === 'string' && x.trim()) : [],
  };
}

// ---------------------------------------------------------------------------
// สงคราม / สัญญา (§21 ② ③) — gameState.wars[] / gameState.pacts[]
// ---------------------------------------------------------------------------
const PACT_LABEL = { alliance: '🤝 พันธมิตร', nonaggression: '🕊️ สัญญาไม่รุกราน' };
const WAR_STATUS_LABEL = { paid: 'จ่ายคำขาดแล้ว', cancelled: 'ยกเลิกแล้ว', won: 'ฝ่ายบุกชนะ', lost: 'ฝ่ายบุกแพ้' };

export const allWars = () => (Array.isArray(gameState.wars) ? gameState.wars.filter((w) => w && w.id && w.attacker && w.defender) : []);
export const allPacts = () => (Array.isArray(gameState.pacts) ? gameState.pacts.filter((p) => p && p.a && p.b) : []);
const alliesOf = (w, side) => (Array.isArray(w?.allies?.[side]) ? w.allies[side] : []);

/** บทบาทของ kId ในสงคราม w: attacker | defender | ally-attacker | ally-defender | null */
export function warRole(w, kId) {
  if (w.attacker === kId) return 'attacker';
  if (w.defender === kId) return 'defender';
  if (alliesOf(w, 'attacker').includes(kId)) return 'ally-attacker';
  if (alliesOf(w, 'defender').includes(kId)) return 'ally-defender';
  return null;
}
const isLive = (w) => (w.status ?? 'declared') === 'declared';
/** สงครามที่ยังไม่รบของเมือง kId เรียงจากใกล้รบสุด */
export function liveWarsOf(kId) {
  return allWars().filter((w) => isLive(w) && warRole(w, kId)).sort((x, y) => num(x.battleAt) - num(y.battleAt));
}
function activeWarBetween(a, b) {
  return allWars().find((w) => isLive(w) && ((w.attacker === a && w.defender === b) || (w.attacker === b && w.defender === a))) ?? null;
}
function pactBetween(a, b) {
  const t = now();
  return allPacts().find((p) => ((p.a === a && p.b === b) || (p.a === b && p.b === a)) && (p.until == null || num(p.until) > t)) ?? null;
}
/** พันธมิตรของ kId (ที่ยังไม่หมดอายุ) */
export function alliesOfKingdom(kId) {
  const t = now();
  return allPacts().filter((p) => p.type === 'alliance' && (p.a === kId || p.b === kId) && (p.until == null || num(p.until) > t)).map((p) => (p.a === kId ? p.b : p.a));
}
/** เหลือเวลาก่อนรบ (นาที) */
export const minutesToBattle = (w) => Math.max(0, num(w.battleAt) - now());
const pactText = (p) => `${PACT_LABEL[p.type] ?? '📜 สัญญา'}${p.until != null ? ` (${formatWait(num(p.until) - now())})` : ''}`;

/** โอกาสชนะของฝ่าย kId ในสงคราม w: war.forecast.attackerWin (ผู้ช้วย6 อัปเดตทุกชั่วโมงเกม รวมพันธมิตร/ตั้งรับ/สิ่งที่สร้างทัน) ไม่งั้นสูตรเดิม */
function winChanceFor(ctx, w, kId) {
  let attackerWin = Number.isFinite(Number(w.forecast?.attackerWin)) ? Number(w.forecast.attackerWin) : null;
  if (attackerWin == null) {
    try {
      attackerWin = warOutlook(ctx, w.attacker, w.defender).winChance;
    } catch {
      return null;
    }
  }
  const role = warRole(w, kId);
  const onAttack = role === 'attacker' || role === 'ally-attacker';
  return Math.round((onAttack ? attackerWin : 1 - attackerWin) * 100);
}

// ---------------------------------------------------------------------------
// คิวข้อเสนอ (§17 + ชนิดใหม่ §21 ③): kingdom.diplo.inbox = [{ id, type, from, terms, createdAt, expiresAt }]
// ---------------------------------------------------------------------------
export const inboxOf = (k) => (Array.isArray(k?.diplo?.inbox) ? k.diplo.inbox.filter((o) => o && o.id && o.from) : []);
const termsOf = (o) => (o.terms && typeof o.terms === 'object' ? o.terms : o);
const bundleText = (b) => (b && b.resource ? `${resName(b.resource)} ${fmt(num(b.amount))}` : '–');
const timeLeftText = (o) => {
  const left = num(o.expiresAt) - now();
  return left > 0 ? formatWait(left) : 'กำลังตัดสิน';
};

const OFFER_ICON = { trade: '⚖️', land: '📜', help: '🆘', alliance: '🤝', nonaggression: '🕊️', tribute: '💰', peace: '🏳️' };
const OFFER_TITLE = { trade: 'ข้อเสนอแลกเปลี่ยน', land: 'ขอซื้อที่ดิน', help: 'ขอความช่วยเหลือ', alliance: 'ชวนเป็นพันธมิตร', nonaggression: 'ชวนทำสัญญาไม่รุกราน', tribute: 'คำขาด', peace: 'ขอสงบศึก' };

/** ข้อความข้อเสนอจากมุมผู้รับ (ข้อความสั้น ใช้ทั้งในแท็บเจรจาและรายการ "ต้องตัดสินใจ") */
export function offerLine(o) {
  const t = termsOf(o);
  const from = nameOf(o.from);
  switch (o.type) {
    case 'trade': return `${from} ให้${bundleText(t.give)} แลกกับ${bundleText(t.get)} ของเรา`;
    case 'land': return `${from} ขอซื้อที่ดินชายแดนของเรา ${fmt(num(t.tiles))} ช่อง ราคาทอง ${fmt(num(t.price))}`;
    // help { resource, amount } = ขอของจากเรา | help { warId } = ขอให้เราช่วยรบ (รับ = เข้าร่วมฝั่งผู้เสนอ)
    case 'help': {
      if (t.warId) return `${from} ขอให้เราช่วยรบในสงครามกับ ${nameOf(otherSideOf(t.warId, o.from))}`;
      return `${from} กำลังลำบาก ขอ${resName(t.resource)} ${fmt(num(t.amount))} (ช่วยแล้วเขาจะมีบุญคุณกับเรา)`;
    }
    case 'alliance': return `${from} ชวนเป็นพันธมิตร${num(t.days) ? ` ${fmt(num(t.days))} วัน` : ''} — บุกกันไม่ได้ ช่วยกันรบ ค้าขายคุ้มขึ้น`;
    // tribute { warId, gold } = คำขาดจาก declareWar (รับ = จ่าย, ไม่รับ/ไม่ตอบ = สู้)
    case 'tribute': {
      const w = t.warId ? allWars().find((x) => x.id === t.warId) : null;
      return `${from} ยื่นคำขาด: จ่ายทอง ${fmt(num(t.gold))} ไม่งั้นจะบุก${w ? ` (รบ${formatWait(minutesToBattle(w))})` : ''}`;
    }
    // peace { gold, warId|null, days } = ผู้เสนอจ่ายทองให้เรา แลกสงบศึก (ไม่รุกรานกัน days วัน)
    case 'peace': {
      const gold = num(t.gold);
      return `${from} ขอสงบศึก${gold > 0 ? ` พร้อมจ่ายทอง ${fmt(gold)} ให้เรา` : ''}${num(t.days) ? ` (ไม่รุกรานกัน ${fmt(num(t.days))} วัน)` : ''}`;
    }
    default: return `${from} ส่งข้อเสนอมา`;
  }
}
function otherSideOf(warId, kId) {
  const w = allWars().find((x) => x.id === warId);
  if (!w) return '';
  const role = warRole(w, kId);
  return role === 'attacker' || role === 'ally-attacker' ? w.defender : w.attacker;
}

/** ถ้าไม่ตอบ สภาเมืองจะตัดสินอย่างไร (evaluateProposal — ชนิดที่ประเมินไม่ได้ = ไม่แสดง) */
function councilAdvice(kId, o) {
  try {
    const t = termsOf(o);
    const v = evaluateProposal(simulation.context(), kId, { ...t, type: o.type, from: o.from });
    if (!v || typeof v.accept !== 'boolean') return '';
    const note = ' (ประเมินจากสถานการณ์ตอนนี้)';
    return v.accept ? `ถ้าไม่ตอบ สภาเมืองน่าจะรับ${note}` : `ถ้าไม่ตอบ สภาเมืองน่าจะปฏิเสธ${v.reason ? ` เพราะ${v.reason}` : ''}${note}`;
  } catch {
    return '';
  }
}

/** ป้ายปุ่มรับตามชนิด (คำศัพท์ §16: คำขาด → "💰 ยอมจ่าย") */
function acceptLabel(o) {
  const t = termsOf(o);
  if (o.type === 'tribute') return `💰 ยอมจ่าย ทอง ${fmt(num(t.gold))}`;
  if (o.type === 'help') return t.warId ? '⚔️ ไปช่วยรบ' : `🎁 ให้${resName(t.resource)} ${fmt(num(t.amount))}`;
  if (o.type === 'alliance') return '🤝 ตกลงเป็นพันธมิตร';
  if (o.type === 'peace') return '🏳️ รับสงบศึก';
  return '✅ รับ';
}

/** ข้อเสนอเรื่องสงคราม: คำขาด (tribute) / ขอให้ช่วยรบ (help { warId }) — หมดเวลาที่ battleAt */
export const isWarOffer = (o) => o?.type === 'tribute' || (o?.type === 'help' && Boolean(termsOf(o).warId));

/**
 * ส่วน "ข้อเสนอที่รอตอบ" ของเมืองที่ดู (ไม่มี = ไม่แสดง)
 * war = true → เฉพาะขอให้ช่วยรบ (แท็บสงคราม; คำขาดตอบในการ์ดสงครามด้วย respondWar) | false → ข้อเสนอทั่วไป (แท็บเจรจา)
 */
function offerInbox(kId, k, canControl, reopenId, { war = false, title = '' } = {}) {
  const inbox = inboxOf(k)
    .filter((o) => (war ? isWarOffer(o) && o.type !== 'tribute' : !isWarOffer(o)))
    .sort((a, b) => num(a.expiresAt) - num(b.expiresAt));
  if (!inbox.length) return '';
  const rows = inbox.map((o) => {
    const from = gameState.kingdoms[o.from];
    const urgent = o.type === 'tribute' || (o.type === 'help' && termsOf(o).warId);
    const actions = canControl ? ['accept', 'reject'].map((which) => {
      const params = { offerId: o.id, accept: which === 'accept' };
      const why = block(kId, 'respondOffer', params, which === 'accept' ? 'รับข้อเสนอนี้ไม่ได้ตอนนี้' : 'ปฏิเสธข้อเสนอนี้ไม่ได้ตอนนี้');
      const label = which === 'accept' ? acceptLabel(o) : o.type === 'tribute' ? '🛡️ ไม่จ่าย สู้' : '✖ ปฏิเสธ';
      return cmdButton(label, 'respondOffer', params, { tone: which === 'accept' ? 'btn-primary' : 'btn-ghost', reopen: reopenId, why });
    }).join(' ') : '';
    const advice = councilAdvice(kId, o);
    return `
      <div class="card card-row"${from ? ` ${kColorStyle(from.hex)}` : ''}>
        <div class="card-body">
          <div class="card-title">${isWarOffer(o) && o.type === 'help' ? '⚔️ ขอให้ช่วยรบ' : `${OFFER_ICON[o.type] ?? '📨'} ${escapeHtml(OFFER_TITLE[o.type] ?? 'ข้อเสนอ')}`} ${pill(urgent ? 'danger' : 'warn', `สภาเมืองตัดสินแทน${timeLeftText(o)}`)}</div>
          <div class="card-desc">${escapeHtml(offerLine(o))}</div>
          ${advice ? `<div class="card-meta">${escapeHtml(advice)}</div>` : ''}
        </div>
        ${actions ? `<div class="card-actions">${actions}</div>` : ''}
      </div>`;
  }).join('');
  return `
    ${sectionTitle(`${title || (canControl ? '📨 ข้อเสนอที่รอคุณตอบ' : `📨 ข้อเสนอที่รอ ${k.name} ตอบ`)} (${inbox.length})`)}
    ${hint(canControl ? 'ตอบก่อนหมดเวลา ไม่งั้นสภาเมืองจะตัดสินแทน' : 'เจ้าของอาณาจักรนี้เป็นผู้ตอบ')}
    <div class="stack">${rows}</div>`;
}

/** ป้าย "รอ X ตอบ" เมื่อเรามีข้อเสนอค้างในคิวของ otherId */
function pendingToPill(kId, otherId) {
  const other = gameState.kingdoms[otherId];
  const mine = inboxOf(other).filter((o) => o.from === kId);
  if (!mine.length) return '';
  const soonest = mine.reduce((a, b) => (num(a.expiresAt) <= num(b.expiresAt) ? a : b));
  return pill('info', `📨 รอ ${other.name} ตอบ${mine.length > 1 ? ` ${mine.length} รายการ` : ''} (${timeLeftText(soonest)})`);
}

// ---------------------------------------------------------------------------
// แท็บ 1: ความสัมพันธ์ & ดินแดน
// ---------------------------------------------------------------------------
const NO_LAND_TO_BUY = 'ไม่มีที่ดินติดชายแดนที่ซื้อได้';

function trendText(info) {
  if (info.target == null) return '';
  const diff = Math.round(info.target) - Math.round(info.relation);
  if (Math.abs(diff) < 3) return 'คงที่';
  return diff > 0 ? `กำลังดีขึ้น → ${Math.round(info.target)}` : `กำลังแย่ลง → ${Math.round(info.target)}`;
}

function relationCard(ctx, kId, otherId, canControl, world) {
  const o = gameState.kingdoms[otherId];
  const info = relationInfo(kId, otherId);
  const rel = relationLabel(info.relation);
  const trend = trendText(info);
  const reopen = DIPLO_IDS.relations;
  const gift = (resource, amount) => cmdButton(`🎁 ${resName(resource)} ${amount}`, 'gift', { to: otherId, resource, amount }, {
    reopen, why: !canControl ? notYours(kId) : block(kId, 'gift', { to: otherId, resource, amount }, `${resName(resource)}ไม่พอ`), title: 'ของขวัญเพิ่มความสัมพันธ์และบุญคุณ',
  });
  let offer = null;
  try {
    offer = landOffer(ctx, kId, otherId);
  } catch {
    offer = { error: true };
  }
  const landWhy = !canControl ? notYours(kId) : block(kId, 'buyLand', { from: otherId }, NO_LAND_TO_BUY);
  const chips = [
    info.grudge >= 1 ? pill('danger', `😠 แค้น ${Math.round(info.grudge)}`) : '',
    info.gratitude >= 1 ? pill('ok', `🙏 บุญคุณ ${Math.round(info.gratitude)}`) : '',
    info.pact ? pill('ok', pactText(info.pact)) : '',
    info.war ? pill('danger', `⚔️ สงคราม — รบ${formatWait(minutesToBattle(info.war))}`) : '',
  ].filter(Boolean).join(' ');
  const reasons = info.reasons.slice(0, 3).map((r) => `<li>${escapeHtml(r)}</li>`).join('');
  const allyParams = { to: otherId, type: 'alliance' };
  const allyWhy = !canControl ? notYours(kId) : block(kId, 'propose', allyParams, 'ชวนเป็นพันธมิตรไม่ได้ตอนนี้');
  const pactId = info.pact?.id;
  const cancelPact = pactId && hasCommand('cancelPact')
    ? cmdButton('✖ ยกเลิกสัญญา', 'cancelPact', { pactId }, { tone: 'btn-ghost', reopen, why: !canControl ? notYours(kId) : block(kId, 'cancelPact', { pactId }, 'ยกเลิกไม่ได้ตอนนี้'), title: 'ยกเลิกแล้วอีกฝ่ายจะไม่พอใจ' })
    : '';
  return `
    <div class="card card-row diplo-card" ${kColorStyle(o.hex)}>
      <div class="card-body">
        <div class="card-title">${escapeHtml(o.color ?? '')} ${escapeHtml(o.name)} ${pill(rel.tone, `${rel.label} ${rel.value}`)} ${pendingToPill(kId, otherId)}</div>
        <div class="card-desc">${escapeHtml(PERSONALITY_INFO[o.personality]?.label ?? o.regime ?? '')} • พื้นที่ ${territoryCount(world, otherId)} ช่อง • ประชากร ${num(o.pop)} • กำลังรบ ${fmt(militaryStrength(ctx, otherId))}</div>
        <div class="diplo-meter">${meter(rel.percent, rel.variant)}${trend ? `<span class="diplo-trend">${escapeHtml(trend)}</span>` : ''}</div>
        ${chips ? `<div class="cluster">${chips}</div>` : ''}
        ${reasons ? `<ul class="diplo-reasons">${reasons}</ul>` : ''}
      </div>
      <div class="card-actions">
        ${gift('food', 20)}
        ${gift('gold', 10)}
        ${info.pact ? cancelPact : cmdButton('🤝 ชวนเป็นพันธมิตร', 'propose', allyParams, { reopen, why: allyWhy, title: 'พันธมิตรบุกกันไม่ได้ ช่วยกันรบ ค้าขายคุ้มขึ้น' })}
        ${cmdButton(offer?.error ? '📜 ซื้อที่ดิน' : `📜 ซื้อที่ดิน ${offer.tiles.length} ช่อง (${offer.price} ทอง)`, 'buyLand', { from: otherId }, { reopen, why: landWhy })}
        ${info.war ? navButton('⚔️ ดูสงคราม', DIPLO_IDS.war, 'btn-danger') : navButton('⚔️ ประกาศสงคราม…', `${DIPLO_IDS.war}:${otherId}`, 'btn-danger')}
      </div>
    </div>`;
}

export function relationsModal() {
  const { ctx, kId, k, canControl, world } = view();
  let claimTiles = 0;
  let claimPrice = null;
  try {
    claimTiles = pickClaimTiles(ctx, kId, ctx.balance.diplomacy.claim.tilesPerClaim).length;
    claimPrice = claimTiles ? claimCost(ctx, kId, claimTiles) : null;
  } catch {
    claimTiles = 0;
  }
  const claimWhy = !canControl ? notYours(kId) : block(kId, 'claimLand', {}, 'ไม่มีที่ว่างติดเขตแล้ว');
  const others = Object.keys(gameState.kingdoms).filter((id) => id !== kId);
  // เรียง: กำลังรบกับเรา → พันธมิตร → ที่เหลือตามความสัมพันธ์มากไปน้อย
  const rank = (id) => (activeWarBetween(kId, id) ? 0 : pactBetween(kId, id) ? 1 : 2);
  others.sort((a, b) => rank(a) - rank(b) || diplomacySys.getRelation(gameState, kId, b) - diplomacySys.getRelation(gameState, kId, a));
  return {
    html: `<div class="diplo-tab">
      ${controlNote(kId, canControl, DIPLO_IDS.relations)}
      ${sectionTitle('ความสัมพันธ์กับอาณาจักรอื่น')}
      ${hint('ความสัมพันธ์ค่อยๆ เคลื่อนไปหา "ค่าเป้าหมาย" — แค้น (โดนบุก ถูกขู่) ดึงลง บุญคุณ (ของขวัญ ช่วยตอนลำบาก ค้าขาย ช่วยรบ) ดึงขึ้น')}
      ${others.length ? `<div class="stack">${others.map((id) => relationCard(ctx, kId, id, canControl, world)).join('')}</div>` : emptyState('ยังไม่มีอาณาจักรอื่นในโลกนี้')}
      ${sectionTitle('ดินแดน')}
      <div class="card card-row" ${kColorStyle(k.hex)}>
        <div class="card-body">
          <div class="card-title">ดินแดนของ ${escapeHtml(k.name)}</div>
          <div class="cluster">
            ${pill('info', `${territoryCount(world, kId)} ช่อง`)}
            ${pill('muted', `ที่ว่างสร้างอาคาร ${freeBuildSlots(world, kId)} ช่อง`)}
            ${pill('muted', `กำลังรบ ${fmt(militaryStrength(ctx, kId))}`)}
            ${k.society?.needsLand ? pill('warn', 'ที่ดินไม่พอสร้างอาคาร') : ''}
          </div>
          <div class="card-desc">ผนวกที่ว่างไร้เจ้าของที่ติดเขตเรา: ${claimTiles ? `ได้ ${claimTiles} ช่อง ราคา ${escapeHtml(formatCost(claimPrice))}` : 'ไม่มีที่ว่างติดเขตแล้ว'}</div>
        </div>
        <div class="card-actions">
          ${cmdButton(`🚩 ผนวกที่ว่าง${claimTiles ? ` ${claimTiles} ช่อง` : ''}`, 'claimLand', {}, { tone: 'btn-primary', reopen: DIPLO_IDS.relations, why: claimWhy })}
        </div>
      </div></div>`,
  };
}

// ---------------------------------------------------------------------------
// แท็บ 2: สงคราม — สงครามที่เกี่ยวกับเรา (นับถอยหลัง + ปุ่มตอบ) และประกาศสงคราม
// ---------------------------------------------------------------------------
const ROLE_PILL = {
  attacker: ['warn', 'เราประกาศ'],
  defender: ['danger', 'เราถูกประกาศ'],
  'ally-attacker': ['info', 'เราช่วยฝ่ายบุก'],
  'ally-defender': ['info', 'เราช่วยฝ่ายรับ'],
};

/** ทองคำขาดที่แนะนำ: suggestDemand ของผู้ช้วย6 (territory.js) ในช่วง BALANCE.diplomacy.war.demand { min, max } */
function suggestedGold(ctx, attackerId, defenderId) {
  const suggest = fn(territorySys, 'suggestDemand');
  let gold = null;
  if (suggest) {
    try {
      gold = num(suggest(gameState, attackerId, defenderId));
    } catch {
      gold = null;
    }
  }
  if (!(gold > 0)) gold = num(ctx.balance?.diplomacy?.war?.demand?.min) || 50;
  return Math.round(gold);
}

function warCard(ctx, w, kId, canControl) {
  const role = warRole(w, kId);
  const [tone, roleText] = ROLE_PILL[role] ?? ['muted', ''];
  const left = minutesToBattle(w);
  const total = Math.max(1, num(w.battleAt) - num(w.declaredAt));
  const elapsedPct = 100 - (left / total) * 100;
  const gold = num(w.demand?.gold);
  const win = winChanceFor(ctx, w, kId);
  const reopen = DIPLO_IDS.war;
  const sideList = (side) => [side === 'attacker' ? w.attacker : w.defender, ...alliesOf(w, side)].map(nameOf).join(', ');
  const why = (params, fallback) => (!canControl ? notYours(kId) : block(kId, 'respondWar', params, fallback));
  let actions = '';
  // ปุ่มยอมจ่ายกดไม่ได้ → บอกเหตุผลเป็นข้อความด้วย (มือถือไม่มี tooltip)
  const payWhy = role === 'defender' && gold > 0 ? why({ warId: w.id, action: 'pay' }, 'ทองไม่พอ') : '';
  if (role === 'defender') {
    const ask = alliesOfKingdom(kId).filter((a) => a !== w.attacker && !alliesOf(w, 'defender').includes(a));
    actions = [
      gold > 0 ? cmdButton(`💰 ยอมจ่าย ทอง ${fmt(gold)}`, 'respondWar', { warId: w.id, action: 'pay' }, { tone: 'btn-warning', reopen, why: payWhy }) : '',
      ...ask.map((a) => cmdButton(`🤝 ขอ ${nameOf(a)} ช่วยรบ`, 'respondWar', { warId: w.id, action: 'ally', ally: a }, { reopen, why: why({ warId: w.id, action: 'ally', ally: a }, 'ขอความช่วยเหลือไม่ได้ตอนนี้') })),
      w.stance === 'fight' ? '' : cmdButton('🛡️ สู้', 'respondWar', { warId: w.id, action: 'fight' }, { tone: 'btn-danger', reopen, why: why({ warId: w.id, action: 'fight' }, 'ตอบไม่ได้ตอนนี้'), title: 'ไม่จ่าย — เตรียมรบเมื่อหมดเวลา' }),
    ].filter(Boolean).join(' ');
    const peace = peaceButton(ctx, w, kId, canControl, reopen);
    if (peace) actions += ` ${peace}`;
  } else if (role === 'attacker') {
    actions = cmdButton('✖ ถอนการประกาศสงคราม', 'cancelWar', { warId: w.id }, { tone: 'btn-ghost', reopen, why: !canControl ? notYours(kId) : block(kId, 'cancelWar', { warId: w.id }, 'ยกเลิกไม่ได้ตอนนี้') });
  }
  const stance = role === 'defender' && w.stance === 'fight' ? 'เราเลือกสู้ — ไม่จ่ายคำขาด' : '';
  return `
    <div class="card war-card war-${escapeHtml(role ?? 'none')}" ${kColorStyle(gameState.kingdoms[role === 'attacker' || role === 'ally-attacker' ? w.defender : w.attacker]?.hex)}>
      <div class="card-body">
        <div class="card-title">⚔️ ${escapeHtml(nameOf(w.attacker))} ประกาศสงครามกับ ${escapeHtml(nameOf(w.defender))} ${roleText ? pill(tone, roleText) : ''}</div>
        <div class="war-countdown"><strong>⏳ รบ${escapeHtml(formatWait(left))}</strong>${win != null ? `<span>โอกาสชนะของเรา ~${win}%</span>` : ''}</div>
        ${meter(elapsedPct, 'meter-danger')}
        ${gold > 0 ? `<div class="card-desc">📜 คำขาด: จ่ายทอง ${fmt(gold)} แล้ว ${escapeHtml(nameOf(w.attacker))} จะถอนทัพ</div>` : `<div class="card-desc">ไม่มีคำขาด — รบแน่เมื่อหมดเวลา (ฝ่ายบุกถอนเองได้)</div>`}
        <div class="card-meta">ฝ่ายบุก: ${escapeHtml(sideList('attacker'))} • ฝ่ายรับ: ${escapeHtml(sideList('defender'))}</div>
        ${stance ? `<div class="card-meta">🛡️ ${escapeHtml(stance)}</div>` : ''}
      </div>
      ${actions ? `<div class="card-actions">${actions}</div>` : ''}
      ${payWhy && canControl ? `<div class="card-meta text-warn">💰 ยอมจ่ายไม่ได้: ${escapeHtml(payWhy)}</div>` : ''}
    </div>`;
}

/** ขอสงบศึก (propose peace: เราจ่ายทองให้ฝ่ายตรงข้ามแลกสัญญาไม่รุกราน) — เฉพาะคู่กรณีหลัก */
function peaceButton(ctx, w, kId, canControl, reopen) {
  if (w.attacker !== kId && w.defender !== kId) return '';
  const enemy = w.attacker === kId ? w.defender : w.attacker;
  const gold = suggestedGold(ctx, enemy, kId);
  const params = { to: enemy, type: 'peace', gold, warId: w.id };
  return cmdButton(`🏳️ ขอสงบศึก (ทอง ${fmt(gold)})`, 'propose', params, {
    tone: 'btn-ghost', reopen, why: !canControl ? notYours(kId) : block(kId, 'propose', params, 'ขอสงบศึกไม่ได้ตอนนี้'), title: `จ่ายทองให้ ${nameOf(enemy)} แลกสงบศึก — เขาตัดสินใจเองว่าจะรับไหม`,
  });
}

function declareRow(ctx, kId, otherId, canControl, focused) {
  const o = gameState.kingdoms[otherId];
  const info = relationInfo(kId, otherId);
  let win = null;
  try {
    win = Math.round(warOutlook(ctx, kId, otherId).winChance * 100);
  } catch {
    win = null;
  }
  const reopen = DIPLO_IDS.war;
  const why = (params) => (!canControl ? notYours(kId) : block(kId, 'declareWar', params, 'ประกาศสงครามไม่ได้ตอนนี้'));
  const plain = why({ target: otherId });
  const gold = suggestedGold(ctx, kId, otherId);
  const demands = cmdButton(`📜 ยื่นคำขาด ทอง ${fmt(gold)}`, 'declareWar', { target: otherId, demand: { gold } }, {
    tone: 'btn-warning', reopen, why: why({ target: otherId, demand: { gold } }), title: `ถ้า ${o.name} ยอมจ่าย สงครามจบโดยไม่ต้องรบ`,
  });
  const hours = Math.round(num(ctx.balance?.diplomacy?.war?.warningHours) || 36);
  return `
    <div class="card card-row${focused ? ' is-focus' : ''}" ${kColorStyle(o.hex)}>
      <div class="card-body">
        <div class="card-title">${escapeHtml(o.color ?? '')} ${escapeHtml(o.name)} ${info.pact ? pill('ok', pactText(info.pact)) : ''} ${info.war ? pill('danger', '⚔️ มีสงครามอยู่แล้ว') : ''}</div>
        <div class="card-desc">${win != null ? `ถ้ารบตอนนี้ โอกาสชนะ ~${win}%` : ''} • กำลังรบ เรา ${fmt(militaryStrength(ctx, kId))} / เขา ${fmt(militaryStrength(ctx, otherId))}</div>
        <div class="card-meta">ประกาศแล้วรบในอีกราว ${hours} ชม.เกม — ระหว่างนี้ทั้งสองฝ่ายเตรียมตัวและขอพันธมิตรช่วยได้ | ถูกประกาศสงครามจะทำให้เขาแค้นเรา</div>
      </div>
      <div class="card-actions">
        ${demands}
        ${cmdButton('⚔️ ประกาศสงคราม', 'declareWar', { target: otherId }, { tone: 'btn-danger', reopen, why: plain, title: 'ไม่มีคำขาด — รบเมื่อหมดเวลา' })}
      </div>
    </div>`;
}

export function warModal(tab) {
  const { ctx, kId, k, canControl } = view();
  const wars = liveWarsOf(kId);
  const recent = allWars().filter((w) => !isLive(w) && warRole(w, kId)).slice(-3).reverse();
  const others = Object.keys(gameState.kingdoms).filter((id) => id !== kId);
  const focus = others.includes(tab) ? tab : null;
  if (focus) others.sort((a, b) => (a === focus ? -1 : b === focus ? 1 : 0));
  return {
    html: `<div class="diplo-tab">
      ${controlNote(kId, canControl, DIPLO_IDS.war)}
      ${sectionTitle(`สงครามที่เกี่ยวกับเรา${wars.length ? ` (${wars.length})` : ''}`)}
      ${wars.length ? `<div class="stack">${wars.map((w) => warCard(ctx, w, kId, canControl)).join('')}</div>` : emptyState('ตอนนี้ไม่มีสงคราม')}
      ${offerInbox(kId, k, canControl, DIPLO_IDS.war, { war: true, title: '🤝 พันธมิตรขอให้ช่วยรบ' })}
      ${recent.length ? `<div class="card-meta">ล่าสุด: ${recent.map((w) => escapeHtml(`${nameOf(w.attacker)} ⚔️ ${nameOf(w.defender)} — ${WAR_STATUS_LABEL[w.status] ?? w.status}`)).join(' • ')}</div>` : ''}
      ${sectionTitle('ประกาศสงคราม')}
      ${hint('สงครามต้องประกาศล่วงหน้า: เลือกยื่นคำขาด (ขอทอง — ถ้าเขาจ่ายก็จบไม่ต้องรบ) หรือประกาศเลย | พันธมิตรและสัญญาไม่รุกรานบุกกันไม่ได้')}
      ${others.length ? `<div class="stack">${others.map((id) => declareRow(ctx, kId, id, canControl, id === focus)).join('')}</div>` : emptyState('ยังไม่มีอาณาจักรอื่นในโลกนี้')}</div>`,
    after: focus ? () => document.querySelector('#genericModalBody .is-focus')?.scrollIntoView({ block: 'nearest' }) : undefined,
  };
}

// ---------------------------------------------------------------------------
// แท็บ 3: เจรจา & ข้อเสนอ — คิวข้อเสนอทุกชนิด + ข้อเสนอค้าสำเร็จรูป + ข้อเสนอการทูต
// ---------------------------------------------------------------------------
/** ข้อเสนอแลกเปลี่ยนสำเร็จรูป (อีกฝ่ายตัดสินใจเองว่าจะยอมไหม) */
const TRADE_PRESETS = [
  { give: { resource: 'wood', amount: 20 }, get: { resource: 'food', amount: 20 } },
  { give: { resource: 'food', amount: 20 }, get: { resource: 'wood', amount: 20 } },
  { give: { resource: 'stone', amount: 15 }, get: { resource: 'gold', amount: 8 } },
  { give: { resource: 'gold', amount: 10 }, get: { resource: 'stone', amount: 20 } },
  { give: { resource: 'herbs', amount: 8 }, get: { resource: 'food', amount: 15 } },
  { give: { resource: 'food', amount: 15 }, get: { resource: 'herbs', amount: 6 } },
];

export function tradeModal() {
  const { kId, k, canControl } = view();
  const others = Object.keys(gameState.kingdoms).filter((id) => id !== kId);
  const stock = (kk) => RESOURCE_KEYS.map((r) => `${resName(r)} ${Math.floor(num(kk.resources?.[r]))}`).join(' • ');
  const reopen = DIPLO_IDS.trade;
  const cards = others.map((otherId) => {
    const o = gameState.kingdoms[otherId];
    const rel = relationLabel(diplomacySys.getRelation(gameState, kId, otherId));
    const trades = TRADE_PRESETS.map((t) => {
      const lacking = num(k.resources?.[t.give.resource]) < t.give.amount;
      const why = !canControl ? notYours(kId) : lacking ? `${resName(t.give.resource)}ของเราไม่พอ` : block(kId, 'trade', { to: otherId, give: t.give, get: t.get }, 'เสนอไม่ได้ตอนนี้');
      return cmdButton(`ให้${resName(t.give.resource)} ${t.give.amount} ⇄ ขอ${resName(t.get.resource)} ${t.get.amount}`, 'trade', { to: otherId, give: t.give, get: t.get }, { reopen, why });
    }).join('');
    const pact = pactBetween(kId, otherId);
    const war = activeWarBetween(kId, otherId);
    // ข้อเสนอการทูต (คำสั่ง propose { to, type, ...terms } ของผู้ช้วย6): ชวนเป็นพันธมิตร + ขอความช่วยเหลือ (ขอของตอนลำบาก)
    const proposeBtn = (label, terms, fallback, title = '') => {
      const params = { to: otherId, ...terms };
      return cmdButton(label, 'propose', params, { reopen, why: !canControl ? notYours(kId) : block(kId, 'propose', params, fallback), title });
    };
    const diplo = [
      !pact && !war ? proposeBtn('🤝 ชวนเป็นพันธมิตร', { type: 'alliance' }, 'ชวนไม่ได้ตอนนี้', 'พันธมิตรบุกกันไม่ได้ ช่วยกันรบ ค้าขายคุ้มขึ้น') : '',
      !war ? proposeBtn(`🆘 ขอ${resName('food')} 30`, { type: 'help', resource: 'food', amount: 30 }, 'ขอความช่วยเหลือไม่ได้ตอนนี้', 'ถ้าเขาให้ เราจะมีบุญคุณกับเขา') : '',
      !war ? proposeBtn(`🆘 ขอ${resName('wood')} 30`, { type: 'help', resource: 'wood', amount: 30 }, 'ขอความช่วยเหลือไม่ได้ตอนนี้', 'ถ้าเขาให้ เราจะมีบุญคุณกับเขา') : '',
    ].filter(Boolean).join(' ');
    return `
      <div class="card" ${kColorStyle(o.hex)}>
        <div class="card-body">
          <div class="card-title">${escapeHtml(o.color ?? '')} ${escapeHtml(o.name)} ${pill(rel.tone, `${rel.label} ${rel.value}`)} ${pact ? pill('ok', pactText(pact)) : ''} ${o.ai?.enabled === false ? pill('muted', '👤 ผู้เล่นควบคุม') : ''} ${pendingToPill(kId, otherId)}</div>
          <div class="card-meta">คลังของเขา: ${escapeHtml(stock(o))}</div>
          <div class="cluster">${trades}</div>
          ${diplo ? `<div class="cluster">${diplo}</div>` : ''}
        </div>
      </div>`;
  }).join('');
  return {
    html: `<div class="diplo-tab">
      ${controlNote(kId, canControl, reopen)}
      ${offerInbox(kId, k, canControl, reopen)}
      ${sectionTitle('ยื่นข้อเสนอ')}
      ${hint(`คลังของ ${k.name}: ${stock(k)}`)}
      ${hint('เมืองที่ AI ดูแลตอบทันทีตามความต้องการและความสัมพันธ์ | เมืองที่ผู้เล่นคุม ข้อเสนอจะรอเขาตอบ ถ้าไม่ตอบทันเวลาสภาเมืองตัดสินแทน')}
      ${others.length ? `<div class="stack">${cards}</div>` : emptyState('ยังไม่มีคู่เจรจา')}</div>`,
  };
}

// ---------------------------------------------------------------------------
// แท็บ 4: ทางชนะ (§21 ④) — game/sim/systems/victory.js ของผู้ช่วย2 (events.js ผูกด้วย setVictorySource เมื่อไฟล์พร้อม)
//   victoryView(state, kId, world?) → 4 แถว { kind, icon, title, desc, ok, progress: { cur, max (0–100%), days, needDays },
//     checks: [{ label, cur, need, ok, text }], leader: { kingdomId, name, value, days } | null }
//   victoryWinner(state) → { kingdomId, name, kind, icon, title, day, text } | null
// ---------------------------------------------------------------------------
const VICTORY_ICON = { economy: '💰', culture: '🎭', peace: '🕊️', empire: '👑' };
let victorySource = { view: null, winner: null };
/** ผูกฟังก์ชันของระบบทางชนะ (ns = namespace ของ victory.js) */
export function setVictorySource(ns) {
  victorySource = { view: fn(ns, 'victoryView'), winner: fn(ns, 'victoryWinner') };
}
/** แถวทางชนะของเมือง kId (null = ระบบยังไม่พร้อม) | world = ค่าสด (ไม่ส่ง = ค่าที่ระบบเก็บไว้ล่าสุด) */
export function victoryRows(kId, world) {
  if (!victorySource.view) return null;
  try {
    const rows = victorySource.view(gameState, kId, world);
    return Array.isArray(rows) ? rows.filter((r) => r && r.kind) : null;
  } catch {
    return null;
  }
}
/** ผู้ชนะ (null = ยังไม่มี) */
export function victoryWinner() {
  const v = gameState.victory;
  if (!v || !v.kingdomId) return null;
  try {
    const w = victorySource.winner?.(gameState);
    if (w && w.kingdomId) return w;
  } catch {
    /* ใช้ข้อมูลดิบด้านล่าง */
  }
  return { kingdomId: v.kingdomId, name: nameOf(v.kingdomId), kind: v.kind, icon: VICTORY_ICON[v.kind] ?? '🏆', title: v.kind, day: v.day, text: '' };
}
/** ความคืบหน้ารวม 0..1: ทำเงื่อนไขให้ครบ = ครึ่งแรก, รักษาไว้ครบวัน = ครึ่งหลัง */
export function victoryRatio(r) {
  const p = r?.progress ?? {};
  const max = num(p.max) || 100;
  const meet = clamp(num(p.cur) / max, 0, 1);
  const need = num(p.needDays);
  const hold = need > 0 ? clamp(num(p.days) / need, 0, 1) : 0;
  return r?.ok || meet >= 1 ? 0.5 + hold / 2 : meet / 2;
}

function victoryCard(r, kId) {
  const p = r.progress ?? {};
  const lead = r.leader && typeof r.leader === 'object' ? r.leader : null;
  const leadMine = lead?.kingdomId === kId;
  const checks = (Array.isArray(r.checks) ? r.checks : []).map((c) => `<li class="${c.ok ? 'is-ok' : 'is-todo'}"><span class="quest-check-mark" aria-hidden="true">${c.ok ? '✓' : '✗'}</span><span>${escapeHtml(c.text ?? c.label ?? '')}</span></li>`).join('');
  const leadText = !lead ? 'ยังไม่มีใครเริ่มทางนี้'
    : leadMine ? `เรานำอยู่${num(lead.days) ? ` (รักษาไว้แล้ว ${num(lead.days)} วัน)` : ''}`
      : `ผู้นำ: ${lead.name ?? nameOf(lead.kingdomId)}${num(lead.days) ? ` — รักษาไว้แล้ว ${num(lead.days)} วัน` : ''}`;
  return `
    <div class="card victory-card${r.ok ? ' is-ok' : ''}">
      <div class="card-body">
        <div class="card-title">${escapeHtml(r.icon ?? VICTORY_ICON[r.kind] ?? '🏆')} ${escapeHtml(r.title ?? r.kind)} ${r.ok ? pill('ok', `เข้าเงื่อนไขแล้ว ${num(p.days)}/${num(p.needDays)} วัน`) : ''}</div>
        ${r.desc ? `<div class="card-desc">${escapeHtml(r.desc)}</div>` : ''}
        ${meter(victoryRatio(r) * 100, r.ok ? 'meter-ok' : '')}
        ${checks ? `<ul class="quest-checks">${checks}</ul>` : ''}
        <div class="card-meta${lead && !leadMine && num(lead.days) > 0 ? ' text-warn' : ''}">${escapeHtml(leadText)}</div>
      </div>
    </div>`;
}

/** แบนเนอร์ผู้ชนะ (ใช้ทั้งในแท็บและคอลัมน์ขวา) */
export function victoryBanner() {
  const w = victoryWinner();
  if (!w) return '';
  const mine = w.kingdomId === myKingdomId();
  const text = w.text || `${mine ? 'เรา' : w.name} ชนะด้วย${w.title}${w.day != null ? ` วันที่ ${w.day}` : ''}`;
  return `<div class="victory-banner${mine ? ' is-mine' : ''}">${escapeHtml(w.icon ?? '🏆')} ${escapeHtml(text)}${isOnline() ? '' : '<span>เล่นต่อได้ตามปกติ</span>'}</div>`;
}

export function victoryModal() {
  const { kId, world } = view();
  const rows = victoryRows(kId, world);
  return {
    html: `<div class="diplo-tab">
      ${victoryBanner()}
      ${hint('ชนะได้ 4 ทาง — ทำให้ครบทุกเงื่อนไขแล้วรักษาไว้ติดกันให้ครบจำนวนวัน | ทุกเมือง (รวม AI) ชนะได้ และเมืองที่ใกล้ชนะจะถูกเมืองอื่นรวมหัวสกัด')}
      ${rows ? (rows.length ? `<div class="stack">${rows.map((r) => victoryCard(r, kId)).join('')}</div>` : emptyState('ยังไม่มีข้อมูลทางชนะ')) : emptyState('ระบบทางชนะยังไม่เปิดใช้ในเวอร์ชันนี้')}</div>`,
  };
}

/** หน้าต่างของหมวดการทูต → modals.registerModal (events.js) */
export const DIPLO_MODALS = [
  [DIPLO_IDS.relations, relationsModal, '🤝 ความสัมพันธ์ & ดินแดน'],
  [DIPLO_IDS.war, warModal, '⚔️ สงคราม'],
  [DIPLO_IDS.trade, tradeModal, '⚖️ เจรจา & ข้อเสนอ'],
  [DIPLO_IDS.victory, victoryModal, '🏆 ทางชนะ'],
];
