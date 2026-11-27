import { isPixelArt, spriteFrame } from '@/game/render/assets';

// ============================================================================
// ท่าทางชาวเมืองต่อเฟรม (ใช้ร่วมกัน Canvas2D characters.js และ Pixi actors.js ให้ขยับเหมือนกัน)
// - เดิน: สลับท่า walkA/walkB ตามจังหวะก้าว (sin(walkPhase·1.4)) ตัวยกขึ้นเบาๆ ≤ 0.9 หน่วยโลก ยอดอยู่กลางแต่ละก้าว
//   (จุดต่ำสุดตรงจังหวะสลับเท้า) — ไม่ลอยกระดึ๊บแบบเดิม (เดิม 3.2 และความถี่ไม่ตรงกับก้าว)
// - ทำงาน: ไม่ยกตัว โยกเอียงซ้ายขวาเล็กน้อย + ย่อตัวลง ~3% ช้าๆ ~1.6 ครั้ง/วินาที เฟสต่างกันต่อคน (จาก id)
// - ยืนเฉย: นิ่ง
// ไม่แตะข้อมูลเกม (walkPhase จาก sim / positionSmoother, animTime จากลูปวาด)
// ชุดพิกเซลอาร์ต (assets.js isPixelArt): ไม่หมุน/ไม่ย่อ (ภาพพิกเซลจะเพี้ยน) — เดินยกตัวทีละ 1 พิกเซลศิลป์ (2 หน่วยโลก)
//   กลางก้าว | ทำงานสลับท่า workA ↔ idle ~2.4 ครั้ง/วินาที
// ============================================================================

const TAU = Math.PI * 2;
const WALK_BOB = 0.9;
const WORK_HZ = 1.6;
const WORK_LEAN = 0.035; // เรเดียน (~2°)
const WORK_DIP = 0.03;

// ของที่ถือ: เดิมลอยเหนือหัว ~15 หน่วย (เว้นที่ให้ป้าย ⚔️/★/ป่วย) — ไม่มีป้ายให้ลดลงมาชิดหัว ไม่ดูเป็นกล่องลอยแยกจากตัว
export const CARRY_DROP_NO_TAG = 12.5;
export const hasAgentTag = (agent) => agent.rank > 1 || !!agent.inGuild || !!agent.isSick;

const phaseCache = new Map();
function phaseOf(id) {
  let p = phaseCache.get(id);
  if (p === undefined) {
    let h = 2166136261;
    const s = String(id ?? '');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    p = ((h >>> 0) % 10000) / 10000 * TAU;
    if (phaseCache.size > 5000) phaseCache.clear();
    phaseCache.set(id, p);
  }
  return p;
}

/**
 * → { moving, working, pose: 'idle'|'walkA'|'walkB'|'workA', bob, rot, sy, armWave, footStep }
 * bob = ยกตัวขึ้น (หน่วยโลก) | rot/sy = เอียง/ย่อรอบจุดเท้า | armWave/footStep = ชิ้นส่วนรูปเวกเตอร์
 */
export function agentPose(agent, walkPhase = agent.walkPhase, animTime = 0) {
  const moving = agent.state === 'MOVING' || agent.state === 'RETURNING';
  const working = agent.state === 'WORKING';
  const pixel = isPixelArt();
  if (moving) {
    const step = Math.sin((walkPhase || 0) * 1.4);
    const bob = pixel ? (Math.abs(step) > 0.75 ? 2 : 0) : Math.abs(step) * WALK_BOB;
    return { moving, working, pose: step >= 0 ? 'walkA' : 'walkB', bob, rot: 0, sy: 1, armWave: 0, footStep: step * 2 };
  }
  if (working && pixel) {
    const a = animTime * WORK_HZ * 1.5 + phaseOf(agent.id);
    return { moving, working, pose: Math.floor(a) % 2 === 0 ? 'workA' : 'idle', bob: 0, rot: 0, sy: 1, armWave: 0, footStep: 0 };
  }
  if (working) {
    const a = animTime * TAU * WORK_HZ + phaseOf(agent.id);
    return {
      moving, working, pose: 'idle', bob: 0,
      rot: Math.sin(a) * WORK_LEAN,
      sy: 1 - WORK_DIP * (0.5 - 0.5 * Math.cos(2 * a)),
      armWave: Math.sin(2 * a) * 2,
      footStep: 0,
    };
  }
  return { moving, working, pose: 'idle', bob: 0, rot: 0, sy: 1, armWave: 0, footStep: 0 };
}

// ---------------------------------------------------------------------------
// ไอคอนเหนือหัว (docs/ENGINE.md §19): หนีมอนสเตอร์ = "!" แดง | ถือของ = ไอคอนของชิ้นเล็กบนวงกลมขาว
// อ่าน agent.activity ('flee' / 'carry:<food|wood|stone|gold|herbs|crystal>') และ agent.carrying (ชนิดเดิม: berry/fish/oak/...)
// §21 สงคราม: 'shelter' / 'muster' / 'battle' / 'repair:<อาคาร>' (ก่อนของที่ถือ)
// ---------------------------------------------------------------------------
const ITEM_ICONS = {
  wood: '🪵', oak: '🪵', pine: '🪵', jungle_tree: '🪵', tree: '🪵',
  stone: '🪨', gold: '🪙', gold_ore: '🪙',
  food: '🍞', berry: '🫐', fish: '🐟',
  herbs: '🌿', herb: '🌿',
  crystal: '💎', crystal_small: '💎', crystal_medium: '💎', crystal_rare: '💎',
};
const iconCache = new Map();

function itemIcon(res) {
  if (!res) return null;
  const k = String(res);
  return ITEM_ICONS[k] || (k.includes('tree') ? ITEM_ICONS.tree : k.startsWith('crystal') ? ITEM_ICONS.crystal : null);
}

// ตอนสงคราม (§21 ผู้ช่วย3): หลบเข้าเมือง / รวมพลที่ชายแดน / กำลังรบ / ซ่อมอาคาร — ป้ายพิกเซลจาก atlas (icon.act.*) ไม่มี = emoji บนวงกลม
const WAR_ACTS = {
  shelter: { emoji: '🛡️', frame: 'icon.act.shelter' },
  muster: { emoji: '🚩', frame: 'icon.act.muster' },
  battle: { emoji: '⚔️', frame: 'icon.act.battle' },
  repair: { emoji: '🔨', frame: 'icon.act.repair' },
};

/** ไอคอนที่ต้องแสดงเหนือหัว: null | { key, alert?: true, emoji?, frame? } (object เดิมต่อ key — ใช้เป็น cache ได้) */
export function agentIcon(agent) {
  const act = typeof agent.activity === 'string' ? agent.activity : '';
  let key = null, alert = false, emoji = null, frame = null;
  const war = WAR_ACTS[act] || (act.startsWith('repair:') ? WAR_ACTS.repair : null);
  if (act === 'flee') { key = 'flee'; alert = true; frame = 'icon.act.flee'; }
  else if (war) { key = `war:${war.frame}`; emoji = war.emoji; frame = war.frame; }
  else {
    // ชนิดของที่ถือจริง (carrying) ละเอียดกว่า carry:<ทรัพยากร>
    emoji = itemIcon(agent.carrying) || (act.startsWith('carry:') ? itemIcon(act.slice(6)) : null);
    if (emoji) key = `item:${emoji}`;
  }
  if (!key) return null;
  let icon = iconCache.get(key);
  if (!icon) { icon = { key, alert, emoji, frame }; iconCache.set(key, icon); }
  return icon;
}

/** ชิ้นป้ายพิกเซลของไอคอน (atlas ชุดปัจจุบัน) หรือ null = วาดวงกลม + emoji */
const iconArt = (icon) => (icon.frame ? spriteFrame(icon.frame) : null);

// ป้ายพิกเซลวาด 1 หน่วยโลกต่อพิกเซลศิลป์ (ครึ่งหนึ่งของภาพในโลก — แบบไอคอน UI) ป้าย 13 พิกเซลจึงเท่าวงกลมเดิม (รัศมี 6.2)
// ขนาดเต็มของโลก (26 หน่วย) ใหญ่เกินตัวชาวเมือง (สูง 40) และบังกันเมื่อยืนรวมพล
const ICON_ART_UNIT = 1;

/** ครึ่งความกว้าง/สูงของไอคอน (หน่วยโลก) */
export function agentIconHalf(icon) {
  const f = iconArt(icon);
  return f ? Math.ceil((Math.max(f.sw, f.sh) * ICON_ART_UNIT) / 2) + 1 : 7.5;
}

/** y ของกึ่งกลางไอคอน เทียบจุดยึดชาวเมือง — ป้ายพิกเซลยกขึ้นตามขนาด ไม่ทับหัว */
export const agentIconY = (icon) => AGENT_ICON_Y - Math.max(0, agentIconHalf(icon) - 1 - 6.5);

/** วาดไอคอนให้กึ่งกลางอยู่ที่ (x, y) (วงกลมรัศมี ~6.5 หน่วยโลก | ป้ายพิกเซลตามขนาดภาพ) */
export function drawAgentIcon(ctx, x, y, icon) {
  const f = iconArt(icon);
  if (f) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    const w = f.sw * ICON_ART_UNIT, h = f.sh * ICON_ART_UNIT;
    ctx.drawImage(f.image, f.sx, f.sy, f.sw, f.sh, Math.round(x - w / 2), Math.round(y - h / 2), w, h);
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 6.2, 0, Math.PI * 2);
  ctx.fillStyle = icon.alert ? '#dc2626' : 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = icon.alert ? '#7f1d1d' : 'rgba(51, 65, 85, 0.55)';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (icon.alert) {
    ctx.fillStyle = '#ffffff';
    ctx.font = "bold 10px system-ui, sans-serif";
    ctx.fillText('!', x, y + 0.6);
  } else {
    ctx.font = "8px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
    ctx.fillText(icon.emoji, x, y + 0.6);
  }
  ctx.restore();
}

/** y ของกึ่งกลางไอคอน เทียบจุดยึดชาวเมือง (ตำแหน่งเดียวกับกล่องของที่ถือเดิม) */
export const AGENT_ICON_Y = -29.5;
