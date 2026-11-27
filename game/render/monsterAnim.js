import { EVENTS, on } from '@/game/core/events';
import { isPixelArt, spriteFrame } from '@/game/render/assets';

// ============================================================================
// ท่าทางมอนสเตอร์ที่เป็นภาพวาดสำเร็จรูป (เฉพาะตัววาด ไม่แตะข้อมูลเกม ใช้เวลาจริงจาก loop)
// - ท่าประจำตัว: slime_blue เด้งยืดหด | mushroom เตาะแตะเอียงซ้ายขวา | cloud_puff ลอยขึ้นลง+พองหด
//   baby_drake กระโดดเบาๆ | slime_fire เด้งหนักช้ากว่า + แสงไฟสั่น
// - เดิน (ตำแหน่งที่วาดขยับ): กระโดดตามจังหวะ หันซ้าย/ขวาตามทิศ (กลับภาพ) เงาเล็กลงเมื่อตัวลอย
// - โดนตี (hitFlash): กระพริบขาว + สั่น | โจมตี (cdUntil เพิ่มขึ้นตอนสู้): พุ่งไปหาเป้าสั้นๆ
// - ตาย/หายจากโลก: ยุบลงและจางหายใน 0.45 วินาที (ตัววาดวาด "ผี" จาก ghosts())
// - เฟรมที่ 2 (monster.<type>.f2): ตาหลับ → กระพริบตาทุก 2–5 วินาที (สุ่มจาก id) | cloud_puff ภาพหลักหลับตา
//   f2 = ลืมตา ใช้ตอนเดิน/โกรธ | baby_drake f2 = ปีกยก กระพือตอนเดิน/กระโดด
// - ชุดพิกเซลอาร์ต (f1/f2 = ท่ายืน 2 จังหวะ, attack = ท่าโจมตี): สลับ f1/f2 ~2 ครั้ง/วินาที (เดิน ~4) | พุ่งโจมตีใช้ attack
//   ไม่หมุน/ไม่ยืดหด (ภาพพิกเซลจะเพี้ยน) ระยะลอย/พุ่ง/สั่นปัดทีละ 1 พิกเซลศิลป์ (2 หน่วยโลก) | ตายแล้วจางอย่างเดียว
// ============================================================================

const TAU = Math.PI * 2;
const DEATH_MS = 450;
const LUNGE_MS = 240;
const MOVE_HOLD_MS = 260;
const FORGET_MS = 2000;

const states = new Map();
let ghostList = [];
let lastFrameAt = 0;

on(EVENTS.WORLD_RESET, () => { states.clear(); ghostList = []; });

function hash01(str, salt = 0) {
  let h = 2166136261 ^ salt;
  const s = String(str);
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}

function stateOf(mon, gx, gy, now) {
  let s = states.get(mon.id);
  if (!s) {
    s = { gx, gy, at: now, movingUntil: 0, facing: hash01(mon.id, 7) < 0.5 ? -1 : 1, phase: hash01(mon.id, 1) * 10,
      blinkPeriod: 2 + hash01(mon.id, 2) * 3, blinkOffset: hash01(mon.id, 3) * 5, cdUntil: mon.cdUntil || 0,
      lungeAt: -1e9, lungeX: 0, lungeY: 0, dyingAt: 0, mon, seenAt: now };
    states.set(mon.id, s);
  }
  return s;
}

export const monsterAnim = {
  /**
   * เรียกทุกเฟรมก่อนวาดมอนสเตอร์ (ตัวที่หายจากรายการ → ผีที่ยุบ/จาง)
   * @param monsters รายการมอนสเตอร์ในโลกตอนนี้ | agents ใช้หาทิศของเป้าตอนโจมตี
   */
  beginFrame(now, monsters, agents) {
    lastFrameAt = now;
    this.agents = agents || null;
    const present = new Set();
    for (const m of monsters || []) present.add(m.id);
    for (const [id, s] of states) {
      if (present.has(id)) continue;
      if (!s.dyingAt && now - s.seenAt < 500) {
        s.dyingAt = now;
        ghostList.push(s);
      } else if (!s.dyingAt && now - s.seenAt > FORGET_MS) {
        states.delete(id);
      }
    }
    ghostList = ghostList.filter((s) => {
      if (now - s.dyingAt < DEATH_MS && !present.has(s.mon.id)) return true;
      if (present.has(s.mon.id)) s.dyingAt = 0; // กลับมา (เช่น โลกออนไลน์ส่งรายการใหม่ช้า)
      else states.delete(s.mon.id);
      return false;
    });
  },

  /** ผีของมอนที่เพิ่งหายไป [{ mon, gx, gy }] (วาดเหมือนมอนปกติ ท่าจะยุบ/จางเอง) */
  ghosts() {
    return ghostList.map((s) => ({ mon: s.mon, gx: s.gx, gy: s.gy }));
  },

  /**
   * ท่าของมอนสเตอร์เฟรมนี้ (หน่วยโลก เทียบจุดเท้า)
   * → { ox, oy, sx, sy, rot, flip, alpha, frame: 'f1'|'f2', flash, shake, shadow, glow }
   */
  pose(mon, gx = mon.gx, gy = mon.gy, now = lastFrameAt || performance.now()) {
    const s = stateOf(mon, gx, gy, now);
    s.mon = mon;
    const dt = Math.max(1, now - s.at);
    if (!s.dyingAt) {
      const dgx = gx - s.gx, dgy = gy - s.gy;
      const speed = (Math.hypot(dgx, dgy) / dt) * 1000; // ช่อง/วินาที
      if (speed > 0.12) s.movingUntil = now + MOVE_HOLD_MS;
      const sxDir = dgx - dgy;
      if (Math.abs(sxDir) > 0.0015) s.facing = sxDir > 0 ? 1 : -1;
      // โจมตี: cooldown ถูกตั้งใหม่ระหว่างสู้ → พุ่งไปหาชาวเมืองที่ใกล้สุด
      const cd = mon.cdUntil || 0;
      if (cd > s.cdUntil && mon.engaged) {
        s.lungeAt = now;
        const tgt = nearestAgent(this.agents, gx, gy);
        const vx = tgt ? (tgt.gx - tgt.gy) - (gx - gy) : s.facing;
        const vy = tgt ? (tgt.gx + tgt.gy) - (gx + gy) : 0;
        const len = Math.hypot(vx * 2, vy) || 1;
        s.lungeX = (vx * 2) / len;
        s.lungeY = vy / len;
        if (Math.abs(vx) > 0.01) s.facing = vx > 0 ? 1 : -1;
      }
      s.cdUntil = cd;
      s.gx = gx; s.gy = gy; s.at = now; s.seenAt = now;
    }
    const t = now / 1000 + s.phase;
    const moving = now < s.movingUntil;
    const awake = moving || mon.engaged || !!mon.raiding || now - s.lungeAt < 600;
    const p = { ox: 0, oy: 0, sx: 1, sy: 1, rot: 0, flip: s.facing > 0, alpha: 1, frame: 'f1', flash: mon.hitFlash > 0, shake: 0, shadow: 1, glow: 0 };
    let lift = 0;

    switch (mon.type) {
      case 'mushroom': {
        const f = moving ? 2.6 : 1.4;
        const w = Math.sin(t * TAU * f);
        p.rot = w * (moving ? 0.16 : 0.09);
        lift = Math.abs(Math.cos(t * TAU * f)) * (moving ? 2.2 : 0.8);
        break;
      }
      case 'cloud_puff': {
        lift = 4 + Math.sin(t * TAU * 0.32) * 2.5 + (moving ? 1.5 : 0);
        const b = Math.sin(t * TAU * 0.5);
        p.sx = 1 + b * 0.045;
        p.sy = 1 - b * 0.03;
        p.rot = moving ? Math.sin(t * TAU * 0.9) * 0.05 : 0;
        break;
      }
      case 'baby_drake': {
        if (moving) {
          const h = Math.abs(Math.sin(t * TAU * 2.2));
          lift = h * 4.5;
          p.sy = 1 + (h - 0.5) * 0.08;
        } else {
          const ph = (t * 0.8) % 1; // กระโดดเบาๆ ทุก ~1.25 วิ
          const h = ph < 0.3 ? Math.sin((ph / 0.3) * Math.PI) : 0;
          lift = h * 3;
          if (ph >= 0.3 && ph < 0.4) p.sy = 1 - Math.sin(((ph - 0.3) / 0.1) * Math.PI) * 0.07;
        }
        break;
      }
      case 'slime_fire': {
        const f = moving ? 1.3 : 0.7;
        const b = Math.sin(t * TAU * f);
        p.sx = 1 + b * 0.07;
        p.sy = 1 - b * 0.07 + Math.sin(t * TAU * 9) * 0.012;
        if (moving) lift = Math.max(0, Math.sin(t * TAU * f)) * 3.5;
        p.glow = 0.32 + 0.12 * Math.sin(t * TAU * 6.3) + 0.08 * Math.sin(t * TAU * 10.7 + 1.3);
        break;
      }
      default: { // slime_blue และชนิดอื่น: เด้งยืดหด
        const f = moving ? 2.4 : 1.25;
        if (moving) {
          const ph = (t * f) % 1;
          lift = Math.sin(ph * Math.PI) * 5;
          const st = Math.sin(ph * Math.PI);
          p.sx = 1 - st * 0.08 + (ph > 0.85 ? 0.1 : 0);
          p.sy = 1 + st * 0.1 - (ph > 0.85 ? 0.12 : 0);
        } else {
          const b = Math.sin(t * TAU * f);
          p.sx = 1 + b * 0.08;
          p.sy = 1 - b * 0.08;
        }
      }
    }

    // เฟรมที่ 2
    const has2 = !!spriteFrame(`monster.${mon.type}.f2`);
    if (has2) {
      const blink = ((now / 1000 + s.blinkOffset) % s.blinkPeriod) < 0.14;
      if (mon.type === 'cloud_puff') p.frame = awake && !blink ? 'f2' : 'f1';
      else if (mon.type === 'baby_drake') p.frame = (moving || lift > 1.2) && Math.floor(t * 9) % 2 === 0 ? 'f2' : 'f1';
      else p.frame = blink ? 'f2' : 'f1';
    }

    // โจมตี: พุ่งไปข้างหน้าแล้วกลับ
    const lk = (now - s.lungeAt) / LUNGE_MS;
    if (lk >= 0 && lk < 1) {
      const d = Math.sin(lk * Math.PI) * 6;
      p.ox += s.lungeX * d;
      p.oy += s.lungeY * d * 0.5;
      p.sx *= 1 + Math.sin(lk * Math.PI) * 0.06;
    }
    // โดนตี: สั่นซ้ายขวา
    if (p.flash) p.shake = Math.sin(now * 0.09) * 1.6 * Math.min(1, mon.hitFlash);
    p.ox += p.shake;

    // ตาย: ยุบลงแบนแล้วจาง
    if (s.dyingAt) {
      const k = Math.min(1, (now - s.dyingAt) / DEATH_MS);
      p.sx *= 1 + k * 0.4;
      p.sy *= 1 - k * 0.85;
      p.alpha = 1 - k;
      lift *= 1 - k;
      p.flash = k < 0.25;
    }

    p.oy -= lift;
    p.shadow = Math.max(0.45, 1 - lift / 14);
    if (isPixelArt()) {
      const lunging = lk >= 0 && lk < 1.6;
      p.frame = lunging ? 'attack' : Math.floor(t * (moving ? 4 : 2)) % 2 === 0 ? 'f1' : 'f2';
      p.sx = 1; p.sy = 1; p.rot = 0;
      p.ox = Math.round(p.ox / 2) * 2;
      p.oy = Math.round(p.oy / 2) * 2;
      p.shake = Math.round(p.shake / 2) * 2;
    }
    return p;
  },
};

function nearestAgent(agents, gx, gy) {
  if (!agents) return null;
  let best = null, bd = 3.5;
  for (const a of agents) {
    if (a.indoors) continue;
    const d = Math.abs(a.gx - gx) + Math.abs(a.gy - gy);
    if (d < bd) { bd = d; best = a; }
  }
  return best;
}
