import { CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { atlasTexture } from '@/game/render/pixi/atlasTextures';
import { css } from '@/game/render/pixi/colors';
import { disposeSprite } from '@/game/render/pixi/TextureCache';
import { fireworkSprites, layoutWarMarkers, REPAIR_BAR, warWorldSprites } from '@/game/render/warOverlay';

// ============================================================================
// ภาพสงคราม/ชัยชนะแบบ WebGL (docs/ENGINE.md §21) — ตำแหน่ง/ชิ้นภาพจาก game/render/warOverlay.js ชุดเดียวกับ Canvas2D
// - fxRoot  (พิกัดโลก ใต้แสงกลางคืน): ภาพรบที่ชายแดน, ควันอาคารเสียหาย, หลอดซ่อม
// - skyRoot (พิกัดโลก เหนือแสงกลางคืน): พลุผู้ชนะ (ย้อมสีด้วย tint)
// - uiRoot  (พิกัดจอ): ธงสงคราม + ป้ายนับถอยหลังเหนือป้ายชื่อเมือง
// sprite ใช้ซ้ำจากกองของแต่ละชั้น (ส่วนเกินซ่อนไว้) | ป้ายนับถอยหลัง: texture ต่อข้อความ (มีไม่กี่แบบ) เก็บไว้จนชั้นถูกทำลาย
// ============================================================================

function placeFrame(s, it) {
  const f = it.f;
  const tex = atlasTexture(f);
  if (s.texture !== tex) s.texture = tex;
  const k = f.width / f.sw;
  s.scale.set(k, k);
  s.position.set(it.x + f.left, it.y + f.top);
  s.alpha = it.alpha ?? 1;
  s.visible = true;
}

function grow(root, pool, n) {
  while (pool.length < n) {
    const s = new Sprite(Texture.EMPTY);
    s.roundPixels = true;
    root.addChild(s);
    pool.push(s);
  }
  for (let i = n; i < pool.length; i++) pool[i].visible = false;
}

export class WarLayer {
  constructor() {
    this.fxRoot = new Container();
    this.skyRoot = new Container();
    this.uiRoot = new Container();
    this.fx = [];
    this.sky = [];
    this.flags = [];
    this.chips = [];
    this.bars = new Graphics();
    this.fxRoot.addChild(this.bars);
    this.barSig = '';
    /** chip.key → Texture */
    this.chipTextures = new Map();
    this.items = [];
    this.barList = [];
  }

  update(world, width, height, overlays, now) {
    const grid = world.grid;
    const fog = !!overlays?.fog;

    // ภาพรบ + ควัน (โลก)
    const items = this.items;
    const bars = this.barList;
    items.length = 0;
    bars.length = 0;
    warWorldSprites(grid, fog, now, items, bars);
    grow(this.fxRoot, this.fx, items.length);
    for (let i = 0; i < items.length; i++) placeFrame(this.fx[i], items[i]);
    // หลอดซ่อมอยู่บนสุดของชั้น
    if (this.bars.parent && this.fxRoot.children[this.fxRoot.children.length - 1] !== this.bars) this.fxRoot.addChild(this.bars);
    this.drawBars(bars);

    // พลุ (โลก เหนือแสงกลางคืน)
    items.length = 0;
    fireworkSprites(grid, fog, now, items);
    grow(this.skyRoot, this.sky, items.length);
    for (let i = 0; i < items.length; i++) {
      const s = this.sky[i];
      placeFrame(s, items[i]);
      s.tint = css(items[i].color).color;
    }

    // ธง + ป้ายนับถอยหลัง (จอ)
    const placed = layoutWarMarkers(world.camera, width, height, grid, fog, now);
    grow(this.uiRoot, this.flags, placed.length);
    grow(this.uiRoot, this.chips, placed.length);
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const flag = this.flags[i];
      const tex = atlasTexture(p.f);
      if (flag.texture !== tex) flag.texture = tex;
      flag.setSize(p.w, p.h);
      flag.position.set(p.x, p.y);
      flag.visible = true;
      const chip = this.chips[i];
      let ct = this.chipTextures.get(p.chip.key);
      if (!ct) {
        ct = new Texture({ source: new CanvasSource({ resource: p.chip.canvas, resolution: 1 }) });
        this.chipTextures.set(p.chip.key, ct);
      }
      if (chip.texture !== ct) chip.texture = ct;
      chip.setSize(p.chip.w, p.chip.h);
      chip.position.set(p.cx, p.cy);
      chip.visible = true;
    }
  }

  drawBars(bars) {
    let sig = '';
    for (const b of bars) sig += `${b.x},${b.y},${b.p.toFixed(3)};`;
    if (sig === this.barSig) return;
    this.barSig = sig;
    const g = this.bars;
    const B = REPAIR_BAR;
    g.clear();
    for (const b of bars) {
      g.rect(b.x - B.w / 2 - 2, b.y - 2, B.w + 4, B.h + 4).fill(css(B.back));
      g.rect(b.x - B.w / 2, b.y, B.w, B.h).fill(css(B.empty));
      const w = Math.round(B.w * b.p / 2) * 2;
      if (w > 0) g.rect(b.x - B.w / 2, b.y, w, B.h).fill(css(B.fill));
    }
  }

  destroy() {
    for (const s of [...this.fx, ...this.sky, ...this.flags, ...this.chips]) disposeSprite(s);
    this.fx.length = this.sky.length = this.flags.length = this.chips.length = 0;
    this.bars.destroy();
    for (const t of this.chipTextures.values()) t.destroy(true);
    this.chipTextures.clear();
    this.fxRoot.destroy({ children: true });
    this.skyRoot.destroy({ children: true });
    this.uiRoot.destroy({ children: true });
  }
}
