import { gameState } from '@/game/core/state';
import { gridToScreen, isVisibleAt, screenToWorld, tileAt, worldToGrid } from '@/game/render/iso';
import { positionSmoother } from '@/game/render/interp';
import { buildingSprite, characterFlip, characterSprite, monsterSprite, objectLook, resourceSprite, spriteAlphaAt, spriteBox, spriteFlip } from '@/game/render/assets';
import { doorSide, townhallLabelTop } from '@/game/world/render/objects';

// ============================================================================
// hitTest: สิ่งที่อยู่หน้าสุดใต้จุดบนจอ ตามรูปที่วาดจริง (ไม่ใช่แค่ช่องพื้นใต้เมาส์)
// ใช้ได้ทั้ง Pixi และ Canvas2D (ลำดับความลึกเดียวกับ scene.js / ObjectLayer)
//
//   hitTest(isoWorld, e.clientX, e.clientY, innerWidth, innerHeight)
//   → { kind: 'agent' | 'monster' | 'building' | 'object', ref, tile?, gx, gy } | null
//   ref = ตัวชาวเมือง / มอนสเตอร์ / อาคาร (tile.building) / ทรัพยากร (tile.object)
//   คืน null ถ้าไม่โดนอะไร (ให้ input ใช้ช่องพื้นใต้เมาส์ต่อเอง)
// - อาคาร/ทรัพยากรที่เป็นภาพวาด: โดนเฉพาะพิกเซลที่ทึบ (มุมโปร่งของภาพไม่บังคนที่ยืนข้างหลัง)
// - ชาวเมือง/มอนสเตอร์: กรอบภาพจริง + ระยะเผื่อ และไม่เล็กกว่า ~24×30 px บนจอ (ซูมออกแล้วยังแตะโดน)
// ============================================================================

// ระยะเผื่อรอบตัวละคร (หน่วยโลก) / ขนาดขั้นต่ำบนจอ (px)
const CHAR_PAD = 3;
const CHAR_MIN_HALF_PX = 12;
const CHAR_MIN_H_PX = 30;
// ความทึบขั้นต่ำที่นับว่า "โดนภาพ"
const ALPHA_HIT = 60;

// กรอบรูปในพิกัดโลก เทียบจุดยึด (ตัวละคร = ตำแหน่ง gx,gy; ของบนช่อง = มุมบนของช่อง)
const AGENT_BOX = { x0: -10, x1: 10, y0: -20, y1: 19 };
const MONSTER_BOX = { x0: -11, x1: 11, y0: -12, y1: 20 };
// ลำตัวจริง (แคบกว่ากรอบเต็ม): ใช้ตัดสินว่าตัวละครชนะต้นไม้/ทรัพยากรที่อยู่ด้านหน้าหรือไม่
const AGENT_CORE = { x0: -8, x1: 8, y0: -12, y1: 17 };
const MONSTER_CORE = { x0: -9, x1: 9, y0: -1, y1: 17 };
// อาคาร: ฐานกลางช่อง หลังคาสูงสุด ~y-25 (คฤหาสน์+โดม) ฐานหน้า ~y+27 | ป้ายศาลากลาง y-43..-26 (objects.js drawBuilding)
const BUILDING_BOX = { x0: -24, x1: 24, y0: -26, y1: 28 };
const TOWNHALL_LABEL_BOX = { x0: -40, x1: 40, y0: -44, y1: -25 };
const TREE_BOX = { x0: -14, x1: 14, y0: -28, y1: 22 };
const SMALL_OBJECT_BOX = { x0: -12, x1: 12, y0: 2, y1: 22 };
const FISH_BOX = { x0: -14, x1: 14, y0: 10, y1: 28 };
const TREES = new Set(['jungle_tree', 'pine', 'oak']);

function inBox(px, py, ax, ay, b) {
  return px >= ax + b.x0 && px <= ax + b.x1 && py >= ay + b.y0 && py <= ay + b.y1;
}

function inFarm(px, py, ax, ay) {
  return Math.abs(px - ax) / 32 + Math.abs(py - ay - 17) / 16 <= 1;
}

// พิกเซลของภาพทึบไหม (ไม่มีภาพ/อ่านค่าไม่ได้ = ถือว่าโดนทั้งกรอบ)
function opaque(spr, lx, ly, flip) {
  if (!spr) return true;
  const a = spriteAlphaAt(spr, lx, ly, flip);
  return a < 0 || a >= ALPHA_HIT;
}

/** กรอบคลิกของตัวละคร: core = ตัวจริง (ภาพ/รูปเวกเตอร์) | box = core + ระยะเผื่อ ไม่เล็กกว่าขนาดขั้นต่ำบนจอ */
function characterBoxes(e, isAgent, zoom) {
  let core;
  const f = isAgent ? characterSprite(e, e.dir === 'SE' || e.dir === 'SW', 'idle') : monsterSprite(e.type);
  if (f) {
    const flip = isAgent && characterFlip(e.dir);
    const left = flip ? -(f.left + f.width) : f.left;
    core = { x0: left, x1: left + f.width, y0: 15 + f.top, y1: 15 + f.top + f.height };
  } else {
    core = isAgent ? AGENT_BOX : MONSTER_BOX;
  }
  const cx = (core.x0 + core.x1) / 2;
  const half = Math.max((core.x1 - core.x0) / 2 + CHAR_PAD, CHAR_MIN_HALF_PX / zoom);
  const y1 = core.y1 + CHAR_PAD;
  const h = Math.max(core.y1 - core.y0 + CHAR_PAD * 2, CHAR_MIN_H_PX / zoom);
  return { core: f ? core : isAgent ? AGENT_CORE : MONSTER_CORE, box: { x0: cx - half, x1: cx + half, y0: y1 - h, y1 } };
}

export function hitTest(world, sx, sy, width, height, overlays = gameState.overlays) {
  const grid = world?.grid;
  if (!grid || grid.length === 0 || !world.camera) return null;
  const N = grid.length;
  const fog = !!overlays?.fog;
  const w = screenToWorld(world.camera, sx, sy, width ?? globalThis.innerWidth);
  let best = null;
  let bestCharacter = null;
  const consider = (depth, order, hit, core = false) => {
    if (!best || depth > best.depth || (depth === best.depth && order > best.order)) best = { depth, order, hit };
    if (core && (!bestCharacter || depth > bestCharacter.depth || (depth === bestCharacter.depth && order > bestCharacter.order))) {
      bestCharacter = { depth, order, hit };
    }
  };

  // ของบนช่อง: รูปสูงได้ราว 1.5 ช่องเหนือจุดยึด ไล่ช่องรอบๆ ช่องใต้เมาส์ (เอียงไปทางด้านหน้า)
  const g = worldToGrid(w.x, w.y);
  const cx = Math.floor(g.gx), cy = Math.floor(g.gy);
  for (let gx = cx - 1; gx <= cx + 3; gx++) {
    for (let gy = cy - 1; gy <= cy + 3; gy++) {
      const t = tileAt(grid, gx, gy);
      if (!t || (!t.building && !t.object) || (fog && !t.explored)) continue;
      const a = gridToScreen(gx, gy);
      const order = gx * N + gy;
      if (t.building) {
        const b = t.building;
        // มีภาพวาดสำเร็จรูป: ใช้กรอบภาพ | ป้ายศาลากลางอยู่เหนือยอดอาคาร (townhallLabelTop)
        const spr = buildingSprite(b);
        const flip = spr ? spriteFlip(spr, doorSide(b)) : false;
        const box = spr ? spriteBox(spr, 16, flip) : BUILDING_BOX;
        const lt = b.type === 'townhall' ? townhallLabelTop(b.kingdom) : 0;
        const labelBox = b.type === 'townhall' ? { x0: TOWNHALL_LABEL_BOX.x0, x1: TOWNHALL_LABEL_BOX.x1, y0: lt - 1, y1: lt + 18 } : null;
        const hit = (labelBox !== null && inBox(w.x, w.y, a.x, a.y, labelBox))
          || (b.type === 'farm' && !spr ? inFarm(w.x, w.y, a.x, a.y)
            : inBox(w.x, w.y, a.x, a.y, box) && opaque(spr, w.x - a.x, w.y - a.y - 16, flip));
        if (hit) consider(gx + gy, order, { kind: 'building', ref: b, tile: t, gx, gy });
      } else {
        const type = t.object.type;
        const spr = resourceSprite(type);
        const box = spr ? spriteBox(spr, type === 'fish_spot' ? 20 : 16) : TREES.has(objectLook(type)) ? TREE_BOX : type === 'fish_spot' ? FISH_BOX : SMALL_OBJECT_BOX;
        // แหล่งปลาเฟรมเปลี่ยนตลอด ใช้กรอบวงน้ำ | ภาพอื่นนับเฉพาะพิกเซลทึบ
        const hit = inBox(w.x, w.y, a.x, a.y, box) && (type === 'fish_spot' || opaque(spr, w.x - a.x, w.y - a.y - 16, false));
        if (hit) consider(gx + gy, order, { kind: 'object', ref: t.object, tile: t, gx, gy });
      }
    }
  }

  // ตัวละคร: ใช้ตำแหน่งที่วาดอยู่จริง (รวมการ interpolate) + กรอบภาพจริงขยายระยะเผื่อ
  const zoom = world.camera.zoom > 0 ? world.camera.zoom : 1;
  let order = N * N;
  for (const list of [world.monsters, world.agents]) {
    if (!list) continue;
    const isAgent = list === world.agents;
    for (const e of list) {
      order++;
      if (e.indoors) continue; // อยู่ในบ้าน: ไม่ได้วาด จึงแตะไม่ได้
      if (!isVisibleAt(grid, e.gx, e.gy, fog)) continue;
      const p = positionSmoother.positionOf(e);
      const a = gridToScreen(p.gx, p.gy);
      const { box, core } = characterBoxes(e, isAgent, zoom);
      if (inBox(w.x, w.y, a.x, a.y, box)) {
        const isCore = inBox(w.x, w.y, a.x, a.y, core);
        consider(p.gx + p.gy + (isAgent ? 0.15 : 0.1), order, { kind: isAgent ? 'agent' : 'monster', ref: e, gx: e.gx, gy: e.gy }, isCore);
      }
    }
  }
  // ตัวละครชนะทรัพยากรเมื่อแตะโดนลำตัวจริง (กรอบต้นไม้เป็นสี่เหลี่ยมกว้างกว่ารูป แตะมอนสเตอร์ตัวเล็กข้างต้นไม้จะได้ต้นไม้แทน)
  // อาคารยังบังตามลำดับการวาดจริง
  if (bestCharacter && best && best.hit.kind === 'object') return bestCharacter.hit;
  return best ? best.hit : null;
}
