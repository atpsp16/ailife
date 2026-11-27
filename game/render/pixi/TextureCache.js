import { CanvasSource, Texture } from 'pixi.js';
import { isPixelArt } from '@/game/render/assets';

// ============================================================================
// คลังภาพเล็ก (texture) ที่วาดด้วย Canvas2D ครั้งเดียวแล้วใช้กับ Sprite ซ้ำได้ทุกเฟรม
// - แต่ละภาพมีกรอบ (x, y, w, h) ในพิกัดโลก เทียบกับจุดยึดของวัตถุ (0, 0)
// - วาดที่ความละเอียด scale = ซูม x resolution ของจอ ภาพจึงคมเท่า Canvas2D เดิม
// - เปลี่ยนซูมแล้ววาดใหม่ในที่เดิม (texture ตัวเดิม) Sprite ที่ใช้อยู่อัปเดตเอง ไม่ต้องตามแก้
// - ภาพที่ไม่ได้ใช้นานถูกลบทิ้ง (ยกเว้นที่ระบุ persistent) แบบหน่วงเวลา:
//   ไล่ออกจากคลังก่อน แล้วขอให้ render group สร้างคำสั่งวาดใหม่ (rebuildRequested) จึงค่อยทำลายจริงในรอบถัดไป
//   เพราะ batch ของ Pixi อาจยังอ้าง texture เก่าอยู่ (Batcher.checkAndUpdateTexture เปลี่ยน texture ใน batch เดิม
//   โดยไม่สร้างคำสั่งใหม่) ถ้าทำลายทันทีจะ bind texture ที่ถูกทำลาย → "reading 'addressModeU'" แล้วลูปตาย
// - ชุดพิกเซลอาร์ต: กรอบภาพปัดเป็นเลขคู่ (1 พิกเซลศิลป์ = 2 หน่วยโลก) พิกเซลศิลป์จึงตรงกริดพิกเซลของ texture พอดี
//   texture แบบ nearest + Sprite ปัดตำแหน่งเต็มพิกเซลจอ (roundPixels) → ขอบคมทุกตัว
// ============================================================================

// ขอบเผื่อรอบภาพ (หน่วยพิกเซลโลก) ไม่ให้ขอบ antialias ถูกตัด แม้ซูมเล็กสุด 0.3
const PAD = 3;
const EVICT_AFTER_FRAMES = 900;
const SWEEP_EVERY_FRAMES = 300;

/** สร้างข้อมูลภาพ: กรอบในพิกัดโลก + ฟังก์ชันวาด (ctx ถูกตั้งให้ (0,0) = จุดยึดและ 1 หน่วย = 1 พิกเซลโลกแล้ว) */
export function spec(x, y, w, h, draw) {
  return { x, y, w, h, draw };
}

export class TextureCache {
  constructor() {
    this.entries = new Map();
    this.scale = 0;
    this.frame = 0;
    this.queue = [];
    /** ภาพที่ไล่ออกแล้ว รอทำลายหลังเฟรมที่ render group สร้างคำสั่งวาดใหม่ */
    this.graveyard = [];
    /** ตัววาดต้องตั้ง renderGroup.structureDidChange = true ให้ทุก render group ก่อน render เฟรมถัดไป */
    this.rebuildRequested = false;
  }

  /**
   * คืนภาพตาม key ถ้ายังไม่มีจะเรียก factory(arg) เพื่อสร้าง (factory ต้องคัดลอกค่าที่ต้องใช้จาก arg เก็บไว้เอง)
   * entry.x / entry.y = ตำแหน่งมุมบนซ้ายของภาพเทียบกับจุดยึด ใช้วาง Sprite (anchor 0)
   */
  get(key, factory, arg, persistent = false) {
    let e = this.entries.get(key);
    if (e === undefined) {
      const s = factory(arg);
      const pixel = isPixelArt();
      const x = pixel ? 2 * Math.floor((s.x - PAD) / 2) : s.x - PAD;
      const y = pixel ? 2 * Math.floor((s.y - PAD) / 2) : s.y - PAD;
      e = {
        key,
        x,
        y,
        w: pixel ? 2 * Math.ceil((s.x + s.w + PAD - x) / 2) : s.w + PAD * 2,
        h: pixel ? 2 * Math.ceil((s.y + s.h + PAD - y) / 2) : s.h + PAD * 2,
        pixel,
        draw: s.draw,
        persistent,
        used: this.frame,
        scale: 0,
        canvas: null,
        source: null,
        texture: null,
        destroyed: false
      };
      this.rasterize(e);
      this.entries.set(key, e);
    }
    e.used = this.frame;
    return e;
  }

  /** คืนภาพที่มีอยู่แล้ว (หรือ undefined) ใช้คู่กับ get() เพื่อไม่ต้องสร้าง object อาร์กิวเมนต์ทุกเฟรม */
  find(key) {
    const e = this.entries.get(key);
    if (e !== undefined) e.used = this.frame;
    return e;
  }

  touch(e) {
    e.used = this.frame;
  }

  /** ตั้งความละเอียดใหม่ ภาพเดิมจะทยอยวาดใหม่ใน processQueue() */
  setScale(scale) {
    if (scale === this.scale) return;
    const first = this.scale === 0;
    this.scale = scale;
    // ภาพที่เพิ่งใช้ล่าสุด (กำลังอยู่บนจอ) อยู่ท้ายคิว จะถูก pop ไปวาดก่อน
    if (!first) this.queue = Array.from(this.entries.values()).sort((a, b) => a.used - b.used);
  }

  /** วาดภาพที่ค้างความละเอียดเก่าใหม่ ภายในงบเวลา (ms) ต่อเฟรม ไม่ให้กระตุกตอนซูมเสร็จ */
  processQueue(budgetMs) {
    if (this.queue.length === 0) return;
    const t0 = performance.now();
    while (this.queue.length > 0) {
      const e = this.queue.pop();
      if (e.destroyed || e.scale === this.scale) continue;
      this.rasterize(e);
      if (performance.now() - t0 > budgetMs) break;
    }
  }

  /** เรียกหลัง render ทุกเฟรม */
  endFrame() {
    this.frame++;
    // เฟรมที่เพิ่ง render ไปสร้างคำสั่งวาดใหม่แล้ว (ตัววาดจัดการ rebuildRequested) จึงทำลายของในสุสานได้อย่างปลอดภัย
    if (this.graveyard.length > 0 && !this.rebuildRequested) {
      for (const e of this.graveyard) this.release(e);
      this.graveyard.length = 0;
    }
    if (this.frame % SWEEP_EVERY_FRAMES !== 0) return;
    const limit = this.frame - EVICT_AFTER_FRAMES;
    for (const [key, e] of this.entries) {
      if (!e.persistent && e.used < limit) {
        this.entries.delete(key);
        this.graveyard.push(e);
      }
    }
    if (this.graveyard.length > 0) this.rebuildRequested = true;
  }

  rasterize(e) {
    const s = this.scale || 1;
    const pw = Math.max(1, Math.ceil(e.w * s));
    const ph = Math.max(1, Math.ceil(e.h * s));
    if (!e.canvas) {
      e.canvas = document.createElement('canvas');
      e.canvas.width = pw;
      e.canvas.height = ph;
      paint(e, s);
      // สร้างด้วย resolution 1 ก่อน (ขนาดพิกเซลตรงกับ canvas เป๊ะ) แล้วค่อยตั้ง resolution
      // ถ้าส่ง resolution ตอนสร้าง pw / s * s อาจคลาดทศนิยมจน Pixi ย่อ canvas ทิ้งไป 1 พิกเซล
      e.source = new CanvasSource({ resource: e.canvas, resolution: 1, scaleMode: e.pixel ? 'nearest' : 'linear' });
      e.source.resolution = s;
      e.texture = new Texture({ source: e.source, dynamic: true });
    } else {
      e.source.resize(pw / s, ph / s, s);
      paint(e, s);
      e.source.update();
      e.texture.update();
    }
    e.scale = s;
  }

  release(e) {
    e.destroyed = true;
    if (e.texture) e.texture.destroy(true);
    e.texture = null;
    e.source = null;
    e.canvas = null;
  }

  destroy() {
    for (const e of this.entries.values()) this.release(e);
    for (const e of this.graveyard) this.release(e);
    this.entries.clear();
    this.graveyard.length = 0;
    this.queue.length = 0;
  }
}

function paint(e, s) {
  const ctx = e.canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, e.canvas.width, e.canvas.height);
  ctx.setTransform(s, 0, 0, s, -e.x * s, -e.y * s);
  ctx.save();
  e.draw(ctx);
  ctx.restore();
}

/**
 * ทำลาย Sprite พร้อมเลิกฟัง texture
 * Sprite.destroy() ของ Pixi v8 ไม่ off listener 'update' ของ texture แบบ dynamic (ภาพใน cache เป็น dynamic)
 * ถ้าไม่ตั้ง texture เป็น EMPTY ก่อน texture จะจับ sprite ที่ตายแล้วไว้ตลอด (หน่วยความจำรั่วทุกครั้งที่สร้างโลกใหม่)
 */
export function disposeSprite(sprite) {
  if (!sprite || sprite.destroyed) return;
  sprite.texture = Texture.EMPTY;
  sprite.destroy();
}

/** ทำลาย container และลูกทั้งหมด โดยเลิกฟัง texture ของ Sprite ทุกตัวก่อน */
export function disposeTree(container) {
  if (!container || container.destroyed) return;
  for (const child of container.children.slice()) {
    if (child.children && child.children.length > 0) disposeTree(child);
    else if ('texture' in child) disposeSprite(child);
    else child.destroy();
  }
  if ('texture' in container) container.texture = Texture.EMPTY;
  container.destroy();
}

/** วาง Sprite ให้มุมภาพตรงกับกรอบของ entry โดยจุดยึดอยู่ที่ (x, y) ในพิกัดของ parent */
export function place(sprite, entry, x, y) {
  if (sprite.texture !== entry.texture) sprite.texture = entry.texture;
  sprite.position.set(x + entry.x, y + entry.y);
  // ชุดพิกเซล: ปัดตำแหน่งเต็มพิกเซลจอ (ไม่งั้นตัวที่เดินอยู่ถูกสุ่มตัวอย่างครึ่งพิกเซล ขอบพิกเซลกว้างไม่เท่ากัน)
  if (entry.pixel && !sprite.roundPixels) sprite.roundPixels = true;
}
