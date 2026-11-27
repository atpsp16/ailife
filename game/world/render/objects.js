import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { buildingSprite, drawSprite, dropSprite, fishSpotFrame, houseLevel, objectLook, resourceSprite, spriteFlip, spriteFrame } from '@/game/render/assets';
import { kingdomColor, labelBadges } from '@/game/render/warFx';

const LABEL_FONT = 'bold 11px sans-serif';
const LABEL_MIN_W = 72;
const LABEL_MAX_W = 176;
// พันธมิตรท้ายป้าย (§21): ไอคอน (atlas icon.alliance 1 หน่วยโลกต่อพิกเซลศิลป์ | ไม่มี = 🤝) + จุดสีเมืองพันธมิตร
const ALLY_EMOJI_FONT = "10px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
// อาคารเสียหายจากสงคราม (§21 building.damage)
const DAMAGE_FILTER = 'brightness(0.74) sepia(0.35)';
const ALLY_DOT = 4;
const ALLY_DOT_GAP = 2;
const MAX_ALLY_DOTS = 4;

function allyBadgeWidth(ctx, badges) {
  const n = Math.min(MAX_ALLY_DOTS, badges?.allies?.length || 0);
  if (!n) return 0;
  const icon = spriteFrame('icon.alliance');
  let iw;
  if (icon) iw = icon.sw;
  else {
    ctx.font = ALLY_EMOJI_FONT;
    iw = ctx.measureText('🤝').width;
  }
  return 4 + iw + 2 + n * (ALLY_DOT + ALLY_DOT_GAP) - ALLY_DOT_GAP;
}

/**
 * ข้อความและความกว้างกรอบป้ายชื่อเมืองเหนือศาลากลาง (ชื่อยาวได้ถึง 40 ตัวอักษร)
 * กรอบยืดตามข้อความ ถ้ายาวเกิน LABEL_MAX_W ตัดท้ายด้วย … (ctx ใช้วัดขนาดตัวอักษรเท่านั้น)
 * badges (warFx.js labelBadges): ผู้ชนะ = 🏆 แทน 👑 | พันธมิตร = ไอคอน + จุดสีต่อท้ายชื่อ (extraW)
 */
export function fitTownhallLabel(ctx, name, badges = null) {
  ctx.save();
  const extraW = allyBadgeWidth(ctx, badges);
  ctx.font = LABEL_FONT;
  const lead = badges?.victory ? '🏆' : '👑';
  let text = `${lead} ${name}`;
  let w = ctx.measureText(text).width;
  if (w + 16 + extraW > LABEL_MAX_W) {
    const chars = [...String(name)];
    while (chars.length > 1 && ctx.measureText(`${lead} ${chars.join('')}…`).width + 16 + extraW > LABEL_MAX_W) chars.pop();
    text = `${lead} ${chars.join('')}…`;
    w = ctx.measureText(text).width;
  }
  ctx.restore();
  return { text, textW: w, extraW, boxW: Math.max(LABEL_MIN_W, Math.ceil(w + 16 + extraW)) };
}

// ขนาดอาคารแบบเวกเตอร์ [ครึ่งความกว้างฐาน w, ความสูงผนัง h] (drawBuilding)
const VECTOR_SIZE = { townhall: [20, 24], mansion: [21, 23], house3: [18, 20] };
const DEFAULT_SIZE = [15, 16];
// บ้าน (ENGINE.md §18) แต่ละระดับใช้รูปเวกเตอร์ของบ้านเดิม: 1 กระท่อม, 2 บ้านหิน, 3 บ้านสองชั้น (ใหม่), 4 คฤหาสน์
const HOUSE_VECTOR = [null, 'hut', 'stone_house', 'house3', 'mansion'];

/** ชนิดรูปเวกเตอร์ของอาคาร (บ้านตามระดับ) */
export function vectorType(b) {
  const lv = houseLevel(b);
  return lv ? HOUSE_VECTOR[lv] : b?.type;
}

/** รัศมีแสงไฟตอนกลางคืน (อาคารใหญ่สว่างกว้างกว่า) */
export function glowRadius(b) {
  const t = vectorType(b);
  return t === 'mansion' || t === 'townhall' ? 56 : 38;
}

/** y ของยอดอาคาร (หลังคา/ยอดภาพ) เทียบมุมบนของช่อง (b = อาคาร หรือชนิด) — ใช้วางป้ายชื่อ ฟองแชท และ hitTest */
export function buildingTopOffset(b) {
  const spr = buildingSprite(b);
  if (spr) return 16 + spr.top;
  const t = typeof b === 'string' ? b : vectorType(b);
  if (t === 'farm') return 0;
  const [w, h] = VECTOR_SIZE[t] || DEFAULT_SIZE;
  return 16 - h - 1 - ((w + 2) / 2 + 2);
}

/** y ของขอบบนป้ายชื่อศาลากลาง (ของอาณาจักร kingdom) เทียบมุมบนของช่อง (ป้ายสูง 17 อยู่เหนือยอดอาคาร 4) */
export const townhallLabelTop = (kingdom) => buildingTopOffset({ type: 'townhall', kingdom }) - 21;

/**
 * ประตูอยู่ผนังด้านไหนที่มองเห็น (มุมมอง isometric เห็นแค่ 2 ด้านหน้า)
 * door = ช่องที่ติดกับอาคาร (ENGINE.md §5.3): gx+1 = ผนังขวา (หันลงขวา), gy+1 = ผนังซ้าย (หันลงซ้าย)
 * @returns {1|-1|0} 1 = ผนังขวา, -1 = ผนังซ้าย, 0 = อยู่ด้านหลัง/ไม่มีข้อมูล (ไม่วาดบนผนัง ดูบันไดหน้าประตูบนพื้นแทน)
 */
export function doorSide(building) {
  const d = building?.door;
  if (!d || typeof building.gx !== 'number' || typeof building.gy !== 'number') return 0;
  const dx = d.gx - building.gx, dy = d.gy - building.gy;
  if (dx === 1 && dy === 0) return 1;
  if (dx === 0 && dy === 1) return -1;
  return 0;
}

// ประตูไม้กลางผนัง (side -1 ผนังซ้าย / 1 ผนังขวา) ขอบล่างวางตามแนวฐานผนัง (cy = กลางช่อง) ไม่ทับหน้าต่าง
function drawWallDoor(ctx, x, cy, w, h, side) {
  const half = Math.max(2.4, w * 0.16);
  const dh = Math.min(9, Math.max(6.5, h * 0.4));
  const cx = x + side * w * 0.5;
  const yAt = (px) => cy + (w - Math.abs(px - x)) * 0.5;
  const ax = cx - half, bx = cx + half;
  const ay = yAt(ax), by = yAt(bx);
  ctx.fillStyle = side < 0 ? '#92400e' : '#7c2d12';
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 0.9;
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(bx, by - dh); ctx.lineTo(ax, ay - dh); ctx.closePath();
  ctx.fill(); ctx.stroke();
  // ลูกบิดฝั่งที่ใกล้มุมกลางอาคาร
  const kx = side < 0 ? bx - 1.3 : ax + 1.3;
  ctx.fillStyle = '#fcd34d';
  ctx.beginPath(); ctx.arc(kx, yAt(kx) - dh * 0.45, 0.75, 0, Math.PI * 2); ctx.fill();
}

export class ObjectRenderer {
  drawResourceObject(ctx, x, y, obj, isWinter) {
    // แหล่งปลาวาดอยู่ในผิวน้ำแล้ว (ground.js drawWaterAnim) ไม่ต้องมีเงาทับปลา
    // แหล่งปลา: มีภาพวาดสำเร็จรูป = วงน้ำบนผิวน้ำ (ผิวน้ำต่ำกว่าพื้น 4 → จุดยึด y + 20) | ไม่มีภาพ = ปลาวาดในผิวน้ำ (ground.js)
    const spr = resourceSprite(obj.type, isWinter);
    if (obj.type === 'fish_spot') {
      // เฟรมกระโดดของปลา (assets.js fishSpotFrame) ตามช่อง: (x, y) = มุมบนของช่อง → (gx, gy)
      const f = fishSpotFrame(Math.round((x / 32 + y / 16) / 2), Math.round((y / 16 - x / 32) / 2)) || spr;
      if (f) drawSprite(ctx, f, x, y + 20);
      return;
    }
    if (spr) { drawSprite(ctx, spr, x, y + 16); return; }
    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.beginPath(); ctx.ellipse(x, y + 16, 12, 5.5, 0, 0, Math.PI * 2); ctx.fill();

    // ชนิดใหม่ (§20) ที่ยังไม่มีภาพ: วาดแบบเวกเตอร์ของชนิด look (date_palm → jungle_tree, cactus → pine, …)
    const type = objectLook(obj.type);
    if (type === 'pine') {
      // สน: ทรงกรวยซ้อน 3 ชั้น สีเขียวอมฟ้า ด้านขวาเงาเข้ม (แสงจากซ้ายเหมือนผนังอาคาร/ภูเขา) ต่างจากโอ๊กทรงพุ่มกลม
      ctx.fillStyle = '#78350f';
      ctx.fillRect(x - 2.5, y + 2, 5, 13);
      const lit = isWinter ? ['#e2e8f0', '#f1f5f9', '#ffffff'] : ['#0f766e', '#0d9488', '#14b8a6'];
      const shade = isWinter ? ['#cbd5e1', '#d8dee8', '#e2e8f0'] : ['#115e59', '#0f766e', '#0d9488'];
      [{ base: 8, top: -7, hw: 12 }, { base: 0, top: -15, hw: 9.5 }, { base: -8, top: -24, hw: 7 }].forEach((t, i) => {
        ctx.fillStyle = lit[i];
        ctx.beginPath(); ctx.moveTo(x, y + t.top); ctx.lineTo(x + t.hw, y + t.base); ctx.lineTo(x - t.hw, y + t.base); ctx.closePath(); ctx.fill();
        ctx.fillStyle = shade[i];
        ctx.beginPath(); ctx.moveTo(x, y + t.top); ctx.lineTo(x + t.hw, y + t.base); ctx.lineTo(x, y + t.base); ctx.closePath(); ctx.fill();
      });
    } else if (type === 'jungle_tree' || type === 'oak') {
      ctx.fillStyle = '#78350f';
      ctx.fillRect(x - 3, y - 3, 6, 18);

      const isJungle = type === 'jungle_tree';
      const c1 = isWinter ? '#cbd5e1' : isJungle ? '#059669' : '#34d399';
      const c2 = isWinter ? '#e2e8f0' : isJungle ? '#10b981' : '#6ee7b7';
      const c3 = isWinter ? '#ffffff' : isJungle ? '#34d399' : '#a7f3d0';

      const layers = isJungle ? [{ dy: 1, r: 14 }, { dy: -9, r: 12 }, { dy: -18, r: 9 }] : [{ dy: 0, r: 12 }, { dy: -10, r: 9 }];
      layers.forEach((l, idx) => {
        ctx.fillStyle = idx === 0 ? c1 : idx === 1 ? c2 : c3;
        ctx.beginPath();
        ctx.roundRect(x - l.r, y + l.dy - l.r, l.r * 2, l.r * 1.6, l.r * 0.7);
        ctx.fill();
      });
    } else if (type === 'stone') {
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath(); ctx.roundRect(x - 11, y + 3, 22, 13, 6); ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath(); ctx.roundRect(x - 8, y + 4, 12, 7, 4); ctx.fill();
    } else if (type === 'gold_ore') {
      // หินสีเข้มมีก้อนทองแวววาว ต่างจากหิน (เทาอ่อน) ทั้งความสว่างและลวดลาย ไม่ใช่แค่สี
      // จึงยังเห็นชัดบนทุ่งอำพันสีเหลืองและบนหิมะ
      ctx.fillStyle = '#57534e';
      ctx.beginPath(); ctx.roundRect(x - 12, y + 1, 24, 15, 6); ctx.fill();
      ctx.fillStyle = '#78716c';
      ctx.beginPath(); ctx.roundRect(x - 9, y + 2, 14, 7, 4); ctx.fill();
      ctx.fillStyle = '#facc15';
      for (const [nx, ny, r] of [[-5, 9, 3], [3, 6, 2.6], [6, 11.5, 2.2], [-1, 13, 1.8]]) {
        ctx.beginPath(); ctx.arc(x + nx, y + ny, r, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#fef9c3';
      ctx.beginPath(); ctx.arc(x - 6, y + 8, 1.1, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + 2.3, y + 5.2, 0.9, 0, Math.PI * 2); ctx.fill();
      // ประกาย 4 แฉก
      const sx = x + 8, sy = y - 1;
      ctx.fillStyle = '#fffbeb';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 4); ctx.lineTo(sx + 1, sy - 1); ctx.lineTo(sx + 4, sy); ctx.lineTo(sx + 1, sy + 1);
      ctx.lineTo(sx, sy + 4); ctx.lineTo(sx - 1, sy + 1); ctx.lineTo(sx - 4, sy); ctx.lineTo(sx - 1, sy - 1);
      ctx.closePath(); ctx.fill();
    } else if (type === 'berry') {
      ctx.fillStyle = '#10b981';
      ctx.beginPath(); ctx.roundRect(x - 10, y + 4, 20, 12, 6); ctx.fill();
      ctx.fillStyle = '#fb7185';
      [[-4, 8], [2, 7], [-1, 12], [5, 11]].forEach(([bx, by]) => {
        ctx.beginPath(); ctx.arc(x + bx, y + by, 2.3, 0, Math.PI * 2); ctx.fill();
      });
    } else if (type === 'herb') {
      // ต้นสมุนไพรใบหยักสีเขียวมรกตและดอกสมุนไพรสีม่วงฟ้า
      ctx.fillStyle = '#059669';
      ctx.beginPath();
      ctx.ellipse(x - 4, y + 11, 5, 3, -0.4, 0, Math.PI * 2);
      ctx.ellipse(x + 4, y + 11, 5, 3, 0.4, 0, Math.PI * 2);
      ctx.ellipse(x, y + 8, 4, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a855f7';
      ctx.beginPath(); ctx.arc(x, y + 5, 2.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(x, y + 5, 1, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawCrystalDrop(ctx, x, y, drop) {
    const floatY = Math.sin(this.animTime * 4 + drop.anim) * 2.5;
    const col = drop.tier === 'rare' ? '#facc15' : drop.tier === 'medium' ? '#c084fc' : '#38bdf8';
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(x, y + 16, 6, 2.5, 0, 0, Math.PI * 2); ctx.fill();
    const spr = dropSprite(drop.tier || 'common');
    if (spr) { drawSprite(ctx, spr, x, y + 16 + floatY); return; }

    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(x, y + 2 + floatY); ctx.lineTo(x + 6, y + 9 + floatY); ctx.lineTo(x, y + 16 + floatY); ctx.lineTo(x - 6, y + 9 + floatY);
    ctx.closePath(); ctx.fill();

    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x, y + 4 + floatY); ctx.lineTo(x + 4.5, y + 9 + floatY); ctx.lineTo(x, y + 14 + floatY); ctx.lineTo(x - 4.5, y + 9 + floatY);
    ctx.closePath(); ctx.fill();
  }

  drawBuilding(ctx, x, y, building, isWinter, isNight = false) {
    if (!building.damage) {
      this.drawBuildingArt(ctx, x, y, building, isWinter, isNight);
      return;
    }
    // เสียหายจากสงคราม (§21 building.damage): ทั้งภาพมืดลงอมน้ำตาล (ควัน/หลอดซ่อมวาดแยกใน game/render/warOverlay.js)
    ctx.save();
    ctx.filter = DAMAGE_FILTER;
    this.drawBuildingArt(ctx, x, y, building, isWinter, isNight);
    ctx.restore();
  }

  drawBuildingArt(ctx, x, y, building, isWinter, isNight) {
    const cfg = building.cfg || KINGDOM_SPAWNS[building.kingdom] || KINGDOM_PALETTES.K1;

    // ภาพวาดสำเร็จรูป (game/render/assets.js) ถ้ามี — ไม่มีก็วาดแบบเวกเตอร์ด้านล่าง
    const spr = buildingSprite(building, isWinter, isNight);
    if (spr) {
      drawSprite(ctx, spr, x, y + 16, spriteFlip(spr, doorSide(building)));
      if (building.type === 'townhall') this.drawTownhallLabel(ctx, x, y + 16 + spr.top, building);
      return;
    }

    const bColors = {
      townhall:       { wall: '#f8fafc', roof: cfg.color, icon: '👑' },
      hut:            { wall: '#fde68a', roof: '#d97706', icon: '🏠' },
      stone_house:    { wall: '#e2e8f0', roof: '#475569', icon: '🏡' },
      house3:         { wall: '#fef3c7', roof: '#b91c1c', icon: '🏘️' },
      mansion:        { wall: '#fffbeb', roof: '#be185d', icon: '🏰' },
      fishing_dock:   { wall: '#fed7aa', roof: '#0284c7', icon: '🎣' },
      herb_garden:    { wall: '#d1fae5', roof: '#059669', icon: '🌿' },
      school:         { wall: '#fef3c7', roof: '#f59e0b', icon: '🏫' },
      guild_hall:     { wall: '#fee2e2', roof: '#ef4444', icon: '⚔️' },
      shop:           { wall: '#dcfce7', roof: '#10b981', icon: '🏪' },
      restaurant:     { wall: '#ffedd5', roof: '#f97316', icon: '🍳' },
      workshop:       { wall: '#fef9c3', roof: '#eab308', icon: '🛠️' },
      hospital:       { wall: '#e0f2fe', roof: '#0ea5e9', icon: '🏥' },
      police_station: { wall: '#dbeafe', roof: '#1d4ed8', icon: '🚓' },
      farm:           { wall: '#a16207', roof: '#eab308', icon: '🌾' },
      lumber_camp:    { wall: '#d97706', roof: '#78350f', icon: '🪵' },
      quarry:         { wall: '#94a3b8', roof: '#475569', icon: '⛏️' },
      warehouse:      { wall: '#cbd5e1', roof: '#334155', icon: '📦' }
    };
    const vt = vectorType(building);
    const sty = bColors[vt] || { wall: '#f1f5f9', roof: cfg.color, icon: '🏛️' };

    if (building.type === 'farm') {
      this.drawFlatDiamond(ctx, x, y + 1, '#92400e', '#78350f');
      if (!isWinter) {
        ctx.fillStyle = '#facc15';
        for (let r = -6; r <= 6; r += 4) {
          ctx.beginPath(); ctx.arc(x + r, y + 14 - Math.abs(r) * 0.4, 2.5, 0, Math.PI * 2); ctx.fill();
        }
      }
      return;
    }

    const isMain = building.type === 'townhall';
    const isMansion = vt === 'mansion';
    const [w, h] = VECTOR_SIZE[vt] || DEFAULT_SIZE;
    // ฐานอาคารเป็นสี่เหลี่ยมขนมเปียกปูนแบบ isometric (2:1) กลางฐาน = กลางช่อง (x, y + 16) จึงวางบนช่องพอดี ไม่ลอย
    // มุมซ้าย/ขวา (x ∓ w, cy) มุมหน้า (x, cy + w/2)
    const cy = y + 16;
    const fy = cy + w / 2;
    const baseAt = (px) => cy + (w - Math.abs(px - x)) * 0.5;

    // เงาใต้ฐาน เยื้องขวาเล็กน้อย (แสงมาจากซ้าย)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.beginPath(); ctx.ellipse(x + 3, cy + 3, w + 5, (w + 5) * 0.42, 0, 0, Math.PI * 2); ctx.fill();

    // ผนังอาคาร Isometric
    ctx.fillStyle = sty.wall;
    ctx.beginPath(); ctx.moveTo(x - w, cy); ctx.lineTo(x, fy); ctx.lineTo(x, fy - h); ctx.lineTo(x - w, cy - h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath(); ctx.moveTo(x + w, cy); ctx.lineTo(x, fy); ctx.lineTo(x, fy - h); ctx.lineTo(x + w, cy - h); ctx.closePath(); ctx.fill();

    // หน้าต่างบ้านเรือน (กลางวันสีฟ้าอ่อน / กลางคืนเปิดไฟสีเหลืองทองอบอุ่น!) วางตามแนวฐานผนัง
    const winColor = isNight ? '#fef08a' : '#38bdf8';
    const winY = (px) => baseAt(px + 2.25) - h * 0.6 - 5.5;
    ctx.fillStyle = winColor;
    // หน้าต่างฝั่งซ้าย
    ctx.fillRect(x - w + 4, winY(x - w + 4), 4.5, 5);
    if (isMain || isMansion || vt === 'stone_house' || vt === 'house3') {
      ctx.fillRect(x - w + 11, winY(x - w + 11), 4.5, 5);
    }
    // หน้าต่างฝั่งขวา
    ctx.fillRect(x + 4, winY(x + 4), 4.5, 5);
    if (isMansion) {
      ctx.fillRect(x + 11, winY(x + 11), 4.5, 5);
      // ขอบทองประดับคฤหาสน์หรู
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(x - w + 3.5, winY(x - w + 4) - 0.5, 5.5, 6);
    }

    // ประตูบนผนังด้านที่ตรงกับช่องประตู (ด้านหลังมองไม่เห็น: ground.js วาดบันไดหน้าประตูให้แทน)
    const side = doorSide(building);
    if (side) drawWallDoor(ctx, x, cy, w, h, side);

    // หลังคาสีสดใส: ชายคายื่น 2px สูงกว่าแนว iso เล็กน้อย (หลังคาลาด) ขอบหน้าต่ำกว่ามุมผนังหน้า 2px
    const rw = w + 2, rh = rw / 2 + 2, rc = cy - h - 1;
    const roofTop = rc - rh;
    ctx.fillStyle = isWinter ? '#f8fafc' : sty.roof;
    ctx.beginPath(); ctx.moveTo(x - rw, rc); ctx.lineTo(x, roofTop); ctx.lineTo(x + rw, rc); ctx.lineTo(x, rc + rh); ctx.closePath(); ctx.fill();

    if (isMansion) {
      // ยอดโดมทองคำบนหลังคาคฤหาสน์หรู
      ctx.fillStyle = '#facc15';
      ctx.beginPath(); ctx.arc(x, roofTop + 1, 4, 0, Math.PI * 2); ctx.fill();
    }

    // ป้ายชื่อเมืองเหนือศาลากลาง
    if (isMain) this.drawTownhallLabel(ctx, x, roofTop, building);
  }

  /** ป้ายชื่อเมือง: กรอบสูง 17 อยู่เหนือยอดอาคาร (topY) 4px — ตรงกับ townhallLabelTop() ที่ hitTest/ฟองแชทใช้ */
  drawTownhallLabel(ctx, x, topY, building) {
    const kName = gameState.kingdoms?.[building.kingdom]?.name || building.kingdom;
    const badges = labelBadges(building.kingdom);
    const label = fitTownhallLabel(ctx, kName, badges);
    const labelTop = topY - 4 - 17;
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath(); ctx.roundRect(x - label.boxW / 2, labelTop, label.boxW, 17, 5); ctx.fill();
    ctx.fillStyle = '#ffffff';
    // ชื่อ + ป้ายพันธมิตร อยู่กึ่งกลางกรอบด้วยกัน
    const tx = x - label.extraW / 2;
    ctx.fillText(label.text, tx, labelTop + 12);
    ctx.textAlign = 'left';
    if (label.extraW > 0) this.drawAllyBadge(ctx, tx + label.textW / 2 + 4, labelTop + 8.5, badges.allies);
  }

  /** ไอคอนพันธมิตร + จุดสีของเมืองพันธมิตร เริ่มที่ x กึ่งกลางแนวตั้ง cy */
  drawAllyBadge(ctx, x, cy, allies) {
    const icon = spriteFrame('icon.alliance');
    if (icon) {
      // 1 หน่วยโลกต่อพิกเซลศิลป์ (ครึ่งหนึ่งของภาพในโลก) ให้พอดีป้ายสูง 17
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(icon.image, icon.sx, icon.sy, icon.sw, icon.sh, x, Math.round(cy - icon.sh / 2), icon.sw, icon.sh);
      ctx.restore();
      x += icon.sw;
    } else {
      ctx.font = ALLY_EMOJI_FONT;
      ctx.textBaseline = 'middle';
      ctx.fillText('🤝', x, cy + 0.5);
      ctx.textBaseline = 'alphabetic';
      x += ctx.measureText('🤝').width;
    }
    x += 2;
    for (const id of allies.slice(0, MAX_ALLY_DOTS)) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x - 0.5, cy - ALLY_DOT / 2 - 0.5, ALLY_DOT + 1, ALLY_DOT + 1);
      ctx.fillStyle = kingdomColor(id);
      ctx.fillRect(x, cy - ALLY_DOT / 2, ALLY_DOT, ALLY_DOT);
      x += ALLY_DOT + ALLY_DOT_GAP;
    }
  }

}
