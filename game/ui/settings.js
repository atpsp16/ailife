// ผู้ดูแล: ผู้ช่วย1 — หน้าตั้งค่า, หน้าโลกใหม่ และส่วนของโหมดออนไลน์ (แถบสถานะ, เลือกอาณาจักร, ให้ AI ดูแลตอนออฟไลน์)
// - หน้าตั้งค่า: ต่อเมือง = ชื่อ (≤40), บุคลิก, เปิด/ปิด AI, คืนสิทธิ์นโยบายให้ AI | ส่วนกลาง = ความถี่การคิด (เฉพาะโหมดคนเดียว)
// - หน้าโลกใหม่: จำนวนเมือง, ขนาดแผนที่, ทรัพยากรเริ่มต้น, seed, ชื่อ/บุคลิก/AI ต่อเมือง — เปลี่ยนจำนวนเมืองแล้วค่าที่พิมพ์ไม่หาย
// - ออนไลน์: แก้ได้เฉพาะเมืองของตัวเองผ่าน dispatchCommand('configureKingdom') (server เป็นเจ้าของ state)
import { KINGDOM_IDS, KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { PERSONALITY_IDS, PERSONALITY_INFO } from '@/game/ai/personalities';
import { MAX_KINGDOM_NAME } from '@/game/core/defaults';
import { AI_INTERVAL_OPTIONS, aiConfig, gameState, setAiConfig } from '@/game/core/state';
import { dispatchCommand, isOnline, myKingdomId } from '@/game/client/dispatch';
import { startLocalWorld } from '@/game/client/local';
import { getSession, setAiWhenOffline } from '@/game/client/session';
import { showToast } from '@/game/ui/toast';
import { actionAttr, escapeHtml, kColorStyle } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';

const MAP_SIZES = [28, 40, 48, 64];
const INTERVAL_LABELS = { 0.25: 'ทุก 6 ชั่วโมงในเกม (คิดถี่มาก)', 0.5: 'ทุก 12 ชั่วโมงในเกม', 1: 'ทุก 1 วันในเกม', 2: 'ทุก 2 วันในเกม' };

const $ = (id) => document.getElementById(id);
const showModal = (id) => $(id)?.classList.remove('hidden');
const hideModal = (id) => $(id)?.classList.add('hidden');
const cleanName = (v, fallback) => [...String(v ?? '').trim()].slice(0, MAX_KINGDOM_NAME).join('') || fallback;

function personalityOptions(current) {
  return PERSONALITY_IDS.map((id) => `<option value="${escapeHtml(id)}"${id === current ? ' selected' : ''}>${escapeHtml(PERSONALITY_INFO[id].label)}</option>`).join('');
}

/** สวิตช์เปิด/ปิด (input checkbox ที่ CSS วาดเป็นสวิตช์: styles/controls.css .switch) */
function switchField(id, checked, label, hint = '', { disabled = false } = {}) {
  return `
    <label class="switch-field" for="${escapeHtml(id)}">
      <input type="checkbox" class="switch" id="${escapeHtml(id)}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>
      <span class="switch-text"><span class="field-label">${escapeHtml(label)}</span>${hint ? `<span class="hint">${escapeHtml(hint)}</span>` : ''}</span>
    </label>`;
}

// ===========================================================================
// หน้าตั้งค่า
// ===========================================================================
function settingsCard(kId, k, { editable }) {
  const pal = KINGDOM_PALETTES[kId] || KINGDOM_PALETTES.K1;
  const ai = k.ai || {};
  const lock = editable ? '' : ' disabled';
  const owner = isOnline() ? (k.owner?.name ? `👤 ${k.owner.name}` : '🤖 AI ดูแล') : '';
  return `
    <div class="kingdom-config-card" ${kColorStyle(k.hex || pal.color)} data-kingdom-card="${escapeHtml(kId)}">
      <div class="cluster">
        <span class="card-title">${escapeHtml(k.color || pal.emoji)} ${escapeHtml(k.name)}${owner ? ` <span class="pill pill-muted">${escapeHtml(owner)}</span>` : ''}</span>
        ${ai.manualPolicy
          ? `<span class="hint text-warn">คุณตั้งภาษี/ปันส่วนเอง AI จะไม่เปลี่ยน</span>
             <button type="button" class="btn btn-sm"${lock} ${actionAttr('resetManualPolicy', kId)}>คืนสิทธิ์นโยบายให้ AI</button>`
          : '<span class="hint">AI ตั้งภาษีและปันส่วนเอง</span>'}
      </div>
      <div class="kingdom-config-grid settings-grid">
        <label class="field">
          <span class="field-label">ชื่ออาณาจักร</span>
          <input type="text" id="cfg_${escapeHtml(kId)}_name" value="${escapeHtml(k.name)}" maxlength="${MAX_KINGDOM_NAME}" placeholder="${escapeHtml(pal.defaultName)}"${lock}>
        </label>
        <label class="field">
          <span class="field-label">ระบอบการปกครอง</span>
          <select id="cfg_${escapeHtml(kId)}_personality" title="${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}"${lock}>${personalityOptions(k.personality)}</select>
        </label>
        ${isOnline()
          ? '<p class="hint">โลกออนไลน์: ตอนคุณออนไลน์คุณสั่งการเอง ตอนออฟไลน์ใช้สวิตช์ "ให้ AI ดูแลเมืองตอนคุณออฟไลน์" ด้านล่าง</p>'
          : switchField(`cfg_${kId}_ai`, ai.enabled !== false, 'ให้ AI บริหารอาณาจักรนี้', 'ปิดแล้ว AI จะไม่สร้าง/ค้าขาย/ทำสงครามเอง', { disabled: !editable })}
      </div>
      <p class="hint persona-desc" data-persona-desc="${escapeHtml(kId)}">${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}</p>
    </div>`;
}

/** เปิดหน้าตั้งค่า (modals.js ของผู้ช่วย3 เรียกชื่อนี้ตอน openModal('settingsModal')) */
export function openSettingsModal() {
  const container = $('perKingdomSettingsContainer');
  if (container) {
    const online = isOnline();
    const mine = myKingdomId();
    const entries = Object.entries(gameState.kingdoms).filter(([id]) => !online || id === mine);
    container.innerHTML = entries.length
      ? entries.map(([id, k]) => settingsCard(id, k, { editable: true })).join('')
      : '<p class="empty-state">คุณยังไม่มีอาณาจักรในโลกนี้ เลือกอาณาจักรก่อนแล้วจึงตั้งค่าได้</p>';
  }
  // คำอธิบายบุคลิกเปลี่ยนตามตัวเลือก
  container?.querySelectorAll('select[id$="_personality"]').forEach((sel) => {
    sel.onchange = () => {
      const kId = sel.id.split('_')[1];
      const desc = container.querySelector(`[data-persona-desc="${kId}"]`);
      if (desc) desc.textContent = PERSONALITY_INFO[sel.value]?.desc ?? '';
      sel.title = PERSONALITY_INFO[sel.value]?.desc ?? '';
    };
  });

  const interval = $('aiIntervalSelect');
  if (interval) {
    interval.innerHTML = AI_INTERVAL_OPTIONS.map((v) => `<option value="${v}"${v === aiConfig.decisionInterval ? ' selected' : ''}>${escapeHtml(INTERVAL_LABELS[v] ?? `ทุก ${v} วัน`)}</option>`).join('');
    interval.disabled = isOnline();
  }
  const intervalHint = $('aiIntervalHint');
  if (intervalHint) intervalHint.textContent = isOnline() ? 'โลกออนไลน์: เซิร์ฟเวอร์เป็นคนกำหนดความถี่การคิดของทุกอาณาจักร' : 'ความถี่ที่ AI ของทุกอาณาจักรคิดและตัดสินใจเอง (กดปุ่ม "คิดทันที" เพื่อสั่งให้คิดตอนนี้ได้)';

  const onlineSection = $('onlineSettingsSection');
  if (onlineSection) onlineSection.hidden = !isOnline();
  const toggle = $('aiWhenOfflineToggle');
  if (toggle) toggle.checked = Boolean(getSession().you?.aiWhenOffline);

  showModal('settingsModal');
}

/**
 * ปุ่ม "บันทึกการตั้งค่าทั้งหมด": ส่งคำสั่ง configureKingdom เฉพาะเมือง/ช่องที่แก้จริง
 * (คำสั่งตรวจชื่อ/บุคลิกเอง, คนเดียวระบุ kingdomId ได้ทุกเมือง, ออนไลน์ server ใช้เมืองของบัญชีเสมอและห้ามส่ง aiEnabled)
 */
export async function saveSettings() {
  const online = isOnline();
  const cards = [...document.querySelectorAll('[data-kingdom-card]')];
  let sent = 0;
  let failed = 0;
  for (const card of cards) {
    const kId = card.dataset.kingdomCard;
    const k = gameState.kingdoms[kId];
    if (!k) continue;
    const patch = {};
    const name = cleanName($(`cfg_${kId}_name`)?.value, k.name);
    if (name !== k.name) patch.name = name;
    const personality = $(`cfg_${kId}_personality`)?.value;
    if (PERSONALITY_IDS.includes(personality) && personality !== k.personality) patch.personality = personality;
    const aiSwitch = $(`cfg_${kId}_ai`);
    if (!online && aiSwitch && aiSwitch.checked !== (k.ai?.enabled !== false)) patch.aiEnabled = aiSwitch.checked;
    if (!Object.keys(patch).length) continue;
    sent++;
    // ผลลัพธ์ (สำเร็จ/เหตุผลที่ทำไม่ได้) แสดงเป็น toast โดยตัวรันคำสั่งอยู่แล้ว
    const res = await dispatchCommand('configureKingdom', patch, { kingdomId: kId });
    if (!res?.ok) failed++;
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
  // ถ้ามีเมืองที่บันทึกไม่ผ่าน เปิดหน้าต่างค้างไว้ให้แก้ (ค่าเดิมยังอยู่ในฟอร์ม)
  if (!failed) hideModal('settingsModal');
}

/** คืนสิทธิ์ตั้งภาษี/ปันส่วนให้ AI (configureKingdom { manualPolicy: false }) */
export async function resetManualPolicy(kId) {
  if (!gameState.kingdoms[kId]) return;
  await dispatchCommand('configureKingdom', { manualPolicy: false }, { kingdomId: kId });
  if (!$('settingsModal')?.classList.contains('hidden')) openSettingsModal();
}

// ===========================================================================
// หน้าโลกใหม่
// ===========================================================================
// ค่าที่ผู้เล่นพิมพ์ไว้ต่อเมือง จำไว้ตอนเปลี่ยนจำนวนเมือง (QA ผู้ช่วย2 ข้อ 14)
const draft = {};

function rememberDraft() {
  document.querySelectorAll('[data-new-kingdom]').forEach((row) => {
    const kId = row.dataset.newKingdom;
    draft[kId] = {
      name: $(`new_${kId}_name`)?.value ?? '',
      personality: $(`new_${kId}_personality`)?.value,
      aiEnabled: Boolean($(`new_${kId}_ai`)?.checked),
    };
  });
}

function newWorldRow(kId) {
  const pal = KINGDOM_PALETTES[kId];
  const d = draft[kId] || {};
  const personality = d.personality || pal.personality;
  const aiEnabled = d.aiEnabled ?? kId !== 'K1';
  return `
    <div class="kingdom-config-card" ${kColorStyle(pal.color)} data-new-kingdom="${escapeHtml(kId)}">
      <div class="cluster"><span class="card-title">${escapeHtml(pal.emoji)} อาณาจักรที่ ${escapeHtml(KINGDOM_IDS.indexOf(kId) + 1)}</span></div>
      <div class="kingdom-config-grid settings-grid">
        <label class="field">
          <span class="field-label">ชื่ออาณาจักร</span>
          <input type="text" id="new_${escapeHtml(kId)}_name" value="${escapeHtml(d.name ?? '')}" maxlength="${MAX_KINGDOM_NAME}" placeholder="${escapeHtml(pal.defaultName)}">
        </label>
        <label class="field">
          <span class="field-label">ระบอบการปกครอง</span>
          <select id="new_${escapeHtml(kId)}_personality">${personalityOptions(personality)}</select>
        </label>
        ${switchField(`new_${kId}_ai`, aiEnabled, 'ให้ AI บริหาร', kId === 'K1' ? 'ปิดไว้ถ้าอยากบริหารอาณาจักรแรกเอง' : '')}
      </div>
    </div>`;
}

/** วาดแถวตั้งค่าเมืองตามจำนวนที่เลือก (ค่าที่พิมพ์ไว้ไม่หาย) */
export function renderNewWorldKingdomRows(count) {
  rememberDraft();
  const n = Math.min(KINGDOM_IDS.length, Math.max(2, Number(count) || 3));
  const container = $('newWorldKingdomsSetup');
  if (container) container.innerHTML = KINGDOM_IDS.slice(0, n).map(newWorldRow).join('');
}

/** เปิดหน้าโลกใหม่ (modals.js ของผู้ช่วย3 เรียกชื่อนี้ตอน openModal('newGameModal')) */
export function openNewWorldModal() {
  const countSel = $('newKingdomCountSelect');
  const sizeSel = $('newMapSizeSelect');
  if (sizeSel) {
    sizeSel.innerHTML = MAP_SIZES.map((s) => `<option value="${s}"${s === gameState.mapSize ? ' selected' : ''}>${{ 28: 'เล็ก', 40: 'กลาง', 48: 'ใหญ่', 64: 'มหึมา' }[s]} (${s} × ${s} ช่อง)</option>`).join('');
  }
  // ครั้งแรกที่เปิด ให้แถวเริ่มจากค่าของโลกปัจจุบัน
  if (!document.querySelector('[data-new-kingdom]')) {
    for (const [kId, k] of Object.entries(gameState.kingdoms)) {
      draft[kId] ??= { name: k.name, personality: k.personality, aiEnabled: k.ai?.enabled !== false };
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
  const seedText = $('newSeedInput')?.value.trim() ?? '';
  const seed = seedText ? (Number.isFinite(Number(seedText)) ? Number(seedText) : seedText) : undefined;
  const kingdoms = KINGDOM_IDS.slice(0, count).map((id) => ({
    id,
    name: cleanName(draft[id]?.name, KINGDOM_PALETTES[id].defaultName),
    personality: PERSONALITY_IDS.includes(draft[id]?.personality) ? draft[id].personality : KINGDOM_PALETTES[id].personality,
    aiEnabled: draft[id]?.aiEnabled ?? id !== 'K1',
  }));

  try {
    startLocalWorld(isoWorld, { seed, mapSize, kingdoms, difficulty, activeKingdom: 'K1' });
  } catch (err) {
    console.error('[settings] สร้างโลกใหม่ไม่สำเร็จ', err);
    showToast('สร้างโลกใหม่ไม่สำเร็จ ลองใหม่อีกครั้ง', 'danger');
    return;
  }
  hideModal('newGameModal');
  showToast(`🌍 สร้างโลกใหม่แล้ว: ${count} อาณาจักร • ${mapSize}×${mapSize} ช่อง • รหัสแผนที่ ${gameState.seed}`, 'ok');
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
