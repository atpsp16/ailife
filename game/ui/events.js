// ผู้ดูแล: ผู้ช่วย1 — ผูกปุ่มที่มี id (ความเร็ว, overlay, เซฟ/โหลด, ตั้งค่า, โลกใหม่, กล้อง, แถบข้าง) และ sync ปุ่มกับ state
// คำสั่งเกมทุกตัวไปทาง data-action → runCommand → dispatchCommand (game/ui/actions.js) ไฟล์นี้ไม่ส่งคำสั่งเกมเอง
// ใช้ element.onclick = ... จึงเรียก initEvents ซ้ำได้ (React StrictMode/HMR) โดยไม่ซ้อน handler
import { on, EVENTS } from '@/game/core/events';
import { gameState } from '@/game/core/state';
import { isOnline } from '@/game/client/dispatch';
import { isWorldAdmin, setWorldSpeed, subscribeSession } from '@/game/client/session';
import { loadGameFromText, MAX_SAVE_BYTES, saveFileName, serializeGame } from '@/game/persistence/save';
import { returnToMyKingdom, syncSpeedButtons, updateUI, updateZoomBadge } from '@/game/ui/hud';
import { bindSwipeClose, closeDrawers, initDrawers, toggleRightColumn } from '@/game/ui/drawer';
import { closeInspect, initInspectCard } from '@/game/ui/inspect';
import { autoPauseEnabled, isAutoPaused, markAutoPaused, setAutoPauseEnabled, takeAutoPaused } from '@/game/ui/autopause';
import {
  createNewWorld, onAiWhenOfflineChange, openNewWorldModal, openSettingsModal, renderNewWorldKingdomRows, renderSession, saveSettings,
} from '@/game/ui/settings';
import { showToast } from '@/game/ui/toast';
import { sendPlayerChat } from '@/game/ui/chat';
import { setButtonLabel } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';
import * as modals from '@/game/ui/modals';
import { DIPLO_MODALS, setVictorySource } from '@/game/ui/diplomacy';
import * as victorySys from '@/game/sim/systems/victory';
import { initSeasonUi } from '@/game/ui/season';

/** หมวดการทูต (game/ui/diplomacy.js) ลงหน้าต่างกลางของผู้ช่วย3 — data-reopen / refreshOpenModal ใช้ได้ตามเดิม */
function registerDiplomacyModals() {
  // ทางชนะ (ผู้ช่วย2): victoryView / victoryWinner
  setVictorySource(victorySys);
  const register = modals['registerModal'];
  if (typeof register !== 'function') return;
  for (const [id, render, title] of DIPLO_MODALS) register(id, render, title);
}

const $ = (id) => document.getElementById(id);
const bind = (id, handler) => {
  const el = $(id);
  if (el) el.onclick = handler;
  return el;
};

// listener ระยะยาว (event ของเอนจิ้น/สถานะออนไลน์) สมัครครั้งเดียวต่อหน้า
let subscribed = false;

export function initEvents() {
  // ความเร็ว: คนเดียว = ตั้งในเครื่อง | ออนไลน์ = admin ของโลกส่งไป server (ผู้เล่นทั่วไปไม่เห็นปุ่ม: CSS .admin-or-local)
  bind('btnPause', () => setSpeed(0));
  ['btn1x', 'btn2x', 'btn4x'].forEach((id) => {
    const btn = $(id);
    if (btn) btn.onclick = () => setSpeed(Number(btn.dataset.speed));
  });

  // overlay
  const toggleOverlay = (key) => () => {
    gameState.overlays[key] = !gameState.overlays[key];
    syncControls();
  };
  const grid = document.querySelector('[data-toggle="grid"]');
  const territory = document.querySelector('[data-toggle="territory"]');
  const fog = document.querySelector('[data-toggle="fog"]');
  if (grid) grid.onclick = toggleOverlay('grid');
  if (territory) territory.onclick = toggleOverlay('territory');
  if (fog) fog.onclick = toggleOverlay('fog');
  bind('btnSfx', toggleOverlay('sfx'));
  bind('btnColorblind', () => {
    const onNow = document.body.classList.toggle('colorblind-mode');
    $('btnColorblind')?.classList.toggle('active', onNow);
    $('btnColorblind')?.setAttribute('aria-pressed', String(onNow));
  });

  // ตั้งค่า / โลกใหม่ (เปิดหน้าต่างผ่าน data-action openModal → modals.js → openSettingsModal/openNewWorldModal)
  bind('btnSaveSettings', () => void saveSettings());
  bind('btnConfirmNewGame', createNewWorld);
  bind('btnRandomSeed', () => {
    const input = $('newSeedInput');
    if (input) input.value = String(Math.floor(100_000_000 + Math.random() * 900_000_000));
  });
  const countSel = $('newKingdomCountSelect');
  if (countSel) countSel.onchange = () => renderNewWorldKingdomRows(Number(countSel.value) || 3);
  const offlineToggle = $('aiWhenOfflineToggle');
  if (offlineToggle) offlineToggle.onchange = () => onAiWhenOfflineChange(offlineToggle.checked);
  // หยุดเวลาขณะเปิดเมนู (คนเดียว) — ค่าส่วนตัวในเบราว์เซอร์ มีผลทันทีไม่ต้องกดบันทึก
  const pauseToggle = $('autoPauseToggle');
  if (pauseToggle) {
    pauseToggle.checked = autoPauseEnabled();
    pauseToggle.onchange = () => {
      setAutoPauseEnabled(pauseToggle.checked);
      showToast(pauseToggle.checked ? '⏸ เวลาจะหยุดระหว่างเปิดเมนู/หน้าต่าง' : '▶️ เวลาเดินต่อแม้เปิดเมนู/หน้าต่าง', 'info');
      // ปิดตัวเลือกระหว่างที่หยุดอยู่ → เดินต่อทันทีแม้หน้าตั้งค่ายังเปิด
      syncAutoPause();
    };
  }

  // เซฟ/โหลด (API ของผู้ช่วย2: game/persistence/save.js)
  bind('btnSaveGame', saveToFile);
  bind('btnLoadTrigger', () => {
    if (isOnline()) return showToast('โลกออนไลน์โหลดไฟล์เซฟไม่ได้', 'warn');
    $('fileLoadInput')?.click();
  });
  const fileInput = $('fileLoadInput');
  if (fileInput) fileInput.onchange = () => void loadFromInput(fileInput);

  // แชทผู้เล่น: กด Enter ในช่องพิมพ์ = ส่ง (isComposing กันตอนพิมพ์ด้วย IME ยังไม่จบคำ)
  const chatInput = $('playerChatInput');
  if (chatInput) {
    chatInput.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        void sendPlayerChat();
      }
    };
  }

  // ซ่อน/แสดง UI
  bind('btnHideUi', () => {
    $('uiLayer')?.classList.add('hidden');
    $('btnShowUiFloating')?.classList.remove('hidden');
    $('btnShowUiFloating')?.focus();
  });
  bind('btnShowUiFloating', () => {
    $('uiLayer')?.classList.remove('hidden');
    $('btnShowUiFloating')?.classList.add('hidden');
    $('btnHideUi')?.focus();
  });

  // กล้อง: ปุ่มเป้า = กลับเมืองของฉัน (ดูเมืองอื่นอยู่ก็กลับมาเป็นเมืองที่สั่งงานได้) + ย้ายกล้องไปศาลากลาง
  bind('btnZoomIn', () => isoWorld.zoomAt(1.2));
  bind('btnZoomOut', () => isoWorld.zoomAt(0.82));
  bind('btnFocusCity', () => {
    returnToMyKingdom();
    isoWorld.focusKingdom(gameState.activeKingdom);
    updateZoomBadge();
  });
  bind('btnFitMap', () => isoWorld.fitWholeMap());

  if (!subscribed) {
    subscribed = true;
    initModalKeyboard();
    registerDiplomacyModals();
    initSeasonUi();
    initDrawers();
    initInspectCard();
    initAutoPause();
    // มือถือ: ปัดลงที่หัว sheet = ปิด
    bindSwipeClose([
      ['.modal-backdrop.is-drawer .modal-header', closeDrawers],
      ['#rightColumn.is-open .sheet-handle', () => toggleRightColumn(false)],
      ['#inspectCard .inspect-head', closeInspect],
    ]);
    // โลกใหม่/โหลดเซฟ/รับ snapshot ออนไลน์: ปุ่มความเร็ว/overlay ต้องตรงกับ state ใหม่ (QA ผู้ช่วย3 ข้อ 7)
    on(EVENTS.WORLD_RESET, () => {
      syncControls();
      callModals('refreshOpenModal');
    });
    subscribeSession((s) => {
      renderSession(s);
      syncControls();
      focusOwnedKingdom(s);
    });
  }
  renderSession();
  syncControls();
}

/**
 * ออนไลน์: จองเมืองสำเร็จ / ต่อเข้ามาแล้วมีเมืองอยู่แล้ว → เลื่อนกล้องไปเมืองของเรา (เดิมค้างที่เมืองแรก)
 * เลื่อนเฉพาะตอนเมืองของเราเปลี่ยนเป็นค่าใหม่ — สถานะหลุด/ต่อใหม่ (you ว่างชั่วคราว) ไม่ดึงกล้องกลับระหว่างเล่น
 * โลกใหม่ตอนขึ้นซีซั่นใหม่ = game/ui/season.js
 */
let focusedOwner = null;
function focusOwnedKingdom(s) {
  const kId = s?.mode === 'online' ? s.you?.kingdomId ?? null : null;
  if (!kId || kId === focusedOwner || !gameState.kingdoms?.[kId]) return;
  focusedOwner = kId;
  isoWorld.focusKingdom(kId);
  updateZoomBadge();
}

// เปิดหน้าต่างตั้งค่า/โลกใหม่ได้แม้ modals.js ยังไม่ส่งต่อมาที่ settings.js
export { openNewWorldModal, openSettingsModal };

// ---------------------------------------------------------------------------
// คีย์บอร์ดของหน้าต่าง (ใช้กับทุก .modal-backdrop ไม่ขึ้นกับว่าใครเปิด): เปิดแล้ว focus เข้าหน้าต่าง, Tab วนอยู่ข้างใน,
// Esc หรือคลิกฉากหลังปิด, ปิดแล้วคืน focus ให้ปุ่มที่เปิด — ปิดผ่าน modals.closeModal (ผู้ช่วย3) เพื่อให้สถานะในนั้นตรง
// ---------------------------------------------------------------------------
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function initModalKeyboard() {
  const backdrops = [...document.querySelectorAll('.modal-backdrop')];
  if (!backdrops.length) return;
  const openers = new Map();
  const topModal = () => backdrops.filter((b) => !b.classList.contains('hidden')).at(-1) ?? null;
  const focusables = (root) => [...root.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
  const close = (modal) => {
    if (typeof modals.closeModal === 'function') callModals('closeModal', modal.id);
    else modal.classList.add('hidden');
  };

  const observer = new MutationObserver((records) => {
    for (const r of records) {
      const modal = r.target;
      const wasHidden = String(r.oldValue || '').split(/\s+/).includes('hidden');
      const isHidden = modal.classList.contains('hidden');
      if (wasHidden && !isHidden) {
        const active = document.activeElement;
        if (active && !modal.contains(active)) openers.set(modal, active);
        // รอให้เนื้อหาถูกเติมก่อน (หน้าต่างของ engine เติม innerHTML หลังเอา hidden ออก)
        requestAnimationFrame(() => {
          if (modal.classList.contains('hidden') || modal.contains(document.activeElement)) return;
          const card = modal.querySelector('.modal-card');
          const first = focusables(modal.querySelector('.modal-body') || modal)[0] || modal.querySelector('.close-btn');
          (first || card)?.focus({ preventScroll: true });
        });
      } else if (!wasHidden && isHidden) {
        const opener = openers.get(modal);
        openers.delete(modal);
        if (opener?.isConnected && !topModal()) opener.focus({ preventScroll: true });
      }
    }
  });
  backdrops.forEach((b) => observer.observe(b, { attributes: true, attributeFilter: ['class'], attributeOldValue: true }));

  document.addEventListener('keydown', (e) => {
    const modal = topModal();
    if (!modal) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close(modal);
      return;
    }
    if (e.key !== 'Tab') return;
    const items = focusables(modal);
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    const inside = modal.contains(document.activeElement);
    if (e.shiftKey && (document.activeElement === first || !inside)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
      e.preventDefault();
      first.focus();
    }
  });

  // คลิกที่ฉากหลัง (ไม่ใช่ในการ์ด) ปิดหน้าต่าง — ต้องกดและปล่อยบนฉากหลังทั้งคู่ กันลากข้อความจากในการ์ดออกมาแล้วหน้าต่างปิด
  let downOnBackdrop = null;
  document.addEventListener('mousedown', (e) => {
    downOnBackdrop = e.target instanceof Element && e.target.classList.contains('modal-backdrop') ? e.target : null;
  });
  document.addEventListener('click', (e) => {
    if (downOnBackdrop && e.target === downOnBackdrop && !downOnBackdrop.classList.contains('hidden')) close(downOnBackdrop);
    downOnBackdrop = null;
  });
}

function callModals(name, ...args) {
  const fn = modals[name];
  if (typeof fn === 'function') {
    try {
      fn(...args);
    } catch (err) {
      console.error(`[events] ${name} ผิดพลาด`, err);
    }
  }
}

/** ทำให้ปุ่มทุกตัวตรงกับ gameState (ความเร็ว, overlay, เสียง) */
export function syncControls() {
  syncSpeedButtons(true);
  const overlays = gameState.overlays || {};
  for (const key of ['grid', 'territory', 'fog']) {
    const btn = document.querySelector(`[data-toggle="${key}"]`);
    if (!btn) continue;
    btn.classList.toggle('active', Boolean(overlays[key]));
    btn.setAttribute('aria-pressed', String(Boolean(overlays[key])));
  }
  const fog = document.querySelector('[data-toggle="fog"]');
  if (fog) setButtonLabel(fog, `หมอก: ${overlays.fog ? 'เปิด' : 'ปิด'}`);
  const sfx = $('btnSfx');
  if (sfx) {
    sfx.classList.toggle('active', overlays.sfx !== false);
    sfx.setAttribute('aria-pressed', String(overlays.sfx !== false));
  }
}

const SPEEDS = [0, 1, 2, 4];

export function setSpeed(speed) {
  if (!SPEEDS.includes(speed)) return;
  if (isOnline()) {
    // server เป็นเจ้าของเวลา: ไม่ตั้ง gameState.speed เอง รอ tick ส่งค่าจริงกลับมา (hud.js เรียก syncControls เมื่อค่าเปลี่ยน)
    if (isWorldAdmin()) setWorldSpeed(speed);
    return;
  }
  // ผู้เล่นกดความเร็วเองระหว่างหยุดอัตโนมัติ = เลือกเอง ปิดเมนูแล้วไม่คืนค่าเดิมทับ
  if (isAutoPaused()) takeAutoPaused();
  gameState.speed = speed;
  syncControls();
  updateUI();
}

// ---------------------------------------------------------------------------
// หยุดเวลาอัตโนมัติขณะเปิดลิ้นชัก/หน้าต่าง (เล่นคนเดียว, ตัวเลือกใน ตั้งค่าเมือง › ขั้นสูง — ค่าเริ่มต้นเปิด)
// ---------------------------------------------------------------------------
const anyModalOpen = () => [...document.querySelectorAll('.modal-backdrop')].some((b) => !b.classList.contains('hidden'));

function syncAutoPause() {
  const want = !isOnline() && autoPauseEnabled() && anyModalOpen();
  if (want && !isAutoPaused() && Number(gameState.speed) > 0) {
    markAutoPaused(Number(gameState.speed));
    gameState.speed = 0;
    syncControls();
    updateUI();
  } else if (!want && isAutoPaused()) {
    const prev = takeAutoPaused();
    // โลกใหม่/โหลดเซฟระหว่างหยุด: state ใหม่มีความเร็วของตัวเองแล้ว ไม่ทับ
    if (Number(gameState.speed) === 0 && SPEEDS.includes(prev)) gameState.speed = prev;
    syncControls();
    updateUI();
  }
}

function initAutoPause() {
  const observer = new MutationObserver(() => syncAutoPause());
  document.querySelectorAll('.modal-backdrop').forEach((b) => observer.observe(b, { attributes: true, attributeFilter: ['class'] }));
}

// ---------------------------------------------------------------------------
// เซฟ / โหลด
// ---------------------------------------------------------------------------
function saveToFile() {
  let url = null;
  try {
    url = URL.createObjectURL(new Blob([serializeGame()], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: saveFileName() });
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(isOnline() ? '💾 เซฟสำเนาโลกออนไลน์ลงเครื่องแล้ว' : '💾 เซฟไฟล์เกมลงเครื่องแล้ว', 'ok');
  } catch (err) {
    console.error('[events] เซฟไม่สำเร็จ', err);
    showToast('❌ เซฟไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง', 'danger');
  } finally {
    if (url) setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

async function loadFromInput(input) {
  const file = input.files?.[0];
  // ล้างค่าเสมอ ให้เลือกไฟล์เดิมซ้ำได้
  const reset = () => { input.value = ''; };
  if (!file) return reset();
  if (file.size > MAX_SAVE_BYTES) {
    reset();
    return showToast(`❌ ไฟล์ใหญ่เกินไป (เกิน ${MAX_SAVE_BYTES / 1024 / 1024}MB)`, 'warn');
  }
  try {
    const res = loadGameFromText(await file.text());
    showToast(res.ok ? `✅ ${res.message}` : `❌ ${res.reason}`, res.ok ? 'ok' : 'warn');
    // สำเร็จ: เอนจิ้น emit world:reset → game/index.js จัดกล้อง + updateUI, ไฟล์นี้ sync ปุ่ม
  } catch (err) {
    console.error('[events] โหลดไม่สำเร็จ', err);
    showToast('❌ อ่านไฟล์ไม่สำเร็จ', 'danger');
  } finally {
    reset();
  }
}

/**
 * game/index.js เรียกตอนเริ่มเกม — UI แบบ A ไม่มีแผงข้างแล้ว: คอลัมน์ขวาบนจอแคบซ่อนเป็นค่าเริ่มต้นด้วย CSS
 * (เปิดด้วยปุ่ม #btnToggleRightColumn) จึงไม่ต้องทำอะไร คงชื่อไว้ให้ game/index.js เรียกได้เหมือนเดิม
 */
export function collapseDrawersOnSmallScreen() {}
