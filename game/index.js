// ทางเข้าของเกม: components/game/GameBootstrap.tsx เรียก startGame() หลังหน้าเว็บโหลดเสร็จ (ฝั่ง client เท่านั้น)
// โหมด: ?mode=online = โลกถาวรบน game server (ต้องล็อกอิน) | ไม่ใส่ = เล่นคนเดียว (เอนจิ้นรันในเบราว์เซอร์)
// ตัววาด: PixiJS (WebGL) ถ้าใช้ได้ | ?renderer=canvas = บังคับ Canvas2D
import { gameState } from '@/game/core/state';
import { on, EVENTS } from '@/game/core/events';
import { simulation } from '@/game/sim/Simulation';
import { registerAllSystems } from '@/game/sim/systems/index';
import { isoWorld } from '@/game/world/IsometricWorld';
import { initCameraControls } from '@/game/engine/input';
import { setPixiRenderer, startLoop, stopLoop } from '@/game/engine/loop';
import { createPixiRenderer } from '@/game/render/pixi/PixiWorldRenderer';
import { cleanupLegacyStorage } from '@/game/persistence/save';
import { startLocalWorld } from '@/game/client/local';
import { connectOnline } from '@/game/client/net';
import { isOnline, setOnlineMode } from '@/game/client/dispatch';
import { loadGameArt } from '@/game/render/assets';
import { setSession, setSessionControls } from '@/game/client/session';
import { playSfx } from '@/game/audio/sfx';
import { bindActionDelegation } from '@/game/ui/actions';
import { collapseDrawersOnSmallScreen, initEvents } from '@/game/ui/events';
import { updateUI, updateZoomBadge } from '@/game/ui/hud';
import { showToast } from '@/game/ui/toast';

// เวอร์ชันไฟล์นิ่ง (GitHub Pages, next.config.ts STATIC_EXPORT): ไม่มี server จึงเล่นคนเดียวเสมอ + ไฟล์ภาพอยู่ใต้ basePath
const STATIC_EXPORT = process.env.NEXT_PUBLIC_STATIC_EXPORT === '1';
const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH || '';

let booted = false;
let currentStop = null;
let rendererReady = null;

// ส่วน UI พังต้องไม่ทำให้เอนจิ้น/ลูปไม่เริ่ม (เกมยังเดินและวาดได้ แล้ว UI จะอัปเดตในรอบถัดไป)
function safely(label, fn) {
  try {
    fn();
  } catch (err) {
    console.error(`[ailife] ${label} ไม่สำเร็จ`, err);
  }
}

/** ทำครั้งเดียวต่อหน้า: ลงทะเบียนระบบ, ผูกโลก, ต่อ event ของเอนจิ้นเข้ากับ UI, เลือกโหมดแล้วเตรียมโลก */
function bootOnce() {
  if (booted) return;
  booted = true;
  registerAllSystems();
  simulation.attachWorld(isoWorld);
  cleanupLegacyStorage();
  // ภาพวาดจาก Codex (scripts/art/build-atlas.mjs) — โหลดเบื้องหลัง ยังไม่เสร็จ/ไม่มีไฟล์ = วาดแบบเวกเตอร์เดิม
  void loadGameArt(`${BASE_PATH}/assets`); // atlas วัตถุ + พื้นผิวพื้น/น้ำ — โหลดไม่ได้ = วาดแบบสีเรียบเดิม

  on(EVENTS.TOAST, (e) => {
    if (!e?.message) return;
    // ownerOnly = เตือนเฉพาะเจ้าของอาณาจักรนั้น: โหมดคนเดียวแสดงเฉพาะอาณาจักรที่เลือกอยู่
    // (ออนไลน์ server ส่ง toast ที่มี kingdomId ให้เจ้าของเมืองนั้นคนเดียวอยู่แล้ว)
    if (e.ownerOnly && e.kingdomId && !isOnline() && e.kingdomId !== gameState.activeKingdom) return;
    showToast(e.message, e.tone);
  });
  on(EVENTS.SFX, (e) => {
    if (e?.ownerOnly && e.kingdomId && !isOnline() && e.kingdomId !== gameState.activeKingdom) return;
    playSfx(e?.kind);
  });
  on(EVENTS.WORLD_RESET, () => {
    isoWorld.focusKingdom(gameState.activeKingdom);
    safely('updateZoomBadge', updateZoomBadge);
    safely('updateUI', updateUI);
  });

  const params = new URLSearchParams(window.location.search);
  if (params.get('mode') === 'online' && !STATIC_EXPORT) {
    // ตั้งก่อนเชื่อมต่อ: ระหว่างยังไม่ล็อกอิน/กำลังต่อ/ต่อใหม่ ห้ามเดินเวลาหรือรันคำสั่งในเครื่อง (จะเพี้ยนจาก server)
    setOnlineMode(true);
    setSession({ mode: 'online', status: 'connecting' });
    const net = connectOnline({ world: isoWorld, onStatus: (s) => setSession({ mode: 'online', ...s }) });
    setSessionControls(net);
  } else {
    setSession({ mode: 'local', status: 'local' });
    startLocalWorld(isoWorld, { seed: gameState.seed, mapSize: gameState.mapSize });
  }
}

/**
 * เลือกตัววาดครั้งเดียวต่อหน้า: PixiJS (WebGL) ถ้าใช้ได้ ไม่งั้น Canvas2D
 * - ไม่ destroy ตอน stop: Pixi destroy() ทำให้ canvas ใช้ซ้ำไม่ได้ ส่วน React StrictMode (dev) จะ start → stop → start บน <canvas> เดิม
 */
function ensureRenderer() {
  if (rendererReady) return rendererReady;
  const forceCanvas = new URLSearchParams(window.location.search).get('renderer') === 'canvas';
  const canvas = document.getElementById('gameCanvas');
  const attempt = forceCanvas ? Promise.resolve(null) : createPixiRenderer(canvas);
  rendererReady = attempt
    .catch((err) => {
      console.warn('PixiJS ใช้ไม่ได้ เปลี่ยนไปใช้ Canvas2D', err);
      return null;
    })
    .then((pixi) => {
      if (!pixi) useFresh2dCanvas();
      setPixiRenderer(pixi);
      document.documentElement.dataset.renderer = pixi ? 'pixi' : 'canvas';
      return pixi;
    });
  return rendererReady;
}

// ถ้า Pixi สร้าง WebGL context ไปแล้วแต่ล้มเหลว canvas เดิมจะขอ context 2D ไม่ได้ ให้เปลี่ยนเป็น canvas ใหม่
function useFresh2dCanvas() {
  const canvas = document.getElementById('gameCanvas');
  if (canvas.getContext('2d')) return;
  canvas.replaceWith(canvas.cloneNode(false));
}

/**
 * เริ่มเกม คืนฟังก์ชัน stop() สำหรับหยุดเกม (ใช้เป็น cleanup ของ useEffect ได้ตรงๆ)
 * - เตรียมโลกเฉพาะครั้งแรก: React StrictMode (dev) จะเรียก start → stop → start ต้องได้โลกเดิม
 * - ถ้าเกมทำงานอยู่แล้ว คืน stop() ตัวเดิม ไม่ผูก listener หรือเริ่มลูปซ้ำ
 */
export function startGame() {
  if (currentStop) return currentStop;

  const firstStart = !booted;
  bootOnce();

  // AbortController ตัวเดียวถอด listener ทั้งหมดที่ใช้ addEventListener (กล้อง + data-action)
  const controller = new AbortController();
  safely('bindActionDelegation', () => bindActionDelegation(controller.signal));
  safely('initEvents', initEvents); // ใช้ element.onclick = ... เรียกซ้ำได้โดยไม่ซ้อน handler
  // พับแถบข้างบนจอแคบเฉพาะครั้งแรก รอบ restart (StrictMode/HMR) จะไม่พับทับแถบที่ผู้ใช้เปิดไว้
  if (firstStart) safely('collapseDrawersOnSmallScreen', collapseDrawersOnSmallScreen);
  safely('updateZoomBadge', updateZoomBadge);
  safely('updateUI', updateUI);

  const stop = () => {
    if (currentStop !== stop) return;
    currentStop = null;
    stopLoop();
    controller.abort();
  };
  currentStop = stop;

  ensureRenderer().then(() => {
    if (currentStop !== stop) return; // ถูกหยุดก่อนตัววาดพร้อม
    // ผูกเมาส์หลังเลือกตัววาด เพราะ fallback อาจเปลี่ยน <canvas> เป็นตัวใหม่
    initCameraControls(controller.signal);
    startLoop();
  });

  return stop;
}
