import { autoDetectRenderer, CanvasSource, Container, Graphics, Sprite, Texture, Ticker } from 'pixi.js';
import { TILE_H, TILE_W } from '@/game/config/constants';
import { isWinter as isWinterAt } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { getDayPhaseInfo } from '@/game/core/time';
import { positionSmoother } from '@/game/render/interp';
import { isRaisedMountain } from '@/game/render/iso';
import { isPixelArt, PIXEL_BACKDROP, spritesVersion } from '@/game/render/assets';
import { followTick } from '@/game/render/camera';
import { snapCameraZoom, snapScreen } from '@/game/render/pixelZoom';
import { PLACEMENT_COLORS, placement, placementGhost } from '@/game/render/placement';
import { ChatLayer } from '@/game/render/pixi/ChatLayer';
import { WarLayer } from '@/game/render/pixi/WarLayer';
import { beginWarFrame } from '@/game/render/warFx';
import { css } from '@/game/render/pixi/colors';
import { GroundLayer } from '@/game/render/pixi/GroundLayer';
import { ObjectLayer } from '@/game/render/pixi/ObjectLayer';
import { place, spec, TextureCache } from '@/game/render/pixi/TextureCache';

// ============================================================================
// ตัววาดโลกแบบ WebGL (PixiJS v8) หน้าตาเหมือน SceneRenderer (scene.js) แต่เร็วกว่า
//
//   const pixi = await createPixiRenderer(canvas);   // null = ใช้ WebGL ไม่ได้ ให้ใช้ Canvas2D เดิม
//   pixi.render(isoWorld, width, height, gameState.overlays);   // ทุกเฟรม แทน isoWorld.render(ctx, ...)
//   pixi.destroy();
//
// ลำดับชั้น (เหมือน scene.js): ท้องฟ้า -> ดาว -> พื้น -> กรอบช่องที่เมาส์ชี้ -> วัตถุเรียงความลึก
//                            -> แสงสีตามช่วงเวลา -> แสงไฟอาคารกลางคืน (blend 'screen')
// ชั้นพื้น / วัตถุ / แสงไฟ เป็น render group: เลื่อน/ซูมกล้องแค่เปลี่ยน matrix บน GPU ไม่ต้องคำนวณจุดใหม่
// ============================================================================

const HW = TILE_W / 2;
const HH = TILE_H / 2;
const STAR_COUNT = 45;
// หยุดหมุนซูมนานเท่านี้แล้วค่อยวาดภาพวัตถุใหม่ให้คมตามซูม (ระหว่างหมุนใช้ภาพเดิมย่อ/ขยายไปก่อน)
const ZOOM_SETTLE_MS = 200;
// เวลาสูงสุดต่อเฟรมที่ใช้วาดภาพวัตถุใหม่หลังซูม (ทยอยวาด ไม่ให้กระตุก)
const RASTER_BUDGET_MS = 6;

function hoverSpec(world) {
  return spec(-33, -1, 66, 34, ctx => world.drawFlatDiamond(ctx, 0, 0, 'rgba(250, 204, 21, 0.35)', '#facc15'));
}

// เงาอาคารในโหมดวางอาคาร (ภาพเดียวกับอาคารจริง กรอบกว้างพอทุกชนิด)
function ghostSpec(a) {
  const { world, b, isWinter } = a;
  return spec(-72, -112, 144, 152, ctx => world.drawBuilding(ctx, 0, 0, b, isWinter, false));
}

function zAfter(depths, v) {
  let lo = 0, hi = depths.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (depths[mid] <= v) lo = mid + 1; else hi = mid; }
  return lo - 0.5;
}

function glowSpec(r) {
  return spec(-r, -r, r * 2, r * 2, ctx => {
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, r);
    glow.addColorStop(0, 'rgba(253, 224, 71, 0.55)');
    glow.addColorStop(0.5, 'rgba(251, 146, 60, 0.22)');
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
  });
}

// ท้องฟ้า radial gradient (วาดที่ 1/4 ความละเอียดแล้วขยาย สีไล่เนียนอยู่แล้วจึงดูไม่ต่าง) + ดาวกลางคืน
class SkyLayer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1;
    this.canvas.height = 1;
    this.source = new CanvasSource({ resource: this.canvas, resolution: 1 });
    this.texture = new Texture({ source: this.source, dynamic: true });
    this.sprite = new Sprite(this.texture);
    this.stars = new Container();
    for (let s = 0; s < STAR_COUNT; s++) {
      const star = new Sprite(Texture.WHITE);
      star.scale.set(2, 2);
      this.stars.addChild(star);
    }
    this.key = '';
    this.starKey = '';
  }

  update(width, height, phase, animTime) {
    // ชุดพิกเซล: ทะเลเข้มสีเรียบ ไม่มีดาว (assets.js PIXEL_BACKDROP)
    const pixel = isPixelArt();
    const key = `${width}|${height}|${phase.skyTop}|${phase.skyBot}|${pixel ? 1 : 0}`;
    if (key !== this.key) {
      this.key = key;
      const cw = Math.max(1, Math.ceil(width / 4));
      const ch = Math.max(1, Math.ceil(height / 4));
      this.source.resize(cw, ch, 1);
      const ctx = this.canvas.getContext('2d');
      ctx.setTransform(cw / width, 0, 0, ch / height, 0, 0);
      if (pixel) ctx.fillStyle = PIXEL_BACKDROP;
      else {
        const grad = ctx.createRadialGradient(width / 2, height / 2, 40, width / 2, height / 2, Math.max(width, height) * 0.75);
        grad.addColorStop(0, phase.skyTop);
        grad.addColorStop(1, phase.skyBot);
        ctx.fillStyle = grad;
      }
      ctx.fillRect(0, 0, width, height);
      this.source.update();
      this.texture.update();
      this.sprite.scale.set(width / cw, height / ch);
    }

    this.stars.visible = !!phase.isNight && !pixel;
    if (!this.stars.visible) return;
    const starKey = `${width}|${height}`;
    const stars = this.stars.children;
    for (let s = 0; s < STAR_COUNT; s++) {
      const star = stars[s];
      if (starKey !== this.starKey) star.position.set((s * 197) % width, (s * 89) % (height * 0.65));
      star.alpha = 0.7 * (0.4 + 0.6 * Math.abs(Math.sin(animTime * 2 + s)));
    }
    this.starKey = starKey;
  }

  destroy() {
    this.texture.destroy(true);
  }
}

// แสงไฟอุ่นจากอาคารตอนกลางคืน ทุกอาคารยกเว้นฟาร์ม (เหมือน scene.js ไม่สนหมอก)
class GlowLayer {
  constructor() {
    this.root = new Container({ isRenderGroup: true });
    this.sprites = [];
  }

  update(isNight, glowTiles, cache, view = null) {
    this.root.visible = isNight;
    if (!isNight) return;
    const n = glowTiles.length / 3;
    while (this.sprites.length < n) {
      const s = new Sprite(Texture.EMPTY);
      s.blendMode = 'screen';
      this.root.addChild(s);
      this.sprites.push(s);
    }
    for (let k = 0; k < this.sprites.length; k++) {
      const s = this.sprites[k];
      if (k >= n) {
        s.visible = false;
        continue;
      }
      const gx = glowTiles[k * 3], gy = glowTiles[k * 3 + 1], r = glowTiles[k * 3 + 2];
      const x = (gx - gy) * HW, y = (gx + gy) * HH + 4;
      if (view && (x + r < view.x0 || x - r > view.x1 || y + r < view.y0 || y - r > view.y1)) {
        s.visible = false;
        continue;
      }
      s.visible = true;
      place(s, cache.get(r === 56 ? 'L|glow|56' : 'L|glow|38', glowSpec, r, true), x, y);
    }
  }
}

class PixiWorldScene {
  constructor(renderer) {
    this.renderer = renderer;
    this.cache = new TextureCache();
    this.stage = new Container();
    // input.js จัดการเมาส์เอง ไม่ต้องให้ Pixi ไล่หา hit test ทั้งฉาก
    this.stage.eventMode = 'none';
    this.stage.interactiveChildren = false;

    this.sky = new SkyLayer();
    this.ground = new GroundLayer(this.cache);
    this.hoverLayer = new Container();
    this.hover = new Sprite(Texture.EMPTY);
    this.hover.roundPixels = true;
    this.hoverLayer.addChild(this.hover);
    this.objects = new ObjectLayer(this.cache);
    // กรอบ hover ของช่องภูเขาที่ยกสูง: วาดบนยอดเขาหลังวัตถุ (ตัวบังภูเขาจะทับกรอบที่ระดับพื้น)
    // โหมดวางอาคาร: สีช่อง (วาดใหม่เมื่อ placement.version เปลี่ยน) + เงาอาคารในชั้นวัตถุ (เรียงความลึกเหมือนอาคารจริง)
    this.placeG = new Graphics();
    this.placeVer = -1;
    this.hoverLayer.addChild(this.placeG);
    this.ghost = new Sprite(Texture.EMPTY);
    this.ghost.visible = false;
    this.ghost.roundPixels = true;
    this.hoverTopLayer = new Container();
    this.hoverTop = new Sprite(Texture.EMPTY);
    this.hoverTop.roundPixels = true;
    this.hoverTopLayer.addChild(this.hoverTop);
    this.tint = new Sprite(Texture.WHITE);
    this.glow = new GlowLayer();
    // ฟองคำพูดแชท: พิกัดจอ ชั้นบนสุด (ไม่ติดสีกลางคืน)
    this.chat = new ChatLayer();
    // สงคราม (§21): ภาพรบ/ควัน ใต้แสงกลางคืน | พลุ เหนือแสงกลางคืน | ธง+นับถอยหลัง พิกัดจอ ใต้ฟองแชท
    this.war = new WarLayer();
    this.stage.addChild(this.sky.sprite, this.sky.stars, this.ground.root, this.hoverLayer, this.objects.root, this.hoverTopLayer, this.war.fxRoot,
      this.tint, this.glow.root, this.war.skyRoot, this.war.uiRoot, this.chat.root);
    this.worldLayers = [this.ground.root, this.hoverLayer, this.objects.root, this.hoverTopLayer, this.war.fxRoot, this.glow.root, this.war.skyRoot];
    this.renderGroupRoots = [this.ground.root, this.objects.root, this.glow.root];

    this.width = 0;
    this.height = 0;
    this.lastZoom = NaN;
    this.zoomChangedAt = 0;
    this.destroyed = false;
  }

  render(world, width, height, overlays) {
    if (this.destroyed || !world || !Array.isArray(world.grid) || world.grid.length === 0) return;
    overlays = overlays || gameState.overlays || {};
    width = Math.max(1, Math.floor(width));
    height = Math.max(1, Math.floor(height));
    if (width !== this.width || height !== this.height) {
      this.renderer.resize(width, height);
      this.width = width;
      this.height = height;
    }

    const now = performance.now();
    // สงคราม/พันธมิตร/ผู้ชนะของเฟรมนี้ (ป้ายชื่อเมือง ธง ภาพรบ พลุ อ่านจากตรงนี้)
    beginWarFrame(now);
    // ชุดพิกเซล: ซูมที่ยังไม่อยู่บนขั้น (เริ่มเกม / ดูทั้งแผนที่ / เพิ่งเปลี่ยนชุดภาพ) ปัดเข้าขั้นก่อน (pixelZoom.js)
    snapCameraZoom(world.camera, width, height);
    // กล้องตามชาวเมือง (camera.js) ก่อนคำนวณส่วนที่อยู่บนจอ
    followTick(world, now);
    const cam = world.camera;
    const zoom = cam.zoom > 0 ? cam.zoom : 1;
    this.updateTextureScale(zoom, now);

    // Ticker.system ของ Pixi (งาน GC + EventsTicker) เดินจากเฟรมของเกม ไม่มีลูป rAF แยก
    Ticker.system.update(now);

    const phase = getDayPhaseInfo(gameState.minutes);
    const isWinter = isWinterAt(gameState.minutes);
    const isNight = !!phase.isNight;
    const t = world.animTime || 0;

    this.sky.update(width, height, phase, t);
    this.ground.update(world, overlays, isWinter, t);
    this.updateHover(world, overlays);
    this.updatePlacement(world, isWinter);
    // ส่วนของโลกที่อยู่บนจอ (พิกัดโลก) ใช้ตัดวัตถุ/ตัวละคร/แสงไฟที่อยู่นอกจอ
    const view = { x0: (-width / 2 - cam.x) / zoom, y0: -cam.y / zoom, x1: (width / 2 - cam.x) / zoom, y1: (height - cam.y) / zoom };
    positionSmoother.beginFrame(now);
    this.objects.update(world, overlays, isWinter, isNight, t, view);
    positionSmoother.endFrame();
    this.glow.update(isNight, this.objects.glowTiles, this.cache, view);

    this.tint.visible = !!phase.tint;
    if (phase.tint) {
      const c = css(phase.tint);
      this.tint.tint = c.color;
      this.tint.alpha = c.alpha;
      this.tint.scale.set(width, height);
    }

    // ชุดพิกเซล: จุดกำเนิดโลกปัดเต็มพิกเซลจอ (ทุกช่องพื้นตรงกริดพิกเซลเดียวกัน)
    const ox = snapScreen(width / 2 + cam.x);
    const oy = snapScreen(cam.y);
    for (const layer of this.worldLayers) {
      layer.position.set(ox, oy);
      layer.scale.set(zoom, zoom);
    }

    // ธงสงครามก่อนฟองแชท (ฟองยกขึ้นพ้นธง warMarkerLift)
    this.war.update(world, width, height, overlays, now);
    this.chat.update(world, width, height, overlays);

    this.cache.processQueue(RASTER_BUDGET_MS);
    // ก่อนทำลาย texture ที่ไล่ออกจาก cache ต้องให้ทุก render group สร้างคำสั่งวาดใหม่ (batch เก่าอาจยังอ้างอยู่)
    if (this.cache.rebuildRequested) {
      for (const root of this.renderGroupRoots) if (root.renderGroup) root.renderGroup.structureDidChange = true;
      this.cache.rebuildRequested = false;
    }
    this.renderer.render({ container: this.stage });
    this.cache.endFrame();
  }

  // ความละเอียดภาพวัตถุ = ซูม x resolution ของจอ (1 พิกเซลภาพ = 1 พิกเซลจอ) เปลี่ยนหลังหยุดซูม
  updateTextureScale(zoom, now) {
    const target = Math.round(zoom * this.renderer.resolution * 1000) / 1000;
    if (zoom !== this.lastZoom) {
      this.lastZoom = zoom;
      this.zoomChangedAt = now;
    }
    if (this.cache.scale === 0 || (target !== this.cache.scale && now - this.zoomChangedAt >= ZOOM_SETTLE_MS)) {
      this.cache.setScale(target);
    }
  }

  updatePlacement(world, isWinter) {
    if (placement.version !== this.placeVer) {
      this.placeVer = placement.version;
      const g = this.placeG;
      g.clear();
      if (placement.active) {
        const N = placement.N;
        const C = PLACEMENT_COLORS;
        // k = ย่อรอบกลางช่อง (ขอบด้านในของช่อง ไม่ทับเส้นกริดเดิม)
        const diamond = (gx, gy, k = 1) => { const x = (gx - gy) * HW, y = (gx + gy) * HH + HH; return [x, y - HH * k, x + HW * k, y, x, y + HH * k, x - HW * k, y]; };
        for (const [set, fill, edge] of [[placement.sites, css(C.ok), css(C.okEdge)], [placement.zone, css(C.bad), css(C.badEdge)]]) {
          for (const i of set) {
            const gx = (i / N) | 0, gy = i % N;
            g.poly(diamond(gx, gy), true).fill(fill);
            g.poly(diamond(gx, gy, 0.86), true).stroke({ width: 1.2, color: edge.color, alpha: edge.alpha });
          }
        }
        const gh = placement.picked || placement.hover;
        if (gh) {
          const f = css(gh.ok ? C.hoverOk : C.hoverBad), s = css(gh.ok ? C.okStroke : C.badStroke);
          g.poly(diamond(gh.gx, gh.gy), true).fill(f).stroke({ width: 2.4, color: s.color, alpha: s.alpha });
        }
      }
    }
    const ghost = placementGhost();
    this.ghost.visible = !!ghost;
    if (!ghost) return;
    if (this.ghost.parent !== this.objects.root) this.objects.root.addChild(this.ghost);
    const b = ghost.building;
    const key = `PG|${b.type}|${b.kingdom}|${isWinter ? 1 : 0}|${spritesVersion()}`;
    const entry = this.cache.find(key) || this.cache.get(key, ghostSpec, { world, b, isWinter });
    place(this.ghost, entry, (ghost.gx - ghost.gy) * HW, (ghost.gx + ghost.gy) * HH);
    this.ghost.alpha = ghost.ok ? 0.72 : 0.45;
    this.ghost.zIndex = zAfter(this.objects.staticDepths, ghost.gx + ghost.gy + 0.01);
  }

  updateHover(world, overlays) {
    const ht = world.hoveredTile;
    const N = world.grid.length;
    const tile = ht && ht.gx >= 0 && ht.gy >= 0 && ht.gx < N && ht.gy < N ? world.grid[ht.gx][ht.gy] : null;
    const onMountain = !!tile && isRaisedMountain(tile, overlays.fog) && !tile.hasWaterfall;
    // โหมดวางอาคารมีกรอบช่องของตัวเอง (updatePlacement)
    this.hover.visible = !!tile && !onMountain && !placement.active;
    this.hoverTop.visible = onMountain && !placement.active;
    if (!tile || placement.active) return;
    const entry = this.cache.get('H|hover', hoverSpec, world, true);
    if (onMountain) place(this.hoverTop, entry, (ht.gx - ht.gy) * HW, (ht.gx + ht.gy) * HH - (tile.elevation || 24));
    else place(this.hover, entry, (ht.gx - ht.gy) * HW, (ht.gx + ht.gy) * HH);
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ground.destroy();
    this.objects.destroy();
    this.chat.destroy();
    this.war.destroy();
    this.stage.destroy({ children: true });
    this.sky.destroy();
    this.cache.destroy();
  }
}

/**
 * สร้างตัววาดโลกแบบ WebGL บน canvas ที่ให้มา
 * - canvas ต้องยังไม่เคยเรียก getContext('2d') (canvas เดียวมีได้แค่ context เดียว)
 * - คืน null ถ้าใช้ WebGL ไม่ได้ (หรือเป็น WebGL แบบซอฟต์แวร์ที่ช้า) ให้ใช้ Canvas2D เดิมแทน
 * @param {HTMLCanvasElement} canvas
 * @param {{ resolution?: number, autoDensity?: boolean, antialias?: boolean,
 *           powerPreference?: 'default'|'high-performance'|'low-power',
 *           failIfMajorPerformanceCaveat?: boolean }} [options]
 *   resolution ค่าเริ่มต้น 1 (เท่าตัววาดเดิมที่ canvas.width = innerWidth)
 *   ถ้าใช้ devicePixelRatio ให้ส่ง autoDensity: true ด้วย และอย่าแก้ canvas.width เอง
 * @returns {Promise<{ render(world: object, width: number, height: number, overlays?: object): void,
 *                     destroy(): void, renderer: import('pixi.js').Renderer } | null>}
 */
export async function createPixiRenderer(canvas, options = {}) {
  if (typeof window === 'undefined' || !canvas) return null;

  let renderer = null;
  try {
    renderer = await autoDetectRenderer({
      preference: ['webgl'],
      canvas,
      width: Math.max(1, canvas.width || window.innerWidth),
      height: Math.max(1, canvas.height || window.innerHeight),
      resolution: options.resolution ?? 1,
      autoDensity: options.autoDensity ?? false,
      antialias: options.antialias ?? true,
      background: 0x03050a,
      powerPreference: options.powerPreference ?? 'high-performance',
      failIfMajorPerformanceCaveat: options.failIfMajorPerformanceCaveat ?? true,
      eventFeatures: { move: false, globalMove: false, click: false, wheel: false }
    });
  } catch (err) {
    console.warn('[PixiWorldRenderer] ใช้ WebGL ไม่ได้ จะใช้ Canvas2D แทน:', err);
    return null;
  }

  // ปิดลูป rAF ของ Ticker.system (Pixi เริ่มเองตอนสร้าง renderer เพราะ SchedulerSystem/EventsTicker)
  // แล้วให้ scene.render เรียก Ticker.system.update() เองเฟรมละครั้ง
  Ticker.system.autoStart = false;
  Ticker.system.stop();

  let scene;
  try {
    scene = new PixiWorldScene(renderer);
  } catch (err) {
    console.warn('[PixiWorldRenderer] สร้างฉาก WebGL ไม่สำเร็จ จะใช้ Canvas2D แทน:', err);
    renderer.destroy({ removeView: false });
    return null;
  }

  let destroyed = false;
  return {
    renderer,
    /** ฉากภายใน (cache, ชั้นพื้น/วัตถุ) สำหรับ QA/ดีบักเท่านั้น */
    get debug() { return scene; },
    render(world, width, height, overlays) {
      if (!destroyed) scene.render(world, width, height, overlays);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      scene.destroy();
      renderer.destroy({ removeView: false });
    }
  };
}
