// ผู้ดูแล: ผู้ช่วย3 — ภาชนะข้อมูลโลก (grid / agents / monsters / drops) + กล้อง + mixin การวาด
// ตรรกะของเกม (สร้างแผนที่ หาเส้นทาง ชาวเมือง) อยู่ใน game/sim/** ไฟล์นี้เป็นฝั่งหน้าจอ: แตะ window/document ได้
// sim ห้าม import ไฟล์นี้ (ใช้ ctx.world ซึ่งในเกมคือ isoWorld ตัวนี้)
import { TILE_DEPTH, TILE_H, TILE_W } from '@/game/config/constants';
import { KINGDOM_SPAWNS, MAP_SIZE } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { generateWorld } from '@/game/sim/world/generate';
import { getTile as gridTile } from '@/game/sim/world/grid';
import { updateZoomBadge } from '@/game/ui/hud';
import { SceneRenderer } from '@/game/world/render/scene';
import { GroundRenderer } from '@/game/world/render/ground';
import { ObjectRenderer } from '@/game/world/render/objects';
import { CharacterRenderer } from '@/game/world/render/characters';
import { MinimapRenderer } from '@/game/world/render/minimap';
import { applyMixins } from '@/game/utils/mixins';
import { follow as followAgent, followingId, stopFollow } from '@/game/render/camera';
import { maxZoom, snapZoom } from '@/game/render/pixelZoom';

/** ความสูงเผื่อของภูเขา/อาคารเหนือแถวบนสุดของแผนที่ (พิกเซลที่ซูม 1) */
const MAP_TOP_HEADROOM = 56;
const FIT_MIN_ZOOM = 0.3;
const FIT_MAX_ZOOM = 0.85;
const FIT_MARGIN = 12;

/**
 * พื้นที่จอที่ HUD บัง (top bar, แถบเครื่องมือล่าง, แผงซ้าย/ขวาที่ไม่ได้พับ)
 * UI ใหม่: แผงที่บังแผนที่ถาวรใส่ data-map-inset="right|left|top|bottom" (ผู้ช่วย4/ผู้ช่วย1, UI แบบ A คอลัมน์ขวา ~330px)
 * ซ่อน/พับแผง (hidden, collapsed-drawer, display:none) = ไม่นับ
 */
function hudInsets() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const none = { top: 0, bottom: 0, left: 0, right: 0 };
  if (typeof document === 'undefined') return none;
  if (document.getElementById('uiLayer')?.classList.contains('hidden')) return none;
  const box = (el) => {
    if (!el || el.classList.contains('hidden') || el.classList.contains('collapsed-drawer')) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  };
  const top = box(document.querySelector('.top-bar'));
  const bottom = box(document.querySelector('.bottom-toolbar'));
  const left = box(document.getElementById('leftSidebar'));
  const right = box(document.getElementById('rightSidebar'));
  const out = {
    top: top ? Math.min(h * 0.4, Math.max(0, top.bottom)) : 0,
    bottom: bottom ? Math.min(h * 0.4, Math.max(0, h - bottom.top)) : 0,
    left: left && left.left < w / 2 ? Math.min(w * 0.4, Math.max(0, left.right)) : 0,
    right: right && right.right > w / 2 ? Math.min(w * 0.4, Math.max(0, w - right.left)) : 0,
  };
  for (const el of document.querySelectorAll('[data-map-inset]')) {
    const r = box(el);
    if (!r) continue;
    let side = el.getAttribute('data-map-inset');
    // จอแคบ: คอลัมน์ขวากลายเป็นแผ่นเต็มกว้างด้านล่าง (layout-a.css ≤900px) → นับเป็นที่บังด้านล่างแทน
    if ((side === 'right' || side === 'left') && r.width > w * 0.6) side = r.top > h / 2 ? 'bottom' : 'top';
    if (side === 'right') out.right = Math.max(out.right, Math.min(w * 0.4, w - r.left));
    else if (side === 'left') out.left = Math.max(out.left, Math.min(w * 0.4, r.right));
    else if (side === 'top') out.top = Math.max(out.top, Math.min(h * 0.4, r.bottom));
    else if (side === 'bottom') out.bottom = Math.max(out.bottom, Math.min(h * 0.4, h - r.top));
  }
  return out;
}

export class IsometricWorld {
  constructor() {
    // ---- ข้อมูลโลก (เซฟ/โหลด: grid, agents, monsters, drops) ----
    this.grid = [];
    this.agents = [];
    this.monsters = [];
    this.drops = [];
    // ---- ข้อมูลการวาด (ไม่ใช่ข้อมูลเกม ไม่เซฟ) ----
    this.camera = { x: 0, y: 120, zoom: 0.9 };
    this.hoveredTile = null;
    this.animTime = 0;
  }

  /**
   * สร้างโลกใหม่ทั้งหมด (เรียก generateWorld ของ sim)
   * @param {number|string} seed
   * @param {number} [customMapSize]
   * @param {string[]|null} [activeKingdomIds]
   * @param {'normal'|'rich'|'hard'} [difficulty]
   */
  generate(seed, customMapSize, activeKingdomIds = null, difficulty = 'normal') {
    generateWorld(this, {
      seed,
      mapSize: customMapSize || gameState?.mapSize || MAP_SIZE,
      kingdomIds: activeKingdomIds || Object.keys(gameState?.kingdoms || {}),
      difficulty,
    });
  }

  /** เวลาแอนิเมชันของภาพ (ต้นไม้ไหว น้ำ ฯลฯ) — loop เรียกทุกเฟรมด้วยเวลาจริง ไม่เกี่ยวกับ sim */
  tickAnimation(realDtSeconds, speed = 1) {
    if (Number.isFinite(realDtSeconds) && realDtSeconds > 0) this.animTime += realDtSeconds * (speed || 1);
  }

  getTile(gx, gy) {
    return gridTile(this, gx, gy);
  }

  gridToScreen(gx, gy) {
    return { x: (gx - gy) * (TILE_W / 2), y: (gx + gy) * (TILE_H / 2) };
  }

  screenToGrid(sx, sy, canvasWidth, canvasHeight) {
    void canvasHeight;
    const wx = (sx - canvasWidth / 2 - this.camera.x) / this.camera.zoom;
    const wy = (sy - this.camera.y) / this.camera.zoom;
    const gx = Math.floor((wx / (TILE_W / 2) + wy / (TILE_H / 2)) / 2);
    const gy = Math.floor((wy / (TILE_H / 2) - wx / (TILE_W / 2)) / 2);
    return { gx, gy };
  }

  /** เลื่อนกล้องให้ศาลากลางอยู่กลางพื้นที่ที่ HUD ไม่บัง (คอลัมน์ขวาบัง = จุดกึ่งกลางเลื่อนไปทางซ้าย) */
  /** กล้องตามชาวเมือง (game/render/camera.js — ตัววาดเลื่อนกล้องทุกเฟรม) | null = หยุด */
  follow(agentId) {
    followAgent(agentId);
  }

  /** id ของชาวเมืองที่กล้องตามอยู่ (null = ไม่ได้ตาม) */
  get following() {
    return followingId();
  }

  /** พื้นที่จอที่ HUD บัง (ใช้จัดกึ่งกลางกล้องตามชาวเมือง) */
  viewInsets() {
    return hudInsets();
  }

  focusKingdom(kId) {
    stopFollow('focus');
    const spawn = KINGDOM_SPAWNS[kId] || Object.values(KINGDOM_SPAWNS)[0];
    if (!spawn) return;
    const pos = this.gridToScreen(spawn.gx, spawn.gy);
    const inset = hudInsets();
    const w = window.innerWidth, h = window.innerHeight;
    const cx = inset.left + Math.max(0, w - inset.left - inset.right) / 2;
    const cy = inset.top + Math.max(0, h - inset.top - inset.bottom) / 2;
    this.camera.x = cx - w / 2 - pos.x * this.camera.zoom;
    this.camera.y = cy - (pos.y + TILE_H / 2) * this.camera.zoom;
  }

  /** ซูมให้เห็นทั้งแผนที่ในพื้นที่ที่ HUD ไม่บัง แล้วจัดกึ่งกลาง (QA ผู้ช่วย4 ข้อ 4) */
  fitWholeMap() {
    stopFollow('focus');
    const size = this.grid.length || MAP_SIZE;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const inset = hudInsets();
    const availW = Math.max(120, w - inset.left - inset.right - FIT_MARGIN * 2);
    const availH = Math.max(120, h - inset.top - inset.bottom - FIT_MARGIN * 2);
    // กรอบของแผนที่ที่ซูม 1: กว้าง N×64 (+ขอบ) สูง N×32 + ความหนาพื้น + เผื่อภูเขา/อาคาร
    const frameW = size * TILE_W + 8;
    const frameH = size * TILE_H + TILE_DEPTH + MAP_TOP_HEADROOM;
    const zoom = Math.min(FIT_MAX_ZOOM, Math.max(FIT_MIN_ZOOM, Math.min(availW / frameW, availH / frameH)));
    // จุดกึ่งกลางของกรอบในพิกัดโลก: x = 0 (แผนที่สมมาตร) y = กลางระหว่างยอดภูเขาถึงขอบล่างพื้น
    const centerWorldY = (size * TILE_H + TILE_DEPTH - MAP_TOP_HEADROOM) / 2;
    const centerScreenX = inset.left + FIT_MARGIN + availW / 2;
    const centerScreenY = inset.top + FIT_MARGIN + availH / 2;
    this.camera.zoom = zoom;
    this.camera.x = centerScreenX - w / 2;
    this.camera.y = centerScreenY - centerWorldY * zoom;
    updateZoomBadge();
  }

  zoomAt(factor, screenX = window.innerWidth / 2, screenY = window.innerHeight / 2) {
    const prevZoom = this.camera.zoom;
    // ชุดพิกเซล (game/render/pixelZoom.js): สะสมค่าจริงใน zoomRaw แล้วปัดเป็นขั้น — หมุนล้อ/บีบนิ้วต่อเนื่องจึงข้ามขั้นได้
    // ชุดเดิม: snapZoom คืนค่าเดิม ทำงานเหมือนก่อน
    const raw0 = this.camera.zoomRaw > 0 && snapZoom(this.camera.zoomRaw) === prevZoom ? this.camera.zoomRaw : prevZoom;
    const raw = Math.min(maxZoom(2.6), Math.max(0.3, raw0 * factor));
    this.camera.zoomRaw = raw;
    const newZoom = snapZoom(raw);
    if (newZoom === prevZoom) return;

    const wx = (screenX - window.innerWidth / 2 - this.camera.x) / prevZoom;
    const wy = (screenY - this.camera.y) / prevZoom;

    this.camera.zoom = newZoom;
    this.camera.x = screenX - window.innerWidth / 2 - wx * newZoom;
    this.camera.y = screenY - wy * newZoom;
    updateZoomBadge();
  }

}

// แยกเมธอดการวาดไว้หลายไฟล์ (ฉาก/พื้น/วัตถุ/ตัวละคร/มินิแมพ) ตรรกะชาวเมืองอยู่ที่ game/sim/systems/agents.js
applyMixins(IsometricWorld, SceneRenderer, GroundRenderer, ObjectRenderer, CharacterRenderer, MinimapRenderer);

export const isoWorld = new IsometricWorld();
