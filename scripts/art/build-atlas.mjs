#!/usr/bin/env node
// ผู้ดูแล: ผู้ช่วย4 — แปลงภาพวาด (พื้นเขียว chroma key) เป็น atlas ให้ตัววาดเกม (game/render/assets.js)
//
//   node scripts/art/build-atlas.mjs <config.json> [--out <dir>] [--src <dir>]
//
// config.json (path ในไฟล์อิงจากโฟลเดอร์ของ config):
// {
//   "scale": 3,                      // px ในภาพ atlas ต่อ 1 หน่วยโลก (ช่อง = 64×32 หน่วยโลก) → คมถึงซูม ~3
//   "out": "../../public/assets/sprites",
//   "srcDir": "source",              // โฟลเดอร์ภาพต้นฉบับ (อิงจาก config, --src แทนได้)
//   "key": "#00ff00",                // สีพื้นที่ตัดออก (ไม่ใส่ = วัดจากขอบภาพ)
//   "format": "webp", "quality": 92, // ไฟล์ atlas: webp (ค่าเริ่มต้น เล็กกว่า png ~4 เท่า) หรือ png
// ภาพตรวจ atlas.debug.png เขียนไว้ข้าง config (ไม่ลง public/)
//   "sprites": [
//     { "name": "building.hut", "src": "houses.png", "pick": 0, "kind": "tile", "fit": 0.96 },
//     { "name": "building.townhall", "src": "townhall.png", "kind": "tile" },
//     { "name": "monster.slime_blue", "src": "slime.png", "kind": "actor", "height": 18 }
//   ]
// }
//
// kind
//   "tile"  (ค่าเริ่มต้น) วัตถุที่ตั้งบนแท่นข้าวหลามตัด (อาคาร ทรัพยากรบางชนิด): หาฐานข้าวหลามตัดจากภาพ
//           (มุมซ้าย/ขวาสุด + มุมล่างสุดของครึ่งล่าง) → anchor = กลางฐาน = กลางช่อง (x, y+16) ในเกม
//           ย่อให้ฐานกว้าง = ความกว้างช่อง × fit (ค่าเริ่มต้น 0.92) | fitMode "inside" = ให้ฐานอยู่ในข้าวหลามตัดทั้งกว้างและสูง
//           (ความสูงฐานวัดจากจุดล่างสุด ซึ่งรวมความหนาแท่น/เงา จึงใช้ความกว้างเป็นหลัก)
//           หรือ "worldWidth" = ความกว้างฐานในหน่วยโลก (เช่น วงน้ำของแหล่งปลา)
//   "actor" วัตถุไม่มีแท่น (มอนสเตอร์ ดรอป ต้นไม้ หิน): anchor = กลางขอบล่างของเนื้อภาพทึบ (ไม่นับเงาโปร่ง) = จุดแตะพื้น
//           ขนาดจาก "width" หรือ "height" (หน่วยโลก ของเนื้อภาพทึบ) หรือ "worldPerPx" (สเกลตายตัว: หน่วยโลกต่อ px ต้นฉบับ
//           ใช้กับชุดภาพที่วาดสเกลเดียวกัน เช่น ตัวละคร หมวกสูงจะไม่ทำให้ตัวเล็กลง)
// door   "L" (ค่าเริ่มต้นของ building.*) ประตูผนังหน้าซ้าย → อาคารประตูผนังขวาใช้ภาพกลับซ้ายขวา | "R" | "none" ไม่กลับภาพ
//   ระบุเองได้: "anchor": [x, y] (px ในภาพต้นฉบับหลัง pick) และ "worldWidth"
// stripShadow  (actor) ลบเงาโปร่งที่ฐานในภาพ (ตัววาดวาดเงาเองให้ขยับตามท่ากระโดด/ลอยได้)
// scaleLike  ชื่อชิ้นอ้างอิง: ใช้สเกลเดียวกันแต่หาจุดยึดเอง (ท่าต่างๆ ของตัวละครที่วางคนละตำแหน่งในแผ่น)
// char   แผ่นตัวละคร 1 ตัว 6 ท่าเรียงซ้าย→ขวา: { "char": "char.farmer.m", "src": "...", "width": 20 } ขยายเป็น
//        <char>.front.idle/.walkA/.walkB (หน้า หันขวา) + <char>.back.idle/.walkA/.walkB (หลัง หันซ้าย) ทุกท่าสเกลเดียวกับ front.idle
// anchorMode "body" (actor) จุดยึดแนวนอน = กลางมวลของหัว+ลำตัว (55% บน) แนวตั้ง = เท้า — ตัวละครท่าเดินไม่ส่ายตามเท้าที่ก้าว
// anchorMode "ring" (actor) จุดยึด = กลางวงน้ำ/วงแหวนล่างสุด (จุดซ้ายสุด-ขวาสุดของ 40% ล่าง) — แหล่งปลา
// darkenKeyed  พิกเซลขอบที่ถูกตัดพื้นบางส่วนแล้วยังอมเขียว (เงาเขียวเข้มในภาพ) → เงาน้ำเข้มโปร่ง
// optional  ไม่มีไฟล์ต้นฉบับ = ข้ามชิ้นนั้น (เตือน) แทนที่จะหยุด — ใช้กับชุดภาพที่ทยอยมา
// like   ชื่อชิ้นอ้างอิง (ต้องอยู่ก่อนใน config): ใช้สเกลและจุดยึดเดียวกัน (พิกัดในแผ่นต้นฉบับ) — สำหรับเฟรมแอนิเมชัน
//        เช่น monster.slime_blue.f2 จากแผ่น M2 ที่วางตำแหน่งตรงกับ M1 ภาพสลับเฟรมแล้วไม่ขยับ/ไม่เปลี่ยนขนาด
// pick   ภาพหลายชิ้นในแผ่นเดียว: แยกตามแถบพื้นว่าง (ซ้าย→ขวา แล้วบน→ล่าง) เลือกชิ้นที่ n (เริ่ม 0)
// crop   [x, y, w, h] ตัดก่อน (px ต้นฉบับ)
//
// ขั้นตอนต่อภาพ: ตัดพื้นเขียว (เฉพาะส่วนที่ต่อกับขอบภาพ สีเขียวในภาพเช่นใบไม้ไม่หาย) → แยกสีขอบที่ปนเขียวออก
// (unmix) + ลดเขียวที่เลอะขอบ (despill) → trim → หา anchor → ย่อด้วย lanczos3 → แพ็ก atlas.png + atlas.json
// + atlas.debug.png (กรอบและจุด anchor) สำหรับตรวจด้วยตา
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const ALPHA_SOLID = 128;
const PAD = 2;
const MAX_ATLAS = 4096;
const TILE_W = 64;
const TILE_H = 32;

function parseArgs(argv) {
  const args = { config: null, out: null, src: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--out') args.out = argv[++i];
    else if (argv[i] === '--src') args.src = argv[++i];
    else if (!args.config) args.config = argv[i];
  }
  if (!args.config) {
    console.error('usage: node scripts/art/build-atlas.mjs <config.json> [--out <dir>]');
    process.exit(2);
  }
  return args;
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

async function loadRgba(file, crop) {
  let img = sharp(file).ensureAlpha();
  if (crop) img = img.extract({ left: crop[0], top: crop[1], width: crop[2], height: crop[3] });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w: info.width, h: info.height };
}

// สีพื้น = ค่ากลางของพิกเซลขอบภาพ
function measureKey(img) {
  const { data, w, h } = img;
  const rs = [], gs = [], bs = [];
  const take = (x, y) => { const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); };
  for (let x = 0; x < w; x += 3) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += 3) { take(0, y); take(w - 1, y); }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

/**
 * ตัดพื้นสี key: บริเวณที่ต่อถึงขอบภาพ + ช่องพื้นที่ถูกล้อมไว้ในภาพ (เริ่มจากพิกเซลที่เกือบเป็นสี key เป๊ะ dist < seed)
 * ไล่ต่อผ่านพิกเซลที่ใกล้สีพื้น (dist < outer) | unmix ขอบ + despill (แก้ img.data ในที่)
 * สีเขียวของตัวภาพ (ใบไม้ หลังคาเขียว) ห่างจากสี key มาก จึงไม่ถูกตัด
 */
function chromaKey(img, key, { inner = 28, outer = 110, seed = 40, despillBand = 2 } = {}) {
  const { data, w, h } = img;
  const n = w * h;
  const dist = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    const dr = data[i] - key[0], dg = data[i + 1] - key[1], db = data[i + 2] - key[2];
    dist[p] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  // flood fill จากขอบผ่านพิกเซลที่ใกล้สีพื้น (dist < outer)
  const bg = new Uint8Array(n);
  const stack = [];
  const push = (p) => { if (!bg[p] && dist[p] < outer) { bg[p] = 1; stack.push(p); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let p = 0; p < n; p++) if (dist[p] < seed) push(p);
  while (stack.length) {
    const p = stack.pop();
    const x = p % w, y = (p / w) | 0;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (y > 0) push(p - w);
    if (y < h - 1) push(p + w);
  }
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (!bg[p]) continue;
    const a = Math.min(1, Math.max(0, (dist[p] - inner) / (outer - inner)));
    if (a <= 0) { data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0; continue; }
    // c = a·fg + (1−a)·key → fg
    for (let c = 0; c < 3; c++) data[i + c] = (data[i + c] - (1 - a) * key[c]) / a;
    data[i + 3] = Math.round(a * 255);
  }
  // despill: แถบใกล้ขอบ (ห่างจากพื้นที่ถูกตัดไม่เกิน despillBand px) ลดสีเขียวที่เกินแดง/น้ำเงิน
  const near = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (!bg[p]) continue;
    const x = p % w, y = (p / w) | 0;
    for (let dy = -despillBand; dy <= despillBand; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      for (let dx = -despillBand; dx <= despillBand; dx++) {
        const xx = x + dx;
        if (xx >= 0 && xx < w) near[yy * w + xx] = 1;
      }
    }
  }
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (!near[p] || data[i + 3] === 0) continue;
    const lim = Math.max(data[i], data[i + 2]);
    if (data[i + 1] > lim) data[i + 1] = lim + (data[i + 1] - lim) * 0.2;
  }
}

/** แยกชิ้นตามแถบว่าง: คอลัมน์ว่างคั่น (≥ gap px) แล้วแถวว่างในแต่ละคอลัมน์ → [{x, y, w, h}] */
function splitPieces(img, gap = 6) {
  const { data, w, h } = img;
  const solidCol = (x, y0, y1) => { for (let y = y0; y < y1; y++) if (data[(y * w + x) * 4 + 3] > ALPHA_SOLID / 4) return true; return false; };
  const solidRow = (y, x0, x1) => { for (let x = x0; x < x1; x++) if (data[(y * w + x) * 4 + 3] > ALPHA_SOLID / 4) return true; return false; };
  const runs = (count, solid) => {
    const out = [];
    let start = -1, empty = 0;
    for (let i = 0; i < count; i++) {
      if (solid(i)) { if (start < 0) start = i; empty = 0; }
      else if (start >= 0 && ++empty >= gap) { out.push([start, i - empty + 1]); start = -1; empty = 0; }
    }
    if (start >= 0) out.push([start, count - empty]);
    return out;
  };
  const pieces = [];
  for (const [x0, x1] of runs(w, (x) => solidCol(x, 0, h))) {
    for (const [y0, y1] of runs(h, (y) => solidRow(y, x0, x1))) pieces.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return pieces;
}

function cropRgba(img, r) {
  const out = new Uint8ClampedArray(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const s = ((r.y + y) * img.w + r.x) * 4;
    out.set(img.data.subarray(s, s + r.w * 4), y * r.w * 4);
  }
  return { data: out, w: r.w, h: r.h };
}

function trimRect(img) {
  const { data, w, h } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** ฐานข้าวหลามตัด: มุมซ้าย/ขวาสุดและมุมล่างสุดของครึ่งล่าง → { cx, cy, baseW, baseH } (px) */
function findDiamondBase(img) {
  const { data, w, h } = img;
  const solid = (x, y) => data[(y * w + x) * 4 + 3] > ALPHA_SOLID;
  const yStart = Math.floor(h * 0.45);
  let lx = w, rx = -1;
  for (let y = yStart; y < h; y++) {
    for (let x = 0; x < w; x++) if (solid(x, y)) { if (x < lx) lx = x; break; }
    for (let x = w - 1; x >= 0; x--) if (solid(x, y)) { if (x > rx) rx = x; break; }
  }
  // มุมซ้าย/ขวาของ "ผิวบน" ของแท่น = จุดบนสุดของคอลัมน์ริม (ใต้นั้นเป็นความหนาของแท่น/เงา)
  const topY = (x0, x1) => { let best = Infinity; for (let x = x0; x <= x1; x++) for (let y = yStart; y < h; y++) if (solid(x, y)) { if (y < best) best = y; break; } return best; };
  const ly = topY(lx, lx + 2), ry = topY(rx - 2, rx);
  let by = -1;
  for (let y = h - 1; y >= yStart && by < 0; y--) for (let x = 0; x < w; x++) if (solid(x, y)) { by = y; break; }
  const cx = (lx + rx + 1) / 2;
  const cy = (ly + ry) / 2;
  return { cx, cy, baseW: rx - lx + 1, baseH: 2 * (by + 1 - cy), lx, rx, by };
}

/** เนื้อภาพทึบ (alpha > ทึบ ไม่นับเงาโปร่ง): กรอบ + จุดแตะพื้น (กลางแถวล่างสุด) */
function solidFoot(img) {
  const { data, w, h } = img;
  let x0 = w, x1 = -1, y0 = h, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 200) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const band = Math.max(2, Math.round((y1 - y0 + 1) * 0.06));
  let sx = 0, c = 0;
  for (let y = y1 - band; y <= y1; y++) for (let x = x0; x <= x1; x++) if (data[(y * w + x) * 4 + 3] > 200) { sx += x; c++; }
  return { x0, x1, y0, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, fx: c ? sx / c + 0.5 : (x0 + x1 + 1) / 2, fy: y1 + 1 - (y1 - y0 + 1) * 0.03 };
}

/** เงาเขียวเข้มที่เหลือจากการตัดพื้น → สีน้ำเข้มโปร่งแสง (ไม่อมเขียว) */
function darkenGreenish(img) {
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0 || a > 240) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (g > r + 25 && g > b + 25) { data[i] = 10; data[i + 1] = 40; data[i + 2] = 62; data[i + 3] = Math.round(a * 0.75); }
  }
}

/** กลางวงแหวนล่างสุด: จุดซ้ายสุด/ขวาสุดของเนื้อภาพใน 40% ล่าง (แกนนอนของวงรีผ่านจุดทั้งสอง) */
function ringCenter(img) {
  const { data, w, h } = img;
  const y0 = Math.floor(h * 0.6);
  let lx = w, rx = -1;
  for (let y = y0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 128) { if (x < lx) lx = x; if (x > rx) rx = x; }
  if (rx < 0) return null;
  const meanY = (xa, xb) => { let s = 0, c = 0; for (let y = y0; y < h; y++) for (let x = xa; x <= xb; x++) if (data[(y * w + x) * 4 + 3] > 128) { s += y; c++; } return c ? s / c : h - 1; };
  return { x: (lx + rx + 1) / 2, y: (meanY(lx, lx + 2) + meanY(rx - 2, rx)) / 2 + 0.5, w: rx - lx + 1 };
}

/** ลบเงาโปร่งใต้ตัว: แถบล่าง 15% ของเนื้อภาพทึบลงไป พิกเซลที่ไม่ทึบเต็ม (เงา/ขอบที่ผสมพื้น) ออกให้หมด */
function stripBaseShadow(img) {
  const s = solidFoot(img);
  if (!s) return;
  const band = s.y1 - Math.round(s.h * 0.15);
  const { data, w, h } = img;
  for (let y = Math.max(0, band); y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      if (y > s.y1 || data[i] < 235) data[i] = 0;
    }
  }
}

async function processSprite(spec, baseDir, cfg, done = new Map()) {
  const file = path.resolve(baseDir, spec.src);
  const img = await loadRgba(file, spec.crop);
  const key = hexToRgb(spec.key || cfg.key) || measureKey(img);
  chromaKey(img, key, spec.keying || cfg.keying);
  if (spec.darkenKeyed) darkenGreenish(img);
  let piece = img;
  let origin = { x: 0, y: 0 }; // มุมซ้ายบนของชิ้นในแผ่นต้นฉบับ
  if (spec.pick !== undefined) {
    const pieces = splitPieces(img);
    const r = pieces[spec.pick];
    if (!r) throw new Error(`${spec.name}: pick ${spec.pick} not found (${pieces.length} pieces in ${spec.src})`);
    piece = cropRgba(img, r);
    origin = { x: r.x, y: r.y };
  }
  if (spec.stripShadow) stripBaseShadow(piece);
  const t = trimRect(piece);
  if (!t) throw new Error(`${spec.name}: image is empty after keying`);
  piece = cropRgba(piece, t);
  const kind = spec.kind || 'tile';
  const S = spec.scale || cfg.scale || 3;
  origin = { x: origin.x + t.x, y: origin.y + t.y };
  let ax, ay, worldPerPx, info = {};
  const ref = spec.like ? done.get(spec.like) : null;
  const scaleRef = spec.scaleLike ? done.get(spec.scaleLike) : null;
  if (spec.scaleLike && !scaleRef) throw new Error(`${spec.name}: scaleLike "${spec.scaleLike}" must come earlier in the config`);
  if (spec.like && !ref) throw new Error(`${spec.name}: like "${spec.like}" must come earlier in the config`);
  if (ref) {
    worldPerPx = ref.worldPerPx;
    ax = ref.sheetAx - origin.x; ay = ref.sheetAy - origin.y;
    info = { like: spec.like };
  } else if (spec.anchor) {
    ax = spec.anchor[0] - t.x; ay = spec.anchor[1] - t.y;
    worldPerPx = (spec.worldWidth || TILE_W) / piece.w;
  } else if (kind === 'tile') {
    const d = findDiamondBase(piece);
    const fit = spec.fit ?? 0.92;
    const byW = (TILE_W * fit) / d.baseW;
    const byH = (TILE_H * fit) / d.baseH;
    worldPerPx = spec.worldWidth ? spec.worldWidth / d.baseW : spec.fitMode === 'inside' ? Math.min(byW, byH) : byW;
    ax = d.cx; ay = d.cy;
    info = { baseW: d.baseW, baseH: Math.round(d.baseH), ratio: +(d.baseW / d.baseH).toFixed(2), worldBaseW: +(d.baseW * worldPerPx).toFixed(1) };
  } else {
    const s = solidFoot(piece) || { w: piece.w, h: piece.h, fx: piece.w / 2, fy: piece.h };
    worldPerPx = scaleRef ? scaleRef.worldPerPx : spec.worldPerPx ? spec.worldPerPx : spec.height ? spec.height / s.h : (spec.width || 24) / s.w;
    ax = s.fx; ay = s.fy;
    info = { solidW: s.w, solidH: s.h };
    if (spec.anchorMode === 'body') {
      const f = solidFoot(piece);
      if (f) {
        const yb = f.y0 + Math.round(f.h * 0.55);
        let sx = 0, c = 0;
        for (let y = f.y0; y < yb; y++) for (let x = f.x0; x <= f.x1; x++) if (piece.data[(y * piece.w + x) * 4 + 3] > 200) { sx += x; c++; }
        if (c) ax = sx / c + 0.5;
      }
    }
    if (spec.anchorMode === 'ring') {
      const r = ringCenter(piece);
      if (r) { ax = r.x; ay = r.y; info.ringW = +(r.w * worldPerPx).toFixed(1); }
    }
  }
  const k = worldPerPx * S; // ต้นฉบับ px → atlas px
  const outW = Math.max(1, Math.round(piece.w * k));
  const outH = Math.max(1, Math.round(piece.h * k));
  const resized = await sharp(Buffer.from(piece.data.buffer, piece.data.byteOffset, piece.data.length), { raw: { width: piece.w, height: piece.h, channels: 4 } })
    .resize(outW, outH, { kernel: 'lanczos3', fit: 'fill' })
    .raw()
    .toBuffer();
  const door = spec.door === 'none' ? null : spec.door;
  done.set(spec.name, { worldPerPx, sheetAx: origin.x + ax, sheetAy: origin.y + ay });
  return {
    name: spec.name, w: outW, h: outH, buf: resized, door,
    ax: +(ax * (outW / piece.w)).toFixed(2), ay: +(ay * (outH / piece.h)).toFixed(2),
    info: { src: spec.src, pick: spec.pick, kind, worldW: +(outW / S).toFixed(1), worldH: +(outH / S).toFixed(1), ...info },
  };
}

// แพ็กแบบชั้น (shelf) เรียงตามความสูง ขนาด atlas เป็นกำลังสอง (mipmap ได้ทุกเครื่อง)
function pack(frames) {
  const sorted = [...frames].sort((a, b) => b.h - a.h || b.w - a.w);
  const area = sorted.reduce((s, f) => s + (f.w + PAD * 2) * (f.h + PAD * 2), 0);
  const maxW = Math.max(...sorted.map((f) => f.w + PAD * 2));
  let W = 64;
  while (W < Math.max(maxW, Math.sqrt(area) * 1.15)) W *= 2;
  if (W > MAX_ATLAS) throw new Error(`atlas too large (${W})`);
  let x = 0, y = 0, rowH = 0;
  for (const f of sorted) {
    const fw = f.w + PAD * 2, fh = f.h + PAD * 2;
    if (x + fw > W) { x = 0; y += rowH; rowH = 0; }
    f.x = x + PAD; f.y = y + PAD;
    x += fw; rowH = Math.max(rowH, fh);
  }
  let H = 64;
  while (H < y + rowH) H *= 2;
  if (H > MAX_ATLAS) throw new Error(`atlas too large (${W}x${H})`);
  return { W, H };
}

async function main() {
  const args = parseArgs(process.argv);
  const cfgPath = path.resolve(args.config);
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  const cfgDir = path.dirname(cfgPath);
  const baseDir = args.src ? path.resolve(args.src) : path.resolve(cfgDir, cfg.srcDir || '.');
  const outDir = path.resolve(args.out ? process.cwd() : cfgDir, args.out || cfg.out || '.');
  const S = cfg.scale || 3;
  const frames = [];
  const done = new Map();
  // ขยายแผ่นตัวละคร (char) เป็น 6 ท่า
  const POSES = [['front', 'idle'], ['front', 'walkA'], ['front', 'walkB'], ['back', 'idle'], ['back', 'walkA'], ['back', 'walkB']];
  const specs = [];
  for (const spec of cfg.sprites || []) {
    if (!spec.char) { specs.push(spec); continue; }
    const { char, ...rest } = spec;
    POSES.forEach(([side, pose], i) => {
      const name = `${char}.${side}.${pose}`;
      specs.push(i === 0
        ? { anchorMode: 'body', ...rest, name, kind: 'actor', pick: i, stripShadow: rest.stripShadow ?? true }
        : { anchorMode: 'body', ...rest, name, kind: 'actor', pick: i, stripShadow: rest.stripShadow ?? true, scaleLike: `${char}.front.idle`, width: undefined, height: undefined, worldPerPx: undefined });
    });
  }
  for (const spec of specs) {
    if (spec.optional && !fs.existsSync(path.resolve(baseDir, spec.src))) {
      console.warn(`  (skip) ${spec.name}: ไม่มีไฟล์ ${spec.src}`);
      continue;
    }
    const f = await processSprite(spec, baseDir, cfg, done);
    frames.push(f);
    console.log(`  ${f.name.padEnd(28)} ${String(f.w).padStart(4)}×${String(f.h).padEnd(4)} anchor (${f.ax}, ${f.ay}) ${JSON.stringify(f.info)}`);
  }
  if (frames.length === 0) throw new Error('no sprites in config');
  const { W, H } = pack(frames);
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(frames.map((f) => ({ input: f.buf, raw: { width: f.w, height: f.h, channels: 4 }, left: f.x, top: f.y })))
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.mkdirSync(outDir, { recursive: true });
  const format = cfg.format === 'png' ? 'png' : 'webp';
  const out = format === 'png' ? png : await sharp(png).webp({ quality: cfg.quality || 92, alphaQuality: 100, smartSubsample: true, effort: 5 }).toBuffer();
  const hash = createHash('sha1').update(out).digest('hex').slice(0, 10);
  for (const old of ['atlas.png', 'atlas.webp']) if (old !== `atlas.${format}`) fs.rmSync(path.join(outDir, old), { force: true });
  fs.writeFileSync(path.join(outDir, `atlas.${format}`), out);
  const manifest = {
    version: 1,
    image: `atlas.${format}?v=${hash}`,
    scale: S,
    size: [W, H],
    frames: Object.fromEntries(frames.map((f) => [f.name, { x: f.x, y: f.y, w: f.w, h: f.h, ax: f.ax, ay: f.ay, ...(f.door !== undefined ? { door: f.door } : {}) }])),
  };
  fs.writeFileSync(path.join(outDir, 'atlas.json'), JSON.stringify(manifest, null, 2));
  // ภาพตรวจ: กรอบแต่ละชิ้น + จุด anchor
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${frames.map((f) => `<rect x="${f.x - 0.5}" y="${f.y - 0.5}" width="${f.w + 1}" height="${f.h + 1}" fill="none" stroke="#ff00ff" stroke-width="1"/><path d="M${f.x + f.ax - 6} ${f.y + f.ay}h12M${f.x + f.ax} ${f.y + f.ay - 6}v12" stroke="#ff0000" stroke-width="2"/>`).join('')}</svg>`;
  await sharp({ create: { width: W, height: H, channels: 4, background: { r: 40, g: 44, b: 52, alpha: 1 } } })
    .composite([{ input: png }, { input: Buffer.from(svg) }])
    .png()
    .toFile(path.join(cfgDir, 'atlas.debug.png'));
  console.log(`atlas ${W}x${H} ${format} ${(out.length / 1024).toFixed(0)}KB, ${frames.length} sprites, scale ${S} → ${outDir}`);
}

main().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
