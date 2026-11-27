// ผู้ดูแล: ผู้ช่วย3 — เนื้อหาหน้าต่างทั้งหมดที่ใช้ generic modal (#genericModal) + เปิด/ปิดหน้าต่าง
// อ่านข้อมูลจากเอนจิ้นใหม่ (query ของ grid, ฟังก์ชันข้อมูลของแต่ละระบบ, gameState) และส่งคำสั่งด้วย data-action "runCommand"
// (game/ui/commands.js → dispatchCommand) แล้วเปิดหน้าต่างซ้ำหลังผลกลับมา (data-reopen)
// 1 ผู้เล่น = 1 เมือง (§19): ดูเมืองอื่นได้ทั้งสองโหมด แต่ปุ่มสั่งการใช้ได้เฉพาะเมืองของเรา (controlBlockReason ใน game/ui/control.js)
// ข้อความทุกตัวผ่าน escapeHtml ก่อนใส่ HTML
import { BUILDABLE_TYPES, BUILDING_BLUEPRINTS, TECH_TREE, RESOURCE_KEYS, RESOURCE_LABELS, buildingLabel, buildingLevel, buildingName, maxLevel } from '@/game/config/buildings';
import { PROFESSIONS, getAgentRankTitle } from '@/game/config/professions';
import * as professionsCfg from '@/game/config/professions';
import { BALANCE } from '@/game/config/balance';
import { formatClock, seasonOf } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { LOG_LIMITS } from '@/game/core/logs';
import { isConnected, isOnline, myKingdomId } from '@/game/client/dispatch';
import { controlBlockReason } from '@/game/ui/control';
import { simulation } from '@/game/sim/Simulation';
import { canExecute } from '@/game/commands';
import { buildingCost, canAfford, formatCost, storageCap } from '@/game/sim/systems/economy';
import * as economyApi from '@/game/sim/systems/economy';
import { researchOptions } from '@/game/sim/systems/research';
import { guildInfo } from '@/game/sim/systems/guild';
import { professionSlots } from '@/game/sim/systems/professions';
import { cooldownLeft, formatWait, getRelation } from '@/game/sim/systems/diplomacy';
import { claimCost, landOffer, militaryStrength, pickClaimTiles, warOutlook } from '@/game/sim/systems/territory';
import { LABOR_FOCUS, LABOR_FOCUS_LABELS } from '@/game/sim/systems/agents';
import { PERSONALITY_INFO } from '@/game/ai/personalities';
import { evaluateProposal } from '@/game/ai/negotiation';
import { bedsOf, freeBuildSlots, hasBuilding, territoryCount } from '@/game/sim/world/grid';
import { CHART_SERIES, drawStatsChart } from '@/game/ui/stats-chart';
import { MAX_TOPIC_LENGTH } from '@/game/ui/commands';
import * as settings from '@/game/ui/settings';
import { actionAttr, changeAttr, escapeHtml, kColorStyle } from '@/game/utils/dom';

// ---------------------------------------------------------------------------
// ชิ้นส่วน HTML ที่ใช้ซ้ำ (ข้อความผ่าน escapeHtml ในตัว)
// ---------------------------------------------------------------------------
const pill = (tone, text) => `<span class="pill pill-${tone}">${escapeHtml(text)}</span>`;
const emptyState = (text) => `<p class="empty-state">${escapeHtml(text)}</p>`;
const sectionTitle = (text) => `<h4 class="section-title">${escapeHtml(text)}</h4>`;
const hint = (text) => `<p class="hint">${escapeHtml(text)}</p>`;
const clampPercent = (value) => Math.round(Math.min(100, Math.max(0, Number(value) || 0)));
const meter = (percent, variant = '') =>
  `<div class="meter"><div class="meter-fill${variant ? ` ${variant}` : ''}" style="--value:${clampPercent(percent)}%"></div></div>`;
const colorDot = (hex) => `<span class="k-dot" ${kColorStyle(hex)}></span>`;
const fmt = (n) => (Number.isFinite(n) ? (Math.round(n * 10) / 10).toLocaleString('th-TH') : '0');
/** ทศนิยม 2 ตำแหน่ง (ค่าบำรุง 0.25 ไม่ให้ปัดเป็น 0.3) */
const fmt2 = (n) => (Number.isFinite(n) ? (Math.round(n * 100) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 }) : '0');
const resName = (key) => RESOURCE_LABELS[key] ?? key;
/** ตัดอีโมจินำหน้า ("🌸 ฤดูใบไม้ผลิ" → "ฤดูใบไม้ผลิ") ใช้เมื่อชื่อต่อท้ายคำในประโยค */
const plainLabel = (text) => String(text ?? '').replace(/^[^฀-๿A-Za-z0-9]+/, '');
/** เหตุผลที่ปุ่มถูกปิดเมื่อสั่งการอาณาจักรนี้ไม่ได้ (ดูอาณาจักรอื่น หรือยังไม่ได้ต่อเซิร์ฟเวอร์) — คำศัพท์ตาม docs/ENGINE.md §16 */
const notYours = () => (offline() ? NOT_CONNECTED : controlBlockReason(gameState.activeKingdom) || 'สั่งการได้เฉพาะอาณาจักรของคุณ');

/** ปุ่มส่งคำสั่ง (ปิดเองเมื่อสั่งการเมืองนี้ไม่ได้) */
function cmdButton(label, type, params = {}, { tone = '', reopen = null, disabled = false, title = '', small = false } = {}) {
  const cls = ['btn', tone, small ? 'btn-sm' : ''].filter(Boolean).join(' ');
  const tip = title ? ` title="${escapeHtml(title)}"` : '';
  return `<button type="button" class="${cls}"${disabled ? ' disabled' : ''}${tip} ${actionAttr('runCommand', type, params)}${reopen ? ` data-reopen="${escapeHtml(reopen)}"` : ''}>${escapeHtml(label)}</button>`;
}

/** select ที่ส่งคำสั่งเมื่อเปลี่ยนค่า */
function cmdSelect(type, baseParams, key, options, current, { disabled = false, label = '', reopen = null } = {}) {
  const opts = options.map((o) => `<option value="${escapeHtml(o.value)}"${String(o.value) === String(current) ? ' selected' : ''}${o.disabled ? ' disabled' : ''}>${escapeHtml(o.label)}</option>`).join('');
  return `<select${label ? ` aria-label="${escapeHtml(label)}"` : ''}${disabled ? ' disabled' : ''} ${changeAttr('runCommandWithValue', type, baseParams, key)}${reopen ? ` data-reopen="${escapeHtml(reopen)}"` : ''}>${opts}</select>`;
}

/** ข้อมูลร่วมของทุกหน้าต่าง */
function view() {
  const ctx = simulation.context();
  const kId = gameState.activeKingdom;
  const k = gameState.kingdoms[kId];
  // ดูเมืองอื่น/ยังไม่ต่อ server/ยังไม่มีเมือง → อ่านอย่างเดียว (คำสั่งจาก UI ลงเมืองของผู้เล่นเสมอ ห้ามให้กดแล้วไปเกิดที่เมืองตัวเอง)
  const canControl = !controlBlockReason(kId);
  return { ctx, kId, k, canControl, world: ctx.world };
}

/** ออนไลน์แต่ยังไม่ได้ต่อเซิร์ฟเวอร์ (กำลังเชื่อมต่อ/ต่อใหม่/ยังไม่ล็อกอิน) */
const offline = () => isOnline() && !isConnected();
const NOT_CONNECTED = 'ยังไม่ได้เชื่อมต่อโลกออนไลน์ สั่งการไม่ได้ชั่วคราว';

const controlNote = (canControl) => {
  if (canControl) return '';
  if (offline()) return `<p class="hint text-warn">⏳ ${escapeHtml(NOT_CONNECTED)}</p>`;
  // ปุ่มกลับเมืองของผู้เล่น (action รวมของผู้ช่วย1 ใน hud.js) แล้วเปิดหน้าต่างเดิมซ้ำ
  const back = myKingdomId() && gameState.activeKingdom !== myKingdomId()
    ? ` <button type="button" class="btn btn-sm btn-primary" ${actionAttr('returnToMyKingdom')}${renderingId ? ` data-reopen="${escapeHtml(renderingId)}"` : ''}>👑 กลับเมืองของฉัน</button>`
    : '';
  return `<p class="hint text-warn">👁️ ${escapeHtml(notYours())}${back}</p>`;
};
/**
 * แถบแท็บในหน้าต่าง: สลับด้วย openModal('<modalId>:<key>') (actions.js เรียก openModal ด้วย id เต็ม ไม่ต้องลงทะเบียน action ใหม่)
 * @param {[string, string][]} tabs [key, ป้าย]
 */
function tabBar(modalId, tabs, active, label) {
  const btn = ([key, text]) => `<button type="button" class="btn btn-sm ${key === active ? 'btn-primary' : 'btn-ghost'}" role="tab" aria-selected="${key === active}" ${actionAttr('openModal', `${modalId}:${key}`)}>${escapeHtml(text)}</button>`;
  return `<div class="segmented" role="tablist" aria-label="${escapeHtml(label)}">${tabs.map(btn).join('')}</div>`;
}
/** แท็บที่ใช้จริง: ค่าที่ขอถ้ามีในรายการ ไม่งั้นค่าเริ่มต้น */
const pickTab = (requested, keys, fallback) => (keys.includes(requested) ? requested : fallback);
const people = (world, kId) => (world?.agents ?? []).filter((a) => a.kingdom === kId);
const adultAge = () => BALANCE.society.age.adultAge;

// ---------------------------------------------------------------------------
// หน้าต่างแต่ละแบบ: คืน HTML ของ body (และ afterRender ถ้าต้องวาดเพิ่ม)
// ---------------------------------------------------------------------------
const TITLES = {
  graphModal: '📊 กราฟสถิติย้อนหลัง',
  aiChatModal: '💬 ห้องสนทนาสภา AI',
  guildModal: '⚔️ กิลด์นักผจญภัย & คริสตัล',
  schoolModal: '🏫 โรงเรียน & สายอาชีพ',
  shopModal: '🏠 บ้าน อาคาร & นโยบายเมือง',
  diplomacyModal: '🤝 การทูต ดินแดน & สงคราม',
  negotiateModal: '⚖️ เจรจาแลกเปลี่ยนทรัพยากร',
  eventsModal: '📜 บันทึกเหตุการณ์ในโลก',
  aiLogsModal: '🧠 บันทึกการคิดของ AI',
  techModal: '🔬 ผังวิจัยเทคโนโลยี',
  helpModal: '❓ วิธีเล่น',
};

function graphModal() {
  const { kId, k } = view();
  const legend = (axis) => CHART_SERIES.filter((s) => s.axis === axis)
    .map((s) => `<span class="pill pill-muted">${colorDot(s.color)} ${escapeHtml(s.label)}</span>`).join(' ');
  return {
    html: `
      <div class="card"><canvas id="statsChartCanvas" width="590" height="260" aria-label="กราฟสถิติของ ${escapeHtml(k.name)}"></canvas></div>
      <div class="cluster"><span class="hint">แกนซ้าย (เส้นทึบ):</span> ${legend('left')}</div>
      <div class="cluster"><span class="hint">แกนขวา (เส้นประ):</span> ${legend('right')}</div>
      ${hint(`ข้อมูลรายวันของ ${k.name} (เก็บตอนเที่ยงคืนของทุกวัน)`)}`,
    after: () => drawStatsChart(kId),
  };
}

function relationView(rel) {
  // ปัดก่อนคิดป้าย: 9.5 แสดงเป็น 10 ต้องได้ป้าย "เป็นมิตร" ไม่ใช่ "เฉยๆ"
  const v = Math.round(Number(rel) || 0);
  const status = v >= 50 ? { label: 'พันธมิตรแน่นแฟ้น', tone: 'ok', variant: 'meter-ok' }
    : v >= 10 ? { label: 'เป็นมิตร', tone: 'info', variant: '' }
      : v >= -20 ? { label: 'เฉยๆ', tone: 'muted', variant: '' }
        : v >= -60 ? { label: 'ตึงเครียด', tone: 'warn', variant: 'meter-danger' }
          : { label: 'ศัตรู', tone: 'danger', variant: 'meter-danger' };
  return { ...status, value: v, percent: (v + 100) / 2 };
}

const NO_LAND_TO_BUY = 'ไม่มีที่ดินติดชายแดนที่ซื้อได้';

/**
 * เหตุผลที่กดคำสั่งนี้ไม่ได้ ('' = กดได้) จาก canExecute (dryRun ของคำสั่งจริง: ไม่แก้ state ไม่สุ่ม)
 * ออนไลน์รันบนสำเนาโลกในเครื่อง ใช้บอกล่วงหน้า เซิร์ฟเวอร์ตรวจซ้ำอีกครั้งเสมอ
 * ข้อควรระวัง: buyLand/conquer สแกนกริดทั้งแผนที่ต่อปุ่ม — ตอนนี้หน้าต่างวาดใหม่เฉพาะตอนเปิด/เปลี่ยนแท็บ/โหลดโลก
 * ถ้าวันหลังจะรีเฟรชหน้าต่างการทูตตาม tick ต้อง throttle
 */
function commandBlock(kId, type, params, fallback) {
  const r = canExecute(kId, type, params);
  return r?.ok ? '' : r?.reason || fallback;
}

// ---------------------------------------------------------------------------
// คิวข้อเสนอ (docs/ENGINE.md §17, ผู้ช้วย6): kingdom.diplo.inbox = [{ id, type: 'trade'|'land', from, terms, createdAt, expiresAt }]
// terms = proposal เดียวกับที่ส่งให้ evaluateProposal: trade { give, get } (มุมผู้เสนอ) | land { tiles, price } (ผู้เสนอขอซื้อ)
// อ่านแบบไม่พังถ้ายังไม่มีฟิลด์ | ปุ่มใช้ canExecute('respondOffer') ทำ disabled + เหตุผล
// ---------------------------------------------------------------------------
const inboxOf = (k) => (Array.isArray(k?.diplo?.inbox) ? k.diplo.inbox.filter((o) => o && o.id && o.from) : []);
const offerTerms = (o) => (o.terms && typeof o.terms === 'object' ? o.terms : o);
const timeLeftText = (o) => {
  const left = (Number(o.expiresAt) || 0) - (Number(gameState.minutes) || 0);
  return Number.isFinite(left) && left > 0 ? formatWait(left) : 'กำลังตัดสิน';
};
const bundleText = (b) => (b && b.resource ? `${resName(b.resource)} ${fmt(Number(b.amount) || 0)}` : '–');

/** ข้อความข้อเสนอจากมุมผู้รับ */
function offerText(o) {
  const t = offerTerms(o);
  const from = gameState.kingdoms[o.from]?.name ?? o.from;
  if (o.type === 'trade') return `[${from}] ให้${bundleText(t.give)} แลกกับ${bundleText(t.get)} ของเรา`;
  if (o.type === 'land') return `[${from}] ขอซื้อที่ดินชายแดนของเรา ${fmt(Number(t.tiles) || 0)} ช่อง ราคา ทอง ${fmt(Number(t.price) || 0)}`;
  return `[${from}] ส่งข้อเสนอ`;
}

/** ถ้าไม่ตอบ สภาเมืองจะตัดสินอย่างไร (evaluateProposal ของผู้ช้วย6: อ่านอย่างเดียว) | คำนวณไม่ได้ = ไม่แสดง */
function councilAdvice(kId, o) {
  try {
    const t = offerTerms(o);
    const v = evaluateProposal(simulation.context(), kId, { type: o.type, from: o.from, give: t.give, get: t.get, tiles: t.tiles, price: t.price });
    if (!v || typeof v.accept !== 'boolean') return '';
    // ประเมิน ณ ตอนวาด — ตอนหมดเวลาสภาเมืองตัดสินใหม่กับ state ตอนนั้น (คลัง/ความสัมพันธ์อาจเปลี่ยน)
    const now = ' (ประเมินจากสถานการณ์ตอนนี้)';
    return v.accept ? `ถ้าไม่ตอบ สภาเมืองน่าจะรับข้อเสนอนี้${now}` : `ถ้าไม่ตอบ สภาเมืองน่าจะปฏิเสธ${v.reason ? ` เพราะ${v.reason}` : ''}${now}`;
  } catch {
    return '';
  }
}

/** ส่วน "ข้อเสนอที่รอตอบ" ของอาณาจักรที่ดูอยู่ (ไม่มีข้อเสนอ = ไม่แสดง) | ดูเมืองอื่นตอนออนไลน์ = แสดงอย่างเดียว ไม่มีปุ่ม */
function offerInbox(kId, k, canControl, reopenId) {
  const inbox = [...inboxOf(k)].sort((a, b) => (Number(a.expiresAt) || 0) - (Number(b.expiresAt) || 0));
  if (!inbox.length) return '';
  const rows = inbox.map((o) => {
    const from = gameState.kingdoms[o.from];
    const actions = canControl ? ['accept', 'reject'].map((which) => {
      const params = { offerId: o.id, accept: which === 'accept' };
      const block = commandBlock(kId, 'respondOffer', params, which === 'accept' ? 'รับข้อเสนอนี้ไม่ได้ตอนนี้' : 'ปฏิเสธข้อเสนอนี้ไม่ได้ตอนนี้');
      return cmdButton(which === 'accept' ? '✅ รับ' : '✖ ปฏิเสธ', 'respondOffer', params, { small: true, tone: which === 'accept' ? 'btn-primary' : 'btn-ghost', reopen: reopenId, disabled: Boolean(block), title: block });
    }).join(' ') : '';
    const advice = councilAdvice(kId, o);
    return `
      <div class="card card-row"${from ? ` ${kColorStyle(from.hex)}` : ''}>
        <div class="card-body">
          <div class="card-title">${o.type === 'land' ? '📜 ขอซื้อที่ดิน' : '⚖️ ข้อเสนอแลกเปลี่ยน'} ${pill('warn', `สภาเมืองตัดสินแทน${timeLeftText(o)}`)}</div>
          <div class="card-desc">${escapeHtml(offerText(o))}</div>
          ${advice ? `<div class="card-meta">${escapeHtml(advice)}</div>` : ''}
        </div>
        ${actions ? `<div class="card-actions">${actions}</div>` : ''}
      </div>`;
  }).join('');
  return `
      ${sectionTitle(canControl ? `📨 ข้อเสนอที่รอคุณตอบ (${inbox.length})` : `📨 ข้อเสนอที่รอ ${k.name} ตอบ (${inbox.length})`)}
      ${hint(canControl ? 'ตอบก่อนหมดเวลา ไม่งั้นสภาเมืองจะตัดสินแทน — ตอนกดรับจะตรวจอีกครั้งว่าทั้งสองฝ่ายยังทำได้' : 'เจ้าของอาณาจักรนี้เป็นผู้ตอบ')}
      <div class="stack">${rows}</div>`;
}

/** ป้าย "รอ [ชื่อ] ตอบ" บนการ์ดของอาณาจักร other เมื่อมีข้อเสนอจากเรา (kId) ค้างอยู่ในคิวของเขา */
function pendingToPill(kId, otherId) {
  const other = gameState.kingdoms[otherId];
  const mine = inboxOf(other).filter((o) => o.from === kId);
  if (!mine.length) return '';
  const soonest = mine.reduce((a, b) => ((Number(a.expiresAt) || 0) <= (Number(b.expiresAt) || 0) ? a : b));
  return pill('info', `📨 รอ ${other.name} ตอบ${mine.length > 1 ? ` ${mine.length} รายการ` : ''} (${timeLeftText(soonest)})`);
}

function diplomacyModal() {
  const { ctx, kId, k, canControl, world } = view();
  const C = BALANCE.diplomacy.claim;
  const claimTiles = pickClaimTiles(ctx, kId, C.tilesPerClaim).length;
  const claimPrice = claimTiles ? claimCost(ctx, kId, claimTiles) : null;
  const warWait = cooldownLeft(ctx, kId, 'war');
  const claimBlock = !canControl ? notYours() : commandBlock(kId, 'claimLand', {}, 'ไม่มีที่ว่างติดเขตแล้ว');
  const others = Object.keys(gameState.kingdoms).filter((id) => id !== kId);

  const cards = others.map((otherId) => {
    const o = gameState.kingdoms[otherId];
    const rel = relationView(getRelation(gameState, kId, otherId));
    const offer = landOffer(ctx, kId, otherId);
    const truce = cooldownLeft(ctx, kId, 'truce', otherId);
    const war = warOutlook(ctx, kId, otherId);
    const landBlock = !canControl ? notYours() : commandBlock(kId, 'buyLand', { from: otherId }, NO_LAND_TO_BUY);
    // บุก: เหตุผลจากคำสั่งจริง (เช่น เขตยังไม่ติดกัน) | โอกาสชนะแสดงเมื่อบุกได้ หรือติดแค่ช่วงพักฟื้น/พักรบ
    const warReason = commandBlock(kId, 'conquer', { target: otherId }, 'บุกไม่ได้ตอนนี้');
    const warBlock = !canControl ? notYours() : warReason;
    const warPossible = !warReason || warWait > 0 || truce > 0;
    const winPct = Math.round(war.winChance * 100);
    const gift = (resource, amount) => {
      const block = !canControl ? notYours() : commandBlock(kId, 'gift', { to: otherId, resource, amount }, `${resName(resource)}ไม่พอ`);
      return cmdButton(`🎁 ส่ง${resName(resource)} ${amount}`, 'gift', { to: otherId, resource, amount }, { small: true, reopen: 'diplomacyModal', disabled: Boolean(block), title: block });
    };
    return `
      <div class="card card-row" ${kColorStyle(o.hex)}>
        <div class="card-body">
          <div class="card-title">${escapeHtml(o.color)} ${escapeHtml(o.name)} ${pill(rel.tone, rel.label)} ${pendingToPill(kId, otherId)}</div>
          <div class="card-desc">${escapeHtml(PERSONALITY_INFO[o.personality]?.label ?? o.regime ?? '')} • พื้นที่ ${territoryCount(world, otherId)} ช่อง • ประชากร ${o.pop} • กำลังรบ ${fmt(militaryStrength(ctx, otherId))}</div>
          ${meter(rel.percent, rel.variant)}
          <div class="card-meta">ความสัมพันธ์ ${rel.value} • ${offer.error ? NO_LAND_TO_BUY : `ซื้อที่ดินได้ ${offer.tiles.length} ช่อง ราคา ${offer.price} ทอง`} • ${warPossible ? `ถ้าบุก: โอกาสชนะ ~${winPct}% ใช้อาหาร ${war.foodCost}` : `บุกไม่ได้: ${escapeHtml(warReason)}`}</div>
        </div>
        <div class="card-actions">
          ${gift('food', 20)}
          ${gift('gold', 10)}
          ${cmdButton(offer.error ? '📜 ซื้อที่ดิน' : `📜 ซื้อที่ดิน ${offer.tiles.length} ช่อง (${offer.price} ทอง)`, 'buyLand', { from: otherId }, { tone: 'btn-primary', reopen: 'diplomacyModal', disabled: Boolean(landBlock), title: landBlock })}
          ${cmdButton(`⚔️ บุกยึดดินแดน${warPossible ? ` (~${winPct}%)` : ''}`, 'conquer', { target: otherId }, { tone: 'btn-danger', reopen: 'diplomacyModal', disabled: Boolean(warBlock), title: warBlock || 'อาจแพ้ได้ และความสัมพันธ์จะลดลงมาก' })}
        </div>
      </div>`;
  }).join('');

  return {
    html: `
      ${controlNote(canControl)}
      ${offerInbox(kId, k, canControl, 'diplomacyModal')}
      <div class="card card-row" ${kColorStyle(k.hex)}>
        <div class="card-body">
          <div class="card-title">ดินแดนของ ${escapeHtml(k.name)}</div>
          <div class="cluster">
            ${pill('info', `${territoryCount(world, kId)} ช่อง`)}
            ${pill('muted', `ที่ว่างสร้างอาคาร ${freeBuildSlots(world, kId)} ช่อง`)}
            ${pill('muted', `กำลังรบ ${fmt(militaryStrength(ctx, kId))}`)}
            ${k.society?.needsLand ? pill('warn', 'ที่ดินไม่พอสร้างอาคาร') : ''}
          </div>
          <div class="card-desc">ผนวกที่ว่างไร้เจ้าของที่ติดเขตเรา: ${claimTiles ? `ได้ ${claimTiles} ช่อง ราคา ${formatCost(claimPrice)}` : 'ไม่มีที่ว่างติดเขตแล้ว'}</div>
        </div>
        <div class="card-actions">
          ${cmdButton(`🚩 ผนวกที่ว่าง${claimTiles ? ` ${claimTiles} ช่อง` : ''}`, 'claimLand', {}, { tone: 'btn-primary', reopen: 'diplomacyModal', disabled: Boolean(claimBlock), title: claimBlock })}
        </div>
      </div>
      ${sectionTitle('ความสัมพันธ์กับอาณาจักรอื่น')}
      ${others.length ? `<div class="stack">${cards}</div>` : emptyState('ยังไม่มีอาณาจักรอื่นในโลกนี้')}`,
  };
}

/** ข้อเสนอแลกเปลี่ยนสำเร็จรูป (อีกฝ่ายตัดสินใจเองว่าจะยอมไหม) */
const TRADE_PRESETS = [
  { give: { resource: 'wood', amount: 20 }, get: { resource: 'food', amount: 20 } },
  { give: { resource: 'food', amount: 20 }, get: { resource: 'wood', amount: 20 } },
  { give: { resource: 'stone', amount: 15 }, get: { resource: 'gold', amount: 8 } },
  { give: { resource: 'gold', amount: 10 }, get: { resource: 'stone', amount: 20 } },
  { give: { resource: 'herbs', amount: 8 }, get: { resource: 'food', amount: 15 } },
  { give: { resource: 'food', amount: 15 }, get: { resource: 'herbs', amount: 6 } },
];

function negotiateModal() {
  const { kId, k, canControl } = view();
  const others = Object.keys(gameState.kingdoms).filter((id) => id !== kId);
  const stock = (kk) => RESOURCE_KEYS.map((r) => `${resName(r)} ${Math.floor(kk.resources?.[r] ?? 0)}`).join(' • ');
  const cards = others.map((otherId) => {
    const o = gameState.kingdoms[otherId];
    const rel = relationView(getRelation(gameState, kId, otherId));
    const buttons = TRADE_PRESETS.map((t) => {
      const lacking = (k.resources?.[t.give.resource] ?? 0) < t.give.amount;
      const block = !canControl ? notYours() : lacking ? `${resName(t.give.resource)}ของเราไม่พอ` : '';
      return cmdButton(`ให้${resName(t.give.resource)} ${t.give.amount} ⇄ ขอ${resName(t.get.resource)} ${t.get.amount}`, 'trade', { to: otherId, give: t.give, get: t.get }, { small: true, reopen: 'negotiateModal', disabled: Boolean(block), title: block });
    }).join('');
    return `
      <div class="card" ${kColorStyle(o.hex)}>
        <div class="card-body">
          <div class="card-title">${escapeHtml(o.color)} ${escapeHtml(o.name)} ${pill(rel.tone, `${rel.label} (${rel.value})`)} ${o.ai?.enabled === false ? pill('muted', '👤 ผู้เล่นควบคุม') : ''} ${pendingToPill(kId, otherId)}</div>
          <div class="card-meta">คลังของเขา: ${escapeHtml(stock(o))}</div>
          <div class="cluster">${buttons}</div>
        </div>
      </div>`;
  }).join('');
  return {
    html: `
      ${controlNote(canControl)}
      ${offerInbox(kId, k, canControl, 'negotiateModal')}
      ${hint(`คลังของ ${k.name}: ${stock(k)}`)}
      ${hint('อาณาจักรที่ AI ดูแลจะยอมหรือปฏิเสธทันทีตามความต้องการและความสัมพันธ์ | อาณาจักรที่ผู้เล่นควบคุม ข้อเสนอจะรอเขาตอบ ถ้าไม่ตอบทันเวลาสภาเมืองตัดสินแทน')}
      ${others.length ? `<div class="stack">${cards}</div>` : emptyState('ยังไม่มีคู่เจรจา')}`,
  };
}

/** ค่าจ้างมืออาชีพเมื่อคืน (econ.wages ของผู้ช้วย5) — จ่ายไม่ครบ = โบนัสอาชีพลดตามสัดส่วน */
function wageSummary(k) {
  const w = k.econ?.wages;
  if (!w || !(w.workers > 0)) return '';
  const paidAll = !(w.ratio < 0.999);
  const pct = Math.round(Math.min(1, Math.max(0, Number(w.ratio) || 0)) * 100);
  return `<div class="cluster">${pill(paidAll ? 'ok' : 'warn', `ค่าจ้างเมื่อคืน ทอง ${fmt(w.paid)}/${fmt(w.due)} (${w.workers} คน)`)}</div>${paidAll ? '' : `<p class="hint text-warn">จ่ายได้ ${pct}% — โบนัสอาชีพลดเหลือ ${pct}% จนกว่าจะจ่ายครบ (ค้าง ${w.unpaidDays ?? 1} วัน)</p>`}`;
}

/** ไอคอนของสายอาชีพ (config ไม่มีไอคอน) */
const PROF_ICON = { fisherman: '🎣', herbalist: '🌿', chef: '🍳', builder_eng: '🛠️', doctor: '🩺', police: '👮', barista: '☕', office: '📊' };

/** ป้ายอาชีพ+ยศ ตามที่ผู้ช้วย5/ผู้ช่วย2 ตกลง (professionLabel ใน config ถ้ามี — อ่านแบบ dynamic ไม่พังถ้ายังไม่ export) */
const profLabel = (p, rank) => professionsCfg['professionLabel']?.(p.id, rank) ?? p.ranks?.[rank - 1] ?? p.title;

/** ลำดับขั้น "ฝึกหัด → ชำนาญการ → ปรมาจารย์" (rankLabel ของผู้ช้วย5 ถ้ามี) */
const RANK_LINE = () => [1, 2, 3].map((r) => professionsCfg['rankLabel']?.(r) ?? `Lv.${r}`).join(' → ');

/** ผลต่อขั้นแบบสั้นจาก bonusDesc ("ต่อขั้น: A, B (Lv.2 …) • ค่าจ้าง …" → "A · B") */
function profEffectLine(p) {
  // ตัด "ต่อขั้น: " นำหน้า และวงเล็บ/ค่าจ้างท้ายประโยคออก (ไม่ผูกกับข้อความในวงเล็บ เผื่อ config เปลี่ยนคำ)
  const desc = String(p.bonusDesc ?? p.note ?? '').replace(/^ต่อขั้น:\s*/, '');
  const cut = desc.search(/ \(| • /);
  return (cut > 0 ? desc.slice(0, cut) : desc).split(', ').join(' · ');
}

/**
 * โรงเรียน & อาชีพ | tab = กลุ่มรายชื่อ todo (ยังไม่มีอาชีพ) / pro / kids / all
 * การ์ดอาชีพ: ไอคอน + ชื่อสาย + ที่นั่งว่างหรืออาคารที่ต้องมี | ผล 1 บรรทัด | ลำดับขั้น (rankLabel) + ปุ่ม "ฝึก 1 คน" (ชาวบ้านว่างคนแรก) | คำอธิบายเต็มพับไว้
 */
function schoolModal(tab) {
  const { ctx, kId, k, canControl, world } = view();
  const hasSchool = hasBuilding(world, kId, 'school');
  const schoolCost = buildingCost(ctx, kId, 'school');
  const schoolBlock = hasSchool ? '' : !canControl ? notYours() : commandBlock(kId, 'build', { buildingType: 'school' }, 'สร้างโรงเรียนไม่ได้ตอนนี้');
  const citizens = people(world, kId);
  const profs = Object.values(PROFESSIONS).filter((p) => p.id !== 'villager');
  const trainCost = BALANCE.economy?.professions?.trainingCost ?? {};
  const wage = BALANCE.economy?.professions?.wagePerRank;

  // แท็บ: ผู้ใหญ่ที่ยังไม่มีอาชีพ (ที่ต้องจัดการ) / มีอาชีพแล้ว / เด็ก / ทั้งหมด — เมืองใหญ่จะได้ไม่ต้องเลื่อนหา 100+ คน
  const isChild = (a) => (a.age ?? 0) < adultAge();
  const hasProf = (a) => a.profession && a.profession !== 'villager';
  const groups = {
    todo: citizens.filter((a) => !isChild(a) && !hasProf(a)),
    pro: citizens.filter((a) => hasProf(a)),
    kids: citizens.filter((a) => isChild(a) && !hasProf(a)),
    all: citizens,
  };
  const active = pickTab(tab, Object.keys(groups), groups.todo.length ? 'todo' : groups.pro.length ? 'pro' : 'all');
  const reopenId = `schoolModal:${active}`;
  // ชาวบ้านว่างที่ฝึกได้ (ปุ่ม "ฝึก 1 คน" เลือกคนแรกตาม id — คนที่อยู่กิลด์ฝึกไม่ได้)
  const trainee = groups.todo.find((a) => !a.inGuild) ?? null;

  // ที่นั่งต่ออาชีพคิดครั้งเดียว (เดิมคิดใหม่ทุกคน × ทุกอาชีพ = ช้าเมื่อเมืองใหญ่ 100+ คน)
  const slotInfo = new Map(profs.map((p) => [p.id, { slots: professionSlots(ctx, kId, p.id), hasReq: !p.reqBuilding || hasBuilding(world, kId, p.reqBuilding) }]));
  const profCards = profs.map((p) => {
    const { slots, hasReq } = slotInfo.get(p.id);
    const free = Math.max(0, slots.max - slots.used);
    const params = trainee ? { agentId: trainee.id, profession: p.id } : null;
    const block = !canControl ? notYours()
      : !hasSchool ? 'ต้องสร้างโรงเรียนก่อนจึงฝึกอาชีพได้'
        : !trainee ? 'ไม่มีชาวบ้านว่างให้ฝึก (ผู้ใหญ่ที่ยังไม่มีอาชีพ)'
          : commandBlock(kId, 'assignProfession', params, 'ฝึกอาชีพนี้ไม่ได้ตอนนี้');
    const status = !hasReq ? pill('muted', `ต้องมี${buildingName(p.reqBuilding)}`) : pill(free > 0 ? 'ok' : 'warn', `ว่าง ${free}/${slots.max}`);
    const tip = block || `ฝึก ${trainee?.name ?? ''} เป็น${profLabel(p, 1)}`;
    const train = cmdButton('🎓 ฝึก 1 คน', 'assignProfession', params ?? {}, { small: true, tone: 'btn-primary', reopen: reopenId, disabled: Boolean(block), title: tip });
    return {
      ok: !block,
      html: `
      <div class="card build-card${block ? ' is-locked' : ''}">
        <div class="build-card-head"><span class="build-icon">${PROF_ICON[p.id] ?? '🎓'}</span><strong class="card-title">${escapeHtml(p.title)}</strong> ${status}</div>
        <p class="build-card-effect">ขั้นละ ${escapeHtml(profEffectLine(p))}</p>
        <div class="build-card-foot">
          <span class="card-meta">ขั้น: ${escapeHtml(RANK_LINE())}</span>
          <span class="card-actions">${costChips(k, trainCost)}${train}</span>
        </div>
        ${moreBox(`<div class="card-desc">${escapeHtml(p.bonusDesc ?? '')}</div>`)}
      </div>`,
    };
  });
  // ฝึกได้ตอนนี้ขึ้นก่อน
  const sortedProfs = [...profCards.filter((c) => c.ok), ...profCards.filter((c) => !c.ok)].map((c) => c.html).join('');

  const rows = groups[active].map((a) => {
    const child = isChild(a);
    const options = [{ value: 'villager', label: 'ชาวบ้านทั่วไป' }, ...profs.map((p) => {
      const { slots, hasReq } = slotInfo.get(p.id);
      // ที่นั่งไม่นับตัวเอง (คนที่อยู่อาชีพนี้แล้ว = used - 1)
      const full = (a.profession === p.id ? slots.used - 1 : slots.used) >= slots.max;
      return { value: p.id, label: `${p.title}${!hasReq ? ` (ต้องมี${buildingName(p.reqBuilding)})` : full ? ' (เต็ม)' : ''}`, disabled: a.profession !== p.id && (!hasReq || full) };
    })];
    const disabled = !canControl || !hasSchool || child;
    const progress = hasProf(a) ? ` • เลื่อนขั้น ${clampPercent(a.achProgress)}%` : '';
    return `
      <div class="card card-row">
        <div class="card-body">
          <div class="card-title">${escapeHtml(a.name)} ${a.isSick ? pill('warn', 'ป่วย') : ''} ${child ? pill('muted', 'เด็ก') : ''} ${a.inGuild ? pill('info', 'กิลด์') : ''}</div>
          <div class="card-meta"><span class="text-gold">${escapeHtml(getAgentRankTitle(a))}</span> • อายุ ${Math.floor(a.age ?? 0)} ปี${progress}</div>
        </div>
        <div class="card-actions">
          ${cmdSelect('assignProfession', { agentId: a.id }, 'profession', options, a.profession ?? 'villager', { disabled, label: `สายอาชีพของ ${a.name}`, reopen: reopenId })}
        </div>
      </div>`;
  }).join('');

  const schoolLine = hasSchool
    ? pill('ok', 'เปิดสอนแล้ว')
    : `${costChips(k, schoolCost)}${cmdButton('🏫 สร้างโรงเรียน', 'build', { buildingType: 'school' }, { small: true, tone: 'btn-primary', reopen: reopenId, disabled: Boolean(schoolBlock), title: schoolBlock || 'ต้องมีโรงเรียนก่อนจึงฝึกอาชีพได้' })}`;
  return {
    html: `
      ${controlNote(canControl)}
      <div class="card build-card">
        <div class="build-card-head"><span class="build-icon">🏫</span><strong class="card-title">โรงเรียนฝึกอาชีพ</strong></div>
        <p class="build-card-effect">ฝึกชาวบ้านเป็นมืออาชีพ ได้โบนัสตามสาย • ค่าฝึก ${escapeHtml(formatCost(trainCost))}/คน${Number.isFinite(wage) ? ` • ค่าจ้าง ทอง ${fmt2(wage)}/วัน ต่อขั้น` : ''}</p>
        <div class="build-card-foot"><span class="card-meta">${hasSchool ? 'เลือกอาชีพได้จากการ์ดด้านล่าง หรือรายชื่อชาวเมือง' : 'ยังไม่มีโรงเรียน'}</span><span class="card-actions">${schoolLine}</span></div>
        ${wageSummary(k)}
        ${moreBox(hint(`ต้องมีโรงเรียนก่อนจึงเลือกสายอาชีพได้ และส่วนใหญ่ต้องมีอาคารประจำอาชีพนั้น (ที่นั่งตามจำนวนอาคาร) ${PROFESSIONS.office?.title ?? 'สายการคลัง'}ใช้ศาลากลางจึงฝึกได้ทันที | มืออาชีพเลื่อนขั้นเองเมื่อทำงาน (${RANK_LINE()} ผลคูณตามขั้น) | เด็กและสมาชิกกิลด์ฝึกอาชีพไม่ได้`))}
      </div>
      ${sectionTitle('🎓 สายอาชีพ')}
      <div class="build-grid">${sortedProfs}</div>
      ${sectionTitle(`ชาวเมือง (${citizens.length} คน)`)}
      ${tabBar('schoolModal', [['todo', `ยังไม่มีอาชีพ (${groups.todo.length})`], ['pro', `มีอาชีพแล้ว (${groups.pro.length})`], ['kids', `เด็ก (${groups.kids.length})`], ['all', `ทั้งหมด (${citizens.length})`]], active, 'กรองรายชื่อชาวเมือง')}
      ${rows ? `<div class="stack">${rows}</div>` : emptyState(citizens.length ? 'ไม่มีชาวเมืองในกลุ่มนี้' : 'ยังไม่มีชาวเมือง')}`,
  };
}

function guildModal(tab) {
  const { ctx, kId, k, canControl, world } = view();
  const info = guildInfo(ctx, kId);
  const hallCost = buildingCost(ctx, kId, 'guild_hall');
  const hallBlock = info.hasHall ? '' : !canControl ? notYours() : commandBlock(kId, 'build', { buildingType: 'guild_hall' }, 'สร้างอาคารกิลด์ไม่ได้ตอนนี้');
  const ex = BALANCE.guild.exchange;
  const citizens = people(world, kId).filter((a) => (a.age ?? 0) >= adultAge());
  const crystalBtn = (tier, icon, label) => {
    const lack = (info.crystals[tier] ?? 0) < ex[tier].need;
    const block = !canControl ? notYours() : lack ? `ต้องมีคริสตัล${label} ${ex[tier].need} ชิ้น` : '';
    const gives = ex[tier].promote ? 'เลื่อนขั้นอาชีพ 1 คน' : formatCost(ex[tier].gives);
    return cmdButton(`${icon} หลอมคริสตัล${label} ${ex[tier].need} ➔ ${gives}`, 'exchangeCrystal', { tier }, { small: true, reopen: reopenId, disabled: Boolean(block), title: block });
  };
  const full = info.members >= info.maxMembers;
  // แท็บ: สมาชิกกิลด์ / ผู้ใหญ่ที่ยังไม่อยู่กิลด์ (รับเข้าได้) — ค่าเริ่มต้นเป็นรายชื่อรับสมัครเมื่อยังรับคนได้
  const groups = { members: citizens.filter((a) => a.inGuild), recruit: citizens.filter((a) => !a.inGuild) };
  const active = pickTab(tab, Object.keys(groups), info.hasHall && !full && groups.recruit.length ? 'recruit' : 'members');
  const reopenId = `guildModal:${active}`;
  const rows = groups[active].map((a) => `
    <div class="card card-row">
      <div class="card-body">
        <div class="card-title">${escapeHtml(a.name)} ${a.inGuild ? pill('ok', '⚔️ นักผจญภัย') : ''} ${a.isSick ? pill('warn', 'ป่วย') : ''}</div>
        <div class="card-meta">${escapeHtml(getAgentRankTitle(a))}${Number.isFinite(a.health) ? ` • สุขภาพ ${Math.round(a.health)}%` : ''}</div>
        ${Number.isFinite(a.health) && a.health < 100 ? meter(a.health, a.health < 40 ? 'meter-danger' : 'meter-warn') : ''}
      </div>
      <div class="card-actions">
        ${a.inGuild ? '<span class="text-ok">ประจำการกิลด์</span>'
          : cmdButton('รับเข้ากิลด์', 'recruitGuild', { agentId: a.id }, { small: true, tone: 'btn-primary', reopen: reopenId, disabled: !canControl || !info.hasHall || full, title: !canControl ? notYours() : !info.hasHall ? 'ต้องสร้างอาคารกิลด์ก่อน' : full ? 'กิลด์เต็มแล้ว' : '' })}
      </div>
    </div>`).join('');
  const expText = info.nextLevelExp != null ? `${info.exp}/${info.nextLevelExp}` : `${info.exp} (สูงสุด)`;
  return {
    html: `
      ${controlNote(canControl)}
      <div class="card card-row">
        <div class="card-body">
          <div class="card-title">⚔️ กิลด์นักผจญภัยแห่ง ${escapeHtml(k.name)} ${pill('info', `Lv.${info.level}`)}</div>
          <div class="cluster">
            ${info.hasHall ? pill('ok', 'เปิดทำการ') : pill('danger', 'ยังไม่มีอาคารกิลด์')}
            ${pill('muted', `สมาชิก ${info.members}/${info.maxMembers}`)}
            ${pill('muted', `พลังโจมตี ${fmt(info.attack)}`)}
            ${pill('muted', `รัศมีล่า ${fmt(info.huntRadius)} ช่อง`)}
          </div>
          <div class="card-desc">ค่าประสบการณ์ ${escapeHtml(expText)} • สมาชิกกิลด์ออกล่ามอนสเตอร์และเก็บคริสตัล คนทั่วไปไม่ออกล่า</div>
          ${info.nextLevelExp != null ? meter((info.exp / info.nextLevelExp) * 100, 'meter-ok') : ''}
        </div>
        <div class="card-actions">
          ${!info.hasHall ? cmdButton(`สร้างอาคารกิลด์ (${formatCost(hallCost)})`, 'build', { buildingType: 'guild_hall' }, { tone: 'btn-primary', reopen: reopenId, disabled: Boolean(hallBlock), title: hallBlock }) : ''}
          ${cmdButton(info.huntMode ? '🔥 โหมดล่าเชิงรุก: เปิด' : '🛡️ โหมดล่าเชิงรุก: ปิด', 'toggleHunt', { on: !info.huntMode }, { tone: info.huntMode ? 'btn-warning' : 'btn-ghost', reopen: reopenId, disabled: !canControl || !info.hasHall, title: !canControl ? notYours() : !info.hasHall ? 'ต้องสร้างอาคารกิลด์ก่อน' : '' })}
        </div>
      </div>
      ${sectionTitle('💎 คลังคริสตัลมอนสเตอร์')}
      <div class="card card-row">
        <div class="card-body">
          <div class="cluster">${pill('info', `🔹 เล็ก ${info.crystals.small ?? 0}`)} ${pill('info', `💠 กลาง ${info.crystals.medium ?? 0}`)} ${pill('warn', `🌟 หายาก ${info.crystals.rare ?? 0}`)}</div>
        </div>
        <div class="card-actions">${crystalBtn('small', '🔹', 'เล็ก')} ${crystalBtn('medium', '💠', 'กลาง')} ${crystalBtn('rare', '🌟', 'หายาก')}</div>
      </div>
      ${sectionTitle(`ผู้ใหญ่ในเมือง (${citizens.length} คน)`)}
      ${tabBar('guildModal', [['members', `สมาชิกกิลด์ (${groups.members.length})`], ['recruit', `ยังไม่อยู่กิลด์ (${groups.recruit.length})`]], active, 'กรองรายชื่อผู้ใหญ่')}
      ${rows ? `<div class="stack">${rows}</div>` : emptyState(citizens.length ? (active === 'members' ? 'ยังไม่มีสมาชิกกิลด์' : 'ผู้ใหญ่ทุกคนอยู่ในกิลด์แล้ว') : 'ยังไม่มีผู้ใหญ่ในเมือง')}`,
  };
}

function taxOptions(current) {
  const values = new Set([0, 5, 10, 15, 20, 25, 30, Math.round(Number(current) || 0)]);
  return [...values].sort((a, b) => a - b).map((v) => ({ value: v, label: `ภาษี ${v}%` }));
}

// ---------------------------------------------------------------------------
// ตลาดกลาง: คำสั่ง market + marketQuote ของผู้ช้วย5 (docs/ENGINE.md §6/§7)
// อ่าน marketQuote แบบ dynamic (computed key) — ถ้า economy.js ยังไม่ export หน้าไม่พัง และไม่แสดงส่วนตลาด
// ---------------------------------------------------------------------------
export const MARKET_RESOURCES = Object.freeze(['food', 'wood', 'stone', 'herbs']);
export const MARKET_AMOUNTS = Object.freeze([10, 50]);
const MARKET_ICONS = { food: '🌾', wood: '🪵', stone: '🪨', herbs: '🌿' };
const QUOTE_FN = 'marketQuote';
const marketOpen = () => typeof economyApi[QUOTE_FN] === 'function';

/** ราคาจากตลาด (ไม่แก้ state ไม่สุ่ม) | ตลาดยังไม่มี = null | ฟังก์ชันพัง = ok:false แทนการทำให้ทั้งหน้าต่างพัง */
function marketQuote(state, kId, side, resource, amount) {
  if (!marketOpen()) return null;
  try {
    return economyApi[QUOTE_FN](state, kId, side, resource, amount) ?? null;
  } catch (err) {
    console.error('[modals] marketQuote error', err);
    return { ok: false, reason: 'ตลาดขัดข้อง ลองใหม่ภายหลัง' };
  }
}

// ข้อความเดียวกับ log ของคำสั่ง market: อ่าน MARKET_CLIP_TEXT ของ economy.js แบบ dynamic (สำรองไว้เผื่อ build ที่ยังไม่มี)
const CLIP_TEXT = 'MARKET_CLIP_TEXT';
const CLIP_FALLBACK = { limit: 'ตัดตามเพดานวันนี้', storage: 'ตัดตามที่ว่างในคลัง', stock: 'ตัดตามของที่มี', goldCap: 'ตัดตามที่ว่างในคลังทอง' };
const clipText = (key) => (economyApi[CLIP_TEXT] ?? CLIP_FALLBACK)[key] ?? 'ถูกตัดจำนวน';

/**
 * ส่วน "ตลาดกลาง" ในหน้าต่างอาคาร: ทรัพยากรละการ์ด ปุ่มซื้อ/ขายจำนวนสำเร็จรูป
 * ป้ายปุ่มใช้จำนวนที่จะซื้อขายจริง (quote.amount อาจถูกตัดตามเพดาน/คลัง/ของที่มี) และราคารวมค่าธรรมเนียม
 * ปุ่มจำนวนใหญ่ที่ได้ผลเท่าปุ่มก่อนหน้า (ถูกตัดเหลือเท่ากัน) ไม่แสดงซ้ำ | ปุ่ม "สูงสุด" = quote.maxAmount (เช่น ทองไม่พอซื้อ 10 แต่ซื้อได้ 6)
 */
function marketSection(state, kId, k, canControl, cap, reopenId = 'shopModal') {
  if (!marketOpen()) return '';
  const money = (v) => (Number.isFinite(v) ? fmt(v) : '–');
  // ราคาต่อหน่วยเป็นเศษสตางค์ (0.75) ปัด 1 ตำแหน่งจะเพี้ยน → แสดง 2 ตำแหน่ง
  const unit = (v) => (Number.isFinite(v) ? (Math.round(v * 100) / 100).toLocaleString('th-TH', { maximumFractionDigits: 2 }) : '–');
  const rows = MARKET_RESOURCES.map((resource) => {
    const name = resName(resource);
    const sideButtons = (side) => {
      const buy = side === 'buy';
      const shown = new Set();
      let maxAmount = 0;
      const button = (amount, isMax) => {
        const q = marketQuote(state, kId, side, resource, amount) ?? { ok: false };
        if (Number.isFinite(q.maxAmount)) maxAmount = Math.max(maxAmount, q.maxAmount);
        // จำนวนที่จะเกิดจริง (quote ตัดตามเพดาน/คลังแล้ว) — quote ที่ไม่ผ่านแต่บอก amount มาด้วยก็ใช้ (ราคาบนปุ่มจะตรงกับเหตุผล)
        const qty = Number.isFinite(q.amount) && q.amount > 0 ? q.amount : amount;
        if (q.ok && shown.has(qty)) return '';
        if (q.ok) shown.add(qty);
        const params = { side, resource, amount };
        const block = !canControl ? notYours() : !q.ok ? q.reason || 'ซื้อขายไม่ได้ตอนนี้' : commandBlock(kId, 'market', params, 'ซื้อขายไม่ได้ตอนนี้');
        const verb = `${buy ? 'ซื้อ' : 'ขาย'}${isMax ? 'สูงสุด' : ''}`;
        const label = buy ? `${verb} ${qty} (ทอง ${money(q.gold)})` : `${verb} ${qty} (+ทอง ${money(q.gold)})`;
        const clip = q.ok && q.clippedBy ? ` — ขอ ${amount} หน่วย ${clipText(q.clippedBy)}` : '';
        const tip = block || `${buy ? 'ซื้อ' : 'ขาย'}${name} ${qty} หน่วย ${buy ? 'จ่าย' : 'ได้'}ทอง ${money(q.gold)}${q.fee ? ` (รวมค่าธรรมเนียม ${money(q.fee)})` : ''}${clip}`;
        return cmdButton(label, 'market', params, { small: true, tone: buy ? 'btn-primary' : '', reopen: reopenId, disabled: Boolean(block), title: tip });
      };
      const presets = MARKET_AMOUNTS.map((amount) => button(amount, false));
      const max = canControl && maxAmount > 0 && !shown.has(maxAmount) ? button(maxAmount, true) : '';
      return [...presets, max].filter(Boolean).join(' ');
    };
    const qb = marketQuote(state, kId, 'buy', resource, MARKET_AMOUNTS[0]) ?? {};
    const qs = marketQuote(state, kId, 'sell', resource, MARKET_AMOUNTS[0]) ?? {};
    const left = (q) => (Number.isFinite(q.remainingToday) ? Math.max(0, Math.floor(q.remainingToday)) : '–');
    return `
      <div class="card">
        <div class="card-body">
          <div class="card-title">${MARKET_ICONS[resource]} ${escapeHtml(name)} ${pill('muted', `มี ${Math.floor(k.resources[resource] ?? 0)}/${cap[resource] ?? '–'}`)}</div>
          <div class="card-meta">ซื้อ ${unit(qb.unitPrice)} • ขาย ${unit(qs.unitPrice)} ทอง/หน่วย (รวมค่าธรรมเนียม) • เหลือวันนี้: ซื้อ ${left(qb)} / ขาย ${left(qs)} หน่วย</div>
          <div class="cluster">${sideButtons('buy')} ${sideButtons('sell')}</div>
        </div>
      </div>`;
  }).join('');
  return `
      ${sectionTitle(`🏪 ตลาดกลาง (ทอง ${Math.floor(k.resources.gold ?? 0)})`)}
      ${moreBox(hint('ซื้อขายทรัพยากรด้วยทอง มีค่าธรรมเนียมและเพดานต่อวัน มีร้านค้าในเมืองค่าธรรมเนียมถูกลงและเพดานสูงขึ้น — ทางรอดเมื่ออาหารหมดแต่ยังมีทอง'), 'ตลาดทำงานอย่างไร')}
      <div class="stack">${rows}</div>`;
}

// ---------------------------------------------------------------------------
// การ์ดแบบสั้น (ลิ้นชัก UI แบบ A): ผล 1 บรรทัด + ชิปราคา + รายละเอียดพับไว้
// ---------------------------------------------------------------------------
/** ผลเด่นของอาคารที่ไม่มีตัวเลข (ข้อความเต็มอยู่ในรายละเอียด) */
const SHORT_NOTE = { school: 'ปลดล็อกการฝึกอาชีพ', guild_hall: 'รับนักผจญภัยล่ามอน', hospital: 'ผู้ป่วยหายเร็วขึ้น', police_station: 'ช่วยกันเมืองจากมอน' };

/** ผลของอาคาร 1 บรรทัด เช่น "อาหาร +14/วัน · ใช้คน 2" หรือ "+4 เตียง · อัปเกรดได้ถึงระดับ 4" */
function effectLine(type, bp) {
  const parts = [];
  if (bp.beds) parts.push(`+${bp.beds} เตียง`);
  if (bp.levels?.length > 1) parts.push(`อัปเกรดได้ถึงระดับ ${bp.levels.length}`);
  for (const [r, v] of Object.entries(bp.yield ?? {})) if (Number(v)) parts.push(`${resName(r)} +${fmt(v)}/วัน`);
  if (bp.happiness) parts.push(`ความสุข +${fmt(bp.happiness)}`);
  if (bp.unrest) parts.push(`ความไม่สงบ ${bp.unrest > 0 ? '+' : '−'}${fmt(Math.abs(bp.unrest))}`);
  const store = Object.entries(bp.storage ?? {}).filter(([, v]) => Number(v) > 0);
  if (store.length === 1) parts.push(`คลัง${resName(store[0][0])} +${fmt(store[0][1])}`);
  else if (store.length > 1) parts.push(`ขยายคลัง +${fmt(Math.max(...store.map(([, v]) => v)))}`);
  if (SHORT_NOTE[type]) parts.push(SHORT_NOTE[type]);
  if (bp.staff) parts.push(`ใช้คน ${bp.staff}`);
  if (Number(bp.upkeep?.gold)) parts.push(`บำรุง ทอง ${fmt2(bp.upkeep.gold)}/วัน`);
  if (bp.placement === 'shore') parts.push('ต้องติดน้ำ');
  return parts.join(' · ');
}

const RES_ICON = { food: '🌾', wood: '🪵', stone: '🪨', gold: '🪙', herbs: '🌿' };

/** ชิปราคา (CSS ของผู้ช่วย1): ไอคอน + จำนวน | ทรัพยากรที่มีไม่พอ = is-short (แดง) พร้อม title บอกว่าขาดเท่าไร */
function costChips(k, cost) {
  const chips = Object.entries(cost ?? {})
    .filter(([, v]) => Number(v) > 0)
    .map(([r, v]) => {
      const have = Number(k.resources?.[r] ?? 0);
      const short = have < v;
      const tip = `${resName(r)} ${fmt(v)}${short ? ` (ขาด ${fmt(v - have)})` : ''}`;
      return `<span class="cost-chip${short ? ' is-short' : ''}" title="${escapeHtml(tip)}">${RES_ICON[r] ?? ''} ${fmt(v)}<span class="visually-hidden"> ${escapeHtml(resName(r))}</span></span>`;
    })
    .join('');
  return chips ? `<span class="cost-chips">${chips}</span>` : '';
}

/** ส่วนพับ "รายละเอียด" (ข้อความยาว ไม่บังการ์ด) */
const moreBox = (html, label = 'รายละเอียด') => (html ? `<details class="build-card-more"><summary>${escapeHtml(label)}</summary>${html}</details>` : '');

// ---------------------------------------------------------------------------
// บ้านอัปเกรด (docs/ENGINE.md §18): บ้านของเมืองแยกตามระดับ + ปุ่มอัปเกรดทีละหลัง (หลังที่ id น้อยสุดของระดับนั้น)
// ---------------------------------------------------------------------------
function houseSection(kId, canControl, world, reopenId = 'shopModal') {
  const bp = BUILDING_BLUEPRINTS.house;
  if (!bp?.levels?.length) return '';
  const k = gameState.kingdoms[kId] ?? { resources: {} };
  const houses = [];
  for (const col of world?.grid ?? []) for (const t of col) if (t.building?.kingdom === kId && t.building.type === 'house') houses.push(t.building);
  houses.sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
  const max = maxLevel('house');
  // แสดงเฉพาะระดับที่มีบ้านอยู่ (ทุกระดับดูได้ใน "รายละเอียดระดับบ้าน")
  const rows = bp.levels.map((spec, i) => {
    const level = i + 1;
    const here = houses.filter((h) => buildingLevel(h) === level);
    if (!here.length) return '';
    let action = '';
    let next = '';
    if (level < max && here.length) {
      const target = here[0];
      const up = bp.levels[level];
      const dry = canExecute(kId, 'upgradeBuilding', { buildingId: target.id });
      const block = !canControl ? notYours() : dry?.ok ? '' : dry?.reason || 'อัปเกรดไม่ได้ตอนนี้';
      const cost = dry?.data?.cost ?? up.cost;
      const tip = block || `${up.name ?? `ระดับ ${level + 1}`}: +${(Number(up.beds) || 0) - (Number(spec.beds) || 0)} เตียงต่อหลัง ไม่ต้องใช้ที่ดินเพิ่ม (${formatCost(cost)})`;
      action = cmdButton(`⬆️ อัปเกรดเป็นระดับ ${level + 1}`, 'upgradeBuilding', { buildingId: target.id }, { small: true, tone: 'btn-primary', reopen: reopenId, disabled: Boolean(block), title: tip });
      next = `<div class="cluster">อัปเกรดทีละหลัง → ${up.beds} เตียง/หลัง ${costChips(k, cost)}</div>`;
    } else if (level >= max && here.length) action = pill('ok', 'ระดับสูงสุด');
    return `
      <div class="card card-row">
        <div class="card-body">
          <div class="card-title">🏠 ระดับ ${level} · ${escapeHtml(spec.name ?? '')} ${pill(here.length ? 'info' : 'muted', `${here.length} หลัง`)}</div>
          <div class="card-meta">${spec.beds} เตียง/หลัง</div>
          ${next}
        </div>
        ${action ? `<div class="card-actions">${action}</div>` : ''}
      </div>`;
  }).join('');
  const beds = houses.reduce((n, h) => n + (Number(bp.levels[buildingLevel(h) - 1]?.beds) || 0), 0);
  const detail = bp.levels.map((spec, i) => {
    const need = spec.tech && i > 0 ? ` • ต้องวิจัย "${escapeHtml(TECH_NAME(spec.tech))}"` : '';
    return `<div class="card-meta">ระดับ ${i + 1} ${escapeHtml(spec.name ?? '')}: ${spec.beds} เตียง • ความสบาย ${fmt(spec.comfort ?? 0)}${Number(spec.upkeep?.gold) ? ` • ค่าบำรุง ทอง ${fmt2(spec.upkeep.gold)}/วัน` : ''} • ราคา ${escapeHtml(formatCost(spec.cost))}${need}</div>`;
  }).join('');
  return `
      ${sectionTitle(`🏠 บ้านในเมือง (${houses.length} หลัง • ${beds} เตียง)`)}
      <div class="stack">${rows || emptyState('ยังไม่มีบ้าน — สร้างบ้านได้จากรายการด้านบน')}</div>
      ${moreBox(`${hint('บ้านอัปเกรดในที่เดิมได้ทีละระดับ เตียงเพิ่มทันที ไม่ต้องใช้ที่ดินเพิ่ม — สร้างบ้านใหม่เริ่มระดับ 1')}${detail}`, 'รายละเอียดระดับบ้าน')}`;
}
const TECH_TREE_BY_ID = new Map(TECH_TREE.map((t) => [t.id, t]));
const TECH_NAME = (id) => TECH_TREE_BY_ID.get(id)?.name ?? id;

/** เหตุผลที่กด "เลือกที่วาง" ไม่ได้ (สั่งการไม่ได้ / ราคาไม่พอ) — ช่องที่วางได้ตรวจในโหมดวางทีละช่อง */
function pickBlock(kId, k, canControl, cost) {
  if (!canControl) return notYours();
  if (!canAfford(k, cost)) return economyApi.notEnoughReason?.(k, cost, 'ทรัพยากรไม่พอ') ?? 'ทรัพยากรไม่พอ';
  return '';
}

/** ปุ่มเข้าโหมดวางอาคาร (game/ui/commands.js pickBuildSite → startPlacement ของผู้ช่วย4) */
function pickSiteButton(type, block, reopenId) {
  const tip = block || 'เลือกช่องบนแผนที่เอง (ช่องเขียว = วางได้, Esc = ยกเลิก)';
  return `<button type="button" class="btn btn-ghost btn-sm"${block ? ' disabled' : ''} title="${escapeHtml(tip)}" ${actionAttr('pickBuildSite', type, reopenId)}>📍 เลือกที่วาง</button>`;
}

/** แท็บของหน้าต่างอาคาร (ลิ้นชักหมวด "สร้าง/ประชาชน/นโยบาย" ของผู้ช่วย1 เปิดด้วย openModal('shopModal:<แท็บ>')) */
const SHOP_TABS = ['build', 'people', 'policy', 'storage'];

/**
 * หน้าต่างอาคาร | tab: build = อาคารที่สร้างได้ (สร้างได้ขึ้นก่อน) + บ้าน 4 ระดับ | people = ประชากร + เชิญ/เทศกาล/จ่ายยา
 * | policy = นโยบายเมือง + ความสุข | storage = คลัง + ตลาด | ไม่มีแท็บ/แท็บไม่รู้จัก = ทุกส่วนแบบเดิม
 */
function shopModal(tab) {
  const { ctx, kId, k, canControl, world } = view();
  const which = SHOP_TABS.includes(tab) ? tab : null;
  const R = which ? `shopModal:${which}` : 'shopModal'; // ปุ่มสั่งงานเปิดแท็บเดิมซ้ำ
  const S = BALANCE.society;
  const blockOf = (type, params, fallback) => (!canControl ? notYours() : commandBlock(kId, type, params, fallback));

  const peopleSection = () => {
    const citizens = people(world, kId);
    const beds = bedsOf(world, kId);
    const free = Math.max(0, beds - citizens.length);
    // ค่าระดับเมืองจากเอนจิ้น (ออนไลน์ไม่มี homeId ของชาวเมืองฝั่ง client) — ไม่มีค่า = ไม่แสดง ดีกว่าแสดงผิด
    const homeless = Number.isFinite(k.homeless) ? k.homeless : isOnline() ? 0 : citizens.filter((a) => !a.homeId).length;
    const sick = citizens.filter((a) => a.isSick).length;
    const inviteCost = { food: S.invite.foodCost };
    const festivalCost = { food: S.festival.foodCost, gold: S.festival.goldCost };
    const inviteBlock = blockOf('inviteImmigrant', {}, 'เชิญผู้อพยพไม่ได้ตอนนี้');
    const festivalBlock = blockOf('holdFestival', {}, 'จัดเทศกาลไม่ได้ตอนนี้');
    const healCost = S.sickness.herbCostPerPerson;
    const healBlock = blockOf('healSick', {}, 'จ่ายยาไม่ได้ตอนนี้');
    return `
      ${sectionTitle('👥 ประชากร')}
      <div class="card card-row">
        <div class="card-body">
          <div class="card-title">ชาวเมือง ${escapeHtml(k.name)}</div>
          <div class="cluster">
            ${pill('info', `ประชากร ${citizens.length}/${beds} คน/เตียง`)}
            ${pill(free > 0 ? 'ok' : 'warn', `เตียงว่าง ${free}`)}
            ${homeless ? pill('danger', `ไร้บ้าน ${homeless}`) : ''}
            ${sick ? pill('warn', `ป่วย ${sick}`) : ''}
          </div>
          ${moreBox('<div class="card-desc">ประชากรเพิ่มเองเมื่อมีเตียงว่าง อาหารพอ และชาวเมืองมีความสุข ถ้าอดอาหารหรือไม่มีความสุขนานๆ จะมีคนย้ายออก</div>', 'ประชากรเพิ่ม/ลดอย่างไร')}
        </div>
        <div class="card-actions">
          ${cmdButton(`🧳 เชิญผู้อพยพ (${formatCost(inviteCost)})`, 'inviteImmigrant', {}, { tone: 'btn-primary', reopen: R, disabled: Boolean(inviteBlock), title: inviteBlock })}
          ${cmdButton(`🎉 จัดเทศกาล (${formatCost(festivalCost)})`, 'holdFestival', {}, { tone: 'btn-warning', reopen: R, disabled: Boolean(festivalBlock), title: festivalBlock })}
          ${cmdButton(`💊 จ่ายยา (สมุนไพร ${healCost}/คน)`, 'healSick', {}, { reopen: R, disabled: Boolean(healBlock), title: healBlock || 'จ่ายยารักษาผู้ป่วย' })}
        </div>
      </div>`;
  };

  const policySection = () => {
    const rations = BALANCE.economy.rations;
    const mood = k.econ?.mood;
    const moodPills = (mood?.factors ?? []).map((f) => pill(f.value >= 0 ? 'ok' : 'danger', `${f.label} ${f.value >= 0 ? '+' : ''}${fmt(f.value)}`)).join(' ');
    const unrestPills = (mood?.unrestFactors ?? []).map((f) => pill(f.value > 0 ? 'warn' : 'ok', `${f.label} ${f.value >= 0 ? '+' : ''}${fmt(f.value)}`)).join(' ');
    return `
      ${sectionTitle('⚖️ นโยบายเมือง')}
      <div class="card">
        <div class="card-body">
          ${k.ai?.manualPolicy ? hint('ผู้เล่นตั้งภาษี/ปันส่วนเอง AI จะไม่เปลี่ยนจนกว่าจะคืนสิทธิ์ในหน้าตั้งค่า') : hint('AI ปรับภาษี/ปันส่วนเองได้ ถ้าเปลี่ยนที่นี่ AI จะไม่เขียนทับ')}
          <div class="form-grid">
            <label class="field"><span class="field-label">อัตราภาษี (ตอนนี้ ${Math.round(k.tax)}%)</span>
              ${cmdSelect('setTax', {}, 'rate', taxOptions(k.tax), Math.round(k.tax), { disabled: !canControl, label: 'อัตราภาษี', reopen: R })}</label>
            <label class="field"><span class="field-label">การปันส่วนอาหาร</span>
              ${cmdSelect('setRation', {}, 'key', Object.entries(rations).map(([key, r]) => ({ value: key, label: `${r.label} (คนละ ${fmt(r.perAdult)} หน่วย/วัน)` })), k.rationKey, { disabled: !canControl, label: 'การปันส่วนอาหาร', reopen: R })}</label>
            <label class="field"><span class="field-label">งานเก็บทรัพยากรที่เน้น</span>
              ${cmdSelect('setLaborFocus', {}, 'focus', LABOR_FOCUS.map((f) => ({ value: f, label: LABOR_FOCUS_LABELS[f] })), k.society?.laborFocus ?? 'balanced', { disabled: !canControl, label: 'งานที่เน้น', reopen: R })}</label>
          </div>
        </div>
      </div>
      ${moodPills || unrestPills ? `${sectionTitle(`😊 ความสุข ${Math.round(k.happiness)} • ความไม่สงบ ${Math.round(k.unrest)}`)}
      <div class="card"><div class="card-body">
        ${moodPills ? `<div class="cluster">${moodPills}</div>` : ''}
        ${unrestPills ? `<div class="cluster">${unrestPills}</div>` : ''}
      </div></div>` : ''}`;
  };

  const storageSection = () => {
    const cap = storageCap(ctx, kId);
    return `
      ${sectionTitle('📦 คลังทรัพยากร')}
      <div class="card"><div class="card-body"><div class="cluster">
        ${RESOURCE_KEYS.map((r) => pill((k.resources[r] ?? 0) >= (cap[r] ?? Infinity) ? 'warn' : 'muted', `${resName(r)} ${Math.floor(k.resources[r] ?? 0)}/${cap[r] ?? '–'}`)).join(' ')}
      </div></div></div>
${marketSection(gameState, kId, k, canControl, cap, R)}`;
  };

  const buildSection = () => {
    const cards = BUILDABLE_TYPES.filter((type) => type !== 'townhall').map((type) => {
      const bp = BUILDING_BLUEPRINTS[type];
      const cost = buildingCost(ctx, kId, type);
      const afford = canAfford(k, cost);
      // เหตุผลจากคำสั่งจริง: ทรัพยากรไม่พอ (บอกว่าขาดอะไร) / ไม่มีที่ว่างในเขต / ต้องติดน้ำ ฯลฯ
      const buildBlock = !canControl ? notYours() : commandBlock(kId, 'build', { buildingType: type }, 'สร้างไม่ได้ตอนนี้');
      const owned = world ? (world.grid ?? []).reduce((n, col) => n + col.filter((t) => t.building?.kingdom === kId && t.building.type === type).length, 0) : 0;
      // ขาดของ = ชิปราคาเป็นสีแดงอยู่แล้ว | เหตุผลอื่น (ที่ดินเต็ม/ต้องติดน้ำ) แสดงบรรทัดเดียว
      const why = canControl && buildBlock && afford ? `<p class="build-card-effect text-warn">⚠️ ${escapeHtml(buildBlock)}</p>` : '';
      return {
        ok: !buildBlock,
        rank: !buildBlock ? 0 : afford ? 1 : 2,
        html: `
      <div class="card build-card${buildBlock ? ' is-locked' : ''}">
        <div class="build-card-head"><span class="build-icon">${escapeHtml(bp.icon ?? buildingLabel(type).replace(buildingName(type), '').trim())}</span><strong class="card-title">${escapeHtml(buildingName(type))}</strong>${owned ? ` ${pill('muted', `มี ${owned}`)}` : ''}</div>
        <p class="build-card-effect">${escapeHtml(effectLine(type, bp))}</p>
        ${why}
        <div class="build-card-foot">
          ${costChips(k, cost)}
          <span class="card-actions">${cmdButton('ก่อสร้าง', 'build', { buildingType: type }, { small: true, tone: 'btn-primary', reopen: R, disabled: Boolean(buildBlock), title: buildBlock || 'ระบบเลือกช่องที่เหมาะให้' })}${pickSiteButton(type, pickBlock(kId, k, canControl, cost), R)}</span>
        </div>
        ${moreBox(bp.desc ? `<div class="card-desc">${escapeHtml(bp.desc)}</div>` : '')}
      </div>`,
      };
    });
    // สร้างได้ตอนนี้ขึ้นก่อน → ของพอแต่ติดเรื่องอื่น → ขาดของ (เรียงคงที่ตามลำดับเดิมในแต่ละกลุ่ม)
    const sorted = [0, 1, 2].flatMap((r) => cards.filter((c) => c.rank === r));
    return `
      ${sectionTitle(`🏗️ อาคารที่สร้างได้ (ที่ว่างในเขต ${freeBuildSlots(world, kId)} ช่อง)`)}
      ${k.society?.needsLand ? hint('ที่ดินในเขตไม่พอ ขยายเขตได้ที่หน้าต่าง "การทูต" (ผนวกที่ว่าง/ซื้อที่ดิน)') : ''}
      <div class="build-grid">${sorted.map((c) => c.html).join('')}</div>`;
  };

  const houses = () => houseSection(kId, canControl, world, R);
  const parts = {
    build: [buildSection, houses],
    people: [peopleSection],
    policy: [policySection],
    storage: [storageSection],
  }[which] ?? [peopleSection, houses, policySection, storageSection, buildSection];
  return { html: `${controlNote(canControl)}${parts.map((fn) => fn()).join('')}` };
}

function techModal() {
  const { ctx, kId, k, canControl } = view();
  const options = researchOptions(ctx, kId);
  const done = options.filter((t) => t.done).length;
  const cards = options.map((t) => {
    const action = t.done ? pill('ok', 'วิจัยแล้ว')
      : cmdButton(`วิจัย (${formatCost(t.cost)})`, 'research', { techId: t.id }, { tone: 'btn-primary', reopen: 'techModal', disabled: !canControl || !t.ok, title: !canControl ? notYours() : t.ok ? '' : t.reason });
    return `
      <div class="card card-row">
        <div class="card-body">
          <div class="card-title">${escapeHtml(t.name)}</div>
          <div class="card-desc">${escapeHtml(t.desc ?? '')}</div>
          ${!t.done && !t.ok && t.reason ? `<div class="card-meta"><span class="text-muted">${escapeHtml(t.reason)}</span></div>` : ''}
        </div>
        <div class="card-actions">${action}</div>
      </div>`;
  }).join('');
  return {
    html: `${controlNote(canControl)}${hint(`${k.name} วิจัยแล้ว ${done}/${options.length} รายการ`)}<div class="stack">${cards}</div>`,
  };
}

function chatModal() {
  const chats = gameState.aiChatLogs || [];
  const byId = new Map(chats.map((c) => [c.id, c]));
  const list = chats.map((c) => {
    const parent = c.replyTo ? byId.get(c.replyTo) : null;
    // แชทผู้เล่น (คำสั่ง say, docs/ENGINE.md §17): 👤 ชื่อผู้เล่น • อาณาจักร → [ผู้รับ] (ข้อความผ่าน escape เสมอ)
    const who = c.fromPlayer ? `👤 ${c.author || 'ผู้เล่น'} • ${c.sender}` : c.sender;
    const toName = c.to ? gameState.kingdoms[c.to]?.name ?? c.to : null;
    return `
      <div class="chat-msg" ${kColorStyle(c.color)}>
        <div class="chat-sender">${escapeHtml(who)}${toName ? ` <span class="text-muted">→ [${escapeHtml(toName)}]</span>` : ''}${parent ? ` <span class="text-muted">ตอบ ${escapeHtml(parent.sender)}</span>` : ''}</div>
        <div class="chat-text">${escapeHtml(c.message)}</div>
        <div class="chat-meta">วันที่ ${Math.floor(c.day ?? 1)} เวลา ${escapeHtml(formatClock(c.minutes ?? 0))}</div>
      </div>`;
  }).join('');
  return {
    html: `
      <div class="cluster">
        <span class="hint">อาณาจักรคุยและต่อรองกันเองตามระบอบการปกครอง ข้อความจากผู้เล่นขึ้นเป็น 👤</span>
        ${cmdButton('⚡ คุยทันที', 'aiChat', {}, { tone: 'btn-primary', reopen: 'aiChatModal', disabled: offline(), title: offline() ? NOT_CONNECTED : '' })}
      </div>
      <div class="field">
        <label class="field-label" for="modalChatTopicInput">โยนหัวข้อให้ทุกอาณาจักรคุยกัน (ไม่เกิน ${MAX_TOPIC_LENGTH} ตัวอักษร)</label>
        <div class="cluster">
          <input type="text" id="modalChatTopicInput" maxlength="${MAX_TOPIC_LENGTH}" placeholder="เช่น แบ่งปันอาหารช่วงฤดูหนาว">
          <button type="button" class="btn btn-warning"${offline() ? ` disabled title="${escapeHtml(NOT_CONNECTED)}"` : ''} ${actionAttr('sendChatTopic', 'modalChatTopicInput')} data-reopen="aiChatModal">โยนหัวข้อ</button>
        </div>
      </div>
      ${sectionTitle(`ข้อความล่าสุด (${chats.length})`)}
      ${chats.length ? `<div class="stack">${list}</div>` : emptyState('ยังไม่มีข้อความสนทนา')}`,
  };
}

function logList(logs, emptyText) {
  if (!logs.length) return emptyState(emptyText);
  const list = logs.map((e) => {
    const k = e.kingdomId ? gameState.kingdoms[e.kingdomId] : null;
    return `
      <div class="card card-row"${k ? ` ${kColorStyle(k.hex)}` : ''}>
        <div class="card-body"><div class="card-desc">${k ? `${colorDot(k.hex)} ` : ''}${escapeHtml(e.text)}</div></div>
        <div class="card-actions">${pill('muted', `วัน ${Math.floor(e.day ?? 1)} ${formatClock(e.minutes ?? 0)}`)}</div>
      </div>`;
  }).join('');
  return `<div class="stack">${list}</div>`;
}

/** อาณาจักรของแท็บ "ของคุณ" = เมืองของผู้เล่น (ออนไลน์ผู้ชม/ยังไม่ได้ต่อ = ไม่มีแท็บนี้) */
function ownLogKingdom() {
  const id = myKingdomId();
  return id && gameState.kingdoms[id] ? id : null;
}

/**
 * บันทึกเหตุการณ์: แท็บ "อาณาจักรของคุณ" (gameState.kingdomLogs เก็บแยก ไม่หายแม้บันทึกทั้งโลกเต็ม) / "ทั้งโลก" (eventLogs)
 * แท็บสลับด้วย openModal('eventsModal:world' | 'eventsModal:kingdom') — ค่าเริ่มต้น = อาณาจักรของคุณ (ถ้ามี)
 */
function eventsModal(tab) {
  const all = gameState.eventLogs || [];
  const ownId = ownLogKingdom();
  if (!ownId) return { html: logList(all, 'ยังไม่มีเหตุการณ์') };
  const name = gameState.kingdoms[ownId].name;
  // ไฟล์เซฟเก่า/ยังไม่มี kingdomLogs: ใช้รายการของอาณาจักรนี้จากบันทึกทั้งโลกแทน
  const kept = gameState.kingdomLogs?.[ownId];
  const own = Array.isArray(kept) && kept.length ? kept : all.filter((e) => e.kingdomId === ownId);
  const showWorld = tab === 'world';
  return {
    html: `
      ${tabBar('eventsModal', [['kingdom', `${isOnline() ? 'อาณาจักรของคุณ' : `อาณาจักร ${name}`} (${own.length})`], ['world', `ทั้งโลก (${all.length})`]], showWorld ? 'world' : 'kingdom', 'เลือกบันทึกที่จะดู')}
      ${showWorld
        ? `${hint(`${LOG_LIMITS.eventLogs} เหตุการณ์ล่าสุดของทุกอาณาจักร`)}${logList(all, 'ยังไม่มีเหตุการณ์')}`
        : `${hint(`เหตุการณ์ของ ${name} ${LOG_LIMITS.kingdomLogs} รายการล่าสุด (เก็บแยก ไม่หายแม้บันทึกทั้งโลกจะเต็ม)`)}${logList(own, `ยังไม่มีเหตุการณ์ของ ${name}`)}`}`,
  };
}

function aiLogsModal() {
  const logs = gameState.aiLogs || [];
  const list = logs.map((l) => {
    const k = gameState.kingdoms[l.kingdomId];
    return `
      <div class="card"${k ? ` ${kColorStyle(k.hex)}` : ''}>
        <div class="card-body">
          <div class="card-title">${escapeHtml(l.kingdom ?? l.kingdomId)} ${pill('muted', `วัน ${Math.floor(l.day ?? 1)} ${formatClock(l.minutes ?? 0)}`)} ${l.personality ? pill('info', PERSONALITY_INFO[l.personality]?.label ?? l.personality) : ''}</div>
          <div class="card-desc">${escapeHtml(l.thought)}</div>
          <div class="card-meta"><span class="text-gold">ตัดสินใจ: ${escapeHtml(l.action)}</span></div>
        </div>
      </div>`;
  }).join('');
  return { html: logs.length ? `<div class="stack">${list}</div>` : emptyState('ยังไม่มีบันทึกการคิดของ AI (รอสักครู่ หรือกดปุ่ม ⚡ คิดทันที ในแผงความคิด AI)') };
}

function helpModal() {
  const online = isOnline();
  const season = seasonOf(gameState.minutes);
  const card = (title, body) => `<div class="card"><div class="card-body"><div class="card-title">${escapeHtml(title)}</div><div class="card-desc">${body}</div></div></div>`;
  const b = (label) => `<strong>${escapeHtml(label)}</strong>`;
  return {
    html: `<div class="stack">
      ${card('1. อาณาจักรที่คุณดูแล', online
        ? `คุณควบคุมได้เฉพาะอาณาจักรของบัญชีนี้ อาณาจักรอื่นกดดูข้อมูลได้แต่สั่งการไม่ได้ อาณาจักรที่ไม่มีเจ้าของ AI จะดูแลแทน (และดูแลเมืองคุณตอนออฟไลน์ถ้าเปิดสวิตช์ไว้)`
        : `เลือกอาณาจักรจากแท็บในแผง "อาณาจักร" ปุ่มต่างๆ จะสั่งการอาณาจักรที่เลือกอยู่ AI ของแต่ละอาณาจักรตัดสินใจเองตามระบอบการปกครอง (เปิด/ปิด AI รายอาณาจักรได้ที่ปุ่ม ${b('ตั้งค่า')})`)}
      ${card('2. ประชากรและที่อยู่อาศัย', `สร้างบ้านที่ปุ่ม ${b('อาคาร')} เพื่อเพิ่มเตียง ชาวเมืองเกิดและย้ายเข้าเองเมื่อมีเตียงว่าง อาหารพอ และมีความสุข หรือกด ${b('เชิญผู้อพยพ')} / ${b('จัดเทศกาล')} ในแผงทรัพยากร คนป่วยรักษาด้วยปุ่ม ${b('จ่ายยา')} (ใช้สมุนไพร)`)}
      ${card('3. เศรษฐกิจ', `ชาวเมืองออกเก็บไม้ หิน เบอร์รี สมุนไพร และตกปลา ส่วนหนึ่งประจำอาคารผลิต (ฟาร์ม ท่าเรือ โรงตัดไม้ ฯลฯ) ตั้งภาษี การปันส่วน และงานที่เน้นได้ในหน้าต่าง ${b('อาคาร')} แหล่งทรัพยากรใช้แล้วหมดและงอกใหม่ตามเวลา ตอนนี้เป็น${escapeHtml(plainLabel(season?.name))} (ฤดูหนาวฟาร์มไม่ผลิต และต้องใช้ไม้ทำฟืน)`)}
      ${card('4. อาชีพ กิลด์ และเทคโนโลยี', `สร้างโรงเรียนแล้วเลือกอาชีพได้ที่ปุ่ม ${b('โรงเรียน')} สร้างอาคารกิลด์แล้วรับสมาชิกออกล่ามอนสเตอร์ที่ปุ่ม ${b('กิลด์')} วิจัยเพิ่มผลผลิตที่ปุ่ม ${b('เทคโนโลยี')}`)}
      ${card('5. ดินแดนและการทูต', `สร้างอาคารได้เฉพาะในเขตตัวเอง ขยายเขตได้ที่ปุ่ม ${b('การทูต')} (ผนวกที่ว่าง ซื้อที่ดิน หรือบุกยึด) แลกเปลี่ยนทรัพยากรที่ปุ่ม ${b('เจรจา')} ดูสถิติย้อนหลังที่ปุ่ม ${b('กราฟ')}`)}
      ${card('6. เวลาและไฟล์', `${online ? 'โลกออนไลน์เดินต่อเนื่อง ผู้ดูแลโลกเป็นคนตั้งความเร็ว' : 'ปรับความเร็วด้วยปุ่ม หยุด / 1x / 2x / 4x ด้านบน'} กลางคืน (21:00–05:00) ชาวเมืองกลับบ้านพัก${online ? '' : ` เซฟและโหลดด้วยปุ่ม ${b('เซฟ')} / ${b('โหลด')} และเริ่มใหม่ที่ปุ่ม ${b('โลกใหม่')}`}`)}
    </div>`,
  };
}

const RENDERERS = {
  graphModal, diplomacyModal, negotiateModal, schoolModal, guildModal, shopModal,
  techModal, aiChatModal: chatModal, eventsModal, aiLogsModal, helpModal,
};

// ---------------------------------------------------------------------------
// เปิด/ปิดหน้าต่าง
// ---------------------------------------------------------------------------
let currentId = null;
/** id เต็มของหน้าต่างที่กำลังวาด (ปุ่มในเนื้อหาใช้เปิดหน้าต่างนี้ซ้ำ — currentId ตั้งหลังวาดเสร็จ) */
let renderingId = null;

/** หน้าต่างที่ settings.js ของผู้ช่วย1 เป็นคนเติมฟอร์มและเปิดเอง (อ่านชื่อแบบ dynamic: bundler จะไม่ error ถ้ายังไม่ได้ export) */
const SETTINGS_OPENERS = { settingsModal: 'openSettingsModal', newGameModal: 'openNewWorldModal' };

/** เปิดหน้าต่าง (ตั้งค่า/โลกใหม่ส่งต่อให้ settings.js ของผู้ช่วย1) */
export function openModal(id) {
  if (typeof document === 'undefined') return;
  // "eventsModal:world" = หน้าต่าง eventsModal แท็บ world (refreshOpenModal เปิดซ้ำแท็บเดิม)
  const [baseId, tab] = String(id ?? '').split(':');
  const opener = SETTINGS_OPENERS[baseId] ? settings[SETTINGS_OPENERS[baseId]] : null;
  if (typeof opener === 'function') return opener();
  const render = RENDERERS[baseId];
  if (!render) {
    document.getElementById(baseId)?.classList.remove('hidden');
    return;
  }
  const k = gameState.kingdoms[gameState.activeKingdom];
  const body = document.getElementById('genericModalBody');
  const title = document.getElementById('genericModalTitle');
  if (!body || !title || !k) return;
  renderingId = id;
  let out;
  try {
    out = render(tab);
  } finally {
    renderingId = null;
  }
  const { html, after } = out;
  title.textContent = TITLES[baseId] ?? 'ข้อมูล';
  body.innerHTML = html;
  currentId = id;
  document.getElementById('genericModal')?.classList.remove('hidden');
  after?.();
}

export function closeModal(id) {
  if (typeof document === 'undefined') return;
  document.getElementById(id)?.classList.add('hidden');
  if (id === 'genericModal') currentId = null;
}

/** วาดหน้าต่างที่เปิดอยู่ใหม่ (เปลี่ยนแท็บเมือง / โหลดโลกใหม่) */
export function refreshOpenModal() {
  if (typeof document === 'undefined' || !currentId) return;
  const modal = document.getElementById('genericModal');
  if (!modal || modal.classList.contains('hidden')) {
    currentId = null;
    return;
  }
  openModal(currentId);
}

/** id ของหน้าต่างที่เปิดอยู่ (null = ไม่มี) */
export const openModalId = () => currentId;
