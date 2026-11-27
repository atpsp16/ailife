// ผู้ดูแล: ผู้ช่วย1 — คอลัมน์ขวา (UI แบบ A): เป้าหมาย · ที่ปรึกษาแนะนำ · ต้องตัดสินใจ ของ "เมืองผู้เล่น" เสมอ (ไม่ขึ้นกับเมืองที่ดู)
// ข้อมูล: questView/questList (ผู้ช่วย2) | ai.memory.advice + respondAdvice (ผู้ช้วย6) | getAlerts (game/ui/alerts.js)
// อ่านอย่างเดียว — ปุ่มส่งคำสั่งผ่าน data-action runCommand / openCategory (game/ui/actions.js)
import { RESOURCE_KEYS, RESOURCE_LABELS } from '@/game/config/buildings';
import { gameState } from '@/game/core/state';
import { canExecute } from '@/game/commands';
import { questList, questView } from '@/game/sim/systems/quests';
import { getAlerts } from '@/game/ui/alerts';
import { victoryBanner } from '@/game/ui/diplomacy';
import { aiModeOf, controlBlockReason, myKingdom } from '@/game/ui/control';
import { CATEGORIES } from '@/game/ui/drawer';
import { actionAttr, escapeHtml, setHtmlIfChanged } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';

const $ = (id) => document.getElementById(id);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function setHidden(el, hidden) {
  if (el && el.hidden !== hidden) el.hidden = hidden;
}

function safe(fn, fallback) {
  try {
    return fn();
  } catch (err) {
    console.error('[rightcol]', err);
    return fallback;
  }
}

/** ป้ายปุ่ม "พาไปทำ": เปิดเมนูสร้าง / ไปที่ ประชาชน › โรงเรียน & อาชีพ */
function gotoLabel(goto) {
  const cat = CATEGORIES[goto?.cat];
  if (!cat) return 'ไปที่เมนู';
  if (goto.cat === 'build') return 'เปิดเมนูสร้าง';
  const name = cat.title.replace(/^[^฀-๿A-Za-z]+/, '');
  const tab = cat.tabs.length > 1 ? cat.tabs.find((t) => t.key === goto.tab) : null;
  return `ไปที่ ${name}${tab ? ` › ${tab.label}` : ''}`;
}

// ---------------------------------------------------------------------------
// เป้าหมาย
// ---------------------------------------------------------------------------
/**
 * เงื่อนไขของเป้าหมายทีละบรรทัด (ผู้ช่วย2: questView().checks = [{ text, ok }]) เช่น
 * "ปันส่วน: ประหยัด → ต้อง ปกติ ✗" / "อาหาร 90/80 ✓" | ไม่มี = ไม่แสดง
 */
/**
 * ข้อความสั้นที่ขึ้นบรรทัดใหม่ได้เฉพาะที่ช่องว่าง: ตัวตัดคำไทยของเบราว์เซอร์แยกคำที่ไม่รู้จัก เช่น "อิ่มหนำ" → "อิ่ม/หนำ"
 * (word-break: keep-all ไม่มีผลกับภาษาไทย) จึงห่อแต่ละช่วงคำด้วย nowrap
 */
const spaceBreakOnly = (text) => String(text ?? '').split(' ').map((w) => `<span class="nw">${escapeHtml(w)}</span>`).join(' ');

// ข้อที่มีบรรทัดเงื่อนไขและเป้าแค่ 1 (เช่น "กินอิ่ม") แถบ 0/1 ซ้ำกับบรรทัด ✗ → ไม่แสดงแถบ (ข้อที่นับหลายหน่วยยังแสดง)
const hasChecks = (checks) => Array.isArray(checks) && checks.some((c) => c && (c.text || c.label));

function checksHtml(checks) {
  if (!hasChecks(checks)) return '';
  return `<ul class="quest-checks">${checks.filter((c) => c && (c.text || c.label)).map((c) => `
    <li class="${c.ok ? 'is-ok' : 'is-todo'}"><span class="quest-check-mark" aria-hidden="true">${c.ok ? '✓' : '✗'}</span>
      <span>${spaceBreakOnly(c.text ?? c.label)}</span><span class="visually-hidden">${c.ok ? ' (ผ่านแล้ว)' : ' (ยังไม่ผ่าน)'}</span></li>`).join('')}</ul>`;
}
function renderQuest(kId) {
  const panel = $('questPanel');
  const body = $('questBody');
  if (!panel || !body) return;
  // ส่ง world = ความคืบหน้าสด + checks + goto ตามสภาพเมือง (ผู้ช่วย2: อ่านอย่างเดียว เรียกทุกเฟรมได้)
  const q = kId ? safe(() => questView(gameState, kId, isoWorld), null) : null;
  if (!q) {
    const list = kId ? safe(() => questList(gameState, kId), []) : [];
    const allDone = list.length > 0 && list.every((x) => x.status === 'done');
    setHidden(panel, !allDone);
    if (allDone) {
      setHtmlIfChanged($('questPanelTitle'), `เป้าหมาย ครบ ${list.length} ข้อ`);
      setHtmlIfChanged(body, '<p class="quest-desc">🎉 ทำเป้าหมายครบทุกข้อแล้ว เมืองของคุณพร้อมเติบโตต่อเอง</p>');
    }
    return;
  }
  setHidden(panel, false);
  setHtmlIfChanged($('questPanelTitle'), escapeHtml(`เป้าหมาย ${q.step} จาก ${q.total}`));
  setHtmlIfChanged(body, `
    ${q.rewardText ? `<span class="quest-reward">รางวัล: ${escapeHtml(q.rewardText)}</span>` : ''}
    <strong class="quest-title">${escapeHtml(`${q.icon ? `${q.icon} ` : ''}${q.title}`)}</strong>
    <p class="quest-desc">${escapeHtml(q.desc)}</p>
    ${checksHtml(q.checks)}
    ${hasChecks(q.checks) && num(q.progress?.max) <= 1 ? '' : progressHtml(q.progress, q.unit)}
    ${q.timed ? '<p class="quest-timed">⏳ ข้อนี้นับตามเวลา — ทำเงื่อนไขด้านล่างให้ครบเมื่อถึงกำหนด</p>' : ''}
    ${q.goto && !q.timed ? `<button type="button" class="btn btn-primary quest-go" ${actionAttr('openCategory', q.goto.cat, q.goto.tab)}>${escapeHtml(gotoLabel(q.goto))}</button>` : ''}
    ${sideHtml(q.side)}`);
}

function progressHtml(progress, unit) {
  const max = Math.max(1, num(progress?.max));
  const cur = Math.min(max, num(progress?.cur));
  const pct = Math.round((cur / max) * 100);
  return `
    <div class="quest-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${cur}" aria-label="ความคืบหน้า">
      <div class="meter"><div class="meter-fill" style="--value:${pct}%"></div></div>
      <span>${escapeHtml(`${cur}/${max}${unit ? ` ${unit}` : ''}`)}</span>
    </div>`;
}

/** ข้อรอเวลาที่นับคู่ขนาน (ผู้ช่วย2: side = [{ id, icon, title, progress: { cur, max }, unit }]) เช่น "❄️ ผ่านฤดูหนาวแรก 3/28 วัน" */
function sideHtml(side) {
  if (!Array.isArray(side) || !side.length) return '';
  return `<ul class="quest-side">${side.filter((s) => s && s.title).map((s) => {
    const max = Math.max(1, num(s.progress?.max));
    const cur = Math.min(max, num(s.progress?.cur));
    return `<li><span>${escapeHtml(`${s.icon ? `${s.icon} ` : ''}${s.title}`)}</span><span class="quest-side-num">${escapeHtml(`${cur}/${max}${s.unit ? ` ${s.unit}` : ''}`)}</span></li>`;
  }).join('')}</ul>`;
}

// ---------------------------------------------------------------------------
// ที่ปรึกษาแนะนำ
// ---------------------------------------------------------------------------
function costParts(cost) {
  return RESOURCE_KEYS.filter((key) => num(cost?.[key]) > 0).map((key) => [key, Math.round(num(cost[key]))]);
}

/** ตรวจว่ากด "ทำเลย" ได้ไหม (respondAdvice แบบ dryRun ของผู้ช้วย6 — ตรวจคำสั่งจริงซ้ำทั้งหมด) | จำผลไว้ 1 วินาที ไม่ตรวจทุกรอบวาด */
const checkCache = new Map();
function acceptCheck(kId, adviceId) {
  const key = `${kId}:${adviceId}`;
  const hit = checkCache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < 1000) return hit.res;
  const res = safe(() => canExecute(kId, 'respondAdvice', { adviceId, accept: true }), { ok: false, reason: 'ตรวจคำแนะนำไม่ได้' });
  checkCache.set(key, { at: now, res });
  if (checkCache.size > 20) checkCache.delete(checkCache.keys().next().value);
  return res;
}

function adviceItem(a, k, kId, blocked) {
  const parts = costParts(a.cost);
  const short = parts.filter(([key, n]) => num(k.resources?.[key]) < n).map(([key, n]) => `${RESOURCE_LABELS[key]} ${Math.ceil(n - num(k.resources?.[key]))}`);
  const costText = parts.length ? `ใช้ ${parts.map(([key, n]) => `${RESOURCE_LABELS[key]} ${n}`).join(' · ')}` : 'ไม่ใช้ทรัพยากร';
  const dis = blocked ? ` disabled title="${escapeHtml(blocked)}"` : '';
  // "ทำเลย" ปิดพร้อมเหตุผลถ้าตอนนี้ทำไม่ได้ — "ไม่เอา" กดได้เสมอ
  // dryRun ของ respondAdvice (ผู้ช้วย6): ของยังไม่พอ → data.waitingFor + data.etaHours (null = ของชนิดนั้นไม่เพิ่มขึ้นเลย)
  const check = blocked ? null : acceptCheck(kId, a.id);
  const waiting = check && !check.ok && check.data?.waitingFor ? check.data : null;
  const acceptReason = blocked || (check && !check.ok ? check.reason || 'ทำตามคำแนะนำนี้ไม่ได้ตอนนี้' : '');
  const acceptDis = acceptReason ? ` disabled title="${escapeHtml(acceptReason)}"` : '';
  // บรรทัดใต้ปุ่ม: รอของ = "⏳ อีกราว 5 ชม.จะพอ" (ฟ้า — ไม่ใช่ข้อผิดพลาด) | เหตุผลอื่น = ข้อความเต็มสีแดง
  const eta = Number(waiting?.etaHours);
  let note = '';
  if (waiting) {
    const lack = RESOURCE_KEYS.filter((key) => num(waiting.waitingFor[key]) > 0).map((key) => `${RESOURCE_LABELS[key]} ${Math.ceil(num(waiting.waitingFor[key]))}`).join(', ');
    const when = Number.isFinite(eta) && waiting.etaHours !== null ? `อีกราว ${eta >= 24 ? `${Math.round(eta / 24)} วัน` : `${Math.max(1, Math.round(eta))} ชม.`}จะพอ` : 'ตอนนี้ยังไม่เพิ่มขึ้นเลย';
    note = `<p class="advice-eta">⏳ ยังขาด ${escapeHtml(lack)} — ${escapeHtml(when)}</p>`;
  } else if (acceptReason && !blocked) {
    note = `<p class="advice-why">${escapeHtml(acceptReason)}</p>`;
  }
  // เหตุผลของคำแนะนำอาจมีท้าย " — ยังขาด… (อีกราว…)" อยู่แล้ว (บันทึกเมืองใช้) — การ์ดแสดงบรรทัดรอของแยก จึงตัดท้ายนั้นออก
  const reason = String(a.reason ?? '').split(' — ยังขาด')[0];
  return `
    <div class="advice-item">
      <strong class="advice-title">${escapeHtml(a.title)}</strong>
      ${reason ? `<p class="advice-reason">${escapeHtml(reason)}</p>` : ''}
      <div class="advice-foot">
        <span class="advice-cost${short.length ? ' is-short' : ''}"${short.length ? ` title="${escapeHtml(`ยังขาด ${short.join(', ')}`)}"` : ''}>${escapeHtml(costText)}</span>
        <button type="button" class="btn btn-sm btn-info"${acceptDis} ${actionAttr('runCommand', 'respondAdvice', { adviceId: a.id, accept: true })}>ทำเลย</button>
        <button type="button" class="btn btn-sm"${dis} ${actionAttr('runCommand', 'respondAdvice', { adviceId: a.id, accept: false })}>ไม่เอา</button>
      </div>
      ${note}
    </div>`;
}

function renderAdvice(kId) {
  const panel = $('advicePanel');
  const list = $('adviceList');
  if (!panel || !list) return;
  const k = kId ? gameState.kingdoms[kId] : null;
  setHidden(panel, !k);
  if (!k) return;
  const mode = aiModeOf(k);
  const blocked = controlBlockReason(kId);
  const advice = Array.isArray(k.ai?.memory?.advice) ? k.ai.memory.advice.filter((a) => a && a.id && a.title) : [];
  let html;
  if (mode === 'auto') {
    html = `<p class="advice-empty">AI กำลังเล่นแทนคุณอยู่ (ตัดสินใจเองทั้งหมด)</p>
      <button type="button" class="btn btn-sm" ${actionAttr('menuOpen', 'settingsModal')}>เปลี่ยนเป็นโหมดที่ปรึกษา</button>`;
  } else if (mode === 'off') {
    html = `<p class="advice-empty">ปิดที่ปรึกษาอยู่ — คุณตัดสินใจเองทั้งหมด</p>
      <button type="button" class="btn btn-sm" ${actionAttr('menuOpen', 'settingsModal')}>เปิดที่ปรึกษา</button>`;
  } else if (!advice.length) {
    html = `<p class="advice-empty">ยังไม่มีคำแนะนำตอนนี้ — ที่ปรึกษาจะเสนอเมื่อคิดรอบถัดไป</p>
      <button type="button" class="btn btn-sm"${blocked ? ` disabled title="${escapeHtml(blocked)}"` : ''} ${actionAttr('runCommand', 'aiThink')}>ขอคำแนะนำตอนนี้</button>`;
  } else {
    html = advice.map((a) => adviceItem(a, k, kId, blocked)).join('');
  }
  setHtmlIfChanged(list, html);
}

// ---------------------------------------------------------------------------
// ต้องตัดสินใจ
// ---------------------------------------------------------------------------
function alertButton(a, blocked) {
  const act = a.action;
  if (!act) return '';
  if (act.command) {
    const dis = blocked ? ` disabled title="${escapeHtml(blocked)}"` : '';
    return `<button type="button" class="btn btn-sm ${a.level === 'danger' ? 'btn-danger' : ''}"${dis} ${actionAttr('runCommand', act.command, act.params ?? {})}>${escapeHtml(act.label)}</button>`;
  }
  return `<button type="button" class="btn btn-sm ${a.level === 'danger' ? 'btn-danger' : ''}" ${actionAttr('openCategory', act.cat, act.tab)}>${escapeHtml(act.label)}</button>`;
}

function renderAlerts(kId) {
  const panel = $('alertsPanel');
  const list = $('alertsList');
  const all = kId ? safe(() => getAlerts(gameState, kId, isoWorld), []) : [];
  // คำแนะนำแสดงในการ์ดที่ปรึกษาแล้ว — ที่นี่นับรวมเฉพาะป้ายบนปุ่มคอลัมน์ (จอแคบ)
  const shown = all.filter((a) => a.key !== 'advice');
  if (panel && list) {
    setHidden(panel, shown.length === 0);
    // มีเรื่องด่วน (เช่น ถูกประกาศสงคราม) → ยกการ์ดขึ้นเหนือเป้าหมาย/ที่ปรึกษา (styles/layout-a.css .has-danger)
    const danger = shown.some((a) => a.level === 'danger');
    if (panel.classList.contains('has-danger') !== danger) panel.classList.toggle('has-danger', danger);
    setHtmlIfChanged($('alertsCount'), String(shown.length));
    const blocked = controlBlockReason(kId);
    setHtmlIfChanged(list, shown.map((a) => `
      <li class="alert-row level-${a.level}">
        <span class="alert-dot" aria-hidden="true"></span>
        <span class="alert-text">${escapeHtml(a.text)}</span>
        ${alertButton(a, blocked)}
      </li>`).join(''));
  }
  // จอแคบ: ตัวเลขบนปุ่ม "เมืองของฉัน" = เรื่องที่ต้องตัดสินใจ + คำแนะนำ
  const badge = $('rightColumnBadge');
  if (badge) {
    setHidden(badge, all.length === 0);
    if (badge.textContent !== String(all.length)) badge.textContent = String(all.length);
  }
}

/** hud.js updateUI เรียกทุกรอบ (เขียน DOM เฉพาะเมื่อเปลี่ยน) */
export function renderRightColumn() {
  if (typeof document === 'undefined') return;
  const kId = myKingdom();
  renderVictory();
  renderQuest(kId);
  renderAdvice(kId);
  renderAlerts(kId);
}

/** ประกาศผู้ชนะ (§21 ④: gameState.victory) ใต้การ์ดเมือง — กดแล้วไปแท็บทางชนะ */
function renderVictory() {
  const slot = $('victorySlot');
  if (!slot) return;
  const html = safe(() => victoryBanner(), '');
  setHidden(slot, !html);
  setHtmlIfChanged(slot, html ? `<button type="button" class="victory-link" ${actionAttr('openCategory', 'diplomacy', 'victory')} title="ดูทางชนะทั้งหมด">${html}</button>` : '');
}
