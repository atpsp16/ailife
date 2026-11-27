import { GROUND_CACHE_MAX_PIXELS, TILE_DEPTH, TILE_H, TILE_W } from '@/game/config/constants';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { computeDoorMasks, doorStepPoints, DOORSTEP_COLORS, forEachDoorStep } from '@/game/render/doors';
import { gridToScreen, isRaisedMountain } from '@/game/render/iso';
import { peakFaces, peakHeight, peakOf } from '@/game/render/mountain';
import { biomeLook } from '@/game/render/biomeLook';
import { computeShoreMasks, forEachFoamDot, forEachShoreEdge, SHORE_STYLE } from '@/game/render/shore';
import { drawFishShadow, drawSprite, fishShadowPose, fishSpotResting, groundEdgeFrames, groundImage, groundMatrix, groundTextureName, groundTileFrame, isPixelArt, mountainFlip, mountainSprite, resourceSprite, shoreFoamFrames, spritesVersion, waterPhase, waterTileFrame } from '@/game/render/assets';

// พื้นผิวพื้น (assets.js loadGroundTextures) เป็น CanvasPattern ต่อ context ปูแบบพิกัดโลก (ตรงกับ Pixi GroundLayer)
const patternCache = new WeakMap();
function groundPattern(ctx, name) {
  if (!name) return null;
  let c = patternCache.get(ctx);
  if (!c || c.ver !== spritesVersion()) { c = { ver: spritesVersion(), map: new Map() }; patternCache.set(ctx, c); }
  let p = c.map.get(name);
  if (p === undefined) {
    const img = groundImage(name);
    p = img ? ctx.createPattern(img, 'repeat') : null;
    if (p && typeof p.setTransform === 'function' && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix(groundMatrix()));
    c.map.set(name, p);
  }
  return p;
}
// ลานหน้าศาลากลางฤดูหนาว: พื้นผิวลานทับสีขาวบางๆ (หิมะ)
const PLAZA_SNOW = 'rgba(241, 245, 249, 0.42)';
const EDGE_TMP = [];
const FOAM_TMP = [];
import { rectsOverlap } from '@/game/utils/geometry';

// สีลานปูหินรอบศาลากลาง (tile.reserved === 'plaza') ใช้ร่วมกับ Pixi (GroundLayer.js)
export const PLAZA_COLORS = {
  slabA: '#d6d3d1', slabB: '#c8c3be', mortar: '#a8a29e',
  slabAWinter: '#eceae8', slabBWinter: '#e0ddd9', mortarWinter: '#c4c0bb'
};

export class GroundRenderer {
  // ============================================================================
  // พื้นแผนที่ (Ground Cache)
  // พื้น 2,000+ ช่องแทบไม่เปลี่ยน จึงวาดเก็บไว้ในภาพ offscreen ครั้งเดียวแล้วแปะทั้งภาพทุกเฟรม
  // - ส่วนที่ขยับ (คลื่นน้ำ ปลา น้ำตก) ซ่อมเฉพาะจุดทุกเฟรม
  // - ช่องที่เปลี่ยน (ตัดต้นไม้ ยึดดินแดน เปิดหมอก) วาดใหม่เฉพาะบริเวณนั้น
  // - ซูม/ฤดู/overlay เปลี่ยน = วาดใหม่ทั้งภาพ
  // ============================================================================
  drawGround(ctx, width, height, overlays, isWinter) {
    const zoom = this.camera.zoom;
    const N = this.grid.length;
    // ช่องประตูอาคาร (บันไดหน้าประตู) คำนวณใหม่ทุกเฟรม (ไล่ช่องครั้งเดียว ถูกมาก) แล้วใช้ใน tileGroundSig/drawGroundTile
    this.doorMasks = computeDoorMasks(this.grid);
    // ฟองตลิ่ง (shore.js): ขอบช่องน้ำที่ติดบก
    this.shoreMasks = computeShoreMasks(this.grid, overlays.fog);
    const now = performance.now();
    if (zoom !== this.lastSeenZoom) { this.lastSeenZoom = zoom; this.lastZoomChangeAt = now; }

    const b = this.groundBounds();
    const key = `${N}|${isWinter ? 1 : 0}|${overlays.fog ? 1 : 0}|${overlays.grid ? 1 : 0}|${overlays.territory ? 1 : 0}|${spritesVersion()}`;
    const gc = this.groundCache;
    const sameWorld = gc && gc.key === key && gc.gridRef === this.grid;
    // ชุดพิกเซล: ภาพพื้นวาดที่ซูมขั้นพอดี (pixelZoom.js) ภาพ cache จึงวางตรงพิกเซลจอเสมอ
    const zooming = now - (this.lastZoomChangeAt || 0) < 200;

    let useCache = false;
    if (sameWorld && gc.scale === zoom) {
      if (!this.refreshGroundCache(overlays, isWinter)) this.buildGroundCache(overlays, isWinter, key);
      useCache = true;
    } else if (sameWorld && zooming) {
      // ระหว่างหมุนซูมใช้ภาพเดิมย่อ/ขยายไปก่อน แล้วค่อยวาดใหม่ตอนซูมเสร็จ
      useCache = this.refreshGroundCache(overlays, isWinter);
    } else if (b.w * b.h * zoom * zoom <= GROUND_CACHE_MAX_PIXELS) {
      this.buildGroundCache(overlays, isWinter, key);
      useCache = true;
    }

    if (useCache) {
      const c = this.groundCache;
      this.animateGroundCache(overlays, isWinter);
      const k = zoom / c.scale;
      const dx = width / 2 + this.camera.x + c.x0 * zoom;
      const dy = this.camera.y + c.y0 * zoom;
      if (k === 1) ctx.drawImage(c.canvas, Math.round(dx), Math.round(dy));
      else ctx.drawImage(c.canvas, dx, dy, c.canvas.width * k, c.canvas.height * k);
      return;
    }

    // ซูมเข้าใกล้มากจนภาพพื้นทั้งแผนที่ใหญ่เกินไป: วาดตรงเฉพาะช่องที่อยู่บนจอ
    this.groundCache = null;
    const view = { x: (-width / 2 - this.camera.x) / zoom, y: -this.camera.y / zoom, w: width / zoom, h: height / zoom };
    ctx.save();
    ctx.translate(width / 2 + this.camera.x, this.camera.y);
    ctx.scale(zoom, zoom);
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        if (rectsOverlap(this.tileBounds(gx, gy, overlays), view)) this.drawGroundTile(ctx, gx, gy, overlays, isWinter, this.animTime);
      }
    }
    ctx.restore();
  }

  groundBounds() {
    // ครอบทั้งแผนที่ในพิกัดโลก (เผื่อยอดภูเขาด้านบน และขอบดิน/น้ำด้านล่าง)
    const N = this.grid.length;
    return { x0: -N * (TILE_W / 2) - 4, y0: -48, w: N * TILE_W + 8, h: N * TILE_H + TILE_DEPTH + 4 + 56 };
  }

  tileBounds(gx, gy, overlays) {
    const tile = this.grid[gx][gy];
    const pos = gridToScreen(gx, gy);
    const raised = isRaisedMountain(tile, overlays.fog);
    const art = raised ? mountainSprite(this.grid, gx, gy) : null;
    const top = art ? pos.y + 16 + art.top - 2 : pos.y - (raised ? (tile.elevation || 24) + peakHeight(this.grid, gx, gy) : 0) - 2;
    return { x: pos.x - TILE_W / 2 - 2, y: top, w: TILE_W + 4, h: pos.y + TILE_H + TILE_DEPTH + 6 - top };
  }

  // ข้อมูลที่มีผลต่อหน้าตาพื้นของช่องนี้ ถ้าค่าเปลี่ยนแปลว่าต้องวาดช่องนี้ใหม่
  tileGroundSig(tile, overlays) {
    let s = tile.terrain.charCodeAt(0);
    if (!tile.object && !tile.building) s += 1000;
    if (tile.object?.type === 'fish_spot') s += 2000;
    if (overlays.fog && tile.explored) s += 4000;
    if (overlays.territory && tile.owner && KINGDOM_SPAWNS[tile.owner]) s += 10000 * (tile.owner.charCodeAt(tile.owner.length - 1) - 47);
    // ชุดพิกเซล: เส้นเขตแดนเฉพาะด้านที่ติดนอกเขต → ช่องข้างเคียงเปลี่ยนเจ้าของต้องวาดใหม่
    const border = this.borderMask(tile.gx, tile.gy, overlays);
    if (border) s += 100000000 * border;
    if (tile.reserved === 'plaza') s += 100000;
    const door = this.doorMasks?.[tile.gx * this.grid.length + tile.gy];
    if (door) s += 200000 * door;
    const shore = this.shoreMasks?.[tile.gx * this.grid.length + tile.gy];
    if (shore) s += 4000000 * shore;
    return s;
  }

  buildGroundCache(overlays, isWinter, key) {
    const N = this.grid.length;
    const b = this.groundBounds();
    const scale = this.camera.zoom;
    const gc = this.groundCache || { canvas: document.createElement('canvas') };
    gc.canvas.width = Math.ceil(b.w * scale);
    gc.canvas.height = Math.ceil(b.h * scale);
    gc.ctx = gc.canvas.getContext('2d');
    gc.ctx.setTransform(scale, 0, 0, scale, -b.x0 * scale, -b.y0 * scale);
    Object.assign(gc, { scale, key, gridRef: this.grid, x0: b.x0, y0: b.y0, sigs: new Int32Array(N * N) });
    this.groundCache = gc;

    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        this.drawGroundTile(gc.ctx, gx, gy, overlays, isWinter, this.animTime);
        gc.sigs[gx * N + gy] = this.tileGroundSig(this.grid[gx][gy], overlays);
      }
    }
    this.buildGroundAnimList(overlays);
  }

  // คืนค่า false ถ้าช่องเปลี่ยนเยอะจนควรวาดใหม่ทั้งภาพ
  refreshGroundCache(overlays, isWinter) {
    const N = this.grid.length;
    const gc = this.groundCache;
    const dirty = [];
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        const i = gx * N + gy;
        const s = this.tileGroundSig(this.grid[gx][gy], overlays);
        if (gc.sigs[i] !== s) { gc.sigs[i] = s; dirty.push([gx, gy]); }
      }
    }
    if (dirty.length === 0) return true;
    if (dirty.length > 64) return false;
    for (const [gx, gy] of dirty) this.repaintGroundRect(gc.ctx, this.snapToCachePixels(this.tileBounds(gx, gy, overlays)), overlays, isWinter);
    this.buildGroundAnimList(overlays);
    return true;
  }

  // ขยายกรอบให้ขอบตรงกับพิกเซลของภาพพื้นพอดี ถ้าขอบตกกลางพิกเซล การล้าง/วาดซ้ำจะทิ้งรอยต่อจางๆ ไว้
  snapToCachePixels(r) {
    const gc = this.groundCache, s = gc.scale;
    const px0 = Math.floor((r.x - gc.x0) * s), py0 = Math.floor((r.y - gc.y0) * s);
    const px1 = Math.ceil((r.x + r.w - gc.x0) * s), py1 = Math.ceil((r.y + r.h - gc.y0) * s);
    return { x: gc.x0 + px0 / s, y: gc.y0 + py0 / s, w: (px1 - px0) / s, h: (py1 - py0) / s };
  }

  // วาดบริเวณ r ใหม่ให้เหมือนวาดทั้งแผนที่: ล้างแล้ววาดทุกช่องที่ทับบริเวณนี้ตามลำดับเดิม
  repaintGroundRect(ctx, r, overlays, isWinter) {
    const N = this.grid.length;
    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.clearRect(r.x, r.y, r.w, r.h);
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        if (rectsOverlap(this.tileBounds(gx, gy, overlays), r)) this.drawGroundTile(ctx, gx, gy, overlays, isWinter, this.animTime);
      }
    }
    ctx.restore();
  }

  // ช่องด้านหน้า (วาดทีหลัง) ที่ทับบริเวณ rect ของช่อง (gx, gy) เรียงตามลำดับการวาด
  frontTilesOver(gx, gy, rect, overlays, raisedOnly) {
    const N = this.grid.length;
    const out = [];
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 2; j++) {
        const tx = gx + i, ty = gy + j;
        if ((i === 0 && j === 0) || tx >= N || ty >= N) continue;
        const t = this.grid[tx][ty];
        if (raisedOnly && !isRaisedMountain(t, overlays.fog)) continue;
        if (rectsOverlap(this.tileBounds(tx, ty, overlays), rect)) out.push([tx, ty]);
      }
    }
    return out;
  }

  buildGroundAnimList(overlays) {
    const N = this.grid.length;
    const list = [];
    for (let gx = 0; gx < N; gx++) {
      for (let gy = 0; gy < N; gy++) {
        const tile = this.grid[gx][gy];
        if (overlays.fog && !tile.explored) continue;
        const pos = gridToScreen(gx, gy);
        // ชุดพิกเซล: ผิวน้ำเปลี่ยนเฟรมทั้งช่อง → ซ่อมทั้งช่อง + ช่องด้านหน้าที่ทับ เฉพาะตอนเฟรมเปลี่ยน (animateGroundCache)
        if (tile.terrain === 'water' && isPixelArt() && waterTileFrame(0)) {
          const rect = this.snapToCachePixels(this.tileBounds(gx, gy, overlays));
          list.push({ pixelWater: true, gx, gy, tile, pos, rect, front: this.frontTilesOver(gx, gy, rect, overlays, false) });
          continue;
        }
        // น้ำแบบพื้นผิว (ไม่มีขีดคลื่น) → ช่องที่ไม่มีแหล่งปลาไม่มีอะไรขยับ ไม่ต้องวาดซ่อมทุกเฟรม (แหล่งปลามีเงาปลาว่าย)
        if (tile.terrain === 'water' && groundImage('water') && tile.object?.type !== 'fish_spot') continue;
        if (tile.terrain === 'water') {
          // คลื่น+ปลาอยู่กลางผิวน้ำ ช่องราบด้านหน้าไม่บัง มีแต่ภูเขาที่อาจบัง
          const rect = this.snapToCachePixels({ x: pos.x - 14, y: pos.y + 13, w: 26, h: 10 });
          const kCfg = overlays.territory && tile.owner ? KINGDOM_SPAWNS[tile.owner] : null;
          list.push({ water: true, gx, gy, tile, pos, rect, tint: kCfg ? `${kCfg.color}33` : null, front: this.frontTilesOver(gx, gy, rect, overlays, true) });
        } else if (tile.terrain === 'mountain' && tile.hasWaterfall && !mountainSprite(this.grid, gx, gy)) {
          // (มีภาพ cliff_fall = น้ำตกอยู่ในภาพแล้ว ไม่วาดสายน้ำ)
          const h = tile.elevation || 24;
          const rect = this.snapToCachePixels({ x: pos.x - 6, y: pos.y + TILE_H - h, w: 12, h: h + 14 });
          list.push({ water: false, gx, gy, tile, pos, rect, front: this.frontTilesOver(gx, gy, rect, overlays, false) });
        }
      }
    }
    this.groundCache.anim = list;
  }

  animateGroundCache(overlays, isWinter) {
    const gc = this.groundCache;
    const ctx = gc.ctx;
    const t = this.animTime;
    const wf = isPixelArt() ? waterTileFrame(t, isWinter) : null;
    const waterChanged = !!wf && wf !== gc.waterFrame;
    if (wf) gc.waterFrame = wf;
    for (const a of gc.anim) {
      const r = a.rect;
      // ผิวน้ำชุดพิกเซล: วาดใหม่เฉพาะตอนเปลี่ยนเฟรม (ช่องนี้ก่อน แล้วช่องด้านหน้าที่ทับ ตามลำดับเดิม) | แหล่งปลามีเงาปลาว่ายทุกเฟรม
      if (a.pixelWater && !waterChanged && a.tile.object?.type !== 'fish_spot') continue;
      // ซ่อมเฉพาะในกรอบ r (วงเงาแหล่งปลาเกินกรอบเล็กน้อย ถ้าไม่ clip จะเข้มขึ้นทุกเฟรม)
      ctx.save();
      ctx.beginPath();
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.clip();
      if (a.pixelWater) {
        this.drawGroundTile(ctx, a.gx, a.gy, overlays, isWinter, t);
        for (const [tx, ty] of a.front) this.drawGroundTile(ctx, tx, ty, overlays, isWinter, t);
      } else if (a.water && a.front.length === 0) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        this.drawWaterAnim(ctx, a.gx, a.gy, a.tile, a.pos, t);
        if (a.tint) { ctx.fillStyle = a.tint; ctx.fillRect(r.x, r.y, r.w, r.h); }
      } else {
        // มีช่องด้านหน้าบังอยู่: วาดช่องนี้กับช่องที่บังใหม่ เฉพาะในกรอบ r
        this.drawGroundTile(ctx, a.gx, a.gy, overlays, isWinter, t);
        for (const [tx, ty] of a.front) this.drawGroundTile(ctx, tx, ty, overlays, isWinter, t);
      }
      ctx.restore();
    }
  }

  drawGroundTile(ctx, gx, gy, overlays, isWinter, animTime) {
    const tile = this.grid[gx][gy];
    const pos = gridToScreen(gx, gy);

    if (overlays.fog && !tile.explored) {
      this.drawExtrudedTile(ctx, pos.x, pos.y, '#0f172a', '#090d16', '#030712', overlays.grid ? '#1e293b' : null);
      return;
    }

    const texture = groundPattern(ctx, groundTextureName(tile, isWinter));
    if (isPixelArt() && this.drawPixelGroundTile(ctx, tile, gx, gy, pos, overlays, isWinter, animTime)) {
      // พื้นชุดพิกเซล (ประตู/เขตแดนวาดต่อด้านล่าง)
    } else if (tile.terrain === 'water') {
      this.drawExtrudedTile(ctx, pos.x, pos.y + 4, texture || '#38bdf8', '#0284c7', '#0369a1', overlays.grid ? 'rgba(255,255,255,0.12)' : null);
      const shore = this.shoreMasks?.[gx * this.grid.length + gy];
      if (shore) this.drawShore(ctx, pos.x, pos.y, gx, gy, shore, isWinter);
      this.drawWaterAnim(ctx, gx, gy, tile, pos, animTime);
    } else if (tile.terrain === 'mountain') {
      this.drawMountainCliff(ctx, pos.x, pos.y, tile, isWinter, animTime, gx, gy);
    } else if (tile.reserved === 'plaza') {
      const leftDirt = isWinter ? '#94a3b8' : '#b3826d';
      const rightDirt = isWinter ? '#64748b' : '#8f6250';
      if (texture) {
        this.drawExtrudedTile(ctx, pos.x, pos.y, texture, leftDirt, rightDirt, overlays.grid ? 'rgba(15, 23, 42, 0.12)' : null);
        if (isWinter) this.drawFlatDiamond(ctx, pos.x, pos.y, PLAZA_SNOW, null);
      } else {
        this.drawPlazaTile(ctx, pos.x, pos.y, isWinter, leftDirt, rightDirt, overlays.grid ? 'rgba(15, 23, 42, 0.12)' : null);
      }
    } else {
      const look = biomeLook(tile.biome);
      const topCol = isWinter ? '#e2e8f0' : (gx + gy) % 2 === 0 ? look.a : look.b;

      const leftDirt = isWinter ? '#94a3b8' : '#b3826d';
      const rightDirt = isWinter ? '#64748b' : '#8f6250';
      const stroke = overlays.grid ? 'rgba(15, 23, 42, 0.12)' : null;
      this.drawExtrudedTile(ctx, pos.x, pos.y, texture || topCol, leftDirt, rightDirt, stroke);

      // จุดตกแต่งเฉพาะพื้นสีเรียบ (พื้นผิวมีรายละเอียดในตัวแล้ว)
      if (!texture && !tile.object && !tile.building && tile.deco > 0.78) {
        ctx.fillStyle = isWinter ? '#ffffff' : look.deco;
        ctx.beginPath(); ctx.arc(pos.x - 3, pos.y + 14, 1.8, 0, Math.PI * 2); ctx.fill();
      }
    }

    const doorMask = tile.terrain === 'grass' ? this.doorMasks?.[gx * this.grid.length + gy] : 0;
    if (doorMask) this.drawDoorSteps(ctx, pos.x, pos.y, doorMask, isWinter);

    if (overlays.territory && tile.owner && KINGDOM_SPAWNS[tile.owner]) {
      const kCfg = KINGDOM_SPAWNS[tile.owner];
      if (isPixelArt()) {
        // ชุดพิกเซล: สีจางทั้งผืน + เส้นเฉพาะด้านที่ติดนอกเขต (ตรงกับ Pixi GroundLayer)
        this.drawFlatDiamond(ctx, pos.x, pos.y, `${kCfg.color}24`, null);
        const border = this.borderMask(gx, gy, overlays);
        if (border) {
          const T = [pos.x, pos.y], R = [pos.x + TILE_W / 2, pos.y + TILE_H / 2], B = [pos.x, pos.y + TILE_H], L = [pos.x - TILE_W / 2, pos.y + TILE_H / 2];
          ctx.strokeStyle = kCfg.border;
          ctx.lineWidth = 2;
          ctx.beginPath();
          for (const [p, q, bit] of [[T, R, 1], [L, T, 2], [R, B, 4], [B, L, 8]]) if (border & bit) { ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); }
          ctx.stroke();
        }
      } else {
        this.drawFlatDiamond(ctx, pos.x, pos.y, `${kCfg.color}33`, kCfg.border);
      }
    }
  }

  // ชุดพิกเซล: บิตด้านของช่องที่ติดช่องนอกเขต (บนขวา gy-1 = 1 | บนซ้าย gx-1 = 2 | ล่างขวา gx+1 = 4 | ล่างซ้าย gy+1 = 8)
  borderMask(gx, gy, overlays) {
    if (!overlays.territory || !isPixelArt()) return 0;
    const owner = this.grid[gx][gy].owner;
    if (!owner || !KINGDOM_SPAWNS[owner]) return 0;
    let m = 0;
    if (this.grid[gx]?.[gy - 1]?.owner !== owner) m |= 1;
    if (this.grid[gx - 1]?.[gy]?.owner !== owner) m |= 2;
    if (this.grid[gx + 1]?.[gy]?.owner !== owner) m |= 4;
    if (this.grid[gx]?.[gy + 1]?.owner !== owner) m |= 8;
    return m;
  }

  /**
   * ช่องพื้นชุดพิกเซล (ตรงกับ Pixi GroundLayer drawPixelTile): ภาพช่องจาก atlas จุดยึดกลางช่อง (x, y + 16)
   * น้ำ = ภาพเฟรมตามเวลา ต่ำกว่าพื้น 4 + ฟองตลิ่ง + เงาปลา | ภูเขาที่มีภาพ = พื้นของเขตใต้ภาพ | คืน false = วาดแบบเดิม
   */
  drawPixelGroundTile(ctx, tile, gx, gy, pos, overlays, isWinter, animTime) {
    if (tile.terrain === 'water') {
      const f = waterTileFrame(animTime, isWinter);
      if (!f) return false;
      // (ฟองตลิ่งแบบเส้นนุ่มไม่ใช้กับชุดพิกเซล: ขอบตลิ่งเห็นจากระดับน้ำที่ต่ำกว่าอยู่แล้ว — ฟองพิกเซลเป็นขั้นถัดไป)
      drawSprite(ctx, f, pos.x, pos.y + TILE_H / 2 + 4);
      // ฟองตลิ่งพิกเซล (หน้าหนาว = น้ำแข็ง ไม่มีฟอง) สลับลายตามเฟรมน้ำ
      const shore = isWinter ? 0 : this.shoreMasks?.[gx * this.grid.length + gy];
      if (shore) for (const ff of shoreFoamFrames(shore, gx, gy, waterPhase(animTime), FOAM_TMP)) drawSprite(ctx, ff, pos.x, pos.y + TILE_H / 2 + 4);
      this.drawWaterAnim(ctx, gx, gy, tile, pos, animTime);
      return true;
    }
    if (tile.terrain === 'mountain' && !mountainSprite(this.grid, gx, gy)) return false;
    const f = groundTileFrame(tile, gx, gy, isWinter);
    if (!f) return false;
    drawSprite(ctx, f, pos.x, pos.y + TILE_H / 2);
    // ขอบหยักจากเขตข้างเคียงที่ลำดับสูงกว่า (ตรงกับ Pixi GroundLayer)
    for (const ef of groundEdgeFrames(this.grid, gx, gy, isWinter, !!overlays.fog, EDGE_TMP)) drawSprite(ctx, ef, pos.x, pos.y + TILE_H / 2);
    if (overlays.grid) this.drawFlatDiamond(ctx, pos.x, pos.y, null, 'rgba(15, 23, 42, 0.12)');
    return true;
  }

  // แผ่นหินหน้าประตูอาคาร (game/render/doors.js) ตรงกับ Pixi GroundLayer
  drawDoorSteps(ctx, x, y, mask, isWinter) {
    const C = DOORSTEP_COLORS;
    forEachDoorStep(x, y, mask, (cx, cy, dir) => {
      const poly = (pts) => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); ctx.fill(); };
      ctx.fillStyle = isWinter ? C.baseWinter : C.base;
      poly(doorStepPoints(cx, cy, dir));
      ctx.fillStyle = isWinter ? C.topWinter : C.top;
      poly(doorStepPoints(cx, cy - 0.8, dir, 0.16, 0.11));
    });
  }

  // ลานปูหิน 2x2 แผ่น สลับเฉด + ร่องปูน (ด้านข้างเป็นดินเหมือนช่องหญ้า)
  drawPlazaTile(ctx, x, y, isWinter, leftDirt, rightDirt, stroke) {
    const C = PLAZA_COLORS;
    const a = isWinter ? C.slabAWinter : C.slabA;
    const b = isWinter ? C.slabBWinter : C.slabB;
    this.drawExtrudedTile(ctx, x, y, a, leftDirt, rightDirt, stroke);
    const hw = TILE_W / 4, hh = TILE_H / 4;
    ctx.fillStyle = b;
    // แผ่นซ้ายและขวาเฉดเข้ม (บน/ล่างใช้สีพื้น a)
    ctx.beginPath(); ctx.moveTo(x - hw, y + hh); ctx.lineTo(x, y + 2 * hh); ctx.lineTo(x - hw, y + 3 * hh); ctx.lineTo(x - 2 * hw, y + 2 * hh); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x + hw, y + hh); ctx.lineTo(x + 2 * hw, y + 2 * hh); ctx.lineTo(x + hw, y + 3 * hh); ctx.lineTo(x, y + 2 * hh); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = isWinter ? C.mortarWinter : C.mortar;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x - hw, y + hh); ctx.lineTo(x + hw, y + 3 * hh);
    ctx.moveTo(x + hw, y + hh); ctx.lineTo(x - hw, y + 3 * hh);
    ctx.stroke();
  }

  drawWaterAnim(ctx, gx, gy, tile, pos, animTime) {
    // มีภาพวาดสำเร็จรูปของแหล่งปลา → วาดเป็นวัตถุแทน (objects.js) ผิวน้ำเหลือคลื่น + เงาปลาว่ายตอนปลาพักใต้น้ำ
    const fishArt = tile.object?.type === 'fish_spot' && !!resourceSprite('fish_spot');
    const hasFish = tile.object?.type === 'fish_spot' && !fishArt;
    if (fishArt && fishSpotResting(gx, gy)) {
      const p = fishShadowPose(gx, gy, animTime);
      ctx.save();
      ctx.translate(pos.x + p.dx, pos.y + 18 + p.dy);
      ctx.scale(p.dir, 1);
      drawFishShadow(ctx);
      ctx.restore();
    }
    // แหล่งปลา: เงาน้ำลึกใต้ปลา (เดิมเป็นเงาของวัตถุที่วาดทับปลา)
    if (hasFish) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
      ctx.beginPath(); ctx.ellipse(pos.x, pos.y + 16, 12, 5.5, 0, 0, Math.PI * 2); ctx.fill();
    }

    // ขีดคลื่นสีขาวเฉพาะน้ำสีเรียบ (พื้นผิวน้ำ / ภาพน้ำชุดพิกเซลมีลายคลื่นในตัว)
    if (!groundImage('water') && !waterTileFrame(0)) {
      const wave = Math.sin(animTime * 2.5 + gx * 0.7 + gy * 0.5) * 1.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pos.x - 7 + wave, pos.y + TILE_H / 2 + 4);
      ctx.lineTo(pos.x + 7 + wave, pos.y + TILE_H / 2 + 4);
      ctx.stroke();
    }

    // วาดฝูงปลาว่ายในน้ำสำหรับทำการประมง
    if (hasFish) {
      const swim = Math.sin(animTime * 3 + gx + gy) * 4;
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.ellipse(pos.x + swim, pos.y + 18, 4.5, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(pos.x + swim - 4, pos.y + 18);
      ctx.lineTo(pos.x + swim - 7, pos.y + 15.5);
      ctx.lineTo(pos.x + swim - 7, pos.y + 20.5);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawExtrudedTile(ctx, x, y, topColor, leftSideColor, rightSideColor, stroke) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2);
    ctx.lineTo(x, y + TILE_H);
    ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2);
    ctx.closePath();
    ctx.fillStyle = topColor;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }

    ctx.beginPath();
    ctx.moveTo(x - TILE_W / 2, y + TILE_H / 2);
    ctx.lineTo(x, y + TILE_H);
    ctx.lineTo(x, y + TILE_H + TILE_DEPTH);
    ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2 + TILE_DEPTH);
    ctx.closePath();
    ctx.fillStyle = leftSideColor;
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x + TILE_W / 2, y + TILE_H / 2);
    ctx.lineTo(x, y + TILE_H);
    ctx.lineTo(x, y + TILE_H + TILE_DEPTH);
    ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2 + TILE_DEPTH);
    ctx.closePath();
    ctx.fillStyle = rightSideColor;
    ctx.fill();
  }

  drawMountainCliff(ctx, x, y, tile, isWinter, animTime, gx = tile.gx, gy = tile.gy) {
    // ภาพวาดสำเร็จรูป (assets.js mountainSprite): ชั้นพื้นวาดแค่ฐานหินระดับพื้น ตัวภูเขาวาดในลำดับความลึก (drawMountainOccluder)
    if (mountainSprite(this.grid, gx, gy)) {
      this.drawExtrudedTile(ctx, x, y, isWinter ? '#e2e8f0' : '#94a3b8', '#64748b', '#475569', null);
      return;
    }
    const h = tile.elevation || 24;
    this.drawExtrudedTile(ctx, x, y - h, isWinter ? '#f8fafc' : '#94a3b8', '#64748b', '#475569', null);
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(x - TILE_W / 2, y + TILE_H / 2 - h);
    ctx.lineTo(x, y + TILE_H - h);
    ctx.lineTo(x, y + TILE_H + TILE_DEPTH);
    ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2 + TILE_DEPTH);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(x + TILE_W / 2, y + TILE_H / 2 - h);
    ctx.lineTo(x, y + TILE_H - h);
    ctx.lineTo(x, y + TILE_H + TILE_DEPTH);
    ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2 + TILE_DEPTH);
    ctx.closePath();
    ctx.fill();
    this.drawPeak(ctx, x, y - h, peakOf(this.grid, gx, gy), isWinter);

    if (tile.hasWaterfall) {
      const flow = (animTime * 20) % 10;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(x - 6, y + TILE_H - h, 12, h + 14);
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(x - 3, y + TILE_H - h + flow, 2, 8);
      ctx.fillRect(x + 2, y + TILE_H - h + ((flow + 5) % 10), 2, 8);
    }
  }

  /**
   * ส่วนของภูเขาที่ยกสูงเหนือระนาบพื้น วาดซ้ำในลำดับความลึกของวัตถุ (scene.js)
   * เพื่อบังชาวเมือง/ต้นไม้ที่อยู่ข้างหลัง (ตัดที่ขอบล่างของช่องบนระนาบพื้น ส่วนที่ต่ำกว่านั้นช่องด้านหน้าบังอยู่แล้ว)
   */
  drawMountainOccluder(ctx, gx, gy, overlays, isWinter) {
    const tile = this.grid[gx][gy];
    const { x, y } = gridToScreen(gx, gy);
    const art = mountainSprite(this.grid, gx, gy);
    if (art) { drawSprite(ctx, art, x, y + 16, mountainFlip(this.grid, gx, gy, art)); return; }
    const h = tile.elevation || 24;
    const hw = TILE_W / 2, hh = TILE_H / 2;
    ctx.fillStyle = isWinter ? '#f8fafc' : '#94a3b8';
    ctx.beginPath(); ctx.moveTo(x, y - h); ctx.lineTo(x + hw, y + hh - h); ctx.lineTo(x, y + TILE_H - h); ctx.lineTo(x - hw, y + hh - h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#64748b';
    ctx.beginPath(); ctx.moveTo(x - hw, y + hh - h); ctx.lineTo(x, y + TILE_H - h); ctx.lineTo(x, y + TILE_H); ctx.lineTo(x - hw, y + hh); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#475569';
    ctx.beginPath(); ctx.moveTo(x + hw, y + hh - h); ctx.lineTo(x, y + TILE_H - h); ctx.lineTo(x, y + TILE_H); ctx.lineTo(x + hw, y + hh); ctx.closePath(); ctx.fill();
    this.drawPeak(ctx, x, y - h, peakOf(this.grid, gx, gy), isWinter);
    if (overlays.territory && tile.owner && KINGDOM_SPAWNS[tile.owner]) {
      const kCfg = KINGDOM_SPAWNS[tile.owner];
      this.drawFlatDiamond(ctx, x, y, `${kCfg.color}33`, kCfg.border);
    }
  }

  /** ยอดเขาบนหน้าบนของช่อง (top = y ของมุมบนของหน้าบน) รูปทรงเดียวกับ Pixi (game/render/mountain.js) */
  drawPeak(ctx, x, top, peak, isWinter) {
    if (!peak) return;
    for (const [p, color] of peakFaces(x, top, peak, isWinter)) {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[2], p[3]); ctx.lineTo(p[4], p[5]); ctx.closePath(); ctx.fill();
    }
  }

  /** ฟองตลิ่ง / ขอบน้ำแข็ง (game/render/shore.js) ตรงกับ Pixi GroundLayer */
  drawShore(ctx, x, y, gx, gy, mask, isWinter) {
    const st = SHORE_STYLE[isWinter ? 'winter' : 'summer'];
    ctx.save();
    ctx.lineCap = 'round';
    forEachShoreEdge(x, y, mask, (x1, y1, x2, y2, front, bit) => {
      ctx.strokeStyle = st.outer; ctx.lineWidth = st.outerW;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.strokeStyle = st.inner; ctx.lineWidth = st.innerW;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      ctx.fillStyle = st.dot;
      forEachFoamDot(gx, gy, x1, y1, x2, y2, bit, (cx, cy, r, a) => {
        ctx.globalAlpha = a;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      });
      ctx.globalAlpha = 1;
    });
    ctx.restore();
  }

  drawFlatDiamond(ctx, x, y, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2);
    ctx.lineTo(x, y + TILE_H);
    ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.2; ctx.stroke(); }
  }

}
