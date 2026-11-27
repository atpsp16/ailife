// ผู้ดูแล: ผู้ช้วย6 — สมอง AI ช่วงสงครามประกาศก่อน (ENGINE §21) — เรียกทุกชั่วโมงเกมจาก aiSystem.onHour (เมือง AI ที่เล่นเองเท่านั้น)
// ฝ่ายรับ: คำขาดคุ้มจ่าย (evaluateTribute) → จ่าย | ไม่งั้นตอบ "สู้" + ขอพันธมิตรช่วยเมื่อเสี่ยง + ไม่มีคำขาดแต่เสี่ยงมาก → จ่ายทองขอสงบศึก
// ฝ่ายบุก: โอกาสชนะตกต่ำกว่าเกณฑ์ (อีกฝ่ายได้พันธมิตร/สร้างกองทัพทัน) → ยกเลิก | บุกเมืองที่ใกล้ชนะ → ชวนเมืองอื่นมารุม
// การเตรียมกองทัพช่วงนับถอยหลังอยู่ใน needs.js (ความต้องการ military/safety) → รอบคิดปกติสร้างตำรวจ/กิลด์/รับนักผจญภัย
// ไม่สุ่ม (ใช้ forecast ที่ระบบสงครามคำนวณไว้) และสั่งผ่าน executeCommand เท่านั้น
import { executeCommand } from '@/game/commands';
import { pushAiLog } from '@/game/core/logs';
import { evaluateProposal, leaderThreat } from '@/game/ai/negotiation';
import { getPersonality } from '@/game/ai/personalities';
import { isAutoAi, isPlayerWar } from '@/game/ai/mode';
import { getRelation, ledgerOf, pactBetween } from '@/game/sim/systems/diplomacy';
import { activeWars, suggestDemand, warSide } from '@/game/sim/systems/territory';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const pct = (v) => `${Math.round(num(v) * 100)}%`;
const nameOf = (ctx, id) => ctx.state.kingdoms[id]?.name ?? id;

/** บันทึกความคิดของ AI (แผงความคิด + บันทึก AI) */
function note(ctx, kId, thought, action) {
  const k = ctx.state.kingdoms[kId];
  k.lastThought = thought;
  k.lastAction = action;
  pushAiLog({ kingdomId: kId, thought, action });
}

const run = (kId, type, params) => executeCommand(kId, type, params, { source: 'ai' });

/**
 * จัดการสงครามที่ค้างของเมือง AI หนึ่งเมือง (ทุกชั่วโมงเกม)
 * @returns {string[]} คำสั่งที่ทำ (ใช้ในเทสต์)
 */
export function manageWars(ctx, kId) {
  const k = ctx.state.kingdoms[kId];
  if (!k || !isAutoAi(k) || !k.ai?.memory) return [];
  const mem = k.ai.memory;
  if (!mem.warAsks || typeof mem.warAsks !== 'object' || Array.isArray(mem.warAsks)) mem.warAsks = {};
  const done = [];
  const live = new Set();
  for (const war of activeWars(ctx.state)) {
    live.add(war.id);
    const memo = (mem.warAsks[war.id] ??= { asked: [], peace: false });
    if (!Array.isArray(memo.asked)) memo.asked = [];
    if (war.defender === kId) defend(ctx, kId, war, memo, done);
    else if (war.attacker === kId) attack(ctx, kId, war, memo, done);
  }
  for (const id of Object.keys(mem.warAsks)) if (!live.has(id)) delete mem.warAsks[id];
  return done;
}

function defend(ctx, kId, war, memo, done) {
  const A = ctx.balance.ai.war;
  const win = num(war.forecast?.attackerWin ?? 0.5);
  const enemy = nameOf(ctx, war.attacker);
  if (war.stance === null) {
    if (war.demand && evaluateProposal(ctx, kId, { type: 'tribute', from: war.attacker, warId: war.id }).accept) {
      const res = run(kId, 'respondWar', { warId: war.id, action: 'pay' });
      if (res.ok) {
        done.push('pay');
        note(ctx, kId, `ทัพของ ${enemy} มีโอกาสชนะถึง ${pct(win)} ยอมจ่ายคำขาด ${war.demand.gold} ทองดีกว่าเสียดินแดน`, `💰 จ่ายคำขาดให้ ${enemy}`);
        return;
      }
    }
    if (run(kId, 'respondWar', { warId: war.id, action: 'fight' }).ok) {
      done.push('fight');
      note(ctx, kId, `${enemy} ประกาศสงครามใส่เรา (โอกาสที่เขาจะชนะ ${pct(win)}) จึงตั้งแนวป้องกันและเร่งสร้างกองทัพ`, `🛡️ เตรียมรับศึกจาก ${enemy}`);
    }
  }
  if (war.status !== 'declared') return;
  const now = num(war.forecast?.attackerWin ?? win);
  // ไม่มีคำขาดให้จ่ายแต่เสี่ยงมาก → ยื่นทองขอสงบศึก (ครั้งเดียวต่อสงคราม)
  if (!war.demand && !memo.peace && now >= A.peaceOfferWin) {
    memo.peace = true;
    const k = ctx.state.kingdoms[kId];
    const gold = Math.min(Math.floor(num(k.resources?.gold) / 2), Math.round(suggestDemand(ctx.state, war.attacker, kId, now) * A.peaceGoldShare));
    if (gold >= ctx.balance.diplomacy.peace.minGold && run(kId, 'propose', { to: war.attacker, type: 'peace', gold, warId: war.id }).ok) {
      done.push('peace');
      note(ctx, kId, `ทัพของ ${enemy} แข็งกว่ามาก จึงยื่นทอง ${gold} ขอสงบศึก`, `🕊️ ขอสงบศึกกับ ${enemy}`);
      if (war.status !== 'declared') return;
    }
  }
  if (now >= A.askAllyWin) askAlly(ctx, kId, war, memo, done, 'defender');
}

function attack(ctx, kId, war, memo, done) {
  const A = ctx.balance.ai.war;
  const win = num(war.forecast?.attackerWin ?? 1);
  const p = getPersonality(ctx, ctx.state.kingdoms[kId]);
  const enemy = nameOf(ctx, war.defender);
  // สงครามที่ผู้เล่นประกาศเอง: AI ห้ามถอนแทนผู้เล่น (ขอพันธมิตรช่วยได้)
  const byPlayer = isPlayerWar(ctx.state.kingdoms[kId], war.id);
  // เกณฑ์ถอยเทียบกับโอกาสตอนเริ่ม (สงครามที่ถูกสั่งประกาศทั้งที่เสียเปรียบไม่ถูกยกเลิกทันที) และต้องผ่านไปอย่างน้อย cancelMinHours
  // — ผู้เล่นจะไม่เห็น "ประกาศ → ยกเลิก" ภายในไม่กี่นาที
  if (typeof memo.startWin !== 'number') memo.startWin = win;
  const hoursIn = (ctx.minutes - num(war.declaredAt)) / 60;
  if (!byPlayer && hoursIn >= A.cancelMinHours && win < Math.min(p.minWinChance, memo.startWin) - A.cancelMargin) {
    if (run(kId, 'cancelWar', { warId: war.id }).ok) {
      done.push('cancel');
      note(ctx, kId, `${enemy} เตรียมรับศึกทันจนโอกาสชนะเหลือ ${pct(win)} จึงถอนทัพก่อนจะเสียหาย`, `🏳️ ยกเลิกสงครามกับ ${enemy}`);
    }
    return;
  }
  // บุกเมืองที่กำลังจะชนะ → ชวนเมืองอื่นมาช่วยรุม (รวมหัวสกัดผู้นำ)
  if (leaderThreat(ctx, war.defender) >= ctx.balance.ai.victory.blockFrom) askAlly(ctx, kId, war, memo, done, 'attacker');
}

/** ขอเมืองที่น่าจะยอมที่สุดมาช่วยฝั่ง side (ชั่วโมงละเมือง ≤ war.maxAllyAsks ต่อสงคราม) — เมืองผู้เล่นขอเฉพาะที่สนิทพอ */
function askAlly(ctx, kId, war, memo, done, side) {
  const A = ctx.balance.ai.war;
  if (memo.asked.length >= A.maxAllyAsks) return;
  const enemyId = side === 'attacker' ? war.defender : war.attacker;
  const Q = ctx.balance.diplomacy.allyRequest;
  const score = (id) => getRelation(ctx.state, kId, id) + ledgerOf(ctx.state, id, kId).gratitude - ledgerOf(ctx.state, id, kId).grudge;
  const candidates = Object.keys(ctx.state.kingdoms).sort()
    .filter((id) => id !== kId && id !== enemyId && !warSide(war, id) && !memo.asked.includes(id) && !pactBetween(ctx.state, id, enemyId))
    .filter((id) => (isAutoAi(ctx.state.kingdoms[id])
      ? evaluateProposal(ctx, id, { type: 'help', from: kId, warId: war.id }).accept
      : getRelation(ctx.state, kId, id) >= Q.minRelation))
    .sort((a, b) => score(b) - score(a) || (a < b ? -1 : 1));
  const allyId = candidates[0];
  if (!allyId) return;
  memo.asked.push(allyId);
  const res = run(kId, 'propose', { to: allyId, type: 'help', warId: war.id });
  if (res.ok) {
    done.push(`ally:${allyId}`);
    note(ctx, kId, `ขอให้ ${nameOf(ctx, allyId)} ส่งกำลังมาช่วยรบกับ ${nameOf(ctx, enemyId)}`, `🤝 ขอพันธมิตรช่วยรบ`);
  }
}
