import { CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { bubbleTailColor, bubbleTailPoints, chatBubbles } from '@/game/render/chatBubbles';
import { css } from '@/game/render/pixi/colors';
import { disposeSprite } from '@/game/render/pixi/TextureCache';

// ============================================================================
// ฟองคำพูดแชทเหนือศาลากลาง (Pixi) — ตำแหน่ง/รูปฟองจาก game/render/chatBubbles.js ชุดเดียวกับ Canvas2D
// - อยู่ในพิกัดจอ (ไม่ย่อขยายตามซูม) ชั้นบนสุดเหนือสีกลางคืน
// - รูปฟองเป็น canvas ของแต่ละข้อความ → texture ของตัวเอง ทำลายช้าไป 1 เฟรม
//   (ให้ render ครั้งถัดไปสร้างคำสั่งวาดใหม่ก่อน batch เก่าจะได้ไม่อ้าง texture ที่ถูกทำลาย เหมือน TextureCache)
// ============================================================================

export class ChatLayer {
  constructor() {
    this.root = new Container();
    /** kingdomId → { sprite, tail, canvas, texture } */
    this.views = new Map();
    this.trash = [];
    chatBubbles.attach();
  }

  update(world, width, height, overlays) {
    // texture ที่ถอดออกตั้งแต่เฟรมก่อน (render ไปแล้วอย่างน้อย 1 ครั้งโดยไม่ใช้) ทำลายได้
    for (const t of this.trash) t.destroy(true);
    this.trash.length = 0;

    const placed = chatBubbles.layout(world.camera, width, height, world.grid, !!overlays?.fog);
    const seen = new Set();
    for (const p of placed) {
      const id = p.b.kingdomId;
      seen.add(id);
      let v = this.views.get(id);
      if (!v) {
        v = { sprite: new Sprite(Texture.EMPTY), tail: new Graphics(), canvas: null, texture: null };
        this.root.addChild(v.tail, v.sprite);
        this.views.set(id, v);
      }
      if (v.canvas !== p.b.canvas) {
        if (v.texture) this.trash.push(v.texture);
        v.canvas = p.b.canvas;
        v.texture = new Texture({ source: new CanvasSource({ resource: v.canvas, resolution: 1 }) });
        v.sprite.texture = v.texture;
      }
      v.sprite.setSize(p.w, p.h);
      v.sprite.position.set(p.x, p.y);
      v.sprite.alpha = p.alpha;
      v.sprite.visible = true;
      const c = css(bubbleTailColor(p.b));
      v.tail.clear();
      v.tail.poly(bubbleTailPoints(p), true).fill({ color: c.color, alpha: c.alpha });
      v.tail.alpha = p.alpha;
      v.tail.visible = true;
    }

    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      if (chatBubbles.byKingdom.get(id)?.canvas === v.canvas) {
        // ยังไม่หมดเวลา แค่อยู่นอกจอ/ในหมอก: ซ่อนไว้ก่อน
        v.sprite.visible = false;
        v.tail.visible = false;
        continue;
      }
      this.root.removeChild(v.sprite, v.tail);
      if (v.texture) this.trash.push(v.texture);
      disposeSprite(v.sprite);
      v.tail.destroy();
      this.views.delete(id);
    }
  }

  destroy() {
    for (const v of this.views.values()) {
      disposeSprite(v.sprite);
      v.tail.destroy();
      if (v.texture) v.texture.destroy(true);
    }
    this.views.clear();
    for (const t of this.trash) t.destroy(true);
    this.trash.length = 0;
    this.root.destroy({ children: true });
  }
}
