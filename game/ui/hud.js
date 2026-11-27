// ผู้ดูแล: ผู้ช่วย1 — อัปเดตแผงข้อมูลทั้งหมด (loop เรียก updateUI 8 ครั้ง/วินาที)
// อ่านอย่างเดียวจาก gameState + query ของโลก (game/sim/world/grid.js) + clock — ไม่แก้ state ของเกม
// ออนไลน์: ข้อมูลเดียวกันนี้มาจาก tick ของ server (game/client/net.js เขียนลง gameState/isoWorld ให้)
import { SEASONS } from '@/game/config/buildings';
import { PERSONALITY_INFO } from '@/game/ai/personalities';
import { explainOptions } from '@/game/ai/aiSystem';
import { dayNumber, formatClock, seasonOf } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { getDayPhaseInfo } from '@/game/core/time';
import { simulation } from '@/game/sim/Simulation';
import { guildInfo } from '@/game/sim/systems/guild';
import { hasBuilding, territoryCount } from '@/game/sim/world/grid';
import { isOnline, myKingdomId } from '@/game/client/dispatch';
import { renderChatFeed, syncChatComposer } from '@/game/ui/chat';
import { actionAttr, escapeHtml, kColorStyle, pressAttr, setHtmlIfChanged, setTone } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';

const RES_KEYS = ['food', 'wood', 'stone', 'gold', 'herbs'];
const RES_CAP = { food: 'Food', wood: 'Wood', stone: 'Stone', gold: 'Gold', herbs: 'Herbs' };
// ที่มาของรายรับ/รายจ่ายในบัญชีรายวัน (econ.lastDay) เป็นคีย์อังกฤษ แปลงเป็นไทยใน tooltip ของอัตรา
// รายการครบตามที่ผู้ช้วย5 รวบรวมจากทุกระบบ (event/war/trade/gift/land อยู่ได้ทั้งฝั่งรับและจ่าย) | คีย์ที่ไม่รู้จัก → "อื่นๆ"
const SOURCE_LABELS = {
  // รายรับ
  gather: 'เก็บเกี่ยว/ขนกลับ', building: 'ผลผลิตอาคาร', profession: 'อาชีพ', tax: 'ภาษี', crystal: 'หลอมคริสตัล',
  claim: 'ผนวกที่ว่าง', transfer: 'โอน',
  // รายจ่าย
  eat: 'กินอาหาร', firewood: 'ฟืนให้ความอบอุ่น', spoil: 'เน่าเสีย', overflow: 'ล้นคลัง', upkeep: 'ค่าบำรุงอาคาร', build: 'ก่อสร้าง',
  research: 'วิจัย', training: 'ค่าฝึกอาชีพ', guild: 'อุปกรณ์กิลด์', heal: 'รักษาผู้ป่วย', invite: 'เชิญผู้อพยพ', festival: 'จัดเทศกาล',
  riot: 'จลาจล', monster: 'มอนสเตอร์ขโมย', wages: 'ค่าจ้างมืออาชีพ',
  // ได้ทั้งสองฝั่ง
  event: 'เหตุการณ์', gift: 'ของขวัญ', trade: 'การค้า', land: 'ซื้อขายที่ดิน', war: 'สงคราม/ปล้น', market: 'ตลาดกลาง',
  other: 'อื่นๆ',
};
const sourceLabel = (key) => SOURCE_LABELS[key] ?? SOURCE_LABELS.other;

// ความต้องการของสมอง AI (game/ai/needs.js NEED_KEYS) เป็นคีย์อังกฤษ
const NEED_LABELS = {
  food: 'อาหาร', housing: 'ที่อยู่อาศัย', growth: 'เพิ่มประชากร', health: 'สุขภาพ', herbs: 'สมุนไพร', wood: 'ไม้', stone: 'หิน',
  gold: 'ทอง', storage: 'คลังเก็บของ', land: 'พื้นที่', stability: 'ความสงบ', safety: 'ความปลอดภัย', military: 'กำลังทหาร',
  research: 'เทคโนโลยี', education: 'การศึกษา', diplomacy: 'การทูต', trade: 'การค้า',
};
const needLabel = (key) => NEED_LABELS[key] ?? key;

const personalityLabel = (k) => PERSONALITY_INFO[k?.personality]?.label ?? k?.regime ?? '—';
const fmtInt = (n) => Math.floor(Number(n) || 0).toLocaleString('en-US');

// เขียน textContent เฉพาะเมื่อเปลี่ยน (updateUI ถูกเรียกบ่อย)
function setText(id, value) {
  const el = document.getElementById(id);
  if (!el) return null;
  const text = String(value);
  if (el.textContent !== text) el.textContent = text;
  return el;
}

function setTitle(el, value) {
  if (el && el.title !== value) el.title = value;
}

// ---------------------------------------------------------------------------
// แท็บเมือง (แผงซ้าย) + รายการเมือง (แผงขวา)
// ---------------------------------------------------------------------------
function ownerLine(kd) {
  if (!isOnline()) return personalityLabel(kd);
  if (kd.owner?.name) return `👤 ${kd.owner.name}`;
  return '🤖 AI ดูแล';
}

function renderKingdomTabs(entries) {
  const container = document.getElementById('kingdomTabs');
  if (!container) return;
  setText('activeKingdomCountBadge', entries.length);
  const mine = isOnline() ? myKingdomId() : null;
  setHtmlIfChanged(container, entries.map(([id, kd]) => `
      <button type="button" class="k-tab${id === gameState.activeKingdom ? ' active' : ''}" data-kingdom="${escapeHtml(id)}"
        ${kColorStyle(kd.hex)} ${actionAttr('selectKingdomTab', id)} title="${escapeHtml(`${kd.name} • ${personalityLabel(kd)}`)}"
        aria-pressed="${id === gameState.activeKingdom}">
        <span class="k-dot"></span>
        <span class="k-name">${escapeHtml(kd.name)}${id === mine ? ' <span class="k-you">คุณ</span>' : ''}</span>
        <span class="k-model k-persona">${escapeHtml(ownerLine(kd))}</span>
      </button>`).join(''));
}

function shortStatus(text) {
  const t = String(text || 'พร้อม');
  return t.length > 18 ? `${t.slice(0, 17)}…` : t;
}

function statusTone(kd) {
  if (kd.ai && kd.ai.enabled === false) return 'pill-muted';
  if (/คิด/.test(kd.statusText || '')) return 'pill-warn status-busy';
  return 'pill-ok status-ok';
}

function renderKingdomList(entries) {
  const listEl = document.getElementById('kingdomStatusList');
  if (!listEl) return;
  const mine = isOnline() ? myKingdomId() : null;
  setHtmlIfChanged(listEl, entries.map(([id, kd]) => {
    const aiOff = kd.ai && kd.ai.enabled === false;
    const status = aiOff ? (isOnline() && kd.owner ? 'ผู้เล่นควบคุม' : 'AI ปิด') : kd.statusText || 'พร้อม';
    return `
    <div class="k-status-item${id === gameState.activeKingdom ? ' active' : ''}" ${kColorStyle(kd.hex)} ${pressAttr('selectKingdomTab', id)}
      title="${escapeHtml(`${kd.name} • ${personalityLabel(kd)} • ${status}`)}">
      <span class="k-dot"></span>
      <span class="k-name">${escapeHtml(kd.name)}${id === mine ? ' <span class="k-you">คุณ</span>' : ''}</span>
      <span class="k-model k-persona">${escapeHtml(ownerLine(kd))}</span>
      <span class="k-pop">👥 ${escapeHtml(kd.pop)}/${escapeHtml(kd.beds)}</span>
      <span class="pill ${statusTone(kd)}">${escapeHtml(shortStatus(status))}</span>
    </div>`;
  }).join(''));
}

// ---------------------------------------------------------------------------
// แผงทรัพยากร / การปกครอง / ความคิด AI
// ---------------------------------------------------------------------------
function rateTitle(k, key) {
  const day = k.econ?.lastDay;
  if (!day) return 'อัตราสุทธิต่อวัน (สรุปเมื่อจบวันแรก)';
  const part = (obj, sign) => Object.entries(obj?.[key] || {})
    .filter(([, v]) => Math.abs(v) >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .map(([src, v]) => `${sourceLabel(src)} ${sign}${Math.round(v)}`);
  const got = part(day.in, '+');
  const used = part(day.out, '-');
  const wasted = Math.round(day.wasted?.[key] || 0);
  return [
    'เมื่อวาน',
    got.length ? `ได้: ${got.join(', ')}` : 'ได้: —',
    used.length ? `ใช้: ${used.join(', ')}` : 'ใช้: —',
    wasted ? `ล้นคลังทิ้ง ${wasted}` : '',
  ].filter(Boolean).join('\n');
}

export function formatRate(elementId, val, title) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const n = Math.round(Number(val) || 0);
  const text = `${n > 0 ? '+' : ''}${n}/วัน`;
  if (el.textContent !== text) el.textContent = text;
  const tone = n > 0 ? 'pos' : n < 0 ? 'neg' : 'neu';
  if (!el.classList.contains(tone)) {
    el.classList.remove('pos', 'neg', 'neu');
    el.classList.add(tone);
  }
  if (title) setTitle(el, title);
}

const fmtFactor = (f) => `${f.label} ${f.value > 0 ? '+' : ''}${Math.round(f.value)}`;

/**
 * เรียงปัจจัยให้ปัญหาขึ้นก่อน: ค่าลบ (มากไปน้อย) แล้วค่อยค่าบวก — บรรทัดสรุปมีที่ 3 อัน ถ้าเรียงตามขนาดอย่างเดียว
 * ปัญหาที่ผู้เล่นแก้ได้ (เช่น ค้างค่าจ้าง −6) อาจตกรอบเพราะเสมอกับปัจจัยบวก
 * @param {{ value: number }[]} factors @param {1|-1} badSign -1 = ค่าลบคือปัญหา (ความสุข), 1 = ค่าบวกคือปัญหา (ความไม่สงบ)
 */
function problemsFirst(factors, badSign) {
  return [...(factors || [])]
    .filter((f) => Math.abs(f.value) >= 1)
    .sort((a, b) => {
      const aBad = Math.sign(a.value) === badSign;
      const bBad = Math.sign(b.value) === badSign;
      if (aBad !== bBad) return aBad ? -1 : 1;
      return Math.abs(b.value) - Math.abs(a.value);
    });
}

function moodSummary(k) {
  const mood = k.econ?.mood;
  if (!mood?.factors?.length) return { line: 'ปัจจัยความสุขจะสรุปเมื่อจบวัน', title: '' };
  const sorted = problemsFirst(mood.factors, -1);
  const top = sorted.slice(0, 3).map(fmtFactor);
  return {
    line: `ความสุขกำลังขยับไปที่ ${Math.round(mood.happinessTarget)}${top.length ? ` เพราะ ${top.join(', ')}` : ''}`,
    title: sorted.length ? `ปัจจัยความสุขทั้งหมด (เมื่อวาน):\n${sorted.map(fmtFactor).join('\n')}` : '',
  };
}

function unrestSummary(k) {
  const mood = k.econ?.mood;
  if (!mood?.unrestFactors) return 'ความไม่สงบ (สรุปเมื่อจบวัน)';
  const sorted = problemsFirst(mood.unrestFactors, 1);
  return `ความไม่สงบกำลังขยับไปที่ ${Math.round(mood.unrestTarget)}${sorted.length ? `\n${sorted.map(fmtFactor).join('\n')}` : ''}`;
}

function renderGovernance(k, ctx) {
  const mood = k.econ?.mood;
  setText('govRegimeName', personalityLabel(k));
  const unrestEl = setText('govUnrest', Math.round(k.unrest));
  setTitle(unrestEl?.closest('.pill'), unrestSummary(k));

  // ค้างค่าจ้างมืออาชีพ (econ.wages ของผู้ช้วย5): ป้ายเตือนแดงข้างความไม่สงบ ซ่อนเมื่อจ่ายครบ
  const wagePill = document.getElementById('govWagePill');
  if (wagePill) {
    const W = k.econ?.wages;
    const unpaid = Number(W?.unpaidDays) || 0;
    if (wagePill.hidden !== !(unpaid > 0)) wagePill.hidden = !(unpaid > 0);
    if (unpaid > 0) {
      const owed = Math.max(1, Math.ceil((Number(W.due) || 0) - (Number(W.paid) || 0)));
      setText('govWageDays', unpaid);
      setTitle(wagePill, `เมื่อคืนจ่ายค่าจ้างมืออาชีพได้ ${Math.floor((Number(W.ratio) || 0) * 100)}% (ค้าง ${owed} ทอง จาก ${Math.ceil(Number(W.due) || 0)} ทอง)\nมืออาชีพ ${W.workers ?? '—'} คน • โบนัสอาชีพลดลงตามสัดส่วนที่จ่ายได้ • เพิ่มทองหรือลดจำนวนมืออาชีพเพื่อแก้`);
    }
  }
  setText('govTax', `${Math.round(k.tax)}%`);
  const taxFactor = mood?.factors?.find((f) => f.key === 'tax');
  setText('govTaxHappy', taxFactor ? `${taxFactor.value > 0 ? '+' : ''}${Math.round(taxFactor.value)}` : '—');
  // คอร์รัปชันเมื่อวาน (ผู้ช้วย5 ย้ายจาก kingdom.lastGoldLost มาไว้ใน econ)
  setText('govGoldLost', (Number(k.econ?.lastGoldLost ?? k.econ?.summary?.tax?.lost) || 0).toFixed(1));
  setText('govRation', k.ration || '—');
  setText('govHomeless', mood?.homeless ?? Math.max(0, k.pop - k.beds));
  setText('govRestScore', mood ? Math.round(mood.happinessTarget) : Math.round(k.happiness));
  setText('govNoiseScore', mood ? Math.round(mood.disturbance) : 0);
  const mood3 = moodSummary(k);
  setTitle(setText('comfortBreakdownLine', mood3.line), mood3.title);

  const hasSchool = hasBuilding(isoWorld, k.id, 'school');
  const schoolEl = setText('govSchoolStatus', hasSchool ? 'เปิดสอนแล้ว' : 'ยังไม่สร้าง');
  setTone(schoolEl, hasSchool ? 'ok' : 'danger');
  const pros = (isoWorld.agents || []).filter((a) => a.kingdom === k.id && a.profession && a.profession !== 'villager').length;
  setText('govClassCount', pros);
  let level = 1;
  try {
    level = guildInfo(ctx, k.id)?.level ?? 1;
  } catch {
    // ระบบกิลด์ยังไม่พร้อม (เช่นระหว่างรับข้อมูลออนไลน์) ใช้ค่าเริ่มต้น
  }
  setText('govGuildLv', level);
}

function renderAiPanel(k) {
  const ai = k.ai || {};
  const badge = setText('aiModelBadge', ai.enabled === false ? 'AI ปิด' : ai.manualPolicy ? 'ตั้งนโยบายเอง' : 'AI เปิด');
  setTone(badge, ai.enabled === false ? 'muted' : ai.manualPolicy ? 'warn' : 'ok');
  setTitle(badge, ai.manualPolicy ? 'คุณตั้งภาษี/ปันส่วนเอง AI จะไม่เปลี่ยน (คืนสิทธิ์ได้ในหน้าตั้งค่า)' : 'สถานะสมอง AI ของอาณาจักรนี้');

  setText('thoughtKingdom', `${k.color} ${k.name}`);
  const persona = setText('thoughtProviderBadge', personalityLabel(k));
  setTitle(persona, PERSONALITY_INFO[k.personality]?.desc ?? '');
  const plan = ai.memory?.plan?.label;
  setText('thoughtModelName', plan ? `กำลังสะสมทรัพยากรเพื่อ: ${plan}` : '');
  const src = setText('thoughtSourceBadge', k.statusText || 'พร้อม');
  setTone(src, /คิด/.test(k.statusText || '') ? 'warn' : 'muted');
  setTitle(src, k.statusText || '');
  setText('aiThoughtText', k.lastThought || '—');
  setText('aiLastAction', k.lastAction || '—');

  // ⚡ ใช้ได้เฉพาะอาณาจักรที่ผู้เล่นควบคุม (ออนไลน์) และเปิด AI อยู่ — เหตุผลอื่น (cooldown) มาจาก reason ของคำสั่ง
  const thinkBtn = document.getElementById('btnForceAiThink');
  if (thinkBtn) {
    const viewingOther = isOnline() && k.id !== myKingdomId();
    const blocked = viewingOther || ai.enabled === false;
    if (thinkBtn.disabled !== blocked) thinkBtn.disabled = blocked;
    setTitle(thinkBtn, viewingOther ? 'สั่งได้เฉพาะอาณาจักรของคุณ' : ai.enabled === false ? 'อาณาจักรนี้ปิด AI อยู่ (เปิดได้ในหน้าตั้งค่า)' : 'สั่งให้ AI ของอาณาจักรนี้คิดทันที');
  }
}

// ออนไลน์: ปุ่มคำสั่งในแผงซ้ายส่งคำสั่งของเมืองตัวเองเสมอ ถ้ากำลังดูเมืองอื่นให้ปิดไว้กันสับสน
function syncActionButtons(k) {
  const viewingOther = isOnline() && k.id !== myKingdomId();
  document.querySelectorAll('#panelResources .action-grid .btn').forEach((btn) => {
    if (btn.disabled !== viewingOther) btn.disabled = viewingOther;
    setTitle(btn, viewingOther ? 'สั่งได้เฉพาะอาณาจักรของคุณ' : btn.dataset.title || btn.title);
  });
}

// ---------------------------------------------------------------------------
// อัปเดตทั้งหมด
// ---------------------------------------------------------------------------
export function updateUI() {
  if (!gameState?.kingdoms) return;
  const ids = Object.keys(gameState.kingdoms);
  if (!ids.length) return;
  if (!gameState.kingdoms[gameState.activeKingdom]) gameState.activeKingdom = ids[0];
  const k = gameState.kingdoms[gameState.activeKingdom];
  const entries = Object.entries(gameState.kingdoms);
  const minutes = Number(gameState.minutes) || 0;
  const ctx = simulation.context();
  const crys = k.crystals || { small: 0, medium: 0, rare: 0 };

  // แถบบน — ออนไลน์ความเร็วมาจาก tick ของ server (admin เปลี่ยนได้) ทุกคนต้องเห็นว่าโลกหยุดอยู่หรือไม่
  setText('clockText', formatClock(minutes));
  setText('dayPhaseBadge', getDayPhaseInfo(minutes).label);
  const speedText = Number(gameState.speed) === 0 ? 'หยุด' : `${gameState.speed}x`;
  const speedEl = setText('speedLabel', isOnline() ? `ออนไลน์ • ${speedText}` : speedText);
  if (speedEl) {
    setTone(speedEl, Number(gameState.speed) === 0 ? 'warn' : 'muted');
    setTitle(speedEl, isOnline() ? 'ความเร็วของโลกออนไลน์ (ผู้ดูแลโลกเป็นคนตั้ง)' : 'ความเร็วปัจจุบัน');
  }
  syncSpeedButtons();
  setText('topDay', dayNumber(minutes));
  setText('seasonDisplay', (seasonOf(minutes) || SEASONS[0]).name);
  setText('topRegime', personalityLabel(k));
  setText('topPopBeds', `${k.pop}/${k.beds}`);
  setText('topHappiness', Math.round(k.happiness));
  setText('topSickCount', k.sickCount || 0);
  for (const key of RES_KEYS) setText(`top${RES_CAP[key]}`, fmtInt(k.resources?.[key]));
  setText('topCrystals', `${crys.small}/${crys.medium}/${crys.rare}`);
  setText('worldSeedDisplay', gameState.seed);
  setText('mapSizeBadge', `${gameState.mapSize}×${gameState.mapSize}`);

  // แผงซ้าย
  renderKingdomTabs(entries);
  setText('resKingdomName', k.name);
  for (const key of RES_KEYS) {
    setText(`res${RES_CAP[key]}`, fmtInt(k.resources?.[key]));
    formatRate(`rate${RES_CAP[key]}`, k.rates?.[key], rateTitle(k, key));
  }
  setText('resTerritoryCount', territoryCount(isoWorld, k.id));
  setText('resSickCount', k.sickCount || 0);
  setText('crysSmall', crys.small);
  setText('crysMed', crys.medium);
  setText('crysRare', crys.rare);
  syncActionButtons(k);
  renderGovernance(k, ctx);
  renderAiPanel(k);

  // แผงขวา
  setText('rightKingdomHeader', `${entries.length} อาณาจักร • แผนที่ ${gameState.mapSize}×${gameState.mapSize}`);
  renderKingdomList(entries);
  renderChatFeed(document.getElementById('liveAiChatFeed'), gameState.aiChatLogs, 8);
  syncChatComposer();
  renderInboxBadge();
}

/**
 * ป้าย "📨 N" บนปุ่มเจรจา (แถบบน): ข้อเสนอค้า/ที่ดินที่รอผู้เล่นตอบ (kingdom.diplo.inbox — ENGINE.md §17)
 * ออนไลน์ = อาณาจักรของบัญชีนี้ | คนเดียว = อาณาจักรที่เลือกอยู่ (หน้าต่างเจรจาแสดงคิวของอาณาจักรนั้น)
 */
function renderInboxBadge() {
  const badge = document.getElementById('inboxBadge');
  if (!badge) return;
  const kId = isOnline() ? myKingdomId() : gameState.activeKingdom;
  const inbox = kId ? gameState.kingdoms[kId]?.diplo?.inbox : null;
  // กรองแบบเดียวกับหน้าต่างเจรจา (modals.js ของผู้ช่วย3) ให้เลขบนป้ายตรงกับรายการที่เห็นเสมอ
  const n = Array.isArray(inbox) ? inbox.filter((o) => o && o.id && o.from).length : 0;
  if (badge.hidden !== (n === 0)) badge.hidden = n === 0;
  setText('inboxCount', n);
  const btn = badge.closest('button');
  setTitle(btn, n ? `มีข้อเสนอรอคุณตอบ ${n} รายการ — กดเพื่อดูและตอบ` : 'เจรจาแลกเปลี่ยนทรัพยากร');
}

/**
 * ปุ่มความเร็ว active ตรงกับ gameState.speed (เรียกจาก updateUI ทุกรอบ แต่เขียน DOM เฉพาะเมื่อค่าเปลี่ยน
 * เช่น ออนไลน์ admin เปลี่ยนความเร็ว → tick ส่งค่าใหม่มา) | force = เขียนใหม่แม้ค่าเดิม (events.js syncControls)
 */
let shownSpeed = null;
export function syncSpeedButtons(force = false) {
  const speed = Number(gameState.speed) || 0;
  if (!force && speed === shownSpeed) return;
  shownSpeed = speed;
  const activeId = speed === 0 ? 'btnPause' : `btn${speed}x`;
  document.querySelectorAll('.speed-btn').forEach((b) => {
    const isActive = b.id === activeId;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-pressed', String(isActive));
  });
}

export function selectKingdomTab(kId) {
  if (!gameState.kingdoms[kId]) return;
  gameState.activeKingdom = kId;
  isoWorld.focusKingdom(kId);
  updateZoomBadge();
  updateUI();
}

export function updateZoomBadge() {
  const badge = document.getElementById('zoomPercentBadge');
  if (badge) badge.textContent = `${Math.round(isoWorld.camera.zoom * 100)}%`;
}

/** พับ/กางแผง: สลับ class ให้ CSS และ aria-expanded ของปุ่มพับ (components/hud/CollapsiblePanel.tsx) */
export function togglePanelCollapse(panelId) {
  const el = document.getElementById(panelId);
  if (!el) return;
  const collapsed = el.classList.toggle('is-collapsed');
  const caret = el.querySelector('.collapse-caret');
  if (caret) {
    caret.setAttribute('aria-expanded', String(!collapsed));
    caret.textContent = collapsed ? '▶' : '▼';
  }
}

// ---------------------------------------------------------------------------
// "ทำไม AI ทำแบบนี้" — แสดงความต้องการและคะแนนทางเลือกใน genericModal
// ---------------------------------------------------------------------------
export function showAiExplanation() {
  const kId = gameState.activeKingdom;
  const k = gameState.kingdoms[kId];
  const modal = document.getElementById('genericModal');
  if (!k || !modal) return;
  let info = null;
  try {
    info = explainOptions(kId, 8);
  } catch (err) {
    console.error('[hud] explainOptions ผิดพลาด', err);
  }
  document.getElementById('genericModalTitle').textContent = `🧠 ทำไม AI ของ ${k.name} ถึงคิดแบบนี้`;
  const body = document.getElementById('genericModalBody');
  if (!info?.options?.length) {
    body.innerHTML = '<p class="empty-state">ยังไม่มีข้อมูลการคิดของอาณาจักรนี้</p>';
  } else {
    const maxU = Math.max(...info.options.map((o) => Number(o.utility) || 0), 0.0001);
    const needs = Object.entries(info.needs || {})
      .filter(([, v]) => typeof v === 'number')
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    body.innerHTML = `
      <div class="card"><div class="card-body">
        <span class="card-title">${escapeHtml(personalityLabel(k))}</span>
        <span class="card-desc">${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}</span>
        <span class="card-meta">${k.ai?.enabled === false ? 'อาณาจักรนี้ปิด AI อยู่ ตารางด้านล่างคือสิ่งที่ AI จะเลือกถ้าเปิด' : 'คะแนน = ความต้องการ × ความเหมาะกับระบอบการปกครอง (ไม่รวมการสุ่มเล็กน้อย)'}</span>
      </div></div>
      ${needs.length ? `<h4 class="section-title">ความต้องการตอนนี้</h4>
      <div class="cluster">${needs.map(([key, v]) => `<span class="pill ${v >= 0.66 ? 'pill-danger' : v >= 0.33 ? 'pill-warn' : 'pill-muted'}">${escapeHtml(needLabel(key))} ${Math.round(v * 100)}%</span>`).join('')}</div>` : ''}
      <h4 class="section-title">ทางเลือกที่ AI ให้คะแนนสูงสุด</h4>
      <div class="stack">${info.options.map((o) => `
        <div class="card"><div class="card-body">
          <span class="card-title">${escapeHtml(o.label || o.key)}</span>
          <div class="meter"><div class="meter-fill meter-ok" style="--value:${Math.round(((Number(o.utility) || 0) / maxU) * 100)}%"></div></div>
          <span class="card-meta">คะแนน ${escapeHtml(o.utility)}${o.drivers?.length ? ` • เพราะต้องการ${escapeHtml(o.drivers.slice(0, 3).map((d) => needLabel(Array.isArray(d) ? d[0] : d)).join(', '))}` : ''}</span>
        </div></div>`).join('')}
      </div>`;
  }
  modal.classList.remove('hidden');
}
