// ผู้ดูแล: ผู้ช่วย1 — แถบ "ต้องตัดสินใจ" (docs/ENGINE.md §19): เรื่องที่ผู้เล่นควรจัดการ พร้อมปุ่มพาไปแก้
// อ่านอย่างเดียว (state + world) ไม่แก้อะไร — คอลัมน์ขวา (game/ui/rightcol.js) วาดจากผลของ getAlerts
import { RESOURCE_LABELS } from '@/game/config/buildings';
import { foodDaysLeft } from '@/game/sim/systems/economy';
import { freeBeds, staffing } from '@/game/sim/systems/construction';
import { hasBuilding } from '@/game/sim/world/grid';

/**
 * @typedef {{ label: string, cat?: string, tab?: string, command?: string, params?: object }} AlertAction
 *   cat/tab = เปิดลิ้นชักหมวดนั้น (game/ui/drawer.js openCategory) | command = ส่งคำสั่งทันที (runCommand)
 * @typedef {{ key: string, level: 'info'|'warn'|'danger', text: string, action?: AlertAction }} Alert
 */

const LEVEL_ORDER = { danger: 0, warn: 1, info: 2 };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const resName = (key) => RESOURCE_LABELS[key] ?? key;
const bundle = (b) => (b && b.resource ? `${resName(b.resource)} ${Math.round(num(b.amount))}` : '');

function safe(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** ข้อความข้อเสนอสั้นๆ จากมุมผู้รับ (ข้อความเต็มอยู่ในแท็บ "เจรจา & ข้อเสนอ") */
function offerLine(state, o) {
  const from = state.kingdoms?.[o.from]?.name ?? o.from;
  const t = o.terms && typeof o.terms === 'object' ? o.terms : o;
  if (o.type === 'trade' && bundle(t.give) && bundle(t.get)) return `${from} เสนอ ${bundle(t.give)} แลก ${bundle(t.get)}`;
  if (o.type === 'land') return `${from} ขอซื้อที่ดิน ${Math.round(num(t.tiles))} ช่อง (ทอง ${Math.round(num(t.price))})`;
  return `${from} ส่งข้อเสนอมา`;
}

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

  // มอนสเตอร์ขโมยอาหารในคลัง (ผู้ช้วย5: econ.raid = { night, stolen, cap } คืนละเพดาน — "คืน" = เที่ยงวันถึงเที่ยงวันถัดไป)
  // แสดงตลอด "คืน" ที่โดน (ถึงเที่ยงวันรุ่งขึ้น) | ยังไม่มีกิลด์/ตำรวจ → พาไปสร้าง, มีแล้ว → พาไปรับคนเข้ากิลด์
  const raid = k.econ?.raid;
  const nowNight = Math.floor((num(state.minutes) - 720) / 1440);
  if (raid && num(raid.stolen) > 0 && raid.night === nowNight) {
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

  // ข้อเสนอค้า/ที่ดินที่รอตอบ (§17) — ข้อแรก + จำนวนที่เหลือ
  const inbox = Array.isArray(k.diplo?.inbox) ? k.diplo.inbox.filter((o) => o && o.id && o.from) : [];
  if (inbox.length) {
    const more = inbox.length > 1 ? ` (+อีก ${inbox.length - 1})` : '';
    out.push({ key: 'inbox', level: 'info', text: `${offerLine(state, inbox[0])}${more}`, action: { label: 'ดู', cat: 'diplomacy', tab: 'trade' } });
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
