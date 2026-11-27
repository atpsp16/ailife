// ผู้ดูแล: ผู้ช่วย1 — ระบบ data-action: ตัวดักคลิก/เปลี่ยนค่าตัวเดียวบน document แทน inline handler
//   click     → [data-action="name"]     เรียก fn(...args)
//   change    → [data-change="name"]     เรียก fn(...args, ค่า)  (checkbox ส่ง true/false, อื่นๆ ส่ง el.value)
//   mousedown → [data-mousedown="name"]  เรียก fn(...args)
//   data-args = JSON array (สร้างด้วย actionAttr/changeAttr/pressAttr ใน game/utils/dom.js หรือ act() ฝั่ง React)
//   data-reopen="modalId" → เปิดหน้าต่างนั้นซ้ำหลัง fn ทำงานเสร็จ (รอ promise ถ้า fn คืน promise)
// คำสั่งเกมทุกตัวไปทาง runCommand → dispatchCommand (ใช้ได้ทั้งโหมดคนเดียวและออนไลน์) ห้ามเรียก executeCommand ตรงๆ
import * as modals from '@/game/ui/modals';
import * as commands from '@/game/ui/commands';
import { returnToMyKingdom, selectKingdomTab, showAiExplanation, togglePanelCollapse } from '@/game/ui/hud';
import { openClaimModal, resetManualPolicy } from '@/game/ui/settings';
import { sendPlayerChat } from '@/game/ui/chat';
import { closeDrawers, menuOpen, openCategory, openPanel, toggleRightColumn } from '@/game/ui/drawer';
import { closeInspect, toggleFollow } from '@/game/ui/inspect';
import { showLastSeason } from '@/game/ui/season';
import { claimKingdom } from '@/game/client/session';

// หน้าต่างและตัวส่งคำสั่งของผู้ช่วย3 เรียกผ่าน namespace (ถ้าฟังก์ชันยังไม่มีจะเตือนแทนที่จะทำให้ทั้งโมดูลโหลดไม่ขึ้น)
const fromModule = (mod, name) => (...args) => {
  const fn = mod[name];
  if (typeof fn !== 'function') {
    console.warn(`[actions] ${name} ยังไม่พร้อมใช้งาน`);
    return undefined;
  }
  return fn(...args);
};

export const actionRegistry = {
  // หน้าต่าง (game/ui/modals.js) — openModal ผ่าน drawer.js: ถ้าลิ้นชักของแถบหมวดเปิดอยู่ จะแสดงในลิ้นชักต่อ
  openModal: openPanel,
  closeModal: fromModule(modals, 'closeModal'),
  // แถบหมวดล่าง + ลิ้นชัก (UI แบบ A)
  openCategory,
  closeDrawers,
  menuOpen,
  toggleRightColumn,
  // การ์ดข้อมูลสิ่งที่คลิก (game/ui/inspect.js)
  closeInspect,
  toggleFollow,
  // ผลซีซั่นก่อน (game/ui/season.js — ปุ่มในหน้าตั้งค่าออนไลน์)
  showLastSeason,
  // คำสั่งเกม (game/ui/commands.js → dispatchCommand)
  runCommand: fromModule(commands, 'runCommand'),
  runCommandWithValue: fromModule(commands, 'runCommandWithValue'),
  sendChatTopic: fromModule(commands, 'sendChatTopic'),
  // ปุ่ม "📍 เลือกที่วาง" ในหน้าต่างอาคาร: ปิดหน้าต่างแล้วเข้าโหมดวางอาคาร (startPlacement ของผู้ช่วย4)
  pickBuildSite: fromModule(commands, 'pickBuildSite'),
  // HUD
  togglePanelCollapse,
  selectKingdomTab,
  returnToMyKingdom,
  explainAi: showAiExplanation,
  // แชทผู้เล่น (คำสั่ง say)
  sendPlayerChat,
  // ตั้งค่า / ออนไลน์
  resetManualPolicy,
  openClaimModal,
  claimKingdom: (kingdomId) => {
    claimKingdom(kingdomId);
    fromModule(modals, 'closeModal')('claimModal');
  },
};

function findTarget(event, selector) {
  const el = event.target instanceof Element ? event.target.closest(selector) : null;
  if (!el || el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true') return null;
  return el;
}

function runAction(name, args, reopenId) {
  const fn = actionRegistry[name];
  if (typeof fn !== 'function') {
    console.warn(`[actions] ไม่พบ action "${name}"`);
    return;
  }
  let result;
  try {
    result = fn(...args);
  } catch (err) {
    console.error(`[actions] ${name} ผิดพลาด`, err);
    return;
  }
  if (!reopenId) return;
  const reopen = () => actionRegistry.openModal(reopenId);
  if (result && typeof result.then === 'function') result.then(reopen, reopen);
  else reopen();
}

function readArgs(el) {
  try {
    const args = JSON.parse(el.dataset.args || '[]');
    return Array.isArray(args) ? args : [args];
  } catch {
    console.warn('[actions] data-args ไม่ใช่ JSON', el);
    return null;
  }
}

function onClick(event) {
  const el = findTarget(event, '[data-action]');
  if (!el) return;
  const args = readArgs(el);
  if (args) runAction(el.dataset.action, args, el.dataset.reopen);
}

function onChange(event) {
  const el = findTarget(event, '[data-change]');
  if (!el) return;
  const args = readArgs(el);
  const value = el instanceof HTMLInputElement && el.type === 'checkbox' ? el.checked : el.value;
  if (args) runAction(el.dataset.change, [...args, value], el.dataset.reopen);
}

function onMouseDown(event) {
  const el = findTarget(event, '[data-mousedown]');
  if (!el) return;
  const args = readArgs(el);
  if (args) runAction(el.dataset.mousedown, args, el.dataset.reopen);
}

/** ผูก listener ตัวเดียวบน document ต่อชนิด event ถอดออกเมื่อ signal ถูก abort */
export function bindActionDelegation(signal) {
  document.addEventListener('click', onClick, { signal });
  document.addEventListener('change', onChange, { signal });
  document.addEventListener('mousedown', onMouseDown, { signal });
}
