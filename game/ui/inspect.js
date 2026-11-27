// ผู้ดูแล: ผู้ช่วย1 — การ์ดข้อมูลสิ่งที่คลิกบนแผนที่ (UI แบบ A ซ้ายล่าง / มือถือ = sheet เหนือแถบหมวด)
// ชาวเมือง: กิจกรรม (activityLabel ของผู้ช่วย2), ของที่ถือ, สุขภาพ, อายุ, บ้าน, ให้กล้องตาม (isoWorld.follow ของผู้ช่วย4)
// อาคาร: ระดับ, เจ้าของ, คนทำงาน, คำอธิบาย, อัปเกรด (บ้านของเมืองผู้เล่น)
// รับการคลิกจาก onInspect (game/engine/input.js ของผู้ช่วย4) — มอนสเตอร์/ต้นไม้/พื้นยังขึ้น toast บรรทัดเดียวแบบเดิม
// เก็บแค่ id แล้วหา object ใหม่จาก isoWorld ทุกรอบ (ออนไลน์ object ถูกแทนที่ทุก tick)
import { activityLabel } from '@/game/ai/dialogue/activity';
import { BUILDING_BLUEPRINTS, RESOURCE_LABELS, buildingLevel, buildingLevelLabel, maxLevel } from '@/game/config/buildings';
import { getAgentRankTitle } from '@/game/config/professions';
import { BALANCE } from '@/game/config/balance';
import { gameState } from '@/game/core/state';
import { canExecute } from '@/game/commands';
import { onInspect } from '@/game/engine/input';
import { onPlacementChange } from '@/game/render/placement';
import { onFollowChange } from '@/game/render/camera';
import { controlBlockReason, myKingdom } from '@/game/ui/control';
import { announceSheet } from '@/game/ui/drawer';
import { actionAttr, escapeHtml, kColorStyle, setHtmlIfChanged } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';

const $ = (id) => document.getElementById(id);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const kName = (kId) => gameState.kingdoms?.[kId]?.name ?? kId ?? '—';

/** @type {{ kind: 'agent'|'building', id: string } | null} */
let selected = null;
let following = null;
let placing = false;
let started = false;

function findAgent(id) {
  return (isoWorld.agents ?? []).find((a) => a.id === id) ?? null;
}

function findBuilding(id) {
  const grid = isoWorld.grid ?? [];
  for (const col of grid) {
    for (const t of col ?? []) if (t?.building?.id === id) return t.building;
  }
  return null;
}

// ---------------------------------------------------------------------------
// เนื้อหาการ์ด
// ---------------------------------------------------------------------------
function carryText(a) {
  if (!a.carrying) return 'มือเปล่า';
  const key = String(a.carrying);
  const label = key.startsWith('crystal') ? 'คริสตัล' : RESOURCE_LABELS[key] ?? key;
  const n = Math.round(num(a.carryAmount));
  return n > 0 ? `${label} ${n}` : label;
}

function healthText(a) {
  const max = num(BALANCE.society?.health?.max) || 100;
  const pct = Math.round((num(a.health ?? max) / max) * 100);
  const word = a.isSick ? '🤒 ป่วย' : pct >= 70 ? 'แข็งแรง' : pct >= 40 ? 'อ่อนแรง' : 'ย่ำแย่';
  return `${word} (${pct}%)`;
}

function homeText(a) {
  if (!a.homeId) return 'ไร้บ้าน';
  const home = findBuilding(a.homeId);
  return home ? buildingLevelLabel(home).replace(/^\S+\s/, '') : 'มีบ้าน';
}

function agentHtml(a) {
  const k = gameState.kingdoms?.[a.kingdom];
  const initial = [...String(a.name ?? '?').trim()][0] ?? '?';
  const rank = getAgentRankTitle(a);
  const isMine = a.kingdom === myKingdom();
  const rows = [
    ['ถืออยู่', carryText(a)],
    ['สุขภาพ', healthText(a)],
    ['อายุ', Number.isFinite(Number(a.age)) ? `${Math.floor(num(a.age))} ปี` : '—'],
    ['บ้าน', homeText(a)],
  ];
  if (a.inGuild) rows.push(['กิลด์', '⚔️ สมาชิกกิลด์']);
  const followOn = following === a.id;
  return `
    <div class="inspect-head" ${kColorStyle(k?.hex)}>
      <span class="inspect-avatar" aria-hidden="true">${escapeHtml(initial)}</span>
      <div class="inspect-who">
        <strong>${escapeHtml(a.name ?? 'ชาวเมือง')}</strong>
        <span>${escapeHtml(rank)}${isMine ? '' : ` • ${escapeHtml(kName(a.kingdom))}`}</span>
      </div>
      <button type="button" class="close-btn" ${actionAttr('closeInspect')} title="ปิด" aria-label="ปิดการ์ดข้อมูล">✕</button>
    </div>
    <div class="inspect-activity">${escapeHtml(a.indoors ? '🏠 อยู่ในอาคาร' : activityLabel(a.activity))}</div>
    <dl class="inspect-grid">${rows.map(([kLabel, v]) => `<dt>${escapeHtml(kLabel)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
    <button type="button" class="btn btn-sm${followOn ? ' btn-primary' : ''}" aria-pressed="${followOn}" ${actionAttr('toggleFollow')}>
      ${followOn ? '📍 กำลังตามคนนี้ (กดเพื่อหยุด)' : '🎥 ให้กล้องตามคนนี้'}
    </button>`;
}

function buildingHtml(b) {
  const bp = BUILDING_BLUEPRINTS[b.type] ?? {};
  const isMine = b.kingdom === myKingdom();
  const staff = num(bp.staff);
  const workers = staff > 0 ? (isoWorld.agents ?? []).filter((a) => a.workplaceId === b.id).length : 0;
  const desc = String(bp.desc ?? '').split(/\s•\s|\. /)[0];
  const level = buildingLevel(b);
  const top = maxLevel(b.type);
  let upgrade = '';
  if (isMine && top > 1 && level < top) {
    const block = controlBlockReason(b.kingdom);
    let reason = block;
    if (!reason) {
      try {
        const dry = canExecute(b.kingdom, 'upgradeBuilding', { buildingId: b.id });
        if (!dry?.ok) reason = dry?.reason || 'อัปเกรดไม่ได้ตอนนี้';
      } catch {
        reason = 'อัปเกรดไม่ได้ตอนนี้';
      }
    }
    upgrade = `<button type="button" class="btn btn-sm btn-primary"${reason ? ` disabled title="${escapeHtml(reason)}"` : ''} ${actionAttr('runCommand', 'upgradeBuilding', { buildingId: b.id })}>⬆️ อัปเกรดเป็นระดับ ${level + 1}</button>`;
  }
  const rows = [['เจ้าของ', `${kName(b.kingdom)}${isMine ? ' (เมืองของคุณ)' : ''}`]];
  if (top > 1) rows.push(['ระดับ', `${level} จาก ${top}`]);
  if (staff > 0) rows.push(['คนทำงาน', `${workers}/${staff} คน${workers < staff ? ' (ขาดคน ผลผลิตลดลง)' : ''}`]);
  // "🏠 บ้าน ระดับ 1 (บ้านไม้)" → ไอคอนไปอยู่ในวงกลม ชื่อไม่ซ้ำไอคอน
  const label = buildingLevelLabel(b);
  const m = /^([^\s฀-๿A-Za-z0-9]+)\s+(.+)$/.exec(label);
  return `
    <div class="inspect-head" ${kColorStyle(gameState.kingdoms?.[b.kingdom]?.hex)}>
      <span class="inspect-avatar is-building" aria-hidden="true">${escapeHtml(m ? m[1] : '🏛️')}</span>
      <div class="inspect-who">
        <strong>${escapeHtml(m ? m[2] : label)}</strong>
        <span>อาคาร</span>
      </div>
      <button type="button" class="close-btn" ${actionAttr('closeInspect')} title="ปิด" aria-label="ปิดการ์ดข้อมูล">✕</button>
    </div>
    ${desc ? `<div class="inspect-activity">${escapeHtml(desc)}</div>` : ''}
    <dl class="inspect-grid">${rows.map(([kLabel, v]) => `<dt>${escapeHtml(kLabel)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
    ${upgrade}`;
}

// ---------------------------------------------------------------------------
// วาด / เปิด / ปิด
// ---------------------------------------------------------------------------
/** hud.js updateUI เรียกทุกรอบ */
export function renderInspectCard() {
  const card = $('inspectCard');
  const body = $('inspectBody');
  if (!card || !body) return;
  let html = '';
  if (selected?.kind === 'agent') {
    const a = findAgent(selected.id);
    if (a) {
      html = agentHtml(a);
    }
  } else if (selected?.kind === 'building') {
    const b = findBuilding(selected.id);
    if (b) html = buildingHtml(b);
  }
  if (!html) selected = null;
  const hide = !html || placing;
  if (card.hidden !== hide) card.hidden = hide;
  if (html) setHtmlIfChanged(body, html);
}

export function closeInspect() {
  selected = null;
  if (following) isoWorld.follow(null);
  following = null;
  renderInspectCard();
}

export function toggleFollow() {
  if (selected?.kind !== 'agent') return;
  // กล้องตามทุกเฟรมอยู่ที่ isoWorld.follow (game/render/camera.js ของผู้ช่วย4) — สถานะปุ่มอัปเดตจาก onFollowChange
  isoWorld.follow(following === selected.id ? null : selected.id);
}

/** สมัครรับการคลิกบนแผนที่ + โหมดวางอาคาร (เรียกครั้งเดียวตอนเริ่มหน้า — game/ui/events.js) */
export function initInspectCard() {
  if (started) return;
  started = true;
  onInspect(({ kind, ref, id }) => {
    const key = id ?? ref?.id;
    if ((kind !== 'agent' && kind !== 'building') || !key) return false;
    if (following && following !== key) isoWorld.follow(null);
    selected = { kind, id: key };
    renderInspectCard();
    announceSheet('inspect');
    return true;
  });
  // จอแคบ: ลิ้นชัก/คอลัมน์ขวาเปิด → ปิดการ์ดข้อมูล (ทับกันเป็น sheet เหนือแถบหมวด)
  document.addEventListener('hud:sheet', (e) => {
    if (e.detail !== 'inspect' && selected) closeInspect();
  });
  // ตามอยู่แล้วผู้เล่นลากแผนที่/กดกลับเมือง/คนหายไป → ปุ่มกลับเป็น "ให้กล้องตาม" เอง
  onFollowChange(({ id }) => {
    following = id ?? null;
    renderInspectCard();
  });
  onPlacementChange(({ active }) => {
    placing = Boolean(active);
    renderInspectCard();
  });
}
