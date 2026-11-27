import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { TILE_H, TILE_W } from '@/game/config/constants';
import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { positionSmoother } from '@/game/render/interp';
import { isRaisedMountain, isVisibleAt } from '@/game/render/iso';
import { buildingLit, markIndoors } from '@/game/render/occupancy';
import { peakOf } from '@/game/render/mountain';
import { monsterAnim } from '@/game/render/monsterAnim';
import { buildingSprite, drawSprite, fishSpotFrame, mountainFlip, mountainSprite, resourceSprite, spriteFlip, spritesVersion } from '@/game/render/assets';
import { AgentView, DropView, MonsterView } from '@/game/render/pixi/actors';
import { drawMountainOccluder } from '@/game/render/pixi/GroundLayer';
import { disposeSprite, disposeTree, place, spec } from '@/game/render/pixi/TextureCache';
import { doorSide, fitTownhallLabel, glowRadius } from '@/game/world/render/objects';
import { labelBadgeKey, labelBadges } from '@/game/render/warFx';

// ============================================================================
// วัตถุบนแผนที่ เรียงความลึกแบบเดียวกับ scene.js
// - วัตถุ/อาคารบนช่อง: Sprite ใช้ภาพ cache ตาม (ชนิด, ฤดูหนาว, กลางคืน) วาดด้วยฟังก์ชันเดิมของโลก
// - ภูเขาที่ยกสูง: "ตัวบัง" (Graphics) อยู่ในลำดับความลึกเดียวกัน บังตัวที่อยู่ข้างหลังภูเขา
// - คริสตัลดรอป / มอนสเตอร์ / ชาวเมือง: ชุด Sprite ต่อตัว (actors.js) จำตาม id
//   (ข้อมูลจาก server อาจเป็น object ใหม่ทุกครั้ง) ตำแหน่งผ่าน positionSmoother (interpolate)
// - ลำดับ: วัตถุนิ่งได้ zIndex = ลำดับที่ (ไม่เปลี่ยนจนกว่าจะมีวัตถุใหม่)
//   ตัวที่ขยับได้ zIndex อยู่ระหว่างวัตถุนิ่ง ตาม depth เดียวกับ scene.js (gx + gy + 0.05/0.1/0.15)
//   ถ้าลำดับไม่เปลี่ยน zIndex ก็ไม่เปลี่ยน Pixi จึงไม่ต้องจัดลำดับ/รวม batch ใหม่
// ============================================================================

const HW = TILE_W / 2;
const HH = TILE_H / 2;
const POOL_MAX = 64;
const VIEW_CLASSES = { agent: AgentView, monster: MonsterView, drop: DropView };
// ขอบเผื่อของการตัดของนอกจอ (หน่วยโลก)
const STATIC_MARGIN_X = 90;
const STATIC_MARGIN_UP = 60;
const STATIC_MARGIN_DOWN = 45;
const ACTOR_MARGIN_X = 30;
const ACTOR_MARGIN_UP = 45;
const ACTOR_MARGIN_DOWN = 30;

// key ของภาพทรัพยากร (จำ string ไว้ไม่สร้างใหม่ทุกเฟรม) มีรุ่นของชุดภาพวาดสำเร็จรูปอยู่ด้วย (assets.js)
const resourceKeys = new Map();
let resourceKeysVersion = -1;
function resourceKey(type, isWinter) {
  if (resourceKeysVersion !== spritesVersion()) {
    resourceKeys.clear();
    resourceKeysVersion = spritesVersion();
  }
  let keys = resourceKeys.get(type);
  if (!keys) {
    keys = [`R|${type}|0|${resourceKeysVersion}`, `R|${type}|1|${resourceKeysVersion}`];
    resourceKeys.set(type, keys);
  }
  return keys[isWinter ? 1 : 0];
}

// กรอบภาพ (หน่วยโลก เทียบมุมบนของช่อง) ครอบชิ้นภาพวาดสำเร็จรูปที่จุดยึดกลางช่อง (y + 16)
function spriteSpecBounds(f, extraTop = 0, minHalf = 0, flip = false, oy = 16) {
  const left = flip ? -(f.left + f.width) : f.left;
  const x0 = Math.min(-minHalf, Math.floor(left) - 1);
  const x1 = Math.max(minHalf, Math.ceil(left + f.width) + 1);
  const y0 = Math.floor(oy + f.top) - 1 - extraTop;
  const y1 = Math.ceil(oy + f.top + f.height) + 1;
  return [x0, y0, x1 - x0, y1 - y0];
}

function resourceSpec(a) {
  const { world, isWinter } = a;
  const obj = { type: a.type };
  const draw = ctx => world.drawResourceObject(ctx, 0, 0, obj, isWinter);
  const spr = resourceSprite(a.type, isWinter);
  if (spr) return spec(...spriteSpecBounds(spr, 0, 0, false, a.type === 'fish_spot' ? 20 : 16), draw);
  return spec(-15, -28, 30, 50, draw);
}

// ภูเขาภาพวาด: จุดยึดกลางช่อง (y + 16)
function terrainSpec(a) {
  const { f, flip } = a;
  return spec(...spriteSpecBounds(f, 0, 0, flip), ctx => drawSprite(ctx, f, 0, 16, flip));
}

// แหล่งปลาเฟรมกระโดด (assets.js fishSpotFrame): จุดยึดกลางวงน้ำ ผิวน้ำต่ำกว่าพื้น 4 → (0, 20)
function fishFrameSpec(f) {
  return spec(...spriteSpecBounds(f, 0, 0, false, 20), ctx => drawSprite(ctx, f, 0, 20));
}

function townhallName(b) {
  return gameState.kingdoms?.[b.kingdom]?.name || b.kingdom;
}

/** isNight = ไฟหน้าต่างติด (กลางคืนและมีคนอยู่ ดู occupancy.js) */
function buildingKey(b, isWinter, isNight) {
  const cfg = b.cfg || KINGDOM_SPAWNS[b.kingdom] || KINGDOM_PALETTES.K1;
  // ศาลากลาง: ชื่อ + ป้ายผู้ชนะ/พันธมิตร (warFx.js) | อาคารเสียหายจากสงคราม (§21) = ภาพมืดลง
  const name = b.type === 'townhall' ? `${townhallName(b)}|${labelBadgeKey(b.kingdom)}` : '';
  return `B|${b.type}|${b.level ?? ''}|${b.kingdom}|${cfg?.color}|${isWinter ? 1 : 0}|${isNight ? 1 : 0}|${doorSide(b)}|${b.damage ? 1 : 0}|${name}|${spritesVersion()}`;
}

let measureCtx = null;
function buildingSpec(a) {
  const { world, isWinter, isNight } = a;
  // คัดลอกข้อมูลอาคารเก็บไว้ ภาพนี้วาดใหม่ทีหลังได้ (ตอนซูม) แม้อาคารจริงจะเปลี่ยนเจ้าของไปแล้ว
  const side = doorSide(a.b);
  // ประตู: เก็บแค่ทิศ (ภาพไม่ขึ้นกับตำแหน่งจริงของอาคาร) ด้วยตำแหน่งสมมติ (0,0)
  const b = { type: a.b.type, level: a.b.level, kingdom: a.b.kingdom, cfg: a.b.cfg ? { ...a.b.cfg } : undefined,
    gx: 0, gy: 0, door: side === 1 ? { gx: 1, gy: 0 } : side === -1 ? { gx: 0, gy: 1 } : null,
    damage: a.b.damage ? { left: 1, total: 1 } : undefined };
  let half = 40;
  if (b.type === 'townhall') {
    if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
    half = Math.max(half, Math.ceil(fitTownhallLabel(measureCtx, townhallName(b), labelBadges(b.kingdom)).boxW / 2) + 2);
  }
  const draw = ctx => world.drawBuilding(ctx, 0, 0, b, isWinter, isNight);
  // ภาพวาดสำเร็จรูป: กรอบตามภาพ (+ ป้ายชื่อศาลากลางสูง 21 เหนือยอดภาพ)
  const spr = buildingSprite(b, isWinter, isNight);
  if (spr) return spec(...spriteSpecBounds(spr, b.type === 'townhall' ? 22 : 0, b.type === 'townhall' ? half : 0, spriteFlip(spr, side)), draw);
  return spec(-half, -49, half * 2, 84, draw);
}

function occluderKey(tile, overlays, isWinter, peak) {
  const k = overlays.territory && tile.owner ? KINGDOM_SPAWNS[tile.owner] : null;
  return `O|${tile.elevation || 24}|${isWinter ? 1 : 0}|${peak ? `${peak.h},${peak.ox}` : ''}|${k ? `${tile.owner}${k.color}${k.border}` : ''}`;
}

function upperBound(arr, v) {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function byDepth(a, b) {
  return a.depth - b.depth || a.seq - b.seq;
}

function disposeStatic(s) {
  if (s.kind === 'occ') s.node.destroy();
  else disposeSprite(s.node);
}

export class ObjectLayer {
  constructor(cache) {
    this.cache = cache;
    this.root = new Container({ isRenderGroup: true, sortableChildren: true });
    this.gridRef = null;
    this.size = 0;
    this.statics = [];
    this.staticDepths = new Float64Array(0);
    this.views = new Map();
    this.pool = { agent: [], monster: [], drop: [] };
    this.dyn = [];
    /** อาคารที่มีแสงไฟกลางคืน: [gx, gy, รัศมี, ...] (รวมช่องในหมอก เหมือน scene.js) */
    this.glowTiles = [];
    this.frame = 0;
  }

  /**
   * @param {{x0:number,y0:number,x1:number,y1:number}|null} view ส่วนของโลกที่อยู่บนจอ (พิกัดโลก)
   *   ของที่อยู่นอกกรอบ (เผื่อขอบตามขนาดรูป) ถูกซ่อนและไม่อัปเดต: ตอนคนเยอะ render group ไม่ต้องรวมคำสั่งวาด/คำนวณตำแหน่งของที่มองไม่เห็น
   */
  update(world, overlays, isWinter, isNight, animTime, view = null) {
    this.frame++;
    const grid = world.grid;
    const N = grid.length;
    if (grid !== this.gridRef || N !== this.size) this.resetStatics(grid);
    const fog = !!overlays.fog;
    this.view = view;
    this.occupancy = markIndoors(world.agents, N);
    this.updateStatics(world, grid, N, overlays, fog, isWinter, isNight);
    this.updateDynamics(world, grid, fog, isNight, animTime);
  }

  resetStatics(grid) {
    for (const s of this.statics) if (s) disposeStatic(s);
    const N = grid.length;
    this.statics = new Array(N * N).fill(null);
    this.staticDepths = new Float64Array(0);
    this.gridRef = grid;
    this.size = N;
  }

  updateStatics(world, grid, N, overlays, fog, isWinter, isNight) {
    const cache = this.cache;
    const view = this.view;
    const glow = this.glowTiles;
    glow.length = 0;
    let created = false;
    const fishArt = !!resourceSprite('fish_spot');
    for (let gx = 0; gx < N; gx++) {
      const col = grid[gx];
      for (let gy = 0; gy < N; gy++) {
        const tile = col[gy];
        const b = tile.building;
        // แหล่งปลาวาดในผิวน้ำ (GroundLayer) ยกเว้นมีภาพวาดสำเร็จรูป → เป็นวัตถุบนช่องน้ำ
        const o = tile.object && (tile.object.type !== 'fish_spot' || fishArt) ? tile.object : null;
        // บ้านไฟติดกลางคืนเฉพาะตอนมีคนอยู่ (occupancy.js) อาคารอื่นติดเสมอ
        const lit = b ? buildingLit(b, gx, gy, N, this.occupancy) : false;
        if (b && b.type !== 'farm' && lit) glow.push(gx, gy, glowRadius(b));

        const i = gx * N + gy;
        let s = this.statics[i];
        const hidden = fog && !tile.explored;
        // ภูเขาภาพวาด (รวมช่องน้ำตกที่มีภาพ cliff_fall) เป็น sprite ในลำดับความลึก
        const mArt = !hidden && !b && !o && isRaisedMountain(tile, fog) ? mountainSprite(grid, gx, gy) : null;
        const kind = hidden ? null : (b || o || mArt) ? 'sprite' : (isRaisedMountain(tile, fog) && !tile.hasWaterfall) ? 'occ' : null;
        if (!kind) {
          if (s && s.node.visible) { s.node.visible = false; s.key = ''; }
          continue;
        }
        // นอกจอ: ซ่อนไว้ (รูปอาคาร/ป้ายชื่อกว้างสุด ~±90, สูงขึ้นไป ~60, ลงมา ~40 หน่วยโลกจากมุมบนของช่อง)
        if (view) {
          const ax = (gx - gy) * HW, ay = (gx + gy) * HH;
          // ภูเขา: หน้าผา + ยอดเขา (game/render/mountain.js สูงสุด ~34) อาจสูงเกิน 60
          const up = kind === 'occ' ? Math.max(STATIC_MARGIN_UP, (tile.elevation || 24) + 44)
            : mArt ? Math.max(STATIC_MARGIN_UP, 2 - (16 + mArt.top)) : STATIC_MARGIN_UP;
          if (ax + STATIC_MARGIN_X < view.x0 || ax - STATIC_MARGIN_X > view.x1 || ay + STATIC_MARGIN_DOWN < view.y0 || ay - up > view.y1) {
            // sprite: ทิ้ง key ไว้ ภาพอาจถูกไล่ออกจาก cache ระหว่างอยู่นอกจอ กลับเข้าจอแล้วค่อยหาใหม่ | ตัวบังภูเขาเก็บรูปทรงไว้ได้
            if (s && s.node.visible) { s.node.visible = false; if (s.kind === 'sprite') s.key = ''; }
            continue;
          }
        }
        if (s && s.kind !== kind) {
          disposeStatic(s);
          s = this.statics[i] = null;
        }
        if (!s) {
          const node = kind === 'occ' ? new Graphics() : new Sprite(Texture.EMPTY);
          if (kind === 'sprite') node.roundPixels = true;
          this.root.addChild(node);
          s = this.statics[i] = { node, kind, key: '', entry: null, depth: gx + gy, i };
          created = true;
        } else if (!s.node.visible) {
          s.node.visible = true;
        }

        if (kind === 'occ') {
          const key = occluderKey(tile, overlays, isWinter, peakOf(grid, gx, gy));
          if (key !== s.key) {
            s.key = key;
            s.node.clear();
            drawMountainOccluder(s.node, tile, gx, gy, overlays, isWinter, grid);
          }
          continue;
        }
        const litNight = isNight && lit;
        const mFlip = mArt ? mountainFlip(grid, gx, gy, mArt) : false;
        const fish = o && o.type === 'fish_spot' && fishArt ? fishSpotFrame(gx, gy) : null;
        const key = b ? buildingKey(b, isWinter, litNight) : fish ? fish.key || (fish.key = `F|${fish.name}|${spritesVersion()}`) : o ? resourceKey(o.type, isWinter) : `T|${mArt.name}|${mFlip ? 1 : 0}|${spritesVersion()}`;
        if (key !== s.key) {
          s.key = key;
          s.entry = cache.find(key) || (b
            ? cache.get(key, buildingSpec, { world, b, isWinter, isNight: litNight })
            : fish ? cache.get(key, fishFrameSpec, fish)
            : o ? cache.get(key, resourceSpec, { world, type: o.type, isWinter })
              : cache.get(key, terrainSpec, { f: mArt, flip: mFlip }));
          place(s.node, s.entry, (gx - gy) * HW, (gx + gy) * HH);
        } else {
          cache.touch(s.entry);
        }
      }
    }
    if (created) this.sortStatics();
  }

  // ลำดับเดียวกับ scene.js: depth = gx + gy, เท่ากันเรียงตามลำดับวนลูป (gx ก่อน gy)
  sortStatics() {
    const list = this.statics.filter(Boolean);
    list.sort((a, b) => a.depth - b.depth || a.i - b.i);
    const depths = new Float64Array(list.length);
    for (let k = 0; k < list.length; k++) {
      list[k].node.zIndex = k;
      depths[k] = list[k].depth;
    }
    this.staticDepths = depths;
  }

  updateDynamics(world, grid, fog, isNight, animTime) {
    const dyn = this.dyn;
    dyn.length = 0;
    let seq = 0;
    seq = this.collect(world.drops, 'drop', 0.05, seq, grid, fog, isNight, animTime);
    // ท่าทางมอนสเตอร์ภาพวาด (monsterAnim): ตัวที่เพิ่งหายไปเป็นผีที่ยุบ/จาง (view เดิมตาม id จึงต่อเนื่อง)
    monsterAnim.beginFrame(performance.now(), world.monsters, world.agents);
    seq = this.collect(world.monsters, 'monster', 0.1, seq, grid, fog, isNight, animTime);
    const ghosts = monsterAnim.ghosts();
    if (ghosts.length) seq = this.collect(ghosts.map(g => ({ ...g.mon, gx: g.gx, gy: g.gy })), 'monster', 0.1, seq, grid, fog, isNight, animTime);
    this.collect(world.agents, 'agent', 0.15, seq, grid, fog, isNight, animTime);

    dyn.sort(byDepth);
    const depths = this.staticDepths;
    for (let k = 0; k < dyn.length; k++) {
      const v = dyn[k];
      v.root.zIndex = upperBound(depths, v.depth) - 0.5 + k * 1e-6;
    }

    const frame = this.frame;
    for (const [key, view] of this.views) {
      if (view.seen === frame) continue;
      this.views.delete(key);
      this.root.removeChild(view.root);
      const pool = this.pool[view.kind];
      if (pool.length < POOL_MAX) pool.push(view);
      else disposeTree(view.root);
    }
  }

  collect(list, kind, depthOffset, seq, grid, fog, isNight, animTime) {
    if (!list) return seq;
    const frame = this.frame;
    const smooth = kind !== 'drop';
    for (const obj of list) {
      // จำตาม id: ข้อมูลโลกจาก server อาจเป็น object ใหม่ทุกครั้งที่อัปเดต
      const key = obj.id ?? obj;
      let view = this.views.get(key);
      if (!view || view.kind !== kind) {
        if (view) { this.root.removeChild(view.root); disposeTree(view.root); }
        view = this.pool[kind].pop() || new VIEW_CLASSES[kind]();
        this.root.addChild(view.root);
        this.views.set(key, view);
      }
      view.seen = frame;
      // อยู่ในบ้าน: ไม่วาดตัว เงา หรือป้าย และลืมตำแหน่งที่วาด ออกจากบ้านแล้วปรากฏที่ประตูทันที (ไม่เลื่อนข้ามเมือง)
      if (obj.indoors) {
        view.root.visible = false;
        if (smooth) positionSmoother.forget(obj);
        continue;
      }
      if (!isVisibleAt(grid, obj.gx, obj.gy, fog)) {
        view.root.visible = false;
        continue;
      }
      // คำนวณตำแหน่งที่วาดทุกเฟรมแม้อยู่นอกจอ (การ interpolate ต่อเนื่อง) แต่ไม่อัปเดตรูปของตัวที่มองไม่เห็น
      const p = smooth ? positionSmoother.resolve(obj) : obj;
      const vr = this.view;
      if (vr) {
        const ax = (p.gx - p.gy) * HW, ay = (p.gx + p.gy) * HH;
        if (ax + ACTOR_MARGIN_X < vr.x0 || ax - ACTOR_MARGIN_X > vr.x1 || ay + ACTOR_MARGIN_DOWN < vr.y0 || ay - ACTOR_MARGIN_UP > vr.y1) {
          view.root.visible = false;
          continue;
        }
      }
      view.root.visible = true;
      view.update(obj, this.cache, isNight, animTime, p.gx, p.gy, smooth ? p.walkPhase : obj.walkPhase);
      view.depth = p.gx + p.gy + depthOffset;
      view.seq = seq++;
      this.dyn.push(view);
    }
    return seq;
  }

  destroy() {
    for (const s of this.statics) if (s) disposeStatic(s);
    for (const view of this.views.values()) disposeTree(view.root);
    for (const kind of Object.keys(this.pool)) {
      for (const v of this.pool[kind]) disposeTree(v.root);
      this.pool[kind].length = 0;
    }
    this.views.clear();
    this.statics = [];
    this.root.destroy({ children: true });
  }
}
