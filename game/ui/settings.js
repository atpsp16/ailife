// ผู้ดูแล: ผู้ช่วย1 — หน้าตั้งค่า, หน้าโลกใหม่ และส่วนของโหมดออนไลน์ (แถบสถานะ, เลือกอาณาจักร, ให้ AI ดูแลตอนออฟไลน์)
// - หน้าตั้งค่า (§19 1 ผู้เล่น = 1 เมือง): แก้ได้เฉพาะเมืองผู้เล่น = ชื่อ (≤40), ระบอบ, โหมด AI, คืนสิทธิ์ภาษี/ปันส่วน/แรงงาน/ล่ามอน
//   คู่แข่งอ่านอย่างเดียว | ขั้นสูง = ความถี่การคิดของ AI (คนเดียว) | ออนไลน์ = ให้ AI ดูแลตอนออฟไลน์
// - หน้าโลกใหม่: จำนวนเมือง, ขนาดแผนที่, ทรัพยากรเริ่มต้น, seed, เมืองของคุณ + โหมด AI, ชื่อ/ระบอบต่อเมือง (ค่าที่พิมพ์ไม่หาย)
// - คำสั่งทุกตัวลงเมืองผู้เล่นเสมอ (dispatchCommand ไม่รับ kingdomId แล้ว)
import { KINGDOM_IDS, KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { PERSONALITY_IDS, PERSONALITY_INFO } from '@/game/ai/personalities';
import { MAX_KINGDOM_NAME } from '@/game/core/defaults';
import { AI_INTERVAL_OPTIONS, aiConfig, gameState, setAiConfig } from '@/game/core/state';
import { dispatchCommand, isOnline, myKingdomId } from '@/game/client/dispatch';
import { startLocalWorld } from '@/game/client/local';
import { getSession, setAiWhenOffline } from '@/game/client/session';
import { showToast } from '@/game/ui/toast';
import { actionAttr, escapeHtml, kColorStyle } from '@/game/utils/dom';
import { AI_MODE_LABELS } from '@/game/commands/kingdom';
import { aiModeOf, manualOf } from '@/game/ai/mode';
import { isoWorld } from '@/game/world/IsometricWorld';

const MAP_SIZES = [28, 40, 48, 64];
/** ระดับความยาก (§21, คำศัพท์ §16) = ความเก่งของ AI คู่แข่ง */
const AI_DIFFICULTY_LABELS = { easy: 'ง่าย', normal: 'ปกติ', hard: 'ยาก' };
const INTERVAL_LABELS = { 0.25: 'ทุก 6 ชั่วโมงในเกม (คิดถี่มาก)', 0.5: 'ทุก 12 ชั่วโมงในเกม', 1: 'ทุก 1 วันในเกม', 2: 'ทุก 2 วันในเกม' };

const $ = (id) => document.getElementById(id);
const showModal = (id) => $(id)?.classList.remove('hidden');
const hideModal = (id) => $(id)?.classList.add('hidden');
const cleanName = (v, fallback) => [...String(v ?? '').trim()].slice(0, MAX_KINGDOM_NAME).join('') || fallback;

function personalityOptions(current) {
  return PERSONALITY_IDS.map((id) => `<option value="${escapeHtml(id)}"${id === current ? ' selected' : ''}>${escapeHtml(PERSONALITY_INFO[id].label)}</option>`).join('');
}

// ===========================================================================
// หน้าตั้งค่า (§19): การ์ด "👑 อาณาจักรของคุณ" อันเดียวที่แก้ได้ + คู่แข่งอ่านอย่างเดียว + ขั้นสูง
// ===========================================================================
// โหมด AI ของเมืองผู้เล่น (ป้ายหลักจาก game/commands/kingdom.js — ข้อความเดียวกับบันทึกเมือง)
const MODE_ORDER = ['advisor', 'off', 'auto'];
const MODE_HINTS = {
  advisor: 'AI ทำงานจุกจิกให้ (จุดเน้นแรงงาน ล่ามอน รักษาคนป่วย ซื้ออาหารตอนอด) ส่วนเรื่องใหญ่จะเสนอในการ์ด "ที่ปรึกษาแนะนำ" ให้คุณกด "ทำเลย"',
  off: 'AI ไม่ทำอะไรเลย คุณสั่งเองทุกอย่าง',
  auto: 'AI ตัดสินใจทุกอย่างแทนคุณ (นั่งดูเมืองเติบโตเอง)',
};
const MANUAL_NAMES = { tax: 'ภาษี', ration: 'ปันส่วน', labor: 'จุดเน้นแรงงาน', hunt: 'ล่ามอนสเตอร์' };

function modeOptions(current, { online, prefix }) {
  return MODE_ORDER.filter((m) => !(online && m === 'auto')).map((m) => `
    <label class="mode-option${m === current ? ' is-selected' : ''}">
      <input type="radio" name="${escapeHtml(prefix)}_aiMode" value="${m}"${m === current ? ' checked' : ''}>
      <span class="mode-text">
        <span class="field-label">${escapeHtml(AI_MODE_LABELS[m] ?? m)}${m === 'advisor' ? ' <span class="pill pill-ok">แนะนำ</span>' : ''}</span>
        <span class="hint">${escapeHtml(MODE_HINTS[m])}</span>
      </span>
    </label>`).join('');
}

function myKingdomCard(kId, k) {
  const pal = KINGDOM_PALETTES[kId] || KINGDOM_PALETTES.K1;
  const online = isOnline();
  const manual = Object.entries(manualOf(k)).filter(([, v]) => v).map(([key]) => MANUAL_NAMES[key]);
  return `
    <div class="kingdom-config-card is-mine" ${kColorStyle(k.hex || pal.color)} data-kingdom-card="${escapeHtml(kId)}">
      <div class="cluster">
        <span class="card-title">${escapeHtml(k.color || pal.emoji)} ${escapeHtml(k.name)} <span class="k-you">👑 อาณาจักรของคุณ</span></span>
      </div>
      <div class="kingdom-config-grid settings-grid-2">
        <label class="field">
          <span class="field-label">ชื่ออาณาจักร</span>
          <input type="text" id="cfg_name" value="${escapeHtml(k.name)}" maxlength="${MAX_KINGDOM_NAME}" placeholder="${escapeHtml(pal.defaultName)}">
        </label>
        <label class="field">
          <span class="field-label">ระบอบการปกครอง</span>
          <select id="cfg_personality" title="${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}">${personalityOptions(k.personality)}</select>
        </label>
      </div>
      <p class="hint persona-desc" id="cfg_persona_desc">${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}</p>
      <fieldset class="mode-group">
        <legend class="field-label">โหมด AI ของเมืองคุณ</legend>
        ${modeOptions(aiModeOf(k), { online, prefix: 'cfg' })}
        ${online ? '<p class="hint">โลกออนไลน์: ตอนคุณออฟไลน์ใช้สวิตช์ "ให้ AI ดูแลเมืองตอนคุณออฟไลน์" ด้านล่าง</p>' : ''}
      </fieldset>
      ${manual.length
        ? `<div class="manual-row">
            <span class="hint text-warn">คุณตั้ง${escapeHtml(manual.join(', '))}เอง — AI จะไม่เปลี่ยนเรื่องเหล่านี้</span>
            <button type="button" class="btn btn-sm" ${actionAttr('resetManualPolicy')}>คืนสิทธิ์ให้ AI ดูแล</button>
          </div>`
        : '<p class="hint">ภาษี ปันส่วน จุดเน้นแรงงาน และการล่ามอน: AI ปรับให้ตามโหมด (ถ้าคุณตั้งเองที่หมวดนโยบาย AI จะไม่ทับ)</p>'}
    </div>`;
}

function rivalRow(kId, k) {
  const online = isOnline();
  const who = online ? (k.owner?.name ? `👤 ${k.owner.name}` : '🤖 AI ดูแล') : '🤖 AI เล่นเอง';
  return `
    <div class="rival-setting" ${kColorStyle(k.hex)}>
      <span class="k-dot" aria-hidden="true"></span>
      <strong>${escapeHtml(k.name)}</strong>
      <span class="hint">${escapeHtml(PERSONALITY_INFO[k.personality]?.label ?? k.regime ?? '')}</span>
      <span class="pill pill-muted">${escapeHtml(who)}</span>
    </div>`;
}

/** เปิดหน้าตั้งค่า (modals.js ของผู้ช่วย3 เรียกชื่อนี้ตอน openModal('settingsModal')) */
export function openSettingsModal() {
  const mine = myKingdomId();
  const container = $('perKingdomSettingsContainer');
  if (container) {
    const k = mine ? gameState.kingdoms[mine] : null;
    container.innerHTML = k
      ? myKingdomCard(mine, k)
      : '<p class="empty-state">คุณยังไม่มีอาณาจักรในโลกนี้ เลือกอาณาจักรก่อนแล้วจึงตั้งค่าได้</p>';
    const sel = $('cfg_personality');
    if (sel) {
      sel.onchange = () => {
        const desc = $('cfg_persona_desc');
        if (desc) desc.textContent = PERSONALITY_INFO[sel.value]?.desc ?? '';
        sel.title = PERSONALITY_INFO[sel.value]?.desc ?? '';
      };
    }
    // ไฮไลต์ตัวเลือกโหมดที่เลือกอยู่
    container.querySelectorAll('input[name="cfg_aiMode"]').forEach((r) => {
      r.onchange = () => container.querySelectorAll('.mode-option').forEach((o) => o.classList.toggle('is-selected', o.contains(r) && r.checked));
    });
  }
  const rivals = $('rivalSettingsContainer');
  if (rivals) {
    const others = Object.entries(gameState.kingdoms).filter(([id]) => id !== mine);
    rivals.innerHTML = others.length ? others.map(([id, k]) => rivalRow(id, k)).join('') : '<p class="hint">ไม่มีเมืองอื่นในโลกนี้</p>';
  }

  const interval = $('aiIntervalSelect');
  if (interval) {
    interval.innerHTML = AI_INTERVAL_OPTIONS.map((v) => `<option value="${v}"${v === aiConfig.decisionInterval ? ' selected' : ''}>${escapeHtml(INTERVAL_LABELS[v] ?? `ทุก ${v} วัน`)}</option>`).join('');
    interval.disabled = isOnline();
  }
  const intervalHint = $('aiIntervalHint');
  if (intervalHint) intervalHint.textContent = isOnline() ? 'โลกออนไลน์: เซิร์ฟเวอร์เป็นคนกำหนดความถี่การคิดของทุกอาณาจักร' : 'ความถี่ที่ AI ของทุกอาณาจักร (รวมที่ปรึกษาของคุณ) คิดและตัดสินใจเอง';

  const onlineSection = $('onlineSettingsSection');
  if (onlineSection) onlineSection.hidden = !isOnline();
  const toggle = $('aiWhenOfflineToggle');
  if (toggle) toggle.checked = Boolean(getSession().you?.aiWhenOffline);
  // ซีซั่น (§21, worldInfo ของ ai-01): ป้ายซีซั่นปัจจุบัน + ปุ่มผลซีซั่นก่อน (แสดงเฉพาะเมื่อมีค่า)
  const info = isOnline() ? getSession().worldInfo : null;
  const seasonLabel = $('worldSeasonLabel');
  if (seasonLabel) {
    seasonLabel.hidden = !(info?.season != null);
    seasonLabel.textContent = info?.season != null ? `${info.name ? `${info.name} • ` : ''}ซีซั่น ${info.season}` : '';
  }
  const lastBtn = $('btnLastSeason');
  if (lastBtn) {
    lastBtn.hidden = !info?.lastSeason;
    if (info?.lastSeason?.season != null) lastBtn.textContent = `🏆 ผลซีซั่น ${info.lastSeason.season}`;
  }

  showModal('settingsModal');
}

/**
 * ปุ่ม "บันทึกการตั้งค่า": ส่ง configureKingdom ของเมืองผู้เล่นเฉพาะช่องที่แก้จริง (คำสั่งลงเมืองผู้เล่นเสมอ)
 * ออนไลน์ห้ามเลือก "ให้ AI เล่นแทน" (ไม่มีตัวเลือกให้กดอยู่แล้ว)
 */
export async function saveSettings() {
  const online = isOnline();
  const mine = myKingdomId();
  const k = mine ? gameState.kingdoms[mine] : null;
  let sent = false;
  let failed = false;
  if (k && $('cfg_name')) {
    const patch = {};
    const name = cleanName($('cfg_name')?.value, k.name);
    if (name !== k.name) patch.name = name;
    const personality = $('cfg_personality')?.value;
    if (PERSONALITY_IDS.includes(personality) && personality !== k.personality) patch.personality = personality;
    const mode = document.querySelector('input[name="cfg_aiMode"]:checked')?.value;
    if (MODE_ORDER.includes(mode) && mode !== aiModeOf(k) && !(online && mode === 'auto')) patch.aiMode = mode;
    if (Object.keys(patch).length) {
      sent = true;
      // ผลลัพธ์ (สำเร็จ/เหตุผลที่ทำไม่ได้) แสดงเป็น toast โดยตัวรันคำสั่งอยู่แล้ว
      const res = await dispatchCommand('configureKingdom', patch);
      if (!res?.ok) failed = true;
    }
  }

  let intervalChanged = false;
  if (!online) {
    const interval = Number($('aiIntervalSelect')?.value);
    if (AI_INTERVAL_OPTIONS.includes(interval) && interval !== aiConfig.decisionInterval) {
      setAiConfig({ decisionInterval: interval });
      intervalChanged = true;
      showToast(`⏱️ AI จะคิด${INTERVAL_LABELS[interval] ?? ''}`, 'ok');
    }
  }
  if (!sent && !intervalChanged) showToast('ไม่มีการตั้งค่าที่เปลี่ยน', 'info');
  // บันทึกไม่ผ่าน = เปิดหน้าต่างค้างไว้ให้แก้ (ค่าเดิมยังอยู่ในฟอร์ม)
  if (!failed) hideModal('settingsModal');
}

/** คืนสิทธิ์ภาษี/ปันส่วน/แรงงาน/ล่ามอนให้ AI ของเมืองผู้เล่น (configureKingdom { resetManual: true }) */
export async function resetManualPolicy() {
  if (!myKingdomId()) return;
  await dispatchCommand('configureKingdom', { resetManual: true });
  if (!$('settingsModal')?.classList.contains('hidden')) openSettingsModal();
}

// ===========================================================================
// หน้าโลกใหม่: เลือกเมืองของคุณ + โหมด AI | เมืองอื่นตั้งชื่อ/ระบอบได้ (AI เล่นเองเสมอ)
// ===========================================================================
// ค่าที่ผู้เล่นพิมพ์ไว้ต่อเมือง จำไว้ตอนเปลี่ยนจำนวนเมือง (QA ผู้ช่วย2 ข้อ 14)
const draft = {};
let draftPlayer = null;
let draftMode = 'advisor';

function rememberDraft() {
  document.querySelectorAll('[data-new-kingdom]').forEach((row) => {
    const kId = row.dataset.newKingdom;
    draft[kId] = { name: $(`new_${kId}_name`)?.value ?? '', personality: $(`new_${kId}_personality`)?.value };
  });
  const p = document.querySelector('input[name="newPlayerKingdom"]:checked')?.value;
  if (p) draftPlayer = p;
  const m = document.querySelector('input[name="new_aiMode"]:checked')?.value;
  if (MODE_ORDER.includes(m)) draftMode = m;
}

function newWorldRow(kId, playerId) {
  const pal = KINGDOM_PALETTES[kId];
  const d = draft[kId] || {};
  const personality = d.personality || pal.personality;
  const isPlayer = kId === playerId;
  return `
    <div class="kingdom-config-card${isPlayer ? ' is-mine' : ''}" ${kColorStyle(pal.color)} data-new-kingdom="${escapeHtml(kId)}">
      <div class="cluster">
        <label class="player-pick">
          <input type="radio" name="newPlayerKingdom" value="${escapeHtml(kId)}"${isPlayer ? ' checked' : ''}>
          <span class="card-title">${escapeHtml(pal.emoji)} อาณาจักรที่ ${escapeHtml(KINGDOM_IDS.indexOf(kId) + 1)}</span>
        </label>
        ${isPlayer ? '<span class="k-you">👑 เมืองของคุณ</span>' : '<span class="pill pill-muted">🤖 AI เล่นเอง</span>'}
      </div>
      <div class="kingdom-config-grid settings-grid-2">
        <label class="field">
          <span class="field-label">ชื่ออาณาจักร</span>
          <input type="text" id="new_${escapeHtml(kId)}_name" value="${escapeHtml(d.name ?? '')}" maxlength="${MAX_KINGDOM_NAME}" placeholder="${escapeHtml(pal.defaultName)}">
        </label>
        <label class="field">
          <span class="field-label">ระบอบการปกครอง</span>
          <select id="new_${escapeHtml(kId)}_personality">${personalityOptions(personality)}</select>
        </label>
      </div>
    </div>`;
}

/** วาดแถวตั้งค่าเมืองตามจำนวนที่เลือก (ค่าที่พิมพ์ไว้ไม่หาย) + โหมด AI ของเมืองผู้เล่น */
export function renderNewWorldKingdomRows(count) {
  rememberDraft();
  const n = Math.min(KINGDOM_IDS.length, Math.max(2, Number(count) || 3));
  const ids = KINGDOM_IDS.slice(0, n);
  if (!ids.includes(draftPlayer)) draftPlayer = ids[0];
  const container = $('newWorldKingdomsSetup');
  if (container) {
    container.innerHTML = `
      <fieldset class="mode-group">
        <legend class="field-label">โหมด AI ของเมืองคุณ</legend>
        ${modeOptions(draftMode, { online: false, prefix: 'new' })}
      </fieldset>
      <p class="hint">เลือกเมืองของคุณด้วยวงกลมหน้าชื่อ (เล่นได้ 1 เมือง) — เมืองอื่น AI เล่นเองเสมอ</p>
      ${ids.map((id) => newWorldRow(id, draftPlayer)).join('')}`;
    // เปลี่ยนเมืองของคุณ/โหมด → วาดป้ายใหม่ (ค่าที่พิมพ์ไม่หาย)
    container.querySelectorAll('input[name="newPlayerKingdom"], input[name="new_aiMode"]').forEach((r) => {
      r.onchange = () => renderNewWorldKingdomRows(n);
    });
  }
}

/** เปิดหน้าโลกใหม่ (modals.js ของผู้ช่วย3 เรียกชื่อนี้ตอน openModal('newGameModal')) */
export function openNewWorldModal() {
  const countSel = $('newKingdomCountSelect');
  const sizeSel = $('newMapSizeSelect');
  if (sizeSel) {
    sizeSel.innerHTML = MAP_SIZES.map((s) => `<option value="${s}"${s === gameState.mapSize ? ' selected' : ''}>${{ 28: 'เล็ก', 40: 'กลาง', 48: 'ใหญ่', 64: 'มหึมา' }[s]} (${s} × ${s} ช่อง)</option>`).join('');
  }
  // ครั้งแรกที่เปิด ให้แถวเริ่มจากค่าของโลกปัจจุบัน (เมืองของคุณ + โหมดเดิม)
  if (!document.querySelector('[data-new-kingdom]')) {
    for (const [kId, k] of Object.entries(gameState.kingdoms)) draft[kId] ??= { name: k.name, personality: k.personality };
    const mine = myKingdomId();
    if (mine) {
      draftPlayer = mine;
      const mode = aiModeOf(gameState.kingdoms[mine]);
      draftMode = MODE_ORDER.includes(mode) ? mode : 'advisor';
    }
    if (countSel) countSel.value = String(Math.min(5, Math.max(2, Object.keys(gameState.kingdoms).length)));
  }
  renderNewWorldKingdomRows(Number(countSel?.value) || 3);
  showModal('newGameModal');
}

/** ปุ่ม "สร้างโลกใหม่ทันที" (โหมดคนเดียวเท่านั้น) */
export function createNewWorld() {
  if (isOnline()) {
    showToast('โลกออนไลน์สร้างใหม่จากหน้านี้ไม่ได้', 'warn');
    return;
  }
  rememberDraft();
  const count = Math.min(KINGDOM_IDS.length, Math.max(2, Number($('newKingdomCountSelect')?.value) || 3));
  const mapSize = MAP_SIZES.includes(Number($('newMapSizeSelect')?.value)) ? Number($('newMapSizeSelect').value) : 48;
  const difficulty = $('startDifficulty')?.value || 'normal';
  // §21 ความเก่งของ AI คู่แข่ง (gameState.aiDifficulty) — แยกจาก difficulty (= ทรัพยากรเริ่มต้น)
  const aiDifficulty = AI_DIFFICULTY_LABELS[$('aiDifficultySelect')?.value] ? $('aiDifficultySelect').value : 'normal';
  const seedText = $('newSeedInput')?.value.trim() ?? '';
  const seed = seedText ? (Number.isFinite(Number(seedText)) ? Number(seedText) : seedText) : undefined;
  const ids = KINGDOM_IDS.slice(0, count);
  const kingdoms = ids.map((id) => ({
    id,
    name: cleanName(draft[id]?.name, KINGDOM_PALETTES[id].defaultName),
    personality: PERSONALITY_IDS.includes(draft[id]?.personality) ? draft[id].personality : KINGDOM_PALETTES[id].personality,
  }));
  const playerKingdom = ids.includes(draftPlayer) ? draftPlayer : ids[0];

  try {
    startLocalWorld(isoWorld, { seed, mapSize, kingdoms, difficulty, aiDifficulty, playerKingdom, playerAiMode: draftMode });
  } catch (err) {
    console.error('[settings] สร้างโลกใหม่ไม่สำเร็จ', err);
    showToast('สร้างโลกใหม่ไม่สำเร็จ ลองใหม่อีกครั้ง', 'danger');
    return;
  }
  hideModal('newGameModal');
  const myName = gameState.kingdoms[playerKingdom]?.name ?? playerKingdom;
  showToast(`🌍 สร้างโลกใหม่แล้ว: คุณคือ ${myName} • ${count} อาณาจักร • ${mapSize}×${mapSize} ช่อง • ความยาก${AI_DIFFICULTY_LABELS[aiDifficulty]} • รหัสแผนที่ ${gameState.seed}`, 'ok');
}

// ===========================================================================
// โหมดออนไลน์: แถบสถานะการเชื่อมต่อ + เลือกอาณาจักร
// ===========================================================================
const STATUS_VIEW = {
  local: { pill: 'โหมดคนเดียว', tone: 'pill-muted' },
  connecting: { pill: 'กำลังเชื่อมต่อ…', tone: 'pill-info', banner: 'info', text: 'กำลังเชื่อมต่อโลกออนไลน์…' },
  online: { pill: 'ออนไลน์', tone: 'pill-ok' },
  reconnecting: { pill: 'กำลังต่อใหม่…', tone: 'pill-warn', banner: 'warn', text: 'การเชื่อมต่อหลุด กำลังเชื่อมต่อใหม่…' },
  'signed-out': { pill: 'ยังไม่เข้าสู่ระบบ', tone: 'pill-danger', banner: 'danger', text: 'กรุณาเข้าสู่ระบบก่อนเล่นออนไลน์' },
  closed: { pill: 'ตัดการเชื่อมต่อแล้ว', tone: 'pill-muted', banner: 'info', text: 'ตัดการเชื่อมต่อแล้ว' },
  error: { pill: 'เชื่อมต่อไม่ได้', tone: 'pill-danger', banner: 'danger', text: 'เชื่อมต่อโลกออนไลน์ไม่สำเร็จ' },
};

let claimShownOnce = false;

/** วาดสถานะออนไลน์ (game/ui/events.js สมัครฟัง subscribeSession แล้วเรียกฟังก์ชันนี้) */
export function renderSession(session = getSession()) {
  const online = session.mode === 'online';
  document.documentElement.dataset.mode = online ? 'online' : 'local';
  // admin ของโลกออนไลน์กดความเร็วได้ (CSS .admin-or-local แสดงเมื่อเล่นคนเดียวหรือเป็น admin)
  document.documentElement.dataset.worldAdmin = String(online && session.you?.role === 'admin');
  const view = session.status === 'error' && session.reason === 'outdated'
    ? { pill: 'มีเวอร์ชันใหม่', tone: 'pill-warn', banner: 'warn', text: 'เกมมีเวอร์ชันใหม่ กรุณาโหลดหน้าใหม่' }
    : STATUS_VIEW[session.status] || STATUS_VIEW.error;

  const pill = $('netStatusPill');
  if (pill) {
    const mine = session.you?.kingdomId ? gameState.kingdoms[session.you.kingdomId]?.name : '';
    pill.textContent = session.status === 'online' && mine ? `ออนไลน์ • ${mine}` : view.pill;
    pill.className = `pill net-pill ${view.tone}`;
    pill.title = online ? (session.message || view.text || 'เชื่อมต่อโลกถาวรแล้ว') : 'เกมทำงานในเบราว์เซอร์นี้ (เล่นคนเดียว)';
  }

  const banner = $('netBanner');
  if (banner) {
    let tone = view.banner;
    let html = '';
    if (online && session.status === 'online' && !session.you?.kingdomId) {
      tone = 'info';
      html = `<span>คุณกำลังดูโลกนี้ในฐานะผู้ชม</span>
        <button type="button" class="btn btn-sm btn-primary" ${actionAttr('openClaimModal')}>เลือกอาณาจักร</button>`;
    } else if (tone) {
      const msg = escapeHtml(session.message || view.text);
      // เวอร์ชันโปรโตคอลไม่ตรง (เซิร์ฟเวอร์อัปเดตระหว่างที่แท็บเปิดค้าง): ลองต่อใหม่ไม่หาย ต้องโหลดหน้าเพื่อได้โค้ดใหม่
      const outdated = session.status === 'error' && session.reason === 'outdated';
      const extra = session.status === 'signed-out'
        ? '<a class="btn btn-sm btn-primary" href="/login">เข้าสู่ระบบ</a><a class="btn btn-sm btn-ghost" href="/">เล่นคนเดียว</a>'
        : outdated
          ? `<a class="btn btn-sm btn-primary" href="${escapeHtml(window.location.pathname + window.location.search)}">โหลดหน้าใหม่</a>`
          : session.status === 'error' || session.status === 'closed'
            ? '<a class="btn btn-sm" href="/?mode=online">ลองใหม่</a><a class="btn btn-sm btn-ghost" href="/">เล่นคนเดียว</a>'
            : '';
      html = `${session.status === 'connecting' || session.status === 'reconnecting' ? '<span class="spinner" aria-hidden="true"></span>' : ''}<span>${msg}</span>${extra}`;
    }
    banner.hidden = !html;
    if (html) {
      banner.className = `net-banner tone-${tone}`;
      if (banner.dataset.html !== html) {
        banner.innerHTML = html;
        banner.dataset.html = html;
      }
    }
  }

  // เข้าโลกแล้วยังไม่มีอาณาจักร: เปิดหน้าต่างเลือกอาณาจักรให้ครั้งแรกอัตโนมัติ
  if (online && session.status === 'online' && !session.you?.kingdomId && !claimShownOnce) {
    claimShownOnce = true;
    openClaimModal();
  }
  if (session.you?.kingdomId && !$('claimModal')?.classList.contains('hidden')) hideModal('claimModal');

  const toggle = $('aiWhenOfflineToggle');
  if (toggle && document.activeElement !== toggle) toggle.checked = Boolean(session.you?.aiWhenOffline);
}

/** หน้าต่าง "เลือกอาณาจักร" (ออนไลน์) */
export function openClaimModal() {
  const session = getSession();
  const list = $('claimKingdomList');
  if (!list) return;
  const free = new Set(session.freeKingdoms || []);
  const entries = Object.entries(gameState.kingdoms);
  list.innerHTML = entries.length
    ? entries.map(([id, k]) => {
      const taken = !free.has(id);
      return `
      <div class="card card-row claim-card${taken ? ' is-taken' : ''}" ${kColorStyle(k.hex)}>
        <div class="card-body">
          <span class="card-title">${escapeHtml(k.color)} ${escapeHtml(k.name)} <span class="pill pill-muted">${escapeHtml(PERSONALITY_INFO[k.personality]?.label ?? k.regime)}</span></span>
          <span class="card-desc">${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}</span>
          <span class="card-meta">👥 ${escapeHtml(k.pop)}/${escapeHtml(k.beds)} คน/เตียง • 😊 ${escapeHtml(Math.round(k.happiness))} • 🪙 ${escapeHtml(Math.floor(k.resources?.gold ?? 0))} ทอง${k.owner?.name ? ` • เจ้าของ: ${escapeHtml(k.owner.name)}` : ''}</span>
        </div>
        <div class="card-actions">
          ${taken
            ? `<span class="pill pill-muted">${k.owner?.name ? 'มีเจ้าของแล้ว' : 'ไม่ว่าง'}</span>`
            : `<button type="button" class="btn btn-primary" ${actionAttr('claimKingdom', id)}>ครอบครองอาณาจักรนี้</button>`}
        </div>
      </div>`;
    }).join('')
    : '<p class="empty-state">ยังไม่ได้รับข้อมูลโลก</p>';
  const hint = $('claimKingdomHint');
  if (hint) hint.textContent = free.size ? `ว่างอยู่ ${free.size} อาณาจักร • เลือกได้ 1 อาณาจักรต่อบัญชี • AI จะดูแลอาณาจักรที่ไม่มีเจ้าของแทน` : 'ตอนนี้ไม่มีอาณาจักรว่าง คุณยังดูโลกนี้ในฐานะผู้ชมได้';
  showModal('claimModal');
}

/** สวิตช์ "ให้ AI ดูแลเมืองตอนออฟไลน์" (ออนไลน์) */
export function onAiWhenOfflineChange(checked) {
  setAiWhenOffline(Boolean(checked));
  showToast(checked ? '🤖 AI จะดูแลเมืองของคุณตอนคุณออฟไลน์' : 'ปิดแล้ว: เมืองจะไม่ทำอะไรเองตอนคุณออฟไลน์', 'info');
}
