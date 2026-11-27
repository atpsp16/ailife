import { Color } from 'pixi.js';

const parsed = new Map();

/** แปลงสี CSS ('#rgb', '#rrggbb', '#rrggbbaa', 'rgba(...)') เป็น { color, alpha } ที่ Graphics/Sprite ของ Pixi ใช้ได้ */
export function css(value) {
  let out = parsed.get(value);
  if (!out) {
    const c = new Color(value);
    out = { color: c.toNumber(), alpha: c.alpha };
    parsed.set(value, out);
  }
  return out;
}

/** สีที่ได้จากการวาด b ทับ a ด้วยความทึบ t (เหมือน fillRect สีโปร่งแสงทับใน Canvas2D) */
export function mixColor(a, b, t) {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t;
  const g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t;
  const bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

export function toHex(n) {
  return `#${n.toString(16).padStart(6, '0')}`;
}
