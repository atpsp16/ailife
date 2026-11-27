import { CanvasSource, ImageSource, Rectangle, Texture } from 'pixi.js';

// ============================================================================
// texture ของชิ้นใน atlas โดยตรง (ไม่ผ่าน TextureCache) สำหรับชุดพิกเซลอาร์ต: ชิ้นพื้น/น้ำในชั้นพื้น, ภาพสงคราม (WarLayer)
// - ภาพทั้งแผ่นเป็น source เดียว (nearest = ขยายแล้วขอบพิกเซลคม) ชิ้นต่างๆ เป็น frame ใน source เดียวกัน (batch เดียว)
// - หลายแผ่นพร้อมกันได้ (atlas + แผ่นภาพสำรองของ warArt.js ที่เป็น canvas) จำไว้ไม่เกิน MAX_SOURCES แผ่นล่าสุด
// - เปลี่ยนชุดภาพ (atlas ภาพใหม่) = สร้าง source ใหม่ ของเดิมปล่อยให้ GC (Sprite ที่ใช้อยู่ได้ texture ใหม่ตอนวาดแถบใหม่)
// ============================================================================

const MAX_SOURCES = 4;
/** image → { source, textures: name → Texture } */
const sources = new Map();

/** texture ของชิ้นภาพ f (assets.js frame) หรือ null */
export function atlasTexture(f) {
  if (!f) return null;
  let cur = sources.get(f.image);
  if (!cur) {
    if (sources.size >= MAX_SOURCES) sources.delete(sources.keys().next().value);
    const isCanvas = typeof HTMLCanvasElement !== 'undefined' && f.image instanceof HTMLCanvasElement;
    const source = isCanvas ? new CanvasSource({ resource: f.image, scaleMode: 'nearest' }) : new ImageSource({ resource: f.image, scaleMode: 'nearest' });
    cur = { source, textures: new Map() };
    sources.set(f.image, cur);
  }
  let t = cur.textures.get(f.name);
  if (!t) {
    t = new Texture({ source: cur.source, frame: new Rectangle(f.sx, f.sy, f.sw, f.sh) });
    cur.textures.set(f.name, t);
  }
  return t;
}
