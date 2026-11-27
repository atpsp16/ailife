import { ImageSource, Rectangle, Texture } from 'pixi.js';

// ============================================================================
// texture ของชิ้นใน atlas โดยตรง (ไม่ผ่าน TextureCache) สำหรับชุดพิกเซลอาร์ต: ชิ้นพื้น/น้ำในชั้นพื้น
// - ภาพ atlas ทั้งภาพเป็น source เดียว (nearest = ขยายแล้วขอบพิกเซลคม) ชิ้นต่างๆ เป็น frame ใน source เดียวกัน (batch เดียว)
// - เปลี่ยนชุดภาพ (atlas ภาพใหม่) = สร้าง source ใหม่ ของเดิมปล่อยให้ GC (Sprite ที่ใช้อยู่ได้ texture ใหม่ตอนวาดแถบใหม่)
// ============================================================================

let current = { image: null, source: null, textures: new Map() };

/** texture ของชิ้นภาพ f (assets.js frame) หรือ null */
export function atlasTexture(f) {
  if (!f) return null;
  if (current.image !== f.image) {
    current = { image: f.image, source: new ImageSource({ resource: f.image, scaleMode: 'nearest' }), textures: new Map() };
  }
  let t = current.textures.get(f.name);
  if (!t) {
    t = new Texture({ source: current.source, frame: new Rectangle(f.sx, f.sy, f.sw, f.sh) });
    current.textures.set(f.name, t);
  }
  return t;
}
