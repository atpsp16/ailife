import { KINGDOM_SPAWNS } from '@/game/core/map';
import { drawSprite, isPixelArt } from '@/game/render/assets';
import { snapScreen } from '@/game/render/pixelZoom';
import { warFrame } from '@/game/render/warArt';
import { battles, BATTLE_FX_MS, warCountdownText, warView, WAR_URGENT_MINUTES } from '@/game/render/warFx';
import { buildingTopOffset, townhallLabelTop } from '@/game/world/render/objects';

// ============================================================================
// ภาพสงคราม/ชัยชนะบนแผนที่ (docs/ENGINE.md §21) — ตำแหน่งและรายการชิ้นที่ต้องวาด ใช้ร่วมกัน Canvas2D (scene.js) และ Pixi (WarLayer.js)
// - เมืองในสงคราม (ฝ่ายบุก/รับ/พันธมิตรที่ช่วยรบ): ธงโบก + ป้ายนับถอยหลัง เหนือป้ายชื่อศาลากลาง
//   พิกัดจอ ขนาดคงที่ (ธงพิกเซลศิลป์ละ 1–2 px ตามซูม) ข้อความความละเอียดเต็ม | ฟองแชทดันขึ้นไปเหนือธง (warMarkerLift)
// - ผลรบออก: ฝุ่นควัน + ดาบไขว้ปะทะที่ช่อง war.front ~4 วินาที (พิกัดโลก ใต้แสงกลางคืน)
// - อาคารเสียหาย (building.damage): ควันลอยจากหลังคา + หลอดซ่อม (1 − left/total) ตอนมีคนซ่อม
// - ผู้ชนะ: พลุรอบศาลากลาง (พิกัดโลก เหนือแสงกลางคืน ย้อมสีทีละลูก)
// ชิ้นภาพจาก warArt.js (atlas พิกเซลก่อน ไม่มี = ภาพสำรองที่วาดด้วยโค้ด)
// ============================================================================

const dpr = () => Math.min(3, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1));
// ชุดพิกเซล: ปัดตำแหน่งตามกริดพิกเซลศิลป์ (2 หน่วยโลก) ภาพไม่ถูกสุ่มตัวอย่างครึ่งพิกเซล
const snap2 = (v) => (isPixelArt() ? Math.round(v / 2) * 2 : v);

function hash01(n) {
  let h = Math.imul(n | 0, 2654435761) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const phaseCache = new Map();
function phaseOf(id) {
  let p = phaseCache.get(id);
  if (p === undefined) {
    p = 0;
    for (const ch of String(id)) p = (p * 31 + ch.charCodeAt(0)) % 997;
    phaseCache.set(id, p);
  }
  return p;
}

// ---------------------------------------------------------------------------
// ภาพในโลก: ภาพรบ + ควันอาคารเสียหาย
// ---------------------------------------------------------------------------
// ฝุ่น 2 กอง (dx, dy, หน่วงเวลา ms) วนกองละ 1.1 วินาที | ดาบปะทะวนรอบละ 0.9 วินาที (ห่าง 0.3 → ปะทะ 0.25 → ประกายจาง)
const DUST_PUFFS = [[-14, 2, 0], [14, 4, 550]];
const DUST_CYCLE = 1100;
const SWORD_CYCLE = 900;
// ควัน: f1→f2→f3→f4→f3→f2 วน (ai-01: f4 บางกว่า f1 มาก วนตรงๆ จะกระตุก)
const SMOKE_SEQ = [1, 2, 3, 4, 3, 2];
const SMOKE_STEP = 200;

let dmg = { grid: null, at: -Infinity, list: [] };
function damagedBuildings(grid, now) {
  if (grid === dmg.grid && now - dmg.at < 500 && now >= dmg.at) return dmg.list;
  const list = [];
  const N = grid?.length || 0;
  for (let gx = 0; gx < N; gx++) {
    const col = grid[gx];
    for (let gy = 0; gy < N; gy++) {
      const b = col[gy]?.building;
      if (b && b.damage) list.push({ b, gx, gy });
    }
  }
  dmg = { grid, at: now, list };
  return list;
}

const visible = (grid, gx, gy, fog) => !fog || !!grid?.[gx]?.[gy]?.explored;

/**
 * ภาพรบที่ชายแดน + ควันอาคารเสียหาย (พิกัดโลก จุดยึดของชิ้น) → out [{ f, x, y, alpha }]
 * bars (ถ้าให้มา) ← หลอดซ่อม [{ x, y, p }] (x, y = กึ่งกลางขอบบนของหลอด, p = 0–1)
 */
export function warWorldSprites(grid, fog, now, out = [], bars = null) {
  for (const b of battles) {
    if (!visible(grid, b.gx, b.gy, fog)) continue;
    const age = now - b.born;
    if (age < 0 || age > BATTLE_FX_MS) continue;
    const alpha = Math.max(0, Math.min(1, (BATTLE_FX_MS - age) / 600));
    const cx = (b.gx - b.gy) * 32, cy = (b.gx + b.gy) * 16 + 16;
    for (const [dx, dy, delay] of DUST_PUFFS) {
      const t = age - delay;
      if (t < 0) continue;
      const f = warFrame(`fx.dust.f${1 + Math.floor((t % DUST_CYCLE) / (DUST_CYCLE / 4))}`);
      if (f) out.push({ f, x: snap2(cx + dx), y: snap2(cy + dy), alpha });
    }
    const st = age % SWORD_CYCLE;
    const f = warFrame(`fx.battle.f${st < 300 ? 1 : st < 550 ? 2 : 3}`);
    if (f) out.push({ f, x: snap2(cx), y: snap2(cy - 10), alpha });
  }

  for (const { b, gx, gy } of damagedBuildings(grid, now)) {
    if (!visible(grid, gx, gy, fog)) continue;
    const x = (gx - gy) * 32, top = (gx + gy) * 16 + buildingTopOffset(b);
    const step = Math.floor(now / SMOKE_STEP) + phaseOf(`${gx},${gy}`);
    const f = warFrame(`fx.smoke.f${SMOKE_SEQ[step % SMOKE_SEQ.length]}`);
    if (f) out.push({ f, x: snap2(x + 8), y: snap2(top + 14), alpha: 0.92 });
    const d = b.damage;
    if (bars && Number(d.total) > 0 && Number(d.left) < Number(d.total)) {
      bars.push({ x: snap2(x), y: snap2(top - 8), p: Math.max(0, Math.min(1, 1 - Number(d.left) / Number(d.total))) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// พลุผู้ชนะ: ลูกใหม่ทุก 0.3 วินาที อยู่ลูกละ 1.5 วินาที (5 เฟรม) ตำแหน่ง/สีสุ่มคงที่ตามลำดับลูก
// ---------------------------------------------------------------------------
export const FIREWORK_COLORS = ['#ffd95a', '#4fd4c8', '#f29a68', '#c08ee8', '#f2a2bf'];
const FW_PERIOD = 300;
const FW_STEP = 300;
const FW_LIFE = FW_STEP * 5;

/** พลุรอบศาลากลางผู้ชนะ (พิกัดโลก) → out [{ f, x, y, color, alpha }] */
export function fireworkSprites(grid, fog, now, out = []) {
  if (!warView.celebrate) return out;
  const id = warView.victor;
  const s = KINGDOM_SPAWNS[id];
  if (!s || !visible(grid, s.gx, s.gy, fog)) return out;
  const x0 = (s.gx - s.gy) * 32, y0 = (s.gx + s.gy) * 16 + townhallLabelTop(id);
  const k1 = Math.floor(now / FW_PERIOD);
  for (let k = k1 - Math.ceil(FW_LIFE / FW_PERIOD); k <= k1; k++) {
    const age = now - k * FW_PERIOD;
    if (age < 0 || age >= FW_LIFE) continue;
    const fi = Math.min(4, Math.floor(age / FW_STEP));
    const f = warFrame(`fx.firework.f${fi + 1}`);
    if (!f) continue;
    const x = x0 + (hash01(k * 3 + 1) - 0.5) * 150;
    // ลูกไฟพุ่งขึ้นในเฟรมแรก แล้วแตกที่ความสูงสุ่ม
    const y = y0 - 24 - hash01(k * 7 + 2) * 80 + (fi === 0 ? (1 - age / FW_STEP) * 30 : 0);
    out.push({ f, x: snap2(x), y: snap2(y), color: FIREWORK_COLORS[Math.floor(hash01(k * 11 + 5) * FIREWORK_COLORS.length)], alpha: fi === 4 ? 0.65 : 1 });
  }
  return out;
}

// ---------------------------------------------------------------------------
// ธง + ป้ายนับถอยหลัง เหนือป้ายชื่อเมือง (พิกัดจอ)
// ---------------------------------------------------------------------------
const CHIP_FONT = "600 12px system-ui, 'Leelawadee UI', 'Noto Sans Thai', sans-serif";
const CHIP_H = 18;
const chips = new Map();

// ป้ายนับถอยหลังทรงพิกเซล (มุมตัด 1 px) วาดลง canvas ครั้งเดียวต่อข้อความ — ข้อความมีไม่กี่แบบ (อีก N ชม.)
function chipCanvas(text, urgent) {
  const d = dpr();
  const key = `${text}|${urgent ? 1 : 0}|${d}`;
  let c = chips.get(key);
  if (c) return c;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = CHIP_FONT;
  const w = Math.ceil(ctx.measureText(text).width) + 12, h = CHIP_H;
  canvas.width = Math.ceil(w * d);
  canvas.height = Math.ceil(h * d);
  ctx.scale(d, d);
  ctx.fillStyle = urgent ? '#8a1c2a' : '#2a1a10';
  ctx.fillRect(1, 0, w - 2, h);
  ctx.fillRect(0, 1, w, h - 2);
  ctx.fillStyle = urgent ? '#d6334a' : '#6b3f22';
  ctx.fillRect(2, 1, w - 4, 1);
  ctx.font = CHIP_FONT;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#fff0cf';
  ctx.fillText(text, 6, h / 2 + 0.5);
  c = { key, canvas, w, h };
  chips.set(key, c);
  return c;
}

const lifts = new Map();
/** ฟองแชทของเมืองนี้ต้องยกขึ้นเท่าไร (px จอ) ให้พ้นธงสงคราม — ค่าจาก layoutWarMarkers ของเฟรมนี้ */
export const warMarkerLift = (kingdomId) => lifts.get(kingdomId) || 0;

/**
 * ธง + ป้ายนับถอยหลังที่ต้องวาดเฟรมนี้ (พิกัดจอ) → [{ id, f, x, y, w, h, chip, cx, cy }]
 * ธง (x, y, w, h) | ป้าย chip.canvas ที่ (cx, cy) ขนาด chip.w × chip.h
 */
export function layoutWarMarkers(camera, width, height, grid, fog, now, out = []) {
  lifts.clear();
  if (warView.towns.size === 0 || !camera) return out;
  const z = camera.zoom > 0 ? camera.zoom : 1;
  const d = dpr();
  // px จอต่อพิกเซลศิลป์ของธง: ตามซูมโลก (2·zoom) แต่ไม่เล็กกว่า 1 และไม่ใหญ่กว่า 2 (เต็มพิกเซลจอจริงเสมอ)
  const k = Math.min(Math.round(2 * d), Math.max(Math.max(1, Math.round(d)), Math.round(2 * z * d))) / d;
  const ox = snapScreen(width / 2 + camera.x), oy = snapScreen(camera.y);
  for (const [id, t] of warView.towns) {
    const s = KINGDOM_SPAWNS[id];
    if (!s || !visible(grid, s.gx, s.gy, fog)) continue;
    const f = warFrame(`fx.war.flag.f${1 + ((Math.floor(now / 220) + phaseOf(id)) % 3)}`);
    const chip = chipCanvas(warCountdownText(t.left), t.left <= WAR_URGENT_MINUTES);
    if (!f || !chip) continue;
    const fw = f.sw * k, fh = f.sh * k;
    lifts.set(id, fh + 2);
    const ax = ox + (s.gx - s.gy) * 32 * z;
    const ay = oy + ((s.gx + s.gy) * 16 + townhallLabelTop(id)) * z - 2;
    const gw = fw + 3 + chip.w;
    if (ax + gw < 0 || ax - gw > width || ay < 0 || ay - fh > height) continue;
    const x = Math.round(ax - gw / 2), y = Math.round(ay - fh);
    out.push({ id, f, x, y, w: fw, h: fh, chip, cx: x + fw + 3, cy: Math.round(y + fh * 0.32 - chip.h / 2) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// วาดแบบ Canvas2D (scene.js) — Pixi ใช้รายการเดียวกันใน WarLayer.js
// ---------------------------------------------------------------------------

/** ชิ้นในโลก (ctx อยู่ในพิกัดโลกแล้ว) */
export function drawWarSprites(ctx, items) {
  if (!items.length) return;
  ctx.save();
  for (const it of items) {
    ctx.globalAlpha = it.alpha ?? 1;
    drawSprite(ctx, it.f, it.x, it.y);
  }
  ctx.restore();
}

/** หลอดซ่อม 24×4 หน่วยโลก ขอบเข้ม (ctx อยู่ในพิกัดโลก) */
export const REPAIR_BAR = { w: 24, h: 4, back: '#2a1a10', empty: '#4f4a48', fill: '#f4c02f' };
export function drawRepairBars(ctx, bars) {
  const B = REPAIR_BAR;
  for (const b of bars) {
    ctx.fillStyle = B.back;
    ctx.fillRect(b.x - B.w / 2 - 2, b.y - 2, B.w + 4, B.h + 4);
    ctx.fillStyle = B.empty;
    ctx.fillRect(b.x - B.w / 2, b.y, B.w, B.h);
    ctx.fillStyle = B.fill;
    ctx.fillRect(b.x - B.w / 2, b.y, snap2(B.w * b.p), B.h);
  }
}

// พลุย้อมสี: ชิ้นขาว/ครีม × สี (multiply) เก็บเป็น canvas ต่อ (ชิ้น, สี)
const tinted = new WeakMap();
function tintedFrame(f, color) {
  let byImage = tinted.get(f.image);
  if (!byImage) tinted.set(f.image, (byImage = new Map()));
  const key = `${f.name}|${color}`;
  let c = byImage.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = f.sw;
  c.height = f.sh;
  const ctx = c.getContext('2d');
  ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, 0, 0, f.sw, f.sh);
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, f.sw, f.sh);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, 0, 0, f.sw, f.sh);
  byImage.set(key, c);
  return c;
}

/** พลุ (ctx อยู่ในพิกัดโลก) */
export function drawFireworks(ctx, items) {
  if (!items.length || typeof document === 'undefined') return;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  for (const it of items) {
    const f = it.f;
    ctx.globalAlpha = it.alpha ?? 1;
    ctx.drawImage(tintedFrame(f, it.color), it.x + f.left, it.y + f.top, f.width, f.height);
  }
  ctx.restore();
}

/** ธง + ป้ายนับถอยหลัง (ctx พิกัดจอ) */
export function drawWarMarkers(ctx, placed) {
  if (!placed.length) return;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  for (const p of placed) {
    const f = p.f;
    ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, p.x, p.y, p.w, p.h);
  }
  ctx.imageSmoothingEnabled = true;
  for (const p of placed) ctx.drawImage(p.chip.canvas, p.cx, p.cy, p.chip.w, p.chip.h);
  ctx.restore();
}
