import { SOCIETY } from '@/game/config/balance/society';
import { BIOMES, LEGACY_BIOME, MAP_OBJECTS } from '@/game/config/mapObjects';
import { biomeLook } from '@/game/render/biomeLook';

// ============================================================================
// ภาพวาดสำเร็จรูป (PNG atlas จาก scripts/art/build-atlas.mjs) ให้ตัววาดทั้ง Canvas2D และ Pixi ใช้แทนรูปเวกเตอร์
// - ยังไม่โหลดเอง: ผู้เรียกส่ง URL ที่รวม base path แล้ว เช่น loadGameArt(`${NEXT_PUBLIC_BASE_PATH}/assets`) (game/index.js)
//   — GitHub Pages อยู่ใต้ /ailife ห้ามใช้ '/assets' ตรงๆ | ภาพย่อยใน manifest อ้างอิงจากตำแหน่งไฟล์ json เสมอ
//   ไม่ได้โหลด / โหลดไม่สำเร็จ / ไม่มีภาพชิ้นนั้น → ตัววาดวาดแบบเวกเตอร์เดิม (ภาพทยอยเพิ่มทีละชิ้นได้)
// - atlas.json: { scale, image, frames: { name: { x, y, w, h, ax, ay } } }
//   scale = px ในภาพต่อ 1 หน่วยโลก | (ax, ay) = จุดยึดในภาพ (px)
//   จุดยึดในเกม: อาคาร/ทรัพยากร/ดรอป = กลางช่อง (x, y + 16) | มอนสเตอร์ = จุดเท้า (x, y + 15 - กระเด้ง)
// - ชื่อชิ้น (ENGINE.md §18): building.house.L1..L4 | building.townhall.<K1..K5> | building.<type>
//   ต่อท้าย [.winter][.night] ได้ (.night = หน้าต่างเปิดไฟ) | resource.<type>[.winter] | monster.<type> | drop.<tier>
//   ไม่มีภาพกลางวัน → ใช้ภาพ .night แทน (และกลับกัน) | บ้านระดับที่ยังไม่มีภาพ → ใช้ภาพระดับต่ำกว่า
//   terrain.mountain.peakA|B|C (ช่องด้านในเทือก) | hillA|B (ช่องริม) | cliff_fall (ช่องน้ำตก)
//   char.<kind>.<variant>.<front|back>.<idle|walkA|walkB> (kind = อาชีพตาม agent.profession | adventurer | child,
//   variant = ชื่อแบบอะไรก็ได้ เช่น m1/f2/boy เลือกคงที่จาก agent.id) — front = หันหน้าไปขวา, back = หันหลังไปซ้าย
// - ประตู: ภาพอาคารหันประตูไปผนังหน้าซ้าย (frame.door 'L' ค่าเริ่มต้น) → อาคารที่ประตูอยู่ผนังขวาใช้ภาพกลับซ้ายขวา
// - Pixi วาดชิ้นภาพลง TextureCache ด้วยฟังก์ชันเดียวกับ Canvas2D (ย่อตามซูมด้วยคุณภาพสูง = ไม่ต้องพึ่ง mipmap)
//   key ของภาพใน cache ใส่ spritesVersion() ไว้ด้วย โหลด atlas เสร็จแล้วภาพจึงเปลี่ยนเอง
// - ชุดพิกเซลอาร์ต (docs/ENGINE.md §20, manifest.pixel = true, public/assets/pixel/): ค่าเริ่มต้น | ?art=classic = ชุดเดิม
//   (?art=pixel กลับมา — จำใน localStorage 'ailife.art') — 1 พิกเซลศิลป์ = 2 หน่วยโลก วาดแบบ nearest (ไม่เบลอ) ซูมเป็นขั้น (pixelZoom.js)
//   พื้นเป็นภาพช่อง tile.<เขต>.v1..v3 (สุ่มคงที่ตามช่อง) | น้ำ tile.water.f1..f3 วนตามเวลา | ท่าทางเป็นเฟรม ไม่หมุน/ยืด
//   ไม่มีชิ้นไหน = ใช้ของเดิม (เวกเตอร์ / สีพื้น)
// ============================================================================

let atlas = null;
let version = 0;
const lookups = new Map();

/** โหลด atlas (เรียกซ้ำด้วย url ใหม่ = เปลี่ยนชุดภาพ) คืน true เมื่อพร้อม */
export async function loadSpriteAtlas(url) {
  if (typeof window === 'undefined' || !url) return false;
  try {
    const base = new URL(url, window.location.href);
    const res = await fetch(base.href, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const m = await res.json();
    const img = new Image();
    img.decoding = 'async';
    img.src = new URL(m.image || 'atlas.png', base).href;
    await img.decode();
    const scale = Number(m.scale) > 0 ? Number(m.scale) : 3;
    const pixel = m.pixel === true;
    // ลำดับเขตของขอบหยัก (ต่ำ → สูง): เขตสูงกว่าวาดขอบหยักทับช่องเขตต่ำกว่าที่ติดกัน
    const edgeRank = new Map((Array.isArray(m.edgeOrder) ? m.edgeOrder : []).map((b, i) => [b, i]));
    const frames = new Map();
    for (const [name, f] of Object.entries(m.frames || {})) {
      frames.set(name, {
        name, image: img, scale,
        door: f.door !== undefined ? f.door : name.startsWith('building.') ? 'L' : null,
        sx: f.x, sy: f.y, sw: f.w, sh: f.h,
        // กรอบในหน่วยโลก เทียบจุดยึด
        left: -f.ax / scale, top: -f.ay / scale, width: f.w / scale, height: f.h / scale,
      });
    }
    // แบบของตัวละครแต่ละชนิดที่มีภาพ (char.<kind>.<variant>.…) เช่น villager → m1, m2, f1, f2 | child → boy, girl
    const charVariants = new Map();
    for (const name of frames.keys()) {
      const m = /^char\.([^.]+)\.([^.]+)\.(front|back)\.idle$/.exec(name);
      if (!m) continue;
      if (!charVariants.has(m[1])) charVariants.set(m[1], new Set());
      charVariants.get(m[1]).add(m[2]);
    }
    for (const [k, set] of charVariants) charVariants.set(k, [...set].sort());
    atlas = { url: base.href, image: img, scale, frames, charVariants, pixel, edgeRank };
    lookups.clear();
    version++;
    return true;
  } catch (err) {
    console.warn(`[sprites] โหลด ${url} ไม่ได้ ใช้รูปเวกเตอร์เดิม`, err);
    return false;
  }
}

/** กลับไปใช้รูปเวกเตอร์ทั้งหมด */
export function unloadSpriteAtlas() {
  if (!atlas) return;
  atlas = null;
  lookups.clear();
  version++;
}

/** เปลี่ยนทุกครั้งที่ชุดภาพเปลี่ยน (ใส่ใน key ของภาพที่ cache ไว้) */
export const spritesVersion = () => version;

export function spriteFrame(name) {
  return atlas ? atlas.frames.get(name) ?? null : null;
}

/** ชุดภาพปัจจุบันเป็นพิกเซลอาร์ต (nearest, ซูมเป็นขั้น, ท่าทางเป็นเฟรม) */
export const isPixelArt = () => !!atlas?.pixel;

/** ชุดพิกเซล: พื้นหลังรอบแผนที่ = ทะเลเทอร์ควอยซ์เข้ม (สีในจานสีกลาง) แทนท้องฟ้าไล่สี+ดาว — แสงตามช่วงเวลายังทับเหมือนเดิม */
export const PIXEL_BACKDROP = '#0a2f36';

/** ใช้ชุดพิกเซลไหม: ค่าเริ่มต้น = ใช้ | ?art=classic = ชุดเดิม | ?art=pixel = กลับมาพิกเซล (จำไว้ใน localStorage) */
export function wantsPixelArt() {
  if (typeof window === 'undefined') return false;
  try {
    const q = new URLSearchParams(window.location.search).get('art');
    if (q === 'pixel' || q === 'classic') {
      try { window.localStorage.setItem('ailife.art', q); } catch { /* โหมดส่วนตัว */ }
      return q === 'pixel';
    }
    // ค่าเริ่มต้น = ชุดพิกเซลธีมโอเอซิส (ผู้ใช้เลือก) — ชุดเดิมต้องขอเองด้วย ?art=classic
    return window.localStorage.getItem('ailife.art') !== 'classic';
  } catch {
    return true;
  }
}

// หาชิ้นแรกที่มีตามลำดับชื่อ (จำผลไว้ต่อชุดภาพ)
function firstOf(cacheKey, names) {
  if (!atlas) return null;
  let f = lookups.get(cacheKey);
  if (f === undefined) {
    f = null;
    for (const n of names) {
      f = atlas.frames.get(n) ?? null;
      if (f) break;
    }
    lookups.set(cacheKey, f);
  }
  return f;
}

// บ้านเดิม (เซฟก่อน §18) ใช้ภาพบ้านระดับที่ตรงกัน
const LEGACY_HOUSE = { hut: 1, stone_house: 2, mansion: 4 };

export function houseLevel(b) {
  if (!b) return 0;
  if (b.type === 'house') return Math.min(4, Math.max(1, Math.round(Number(b.level) || 1)));
  return LEGACY_HOUSE[b.type] || 0;
}

/**
 * ภาพอาคาร (b = อาคาร หรือชื่อชนิด) | lit = หน้าต่างเปิดไฟ (กลางคืนและมีคนอยู่)
 * ลำดับที่หา: ชื่อเฉพาะ (ระดับบ้าน / สีอาณาจักรของศาลากลาง) ก่อนชื่อทั่วไป แต่ละชื่อเลือกรุ่นตามฤดู/ไฟ
 */
export function buildingSprite(b, isWinter = false, lit = false) {
  if (!atlas || !b) return null;
  const type = typeof b === 'string' ? b : b.type;
  const level = typeof b === 'string' ? 0 : houseLevel(b);
  const kingdom = typeof b === 'string' ? '' : b.kingdom || '';
  const bases = [];
  if (level) for (let lv = level; lv >= 1; lv--) bases.push(`building.house.L${lv}`);
  else if (type === 'townhall') { if (kingdom) bases.push(`building.townhall.${kingdom}`); bases.push('building.townhall'); }
  else bases.push(`building.${type}`);
  const names = [];
  for (const base of bases) {
    const order = lit
      ? [isWinter && `${base}.winter.night`, `${base}.night`, isWinter && `${base}.winter`, base]
      : [isWinter && `${base}.winter`, base, isWinter && `${base}.winter.night`, `${base}.night`];
    for (const n of order) if (n) names.push(n);
  }
  return firstOf(`B|${type}|${level}|${kingdom}|${isWinter ? 1 : 0}|${lit ? 1 : 0}`, names);
}

// ---------------------------------------------------------------------------
// ตัวละคร: แผ่นละ 1 ตัว 6 ท่า (scripts/art/build-atlas.mjs charSheet) ทิศที่ไม่มีภาพใช้ภาพกลับซ้ายขวา
// ---------------------------------------------------------------------------
function idHash(id) {
  let h = 2166136261;
  const s = String(id ?? '');
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** ชนิดภาพตัวละคร: เด็ก → child | สมาชิกกิลด์ → adventurer | อาชีพ (ไม่มี = villager) */
export function characterKind(agent) {
  if (Number(agent?.age) < (SOCIETY.age?.adultAge ?? 15)) return 'child';
  if (agent?.inGuild) return 'adventurer';
  return agent?.profession || 'villager';
}

/**
 * ภาพตัวละคร | front = หันหน้า (dir SE/SW) | pose = 'idle' | 'walkA' | 'walkB'
 * หา: ชนิดตัวเอง → villager (ผู้ใหญ่ที่อาชีพนั้นยังไม่มีภาพ) | แบบคงที่ตาม id จากแบบที่มีภาพ | ท่าเดิน → ท่ายืน
 * ชนิดที่ไม่มีภาพเลย (เช่น เด็กก่อนมีภาพ child) = null → วาดเวกเตอร์
 */
// pose: 'idle' | 'walkA' | 'walkB' | 'workA' (ชุดพิกเซล 8 ท่า) — ท่าที่ไม่มีภาพใช้ท่ายืน
export function characterSprite(agent, front, pose = 'idle') {
  if (!atlas || !agent) return null;
  let kind = characterKind(agent);
  let variants = atlas.charVariants.get(kind);
  if (!variants && kind !== 'child') { kind = 'villager'; variants = atlas.charVariants.get(kind); }
  if (!variants) return null;
  const variant = variants[idHash(agent.id) % variants.length];
  const side = front ? 'front' : 'back';
  return firstOf(`C|${kind}|${variant}|${side}|${pose}`,
    pose === 'idle' ? [`char.${kind}.${variant}.${side}.idle`] : [`char.${kind}.${variant}.${side}.${pose}`, `char.${kind}.${variant}.${side}.idle`]);
}

/** ภาพตัวละครกลับซ้ายขวาไหม: ภาพหน้า = หันขวา (SE), ภาพหลัง = หันซ้าย (NW) */
export const characterFlip = (dir) => dir === 'SW' || dir === 'NE';

// ---------------------------------------------------------------------------
// ภูเขา: ภาพต่อช่อง เลือกตามตำแหน่งในเทือก + สุ่มคงที่จาก gx, gy
// ---------------------------------------------------------------------------
const MOUNTAIN_SETS = { peak: ['peakA', 'peakB', 'peakC'], hill: ['hillA', 'hillB'] };

/** ภาพช่องภูเขา (null = วาดแบบเวกเตอร์ mountain.js) | ช่องน้ำตกใช้ cliff_fall เท่านั้น (ไม่มีภาพ = เวกเตอร์ + สายน้ำเดิม) */
export function mountainSprite(grid, gx, gy) {
  if (!atlas) return null;
  const tile = grid?.[gx]?.[gy];
  if (!tile || tile.terrain !== 'mountain') return null;
  if (atlas.pixel) return pixelMountain(grid, gx, gy, tile);
  // น้ำตกที่สายน้ำมองเห็น (ช่องด้านหน้าไม่ใช่ภูเขาทั้งหมด) = cliff_fall | ช่องน้ำตกที่ถูกภูเขาด้านหน้าบังหมด = ภูเขาธรรมดา
  if (tile.hasWaterfall && !frontAllMountain(grid, gx, gy)) return spriteFrame('terrain.mountain.cliff_fall');
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && grid[gx + dx]?.[gy + dy]?.terrain === 'mountain') n++;
  const cls = n >= 6 ? 'peak' : 'hill';
  const h = (Math.imul(gx + 1, 73856093) ^ Math.imul(gy + 1, 19349663)) >>> 0;
  const order = cls === 'peak' ? ['peak', 'hill'] : ['hill', 'peak'];
  for (const c of order) {
    const set = MOUNTAIN_SETS[c];
    for (let i = 0; i < set.length; i++) {
      const f = spriteFrame(`terrain.mountain.${set[(h + i) % set.length]}`);
      if (f) return f;
    }
  }
  return null;
}

// ชุดพิกเซล: terrain.mountain.<canyon|highland>.<ชิ้น> — ที่ราบสูง = ยอดเทา/หิมะ | เขตอื่น (หุบผา ทะเลทราย …) = เมซาแดง
// ช่องด้านในเทือก (เพื่อนภูเขา ≥ 6) = ชิ้นสูง | ริม = ชิ้นต่ำ | น้ำตก = canyon.fall
const PIXEL_MOUNTAINS = {
  canyon: { peak: ['canyon.high'], hill: ['canyon.low'] },
  highland: { peak: ['highland.peak'], hill: ['highland.low', 'highland.ridge'] },
};
function pixelMountain(grid, gx, gy, tile) {
  if (tile.hasWaterfall && !frontAllMountain(grid, gx, gy)) {
    return spriteFrame('terrain.mountain.canyon.fall') || spriteFrame('terrain.mountain.highland.low');
  }
  const set = PIXEL_MOUNTAINS[biomeId(tile.biome) === 'highland' ? 'highland' : 'canyon'];
  let n = 0;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && grid[gx + dx]?.[gy + dy]?.terrain === 'mountain') n++;
  const h = (Math.imul(gx + 1, 73856093) ^ Math.imul(gy + 1, 19349663)) >>> 0;
  for (const cls of n >= 6 ? ['peak', 'hill'] : ['hill', 'peak']) {
    const list = set[cls];
    for (let i = 0; i < list.length; i++) {
      const f = spriteFrame(`terrain.mountain.${list[(h + i) % list.length]}`);
      if (f) return f;
    }
  }
  return null;
}

function frontAllMountain(grid, gx, gy) {
  return grid[gx + 1]?.[gy]?.terrain === 'mountain' && grid[gx]?.[gy + 1]?.terrain === 'mountain' && grid[gx + 1]?.[gy + 1]?.terrain === 'mountain';
}

/**
 * ภาพภูเขากลับซ้ายขวาไหม: cliff_fall (แอ่งน้ำอยู่หน้าขวาในภาพ) กลับเมื่อน้ำอยู่ด้านหน้าซ้าย (gy+1) แต่ไม่อยู่ด้านหน้าขวา (gx+1)
 * ชิ้นอื่นกลับตาม hash ของตำแหน่ง (เทือกเขาดูไม่ซ้ำกัน)
 */
export function mountainFlip(grid, gx, gy, f) {
  if (!f) return false;
  if (f.name === 'terrain.mountain.cliff_fall' || f.name === 'terrain.mountain.canyon.fall') {
    const isW = (x, y) => grid[x]?.[y]?.terrain === 'water';
    return isW(gx, gy + 1) && !isW(gx + 1, gy);
  }
  return ((Math.imul(gx + 7, 2654435761) ^ Math.imul(gy + 3, 40503)) >>> 3 & 1) === 1;
}

/** ภาพอาคารต้องกลับซ้ายขวาไหม (side จาก doorSide: 1 = ผนังขวา, -1 = ผนังซ้าย, 0 = ด้านหลัง/ไม่มี) */
export function spriteFlip(f, side) {
  if (!f || !f.door || !side) return false;
  return (f.door === 'L' && side === 1) || (f.door === 'R' && side === -1);
}

export function resourceSprite(type, isWinter = false) {
  if (!atlas) return null;
  const r = `resource.${type}`;
  // แหล่งปลาแบบแอนิเมชัน (f0..f3) ใช้ f1 เป็นตัวแทน (กรอบ hitTest / ธงว่ามีภาพ)
  const names = isWinter ? [`${r}.winter`, r, `${r}.f1`] : [r, `${r}.f1`];
  // ชนิดใหม่ที่ยังไม่มีภาพ (§20 date_palm/acacia/…): ใช้ภาพของ MAP_OBJECTS[type].look แทน
  const look = objectLook(type);
  if (look !== type) names.push(...(isWinter ? [`resource.${look}.winter`, `resource.${look}`] : [`resource.${look}`]));
  // ชุดพิกเซลไม่มีต้นโอ๊ก (เซฟเก่า): ใช้ต้นมะกอก
  if (type === 'oak') names.push('resource.olive');
  return firstOf(`R|${type}|${isWinter ? 1 : 0}`, names);
}

/** ชนิดภาพสำรองของวัตถุ (mapObjects.js look) — ชนิดที่ไม่รู้จักคืนตัวเอง */
export function objectLook(type) {
  return MAP_OBJECTS[type]?.look || type;
}

// ---------------------------------------------------------------------------
// แหล่งปลาเคลื่อนไหว: f1 กระโดดขึ้น 0.35 วิ → f2 ลอยกลางอากาศ 0.35 วิ → f3 หางจมน้ำ 0.5 วิ → f0 วงน้ำนิ่ง 1–3 วิ
// เฟสและช่วงพักต่างกันตามช่อง (ไม่กระโดดพร้อมกันทั้งทะเลสาบ) ใช้เวลาจริง ไม่แตะข้อมูลเกม
// ---------------------------------------------------------------------------
const FISH_STEPS = [['f1', 0.35], ['f2', 0.35], ['f3', 0.5]];

/** ชิ้นภาพแหล่งปลาเฟรมนี้ของช่อง (gx, gy) หรือ null (ไม่มีภาพแอนิเมชัน → ใช้ resourceSprite) */
export function fishSpotFrame(gx, gy, now = performance.now()) {
  if (!atlas || !atlas.frames.has('resource.fish_spot.f1')) return null;
  const h = (Math.imul(gx + 11, 2654435761) ^ Math.imul(gy + 5, 40503)) >>> 0;
  const rest = 1 + (h % 2000) / 1000;
  const period = 1.2 + rest;
  let t = ((now / 1000 + (h % 9973) / 997) % period + period) % period;
  for (const [f, d] of FISH_STEPS) {
    if (t < d) return atlas.frames.get(`resource.fish_spot.${f}`) || null;
    t -= d;
  }
  return atlas.frames.get('resource.fish_spot.f0') || atlas.frames.get('resource.fish_spot.f3') || null;
}

/** แหล่งปลากำลังพัก (ปลาอยู่ใต้น้ำ → ตัววาดแสดงเงาปลาว่าย ให้ผู้เล่นเห็นจุดตกปลาตลอด) */
export function fishSpotResting(gx, gy, now = performance.now()) {
  const f = fishSpotFrame(gx, gy, now);
  return !!f && f.name === 'resource.fish_spot.f0';
}

/** เงาปลาใต้น้ำ: ว่ายไปกลับตามแนวนอน (หน่วยโลก เทียบกลางผิวน้ำ) → { dx, dy, dir } dir 1 = หันขวา */
export function fishShadowPose(gx, gy, t) {
  const ph = gx * 1.7 + gy * 2.3;
  const a = t * 0.9 + ph;
  // ระยะว่าย ±3.5 + หาง 10.5 = อยู่ในกรอบซ่อมผิวน้ำของ Canvas2D (±14) พอดี
  return { dx: Math.sin(a) * 3.5, dy: Math.sin(t * 0.45 + ph) * 1.2, dir: Math.cos(a) >= 0 ? 1 : -1 };
}

/** วาดเงาปลา (หันขวา) ที่ (0, 0) ลง ctx — ใช้ทั้ง Canvas2D และ texture ของ Pixi */
export function drawFishShadow(ctx) {
  ctx.fillStyle = 'rgba(4, 38, 70, 0.42)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 7, 2.8, 0, 0, Math.PI * 2);
  ctx.moveTo(-5.5, 0); ctx.lineTo(-10.5, -3.2); ctx.lineTo(-9.5, 0); ctx.lineTo(-10.5, 3.2); ctx.closePath();
  ctx.fill();
}

// ---------------------------------------------------------------------------
// พื้นผิวพื้น/น้ำ (scripts/art/build-ground.mjs → /assets/ground/ground.json) ปูแบบพิกัดโลก ต่อกันไร้รอยข้ามช่อง
// ไม่ได้โหลด / โหลดไม่สำเร็จ = สีเรียบเดิม
// ---------------------------------------------------------------------------
let ground = null;

/** โหลดพื้นผิวพื้น (เรียกครั้งเดียวตอนเริ่มเกม) คืน true เมื่อพร้อม */
export async function loadGroundTextures(url) {
  if (typeof window === 'undefined' || !url) return false;
  try {
    const base = new URL(url, window.location.href);
    const res = await fetch(base.href, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const m = await res.json();
    const images = new Map();
    await Promise.all(Object.entries(m.textures || {}).map(async ([name, t]) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = new URL(`${t.file}${t.v ? `?v=${t.v}` : ''}`, base).href;
      await img.decode();
      images.set(name, img);
    }));
    const size = Number(m.size) > 0 ? Number(m.size) : 512;
    const tiles = Number(m.tilesPerRepeat) > 0 ? Number(m.tilesPerRepeat) : 4;
    // พิกเซลพื้นผิว (s, t) → ช่อง (u, v) = (s, t)·tiles/size → โลก x = (u − v)·32, y = (u + v)·16
    const k = tiles / size;
    ground = { images, size, matrix: [32 * k, 16 * k, -32 * k, 16 * k, 0, 0] };
    version++;
    return true;
  } catch (err) {
    console.warn(`[ground] โหลด ${url} ไม่ได้ ใช้สีพื้นเดิม`, err);
    return false;
  }
}

/**
 * โหลดภาพทั้งหมดของเกม (atlas วัตถุ + พื้นผิวพื้น) | ชุดพิกเซล (ค่าเริ่มต้น, wantsPixelArt) = atlas พิกเซลชุดเดียว
 * (พื้นเป็นภาพช่องใน atlas ไม่ใช้พื้นผิวเดิม) โหลดไม่ได้ = กลับชุดเดิม
 */
export async function loadGameArt(base = '/assets') {
  if (wantsPixelArt()) {
    unloadGroundTextures();
    if (await loadSpriteAtlas(`${base}/pixel/atlas.json`)) return [true, false];
  }
  return Promise.all([loadSpriteAtlas(`${base}/sprites/atlas.json`), loadGroundTextures(`${base}/ground/ground.json`)]);
}

export function unloadGroundTextures() {
  if (!ground) return;
  ground = null;
  version++;
}

export function groundImage(name) {
  return ground ? ground.images.get(name) ?? null : null;
}

/** [a, b, c, d, tx, ty]: พิกเซลพื้นผิว → พิกัดโลก (ใช้กับ Pixi fill matrix และ CanvasPattern.setTransform) */
export function groundMatrix() {
  return ground ? ground.matrix : null;
}

/** พื้นผิวของหน้าบนช่อง (null = สีเรียบ): หญ้าตาม biome / หิมะ (ฤดูหนาว) / น้ำ / ลาน */
export function groundTextureName(tile, isWinter) {
  if (!ground || !tile) return null;
  let name = null;
  if (tile.terrain === 'water') name = 'water';
  else if (tile.terrain === 'grass') {
    if (tile.reserved === 'plaza') name = 'plaza';
    else if (isWinter) name = 'snow';
    else name = biomeLook(tile.biome).tex; // เขต §20 → พื้นผิวเดิมชั่วคราว (null = สีเรียบของเขต)
  }
  return name && ground.images.has(name) ? name : null;
}

export function monsterSprite(type) {
  return atlas ? firstOf(`M|${type}`, [`monster.${type}`, `monster.${type}.f1`]) : null;
}

/** เฟรมมอนสเตอร์ตามท่า (monsterAnim frame: 'f1' | 'f2' | 'attack') ไม่มีภาพท่านั้น = ภาพหลัก */
export function monsterFrame(type, frame = 'f1') {
  if (!atlas) return null;
  if (frame === 'f2' || frame === 'attack') {
    const f = firstOf(`M|${type}|${frame}`, frame === 'attack' ? [`monster.${type}.attack`, `monster.${type}.f2`] : [`monster.${type}.f2`]);
    if (f) return f;
  }
  return monsterSprite(type);
}

// ---------------------------------------------------------------------------
// พื้นชุดพิกเซล: ภาพช่อง 32×20 พิกเซลศิลป์ (หน้าบน 32×16 + ด้านข้าง 4) จุดยึด = กลางหน้าบน = กลางช่อง (x, y + 16)
// ---------------------------------------------------------------------------
/** ชื่อเขตที่มีภาพ (ชื่อเดิม mint/amber ผ่าน LEGACY_BIOME | ไม่รู้จัก = oasis) */
function biomeId(b) {
  if (BIOMES[b]) return b;
  return LEGACY_BIOME[b] || 'oasis';
}

/** ภาพช่องพื้นของช่อง (ไม่ใช่น้ำ) หรือ null | แบบ v1 50% · v2 25% · v3 25% คงที่ตามช่อง | ฤดูหนาวใช้ .winter ถ้ามี */
export function groundTileFrame(tile, gx, gy, isWinter = false) {
  if (!atlas?.pixel || !tile) return null;
  const b = tile.reserved === 'plaza' ? 'plaza' : biomeId(tile.biome);
  const h = (Math.imul(gx + 3, 2246822519) ^ Math.imul(gy + 7, 3266489917)) >>> 0;
  const v = [1, 1, 2, 3][(h >>> 13) & 3];
  const names = [`tile.${b}.v${v}`, `tile.${b}.v1`, 'tile.oasis.v1'];
  // หน้าหนาวมี v1–v2 (v3 ใช้ v2)
  if (isWinter) names.unshift(`tile.${b}.v${v}.winter`, `tile.${b}.v${v === 3 ? 2 : 1}.winter`, `tile.${b}.v1.winter`);
  return firstOf(`T|${b}|${v}|${isWinter ? 1 : 0}`, names);
}

// ขอบเขตหยัก (build-atlas "edges"): edge.<เขตข้างเคียง>.<ด้าน>.<k>[.winter] วาดทับช่องนี้เมื่อเขตข้างเคียงลำดับสูงกว่า
// ด้าน (แบบ shore.js): บนขวา gy-1 = 1 | บนซ้าย gx-1 = 2 | ล่างขวา gx+1 = 4 | ล่างซ้าย gy+1 = 8 | ลาน/น้ำไม่มีขอบหยัก
const EDGE_DIRS = [[0, -1, 1], [-1, 0, 2], [1, 0, 4], [0, 1, 8]];
const edgeVariant = (gx, gy, bit) => ((Math.imul(gx + 13, 2654435761) ^ Math.imul(gy + 29, 40503) ^ Math.imul(bit, 97)) >>> 7) & 1;

/** ชิ้นขอบหยักที่ต้องวาดทับช่อง (gx, gy) ใส่ลง out (ใช้ array เดิมซ้ำได้) | fog = ไม่บอกเขตของช่องที่ยังไม่สำรวจ */
export function groundEdgeFrames(grid, gx, gy, isWinter = false, fog = false, out = []) {
  out.length = 0;
  const rank = atlas?.pixel ? atlas.edgeRank : null;
  if (!rank || rank.size === 0) return out;
  const t = grid[gx]?.[gy];
  if (!t || t.terrain === 'water' || t.reserved === 'plaza') return out;
  const mine = rank.get(biomeId(t.biome)) ?? -1;
  for (const [dx, dy, bit] of EDGE_DIRS) {
    const n = grid[gx + dx]?.[gy + dy];
    if (!n || n.terrain === 'water' || n.reserved === 'plaza' || (fog && !n.explored)) continue;
    const nb = biomeId(n.biome);
    if ((rank.get(nb) ?? -1) <= mine) continue;
    const name = `edge.${nb}.${bit}.${edgeVariant(gx, gy, bit)}`;
    const f = firstOf(`E|${name}|${isWinter ? 1 : 0}`, isWinter ? [`${name}.winter`, name] : [name]);
    if (f) out.push(f);
  }
  return out;
}

/** ชิ้นฟองตลิ่งพิกเซลของช่องน้ำตาม mask (shore.js) ใส่ลง out | phase = เฟรมน้ำ (ฟองสลับลายตามคลื่น) */
export function shoreFoamFrames(mask, gx, gy, phase = 0, out = []) {
  out.length = 0;
  if (!atlas?.pixel || !mask) return out;
  for (const [, , bit] of EDGE_DIRS) {
    if (!(mask & bit)) continue;
    const f = spriteFrame(`foam.${bit}.${(edgeVariant(gx, gy, bit) + phase) & 1}`);
    if (f) out.push(f);
  }
  return out;
}

/** เฟรมผิวน้ำปัจจุบัน 0..2 (ใช้สลับลายฟองให้ตรงจังหวะคลื่น) */
export const waterPhase = (t) => Math.floor(t / WATER_FRAME_S) % 3;

const WATER_FRAME_S = 0.55;
/** ภาพผิวน้ำเฟรมปัจจุบัน (t = วินาที) — ฤดูหนาวเป็นน้ำแข็งนิ่ง (tile.water.f1.winter) */
export function waterTileFrame(t, isWinter = false) {
  if (!atlas?.pixel) return null;
  if (isWinter) {
    const ice = firstOf('W|ice', ['tile.water.f1.winter']);
    if (ice) return ice;
  }
  const k = 1 + (Math.floor(t / WATER_FRAME_S) % 3);
  return firstOf(`W|${k}`, [`tile.water.f${k}`, 'tile.water.f1']);
}

export function dropSprite(tier) {
  return atlas ? firstOf(`D|${tier}`, [`drop.${tier}`, 'drop']) : null;
}

/** วาดชิ้นภาพให้จุดยึดอยู่ที่ (x, y) ในพิกัดโลก (ใช้ได้ทั้ง canvas หลักและ canvas ของ TextureCache) flip = กลับซ้ายขวารอบจุดยึด */
export function drawSprite(ctx, f, x, y, flip = false) {
  const prevQ = ctx.imageSmoothingQuality;
  // พิกเซลอาร์ต: ขยาย ≥ 1 เท่า = nearest (ขอบพิกเซลคม) | ย่อเล็กกว่าภาพจริง (ซูมออกมาก) = เกลี่ยแบบเดิม ไม่ให้ลายแตก
  // f.nearest = ชิ้นพิกเซลนอก atlas (ภาพสำรองของ warArt.js)
  ctx.imageSmoothingEnabled = !((f.nearest || (atlas?.pixel && f.image === atlas.image)) && pixelScale(ctx, f) >= 0.99);
  ctx.imageSmoothingQuality = 'high';
  if (flip) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(-1, 1);
    ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, f.left, f.top, f.width, f.height);
    ctx.restore();
  } else {
    ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, x + f.left, y + f.top, f.width, f.height);
  }
  ctx.imageSmoothingQuality = prevQ;
}

// พิกเซลจอต่อพิกเซลภาพของ ctx ตอนนี้
function pixelScale(ctx, f) {
  const m = ctx.getTransform();
  return Math.hypot(m.a, m.b) / f.scale;
}

// ค่าความทึบ (alpha) ของ atlas ทั้งภาพ อ่านครั้งเดียวเมื่อ hitTest ต้องใช้ (คลิกโดนเฉพาะส่วนที่มีภาพจริง ไม่ใช่กรอบสี่เหลี่ยม)
let alphaMap = null;
function atlasAlpha() {
  if (!atlas) return null;
  if (alphaMap && alphaMap.atlas === atlas) return alphaMap;
  try {
    const img = atlas.image;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    const a = new Uint8Array(c.width * c.height);
    for (let i = 0, j = 3; i < a.length; i++, j += 4) a[i] = data[j];
    alphaMap = { atlas, w: c.width, h: c.height, a };
  } catch {
    alphaMap = { atlas, w: 0, h: 0, a: null };
  }
  return alphaMap;
}

/**
 * ความทึบ 0–255 ของชิ้นภาพที่จุด (lx, ly) เทียบจุดยึด (หน่วยโลก) | flip = ภาพกลับซ้ายขวา
 * คืน -1 ถ้าอ่านค่าไม่ได้ (ให้ผู้เรียกใช้กรอบสี่เหลี่ยมแทน)
 */
export function spriteAlphaAt(f, lx, ly, flip = false) {
  const m = atlasAlpha();
  if (!m || !m.a) return -1;
  const u = flip ? -lx : lx;
  const px = Math.floor(f.sx + (u - f.left) * f.scale);
  const py = Math.floor(f.sy + (ly - f.top) * f.scale);
  if (px < f.sx || py < f.sy || px >= f.sx + f.sw || py >= f.sy + f.sh) return 0;
  return m.a[py * m.w + px];
}

/** กรอบชิ้นภาพเทียบมุมบนของช่อง (จุดยึดอยู่ที่ y + oy) สำหรับ hitTest / กรอบ texture */
export function spriteBox(f, oy = 16, flip = false) {
  const x0 = flip ? -(f.left + f.width) : f.left;
  return { x0, x1: x0 + f.width, y0: oy + f.top, y1: oy + f.top + f.height };
}
