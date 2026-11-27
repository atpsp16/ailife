// แปลงพื้นผิวพื้น/น้ำที่วาดด้วย Codex (ภาพสี่เหลี่ยมมองจากด้านบน) เป็นพื้นผิวต่อกันได้ไร้รอย ขนาดกำลังสอง
// ให้ตัววาดพื้น (game/render/pixi/GroundLayer.js, game/world/render/ground.js) ใช้เติมหน้าช่องแบบพิกัดโลก
//
//   node scripts/art/build-ground.mjs            → public/assets/ground/<name>.webp + ground.json
//   node scripts/art/build-ground.mjs --preview  → + scripts/art/ground.preview.png (ลองปูเป็นช่องเพชร 2:1)
//
// ขั้นตอน: ย่อเป็น SIZE×SIZE → วัดรอยต่อขอบซ้าย/ขวา บน/ล่าง → ถ้าต่อกันไม่เนียน ผสมขอบด้วยภาพที่เลื่อนครึ่งภาพ
// (ภาพเลื่อนครึ่งภาพมีขอบมาจากกลางภาพเดิม จึงต่อเนื่องเมื่อวนซ้ำ) แล้วผสมกลับเข้าหาภาพเดิมภายในแถบกว้าง BAND
import sharp from 'sharp';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SRC = path.join(HERE, 'source/ground');
const OUT = path.join(ROOT, 'public/assets/ground');
const SIZE = 512;
// ภาพหนึ่งภาพปูกี่ช่องต่อด้าน (ตัววาดต้องใช้ค่าเดียวกัน: อ่านจาก ground.json)
const TILES_PER_REPEAT = 4;
const BAND = Math.round(SIZE * 0.16);
// รอยต่อเฉลี่ยมากกว่านี้ (ต่างสีต่อช่อง 0-255) ถือว่าไม่เนียน ต้องผสมขอบ
const SEAM_LIMIT = 6;

// grade = ปรับสีต้นฉบับก่อนใช้ (sharp modulate: hue หมุนองศา, saturation/brightness คูณ)
// ดูในเกมจริงแล้ว: mint ต้นฉบับเขียวสดเกือบนีออน → หมุนไปทางเขียวมิ้นต์เดิมของเกม + ลดความสด
// amber ต้นฉบับออกส้ม → หมุนไปทางเหลืองฟาง + ลดความสด
export const TEXTURES = [
  { name: 'grass_mint', src: 'T1-grass-mint.png', grade: { hue: 13, saturation: 0.82, brightness: 0.96 } },
  { name: 'grass_jungle', src: 'T2-grass-jungle.png' },
  { name: 'grass_amber', src: 'T3-grass-amber.png', grade: { hue: 6, saturation: 0.8, brightness: 1.05 } },
  { name: 'water', src: 'T4-water.png' },
  { name: 'plaza', src: 'T5-plaza.png' },
  { name: 'snow', src: 'T6-snow.png' },
  { name: 'soil', src: 'T7-soil.png' }
];

async function loadSquare(file, grade) {
  const img = sharp(file).removeAlpha();
  if (grade) img.modulate(grade);
  const { width, height } = await img.metadata();
  const side = Math.min(width, height);
  const { data } = await img
    .extract({ left: Math.floor((width - side) / 2), top: Math.floor((height - side) / 2), width: side, height: side })
    .resize(SIZE, SIZE, { kernel: 'lanczos3' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return new Float32Array(data);
}

const at = (x, y) => ((((y % SIZE) + SIZE) % SIZE) * SIZE + (((x % SIZE) + SIZE) % SIZE)) * 3;

// ความต่างเฉลี่ยระหว่างแถวพิกเซลที่จะมาชนกันเมื่อวนซ้ำ เทียบกับความต่างของแถวติดกันภายในภาพ (ความหยาบปกติของลาย)
function seamScore(px) {
  let edge = 0, inner = 0;
  for (let i = 0; i < SIZE; i++) {
    for (let c = 0; c < 3; c++) {
      edge += Math.abs(px[at(SIZE - 1, i) + c] - px[at(0, i) + c]) + Math.abs(px[at(i, SIZE - 1) + c] - px[at(i, 0) + c]);
      inner += Math.abs(px[at(SIZE / 2, i) + c] - px[at(SIZE / 2 - 1, i) + c]) + Math.abs(px[at(i, SIZE / 2) + c] - px[at(i, SIZE / 2 - 1) + c]);
    }
  }
  const n = SIZE * 6;
  return { edge: edge / n, inner: inner / n };
}

function makeTileable(px) {
  const out = new Float32Array(px.length);
  const half = SIZE / 2;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const d = Math.min(x, SIZE - 1 - x, y, SIZE - 1 - y);
      const t = Math.min(1, d / BAND);
      const w = t * t * (3 - 2 * t);
      const i = at(x, y), j = at(x + half, y + half);
      for (let c = 0; c < 3; c++) out[i + c] = px[i + c] * w + px[j + c] * (1 - w);
    }
  }
  return out;
}

const toBuf = (px) => Buffer.from(Uint8ClampedArray.from(px));

// ภาพตัวอย่าง: ปูช่องเพชร 2:1 ขนาด 64×32 (×SCALE) N×N ช่อง สุ่ม biome เป็นหย่อม + น้ำตรงกลาง ใช้ดูรอยต่อด้วยตา
async function preview(textures) {
  const SCALE = 3, TW = 64 * SCALE, TH = 32 * SCALE, N = 10;
  const W = N * TW, H = N * TH + TH;
  const out = new Uint8ClampedArray(W * H * 4);
  const pick = (gx, gy) => {
    const cx = gx - 4.5, cy = gy - 4.5;
    if (cx * cx + cy * cy < 4.5) return 'water';
    if (gx >= 7 && gy <= 2) return 'plaza';
    if (gx + gy < 6) return 'grass_amber';
    if (gx - gy > 3) return 'grass_jungle';
    return 'grass_mint';
  };
  // พิกัดโลกของพิกเซล → พิกัดช่อง (u, v) → พิกัดในพื้นผิว
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const wx = (px - W / 2) / SCALE, wy = (py - TH / 2) / SCALE;
      const u = wy / 32 + wx / 64, v = wy / 32 - wx / 64;
      const gx = Math.floor(u), gy = Math.floor(v);
      if (gx < 0 || gy < 0 || gx >= N || gy >= N) continue;
      const tex = textures[pick(gx, gy)] ?? textures.grass_mint;
      const tx = Math.floor(((u / TILES_PER_REPEAT) % 1) * SIZE), ty = Math.floor(((v / TILES_PER_REPEAT) % 1) * SIZE);
      const s = at(tx, ty), o = (py * W + px) * 4;
      out[o] = tex[s]; out[o + 1] = tex[s + 1]; out[o + 2] = tex[s + 2]; out[o + 3] = 255;
    }
  }
  const file = path.join(HERE, 'ground.preview.png');
  await sharp(Buffer.from(out), { raw: { width: W, height: H, channels: 4 } }).png().toFile(file);
  console.log('preview →', path.relative(ROOT, file));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const done = {};
  const manifest = { size: SIZE, tilesPerRepeat: TILES_PER_REPEAT, textures: {} };
  for (const t of TEXTURES) {
    const file = path.join(SRC, t.src);
    if (!fs.existsSync(file)) { console.warn(`skip ${t.name}: ${t.src} not found`); continue; }
    let px = await loadSquare(file, t.grade);
    const before = seamScore(px);
    const fixed = before.edge > Math.max(SEAM_LIMIT, before.inner * 1.6);
    if (fixed) px = makeTileable(px);
    const after = seamScore(px);
    done[t.name] = px;
    const outFile = path.join(OUT, `${t.name}.webp`);
    await sharp(toBuf(px), { raw: { width: SIZE, height: SIZE, channels: 3 } }).webp({ quality: 88 }).toFile(outFile);
    // รุ่นจากเนื้อไฟล์ (ขนาดไฟล์อาจเท่าเดิมทั้งที่สีเปลี่ยน แล้วเบราว์เซอร์ใช้ภาพเก่าในแคช)
    const v = createHash('sha1').update(fs.readFileSync(outFile)).digest('hex').slice(0, 10);
    manifest.textures[t.name] = { file: `${t.name}.webp`, v };
    console.log(`${t.name.padEnd(13)} seam ${before.edge.toFixed(1)} (lai ${before.inner.toFixed(1)})${fixed ? ` → blended ${after.edge.toFixed(1)}` : ' ok'}`);
  }
  fs.writeFileSync(path.join(OUT, 'ground.json'), JSON.stringify(manifest, null, 2) + '\n');
  if (process.argv.includes('--preview')) await preview(done);
}

main().catch((err) => { console.error(err); process.exit(1); });
