import { characterFlip, characterSprite, drawSprite, monsterSprite, spriteFrame } from '@/game/render/assets';
import { agentPose, CARRY_DROP_NO_TAG, hasAgentTag } from '@/game/render/agentPose';
import { monsterAnim } from '@/game/render/monsterAnim';

// ภาพตัวละครตอนป่วย: ย้อมเขียวซีดเล็กน้อย (มีป้าย '🤒 ป่วย' ด้วย)
export const SICK_FILTER = 'sepia(0.35) hue-rotate(55deg) saturate(1.25)';
// หัวของรูปเวกเตอร์อยู่ที่ y + 14 - 24.5 → ภาพวาดหัวสูง/ต่ำกว่าเท่าไร ป้ายและของที่ถือเลื่อนตาม
const VECTOR_HEAD_TOP = 14 - 24.5;

export class CharacterRenderer {
  drawAgent4Dir(ctx, x, y, agent, isNight = false) {
    // ท่าทางร่วมกับ Pixi (game/render/agentPose.js): เดินยกตัวเบาๆ ตามก้าว / ทำงานโยกเอียง+ย่อ ไม่ลอย / ยืนนิ่ง
    const P = agentPose(agent, agent.walkPhase, this.animTime);
    const bob = P.bob;
    const isFront = agent.dir === 'SE' || agent.dir === 'SW';
    const flipX = (agent.dir === 'SW' || agent.dir === 'NW') ? -1 : 1;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
    ctx.beginPath();
    ctx.ellipse(x, y + 16, 7, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    // แสงตะเกียงถือเดินตอนกลางคืน
    if (isNight) {
      const lantern = ctx.createRadialGradient(x, y + 4, 1, x, y + 4, 18);
      lantern.addColorStop(0, 'rgba(254, 240, 138, 0.5)');
      lantern.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = lantern;
      ctx.beginPath(); ctx.arc(x, y + 4, 18, 0, Math.PI * 2); ctx.fill();
    }

    // ภาพวาดสำเร็จรูป (assets.js characterSprite) | ไม่มีภาพ = รูปเวกเตอร์เดิม
    const art = characterSprite(agent, isFront, P.pose);
    let dy = 0;
    if (art) {
      ctx.save();
      if (agent.isSick) ctx.filter = SICK_FILTER;
      // โยก/ย่อรอบจุดเท้า
      ctx.translate(x, y + 15 - bob);
      if (P.rot) ctx.rotate(P.rot);
      if (P.sy !== 1) ctx.scale(1, P.sy);
      drawSprite(ctx, art, 0, 0, characterFlip(agent.dir));
      ctx.restore();
      dy = 15 + art.top - VECTOR_HEAD_TOP;
    } else {
      ctx.save();
      ctx.translate(x, y + 14 - bob);
      if (P.rot) ctx.rotate(P.rot);
      ctx.scale(flipX, P.sy);

      const prof = agent.profession || 'villager';
      const skin = agent.skinTone || '#ffedd5';
      const outline = '#334155';

      const styles = {
        villager:    { body: agent.casualColor || '#60a5fa', accent: '#ffffff', hair: agent.hairColor || '#78350f', hat: 'none' },
        fisherman:   { body: '#0284c7', accent: '#fef08a', hair: '#78350f', hat: 'cap' },
        herbalist:   { body: '#10b981', accent: '#d1fae5', hair: '#451a03', hat: 'none' },
        chef:        { body: '#ffffff', accent: '#fca5a5', hair: '#f59e0b', hat: 'chef' },
        builder_eng: { body: '#fb923c', accent: '#fef08a', hair: '#78350f', hat: 'helmet' },
        doctor:      { body: '#f8fafc', accent: '#38bdf8', hair: '#334155', hat: 'none' },
        police:      { body: '#3b82f6', accent: '#fde047', hair: '#1e293b', hat: 'police' },
        barista:     { body: '#34d399', accent: '#fef3c7', hair: '#57534e', hat: 'cap' },
        office:      { body: '#64748b', accent: '#f87171', hair: '#451a03', hat: 'none' }
      };
      const st = styles[prof] || styles.villager;

      const footStep = P.footStep;
      ctx.fillStyle = '#475569';
      ctx.beginPath(); ctx.arc(-3.2, -1 + footStep, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(3.2, -1 - footStep, 2.2, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = st.body;
      ctx.strokeStyle = outline;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(-6.5, -11, 13, 9.5, 4.5);
      ctx.fill();
      ctx.stroke();

      if (isFront) {
        ctx.fillStyle = st.accent;
        if (prof === 'barista' || prof === 'chef') {
          ctx.beginPath(); ctx.roundRect(-3.5, -9, 7, 6, 2); ctx.fill();
        } else {
          ctx.beginPath(); ctx.roundRect(-4.5, -10.5, 9, 2.2, 1); ctx.fill();
        }
      }

      const armWave = P.armWave;
      ctx.fillStyle = st.body;
      ctx.beginPath(); ctx.arc(-7.2, -7 + armWave, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(7.2, -7, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.roundRect(-8.5, -24, 17, 14, 7);
      ctx.fill();
      ctx.stroke();

      if (isFront) {
        ctx.fillStyle = st.hair;
        ctx.beginPath();
        ctx.roundRect(-8.5, -24.5, 17, 5.2, [7, 7, 2, 2]);
        ctx.fill();

        ctx.fillStyle = '#1e293b';
        ctx.beginPath(); ctx.arc(-3.5, -16.5, 1.6, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(3.5, -16.5, 1.6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(-3.9, -17, 0.65, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(3.1, -17, 0.65, 0, Math.PI * 2); ctx.fill();

        ctx.fillStyle = 'rgba(251, 113, 133, 0.55)';
        ctx.beginPath(); ctx.ellipse(-5.5, -14.2, 2, 1.1, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(5.5, -14.2, 2, 1.1, 0, 0, Math.PI * 2); ctx.fill();
      } else {
        ctx.fillStyle = st.hair;
        ctx.beginPath();
        ctx.roundRect(-8.5, -24.5, 17, 14, 7);
        ctx.fill();
        ctx.stroke();
      }

      if (st.hat === 'chef') {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.roundRect(-7, -30, 14, 7, 3.5); ctx.fill(); ctx.stroke();
      } else if (st.hat === 'helmet') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.roundRect(-9, -26.5, 18, 4.5, 2.5); ctx.fill(); ctx.stroke();
      } else if (st.hat === 'police') {
        ctx.fillStyle = '#1e40af';
        ctx.beginPath(); ctx.roundRect(-8.5, -26.5, 17, 4.5, 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(0, -24.5, 1.3, 0, Math.PI * 2); ctx.fill();
      } else if (st.hat === 'cap') {
        ctx.fillStyle = '#fb7185';
        ctx.beginPath(); ctx.roundRect(-8, -26, 17, 4, 2); ctx.fill(); ctx.stroke();
      }

      if (agent.inGuild) {
        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(-10.5, -13 + armWave, 2.6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      ctx.restore();
    }

    if (agent.rank > 1 || agent.inGuild || agent.isSick) {
      ctx.font = 'bold 9.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = agent.isSick ? '#f87171' : agent.inGuild ? '#fda4af' : '#fde047';
      // ป้ายเหนือหัว (คำตาม docs/ENGINE.md §16): '🤒 ป่วย' / '⚔️' / '★2' คั่นด้วยเว้นวรรค (ต้องตรงกันทั้ง Canvas2D และ Pixi)
      const tag = [agent.isSick ? '🤒 ป่วย' : '', agent.inGuild ? '⚔️' : '', agent.rank > 1 ? '★' + agent.rank : ''].filter(Boolean).join(' ');
      ctx.fillText(tag, x, y - 16 - bob + dy);
      ctx.textAlign = 'left';
    }

    if (agent.carrying) {
      const cy = dy + (hasAgentTag(agent) ? 0 : CARRY_DROP_NO_TAG);
      if (agent.carrying.startsWith('crystal_')) {
        const r = agent.carrying.split('_')[1];
        const cCol = r === 'rare' ? '#facc15' : r === 'medium' ? '#c084fc' : '#38bdf8';
        ctx.fillStyle = '#334155';
        ctx.beginPath(); ctx.moveTo(x, y - 35 - bob + cy); ctx.lineTo(x + 5, y - 29 - bob + cy); ctx.lineTo(x, y - 23 - bob + cy); ctx.lineTo(x - 5, y - 29 - bob + cy); ctx.closePath(); ctx.fill();
        ctx.fillStyle = cCol;
        ctx.beginPath(); ctx.moveTo(x, y - 33.5 - bob + cy); ctx.lineTo(x + 3.5, y - 29 - bob + cy); ctx.lineTo(x, y - 24.5 - bob + cy); ctx.lineTo(x - 3.5, y - 29 - bob + cy); ctx.closePath(); ctx.fill();
      } else {
        const itemCol = agent.carrying === 'fish' ? '#38bdf8'
                      : agent.carrying === 'herb' ? '#10b981'
                      : agent.carrying.includes('tree') ? '#a16207'
                      : agent.carrying === 'gold_ore' ? '#facc15'
                      : agent.carrying === 'stone' ? '#94a3b8' : '#fb7185';
        ctx.fillStyle = itemCol;
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.roundRect(x - 5, y - 33 - bob + cy, 10, 7, 3); ctx.fill(); ctx.stroke();
      }
    }
  }

  drawPixelMonster(ctx, x, y, mon, gx = mon.gx, gy = mon.gy) {
    // ภาพวาดสำเร็จรูป + ท่าทาง (game/render/monsterAnim.js) | ไม่มีภาพ = รูปเวกเตอร์เดิมด้านล่าง
    const art = monsterSprite(mon.type);
    if (art) { this.drawMonsterSprite(ctx, x, y, mon, art, gx, gy); return; }
    const bounce = Math.abs(Math.sin(this.animTime * 4.2 + mon.animOffset)) * 3.5;
    const squash = bounce < 0.8 ? 1.1 : 0.96;

    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.beginPath(); ctx.ellipse(x, y + 16, 8.5 * squash, 3.8, 0, 0, Math.PI * 2); ctx.fill();

    ctx.save();
    ctx.translate(x, y + 15 - bounce);
    ctx.scale(squash, 2 - squash);
    const flash = mon.hitFlash > 0;
    const outline = '#334155';
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.4;

    if (mon.type === 'slime_blue' || mon.type === 'slime_fire') {
      const mainCol = flash ? '#ffffff' : (mon.type === 'slime_fire' ? '#fb923c' : '#7dd3fc');
      ctx.fillStyle = mainCol;
      ctx.beginPath();
      ctx.roundRect(-9, -13, 18, 13, [9, 9, 5, 5]);
      ctx.fill();
      ctx.stroke();

      if (mon.type === 'slime_fire') {
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.moveTo(-4, -13); ctx.lineTo(-2, -17); ctx.lineTo(0, -14); ctx.lineTo(2, -17); ctx.lineTo(4, -13);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }

      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.beginPath(); ctx.ellipse(-4, -9.5, 2.5, 1.3, -0.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3.5, -5.5, 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(3.5, -5.5, 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fda4af';
      ctx.beginPath(); ctx.arc(-5.5, -4, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(5.5, -4, 1.3, 0, Math.PI * 2); ctx.fill();
    } else if (mon.type === 'mushroom') {
      ctx.fillStyle = '#fef3c7';
      ctx.beginPath(); ctx.roundRect(-5, -8, 10, 8, 3.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = flash ? '#ffffff' : '#f43f5e';
      ctx.beginPath(); ctx.roundRect(-10, -16, 20, 9.5, [9, 9, 3, 3]); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(-4.5, -12, 2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(4.5, -12, 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-2.2, -4, 1.2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(2.2, -4, 1.2, 0, Math.PI * 2); ctx.fill();
    } else if (mon.type === 'cloud_puff') {
      ctx.fillStyle = flash ? '#ffffff' : '#e0e7ff';
      ctx.beginPath();
      ctx.arc(-5, -8, 5.5, 0, Math.PI * 2);
      ctx.arc(5, -8, 5.5, 0, Math.PI * 2);
      ctx.arc(0, -12, 6.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3, -8, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(3, -8, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f472b6';
      ctx.beginPath(); ctx.arc(-5, -6.5, 1.3, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(5, -6.5, 1.3, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.fillStyle = flash ? '#ffffff' : '#a78bfa';
      ctx.beginPath(); ctx.roundRect(-8, -16, 16, 15, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(-4.5, -16.5, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(4.5, -16.5, 2.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ede9fe';
      ctx.beginPath(); ctx.roundRect(-4.5, -7, 9, 5.5, 2.5); ctx.fill();
      ctx.fillStyle = outline;
      ctx.beginPath(); ctx.arc(-3.2, -11, 1.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(3.2, -11, 1.4, 0, Math.PI * 2); ctx.fill();
    }

    ctx.restore();

    this.drawMonsterHp(ctx, x, y - 10 - bounce, mon);
  }

  drawMonsterHp(ctx, x, top, mon) {
    const hpRatio = Math.max(0, mon.hp / mon.maxHp);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.beginPath(); ctx.roundRect(x - 9, top, 18, 3.5, 1.5); ctx.fill();
    ctx.fillStyle = mon.tier === 'rare' ? '#facc15' : '#fb7185';
    ctx.beginPath(); ctx.roundRect(x - 8.5, top + 0.5, 17 * hpRatio, 2.5, 1); ctx.fill();
  }

  /** มอนสเตอร์ภาพวาด: เงาบนพื้น (เล็กลงเมื่อลอย) + แสงไฟ + ตัว (ท่าจาก monsterAnim) + หลอดเลือดเหนือหัว */
  drawMonsterSprite(ctx, x, y, mon, art, gx, gy) {
    const p = monsterAnim.pose(mon, gx, gy);
    const f = (p.frame === 'f2' && spriteFrame(`monster.${mon.type}.f2`)) || art;
    const footX = x + p.ox, footY = y + 15 + p.oy;
    ctx.save();
    ctx.globalAlpha = p.alpha;
    const sw = Math.max(5, f.width * 0.36) * p.shadow;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.beginPath(); ctx.ellipse(x + p.shake, y + 16, sw, sw * 0.4, 0, 0, Math.PI * 2); ctx.fill();
    if (p.glow > 0) {
      const gy0 = footY - f.height * 0.55, r = f.width * 0.75;
      const g = ctx.createRadialGradient(footX, gy0, 1, footX, gy0, r);
      g.addColorStop(0, `rgba(253, 186, 116, ${(p.glow * p.alpha).toFixed(3)})`);
      g.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(footX, gy0, r, 0, Math.PI * 2); ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.translate(footX, footY);
    if (p.rot) ctx.rotate(p.rot);
    ctx.scale(p.flip ? -p.sx : p.sx, p.sy);
    if (p.flash) ctx.filter = 'brightness(1.9)';
    drawSprite(ctx, f, 0, 0);
    ctx.restore();
    if (p.alpha >= 1) this.drawMonsterHp(ctx, x, footY + art.top * p.sy - 6, mon);
  }

}
