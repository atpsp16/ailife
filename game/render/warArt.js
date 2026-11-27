import { spriteFrame } from '@/game/render/assets';

// ============================================================================
// ภาพพิกเซลของรอบสงคราม/ชัยชนะ (docs/ENGINE.md §21)
// - ใช้ชิ้นใน atlas ก่อน (Codex: fx.war.flag.f1–f3, fx.battle.f1–f3, fx.dust.f1–f4, fx.firework.f1–f5, fx.smoke.f1–f4)
// - ไม่มีชิ้นใน atlas (ยังไม่ได้วาด / ชุดภาพเดิม) = ภาพสำรองที่วาดด้วยโค้ดทีละพิกเซลด้วยสีจากจานสีกลาง
//   รวมเป็นแผ่นเดียว (texture เดียวใน Pixi) | ขนาด/จุดยึดเท่ากับสเปกที่สั่ง Codex จึงสลับกันได้โดยไม่ต้องแก้ตัววาด
// - รูปแบบชิ้นเหมือน assets.js (sx/sy/sw/sh ในภาพ, left/top/width/height เป็นหน่วยโลก เทียบจุดยึด) + nearest
// ============================================================================

// 1 พิกเซลศิลป์ = 2 หน่วยโลก (เท่าชุดพิกเซล atlas scale 0.5)
const SCALE = 0.5;

// สีจากจานสีกลาง (scripts/art/source-pixel/palette.json)
const K = {
  k: '#2a1a10', w: '#6b3f22', W: '#a0612f', r: '#8a1c2a', R: '#d6334a', c: '#fff0cf',
  y: '#c47e14', Y: '#f4c02f', L: '#ffd95a', s: '#a8a097', S: '#ece7e2', h: '#ffffff',
  q: '#4f4a48', Q: '#7a736c', d: '#d6cfc4', e: '#ece7e2',
};

class Pix {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.p = new Array(w * h).fill(null);
  }

  set(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.p[y * this.w + x] = c;
  }

  get(x, y) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h ? this.p[y * this.w + x] : null;
  }

  line(x0, y0, x1, y1, c) {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
    for (let i = 0; i <= n; i++) this.set(x0 + (x1 - x0) * (i / (n || 1)), y0 + (y1 - y0) * (i / (n || 1)), c);
  }

  /** วงกลมทึบ สีตามตำแหน่งในวง (color(dx, dy, r)) */
  disc(cx, cy, r, color) {
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r * r) this.set(x, y, typeof color === 'function' ? color(dx, dy, r) : color);
      }
    }
  }

  /** เส้นขอบ 1 พิกเซลรอบส่วนที่มีสี (4 ทิศ) */
  outline(c) {
    const add = [];
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (this.get(x, y)) continue;
        if (this.get(x - 1, y) || this.get(x + 1, y) || this.get(x, y - 1) || this.get(x, y + 1)) add.push(x, y);
      }
    }
    for (let i = 0; i < add.length; i += 2) this.set(add[i], add[i + 1], c);
  }
}

// ---------------------------------------------------------------------------
// ภาพสำรองแต่ละชิ้น → { pix, ax, ay } (ax/ay = จุดยึดในพิกเซลศิลป์)
// ---------------------------------------------------------------------------

// ธงสงคราม 13×23: เสาไม้ซ้าย ผืนแดงมีดาบไขว้สีครีม โบก 3 เฟรม | จุดยึด = โคนเสา
function flag(f) {
  const p = new Pix(13, 23);
  p.set(2, 1, K.L);
  for (let y = 2; y <= 21; y++) p.set(2, y, y % 5 === 0 ? K.W : K.w);
  const dyOf = (i) => Math.round(Math.sin(i * 0.8 - f * 2.1) * (i / 8) * 1.4);
  for (let i = 0; i <= 8; i++) {
    const x = 3 + i, dy = dyOf(i);
    for (let y = 2; y <= 8; y++) p.set(x, y + dy, y === 2 || y === 8 || i === 8 ? K.r : K.R);
  }
  for (const [i, y] of [[3, 4], [5, 4], [4, 5], [3, 6], [5, 6]]) p.set(3 + i, y + dyOf(i), K.c);
  p.outline(K.k);
  return { pix: p, ax: 2.5, ay: 22 };
}

// ดาบ 1 เล่ม: ด้ามจาก (x0, y0) ไปปลาย (x1, y1)
function sword(p, x0, y0, x1, y1) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  const ux = (x1 - x0) / n, uy = (y1 - y0) / n;
  p.set(x0, y0, K.L);
  p.set(x0 + ux, y0 + uy, K.w);
  p.set(x0 + ux * 2, y0 + uy * 2, K.w);
  // กระบังตั้งฉากกับใบดาบ
  const gx = x0 + ux * 3, gy = y0 + uy * 3;
  p.set(gx, gy, K.Y);
  p.set(gx - uy * 1.4, gy + ux * 1.4, K.Y);
  p.set(gx + uy * 1.4, gy - ux * 1.4, K.Y);
  p.line(x0 + ux * 4, y0 + uy * 4, x1, y1, K.S);
}

// ดาบไขว้ปะทะ 17×17: f1 เข้าหากัน · f2 ไขว้ + ประกาย · f3 ไขว้ ประกายจาง | จุดยึด = กลาง
function battle(f) {
  const p = new Pix(17, 17);
  if (f === 0) {
    sword(p, 2, 14, 6, 3);
    sword(p, 14, 14, 10, 3);
  } else {
    sword(p, 3, 13, 13, 3);
    sword(p, 13, 13, 3, 3);
  }
  p.outline(K.k);
  if (f === 1) {
    p.set(8, 8, K.h);
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      p.set(8 + dx, 8 + dy, K.h);
      p.set(8 + dx * 2, 8 + dy * 2, K.L);
      p.set(8 + dx * 3, 8 + dy * 3, K.Y);
    }
  } else if (f === 2) {
    for (const [x, y, c] of [[8, 2, K.L], [3, 8, K.Y], [13, 8, K.L], [8, 13, K.Y], [8, 8, K.L]]) p.set(x, y, c);
  }
  return { pix: p, ax: 8.5, ay: 8.5 };
}

// ฝุ่นควันรบ 25×15 ก้นแบน: f1 ก้อนเล็ก · f2 ฟุ้งใหญ่ · f3 แตก 3 ก้อน · f4 จาง | จุดยึด = กลางก้น
const DUST = [
  [[9, 11, 2.5], [15, 11.5, 2]],
  [[7, 10.5, 3.5], [17, 10.5, 3.5], [12, 9, 4.5], [12, 5.5, 3]],
  [[12, 11, 2], [6, 8, 3], [18, 8, 3], [12, 5, 3.2]],
  [[5, 6, 1.8], [12, 3, 2], [19, 6, 1.8]],
];
function dust(f) {
  const p = new Pix(25, 15);
  const shade = (dx, dy, r) => (dx + dy < -r * 0.6 ? K.e : dy > r * 0.4 ? K.s : K.d);
  for (const [cx, cy, r] of DUST[f]) p.disc(cx, cy, r, f === 3 ? (dx, dy) => (dy > 0 ? K.d : K.e) : shade);
  for (let x = 0; x < 25; x++) p.set(x, 14, null);
  p.outline(f === 3 ? K.s : K.Q);
  for (let x = 0; x < 25; x++) p.set(x, 14, null);
  return { pix: p, ax: 12.5, ay: 14 };
}

// ควันจากอาคารเสียหาย 11×17 ไม่มีขอบ: 3 ก้อนไล่ขึ้น (วนต่อกัน 4 เฟรม) | จุดยึด = กลางล่าง
function smoke(f) {
  const p = new Pix(11, 17);
  for (let k = 0; k < 3; k++) {
    const t = ((k * 4 + f) % 12) / 12; // 0 = ล่าง → 1 = บน
    const cy = 14.5 - t * 12, cx = 5 + Math.sin((k * 4 + f) * 0.9) * 1.6, r = 1.4 + t * 1.8;
    p.disc(cx, cy, r, (dx, dy) => (t > 0.55 ? (dy < 0 ? K.d : K.s) : dy < 0 ? K.Q : K.q));
  }
  return { pix: p, ax: 5.5, ay: 16 };
}

// พลุ 25×25 สีขาว/ครีมเท่านั้น (ตัววาดย้อมสี) ไม่มีขอบ: f1 จุดไฟ+หาง · f2 ดาวเล็ก · f3 วงเต็ม · f4 ร่วง · f5 เหลือประกาย | จุดยึด = กลาง
function firework(f) {
  const p = new Pix(25, 25);
  const C0 = 12, ray = (n, r, c, dy = 0, rot = 0) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rot;
      p.set(C0 + Math.cos(a) * r, C0 + Math.sin(a) * r + dy, c);
    }
  };
  if (f === 0) {
    p.set(C0, C0 - 1, K.h); p.set(C0, C0, K.h); p.set(C0, C0 + 1, K.c); p.set(C0, C0 + 3, K.c);
  } else if (f === 1) {
    p.set(C0, C0, K.h);
    ray(8, 1.5, K.h); ray(8, 3, K.c);
  } else if (f === 2) {
    ray(6, 4, K.c, 0, 0.5); ray(12, 6.5, K.c); ray(12, 8.5, K.h); ray(12, 10, K.c);
  } else if (f === 3) {
    ray(12, 7, K.c, 1); ray(12, 9.5, K.h, 2.5); ray(12, 10.5, K.c, 3.5, 0.26);
  } else {
    ray(6, 10.5, K.c, 4.5, 0.2); p.set(C0 - 6, C0 + 6, K.h); p.set(C0 + 7, C0 + 5, K.h);
  }
  return { pix: p, ax: 12.5, ay: 12.5 };
}

const FALLBACK = {
  'fx.war.flag': [3, flag],
  'fx.battle': [3, battle],
  'fx.dust': [4, dust],
  'fx.smoke': [4, smoke],
  'fx.firework': [5, firework],
};

// ---------------------------------------------------------------------------
// แผ่นภาพสำรอง (สร้างครั้งแรกที่ใช้ บนเบราว์เซอร์เท่านั้น)
// ---------------------------------------------------------------------------
let sheet;

function buildSheet() {
  if (typeof document === 'undefined') return null;
  const parts = [];
  for (const [base, [n, fn]] of Object.entries(FALLBACK)) {
    for (let i = 0; i < n; i++) parts.push({ name: `${base}.f${i + 1}`, ...fn(i) });
  }
  // วางเรียงเป็นแถว เว้น 1 พิกเซล
  const W = 128;
  let x = 0, y = 0, rowH = 0;
  for (const it of parts) {
    if (x + it.pix.w > W) { x = 0; y += rowH + 1; rowH = 0; }
    it.x = x; it.y = y;
    x += it.pix.w + 1;
    rowH = Math.max(rowH, it.pix.h);
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = y + rowH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const frames = new Map();
  for (const it of parts) {
    const { pix } = it;
    for (let py = 0; py < pix.h; py++) {
      for (let px = 0; px < pix.w; px++) {
        const c = pix.p[py * pix.w + px];
        if (!c) continue;
        ctx.fillStyle = c;
        ctx.fillRect(it.x + px, it.y + py, 1, 1);
      }
    }
    frames.set(it.name, {
      name: `war-fallback:${it.name}`, image: canvas, scale: SCALE, nearest: true, fallback: true,
      sx: it.x, sy: it.y, sw: pix.w, sh: pix.h,
      left: -it.ax / SCALE, top: -it.ay / SCALE, width: pix.w / SCALE, height: pix.h / SCALE,
    });
  }
  return { canvas, frames };
}

/** ชิ้นภาพสงคราม name (เช่น 'fx.dust.f2'): atlas ก่อน ไม่มี = ภาพสำรอง | null = วาดไม่ได้ (ฝั่ง server) */
export function warFrame(name) {
  const f = spriteFrame(name);
  if (f) return f;
  if (sheet === undefined) sheet = buildSheet();
  return sheet ? sheet.frames.get(name) ?? null : null;
}

/** จำนวนเฟรมของชุด (ตามภาพสำรอง — Codex วาดจำนวนเท่ากัน) */
export const warFrameCount = (base) => FALLBACK[base]?.[0] ?? 0;
