// ลูปเฟรมของ client: เดินเวลา (เฉพาะโหมดคนเดียว) → แอนิเมชัน → UI (8 ครั้ง/วินาที) → วาดภาพ
// ขอเฟรมถัดไปก่อนทำงาน: ถ้าส่วนใดพัง ลูปยังเดินต่อและ error ถูกรายงานแบบไม่ท่วม console
import { gameState } from '@/game/core/state';
import { simulation } from '@/game/sim/Simulation';
import { isOnline } from '@/game/client/dispatch';
import { isoWorld } from '@/game/world/IsometricWorld';
import { updateUI } from '@/game/ui/hud';

const UI_INTERVAL = 1 / 8;
const ERROR_REPORT_MS = 5000;

let rafId = null;
let lastFrameTime = 0;
let frames = 0;
let fpsTimer = 0;
let uiTimer = 0;
// ตัววาดโลก: PixiJS (WebGL) ถ้าเครื่องรองรับ ไม่งั้นใช้ Canvas2D เดิม (isoWorld.render)
let pixiRenderer = null;
const lastErrorAt = new Map();

/** ตั้งตัววาด PixiJS (null = ใช้ Canvas2D) ต้องเรียกก่อน startLoop เพราะ canvas หนึ่งใช้ได้แค่ context เดียว */
export function setPixiRenderer(renderer) {
  pixiRenderer = renderer;
}

function guard(part, fn) {
  try {
    fn();
  } catch (err) {
    const now = performance.now();
    if (now - (lastErrorAt.get(part) ?? -Infinity) > ERROR_REPORT_MS) {
      lastErrorAt.set(part, now);
      console.error(`[loop:${part}]`, err);
    }
  }
}

function frame(now) {
  rafId = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrameTime) / 1000);
  lastFrameTime = now;

  frames++;
  fpsTimer += dt;
  if (fpsTimer >= 1) {
    const el = document.getElementById('fpsCounter');
    if (el) el.textContent = frames;
    frames = 0;
    fpsTimer = 0;
  }

  // ออนไลน์: server เป็นเจ้าของเวลา client แค่แสดงผล
  if (!isOnline()) guard('sim', () => simulation.advance(dt));
  guard('anim', () => {
    if (typeof isoWorld.tickAnimation === 'function') isoWorld.tickAnimation(dt, gameState.speed);
    else isoWorld.animTime += dt * (gameState.speed || 0);
  });

  uiTimer += dt;
  if (uiTimer >= UI_INTERVAL) {
    uiTimer = 0;
    guard('ui', updateUI);
  }

  const width = window.innerWidth;
  const height = window.innerHeight;
  guard('render', () => {
    if (pixiRenderer) {
      // Pixi ปรับขนาด canvas เอง ห้ามแก้ canvas.width หรือเรียก getContext('2d')
      pixiRenderer.render(isoWorld, width, height, gameState.overlays);
    } else {
      const canvas = document.getElementById('gameCanvas');
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      isoWorld.render(canvas.getContext('2d'), canvas.width, canvas.height, gameState.overlays);
    }
  });

  // มินิแมพ cache ชั้นพื้นไว้แล้ว (~0.01 ms) วาดทุกเฟรมให้กรอบมุมมองขยับลื่นตอนลากกล้อง
  guard('minimap', () => isoWorld.renderMinimap(document.getElementById('minimapCanvas')));
}

/** เริ่มลูปเกม ถ้าลูปทำงานอยู่แล้วจะไม่เริ่มซ้ำ */
export function startLoop() {
  if (rafId !== null) return;
  lastFrameTime = performance.now();
  rafId = requestAnimationFrame(frame);
}

/** หยุดลูปเกมโดยยกเลิกเฟรมที่รออยู่ */
export function stopLoop() {
  if (rafId !== null) cancelAnimationFrame(rafId);
  rafId = null;
}
