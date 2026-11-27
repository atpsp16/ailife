import { CanvasSource, Container, Graphics, Matrix, Sprite, Texture } from 'pixi.js';
import { TILE_DEPTH, TILE_H, TILE_W } from '@/game/config/constants';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { computeDoorMasks, doorStepPoints, DOORSTEP_COLORS, forEachDoorStep } from '@/game/render/doors';
import { peakFaces, peakHeight, peakOf } from '@/game/render/mountain';
import { computeShoreMasks, forEachFoamDot, forEachShoreEdge, SHORE_STYLE } from '@/game/render/shore';
import { drawFishShadow, fishShadowPose, fishSpotResting, groundEdgeFrames, groundImage, groundMatrix, groundTextureName, groundTileFrame, isPixelArt, mountainSprite, resourceSprite, shoreFoamFrames, spritesVersion, waterPhase, waterTileFrame } from '@/game/render/assets';
import { atlasTexture } from '@/game/render/pixi/atlasTextures';
import { biomeLook } from '@/game/render/biomeLook';
import { css, mixColor, toHex } from '@/game/render/pixi/colors';
import { disposeSprite, disposeTree, place, spec } from '@/game/render/pixi/TextureCache';
import { PLAZA_COLORS } from '@/game/world/render/ground';

// ============================================================================
// พื้นแผนที่แบบ WebGL
// - พื้นที่ไม่ขยับเป็นรูปทรงเวกเตอร์ (Graphics) คมทุกระดับซูม ไม่ต้องวาดใหม่ตอนซูม/เลื่อนกล้อง
// - แบ่งเป็นแถบตามแนวทแยง (gx + gy) แต่ละแถบวาดใหม่เฉพาะตอนช่องในแถบเปลี่ยน
// - ส่วนที่ขยับ (คลื่น ปลา สายน้ำตก) เป็น Sprite ขยับตำแหน่งทุกเฟรม
//   * ถ้ามีช่องด้านหน้าบังได้ (น้ำตก / น้ำหลังภูเขา) จะตัดแถบหลังแนวทแยงของช่องนั้น
//     แล้ววางส่วนที่ขยับไว้ระหว่างแถบ ช่องด้านหน้า (แถบถัดไป) จึงบังได้ถูกต้องเหมือน ground.js
//   * ที่เหลือไม่มีอะไรบัง วางไว้ชั้นบนสุดของพื้นรวมกันชุดเดียว (batch เดียว)
// - ชุดพิกเซลอาร์ต (assets.js isPixelArt): ช่องพื้นเป็นภาพ tile.<เขต>.v1..v3 จาก atlas (Graphics.texture ในแถบเดิม)
//   ผิวน้ำเป็น Sprite ในชั้นใต้แถบทั้งหมด (waterLayer) สลับเฟรม f1..f3 — ช่องบกที่อยู่สูงกว่าทับขอบน้ำเองตามลำดับ
// ============================================================================

const HW = TILE_W / 2;
const HH = TILE_H / 2;
const BAND_TILE_CAP = 240;
// สีพื้นที่สีอาณาจักร `${color}33` ทับ = ผสมสีอาณาจักร 20%
const TERRITORY_MIX = 0x33 / 255;

const C = {
  fogTop: css('#0f172a'), fogLeft: css('#090d16'), fogRight: css('#030712'), fogStroke: css('#1e293b'),
  water: css('#38bdf8'), waterLeft: css('#0284c7'), waterRight: css('#0369a1'), waterStroke: css('rgba(255,255,255,0.12)'),
  snow: css('#e2e8f0'), jungleA: css('#34d399'), jungleB: css('#10b981'), amberA: css('#fde047'), amberB: css('#facc15'),
  mintA: css('#86efac'), mintB: css('#6ee7b7'),
  dirtLeft: css('#b3826d'), dirtRight: css('#8f6250'), dirtLeftWinter: css('#94a3b8'), dirtRightWinter: css('#64748b'),
  grassStroke: css('rgba(15, 23, 42, 0.12)'),
  decoWinter: css('#ffffff'), decoJungle: css('#047857'), decoMint: css('#fef08a'),
  peak: css('#94a3b8'), peakSnow: css('#f8fafc'), cliffLeft: css('#64748b'), cliffRight: css('#475569'),
  fishShadow: css('rgba(15, 23, 42, 0.22)'),
  plazaA: css(PLAZA_COLORS.slabA), plazaB: css(PLAZA_COLORS.slabB), plazaMortar: css(PLAZA_COLORS.mortar),
  plazaAWinter: css(PLAZA_COLORS.slabAWinter), plazaBWinter: css(PLAZA_COLORS.slabBWinter), plazaMortarWinter: css(PLAZA_COLORS.mortarWinter),
  stepBase: css(DOORSTEP_COLORS.base), stepTop: css(DOORSTEP_COLORS.top), stepBaseWinter: css(DOORSTEP_COLORS.baseWinter), stepTopWinter: css(DOORSTEP_COLORS.topWinter)
};

// สีพื้นเรียบต่อเขต (biomeLook.js) แปลงเป็นสี Pixi ครั้งเดียวต่อเขต
const BIOME_CSS = new Map();
function biomeCss(biome) {
  let c = BIOME_CSS.get(biome);
  if (!c) {
    const l = biomeLook(biome);
    c = { a: css(l.a), b: css(l.b), deco: css(l.deco) };
    BIOME_CSS.set(biome, c);
  }
  return c;
}

const WAVE_COLOR = 0xffffff;
const FISH_COLOR = 0xfb923c;
const FALL_STREAK_COLOR = 0xe0f2fe;

function fishSpec(color) {
  return spec(-8, -3, 13.5, 6, ctx => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.5, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(-7, -2.5);
    ctx.lineTo(-7, 2.5);
    ctx.closePath();
    ctx.fill();
  });
}

// ---------------------------------------------------------------------------
// พื้นผิวพื้น (assets.js loadGroundTextures): texture ต่อชื่อ ปูแบบพิกัดโลกด้วย fill matrix ตัวเดียวกับ Canvas2D
// - mipmap + anisotropic: ซูมออกแล้วไม่เป็นลายแตก
// - น้ำ: วาดภาพลง canvas ของตัวเองแล้วเลื่อนช้าๆ (~10 ครั้ง/วินาที อัปโหลด texture ใหม่) แถบพื้นไม่ต้องวาดใหม่
// ---------------------------------------------------------------------------
const WATER_DRIFT = { s: 7, t: 3.5 }; // พิกเซลพื้นผิวต่อวินาที
const WATER_STEP = 0.1;
let gtex = { ver: -1, fills: new Map(), water: null };
const PLAZA_SNOW = { color: 0xf1f5f9, alpha: 0.42 };

function groundFill(name) {
  if (!name) return null;
  if (gtex.ver !== spritesVersion()) gtex = { ver: spritesVersion(), fills: new Map(), water: null };
  let f = gtex.fills.get(name);
  if (f === undefined) {
    f = null;
    const img = groundImage(name);
    const m = groundMatrix();
    if (img && m) {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      const source = new CanvasSource({ resource: canvas, autoGenerateMipmaps: true });
      source.style.addressMode = 'repeat';
      source.style.scaleMode = 'linear';
      source.style.mipmapFilter = 'linear';
      source.style.maxAnisotropy = 8;
      f = { texture: new Texture({ source }), matrix: new Matrix(...m), textureSpace: 'global' };
      if (name === 'water') gtex.water = { img, canvas, source, step: -1 };
    }
    gtex.fills.set(name, f);
  }
  return f;
}

// เลื่อนลายน้ำ: วาดภาพน้ำซ้อน 4 ชิ้นที่ตำแหน่งเลื่อน (วนรอบ) ลง canvas เดิม แล้วอัปโหลดใหม่
function driftWater(t) {
  const w = gtex.water;
  if (!w) return;
  const step = Math.floor(t / WATER_STEP);
  if (step === w.step) return;
  w.step = step;
  const W = w.canvas.width, H = w.canvas.height;
  const ox = ((t * WATER_DRIFT.s) % W + W) % W, oy = ((t * WATER_DRIFT.t) % H + H) % H;
  const ctx = w.canvas.getContext('2d');
  for (const dx of [ox - W, ox]) for (const dy of [oy - H, oy]) ctx.drawImage(w.img, dx, dy);
  w.source.update();
}

// เงาปลาใต้น้ำ (แหล่งปลาภาพวาดตอนพัก) ตรงกับ ground.js drawWaterAnim
const fishShadowSpec = () => spec(-11, -3.5, 18.5, 7, ctx => drawFishShadow(ctx));

function rectsOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export class GroundLayer {
  constructor(cache) {
    this.cache = cache;
    this.root = new Container({ isRenderGroup: true });
    this.freeAnim = new Container();
    this.bands = [];
    this.bandOfDiag = null;
    this.items = [];
    this.gridRef = null;
    this.size = 0;
    this.key = '';
    this.sigs = null;
    this.ownerIds = new Map();
    this.lastT = NaN;
    // ผิวน้ำชุดพิกเซล (ใต้แถบพื้นทั้งหมด)
    this.waterLayer = new Container();
    this.waterFrame = null;
    this.isWinter = false;
  }

  update(world, overlays, isWinter, t) {
    this.isWinter = isWinter;
    const grid = world.grid;
    const N = grid.length;
    if (grid !== this.gridRef || N !== this.size) this.layout(grid);

    // รุ่นของชุดภาพวาดสำเร็จรูปอยู่ใน key ด้วย (แหล่งปลามีภาพ = ไม่วาดเงาปลาในผิวน้ำ)
    const key = `${isWinter ? 1 : 0}|${overlays.fog ? 1 : 0}|${overlays.grid ? 1 : 0}|${overlays.territory ? 1 : 0}|${spritesVersion()}`;
    // ช่องประตูอาคาร (บันไดหน้าประตู) ไล่ช่องครั้งเดียวต่อเฟรม
    const doors = this.doorMasks = computeDoorMasks(grid);
    // ฟองตลิ่ง (shore.js): ขอบช่องน้ำที่ติดบก
    const shores = this.shoreMasks = computeShoreMasks(grid, overlays.fog);
    let animDirty = false;
    if (key !== this.key) {
      this.key = key;
      for (let gx = 0; gx < N; gx++) {
        for (let gy = 0; gy < N; gy++) this.sigs[gx * N + gy] = this.tileSig(grid[gx][gy], overlays, doors[gx * N + gy], shores[gx * N + gy], borderMask(grid, gx, gy, overlays));
      }
      for (const band of this.bands) band.dirty = true;
      animDirty = true;
    } else {
      const sigs = this.sigs;
      for (let gx = 0; gx < N; gx++) {
        const col = grid[gx];
        for (let gy = 0; gy < N; gy++) {
          const i = gx * N + gy;
          const s = this.tileSig(col[gy], overlays, doors[i], shores[i], borderMask(grid, gx, gy, overlays));
          if (sigs[i] !== s) {
            sigs[i] = s;
            this.bands[this.bandOfDiag[gx + gy]].dirty = true;
            animDirty = true;
          }
        }
      }
    }

    for (const band of this.bands) {
      if (band.dirty) this.drawBand(band, grid, overlays, isWinter);
    }
    if (animDirty) this.refreshAnim(grid, overlays);
    this.animate(t);
  }

  // ข้อมูลที่มีผลต่อหน้าตาพื้นของช่อง (แบบเดียวกับ tileGroundSig ใน ground.js)
  tileSig(tile, overlays, doorMask = 0, shoreMask = 0, border = 0) {
    let s = tile.terrain.charCodeAt(0);
    if (!tile.object && !tile.building) s += 1000;
    if (tile.object?.type === 'fish_spot') s += 2000;
    if (overlays.fog && tile.explored) s += 4000;
    if (overlays.territory && tile.owner && KINGDOM_SPAWNS[tile.owner]) {
      let id = this.ownerIds.get(tile.owner);
      if (id === undefined) { id = this.ownerIds.size + 1; this.ownerIds.set(tile.owner, id); }
      s += 10000 * id;
    }
    if (tile.reserved === 'plaza') s += 100000;
    if (doorMask) s += 200000 * doorMask;
    if (shoreMask) s += 4000000 * shoreMask;
    if (border) s += 100000000 * border;
    return s;
  }

  // จัดแถบและรายการส่วนที่ขยับใหม่ (เรียกเมื่อสร้าง/โหลดโลกใหม่ ภูมิประเทศเปลี่ยนเฉพาะตอนนั้น)
  layout(grid) {
    // ปลาใช้ภาพ cache แบบ dynamic ต้องเลิกฟัง texture ก่อนทำลาย (disposeSprite) ไม่งั้นหน่วยความจำรั่ว
    for (const band of this.bands) {
      band.g.destroy();
      disposeTree(band.anim);
    }
    for (const c of this.freeAnim.removeChildren()) disposeSprite(c);
    for (const c of this.waterLayer.removeChildren()) disposeSprite(c);
    this.root.removeChildren();
    this.root.addChild(this.waterLayer);
    this.waterFrame = null;

    const N = grid.length;
    this.gridRef = grid;
    this.size = N;
    this.key = '';
    this.sigs = new Int32Array(N * N);
    this.lastT = NaN;

    const diagCount = Math.max(1, 2 * N - 1);
    const split = new Uint8Array(diagCount);
    const items = [];
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        const tile = grid[gx][gy];
        const x = (gx - gy) * HW;
        const y = (gx + gy) * HH;
        if (tile.terrain === 'water') {
          const occluded = this.waterMayBeOccluded(grid, gx, gy, x, y);
          if (occluded) split[gx + gy] = 1;
          items.push({ water: true, gx, gy, x, y, occluded, visible: false, wave: null, fish: null, fishEntry: null, shadowFish: false });
        } else if (tile.terrain === 'mountain' && tile.hasWaterfall) {
          // สายน้ำตกลงมาถึงขอบล่างของช่อง ช่องด้านหน้าบังเสมอ
          split[gx + gy] = 1;
          items.push({ water: false, gx, gy, x, y, h: tile.elevation || 24, occluded: true, visible: false, s1: null, s2: null });
        }
      }
    }

    this.bands = [];
    this.bandOfDiag = new Int32Array(diagCount);
    let d0 = 0;
    let count = 0;
    for (let d = 0; d < diagCount; d++) {
      count += Math.min(d, diagCount - 1 - d) + 1;
      this.bandOfDiag[d] = this.bands.length;
      if (count >= BAND_TILE_CAP || split[d] || d === diagCount - 1) {
        const g = new Graphics();
        g.context.batchMode = 'no-batch';
        const anim = new Container();
        this.bands.push({ d0, d1: d, g, anim, dirty: true });
        this.root.addChild(g, anim);
        d0 = d + 1;
        count = 0;
      }
    }
    this.root.addChild(this.freeAnim);

    for (const it of items) {
      const parent = it.occluded ? this.bands[this.bandOfDiag[it.gx + it.gy]].anim : this.freeAnim;
      if (it.water) {
        it.px = new Sprite(Texture.EMPTY);
        it.px.roundPixels = true;
        it.px.visible = false;
        this.waterLayer.addChild(it.px);
        it.wave = new Sprite(Texture.WHITE);
        it.wave.scale.set(14, 1.2);
        it.wave.alpha = 0.55;
        it.fish = new Sprite(Texture.EMPTY);
        parent.addChild(it.wave, it.fish);
      } else {
        it.s1 = new Sprite(Texture.WHITE);
        it.s2 = new Sprite(Texture.WHITE);
        it.s1.scale.set(2, 8);
        it.s2.scale.set(2, 8);
        it.s1.x = it.x - 3;
        it.s2.x = it.x + 2;
        parent.addChild(it.s1, it.s2);
      }
    }
    this.items = items;
  }

  // ภูเขาด้านหน้า (ช่อง +0..2 ทั้งสองแกน) ทับบริเวณคลื่น/ปลาได้ไหม (ไม่สนหมอก: ภูเขาในหมอกแค่ราบลง)
  waterMayBeOccluded(grid, gx, gy, x, y) {
    const N = grid.length;
    const r = { x: x - 15, y: y + 12, w: 28, h: 12 };
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 2; j++) {
        const tx = gx + i, ty = gy + j;
        if ((i === 0 && j === 0) || tx >= N || ty >= N) continue;
        const t = grid[tx][ty];
        if (t.terrain !== 'mountain') continue;
        const px = (tx - ty) * HW, py = (tx + ty) * HH;
        const art = mountainSprite(grid, tx, ty);
        const top = art ? py + 16 + art.top - 2 : py - (t.elevation || 24) - peakHeight(grid, tx, ty) - 2;
        const b = { x: px - HW - 2, y: top, w: TILE_W + 4, h: py + TILE_H + TILE_DEPTH + 6 - top };
        if (rectsOverlap(b, r)) return true;
      }
    }
    return false;
  }

  drawBand(band, grid, overlays, isWinter) {
    const N = grid.length;
    const g = band.g;
    g.clear();
    g.context.batchMode = 'no-batch';
    // ชุดพิกเซล: ปัดจุดเต็มพิกเซลจอ (ชุดเดิมไม่ปัด เหมือนก่อน) — แถบวาดใหม่ทุกครั้งที่ชุดภาพเปลี่ยน (key มี spritesVersion)
    g.roundPixels = isPixelArt();
    for (let d = band.d0; d <= band.d1; d++) {
      const gx0 = Math.max(0, d - N + 1);
      const gx1 = Math.min(d, N - 1);
      for (let gx = gx0; gx <= gx1; gx++) drawTile(g, grid[gx][d - gx], gx, d - gx, overlays, isWinter, this.doorMasks?.[gx * N + d - gx] || 0, grid, this.shoreMasks?.[gx * N + d - gx] || 0, borderMask(grid, gx, d - gx, overlays));
    }
    band.dirty = false;
  }

  refreshAnim(grid, overlays) {
    for (const it of this.items) {
      const tile = grid[it.gx][it.gy];
      // ภูมิประเทศคงที่หลังสร้างโลก (ENGINE.md) แต่กันไว้: ถ้าช่องไม่ใช่น้ำ/น้ำตกแล้วก็ไม่วาดส่วนที่ขยับ
      // ช่องน้ำตกที่มีภาพ cliff_fall: น้ำตกอยู่ในภาพแล้ว (ObjectLayer วาด) ไม่วาดสายน้ำ
      const sameTerrain = it.water ? tile.terrain === 'water' : (tile.terrain === 'mountain' && tile.hasWaterfall && !mountainSprite(grid, it.gx, it.gy));
      const visible = sameTerrain && !(overlays.fog && !tile.explored);
      const kCfg = overlays.territory && tile.owner ? KINGDOM_SPAWNS[tile.owner] : null;
      const kColor = kCfg ? css(kCfg.color).color : -1;
      it.visible = visible;
      if (it.water) {
        // ชุดพิกเซล: ผิวน้ำเป็นภาพเฟรม (animate) ไม่มีขีดคลื่น | ฟองตลิ่งพิกเซลตามด้านที่ติดบก (หน้าหนาวน้ำแข็ง = ไม่มีฟอง)
        const pixel = isPixelArt() && !!waterTileFrame(0);
        it.px.visible = visible && pixel;
        it.foamMask = visible && pixel && !this.isWinter ? this.shoreMasks?.[it.gx * grid.length + it.gy] || 0 : 0;
        it.foam ??= [];
        for (let i = 0; i < 4; i++) {
          const on = !!(it.foamMask & (1 << i));
          if (on && !it.foam[i]) { it.foam[i] = new Sprite(Texture.EMPTY); it.foam[i].roundPixels = true; this.waterLayer.addChild(it.foam[i]); }
          if (it.foam[i]) it.foam[i].visible = on;
        }
        // ขีดคลื่นเฉพาะน้ำสีเรียบ (พื้นผิวน้ำมีลายคลื่นและเลื่อนเอง driftWater)
        it.wave.visible = visible && !pixel && !groundImage('water');
        it.wave.tint = kColor < 0 ? WAVE_COLOR : mixColor(WAVE_COLOR, kColor, TERRITORY_MIX);
        const hasFish = visible && tile.object?.type === 'fish_spot' && !resourceSprite('fish_spot');
        // แหล่งปลาภาพวาด: sprite เดียวกันแสดงเงาปลาว่ายตอนปลาพัก (animate)
        it.shadowFish = visible && tile.object?.type === 'fish_spot' && !!resourceSprite('fish_spot');
        if (it.shadowFish) { it.fishEntry = this.cache.get('G|fishshadow', fishShadowSpec, null, true); it.fish.texture = it.fishEntry.texture; }
        it.fish.visible = hasFish;
        it.fish.scale.x = 1;
        if (hasFish) {
          const color = toHex(kColor < 0 ? FISH_COLOR : mixColor(FISH_COLOR, kColor, TERRITORY_MIX));
          it.fishEntry = this.cache.get(`G|fish|${color}`, fishSpec, color, true);
          it.fish.texture = it.fishEntry.texture;
        }
      } else {
        const tint = kColor < 0 ? FALL_STREAK_COLOR : mixColor(FALL_STREAK_COLOR, kColor, TERRITORY_MIX);
        it.s1.visible = visible;
        it.s2.visible = visible;
        it.s1.tint = tint;
        it.s2.tint = tint;
      }
    }
    this.lastT = NaN;
    this.waterFrame = null;
  }

  animate(t) {
    if (t === this.lastT) return;
    this.lastT = t;
    driftWater(t);
    // ผิวน้ำชุดพิกเซล: เปลี่ยน texture ทุกช่องพร้อมกันเฉพาะตอนเฟรมเปลี่ยน (~2 ครั้ง/วินาที)
    const wf = isPixelArt() ? waterTileFrame(t, this.isWinter) : null;
    if (wf && wf !== this.waterFrame) {
      this.waterFrame = wf;
      const tex = atlasTexture(wf);
      const k = wf.width / wf.sw;
      const phase = waterPhase(t);
      for (const it of this.items) {
        if (!it.water) continue;
        it.px.texture = tex;
        it.px.scale.set(k, k);
        // ผิวน้ำต่ำกว่าพื้น 4 หน่วย (2 พิกเซลศิลป์) เหมือนพื้นเวกเตอร์ extruded(y + 4)
        it.px.position.set(it.x + wf.left, it.y + HH + 4 + wf.top);
        if (it.foamMask) {
          // ฟองตลิ่ง: ชิ้นเรียงตามบิตด้าน (1, 2, 4, 8) ตรงกับ it.foam[0..3]
          const ff = shoreFoamFrames(it.foamMask, it.gx, it.gy, phase, FOAM_TMP);
          let j = 0;
          for (let i = 0; i < 4; i++) {
            if (!(it.foamMask & (1 << i))) continue;
            const f = ff[j++];
            const s = it.foam[i];
            if (!f || !s) continue;
            s.texture = atlasTexture(f);
            s.scale.set(k, k);
            s.position.set(it.x + f.left, it.y + HH + 4 + f.top);
          }
        }
      }
    }
    for (const it of this.items) {
      if (!it.visible) continue;
      if (it.water) {
        const wave = Math.sin(t * 2.5 + it.gx * 0.7 + it.gy * 0.5) * 1.5;
        it.wave.position.set(it.x - 7 + wave, it.y + HH + 4 - 0.6);
        if (it.shadowFish) {
          const resting = fishSpotResting(it.gx, it.gy);
          it.fish.visible = resting;
          if (resting) {
            const p = fishShadowPose(it.gx, it.gy, t);
            const cx = it.x + p.dx, cy = it.y + 18 + p.dy;
            place(it.fish, it.fishEntry, cx, cy);
            it.fish.scale.x = p.dir;
            if (p.dir < 0) it.fish.x = cx - it.fishEntry.x;
          }
        } else if (it.fish.visible) {
          const swim = Math.sin(t * 3 + it.gx + it.gy) * 4;
          place(it.fish, it.fishEntry, it.x + swim, it.y + 18);
        }
      } else {
        const flow = (t * 20) % 10;
        const top = it.y + TILE_H - it.h;
        it.s1.y = top + flow;
        it.s2.y = top + ((flow + 5) % 10);
      }
    }
  }

  destroy() {
    for (const c of this.freeAnim.children.slice()) disposeSprite(c);
    for (const band of this.bands) disposeTree(band.anim);
    for (const c of this.waterLayer.children.slice()) disposeSprite(c);
    this.root.destroy({ children: true });
    this.bands = [];
    this.items = [];
  }
}

// ---------------------------------------------------------------------------
// รูปทรงพื้นแต่ละช่อง (ตรงกับ drawGroundTile / drawExtrudedTile / drawMountainCliff ใน ground.js)
// ---------------------------------------------------------------------------
// ฟองตลิ่ง / ขอบน้ำแข็ง (shore.js) ตรงกับ ground.js drawShore
const SHORE_PX = {
  summer: { outer: css(SHORE_STYLE.summer.outer), inner: css(SHORE_STYLE.summer.inner), dot: css(SHORE_STYLE.summer.dot) },
  winter: { outer: css(SHORE_STYLE.winter.outer), inner: css(SHORE_STYLE.winter.inner), dot: css(SHORE_STYLE.winter.dot) },
};
function drawShore(g, x, y, gx, gy, mask, isWinter) {
  const st = SHORE_STYLE[isWinter ? 'winter' : 'summer'];
  const px = SHORE_PX[isWinter ? 'winter' : 'summer'];
  forEachShoreEdge(x, y, mask, (x1, y1, x2, y2, front, bit) => {
    g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: st.outerW, color: px.outer.color, alpha: px.outer.alpha, cap: 'round' });
    g.moveTo(x1, y1).lineTo(x2, y2).stroke({ width: st.innerW, color: px.inner.color, alpha: px.inner.alpha, cap: 'round' });
    forEachFoamDot(gx, gy, x1, y1, x2, y2, bit, (cx, cy, r, a) => g.circle(cx, cy, r).fill({ color: px.dot.color, alpha: a }));
  });
}

/**
 * ช่องพื้นชุดพิกเซล: ภาพช่องจาก atlas (จุดยึดกลางช่อง (x, y + 16)) | น้ำ = ผิวน้ำอยู่ใน waterLayer แถบวาดแค่ฟองตลิ่ง
 * ภูเขาที่มีภาพ: พื้นของเขตใต้ภาพภูเขา (ObjectLayer วาดตัวภูเขา) | คืน false = ไม่มีภาพ ให้วาดแบบเดิม
 */
const OPAQUE_FILL = { color: 0xffffff, alpha: 1 };
const EDGE_TMP = [];
const FOAM_TMP = [];
function drawPixelTile(g, tile, gx, gy, x, y, overlays, isWinter, shoreMask, grid) {
  if (tile.terrain === 'water') {
    // (ฟองตลิ่งแบบเส้นนุ่มไม่ใช้กับชุดพิกเซล ตรงกับ Canvas2D — ฟองพิกเซลเป็นขั้นถัดไป)
    return !!waterTileFrame(0);
  }
  if (tile.terrain === 'mountain' && !mountainSprite(grid, gx, gy)) return false;
  const f = groundTileFrame(tile, gx, gy, isWinter);
  if (!f) return false;
  // GraphicsContext.texture() ใช้ alpha ของ fill ล่าสุด (เขตแดน 0.14 / ฟองตลิ่ง 0.55–0.9) → ตั้งกลับทึบก่อนทุกครั้ง
  g.setFillStyle(OPAQUE_FILL);
  g.texture(atlasTexture(f), 0xffffff, x + f.left, y + HH + f.top, f.width, f.height);
  // ขอบหยักจากเขตข้างเคียงที่ลำดับสูงกว่า (ทับเฉพาะหน้าบนของช่องนี้)
  for (const ef of groundEdgeFrames(grid, gx, gy, isWinter, !!overlays.fog, EDGE_TMP)) {
    g.texture(atlasTexture(ef), 0xffffff, x + ef.left, y + HH + ef.top, ef.width, ef.height);
  }
  if (overlays.grid) g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true).stroke({ width: 1, color: C.grassStroke.color, alpha: C.grassStroke.alpha });
  return true;
}

// ชุดพิกเซล: เขตแดนเป็นสีจางทั้งผืน + เส้นขอบเฉพาะด้านที่ติดช่องนอกเขต (ไม่ขีดทุกช่องจนพื้นพิกเซลกลายเป็นตาราง)
// บิตด้าน (แบบ shore.js): บนขวา gy-1 = 1 | บนซ้าย gx-1 = 2 | ล่างขวา gx+1 = 4 | ล่างซ้าย gy+1 = 8
const BORDER_DIRS = [[0, -1, 1], [-1, 0, 2], [1, 0, 4], [0, 1, 8]];
function borderMask(grid, gx, gy, overlays) {
  if (!overlays.territory || !isPixelArt()) return 0;
  const owner = grid[gx][gy].owner;
  if (!owner || !KINGDOM_SPAWNS[owner]) return 0;
  let m = 0;
  for (const [dx, dy, bit] of BORDER_DIRS) if (grid[gx + dx]?.[gy + dy]?.owner !== owner) m |= bit;
  return m;
}

function drawTile(g, tile, gx, gy, overlays, isWinter, doorMask = 0, grid = null, shoreMask = 0, border = 0) {
  const x = (gx - gy) * HW;
  const y = (gx + gy) * HH;

  if (overlays.fog && !tile.explored) {
    extruded(g, x, y, C.fogTop, C.fogLeft, C.fogRight, overlays.grid ? C.fogStroke : null);
    return;
  }

  const tex = groundFill(groundTextureName(tile, isWinter));
  if (isPixelArt() && drawPixelTile(g, tile, gx, gy, x, y, overlays, isWinter, shoreMask, grid)) {
    // พื้นชุดพิกเซล (ประตู/เขตแดนวาดต่อด้านล่างเหมือนเดิม)
  } else if (tile.terrain === 'water') {
    extruded(g, x, y + 4, tex || C.water, C.waterLeft, C.waterRight, overlays.grid ? C.waterStroke : null);
    // แหล่งปลา: เงาน้ำลึกใต้ปลา (คลื่น/ปลาเป็น sprite วาดทับทีหลัง) ตรงกับ ground.js drawWaterAnim
    if (tile.object?.type === 'fish_spot' && !resourceSprite('fish_spot')) g.ellipse(x, y + 16, 12, 5.5).fill(C.fishShadow);
    if (shoreMask) drawShore(g, x, y, gx, gy, shoreMask, isWinter);
  } else if (tile.terrain === 'mountain' && mountainSprite(grid, gx, gy)) {
    // ภาพวาดสำเร็จรูป: ชั้นพื้นมีแค่ฐานหินระดับพื้น ตัวภูเขาอยู่ใน ObjectLayer (ลำดับความลึก)
    extruded(g, x, y, isWinter ? C.peakSnow : C.peak, C.cliffLeft, C.cliffRight, null);
  } else if (tile.terrain === 'mountain') {
    const h = tile.elevation || 24;
    extruded(g, x, y - h, isWinter ? C.peakSnow : C.peak, C.cliffLeft, C.cliffRight, null);
    g.poly([x - HW, y + HH - h, x, y + TILE_H - h, x, y + TILE_H + TILE_DEPTH, x - HW, y + HH + TILE_DEPTH], true).fill(C.cliffLeft);
    g.poly([x + HW, y + HH - h, x, y + TILE_H - h, x, y + TILE_H + TILE_DEPTH, x + HW, y + HH + TILE_DEPTH], true).fill(C.cliffRight);
    drawPeak(g, x, y - h, peakOf(grid, gx, gy), isWinter);
    if (tile.hasWaterfall) g.rect(x - 6, y + TILE_H - h, 12, h + 14).fill(C.water);
  } else if (tile.reserved === 'plaza' && tex) {
    extruded(g, x, y, tex, isWinter ? C.dirtLeftWinter : C.dirtLeft, isWinter ? C.dirtRightWinter : C.dirtRight, overlays.grid ? C.grassStroke : null);
    if (isWinter) g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true).fill(PLAZA_SNOW);
  } else if (tile.reserved === 'plaza') {
    plaza(g, x, y, isWinter, overlays.grid ? C.grassStroke : null);
  } else {
    const even = (gx + gy) % 2 === 0;
    let top;
    if (isWinter) top = C.snow;
    else top = even ? biomeCss(tile.biome).a : biomeCss(tile.biome).b;
    extruded(g, x, y, tex || top,
      isWinter ? C.dirtLeftWinter : C.dirtLeft,
      isWinter ? C.dirtRightWinter : C.dirtRight,
      overlays.grid ? C.grassStroke : null);

    // จุดตกแต่งเฉพาะพื้นสีเรียบ (พื้นผิวมีรายละเอียดในตัวแล้ว)
    if (!tex && !tile.object && !tile.building && tile.deco > 0.78) {
      g.circle(x - 3, y + 14, 1.8).fill(isWinter ? C.decoWinter : biomeCss(tile.biome).deco);
    }
  }

  // แผ่นหินหน้าประตูอาคาร (ตรงกับ ground.js drawDoorSteps)
  if (doorMask && tile.terrain === 'grass') {
    forEachDoorStep(x, y, doorMask, (cx, cy, dir) => {
      g.poly(doorStepPoints(cx, cy, dir), true).fill(isWinter ? C.stepBaseWinter : C.stepBase);
      g.poly(doorStepPoints(cx, cy - 0.8, dir, 0.16, 0.11), true).fill(isWinter ? C.stepTopWinter : C.stepTop);
    });
  }

  if (overlays.territory && tile.owner) {
    const kCfg = KINGDOM_SPAWNS[tile.owner];
    if (kCfg && isPixelArt()) {
      const base = css(kCfg.color);
      const edge = css(kCfg.border);
      g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true).fill({ color: base.color, alpha: TERRITORY_MIX * 0.7 });
      const T = [x, y], R = [x + HW, y + HH], B = [x, y + TILE_H], L = [x - HW, y + HH];
      for (const [p, q, bit] of [[T, R, 1], [L, T, 2], [R, B, 4], [B, L, 8]]) {
        if (border & bit) g.moveTo(p[0], p[1]).lineTo(q[0], q[1]).stroke({ width: 2, color: edge.color, alpha: Math.min(1, edge.alpha + 0.25) });
      }
    } else if (kCfg) {
      const base = css(kCfg.color);
      const border = css(kCfg.border);
      g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true)
        .fill({ color: base.color, alpha: TERRITORY_MIX })
        .stroke({ width: 1.2, color: border.color, alpha: border.alpha });
    }
  }
}

/**
 * ส่วนของภูเขาที่ยกสูงเหนือระนาบพื้น สำหรับวาดซ้ำในชั้นวัตถุตามลำดับความลึก (บังตัวที่อยู่ข้างหลัง)
 * ตัดที่ขอบล่างของช่องบนระนาบพื้น ตรงกับ ground.js drawMountainOccluder (ใช้ g ที่ clear แล้ว)
 */
export function drawMountainOccluder(g, tile, gx, gy, overlays, isWinter, grid = null) {
  const x = (gx - gy) * HW;
  const y = (gx + gy) * HH;
  const h = tile.elevation || 24;
  g.poly([x, y - h, x + HW, y + HH - h, x, y + TILE_H - h, x - HW, y + HH - h], true).fill(isWinter ? C.peakSnow : C.peak);
  g.poly([x - HW, y + HH - h, x, y + TILE_H - h, x, y + TILE_H, x - HW, y + HH], true).fill(C.cliffLeft);
  g.poly([x + HW, y + HH - h, x, y + TILE_H - h, x, y + TILE_H, x + HW, y + HH], true).fill(C.cliffRight);
  drawPeak(g, x, y - h, peakOf(grid, gx, gy), isWinter);
  const kCfg = overlays.territory && tile.owner ? KINGDOM_SPAWNS[tile.owner] : null;
  if (kCfg) {
    const base = css(kCfg.color);
    const border = css(kCfg.border);
    g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true)
      .fill({ color: base.color, alpha: TERRITORY_MIX })
      .stroke({ width: 1.2, color: border.color, alpha: border.alpha });
  }
}

// ยอดเขาบนหน้าบนของช่อง (ตรงกับ ground.js drawPeak, รูปทรงจาก game/render/mountain.js)
function drawPeak(g, x, top, peak, isWinter) {
  if (!peak) return;
  for (const [p, color] of peakFaces(x, top, peak, isWinter)) g.poly(p, true).fill(color);
}

// ลานปูหิน 2x2 แผ่น (ตรงกับ ground.js drawPlazaTile)
function plaza(g, x, y, isWinter, stroke) {
  extruded(g, x, y, isWinter ? C.plazaAWinter : C.plazaA,
    isWinter ? C.dirtLeftWinter : C.dirtLeft, isWinter ? C.dirtRightWinter : C.dirtRight, stroke);
  const qw = TILE_W / 4, qh = TILE_H / 4;
  const b = isWinter ? C.plazaBWinter : C.plazaB;
  g.poly([x - qw, y + qh, x, y + 2 * qh, x - qw, y + 3 * qh, x - 2 * qw, y + 2 * qh], true).fill(b);
  g.poly([x + qw, y + qh, x + 2 * qw, y + 2 * qh, x + qw, y + 3 * qh, x, y + 2 * qh], true).fill(b);
  const m = isWinter ? C.plazaMortarWinter : C.plazaMortar;
  g.moveTo(x - qw, y + qh).lineTo(x + qw, y + 3 * qh).stroke({ width: 0.8, color: m.color, alpha: m.alpha });
  g.moveTo(x + qw, y + qh).lineTo(x - qw, y + 3 * qh).stroke({ width: 0.8, color: m.color, alpha: m.alpha });
}

function extruded(g, x, y, top, left, right, stroke) {
  g.poly([x, y, x + HW, y + HH, x, y + TILE_H, x - HW, y + HH], true).fill(top);
  if (stroke) g.stroke({ width: 1, color: stroke.color, alpha: stroke.alpha });
  g.poly([x - HW, y + HH, x, y + TILE_H, x, y + TILE_H + TILE_DEPTH, x - HW, y + HH + TILE_DEPTH], true).fill(left);
  g.poly([x + HW, y + HH, x, y + TILE_H, x, y + TILE_H + TILE_DEPTH, x + HW, y + HH + TILE_DEPTH], true).fill(right);
}
