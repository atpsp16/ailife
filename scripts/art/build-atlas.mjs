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
//   "pixel": true, "palette": 64,    // โหมดพิกเซลอาร์ต (docs/ENGINE.md §20): ภาพ "พิกเซลปลอม" จาก Codex → กริดพิกเซลจริง
//                                    // scale = พิกเซลศิลป์ต่อหน่วยโลก (0.5: 1 ช่อง = 32×16 พิกเซลศิลป์)
//                                    // ย่อแบบเลือกสีที่พบบ่อยสุดในบล็อก (ไม่ใช่ lanczos) alpha ขาด 0/255 จุดยึดเต็มพิกเซล
//                                    // จำกัดจานสีร่วมทั้ง atlas (median cut) | ไฟล์ PNG ไม่บีบอัดเสีย | manifest.pixel = true
//   "palette": "palette.json",       // หรือจานสีกลางตายตัว (ไฟล์ JSON รายการ "#rrggbb" อิงจาก config / srcDir) → snap ทุกพิกเซลเข้าจานนี้
//   "block": 8,                      // โหมดพิกเซลแบบกริดจริง: ขนาดบล็อกโดยประมาณ (px ต้นฉบับต่อพิกเซลศิลป์) แล้วจัดเส้นแบ่งบล็อก
//                                    // ให้ตรงขอบสีในภาพ (บล็อกไม่เท่ากันได้) — ขนาดบล็อกจริงต่อชิ้น: actor จาก width/height (หน่วยโลก)
//                                    // tile จากฐานข้าวหลามตัด = 32 พิกเซลศิลป์ × fit (ค่าเริ่มต้น 1) | scaleLike/like ใช้บล็อกของชิ้นอ้างอิง
//                                    // ไม่มีขนาดเลย = ใช้ block (ภาพ Codex มักไม่ตรงสเปก ควรใส่ขนาด)
// ภาพตรวจ <ชื่อ config>.debug.png เขียนไว้ข้าง config (ไม่ลง public/) เช่น atlas.debug.png, pixel.debug.png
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
// mask   "tile" (โหมด block) ช่องพื้น: ข้าวหลามตัดในภาพ → ช่องมาตรฐาน 32×16 + ด้านข้าง 4 พอดี (ต่อกันไร้รอย ไม่มีรู)
// "edges": { "biomes": [ต่ำ → สูง], "variants": 2, "foam": ["#e2fffa", "#a8f0e4"] }  (ระดับ config, โหมด block)
//        สร้างชิ้นขอบเขตหยักจาก tile.<เขต>.v1[.winter]: edge.<เขต>.<ด้าน>.<k>[.winter] = ลายของเขตนั้นเฉพาะแถบหยัก
//        กว้าง ~1–4 พิกเซลตามขอบด้านนั้นของช่อง (ด้าน: 1 บนขวา, 2 บนซ้าย, 4 ล่างขวา, 8 ล่างซ้าย แบบ game/render/shore.js)
//        ตัววาดวาดทับช่องที่ติดเขตลำดับสูงกว่า (ลำดับเขียนลง manifest.edgeOrder) | foam.<ด้าน>.<k> = ฟองพิกเซลบนผิวน้ำ
//        ห่างขอบ 2 พิกเซล (ผิวน้ำต่ำกว่าบก 2 พิกเซล) สีจาก "foam"
// mix    (กับ mask "tile") ["#rrggbb", 0.3] ผสมสีทั้งช่องเข้าหาสีนี้ (เช่น โทนเย็นหน้าหนาว) ก่อน snap จานสี
// snow   (กับ mask "tile") ความหนาแน่น 0–1 ของหย่อมหิมะ 1–3 พิกเซลบนหน้าบน (สุ่มคงที่ตามชื่อชิ้น) สี "snowColor" (#ffffff)
// heal   (กับ mask "tile") ค่าเริ่มต้นเปิด: ขอบหน้าบน 1 พิกเซลใช้สีด้านใน (ไม่มีเส้นประตามรอยต่อช่อง) | false = ปิด
// unify  (กับ mask "tile") ชื่อช่องอ้างอิง เช่น "tile.oasis.v1": เลื่อนสีหน้าบน/ด้านซ้าย/ด้านขวาให้สีพื้นหลักตรงกับช่องอ้างอิง
//        (ลายในเนื้อคงเดิม) — แบบต่างๆ ของเขตเดียวกันวางสลับกันแล้วไม่เป็นหย่อมสี
// poses  8 (กับ char): แผ่นตัวละคร 8 ท่า = front idle/walkA/walkB/workA + back idle/walkA/walkB/workA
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

/**
 * พิกเซลปลอม → กริดพิกเซลจริงขนาด outW×outH: แต่ละพิกเซลศิลป์ = บล็อกในภาพต้นฉบับ
 * - ทึบ/โปร่ง: ตามสัดส่วนพิกเซลทึบในบล็อก (≥ 50% = ทึบเต็ม) → alpha 0/255 เท่านั้น
 * - สี: สีที่พบบ่อยสุดในบริเวณกลางบล็อก (ตัดขอบบล็อกที่เบลอ) เฉลี่ยเฉพาะกลุ่มสีนั้น — เส้นขอบดำไม่ถูกเกลี่ยกับพื้น
 */
function pixelize(piece, outW, outH) {
  const xs = Array.from({ length: outW + 1 }, (_, i) => (i * piece.w) / outW);
  const ys = Array.from({ length: outH + 1 }, (_, i) => (i * piece.h) / outH);
  return pixelizeCuts(piece, xs, ys);
}

/** เหมือน pixelize แต่ขอบบล็อกกำหนดเอง (xs/ys = ตำแหน่งตัด px ต้นฉบับ ไม่ต้องเท่ากัน ออกนอกภาพได้) */
function pixelizeCuts(piece, xs, ys) {
  const { data, w, h } = piece;
  const outW = xs.length - 1, outH = ys.length - 1;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const bins = new Map();
  for (let oy = 0; oy < outH; oy++) {
    for (let ox = 0; ox < outW; ox++) {
      const x0 = xs[ox], x1 = xs[ox + 1], y0 = ys[oy], y1 = ys[oy + 1];
      const bx = x1 - x0, by = y1 - y0;
      // ทึบ/โปร่ง: ทั้งบล็อก
      let opaque = 0, total = 0;
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        total++;
        if (data[(y * w + x) * 4 + 3] >= 128) opaque++;
      }
      if (!total || opaque * 2 < total) continue;
      // สี: กลางบล็อก 60%
      bins.clear();
      const cx0 = Math.floor(x0 + bx * 0.2), cx1 = Math.max(cx0 + 1, Math.ceil(x1 - bx * 0.2));
      const cy0 = Math.floor(y0 + by * 0.2), cy1 = Math.max(cy0 + 1, Math.ceil(y1 - by * 0.2));
      let bestKey = -1, bestN = 0;
      for (let y = cy0; y < cy1; y++) for (let x = cx0; x < cx1; x++) {
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = (y * w + x) * 4;
        if (data[i + 3] < 128) continue;
        const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
        let b = bins.get(k);
        if (!b) { b = [0, 0, 0, 0]; bins.set(k, b); }
        b[0] += data[i]; b[1] += data[i + 1]; b[2] += data[i + 2]; b[3]++;
        if (b[3] > bestN) { bestN = b[3]; bestKey = k; }
      }
      const o = (oy * outW + ox) * 4;
      if (bestKey < 0) {
        // กลางบล็อกโปร่ง (เส้นบางที่ขอบบล็อก): ใช้ค่าเฉลี่ยพิกเซลทึบทั้งบล็อก
        let r = 0, g = 0, b = 0, n = 0;
        for (let y = Math.floor(y0); y < Math.ceil(y1); y++) for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = (y * w + x) * 4;
          if (data[i + 3] >= 128) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
        }
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
      } else {
        const b = bins.get(bestKey);
        out[o] = b[0] / b[3]; out[o + 1] = b[1] / b[3]; out[o + 2] = b[2] / b[3]; out[o + 3] = 255;
      }
    }
  }
  return { data: out, w: outW, h: outH };
}

/**
 * ลดจุดรก: พิกเซลทึบที่สีต่างจากเพื่อนบ้านทั้ง 4 ทิศ (และไม่ใช่เส้นขอบเข้ม) → ใช้สีที่พบบ่อยสุดในเพื่อนบ้าน
 * (ภาพย่อจากพิกเซลปลอมมักมีจุดเดี่ยวจากลายอิฐ/หน้าต่างเล็ก ทำให้อ่านรูปยาก)
 */
function despeckle(img) {
  const { data, w, h } = img;
  const src = new Uint8ClampedArray(data);
  const near = (i, j) => Math.abs(src[i] - src[j]) + Math.abs(src[i + 1] - src[j + 1]) + Math.abs(src[i + 2] - src[j + 2]) < 36;
  let changed = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      if (src[i + 3] !== 255) continue;
      if (src[i] + src[i + 1] + src[i + 2] < 150) continue; // เส้นขอบเข้ม: เก็บไว้
      const nb = [i - 4, i + 4, i - w * 4, i + w * 4].filter((j) => src[j + 3] === 255);
      if (nb.length < 4 || nb.some((j) => near(i, j))) continue;
      // เพื่อนบ้านที่เหมือนกันมากที่สุด
      let best = nb[0], bestN = 0;
      for (const j of nb) { const n = nb.filter((k) => near(j, k)).length; if (n > bestN) { bestN = n; best = j; } }
      if (bestN < 2) continue;
      data[i] = src[best]; data[i + 1] = src[best + 1]; data[i + 2] = src[best + 2];
      changed++;
    }
  }
  return changed;
}

/** ความแรงขอบสีต่อเส้นตัด (index k = ระหว่าง px k-1 กับ k) ตามแกน x หรือ y */
function edgeProfile(piece, axis) {
  const { data, w, h } = piece;
  const n = axis === 'x' ? w : h;
  const e = new Float64Array(n + 1);
  const step = (i, j) => {
    const ai = data[i + 3] >= 128, aj = data[j + 3] >= 128;
    if (ai !== aj) return 1;
    if (!ai) return 0;
    return Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]) > 48 ? 1 : 0;
  };
  if (axis === 'x') for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) e[x] += step((y * w + x - 1) * 4, (y * w + x) * 4);
  else for (let y = 1; y < h; y++) for (let x = 0; x < w; x++) e[y] += step(((y - 1) * w + x) * 4, (y * w + x) * 4);
  return e;
}

/**
 * เส้นแบ่งบล็อกจริงของภาพพิกเซลปลอม: จำนวนบล็อกตายตัว K = round(n / b) (ขนาดตรงเป้าหมาย)
 * แล้ว dynamic programming วางเส้นตัดให้ตรงขอบสีมากสุด — บล็อกกว้าง 0.6–1.45 เท่าของค่าเฉลี่ย (ลงโทษเมื่อห่างจากค่าเฉลี่ย)
 * บล็อกแรก/สุดท้ายยืดหยุ่นกว่า (ขอบภาพไม่ตรงกริด) | หาไม่ได้ = แบ่งเท่ากัน
 */
function gridCuts(e, n, bWant) {
  const K = Math.max(1, Math.round(n / bWant));
  const b = n / K;
  const uniform = () => Array.from({ length: K + 1 }, (_, i) => (i * n) / K);
  if (K === 1) return uniform();
  const lo = Math.max(1, Math.floor(b * 0.6)), hi = Math.ceil(b * 1.45), endLo = Math.max(1, Math.floor(b * 0.5));
  const peaks = [...e].sort((p, q) => q - p);
  const ref = peaks[Math.max(0, K - 1)] || 1;
  const pen = (5 * ref) / (b * b);
  const NEG = -Infinity;
  let dp = new Float64Array(n + 1).fill(NEG);
  dp[0] = 0;
  const back = [];
  for (let k = 1; k <= K; k++) {
    const nd = new Float64Array(n + 1).fill(NEG);
    const bk = new Int32Array(n + 1).fill(-1);
    const first = k === 1, last = k === K;
    const dLo = first || last ? endLo : lo;
    for (let x = last ? n : 1; x <= n; x++) {
      for (let d = dLo; d <= hi && d <= x; d++) {
        const q = x - d;
        if (dp[q] === NEG) continue;
        const sc = dp[q] + (last ? 0 : e[x]) - pen * (d - b) ** 2 * (first || last ? 0.3 : 1);
        if (sc > nd[x]) { nd[x] = sc; bk[x] = q; }
      }
    }
    dp = nd;
    back.push(bk);
  }
  if (dp[n] === NEG) return uniform();
  const cuts = [n];
  for (let k = K, x = n; k >= 1; k--) { x = back[k - 1][x]; cuts.push(x); }
  return cuts.reverse();
}

/** ตำแหน่ง px ต้นฉบับ → พิกัดพิกเซลศิลป์ (ตามเส้นตัด, ทศนิยม) */
function mapCut(cuts, v) {
  if (v <= cuts[0]) return (v - cuts[0]) / (cuts[1] - cuts[0]);
  for (let i = 0; i < cuts.length - 1; i++) if (v <= cuts[i + 1]) return i + (v - cuts[i]) / (cuts[i + 1] - cuts[i]);
  const n = cuts.length - 1;
  return n + (v - cuts[n]) / (cuts[n] - cuts[n - 1]);
}

/**
 * ช่องพื้นมาตรฐาน 32×20: หน้าบนข้าวหลามตัด 32×16 (แถวกว้าง 2,6,…,30,30,…,2 → วางเหลื่อม (16, 8) ต่อกันพอดีไม่ซ้อนไม่เว้น)
 * + ด้านข้าง 4 แถวใต้ขอบล่าง | คืน Uint8Array 0/1 (1 = อยู่ในช่อง)
 */
const TILE_PX_W = 32, TILE_PX_H = 16, TILE_PX_SIDE = 4;
function tileMask() {
  const W = TILE_PX_W, H = TILE_PX_H + TILE_PX_SIDE;
  const m = new Uint8Array(W * H);
  const bottom = new Int32Array(W).fill(-1);
  for (let y = 0; y < TILE_PX_H; y++) {
    const hw = y < TILE_PX_H / 2 ? 2 * y + 1 : 2 * (TILE_PX_H - 1 - y) + 1;
    for (let x = W / 2 - hw; x < W / 2 + hw; x++) { m[y * W + x] = 1; bottom[x] = Math.max(bottom[x], y); }
  }
  // คอลัมน์ 0 และ 31 ไม่มีหน้าบน (ปลายแหลมของช่องข้างเคียงเติมให้) → ไม่มีด้านข้าง
  for (let x = 0; x < W; x++) if (bottom[x] >= 0) for (let k = 1; k <= TILE_PX_SIDE; k++) m[(bottom[x] + k) * W + x] = 1;
  return { m, W, H };
}

/** ใส่หน้ากากช่องพื้น: นอกช่อง = โปร่ง | ในช่องแต่โปร่ง (ขอบภาพไม่ถึง) = สีของพิกเซลทึบที่ใกล้สุด */
function applyTileMask(img) {
  const { m, W, H } = tileMask();
  const { data } = img;
  const src = new Uint8ClampedArray(data);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    if (!m[y * W + x]) { data[i] = data[i + 1] = data[i + 2] = data[i + 3] = 0; continue; }
    if (src[i + 3] === 255) continue;
    let best = -1, bd = Infinity;
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
      const j = (yy * W + xx) * 4;
      if (src[j + 3] !== 255 || !m[yy * W + xx]) continue;
      const d = (xx - x) ** 2 + (yy - y) ** 2;
      if (d < bd) { bd = d; best = j; }
    }
    if (best >= 0) { data[i] = src[best]; data[i + 1] = src[best + 1]; data[i + 2] = src[best + 2]; data[i + 3] = 255; }
  }
}

/** ส่วนของช่องพื้นมาตรฐาน: 0 นอกช่อง | 1 หน้าบน | 2 ด้านซ้าย | 3 ด้านขวา */
function tileRegions() {
  const { m, W, H } = tileMask();
  const r = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!m[y * W + x]) continue;
    const hw = y < TILE_PX_H / 2 ? 2 * y + 1 : 2 * (TILE_PX_H - 1 - y) + 1;
    const top = y < TILE_PX_H && x >= W / 2 - hw && x < W / 2 + hw;
    r[y * W + x] = top ? 1 : x < W / 2 ? 2 : 3;
  }
  return r;
}

/** สีหลัก (โหมดของกลุ่มสี 4 บิต เฉลี่ยในกลุ่ม) ของพิกเซลในส่วน reg */
function regionMode(img, regions, reg) {
  const bins = new Map();
  let best = null;
  for (let p = 0; p < regions.length; p++) {
    if (regions[p] !== reg || img.data[p * 4 + 3] !== 255) continue;
    const i = p * 4, d = img.data;
    const k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
    let b = bins.get(k);
    if (!b) { b = [0, 0, 0, 0]; bins.set(k, b); }
    b[0] += d[i]; b[1] += d[i + 1]; b[2] += d[i + 2]; b[3]++;
    if (!best || b[3] > best[3]) best = b;
  }
  return best ? [best[0] / best[3], best[1] / best[3], best[2] / best[3]] : null;
}

/** เลื่อนสีแต่ละส่วนของช่อง img ให้สีหลักเท่าช่องอ้างอิง ref */
function unifyTile(img, ref) {
  const regions = tileRegions();
  for (const reg of [1, 2, 3]) {
    const a = regionMode(img, regions, reg), b = regionMode(ref, regions, reg);
    if (!a || !b) continue;
    for (let p = 0; p < regions.length; p++) {
      if (regions[p] !== reg || img.data[p * 4 + 3] !== 255) continue;
      for (let c = 0; c < 3; c++) img.data[p * 4 + c] = img.data[p * 4 + c] + (b[c] - a[c]);
    }
  }
}

/**
 * ขอบหน้าบนของช่อง 1 พิกเซล (รอยต่อกับช่องข้างเคียง): ขอบภาพต้นฉบับมักมืด/ปนสีพื้นตัดออก → เห็นเป็นเส้นประทุกรอยต่อ
 * แทนด้วยสีของพิกเซลด้านในที่ใกล้สุด (ลายในเนื้อไม่เปลี่ยน)
 */
function healTileEdges(img) {
  const regions = tileRegions();
  const W = TILE_PX_W, H = TILE_PX_H + TILE_PX_SIDE;
  const top = (x, y) => x >= 0 && y >= 0 && x < W && y < H && regions[y * W + x] === 1;
  const edge = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (top(x, y) && (!top(x - 1, y) || !top(x + 1, y) || !top(x, y - 1) || !top(x, y + 1))) edge[y * W + x] = 1;
  }
  const src = new Uint8ClampedArray(img.data);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!edge[y * W + x]) continue;
    let best = -1, bd = Infinity;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
      const xx = x + dx, yy = y + dy;
      if (!top(xx, yy) || edge[yy * W + xx]) continue;
      const d = dx * dx + dy * dy * 4; // ช่องแบน 2:1 — ด้านในตามแนวนอนใกล้กว่า
      if (d < bd) { bd = d; best = (yy * W + xx) * 4; }
    }
    if (best < 0) continue;
    const i = (y * W + x) * 4;
    img.data[i] = src[best]; img.data[i + 1] = src[best + 1]; img.data[i + 2] = src[best + 2];
  }
}

// ---------------------------------------------------------------------------
// ขอบเขตหยัก + ฟองตลิ่ง (ชิ้นขนาดเท่าช่อง 32×20 จุดยึด (16, 8) วาดทับช่องพื้น)
// ---------------------------------------------------------------------------
function hash01(n) {
  let h = Math.imul(n ^ 0x9e3779b9, 2654435761) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** พิกเซลหน้าบน (x, y) → ระยะแนวตั้งจากขอบด้าน bit (พิกเซล) และตำแหน่งตามแนวขอบ t (0–1) */
function edgeCoord(x, y, bit) {
  const u = (x + 0.5 - TILE_PX_W / 2) / (TILE_PX_W / 2), v = (y + 0.5 - TILE_PX_H / 2) / (TILE_PX_H / 2);
  let s, t;
  if (bit === 1) { s = 1 - (u - v); t = (u + v + 1) / 2; } // บนขวา (gy-1)
  else if (bit === 2) { s = 1 + u + v; t = (u - v + 1) / 2; } // บนซ้าย (gx-1)
  else if (bit === 4) { s = 1 - (u + v); t = (v - u + 1) / 2; } // ล่างขวา (gx+1)
  else { s = 1 - (v - u); t = (u + v + 1) / 2; } // ล่างซ้าย (gy+1)
  return { d: s * (TILE_PX_H / 2), t: Math.min(1, Math.max(0, t)) };
}

/** ความลึกของแถบหยักตามแนวขอบ (พิกเซลแนวตั้ง) — คลื่นสุ่มคงที่ต่อ seed + เรียวลงที่มุม (ช่องติดกันต่อกันได้) */
function jagDepth(t, seed, base, amp) {
  const n = 5, f = t * n, i = Math.floor(f), a = f - i;
  const w = (1 - Math.cos(a * Math.PI)) / 2;
  const noise = hash01(seed * 131 + i) * (1 - w) + hash01(seed * 131 + i + 1) * w;
  const taper = Math.min(1, t / 0.18, (1 - t) / 0.18);
  return (base + amp * noise) * (0.4 + 0.6 * taper);
}

function genGroundEdges(frames, e) {
  const W = TILE_PX_W, H = TILE_PX_H + TILE_PX_SIDE;
  const regions = tileRegions();
  const byName = new Map(frames.map((f) => [f.name, f]));
  const variants = e.variants || 2;
  const out = [];
  const masks = [];
  for (const bit of [1, 2, 4, 8]) {
    for (let k = 0; k < variants; k++) {
      const seed = bit * 17 + k * 5 + 3;
      const m = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        if (regions[y * W + x] !== 1) continue;
        const { d, t } = edgeCoord(x, y, bit);
        const depth = jagDepth(t, seed, 1.1, 2.6);
        // แถบหลัก + เม็ดหลุดประปรายเลยแถบ 1 พิกเซล (ขอบดูเป็นธรรมชาติ ไม่เป็นเส้นเรียบ)
        if (d < depth || (d < depth + 1.4 && hash01(seed * 977 + y * 41 + x) < 0.22)) m[y * W + x] = 1;
      }
      masks.push({ bit, k, m });
    }
  }
  for (const b of e.biomes || []) {
    for (const sfx of ['', '.winter']) {
      const src = byName.get(`tile.${b}.v1${sfx}`);
      if (!src || src.w !== W || src.h !== H) continue;
      for (const { bit, k, m } of masks) {
        const buf = Buffer.alloc(W * H * 4);
        for (let p = 0; p < W * H; p++) if (m[p] && src.buf[p * 4 + 3] === 255) src.buf.copy(buf, p * 4, p * 4, p * 4 + 4);
        out.push({ name: `edge.${b}.${bit}.${k}${sfx}`, w: W, h: H, buf, door: null, ax: W / 2, ay: TILE_PX_H / 2, info: { kind: 'edge' } });
      }
    }
  }
  const foam = (e.foam || []).map(hexToRgb).filter(Boolean);
  if (foam.length) {
    const c1 = foam[0], c2 = foam[1] || foam[0];
    for (const bit of [1, 2, 4, 8]) {
      for (let k = 0; k < variants; k++) {
        const seed = bit * 29 + k * 7 + 11;
        const buf = Buffer.alloc(W * H * 4);
        const put = (p, c) => { buf[p * 4] = c[0]; buf[p * 4 + 1] = c[1]; buf[p * 4 + 2] = c[2]; buf[p * 4 + 3] = 255; };
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const p = y * W + x;
          if (regions[p] !== 1) continue;
          const { d, t } = edgeCoord(x, y, bit);
          // ผิวน้ำต่ำกว่าบก 2 พิกเซล: 2 พิกเซลแรกถูกตลิ่งบัง → ฟองเริ่มที่ระยะ 2
          const r = hash01(seed * 613 + y * 37 + x);
          const gap = jagDepth(t, seed, 0, 1) < 0.18; // ช่วงเว้นของเส้นฟอง
          if (d >= 2 && d < 3 && !gap) put(p, c1);
          else if (d >= 3 && d < 4 && r < 0.4) put(p, c2);
          else if (d >= 4 && d < 6 && r < 0.07) put(p, c1);
        }
        out.push({ name: `foam.${bit}.${k}`, w: W, h: H, buf, door: null, ax: W / 2, ay: TILE_PX_H / 2, info: { kind: 'foam' } });
      }
    }
  }
  return out;
}

/** ผสมสีทุกพิกเซลทึบเข้าหาสี c ด้วยสัดส่วน a */
function mixTile(img, c, a) {
  if (!c || !(a > 0)) return;
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] !== 255) continue;
    for (let k = 0; k < 3; k++) d[i + k] = d[i + k] * (1 - a) + c[k] * a;
  }
}

/** หย่อมหิมะเล็กบนหน้าบน (ไม่ชิดขอบ 1 พิกเซล — ช่องติดกันไม่เห็นรอยต่อ) | density ~ สัดส่วนพิกเซลที่เป็นจุดเริ่มหย่อม */
function snowTile(img, density, c, name) {
  const regions = tileRegions();
  const W = TILE_PX_W, H = TILE_PX_H + TILE_PX_SIDE;
  let seed = 0;
  for (let i = 0; i < name.length; i++) seed = (Math.imul(seed, 31) + name.charCodeAt(i)) | 0;
  const top = (x, y) => x >= 1 && y >= 1 && x < W - 1 && y < H && regions[y * W + x] === 1 && regions[(y - 1) * W + x] === 1
    && regions[(y + 1) * W + x] === 1 && regions[y * W + x - 1] === 1 && regions[y * W + x + 1] === 1;
  const put = (x, y) => { if (!top(x, y)) return; const i = (y * W + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!top(x, y) || hash01(seed + y * 97 + x * 13) >= density) continue;
    put(x, y);
    // หย่อม 1–3 พิกเซล (แนวนอนก่อน ตามรูปช่องแบน 2:1)
    const r = hash01(seed * 7 + y * 31 + x);
    if (r < 0.6) put(x + 1, y);
    if (r < 0.25) put(x, y + 1);
  }
}

/** สีหลักตรงตัว (RGB ที่พบมากสุด) ของส่วน reg ใน buffer ช่อง */
function exactMode(buf, regions, reg) {
  const count = new Map();
  let best = -1, bestN = 0;
  for (let p = 0; p < regions.length; p++) {
    if (regions[p] !== reg || buf[p * 4 + 3] !== 255) continue;
    const k = (buf[p * 4] << 16) | (buf[p * 4 + 1] << 8) | buf[p * 4 + 2];
    const n = (count.get(k) || 0) + 1;
    count.set(k, n);
    if (n > bestN) { bestN = n; best = k; }
  }
  return best;
}

function unifySnapped(frames) {
  const byName = new Map(frames.map((f) => [f.name, f]));
  const regions = tileRegions();
  for (const f of frames) {
    const ref = f.unify && byName.get(f.unify);
    if (!ref || ref.w !== f.w || ref.h !== f.h || f.w * f.h !== regions.length) continue;
    for (const reg of [1, 2, 3]) {
      const a = exactMode(f.buf, regions, reg), b = exactMode(ref.buf, regions, reg);
      if (a < 0 || b < 0 || a === b) continue;
      for (let p = 0; p < regions.length; p++) {
        if (regions[p] !== reg || f.buf[p * 4 + 3] !== 255) continue;
        if (((f.buf[p * 4] << 16) | (f.buf[p * 4 + 1] << 8) | f.buf[p * 4 + 2]) !== a) continue;
        f.buf[p * 4] = b >> 16; f.buf[p * 4 + 1] = (b >> 8) & 255; f.buf[p * 4 + 2] = b & 255;
      }
    }
  }
}

/** จานสีกลางจากไฟล์ JSON (["#rrggbb", ...]) */
function loadPalette(file) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  return list.map(hexToRgb).filter(Boolean);
}

/** snap ทุกพิกเซลทึบเข้าจานสีตายตัว (ระยะสีแบบ redmean ใกล้การมองเห็น) | alpha ไม่ใช่ 255 → โปร่ง */
function snapPalette(frames, pal) {
  const memo = new Map();
  const used = new Set();
  for (const f of frames) {
    for (let i = 0; i < f.buf.length; i += 4) {
      if (f.buf[i + 3] !== 255) { f.buf[i] = f.buf[i + 1] = f.buf[i + 2] = f.buf[i + 3] = 0; continue; }
      const r = f.buf[i], g = f.buf[i + 1], b = f.buf[i + 2];
      const key = (r << 16) | (g << 8) | b;
      let c = memo.get(key);
      if (!c) {
        let bd = Infinity;
        for (const q of pal) {
          const rm = (r + q[0]) / 2;
          const d = (2 + rm / 256) * (r - q[0]) ** 2 + 4 * (g - q[1]) ** 2 + (2 + (255 - rm) / 256) * (b - q[2]) ** 2;
          if (d < bd) { bd = d; c = q; }
        }
        memo.set(key, c);
      }
      used.add(c);
      f.buf[i] = c[0]; f.buf[i + 1] = c[1]; f.buf[i + 2] = c[2];
    }
  }
  return used.size;
}

/** จานสีร่วม (median cut) ของพิกเซลทึบทุกชิ้น → แทนสีแต่ละพิกเซลด้วยสีที่ใกล้สุดในจาน (แก้ frames ในที่) */
function quantizeFrames(frames, maxColors) {
  const pts = [];
  for (const f of frames) for (let i = 0; i < f.buf.length; i += 4) if (f.buf[i + 3] === 255) pts.push([f.buf[i], f.buf[i + 1], f.buf[i + 2]]);
  if (pts.length === 0) return 0;
  let boxes = [pts];
  while (boxes.length < maxColors) {
    // แบ่งกล่องที่มีช่วงสีกว้างสุด (ถ่วงด้วยจำนวนพิกเซล)
    let bi = -1, bestScore = -1, bestCh = 0;
    boxes.forEach((b, i) => {
      if (b.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0;
        for (const p of b) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; }
        const score = (hi - lo) * Math.sqrt(b.length);
        if (score > bestScore) { bestScore = score; bi = i; bestCh = c; }
      }
    });
    if (bi < 0 || bestScore <= 0) break;
    const b = boxes[bi].sort((p, q) => p[bestCh] - q[bestCh]);
    const mid = b.length >> 1;
    boxes.splice(bi, 1, b.slice(0, mid), b.slice(mid));
  }
  const pal = boxes.map((b) => {
    let r = 0, g = 0, bl = 0;
    for (const p of b) { r += p[0]; g += p[1]; bl += p[2]; }
    return [Math.round(r / b.length), Math.round(g / b.length), Math.round(bl / b.length)];
  });
  const memo = new Map();
  for (const f of frames) {
    for (let i = 0; i < f.buf.length; i += 4) {
      if (f.buf[i + 3] !== 255) { f.buf[i] = f.buf[i + 1] = f.buf[i + 2] = f.buf[i + 3] = 0; continue; }
      const key = (f.buf[i] << 16) | (f.buf[i + 1] << 8) | f.buf[i + 2];
      let c = memo.get(key);
      if (!c) {
        let bd = Infinity;
        for (const p of pal) {
          const d = (p[0] - f.buf[i]) ** 2 * 0.3 + (p[1] - f.buf[i + 1]) ** 2 * 0.59 + (p[2] - f.buf[i + 2]) ** 2 * 0.11;
          if (d < bd) { bd = d; c = p; }
        }
        memo.set(key, c);
      }
      f.buf[i] = c[0]; f.buf[i + 1] = c[1]; f.buf[i + 2] = c[2];
    }
  }
  return pal.length;
}

/** ลบเงาโปร่งใต้ตัว: แถบล่าง 15% ของเนื้อภาพทึบลงไป พิกเซลที่ไม่ทึบเต็ม (เงา/ขอบที่ผสมพื้น) ออกให้หมด */
function stripBaseShadow(img, pixel = false) {
  const { data, w, h } = img;
  // พิกเซลอาร์ต: เงาใต้เท้าเป็นสีเขียวเข้มทึบ (ไม่ใช่โปร่ง) → ลบพิกเซลอมเขียวในแถบล่างก่อนหาเท้า
  if (pixel) {
    let y1 = -1;
    for (let y = h - 1; y >= 0 && y1 < 0; y--) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 128) { y1 = y; break; }
    let y0 = h;
    for (let y = 0; y < h && y0 === h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 128) { y0 = y; break; }
    // แถบล่าง 25%: พิกเซลอมเขียว ที่ต่อกับพื้นที่โปร่ง (flood จากขอบ) — เขียวในตัว (กางเกง/กระบองเพชร) มีเส้นขอบกั้น ไม่ถูกลบ
    const band = Math.max(0, y1 - Math.round((y1 - y0) * 0.25));
    // เงา = เขียวเข้ม | ขอบเงาที่ chromaKey despill แล้ว = เทาเข้มอมเขียวนิดๆ (ต้องผ่านได้ ไม่งั้น flood เริ่มไม่ได้)
    const green = (i) => {
      if (data[i + 3] === 0) return false;
      const r = data[i], g = data[i + 1], b = data[i + 2], m = Math.max(r, b);
      return (g > r * 1.6 && g > b * 1.6) || (r + g + b < 200 && g >= m && g - m < 15);
    };
    const open = (xx, yy) => xx < 0 || yy < 0 || xx >= w || yy >= h || data[(yy * w + xx) * 4 + 3] <= 128;
    const nearOpen = (x, y) => { for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (open(x + dx, y + dy)) return true; return false; };
    const stack = [];
    for (let y = band; y < h; y++) for (let x = 0; x < w; x++) if (green((y * w + x) * 4) && nearOpen(x, y)) stack.push(x, y);
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      data[i + 3] = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= band && xx < w && yy < h && green((yy * w + xx) * 4)) stack.push(xx, yy);
      }
    }
  }
  const s = solidFoot(img);
  if (!s) return;
  const band = s.y1 - Math.round(s.h * 0.15);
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
  if (spec.stripShadow) stripBaseShadow(piece, !!cfg.pixel);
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
  const door = spec.door === 'none' ? null : spec.door;
  const block = cfg.pixel ? spec.block ?? cfg.block : null;
  if (block && S !== 0.5) throw new Error(`${spec.name}: block mode needs scale 0.5 (1 art px = 2 world units)`);
  if (block && spec.mask === 'tile') {
    // ช่องพื้น: ข้าวหลามตัดในภาพ (มุมซ้าย-ขวา) → 32 พิกเซลศิลป์พอดี บล็อกจัตุรัส | จุดยึด = กลางหน้าบน (16, 8)
    const d = findDiamondBase(piece);
    const b = d.baseW / TILE_PX_W;
    const x0 = d.lx, y0 = d.cy - (TILE_PX_H / 2) * b;
    const xs = Array.from({ length: TILE_PX_W + 1 }, (_, i) => x0 + i * b);
    const ys = Array.from({ length: TILE_PX_H + TILE_PX_SIDE + 1 }, (_, i) => y0 + i * b);
    const px = pixelizeCuts(piece, xs, ys);
    applyTileMask(px);
    if (spec.heal !== false) healTileEdges(px);
    if (spec.unify) {
      const r = done.get(spec.unify);
      if (!r?.tilePx) throw new Error(`${spec.name}: unify "${spec.unify}" must be an earlier mask tile`);
      unifyTile(px, r.tilePx);
    }
    if (spec.mix) mixTile(px, hexToRgb(spec.mix[0]), Number(spec.mix[1]) || 0);
    if (spec.snow) snowTile(px, spec.snow, hexToRgb(spec.snowColor || '#ffffff'), spec.name);
    done.set(spec.name, { worldPerPx: 1 / (b * S), sheetAx: origin.x + d.cx, sheetAy: origin.y + d.cy, tilePx: px });
    return {
      name: spec.name, w: px.w, h: px.h, buf: Buffer.from(px.data.buffer), door, unify: spec.unify,
      ax: TILE_PX_W / 2, ay: TILE_PX_H / 2,
      info: { src: spec.src, pick: spec.pick, kind: 'tile', block: +b.toFixed(2), baseW: d.baseW },
    };
  }
  if (block) {
    // ขนาดบล็อกของชิ้นนี้ (px ต้นฉบับต่อพิกเซลศิลป์) จากขนาดเป้าหมาย แล้วจัดเส้นแบ่งบล็อกให้ตรงขอบสี
    // → 1 บล็อก = 1 พิกเซลศิลป์ (ไม่ despeckle: รายละเอียด 1 บล็อก เช่น ตา ต้องอยู่)
    let b = block;
    let want = null;
    if (scaleRef?.block || ref?.block) b = (scaleRef || ref).block;
    else if (kind === 'tile') { const d = findDiamondBase(piece); b = d.baseW / (TILE_PX_W * (spec.fit ?? 1)); }
    else if (spec.height || spec.width) {
      const sf = solidFoot(piece) || { w: piece.w, h: piece.h };
      want = spec.height ? ['height', spec.height * S, sf.h] : ['width', spec.width * S, sf.w];
      b = want[2] / want[1];
    }
    const xs = gridCuts(edgeProfile(piece, 'x'), piece.w, b);
    const ys = gridCuts(edgeProfile(piece, 'y'), piece.h, b);
    const px = pixelizeCuts(piece, xs, ys);
    const bAvg = (piece.w / px.w + piece.h / px.h) / 2;
    if (want) {
      const got = want[0] === 'height' ? px.h : px.w;
      if (Math.abs(got - want[1]) > Math.max(2, want[1] * 0.15)) console.warn(`  ! ${spec.name}: ${want[0]} ~${Math.round(got)} art px (want ${want[1]})`);
    }
    done.set(spec.name, { worldPerPx: 1 / (bAvg * S), sheetAx: origin.x + ax, sheetAy: origin.y + ay, block: b });
    return {
      name: spec.name, w: px.w, h: px.h, buf: Buffer.from(px.data.buffer), door,
      ax: Math.round(mapCut(xs, ax)), ay: Math.round(mapCut(ys, ay)),
      info: { src: spec.src, pick: spec.pick, kind, block: +bAvg.toFixed(2), artW: px.w, artH: px.h },
    };
  }
  const k = worldPerPx * S; // ต้นฉบับ px → atlas px
  const outW = Math.max(1, Math.round(piece.w * k));
  const outH = Math.max(1, Math.round(piece.h * k));
  const resized = cfg.pixel
    ? (() => { const px = pixelize(piece, outW, outH); if (cfg.despeckle !== false) despeckle(px); return Buffer.from(px.data.buffer); })()
    : await sharp(Buffer.from(piece.data.buffer, piece.data.byteOffset, piece.data.length), { raw: { width: piece.w, height: piece.h, channels: 4 } })
      .resize(outW, outH, { kernel: 'lanczos3', fit: 'fill' })
      .raw()
      .toBuffer();
  done.set(spec.name, { worldPerPx, sheetAx: origin.x + ax, sheetAy: origin.y + ay });
  // โหมดพิกเซล: จุดยึดเต็มพิกเซล (ภาพไม่เลื่อนครึ่งพิกเซลตอนวาง)
  const fix = (v) => (cfg.pixel ? Math.round(v) : +v.toFixed(2));
  return {
    name: spec.name, w: outW, h: outH, buf: resized, door,
    ax: fix(ax * (outW / piece.w)), ay: fix(ay * (outH / piece.h)),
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
  const POSES6 = [['front', 'idle'], ['front', 'walkA'], ['front', 'walkB'], ['back', 'idle'], ['back', 'walkA'], ['back', 'walkB']];
  const POSES8 = [['front', 'idle'], ['front', 'walkA'], ['front', 'walkB'], ['front', 'workA'], ['back', 'idle'], ['back', 'walkA'], ['back', 'walkB'], ['back', 'workA']];
  const specs = [];
  for (const spec of cfg.sprites || []) {
    if (!spec.char) { specs.push(spec); continue; }
    const { char, poses, ...rest } = spec;
    (poses === 8 ? POSES8 : POSES6).forEach(([side, pose], i) => {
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
  if (cfg.pixel && typeof cfg.palette === 'string') {
    const file = [path.resolve(cfgDir, cfg.palette), path.resolve(baseDir, cfg.palette)].find((f) => fs.existsSync(f));
    if (!file) throw new Error(`palette file not found: ${cfg.palette}`);
    console.log(`  palette: ${snapPalette(frames, loadPalette(file))} colors used (fixed ${path.basename(file)})`);
  } else if (cfg.pixel && cfg.palette) console.log(`  palette: ${quantizeFrames(frames, cfg.palette)} colors`);
  // unify รอบสองหลัง snap: สีที่อยู่กึ่งกลางระหว่างสีในจาน (เช่น หลัง mix โทนเย็น) อาจ snap แยกคนละสีระหว่าง v1/v2
  // → แทนสีหลักแต่ละส่วนของช่องด้วยสีหลักของช่องอ้างอิงตรงๆ (ไม่เห็นเป็นลายหมากรุก)
  if (cfg.pixel) unifySnapped(frames);
  // ขอบเขตหยัก/ฟองตลิ่ง สร้างจากช่องพื้นหลัง snap สีแล้ว (สีอยู่ในจานเดียวกัน)
  if (cfg.pixel && cfg.edges) {
    const extra = genGroundEdges(frames, cfg.edges);
    frames.push(...extra);
    console.log(`  edges: ${extra.length} pieces (order ${cfg.edges.biomes.join(' < ')})`);
  }
  const { W, H } = pack(frames);
  const png = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(frames.map((f) => ({ input: f.buf, raw: { width: f.w, height: f.h, channels: 4 }, left: f.x, top: f.y })))
    .png({ compressionLevel: 9 })
    .toBuffer();
  fs.mkdirSync(outDir, { recursive: true });
  // โหมดพิกเซล: PNG (WebP lossy ทำขอบพิกเซลเลอะ) | webp-lossless เลือกได้
  const format = cfg.format === 'png' || (cfg.pixel && cfg.format !== 'webp-lossless') ? 'png' : 'webp';
  const out = format === 'png' ? png
    : await sharp(png).webp(cfg.format === 'webp-lossless' ? { lossless: true, effort: 6 } : { quality: cfg.quality || 92, alphaQuality: 100, smartSubsample: true, effort: 5 }).toBuffer();
  const hash = createHash('sha1').update(out).digest('hex').slice(0, 10);
  for (const old of ['atlas.png', 'atlas.webp']) if (old !== `atlas.${format}`) fs.rmSync(path.join(outDir, old), { force: true });
  fs.writeFileSync(path.join(outDir, `atlas.${format}`), out);
  const manifest = {
    version: 1,
    image: `atlas.${format}?v=${hash}`,
    scale: S,
    ...(cfg.pixel ? { pixel: true } : {}),
    ...(cfg.pixel && cfg.edges ? { edgeOrder: cfg.edges.biomes } : {}),
    size: [W, H],
    frames: Object.fromEntries(frames.map((f) => [f.name, { x: f.x, y: f.y, w: f.w, h: f.h, ax: f.ax, ay: f.ay, ...(f.door !== undefined ? { door: f.door } : {}) }])),
  };
  fs.writeFileSync(path.join(outDir, 'atlas.json'), JSON.stringify(manifest, null, 2));
  // ภาพตรวจ: กรอบแต่ละชิ้น + จุด anchor
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${frames.map((f) => `<rect x="${f.x - 0.5}" y="${f.y - 0.5}" width="${f.w + 1}" height="${f.h + 1}" fill="none" stroke="#ff00ff" stroke-width="1"/><path d="M${f.x + f.ax - 6} ${f.y + f.ay}h12M${f.x + f.ax} ${f.y + f.ay - 6}v12" stroke="#ff0000" stroke-width="2"/>`).join('')}</svg>`;
  await sharp({ create: { width: W, height: H, channels: 4, background: { r: 40, g: 44, b: 52, alpha: 1 } } })
    .composite([{ input: png }, { input: Buffer.from(svg) }])
    .png()
    .toFile(path.join(cfgDir, `${path.basename(cfgPath, '.json').replace(/\.config$/, '')}.debug.png`));
  console.log(`atlas ${W}x${H} ${format} ${(out.length / 1024).toFixed(0)}KB, ${frames.length} sprites, scale ${S} → ${outDir}`);
}

main().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
