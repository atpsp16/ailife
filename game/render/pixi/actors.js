import { Container, Sprite, Texture } from 'pixi.js';
import { TILE_H, TILE_W } from '@/game/config/constants';
import { characterFlip, characterSprite, drawSprite, dropSprite, monsterSprite, spriteFrame, spritesVersion } from '@/game/render/assets';
import { SICK_FILTER } from '@/game/world/render/characters';
import { monsterAnim } from '@/game/render/monsterAnim';
import { place, spec } from '@/game/render/pixi/TextureCache';

// ============================================================================
// ชาวเมือง / มอนสเตอร์ / คริสตัลดรอป แบบ WebGL
// ตัวละครแยกเป็นชิ้น (เงา ตะเกียง เท้า ลำตัว แขน หัว ป้าย ของที่ถือ) แต่ละชิ้นเป็นภาพ cache
// ที่วาดด้วยคำสั่ง Canvas2D ชุดเดียวกับ characters.js / objects.js ทุกเฟรมแค่ขยับตำแหน่งชิ้นส่วน
// (ท่าเดิน เด้ง แกว่งแขน) จึงไม่ต้องวาด canvas หรืออัปโหลด texture ใหม่ระหว่างเล่น
// ถ้าแก้หน้าตาตัวละครใน characters.js / objects.js ต้องแก้ตรงนี้ให้ตรงกันด้วย
// ============================================================================

const HW = TILE_W / 2;
const HH = TILE_H / 2;
const TAU = Math.PI * 2;
const OUTLINE = '#334155';

const AGENT_STYLES = {
  villager:    { body: null,      accent: '#ffffff', hair: null,      hat: 'none' },
  fisherman:   { body: '#0284c7', accent: '#fef08a', hair: '#78350f', hat: 'cap' },
  herbalist:   { body: '#10b981', accent: '#d1fae5', hair: '#451a03', hat: 'none' },
  chef:        { body: '#ffffff', accent: '#fca5a5', hair: '#f59e0b', hat: 'chef' },
  builder_eng: { body: '#fb923c', accent: '#fef08a', hair: '#78350f', hat: 'helmet' },
  doctor:      { body: '#f8fafc', accent: '#38bdf8', hair: '#334155', hat: 'none' },
  police:      { body: '#3b82f6', accent: '#fde047', hair: '#1e293b', hat: 'police' },
  barista:     { body: '#34d399', accent: '#fef3c7', hair: '#57534e', hat: 'cap' },
  office:      { body: '#64748b', accent: '#f87171', hair: '#451a03', hat: 'none' }
};

function newSprite(parent) {
  const s = new Sprite(Texture.EMPTY);
  parent.addChild(s);
  return s;
}

// ---------------------------------------------------------------------------
// ภาพชิ้นส่วนชาวเมือง (พิกัดเทียบจุดยืนของตัวละคร หรือเทียบจุดหมุนพลิกซ้าย/ขวา ตามที่ระบุ)
// ---------------------------------------------------------------------------
const agentShadowSpec = () => spec(-7.5, 12.5, 15, 7, ctx => {
  ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
  ctx.beginPath();
  ctx.ellipse(0, 16, 7, 3.2, 0, 0, TAU);
  ctx.fill();
});

const lanternSpec = () => spec(-18.5, -14.5, 37, 37, ctx => {
  const lantern = ctx.createRadialGradient(0, 4, 1, 0, 4, 18);
  lantern.addColorStop(0, 'rgba(254, 240, 138, 0.5)');
  lantern.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = lantern;
  ctx.beginPath(); ctx.arc(0, 4, 18, 0, TAU); ctx.fill();
});

const footSpec = () => spec(-2.5, -2.5, 5, 5, ctx => {
  ctx.fillStyle = '#475569';
  ctx.beginPath(); ctx.arc(0, 0, 2.2, 0, TAU); ctx.fill();
});

// ลำตัว + จุดตกแต่งด้านหน้า + แขนขวา (แขนขวาไม่ขยับ และไม่ทับแขนซ้าย จึงรวมภาพเดียวกันได้)
function torsoSpec(a) {
  const { body, accent, front, apron } = a;
  return spec(-7.5, -12, 18, 11.5, ctx => {
    ctx.fillStyle = body;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-6.5, -11, 13, 9.5, 4.5);
    ctx.fill();
    ctx.stroke();
    if (front) {
      ctx.fillStyle = accent;
      ctx.beginPath();
      if (apron) ctx.roundRect(-3.5, -9, 7, 6, 2);
      else ctx.roundRect(-4.5, -10.5, 9, 2.2, 1);
      ctx.fill();
    }
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.arc(7.2, -7, 2.2, 0, TAU); ctx.fill(); ctx.stroke();
  });
}

function armSpec(body) {
  return spec(-3, -3, 6, 6, ctx => {
    ctx.fillStyle = body;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.arc(0, 0, 2.2, 0, TAU); ctx.fill(); ctx.stroke();
  });
}

function headSpec(a) {
  const { skin, hair, front, hat } = a;
  return spec(-10, -31, 20, 22, ctx => {
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.4;
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.roundRect(-8.5, -24, 17, 14, 7);
    ctx.fill();
    ctx.stroke();

    if (front) {
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.roundRect(-8.5, -24.5, 17, 5.2, [7, 7, 2, 2]);
      ctx.fill();

      ctx.fillStyle = '#1e293b';
      ctx.beginPath(); ctx.arc(-3.5, -16.5, 1.6, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3.5, -16.5, 1.6, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(-3.9, -17, 0.65, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3.1, -17, 0.65, 0, TAU); ctx.fill();

      ctx.fillStyle = 'rgba(251, 113, 133, 0.55)';
      ctx.beginPath(); ctx.ellipse(-5.5, -14.2, 2, 1.1, 0, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.ellipse(5.5, -14.2, 2, 1.1, 0, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = hair;
      ctx.beginPath();
      ctx.roundRect(-8.5, -24.5, 17, 14, 7);
      ctx.fill();
      ctx.stroke();
    }

    if (hat === 'chef') {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.roundRect(-7, -30, 14, 7, 3.5); ctx.fill(); ctx.stroke();
    } else if (hat === 'helmet') {
      ctx.fillStyle = '#facc15';
      ctx.beginPath(); ctx.roundRect(-9, -26.5, 18, 4.5, 2.5); ctx.fill(); ctx.stroke();
    } else if (hat === 'police') {
      ctx.fillStyle = '#1e40af';
      ctx.beginPath(); ctx.roundRect(-8.5, -26.5, 17, 4.5, 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.beginPath(); ctx.arc(0, -24.5, 1.3, 0, TAU); ctx.fill();
    } else if (hat === 'cap') {
      ctx.fillStyle = '#fb7185';
      ctx.beginPath(); ctx.roundRect(-8, -26, 17, 4, 2); ctx.fill(); ctx.stroke();
    }
  });
}

const badgeSpec = () => spec(-3.5, -3.5, 7, 7, ctx => {
  ctx.fillStyle = '#fef08a';
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.arc(0, 0, 2.6, 0, TAU); ctx.fill(); ctx.stroke();
});

const TAG_FONT = 'bold 9.5px sans-serif';
let measureCtx = null;

function tagSpec(a) {
  const { text, color } = a;
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = TAG_FONT;
  measureCtx.textAlign = 'center';
  const m = measureCtx.measureText(text);
  const left = Math.ceil(m.actualBoundingBoxLeft || m.width / 2) + 1;
  const right = Math.ceil(m.actualBoundingBoxRight || m.width / 2) + 1;
  const asc = Math.ceil(m.actualBoundingBoxAscent || 10) + 1;
  const desc = Math.ceil(m.actualBoundingBoxDescent || 3) + 1;
  return spec(-left, -asc, left + right, asc + desc, ctx => {
    ctx.font = TAG_FONT;
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 0);
  });
}

function carryCrystalSpec(color) {
  return spec(-5.5, -35.5, 11, 13, ctx => {
    ctx.fillStyle = '#334155';
    ctx.beginPath(); ctx.moveTo(0, -35); ctx.lineTo(5, -29); ctx.lineTo(0, -23); ctx.lineTo(-5, -29); ctx.closePath(); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.moveTo(0, -33.5); ctx.lineTo(3.5, -29); ctx.lineTo(0, -24.5); ctx.lineTo(-3.5, -29); ctx.closePath(); ctx.fill();
  });
}

function carryItemSpec(color) {
  return spec(-6, -34, 12, 9, ctx => {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.roundRect(-5, -33, 10, 7, 3); ctx.fill(); ctx.stroke();
  });
}

// ของที่ถือ -> { key, factory, color } (สีตามกฎเดียวกับ drawAgent4Dir)
const carryInfo = new Map();
function getCarryInfo(carrying) {
  let info = carryInfo.get(carrying);
  if (!info) {
    if (carrying.startsWith('crystal_')) {
      const r = carrying.split('_')[1];
      const color = r === 'rare' ? '#facc15' : r === 'medium' ? '#c084fc' : '#38bdf8';
      info = { key: `A|cc|${color}`, factory: carryCrystalSpec, color };
    } else {
      const color = carrying === 'fish' ? '#38bdf8'
                  : carrying === 'herb' ? '#10b981'
                  : carrying.includes('tree') ? '#a16207'
                  : carrying === 'gold_ore' ? '#facc15'
                  : carrying === 'stone' ? '#94a3b8' : '#fb7185';
      info = { key: `A|ci|${color}`, factory: carryItemSpec, color };
    }
    carryInfo.set(carrying, info);
  }
  return info;
}

// ภาพวาดสำเร็จรูปของตัวละคร (assets.js characterSprite) จุดยึด = จุดเท้า | ป่วย = ย้อมเขียวซีด
function charSpec(a) {
  const { f, sick } = a;
  return spec(Math.floor(f.left) - 1, Math.floor(f.top) - 1, Math.ceil(f.width) + 2, Math.ceil(f.height) + 2, ctx => {
    if (sick) ctx.filter = SICK_FILTER;
    drawSprite(ctx, f, 0, 0);
  });
}
// หัวของรูปเวกเตอร์ (ตรงกับ characters.js) → ป้าย/ของที่ถือเลื่อนตามความสูงของภาพ
const VECTOR_HEAD_TOP = 14 - 24.5;

export class AgentView {
  constructor() {
    this.kind = 'agent';
    this.root = new Container();
    this.shadow = newSprite(this.root);
    this.flip = new Container();
    this.root.addChild(this.flip);
    this.footL = newSprite(this.flip);
    this.footR = newSprite(this.flip);
    this.torso = newSprite(this.flip);
    this.armL = newSprite(this.flip);
    this.head = newSprite(this.flip);
    // ชิ้นที่ใช้ไม่บ่อย (ตะเกียงกลางคืน, เหรียญกิลด์, ป้าย, ของที่ถือ) สร้างเมื่อต้องใช้ครั้งแรก
    // ชาวเมืองส่วนใหญ่จึงมี display object 8 ชิ้นแทน 12 (render group สร้างคำสั่งวาดใหม่เร็วขึ้นตอนคนเยอะ)
    this.lantern = null;
    this.badge = null;
    this.tag = null;
    this.carry = null;
    // ภาพวาดสำเร็จรูปของตัวละคร (สร้างเมื่อมีภาพ)
    this.artRoot = null;
    this.art = null;
    // หน้าตาที่จำไว้: หา texture ใหม่เฉพาะตอนค่าที่มีผลเปลี่ยน (ไม่ต่อ string key ทุกเฟรม)
    this.look = { body: null, accent: null, front: null, apron: null, skin: null, hair: null, hat: null, eTorso: null, eArm: null, eHead: null,
      tagSig: null, eTag: null, carry: null, eCarry: null };
    this.seen = -1;
    this.depth = 0;
    this.seq = 0;
  }

  /** gx, gy, walkPhase = ค่าที่ใช้วาด (ผ่าน positionSmoother แล้ว) */
  update(agent, cache, isNight, animTime, gx = agent.gx, gy = agent.gy, walkPhase = agent.walkPhase) {
    this.root.position.set((gx - gy) * HW, (gx + gy) * HH);

    const isMoving = agent.state === 'MOVING' || agent.state === 'RETURNING';
    const isWorking = agent.state === 'WORKING';
    const bob = isMoving ? Math.abs(Math.sin(walkPhase * 1.2)) * 3.2 : (isWorking ? Math.abs(Math.sin(animTime * 10)) * 2 : 0);
    const isFront = agent.dir === 'SE' || agent.dir === 'SW';
    const flipX = (agent.dir === 'SW' || agent.dir === 'NW') ? -1 : 1;

    place(this.shadow, cache.get('A|shadow', agentShadowSpec, null, true), 0, 0);
    if (isNight && !this.lantern) { this.lantern = new Sprite(Texture.EMPTY); this.root.addChildAt(this.lantern, 1); }
    if (this.lantern) {
      this.lantern.visible = !!isNight;
      if (isNight) place(this.lantern, cache.get('A|lantern', lanternSpec, null, true), 0, 0);
    }

    const L = this.look;
    // ภาพวาดสำเร็จรูป: ซ่อนชิ้นเวกเตอร์ แสดงภาพเดียว (กลับซ้ายขวารอบจุดเท้า) | ไม่มีภาพ = ชิ้นเวกเตอร์เดิม
    const pose = !isMoving ? 'idle' : Math.sin(walkPhase * 1.4) >= 0 ? 'walkA' : 'walkB';
    const art = characterSprite(agent, isFront, pose);
    let dy = 0;
    if (art) {
      this.flip.visible = false;
      if (!this.artRoot) {
        this.artRoot = new Container();
        this.art = newSprite(this.artRoot);
        this.root.addChildAt(this.artRoot, this.root.getChildIndex(this.flip) + 1);
      }
      this.artRoot.visible = true;
      this.artRoot.position.set(0, 15 - bob);
      this.artRoot.scale.x = characterFlip(agent.dir) ? -1 : 1;
      const key = `C|${art.name}|${agent.isSick ? 1 : 0}|${spritesVersion()}`;
      place(this.art, cache.find(key) || cache.get(key, charSpec, { f: art, sick: !!agent.isSick }), 0, 0);
      dy = 15 + art.top - VECTOR_HEAD_TOP;
    } else {
      this.flip.visible = true;
      if (this.artRoot) this.artRoot.visible = false;
      this.flip.position.set(0, 14 - bob);
      this.flip.scale.x = flipX;

      const prof = agent.profession || 'villager';
      const st = AGENT_STYLES[prof] || AGENT_STYLES.villager;
      const isVillagerStyle = st === AGENT_STYLES.villager;
      const body = isVillagerStyle ? (agent.casualColor || '#60a5fa') : st.body;
      const hair = isVillagerStyle ? (agent.hairColor || '#78350f') : st.hair;
      const skin = agent.skinTone || '#ffedd5';
      const apron = prof === 'barista' || prof === 'chef';

      if (L.body !== body || L.accent !== st.accent || L.front !== isFront || L.apron !== apron || L.skin !== skin || L.hair !== hair || L.hat !== st.hat
        || !L.eTorso || L.eTorso.destroyed || L.eArm.destroyed || L.eHead.destroyed) {
        L.body = body; L.accent = st.accent; L.front = isFront; L.apron = apron; L.skin = skin; L.hair = hair; L.hat = st.hat;
        const torsoKey = `A|torso|${body}|${st.accent}|${isFront ? 1 : 0}|${apron ? 1 : 0}`;
        L.eTorso = cache.find(torsoKey) || cache.get(torsoKey, torsoSpec, { body, accent: st.accent, front: isFront, apron });
        L.eArm = cache.get(`A|arm|${body}`, armSpec, body);
        const headKey = `A|head|${skin}|${hair}|${isFront ? 1 : 0}|${st.hat}`;
        L.eHead = cache.find(headKey) || cache.get(headKey, headSpec, { skin, hair, front: isFront, hat: st.hat });
      } else {
        cache.touch(L.eTorso); cache.touch(L.eArm); cache.touch(L.eHead);
      }

      const footStep = isMoving ? Math.sin(walkPhase * 1.4) * 2 : 0;
      const foot = cache.get('A|foot', footSpec, null, true);
      place(this.footL, foot, -3.2, -1 + footStep);
      place(this.footR, foot, 3.2, -1 - footStep);
      place(this.torso, L.eTorso, 0, 0);

      const armWave = isWorking ? Math.sin(animTime * 14) * 2.5 : 0;
      place(this.armL, L.eArm, -7.2, -7 + armWave);
      place(this.head, L.eHead, 0, 0);

      if (agent.inGuild && !this.badge) this.badge = newSprite(this.flip);
      if (this.badge) {
        this.badge.visible = !!agent.inGuild;
        if (agent.inGuild) place(this.badge, cache.get('A|badge', badgeSpec, null, true), -10.5, -13 + armWave);
      }
    }

    const showTag = agent.rank > 1 || agent.inGuild || agent.isSick;
    if (showTag && !this.tag) { this.tag = new Sprite(Texture.EMPTY); this.root.addChildAt(this.tag, this.root.getChildIndex(this.flip) + 1); }
    if (this.tag) {
      this.tag.visible = !!showTag;
      if (showTag) {
        const sig = (agent.isSick ? 4 : 0) + (agent.inGuild ? 2 : 0) + (agent.rank > 1 ? agent.rank * 8 : 0);
        if (L.tagSig !== sig || !L.eTag || L.eTag.destroyed) {
          L.tagSig = sig;
          const color = agent.isSick ? '#f87171' : agent.inGuild ? '#fda4af' : '#fde047';
          // ป้ายเหนือหัว (คำตาม docs/ENGINE.md §16): '🤒 ป่วย' / '⚔️' / '★2' คั่นด้วยเว้นวรรค (ต้องตรงกันทั้ง Canvas2D และ Pixi)
          const text = [agent.isSick ? '🤒 ป่วย' : '', agent.inGuild ? '⚔️' : '', agent.rank > 1 ? '★' + agent.rank : ''].filter(Boolean).join(' ');
          const key = `A|tag|${color}|${text}`;
          L.eTag = cache.find(key) || cache.get(key, tagSpec, { text, color });
        } else {
          cache.touch(L.eTag);
        }
        place(this.tag, L.eTag, 0, -16 - bob + dy);
      }
    }

    if (agent.carrying && !this.carry) { this.carry = new Sprite(Texture.EMPTY); this.root.addChild(this.carry); }
    if (this.carry) {
      this.carry.visible = !!agent.carrying;
      if (agent.carrying) {
        if (L.carry !== agent.carrying || !L.eCarry || L.eCarry.destroyed) {
          L.carry = agent.carrying;
          const info = getCarryInfo(String(agent.carrying));
          L.eCarry = cache.get(info.key, info.factory, info.color);
        } else {
          cache.touch(L.eCarry);
        }
        place(this.carry, L.eCarry, 0, -bob + dy);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// มอนสเตอร์ (ตรงกับ drawPixelMonster)
// ---------------------------------------------------------------------------
function monShadowSpec(squash) {
  return spec(-8.5 * squash - 0.5, 11.7, 17 * squash + 1, 8.6, ctx => {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.beginPath(); ctx.ellipse(0, 16, 8.5 * squash, 3.8, 0, 0, TAU); ctx.fill();
  });
}

function monBodySpec(a) {
  const { type, flash, squash } = a;
  return spec(-13, -22, 26, 24, ctx => {
    ctx.scale(squash, 2 - squash);
    const outline = OUTLINE;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.4;

    if (type === 'slime_blue' || type === 'slime_fire') {
      ctx.fillStyle = flash ? '#ffffff' : (type === 'slime_fire' ? '#fb923c' : '#7dd3fc');
      ctx.beginPath();
      ctx.roundRect(-9, -13, 18, 13, [9, 9, 5, 5]);
      ctx.fill();
      ctx.stroke();

      if (type === 'slime_fire') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.moveTo(-4, -13); ctx.lineTo(-2, -17); ctx.lineTo(0, -14); ctx.lineTo(2, -17); ctx.lineTo(4, -13);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }

      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath(); ctx.ellipse(-4, -9.5, 2.5, 1.3, -0.3, 0, TAU); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3.5, -5.5, 1.4, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3.5, -5.5, 1.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fda4af';
      ctx.beginPath(); ctx.arc(-5.5, -4, 1.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(5.5, -4, 1.3, 0, TAU); ctx.fill();
    } else if (type === 'mushroom') {
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath(); ctx.roundRect(-5, -8, 10, 8, 3.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = flash ? '#ffffff' : '#f43f5e';
      ctx.beginPath(); ctx.roundRect(-10, -16, 20, 9.5, [9, 9, 3, 3]); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(-4.5, -12, 2, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(4.5, -12, 2, 0, TAU); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-2.2, -4, 1.2, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(2.2, -4, 1.2, 0, TAU); ctx.fill();
    } else if (type === 'cloud_puff') {
      ctx.fillStyle = flash ? '#ffffff' : '#e0e7ff';
      ctx.beginPath();
      ctx.arc(-5, -8, 5.5, 0, TAU);
      ctx.arc(5, -8, 5.5, 0, TAU);
      ctx.arc(0, -12, 6.5, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3, -8, 1.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3, -8, 1.3, 0, TAU); ctx.fill();
      ctx.fillStyle = '#f472b6';
      ctx.beginPath(); ctx.arc(-5, -6.5, 1.3, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(5, -6.5, 1.3, 0, TAU); ctx.fill();
    } else {
      ctx.fillStyle = flash ? '#ffffff' : '#a78bfa';
      ctx.beginPath(); ctx.roundRect(-8, -16, 16, 15, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(-4.5, -16.5, 2.2, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(4.5, -16.5, 2.2, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ede9fe';
      ctx.beginPath(); ctx.roundRect(-4.5, -7, 9, 5.5, 2.5); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3.2, -11, 1.4, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(3.2, -11, 1.4, 0, TAU); ctx.fill();
    }
  });
}

const hpBackSpec = () => spec(-9, 0, 18, 3.5, ctx => {
  ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
  ctx.beginPath(); ctx.roundRect(-9, 0, 18, 3.5, 1.5); ctx.fill();
});

function hpFillSpec(a) {
  const { color, w } = a;
  return spec(-8.5, 0, Math.max(1, w), 2.5, ctx => {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.roundRect(-8.5, 0, w, 2.5, 1); ctx.fill();
  });
}

// ภาพวาดสำเร็จรูปของมอนสเตอร์ (ไม่ย่อยืด — ท่าทางทำด้วย transform ของ bodyRoot) | flash = สว่างตอนโดนตี
function monSpriteSpec(a) {
  const { f, flash } = a;
  return spec(Math.floor(f.left) - 1, Math.floor(f.top) - 1, Math.ceil(f.width) + 2, Math.ceil(f.height) + 2, ctx => {
    if (flash) ctx.filter = 'brightness(1.9)';
    drawSprite(ctx, f, 0, 0);
  });
}

const monGlowSpec = () => spec(-20, -20, 40, 40, ctx => {
  const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 20);
  g.addColorStop(0, 'rgba(253, 186, 116, 1)');
  g.addColorStop(1, 'rgba(251, 146, 60, 0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, 20, 0, TAU); ctx.fill();
});

export class MonsterView {
  constructor() {
    this.kind = 'monster';
    this.root = new Container();
    this.shadow = newSprite(this.root);
    this.glow = newSprite(this.root);
    this.glow.blendMode = 'add';
    this.glow.visible = false;
    // ตัวมอน: ย่อ/ยืด หมุน กลับซ้ายขวา รอบจุดเท้า
    this.bodyRoot = new Container();
    this.root.addChild(this.bodyRoot);
    this.body = newSprite(this.bodyRoot);
    this.hpBack = newSprite(this.root);
    this.hpFill = newSprite(this.root);
    this.seen = -1;
    this.depth = 0;
    this.seq = 0;
  }

  update(mon, cache, isNight, animTime, gx = mon.gx, gy = mon.gy) {
    this.root.position.set((gx - gy) * HW, (gx + gy) * HH);
    const art = monsterSprite(mon.type);
    if (art) { this.updateArt(mon, cache, art, gx, gy); return; }
    this.root.alpha = 1;
    this.glow.visible = false;
    this.shadow.scale.set(1, 1);
    this.bodyRoot.position.set(0, 0);
    this.bodyRoot.scale.set(1, 1);
    this.bodyRoot.rotation = 0;
    const bounce = Math.abs(Math.sin(animTime * 4.2 + (mon.animOffset || 0))) * 3.5;
    const squash = bounce < 0.8 ? 1.1 : 0.96;
    const sq = squash === 1.1 ? 1 : 0;
    place(this.shadow, cache.get(`M|shadow|${sq}`, monShadowSpec, squash, true), 0, 0);

    const flash = mon.hitFlash > 0;
    const bodyKey = `M|body|${mon.type}|${flash ? 1 : 0}|${sq}`;
    place(this.body, cache.find(bodyKey) || cache.get(bodyKey, monBodySpec, { type: mon.type, flash, squash }), 0, 15 - bounce);
    this.placeHp(mon, cache, -10 - bounce);
  }

  // ภาพวาด + ท่าทาง (game/render/monsterAnim.js) ตรงกับ drawMonsterSprite ใน characters.js
  updateArt(mon, cache, art, gx, gy) {
    const p = monsterAnim.pose(mon, gx, gy);
    const f = (p.frame === 'f2' && spriteFrame(`monster.${mon.type}.f2`)) || art;
    this.root.alpha = p.alpha;
    // เงาบนพื้น: วงรีเดิม (กว้าง 8.5) ย่อขยายตามขนาดภาพและความสูงที่ลอย
    const shadow = cache.get('M|shadow|1', monShadowSpec, 1.1, true);
    const k = (Math.max(5, f.width * 0.36) * p.shadow) / (8.5 * 1.1);
    this.shadow.texture = shadow.texture;
    this.shadow.scale.set(k, k);
    this.shadow.position.set(p.shake + shadow.x * k, 16 + (shadow.y - 16) * k);
    const footY = 15 + p.oy;
    if (p.glow > 0) {
      const g = cache.get('M|glow', monGlowSpec, null, true);
      const gk = (f.width * 0.75) / 20;
      this.glow.visible = true;
      this.glow.texture = g.texture;
      this.glow.scale.set(gk, gk);
      this.glow.position.set(p.ox + g.x * gk, footY - f.height * 0.55 + g.y * gk);
      this.glow.alpha = p.glow;
    } else this.glow.visible = false;
    const key = `M|spr|${f.name}|${p.flash ? 1 : 0}|${spritesVersion()}`;
    place(this.body, cache.find(key) || cache.get(key, monSpriteSpec, { f, flash: p.flash }), 0, 0);
    this.bodyRoot.position.set(p.ox, footY);
    this.bodyRoot.rotation = p.rot;
    this.bodyRoot.scale.set(p.flip ? -p.sx : p.sx, p.sy);
    const showHp = p.alpha >= 1;
    this.hpBack.visible = showHp;
    if (showHp) this.placeHp(mon, cache, footY + art.top * p.sy - 6);
    else this.hpFill.visible = false;
  }

  placeHp(mon, cache, top) {
    this.hpBack.visible = true;
    place(this.hpBack, cache.get('M|hpback', hpBackSpec, null, true), 0, top);
    const ratio = Math.max(0, mon.hp / mon.maxHp);
    // ความยาวหลอดเลือดปัดทีละ 0.25 พิกเซล ไม่ให้มีภาพหลอดเลือดเยอะเกิน
    const w = Math.round(17 * ratio * 4) / 4;
    this.hpFill.visible = w > 0;
    if (w > 0) {
      const color = mon.tier === 'rare' ? '#facc15' : '#fb7185';
      const key = `M|hp|${color}|${w}`;
      place(this.hpFill, cache.find(key) || cache.get(key, hpFillSpec, { color, w }), 0, top + 0.5);
    }
  }
}

// ---------------------------------------------------------------------------
// คริสตัลดรอป (ตรงกับ drawCrystalDrop)
// ---------------------------------------------------------------------------
const dropShadowSpec = () => spec(-6.5, 13, 13, 6, ctx => {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(0, 16, 6, 2.5, 0, 0, TAU); ctx.fill();
});

function crystalSpec(a) {
  const { color, tier } = a;
  const spr = dropSprite(tier);
  if (spr) {
    const x0 = Math.floor(spr.left) - 1, y0 = Math.floor(16 + spr.top) - 1;
    return spec(x0, y0, Math.ceil(spr.width) + 2, Math.ceil(spr.height) + 2, ctx => drawSprite(ctx, spr, 0, 16));
  }
  return spec(-6.5, 1.5, 13, 15, ctx => {
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, 2); ctx.lineTo(6, 9); ctx.lineTo(0, 16); ctx.lineTo(-6, 9);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 4); ctx.lineTo(4.5, 9); ctx.lineTo(0, 14); ctx.lineTo(-4.5, 9);
    ctx.closePath(); ctx.fill();
  });
}

export class DropView {
  constructor() {
    this.kind = 'drop';
    this.root = new Container();
    this.shadow = newSprite(this.root);
    this.crystal = newSprite(this.root);
    this.seen = -1;
    this.depth = 0;
    this.seq = 0;
  }

  update(drop, cache, isNight, animTime, gx = drop.gx, gy = drop.gy) {
    this.root.position.set((gx - gy) * HW, (gx + gy) * HH);
    const floatY = Math.sin(animTime * 4 + (drop.anim || 0)) * 2.5;
    const color = drop.tier === 'rare' ? '#facc15' : drop.tier === 'medium' ? '#c084fc' : '#38bdf8';
    place(this.shadow, cache.get('D|shadow', dropShadowSpec, null, true), 0, 0);
    const tier = drop.tier || 'common';
    const key = `D|crystal|${color}|${tier}|${spritesVersion()}`;
    place(this.crystal, cache.find(key) || cache.get(key, crystalSpec, { color, tier }), 0, floatY);
  }
}
