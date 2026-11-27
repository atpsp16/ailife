import { EVENTS, on } from '@/game/core/events';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { townhallLabelTop } from '@/game/world/render/objects';
import { warMarkerLift } from '@/game/render/warOverlay';

// ============================================================================
// ฟองคำพูดเหนือศาลากลางของอาณาจักรที่เพิ่งพูด (แชท AI และแชทผู้เล่น — ENGINE.md §17)
// - ฟังข้อความแชทใหม่จาก EVENTS.CHAT (ทั้งโหมดคนเดียวและออนไลน์ส่ง event นี้ตอนมีรายการใหม่ใน gameState.aiChatLogs)
//   โหลดเซฟ/เชื่อมต่อใหม่ไม่ส่ง event → ไม่โผล่ฟองของข้อความเก่า
// - เมืองละ 1 ฟอง (ข้อความใหม่แทนของเดิม) แสดง 8 วินาทีจริง ค่อยๆ ปรากฏ/จางหาย
// - ข้อความตัดเหลือ ~40 ตัว (นับตามตัวอักษรที่เห็น สระ/วรรณยุกต์ไทยไม่แยกจากพยัญชนะ)
// - ฟองผู้เล่น (fromPlayer) สีเหลืองอำพันพร้อมชื่อผู้เล่น ฟอง AI สีขาวขอบสีอาณาจักร
// - ขนาดคงที่บนจอ (อ่านได้ทุกระดับซูม) หลายเมืองพูดพร้อมกันแล้วชนกัน → ดันฟองที่อยู่สูงกว่าขึ้นไป
//   หางชี้ลงไปที่ศาลากลางของตัวเองเสมอ | ศาลากลางนอกจอหรืออยู่ในหมอก = ไม่วาด
// ใช้ร่วมกันทั้ง Canvas2D (scene.js) และ Pixi (PixiWorldRenderer.js) — รูปฟองวาดลง canvas ชุดเดียวกัน
// ============================================================================

export const BUBBLE_SHOW_MS = 8000;
const FADE_IN_MS = 180;
const FADE_OUT_MS = 700;
export const BUBBLE_MAX_CHARS = 40;
const NAME_MAX_CHARS = 14;
const FONT_PX = 13;
const FONT_FAMILY = "system-ui, 'Leelawadee UI', 'Noto Sans Thai', sans-serif";
const TEXT_FONT = `500 ${FONT_PX}px ${FONT_FAMILY}`;
const NAME_FONT = `700 ${FONT_PX}px ${FONT_FAMILY}`;
const PAD_X = 9;
const PAD_Y = 5;
const RADIUS = 9;
const BORDER = 1.5;
const MAX_W = 360;
const TAIL = 8;
const GAP = 4;
const EDGE = 4;
// จุดชี้ = เหนือป้ายชื่อศาลากลาง ANCHOR_GAP หน่วยโลก (ป้ายอยู่เหนือยอดอาคาร — objects.js townhallLabelTop)
const ANCHOR_GAP = 3;

const STYLE = {
  ai: { bg: '#f8fafc', text: '#0f172a' },
  player: { bg: '#fef3c7', text: '#78350f', border: '#f59e0b', name: '#b45309' },
};

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('th', { granularity: 'grapheme' }) : null;

/** ตัดข้อความเหลือ max ตัวอักษรที่เห็น (ช่องว่างหลายตัว/ขึ้นบรรทัดใหม่ = ช่องว่างเดียว) */
export function shortenChat(text, max = BUBBLE_MAX_CHARS) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const parts = segmenter ? Array.from(segmenter.segment(s), (x) => x.segment) : Array.from(s);
  return parts.length > max ? `${parts.slice(0, max - 1).join('').trimEnd()}…` : s;
}

class ChatBubbles {
  constructor() {
    /** kingdomId → ฟอง { kingdomId, text, name, fromPlayer, color, born, canvas, w, h } */
    this.byKingdom = new Map();
    this.attached = false;
  }

  /** เริ่มฟัง event (เรียกได้หลายครั้ง ทำครั้งเดียว) */
  attach() {
    if (this.attached) return;
    this.attached = true;
    on(EVENTS.CHAT, (e) => this.add(e?.entry));
    on(EVENTS.WORLD_RESET, () => this.byKingdom.clear());
  }

  add(entry, now = performance.now()) {
    const kingdomId = entry?.kingdomId;
    if (!kingdomId || !KINGDOM_SPAWNS[kingdomId]) return;
    const text = shortenChat(entry.message);
    if (!text) return;
    const fromPlayer = !!entry.fromPlayer;
    this.byKingdom.set(kingdomId, {
      kingdomId,
      text,
      name: fromPlayer && entry.author ? shortenChat(entry.author, NAME_MAX_CHARS) : '',
      fromPlayer,
      color: entry.color || KINGDOM_SPAWNS[kingdomId].color || '#94a3b8',
      born: now,
      canvas: null,
      w: 0,
      h: 0,
    });
  }

  clear() {
    this.byKingdom.clear();
  }

  /**
   * ฟองที่ต้องวาดเฟรมนี้ (พิกัดจอ): [{ b, x, y, w, h, alpha, ax, ay, tx }]
   * (x, y) = มุมซ้ายบนของรูปฟอง (b.canvas ขนาด w×h หน่วย CSS px) | (ax, ay) = ปลายหาง | tx = ตำแหน่งโคนหางบนขอบล่างฟอง
   */
  layout(camera, width, height, grid, fog, now = performance.now()) {
    const out = [];
    if (this.byKingdom.size === 0 || !camera) return out;
    const z = camera.zoom > 0 ? camera.zoom : 1;
    for (const [id, b] of this.byKingdom) {
      const age = now - b.born;
      if (age >= BUBBLE_SHOW_MS || age < 0) {
        this.byKingdom.delete(id);
        continue;
      }
      const s = KINGDOM_SPAWNS[id];
      if (!s) continue;
      if (fog && grid?.[s.gx]?.[s.gy] && !grid[s.gx][s.gy].explored) continue;
      const ax = width / 2 + camera.x + (s.gx - s.gy) * 32 * z;
      // เมืองในสงคราม: ธง + ป้ายนับถอยหลังอยู่เหนือป้ายชื่อ (warOverlay.js) → ฟองยกขึ้นพ้นธง
      const ay = camera.y + ((s.gx + s.gy) * 16 + townhallLabelTop(id) - ANCHOR_GAP) * z - warMarkerLift(id);
      if (ax < -MAX_W / 2 || ax > width + MAX_W / 2 || ay < 0 || ay > height + 40) continue;
      if (!ensureCanvas(b)) continue;
      const alpha = Math.min(1, age / FADE_IN_MS, (BUBBLE_SHOW_MS - age) / FADE_OUT_MS);
      const x = Math.round(Math.min(Math.max(ax - b.w / 2, EDGE), width - EDGE - b.w));
      const y = Math.round(ay - TAIL - b.h);
      out.push({ b, x, y, w: b.w, h: b.h, alpha, ax, ay, tx: 0 });
    }
    // ชนกัน: ฟองที่ชี้ต่ำกว่า (ใกล้กล้องกว่า) อยู่ที่เดิม ฟองที่สูงกว่าถูกดันขึ้นไปจนไม่ทับ
    out.sort((p, q) => q.ay - p.ay || (p.b.kingdomId < q.b.kingdomId ? -1 : 1));
    for (let i = 1; i < out.length; i++) {
      const a = out[i];
      for (let guard = 0; guard < 16; guard++) {
        let hit = null;
        for (let j = 0; j < i; j++) {
          const o = out[j];
          if (a.x < o.x + o.w + GAP && a.x + a.w + GAP > o.x && a.y < o.y + o.h + GAP && a.y + a.h + GAP > o.y) { hit = o; break; }
        }
        if (!hit) break;
        a.y = hit.y - a.h - GAP;
      }
    }
    for (const p of out) p.tx = Math.min(Math.max(p.ax, p.x + RADIUS + 5), p.x + p.w - RADIUS - 5);
    return out;
  }
}

export const chatBubbles = new ChatBubbles();
// ฟังตั้งแต่โหลดโมดูล (ข้อความที่มาก่อนวาดเฟรมแรกไม่หาย) ตัววาดเรียก attach() ซ้ำได้
chatBubbles.attach();

/** สีหางฟอง (สีขอบ) */
export function bubbleTailColor(b) {
  return b.fromPlayer ? STYLE.player.border : b.color;
}

/** จุดสามเหลี่ยมของหาง: โคนกว้าง 10px ที่ขอบล่างฟอง ปลายที่ศาลากลาง */
export function bubbleTailPoints(p) {
  const by = p.y + p.h - BORDER;
  return [p.tx - 5, by, p.tx + 5, by, p.ax, p.ay];
}

/** วาดฟอง (Canvas2D) จากผลของ layout() — Pixi ใช้ canvas เดียวกันเป็น texture */
export function drawBubbles(ctx, placed) {
  if (placed.length === 0) return;
  ctx.save();
  for (const p of placed) {
    ctx.globalAlpha = p.alpha;
    const t = bubbleTailPoints(p);
    ctx.fillStyle = bubbleTailColor(p.b);
    ctx.beginPath(); ctx.moveTo(t[0], t[1]); ctx.lineTo(t[2], t[3]); ctx.lineTo(t[4], t[5]); ctx.closePath(); ctx.fill();
    ctx.drawImage(p.b.canvas, p.x, p.y, p.w, p.h);
  }
  ctx.restore();
}

// วาดรูปฟองลง canvas ของตัวเองครั้งเดียว (ความละเอียดตามจอ)
function ensureCanvas(b) {
  if (b.canvas) return true;
  if (typeof document === 'undefined') return false;
  const dpr = Math.min(3, Math.max(1, globalThis.devicePixelRatio || 1));
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  if (!ctx) return false;
  ctx.font = NAME_FONT;
  const nameW = b.name ? ctx.measureText(`${b.name}:`).width + 5 : 0;
  ctx.font = TEXT_FONT;
  const textW = ctx.measureText(b.text).width;
  const w = Math.ceil(Math.min(MAX_W, nameW + textW + PAD_X * 2));
  const h = Math.ceil(FONT_PX * 1.3 + PAD_Y * 2);
  c.width = Math.ceil(w * dpr);
  c.height = Math.ceil(h * dpr);
  ctx.scale(dpr, dpr);
  const st = b.fromPlayer ? STYLE.player : STYLE.ai;
  ctx.beginPath();
  ctx.roundRect(BORDER / 2, BORDER / 2, w - BORDER, h - BORDER, RADIUS);
  ctx.fillStyle = st.bg;
  ctx.fill();
  ctx.lineWidth = BORDER;
  ctx.strokeStyle = b.fromPlayer ? st.border : b.color;
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.rect(PAD_X - 1, 0, w - PAD_X * 2 + 2, h);
  ctx.clip();
  ctx.textBaseline = 'middle';
  let x = PAD_X;
  if (b.name) {
    ctx.font = NAME_FONT;
    ctx.fillStyle = st.name;
    ctx.fillText(`${b.name}:`, x, h / 2 + 0.5);
    x += nameW;
  }
  ctx.font = TEXT_FONT;
  ctx.fillStyle = st.text;
  ctx.fillText(b.text, x, h / 2 + 0.5);
  ctx.restore();
  b.canvas = c;
  b.w = w;
  b.h = h;
  return true;
}
