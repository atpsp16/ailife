// ผู้ดูแล: ผู้ช่วย1 — แถบ "ต้องตัดสินใจ" (docs/ENGINE.md §19): เรื่องที่ผู้เล่นควรจัดการ พร้อมปุ่มพาไปแก้
// อ่านอย่างเดียว (state + world) ไม่แก้อะไร — คอลัมน์ขวา (game/ui/rightcol.js) วาดจากผลของ getAlerts
import { foodDaysLeft } from '@/game/sim/systems/economy';
import { freeBeds, staffing } from '@/game/sim/systems/construction';
import { hasBuilding } from '@/game/sim/world/grid';
import { lastRaid } from '@/game/sim/systems/guild';
import { formatWait } from '@/game/sim/systems/diplomacy';
import { isWarOffer, liveWarsOf, minutesToBattle, offerLine, victoryRows, warRole } from '@/game/ui/diplomacy';

/**
 * @typedef {{ label: string, cat?: string, tab?: string, command?: string, params?: object }} AlertAction
 *   cat/tab = เปิดลิ้นชักหมวดนั้น (game/ui/drawer.js openCategory) | command = ส่งคำสั่งทันที (runCommand)
 * @typedef {{ key: string, level: 'info'|'warn'|'danger', text: string, action?: AlertAction }} Alert
 */

const LEVEL_ORDER = { danger: 0, warn: 1, info: 2 };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

const nameOf = (state, id) => state.kingdoms?.[id]?.name ?? String(id ?? '?');
const waitText = (m) => safe(() => formatWait(m), `อีก ${Math.max(1, Math.ceil(m / 60))} ชม.`);

/**
 * เรื่องที่ต้องตัดสินใจของเมือง kId เรียงจากด่วนสุด
 * @param {object} state gameState
 * @param {string} kId
 * @param {object} [world] isoWorld (ไม่ส่ง = simulation.world)
 * @returns {Alert[]}
 */
export function getAlerts(state, kId, world) {
  const k = state?.kingdoms?.[kId];
  if (!k) return [];
  /** @type {Alert[]} */
  const out = [];

  // อาหารใกล้หมด (foodDaysLeft ของผู้ช้วย5: Infinity = ไม่ลดลง)
  const days = safe(() => foodDaysLeft(state, kId), Infinity);
  if (Number.isFinite(days) && days < 2) {
    out.push({
      key: 'food',
      level: days < 1 ? 'danger' : 'warn',
      text: `อาหารเหลือพอ ${days <= 0 ? 'ไม่ถึงวัน' : `${days.toFixed(1)} วัน`}`,
      action: { label: 'แก้', cat: 'build', tab: 'build' },
    });
  }

  // ค้างค่าจ้างมืออาชีพ
  const unpaid = num(k.econ?.wages?.unpaidDays);
  if (unpaid > 0) out.push({ key: 'wages', level: 'danger', text: `ค้างค่าจ้างมืออาชีพ ${unpaid} วัน — โบนัสอาชีพลดลง`, action: { label: 'ดู', cat: 'policy', tab: 'policy' } });

  // มอนสเตอร์ขโมยอาหารในคลัง: lastRaid ของผู้ช้วย5 (guild.js) → { stolen, cap, night, current } | null
  // current = ยังเป็น "คืน" ที่โดน (ถึงเที่ยงวันรุ่งขึ้น) | ยังไม่มีกิลด์/ตำรวจ → พาไปสร้าง, มีแล้ว → พาไปรับคนเข้ากิลด์
  const raid = safe(() => lastRaid(state, kId), null);
  if (raid?.current && num(raid.stolen) > 0) {
    const guarded = Boolean(world) && (safe(() => hasBuilding(world, kId, 'guild_hall'), false) || safe(() => hasBuilding(world, kId, 'police_station'), false));
    out.push({
      key: 'raid',
      level: 'warn',
      text: `มอนสเตอร์ขโมยอาหารไป ${Math.round(num(raid.stolen))} หน่วยคืนล่าสุด`,
      action: guarded ? { label: 'กิลด์', cat: 'people', tab: 'guild' } : { label: 'สร้างกิลด์', cat: 'build', tab: 'build' },
    });
  }

  // คนป่วย → จ่ายยาได้ทันที
  const sick = num(k.sickCount);
  if (sick > 0) out.push({ key: 'sick', level: sick >= 3 ? 'danger' : 'warn', text: `ผู้ป่วย ${sick} คน`, action: { label: 'จ่ายยา', command: 'healSick' } });

  // เตียงเต็ม (มีคนแล้ว แต่ไม่มีเตียงว่าง = คนใหม่ย้ายเข้าไม่ได้)
  const beds = safe(() => freeBeds(state, kId, world), null);
  if (beds === 0 && num(k.pop) > 0) out.push({ key: 'beds', level: 'warn', text: `เตียงเต็ม (${num(k.pop)}/${num(k.beds)}) คนใหม่ย้ายเข้าไม่ได้`, action: { label: 'สร้างบ้าน', cat: 'build', tab: 'build' } });

  // ความสุขต่ำ / ความไม่สงบสูง
  const happy = Math.round(num(k.happiness));
  if (happy < 50) out.push({ key: 'happiness', level: happy < 30 ? 'danger' : 'warn', text: `ความสุขต่ำ (${happy})`, action: { label: 'ดู', cat: 'policy', tab: 'policy' } });
  const unrest = Math.round(num(k.unrest));
  if (unrest >= 50) out.push({ key: 'unrest', level: unrest >= 75 ? 'danger' : 'warn', text: `ความไม่สงบสูง (${unrest})`, action: { label: 'ดู', cat: 'policy', tab: 'policy' } });

  // สงคราม (§21 ②): ถูกประกาศ/คำขาด + นับถอยหลัง | เราประกาศ | เราช่วยรบ — ไปแท็บสงคราม
  for (const w of safe(() => liveWarsOf(kId), [])) {
    const role = warRole(w, kId);
    const left = waitText(minutesToBattle(w));
    if (role === 'defender') {
      const gold = Math.round(num(w.demand?.gold));
      const what = gold > 0 ? `ยื่นคำขาด ทอง ${gold}` : 'ประกาศสงครามกับเรา';
      const stance = w.stance === 'fight' ? ' (เราเลือกสู้)' : '';
      out.push({ key: `war-${w.id}`, level: 'danger', text: `⚔️ ${nameOf(state, w.attacker)} ${what} — รบ${left}${stance}`, action: { label: 'ตอบ', cat: 'diplomacy', tab: 'war' } });
    } else if (role === 'attacker') {
      out.push({ key: `war-${w.id}`, level: 'warn', text: `⚔️ เราประกาศสงครามกับ ${nameOf(state, w.defender)} — รบ${left}`, action: { label: 'ดู', cat: 'diplomacy', tab: 'war' } });
    } else {
      const ally = role === 'ally-attacker' ? w.attacker : w.defender;
      out.push({ key: `war-${w.id}`, level: 'warn', text: `⚔️ เราช่วย ${nameOf(state, ally)} รบ — รบ${left}`, action: { label: 'ดู', cat: 'diplomacy', tab: 'war' } });
    }
  }

  // ข้อเสนอที่รอตอบ (§17 + §21 ③): ขอให้ช่วยรบ = แยกเป็นเรื่องด่วน | คำขาดอยู่ในการ์ดสงครามแล้ว | ที่เหลือ = ข้อแรก + จำนวน
  const inbox = Array.isArray(k.diplo?.inbox) ? k.diplo.inbox.filter((o) => o && o.id && o.from) : [];
  for (const o of inbox.filter((x) => isWarOffer(x) && x.type === 'help')) {
    out.push({ key: `ally-${o.id}`, level: 'warn', text: `🤝 ${offerLine(o)}`, action: { label: 'ตอบ', cat: 'diplomacy', tab: 'war' } });
  }
  const general = inbox.filter((x) => !isWarOffer(x));
  if (general.length) {
    const more = general.length > 1 ? ` (+อีก ${general.length - 1})` : '';
    out.push({ key: 'inbox', level: 'info', text: `${offerLine(general[0])}${more}`, action: { label: 'ดู', cat: 'diplomacy', tab: 'trade' } });
  }

  // ทางชนะ (§21 ④): เมืองที่เข้าเงื่อนไขแล้ว (กำลังนับวัน) — คู่แข่ง = เตือนให้สกัด, เรา = บอกให้รักษาไว้
  for (const r of safe(() => victoryRows(kId) ?? [], [])) {
    const lead = r.leader;
    const days = num(lead?.days);
    if (!lead?.kingdomId || days <= 0) continue;
    const need = Math.max(0, num(r.progress?.needDays) - days);
    if (lead.kingdomId === kId) out.push({ key: `win-${r.kind}`, level: 'info', text: `🏆 เราเข้าเงื่อนไข${r.title} — รักษาไว้อีก ${need} วันจะชนะ`, action: { label: 'ดู', cat: 'diplomacy', tab: 'victory' } });
    else out.push({ key: `win-${r.kind}`, level: 'warn', text: `🏆 ${lead.name ?? nameOf(state, lead.kingdomId)} เข้าเงื่อนไข${r.title} — อีก ${need} วันจะชนะ`, action: { label: 'ดู', cat: 'diplomacy', tab: 'victory' } });
  }

  // คำแนะนำของที่ปรึกษา (การ์ดที่ปรึกษาแสดงรายละเอียด — ที่นี่ใช้นับรวมบนปุ่มคอลัมน์ขวาของจอแคบ)
  const advice = Array.isArray(k.ai?.memory?.advice) ? k.ai.memory.advice.length : 0;
  if (advice) out.push({ key: 'advice', level: 'info', text: `ที่ปรึกษามีคำแนะนำ ${advice} เรื่อง` });

  // อาคารขาดคน (ผลผลิตลดตามสัดส่วน)
  const st = safe(() => staffing(state, kId, world), null);
  if (st && st.slots > 0 && st.staffed < st.slots) {
    out.push({ key: 'staff', level: 'info', text: `อาคารขาดคน ${st.slots - st.staffed} ตำแหน่ง (มีคน ${st.staffed}/${st.slots}) ผลผลิตลดลง`, action: { label: 'ดู', cat: 'people', tab: 'people' } });
  }

  return out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}
