// ผู้ดูแล: ผู้ช่วย1 — ประกาศผู้ชนะ + จบซีซั่น (รอบ C, docs/ENGINE.md §21 ④)
//   ออนไลน์: on(EVENTS.SEASON) ของ ai-01 (game/client/net.js)
//     phase 'ending' { season, winner: { kingdomId, name, owner|null }, kind, day, endsAt (ms) } → แบนเนอร์นับถอยหลัง #seasonBanner (ประกาศซ้ำทุก 60 วิ)
//     phase 'new' { season, last: SeasonResult|null } → หน้าต่างผลซีซั่นที่จบไป
//     SeasonResult = { season, winner, kind, day, endedAt, kingdoms: { id: { name, pop, owner|null, personality } } }
//   คนเดียว: on(EVENTS.VICTORY) ของผู้ช่วย2 { kingdomId, kind, day, title, text } → หน้าต่างประกาศชัยชนะ (เล่นต่อได้)
// หน้าต่างลง #genericModal ผ่าน registerModal ของ game/ui/modals.js (ผู้ช่วย3) | ข้อความผ่าน escapeHtml ทั้งหมด
import { on, EVENTS } from '@/game/core/events';
import { gameState } from '@/game/core/state';
import { isOnline, myKingdomId } from '@/game/client/dispatch';
import { getSession } from '@/game/client/session';
import { VICTORY_BY_KIND } from '@/game/config/victory';
import { PERSONALITY_INFO } from '@/game/ai/personalities';
import { actionAttr, escapeHtml } from '@/game/utils/dom';
import * as modals from '@/game/ui/modals';
import { openPanel } from '@/game/ui/drawer';
import { updateZoomBadge } from '@/game/ui/hud';
import { isoWorld } from '@/game/world/IsometricWorld';

const SEASON_ID = 'seasonResult';
const VICTORY_ID = 'victoryResult';
const $ = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const kindLabel = (kind) => (VICTORY_BY_KIND[kind] ? `${VICTORY_BY_KIND[kind].icon} ${VICTORY_BY_KIND[kind].title}` : 'ทางชนะ');
const winnerName = (w) => (w ? `${w.name ?? w.kingdomId}${w.owner ? ` (${w.owner})` : ''}` : '—');

/** นาที:วินาที (≥ 1 ชม. = ชม.:นาที:วินาที) */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(num(ms) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// ---------------------------------------------------------------------------
// แบนเนอร์นับถอยหลังจบซีซั่น (ออนไลน์)
// ---------------------------------------------------------------------------
let ending = null;
let timer = null;

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
}

function renderEnding() {
  const el = $('seasonBanner');
  if (!el) return;
  if (!ending) {
    el.hidden = true;
    stopTimer();
    return;
  }
  const left = num(ending.endsAt) - Date.now();
  const mine = ending.winner?.kingdomId && ending.winner.kingdomId === myKingdomId();
  const head = `🏆 ${mine ? 'เมืองของคุณ' : winnerName(ending.winner)} ชนะด้วย ${kindLabel(ending.kind)}${ending.day != null ? ` (วันที่ ${ending.day})` : ''}`;
  const tail = left > 0 ? 'ซีซั่นนี้จะจบใน' : 'กำลังเริ่มซีซั่นใหม่…';
  // ข้อความหลักเปลี่ยนเฉพาะตอนประกาศใหม่ | ตัวเลขนับถอยหลังไม่ประกาศซ้ำทุกวินาที (aria-live="off")
  const html = `<span class="season-banner-text">${escapeHtml(head)}</span>
    <span class="season-banner-count">${escapeHtml(tail)} <strong aria-live="off">${left > 0 ? escapeHtml(formatCountdown(left)) : ''}</strong></span>
    <button type="button" class="btn btn-sm" ${actionAttr('openCategory', 'diplomacy', 'victory')}>ดูทางชนะ</button>`;
  if (el.dataset.html !== html) {
    el.dataset.html = html;
    el.innerHTML = html;
  }
  el.classList.toggle('is-mine', Boolean(mine));
  el.hidden = false;
  if (left <= 0) stopTimer();
}

function onSeason(p) {
  if (!p || typeof p !== 'object') return;
  if (p.phase === 'ending') {
    ending = { season: p.season, winner: p.winner ?? null, kind: p.kind, day: p.day, endsAt: num(p.endsAt) };
    renderEnding();
    if (!timer && ending.endsAt > Date.now()) timer = setInterval(renderEnding, 1000);
    return;
  }
  if (p.phase === 'new') {
    ending = null;
    renderEnding();
    // โลกใหม่ แผนที่ใหม่ → กล้องไปเมืองของเรา (ส่งหลังโหลดโลกเสร็จ — ai-01)
    const mine = myKingdomId();
    if (mine && gameState.kingdoms?.[mine]) {
      isoWorld.focusKingdom(mine);
      updateZoomBadge();
    }
    if (p.last) showSeasonResult(p.last, p.season);
  }
}

// ---------------------------------------------------------------------------
// หน้าต่างผลซีซั่น (ออนไลน์ phase 'new')
// ---------------------------------------------------------------------------
let result = null;

/** ปุ่ม "ผลซีซั่นก่อน" ในหน้าตั้งค่า (ออนไลน์): worldInfo.lastSeason จาก onStatus ของ ai-01 */
export function showLastSeason() {
  const info = getSession().worldInfo;
  if (!info?.lastSeason) return;
  document.getElementById('settingsModal')?.classList.add('hidden');
  showSeasonResult(info.lastSeason, info.season ?? null);
}

/** เปิดหน้าต่างผลซีซั่น (ใช้ซ้ำได้จากปุ่มอื่น เช่น worldInfo.lastSeason) */
export function showSeasonResult(last, newSeason = null) {
  if (!last || typeof last !== 'object') return;
  result = { last, newSeason };
  openPanel(SEASON_ID);
}

function seasonModal() {
  if (!result) return { html: '<p class="empty-state">ยังไม่มีผลซีซั่น</p>' };
  const { last, newSeason } = result;
  const me = myKingdomId();
  const winId = last.winner?.kingdomId;
  const rows = Object.entries(last.kingdoms ?? {})
    .map(([id, k]) => ({ id, ...k }))
    .sort((a, b) => (a.id === winId ? -1 : b.id === winId ? 1 : num(b.pop) - num(a.pop)));
  const table = rows.map((k, i) => `
    <tr class="${k.id === winId ? 'is-winner' : ''}${k.id === me ? ' is-me' : ''}">
      <td>${k.id === winId ? '🏆' : i + 1}</td>
      <td><strong>${escapeHtml(k.name ?? k.id)}</strong>${k.id === me ? ' <span class="pill pill-info">คุณ</span>' : ''}</td>
      <td>${escapeHtml(k.owner ?? 'AI')}</td>
      <td class="num">${num(k.pop).toLocaleString('th-TH')}</td>
      <td class="col-regime">${escapeHtml(PERSONALITY_INFO[k.personality]?.label ?? '')}</td>
    </tr>`).join('');
  const ended = last.endedAt ? new Date(num(last.endedAt)).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' }) : '';
  return {
    html: `
      <div class="victory-banner${winId && winId === me ? ' is-mine' : ''}">🏆 ${last.season != null ? `ซีซั่น ${escapeHtml(last.season)}: ` : ''}${escapeHtml(winnerName(last.winner))} ชนะด้วย ${escapeHtml(kindLabel(last.kind))}${last.day != null ? ` ในวันที่ ${escapeHtml(last.day)}` : ''}${ended ? `<span>จบเมื่อ ${escapeHtml(ended)}</span>` : ''}</div>
      ${table ? `<div class="table-wrap"><table class="season-table">
        <thead><tr><th>#</th><th>อาณาจักร</th><th>ผู้เล่น</th><th class="num">ชาวเมือง</th><th class="col-regime">ระบอบ</th></tr></thead>
        <tbody>${table}</tbody></table></div>` : ''}
      <p class="hint">${escapeHtml(`ซีซั่น ${newSeason ?? num(last.season) + 1} เริ่มแล้ว — โลกใหม่ แผนที่ใหม่ สมาชิกเดิม`)}</p>
      <div class="cluster"><button type="button" class="btn btn-primary" ${actionAttr('closeModal', 'genericModal')}>เริ่มเล่นซีซั่นใหม่</button></div>`,
  };
}

// ---------------------------------------------------------------------------
// ประกาศชัยชนะ (คนเดียว — ชนะแล้วเล่นต่อได้)
// ---------------------------------------------------------------------------
let victory = null;

function onVictory(p) {
  if (isOnline() || !p || !p.kingdomId) return;
  victory = p;
  openPanel(VICTORY_ID);
}

function victoryResultModal() {
  if (!victory) return { html: '<p class="empty-state">ยังไม่มีผู้ชนะ</p>' };
  const mine = victory.kingdomId === myKingdomId();
  const name = gameState.kingdoms?.[victory.kingdomId]?.name ?? victory.kingdomId;
  const text = victory.text || `${mine ? 'คุณ' : name} ชนะด้วย ${kindLabel(victory.kind)}`;
  return {
    html: `
      <div class="victory-banner${mine ? ' is-mine' : ''}">${escapeHtml(mine ? '🎉 ' : '🏆 ')}${escapeHtml(text)}${!victory.text && victory.day != null ? `<span>วันที่ ${escapeHtml(victory.day)}</span>` : ''}</div>
      <p class="hint">${escapeHtml(mine ? 'ยินดีด้วย! เล่นเมืองนี้ต่อได้ตามปกติ หรือเริ่มโลกใหม่เพื่อท้าทายอีกครั้ง (ลองระดับความยากที่สูงขึ้น)' : `${name} ชนะโลกนี้แล้ว — เล่นต่อได้ตามปกติ หรือเริ่มโลกใหม่เพื่อแก้มือ`)}</p>
      <div class="cluster">
        <button type="button" class="btn btn-primary" ${actionAttr('closeModal', 'genericModal')}>เล่นต่อ</button>
        <button type="button" class="btn" ${actionAttr('openCategory', 'diplomacy', 'victory')}>ดูทางชนะ</button>
        <button type="button" class="btn" ${actionAttr('menuOpen', 'newGameModal')}>เริ่มโลกใหม่</button>
      </div>`,
  };
}

let started = false;
/** events.js เรียกครั้งเดียว */
export function initSeasonUi() {
  if (started || typeof document === 'undefined') return;
  started = true;
  const register = modals['registerModal'];
  if (typeof register === 'function') {
    register(SEASON_ID, seasonModal, '🏆 ผลซีซั่น');
    register(VICTORY_ID, victoryResultModal, '🏆 มีผู้ชนะแล้ว');
  }
  if (EVENTS.SEASON) on(EVENTS.SEASON, onSeason);
  if (EVENTS.VICTORY) on(EVENTS.VICTORY, onVictory);
}
