// ผู้ดูแล: ผู้ช่วย1 — อัปเดตแผงข้อมูลทั้งหมด (loop เรียก updateUI 8 ครั้ง/วินาที)
// อ่านอย่างเดียวจาก gameState + query ของโลก (game/sim/world/grid.js) + clock — ไม่แก้ state ของเกม
// ออนไลน์: ข้อมูลเดียวกันนี้มาจาก tick ของ server (game/client/net.js เขียนลง gameState/isoWorld ให้)
import { SEASONS } from '@/game/config/buildings';
import { PERSONALITY_INFO } from '@/game/ai/personalities';
import { explainOptions } from '@/game/ai/aiSystem';
import { dayNumber, formatClock, seasonOf } from '@/game/core/clock';
import { gameState } from '@/game/core/state';
import { getDayPhaseInfo } from '@/game/core/time';
import { territoryCount } from '@/game/sim/world/grid';
import { isOnline } from '@/game/client/dispatch';
import { renderChatFeed, syncChatComposer } from '@/game/ui/chat';
import { renderRightColumn } from '@/game/ui/rightcol';
import { renderInspectCard } from '@/game/ui/inspect';
import { isAutoPaused } from '@/game/ui/autopause';
import { AI_MODE_LABELS, aiModeOf, controlBlockReason, isViewingOther, manualList, myKingdom } from '@/game/ui/control';
import { actionAttr, escapeHtml, kColorStyle, setHtmlIfChanged, setTone } from '@/game/utils/dom';
import { isoWorld } from '@/game/world/IsometricWorld';
import * as modals from '@/game/ui/modals';
import * as economyApi from '@/game/sim/systems/economy';
import { inboxOf, liveWarsOf } from '@/game/ui/diplomacy';

const RES_KEYS = ['food', 'wood', 'stone', 'gold', 'herbs'];
const RES_CAP = { food: 'Food', wood: 'Wood', stone: 'Stone', gold: 'Gold', herbs: 'Herbs' };
const RESOURCE_NAMES = { food: 'อาหาร', wood: 'ไม้', stone: 'หิน', gold: 'ทอง', herbs: 'สมุนไพร' };
// ที่มาของรายรับ/รายจ่ายในบัญชีรายวัน (econ.lastDay) เป็นคีย์อังกฤษ แปลงเป็นไทยใน tooltip ของอัตรา
// รายการครบตามที่ผู้ช้วย5 รวบรวมจากทุกระบบ (event/war/trade/gift/land อยู่ได้ทั้งฝั่งรับและจ่าย) | คีย์ที่ไม่รู้จัก → "อื่นๆ"
const SOURCE_LABELS = {
  // รายรับ
  gather: 'เก็บเกี่ยว/ขนกลับ', building: 'ผลผลิตอาคาร', profession: 'อาชีพ', tax: 'ภาษี', crystal: 'หลอมคริสตัล',
  claim: 'ผนวกที่ว่าง', transfer: 'โอน',
  // รายจ่าย
  eat: 'กินอาหาร', firewood: 'ฟืนให้ความอบอุ่น', spoil: 'เน่าเสีย', overflow: 'ล้นคลัง', upkeep: 'ค่าบำรุงอาคาร', build: 'ก่อสร้าง',
  research: 'วิจัย', training: 'ค่าฝึกอาชีพ', guild: 'อุปกรณ์กิลด์', heal: 'รักษาผู้ป่วย', invite: 'เชิญผู้อพยพ', festival: 'จัดเทศกาล',
  riot: 'จลาจล', monster: 'มอนสเตอร์ขโมย', wages: 'ค่าจ้างมืออาชีพ',
  // ได้ทั้งสองฝั่ง
  event: 'เหตุการณ์', gift: 'ของขวัญ', trade: 'การค้า', land: 'ซื้อขายที่ดิน', war: 'สงคราม/ปล้น', market: 'ตลาดกลาง',
  other: 'อื่นๆ',
};
const sourceLabel = (key) => SOURCE_LABELS[key] ?? SOURCE_LABELS.other;

// ความต้องการของสมอง AI (game/ai/needs.js NEED_KEYS) เป็นคีย์อังกฤษ
const NEED_LABELS = {
  food: 'อาหาร', housing: 'ที่อยู่อาศัย', growth: 'เพิ่มประชากร', health: 'สุขภาพ', herbs: 'สมุนไพร', wood: 'ไม้', stone: 'หิน',
  gold: 'ทอง', storage: 'คลังเก็บของ', land: 'พื้นที่', stability: 'ความสงบ', safety: 'ความปลอดภัย', military: 'กำลังทหาร',
  research: 'เทคโนโลยี', education: 'การศึกษา', diplomacy: 'การทูต', trade: 'การค้า',
};
const needLabel = (key) => NEED_LABELS[key] ?? key;

const personalityLabel = (k) => PERSONALITY_INFO[k?.personality]?.label ?? k?.regime ?? '—';
const fmtInt = (n) => Math.floor(Number(n) || 0).toLocaleString('en-US');

// เขียน textContent เฉพาะเมื่อเปลี่ยน (updateUI ถูกเรียกบ่อย)
function setText(id, value) {
  const el = document.getElementById(id);
  if (!el) return null;
  const text = String(value);
  if (el.textContent !== text) el.textContent = text;
  return el;
}

function setTitle(el, value) {
  if (el && el.title !== value) el.title = value;
}

// ---------------------------------------------------------------------------
// แท็บเมือง (แผงซ้าย) + รายการเมือง (แผงขวา)
// ---------------------------------------------------------------------------
function ownerLine(kd) {
  if (!isOnline()) return personalityLabel(kd);
  if (kd.owner?.name) return `👤 ${kd.owner.name}`;
  return '🤖 AI ดูแล';
}

function kingdomStatus(kd) {
  const mode = aiModeOf(kd);
  if (mode === 'auto') return kd.statusText || 'พร้อม';
  if (isOnline() && kd.owner) return 'ผู้เล่นควบคุม';
  return mode === 'advisor' ? 'มีที่ปรึกษา' : 'ผู้เล่นควบคุม';
}

/**
 * การ์ดเมือง (คอลัมน์ขวา): เมืองที่กำลังดู — เมืองของฉัน = ชื่อ 👑 ระบอบ โหมด AI ดินแดน | ดูเมืองคู่แข่ง = สรุปเมืองนั้น (อ่านอย่างเดียว)
 * แถวปุ่มล่าง = ทุกเมือง กดเพื่อดู (เมืองของฉันอยู่หน้าสุด)
 */
function renderKingdomCard(k, entries) {
  const info = document.getElementById('kingdomCardInfo');
  const rivals = document.getElementById('kingdomCardRivals');
  const mine = myKingdom();
  const isMine = k.id === mine;
  if (info) {
    const crys = k.crystals || { small: 0, medium: 0, rare: 0 };
    const lines = isMine || !mine
      ? [
        `${isMine ? 'เมืองของคุณ' : ownerLine(k)} • ${personalityLabel(k)}`,
        `AI: ${AI_MODE_LABELS[aiModeOf(k)]} • ดินแดน ${territoryCount(isoWorld, k.id)} ช่อง`,
      ]
      : [
        `👁️ กำลังดู • ${ownerLine(k)}`,
        `👥 ${k.pop}/${k.beds} • 😊 ${Math.round(k.happiness)} • 🌾 ${fmtInt(k.resources?.food)} • 🪙 ${fmtInt(k.resources?.gold)}`,
      ];
    const unrest = Math.round(Number(k.unrest) || 0);
    const extra = [
      unrest >= 20 ? `<span class="pill pill-warn" title="${escapeHtml(unrestSummary(k))}">ไม่สงบ ${unrest}</span>` : '',
      crys.small + crys.medium + crys.rare > 0 ? `<span class="pill pill-muted" title="คริสตัล เล็ก/กลาง/หายาก (หลอมได้ที่หมวดประชาชน → กิลด์)">💎 ${crys.small}/${crys.medium}/${crys.rare}</span>` : '',
    ].filter(Boolean).join(' ');
    setHtmlIfChanged(info, `
      <strong class="kingdom-card-name" ${kColorStyle(k.hex)}><span class="k-dot"></span>${escapeHtml(k.name)}${isMine ? ' <span class="k-you">👑 คุณ</span>' : ''}</strong>
      ${lines.map((l) => `<span class="kingdom-card-line">${escapeHtml(l)}</span>`).join('')}
      ${extra ? `<span class="cluster">${extra}</span>` : ''}`);
  }
  if (rivals) {
    const ordered = [...entries].sort(([a], [b]) => (a === mine ? -1 : b === mine ? 1 : 0));
    setHtmlIfChanged(rivals, ordered.map(([id, kd]) => {
      const active = id === gameState.activeKingdom;
      const label = id === mine ? `👑 ${kd.name}` : kd.name;
      // title คงที่ (ไม่ใส่สถานะ AI ที่เปลี่ยนบ่อย) ไม่งั้นแถวปุ่มถูกวาดใหม่ทุกรอบ — hover/focus หลุด
      const title = id === mine ? `${kd.name} • เมืองของคุณ` : `ดู ${kd.name} (${aiModeOf(kd) === 'auto' ? 'AI เล่นเอง' : kingdomStatus(kd)}) — อ่านอย่างเดียว`;
      return `<button type="button" class="rival-chip${active ? ' is-active' : ''}${id === mine ? ' is-mine' : ''}" data-kingdom="${escapeHtml(id)}" ${kColorStyle(kd.hex)}
        ${actionAttr('selectKingdomTab', id)} aria-pressed="${active}" title="${escapeHtml(title)}"><span class="k-dot"></span>${escapeHtml(label)}</button>`;
    }).join(''));
  }
}

// ---------------------------------------------------------------------------
// แผงทรัพยากร / การปกครอง / ความคิด AI
// ---------------------------------------------------------------------------
// ตัวเลข "/วัน" = k.rates ยอดสุทธิ 24 ชม.ล่าสุด (อัปเดตทุกชั่วโมงเกม) | ที่มาแยกตามแหล่ง = econ.lastDay (ยอดของเมื่อวาน)
function rateTitle(k, key) {
  const day = k.econ?.lastDay;
  if (!day) return 'ยอดสุทธิ 24 ชั่วโมงล่าสุด (แยกที่มาได้หลังจบวันแรก)';
  const part = (obj, sign) => Object.entries(obj?.[key] || {})
    .filter(([, v]) => Math.abs(v) >= 0.5)
    .sort((a, b) => b[1] - a[1])
    .map(([src, v]) => `${sourceLabel(src)} ${sign}${Math.round(v)}`);
  const got = part(day.in, '+');
  const used = part(day.out, '-');
  const wasted = Math.round(day.wasted?.[key] || 0);
  return [
    'ตัวเลข = ยอดสุทธิ 24 ชั่วโมงล่าสุด',
    'ที่มาเมื่อวาน',
    got.length ? `ได้: ${got.join(', ')}` : 'ได้: —',
    used.length ? `ใช้: ${used.join(', ')}` : 'ใช้: —',
    wasted ? `ล้นคลังทิ้ง ${wasted}` : '',
  ].filter(Boolean).join('\n');
}

export function formatRate(elementId, val, title) {
  const el = document.getElementById(elementId);
  if (!el) return;
  const n = Math.round(Number(val) || 0);
  const text = `${n > 0 ? '+' : ''}${n}/วัน`;
  if (el.textContent !== text) el.textContent = text;
  delete el.dataset.html;
  const tone = n > 0 ? 'pos' : n < 0 ? 'neg' : 'neu';
  if (!el.classList.contains(tone)) {
    el.classList.remove('pos', 'neg', 'neu');
    el.classList.add(tone);
  }
  if (title) setTitle(el, title);
}

/** ชั่วโมงที่เก็บยอด /วัน มาแล้ว { hours 0–24, ready } | เอนจิ้นเก่าไม่มีฟังก์ชันนี้ = ถือว่าครบ */
function coverageOf(k) {
  const fn = economyApi[RATE_COVERAGE];
  if (typeof fn !== 'function') return { hours: 24, ready: true };
  try {
    const c = fn(gameState, k.id);
    return { hours: Math.max(0, Math.round(Number(c?.hours) || 0)), ready: Boolean(c?.ready) };
  } catch {
    return { hours: 24, ready: true };
  }
}
const RATE_COVERAGE = 'rateCoverage';

/** ยอดช่วงแรกของโลก (ยังไม่ครบ 24 ชม.): "—/วัน" หรือประมาณต่อวัน "≈+29/วัน" */
function partialRate(elementId, val, hours) {
  const el = document.getElementById(elementId);
  if (!el) return;
  // ไม่ถึง 3 ชม. = ข้อมูลน้อยเกิน → "—/วัน" | ระหว่างเก็บ = ประมาณเป็นต่อวัน (ยอดจริง × 24 / ชม.ที่เก็บ)
  // อ่านง่ายแบบเดียวกับยอดเต็ม — ยอดจริงในช่วงที่เก็บอยู่ใน tooltip ของชิป
  const raw = Number(val) || 0;
  const perDay = hours >= 3 ? Math.round((raw * 24) / hours) : 0;
  const html = hours < 3 ? '—/วัน' : `≈${perDay > 0 ? '+' : ''}${perDay}/วัน`;
  if (el.dataset.html !== html) {
    el.innerHTML = html;
    el.dataset.html = html;
  }
  const tone = perDay === 0 ? 'neu' : perDay > 0 ? 'pos' : 'neg';
  if (!el.classList.contains(tone)) {
    el.classList.remove('pos', 'neg', 'neu');
    el.classList.add(tone);
  }
}

const fmtFactor = (f) => `${f.label} ${f.value > 0 ? '+' : ''}${Math.round(f.value)}`;

/**
 * เรียงปัจจัยให้ปัญหาขึ้นก่อน: ค่าลบ (มากไปน้อย) แล้วค่อยค่าบวก — บรรทัดสรุปมีที่ 3 อัน ถ้าเรียงตามขนาดอย่างเดียว
 * ปัญหาที่ผู้เล่นแก้ได้ (เช่น ค้างค่าจ้าง −6) อาจตกรอบเพราะเสมอกับปัจจัยบวก
 * @param {{ value: number }[]} factors @param {1|-1} badSign -1 = ค่าลบคือปัญหา (ความสุข), 1 = ค่าบวกคือปัญหา (ความไม่สงบ)
 */
function problemsFirst(factors, badSign) {
  return [...(factors || [])]
    .filter((f) => Math.abs(f.value) >= 1)
    .sort((a, b) => {
      const aBad = Math.sign(a.value) === badSign;
      const bBad = Math.sign(b.value) === badSign;
      if (aBad !== bBad) return aBad ? -1 : 1;
      return Math.abs(b.value) - Math.abs(a.value);
    });
}

function moodSummary(k) {
  const mood = k.econ?.mood;
  if (!mood?.factors?.length) return { line: 'ปัจจัยความสุขจะสรุปเมื่อจบวัน', title: '' };
  const sorted = problemsFirst(mood.factors, -1);
  const top = sorted.slice(0, 3).map(fmtFactor);
  return {
    line: `ความสุขกำลังขยับไปที่ ${Math.round(mood.happinessTarget)}${top.length ? ` เพราะ ${top.join(', ')}` : ''}`,
    title: sorted.length ? `ปัจจัยความสุขทั้งหมด (เมื่อวาน):\n${sorted.map(fmtFactor).join('\n')}` : '',
  };
}

function unrestSummary(k) {
  const mood = k.econ?.mood;
  if (!mood?.unrestFactors) return 'ความไม่สงบ (สรุปเมื่อจบวัน)';
  const sorted = problemsFirst(mood.unrestFactors, 1);
  return `ความไม่สงบกำลังขยับไปที่ ${Math.round(mood.unrestTarget)}${sorted.length ? `\n${sorted.map(fmtFactor).join('\n')}` : ''}`;
}

/**
 * แถบทรัพยากร (แถบบน) ของเมืองผู้เล่น: ตัวเลข + "/วัน" + tooltip ที่มา | คน/เตียง ความสุข ป่วย ค้างค่าจ้าง
 * ข้อมูลของแผงการปกครองเดิมย้ายมาอยู่ใน tooltip ของชิป (ความสุข = ปัจจัย + ความไม่สงบ, คน = ไร้บ้าน, ทอง = ภาษี/คอร์รัปชัน)
 */
function renderTopChips(top) {
  const mood = top.econ?.mood;
  // ยอด "/วัน" ต้องเก็บครบ 24 ชม.เกม (rateCoverage ของผู้ช้วย5) — ยังไม่มีเลย = "—", เก็บมาบางส่วน = "+6 ใน 3 ชม."
  const cov = coverageOf(top);
  for (const key of RES_KEYS) {
    setText(`top${RES_CAP[key]}`, fmtInt(top.resources?.[key]));
    if (cov.ready) formatRate(`topRate${RES_CAP[key]}`, top.rates?.[key]);
    else partialRate(`topRate${RES_CAP[key]}`, top.rates?.[key], cov.hours);
  }
  const lost = Number(top.econ?.lastGoldLost ?? top.econ?.summary?.tax?.lost) || 0;
  for (const key of RES_KEYS) {
    const extra = key === 'gold' ? `\nภาษี ${Math.round(top.tax)}%${lost ? ` • คอร์รัปชันเมื่อวาน ${lost.toFixed(1)} ทอง` : ''}` : '';
    const got = Math.round(Number(top.rates?.[key]) || 0);
    const covNote = cov.ready ? '' : cov.hours < 3
      ? `\nกำลังเก็บยอด (${cov.hours} ชม.) — ครบ 3 ชม.เกมจะเริ่มประมาณต่อวัน`
      : `\n≈ = ประมาณจาก ${cov.hours} ชม.ที่ผ่านมา (ได้สุทธิ ${got > 0 ? '+' : ''}${got}) — ครบ 24 ชม.เกมจะเป็นยอดจริง`;
    setTitle(document.getElementById(`chip${RES_CAP[key]}`), `${RESOURCE_NAMES[key]} ${fmtInt(top.resources?.[key])}\n${rateTitle(top, key)}${covNote}${extra}`);
  }

  setText('topPopBeds', `${top.pop}/${top.beds}`);
  const homeless = mood?.homeless ?? Math.max(0, top.pop - top.beds);
  setTitle(document.getElementById('chipPop'), `ประชากร ${top.pop} คน • เตียง ${top.beds}${homeless ? ` • ไร้บ้าน ${homeless} คน` : ''}\nเตียงเต็ม = คนใหม่ย้ายเข้าไม่ได้ (สร้าง/อัปเกรดบ้านที่หมวดสร้าง)`);

  setText('topHappiness', Math.round(top.happiness));
  const m = moodSummary(top);
  setTitle(document.getElementById('chipHappy'), [`ความสุข ${Math.round(top.happiness)}`, m.line, m.title, unrestSummary(top)].filter(Boolean).join('\n'));

  const sick = Number(top.sickCount) || 0;
  setText('topSickCount', sick);
  const sickChip = document.getElementById('chipSick');
  if (sickChip && sickChip.hidden !== !(sick > 0)) sickChip.hidden = !(sick > 0);

  // ค้างค่าจ้างมืออาชีพ (econ.wages ของผู้ช้วย5): ป้ายเตือนแดง ซ่อนเมื่อจ่ายครบ
  const wagePill = document.getElementById('govWagePill');
  if (wagePill) {
    const W = top.econ?.wages;
    const unpaid = Number(W?.unpaidDays) || 0;
    if (wagePill.hidden !== !(unpaid > 0)) wagePill.hidden = !(unpaid > 0);
    if (unpaid > 0) {
      const owed = Math.max(1, Math.ceil((Number(W.due) || 0) - (Number(W.paid) || 0)));
      setText('govWageDays', unpaid);
      setTitle(wagePill, `เมื่อคืนจ่ายค่าจ้างมืออาชีพได้ ${Math.floor((Number(W.ratio) || 0) * 100)}% (ค้าง ${owed} ทอง จาก ${Math.ceil(Number(W.due) || 0)} ทอง)\nมืออาชีพ ${W.workers ?? '—'} คน • โบนัสอาชีพลดลงตามสัดส่วนที่จ่ายได้ • เพิ่มทองหรือลดจำนวนมืออาชีพเพื่อแก้`);
    }
  }
}

function renderAiPanel(k) {
  const ai = k.ai || {};
  const mode = aiModeOf(k);
  const manual = manualList(k);
  const badge = setText('aiModelBadge', mode === 'off' ? 'AI ปิด' : manual.length ? 'ตั้งนโยบายเอง' : mode === 'advisor' ? 'ที่ปรึกษา' : 'AI เล่นเอง');
  setTone(badge, mode === 'off' ? 'muted' : manual.length ? 'warn' : 'ok');
  setTitle(badge, manual.length ? `คุณตั้ง${manual.join(', ')}เอง AI จะไม่เปลี่ยน (คืนสิทธิ์ได้ในหน้าตั้งค่า)` : `โหมด AI ของอาณาจักรนี้: ${AI_MODE_LABELS[mode]}`);

  setText('thoughtKingdom', `${k.color} ${k.name}`);
  const persona = setText('thoughtProviderBadge', personalityLabel(k));
  setTitle(persona, PERSONALITY_INFO[k.personality]?.desc ?? '');
  const plan = ai.memory?.plan?.label;
  setText('thoughtModelName', plan ? `กำลังสะสมทรัพยากรเพื่อ: ${plan}` : '');
  const src = setText('thoughtSourceBadge', k.statusText || 'พร้อม');
  setTone(src, /คิด/.test(k.statusText || '') ? 'warn' : 'muted');
  setTitle(src, k.statusText || '');
  setText('aiThoughtText', k.lastThought || '—');
  setText('aiLastAction', k.lastAction || '—');

  // ⚡ ใช้ได้เฉพาะเมืองของผู้เล่นที่เปิด AI อยู่ — เหตุผลอื่น (cooldown) มาจาก reason ของคำสั่ง
  const thinkBtn = document.getElementById('btnForceAiThink');
  if (thinkBtn) {
    const reason = controlBlockReason(k.id) || (mode === 'off' ? 'อาณาจักรนี้ปิด AI อยู่ (เปิดได้ในหน้าตั้งค่า)' : null);
    if (thinkBtn.disabled !== Boolean(reason)) thinkBtn.disabled = Boolean(reason);
    setTitle(thinkBtn, reason || (mode === 'advisor' ? 'ให้ที่ปรึกษาคิดคำแนะนำใหม่ทันที' : 'สั่งให้ AI ของอาณาจักรนี้คิดทันที'));
  }
}

/** แถบ "กำลังดูเมืองคู่แข่ง (อ่านอย่างเดียว)" + ปุ่มกลับเมืองของฉัน (app/page.tsx #viewBanner) */
function renderViewBanner(k) {
  const banner = document.getElementById('viewBanner');
  if (!banner) return;
  const other = isViewingOther();
  if (banner.hidden !== !other) banner.hidden = !other;
  document.documentElement.dataset.viewing = other ? 'other' : 'own';
  if (!other) return;
  setText('viewBannerName', k.name);
  banner.style.setProperty('--k-color', k.hex || '');
  const mine = gameState.kingdoms[myKingdom()];
  setText('viewBannerMine', mine?.name ?? '');
}

/**
 * ความสูงของแถวบน (เวลา + ทรัพยากร + แถบสถานะ/ปุ่มเมืองของฉัน) → CSS var --hud-top-h
 * ลิ้นชัก/sheet เว้นที่ด้านบนเท่านี้ ไม่บังแถวบน (มือถือแถวบนสูงไม่คงที่: ตารางทรัพยากร 2 แถว, แถบออนไลน์โผล่/หาย)
 */
let lastTopH = -1;
function syncHudTopHeight() {
  const top = document.querySelector('.hud-top');
  if (!top) return;
  const h = Math.round(top.getBoundingClientRect().bottom);
  if (h === lastTopH || h <= 0) return;
  lastTopH = h;
  document.documentElement.style.setProperty('--hud-top-h', `${h}px`);
}

/** ปุ่ม "กลับเมืองของฉัน" */
export function returnToMyKingdom() {
  const mine = myKingdom();
  if (mine) selectKingdomTab(mine);
}

// ---------------------------------------------------------------------------
// อัปเดตทั้งหมด
// ---------------------------------------------------------------------------
export function updateUI() {
  if (!gameState?.kingdoms) return;
  const ids = Object.keys(gameState.kingdoms);
  if (!ids.length) return;
  if (!gameState.kingdoms[gameState.activeKingdom]) gameState.activeKingdom = ids[0];
  const k = gameState.kingdoms[gameState.activeKingdom];
  const entries = Object.entries(gameState.kingdoms);
  const minutes = Number(gameState.minutes) || 0;

  // แถบบน — ออนไลน์ความเร็วมาจาก tick ของ server (admin เปลี่ยนได้) ทุกคนต้องเห็นว่าโลกหยุดอยู่หรือไม่
  setText('clockText', formatClock(minutes));
  setText('dayPhaseBadge', getDayPhaseInfo(minutes).label);
  const autoPaused = !isOnline() && isAutoPaused();
  // ป้ายสั้นพอดีการ์ดเวลา (236px) — คำอธิบายเต็มอยู่ใน tooltip
  const speedText = autoPaused ? '⏸ เมนู' : Number(gameState.speed) === 0 ? 'หยุด' : `${gameState.speed}x`;
  const speedEl = setText('speedLabel', isOnline() ? `ออนไลน์ • ${speedText}` : speedText);
  if (speedEl) {
    setTone(speedEl, Number(gameState.speed) === 0 ? 'warn' : 'muted');
    setTitle(speedEl, isOnline()
      ? 'ความเร็วของโลกออนไลน์ (ผู้ดูแลโลกเป็นคนตั้ง)'
      : autoPaused
        ? 'เวลาหยุดระหว่างเปิดเมนู/หน้าต่าง ปิดแล้วเดินต่อเอง (ปิดตัวเลือกนี้ได้ที่ เมนู › ตั้งค่าเมือง › ขั้นสูง)'
        : 'ความเร็วปัจจุบัน');
  }
  syncSpeedButtons();
  setText('topDay', dayNumber(minutes));
  setText('seasonDisplay', (seasonOf(minutes) || SEASONS[0]).name);
  // แถบบน = เมืองของผู้เล่นเสมอ (ดูเมืองอื่นอยู่ก็ยังเห็นทรัพยากรตัวเอง) | ยังไม่มีเมือง (ออนไลน์ยังไม่เลือก) = เมืองที่ดูอยู่
  renderTopChips(gameState.kingdoms[myKingdom()] ?? k);
  setText('worldSeedDisplay', gameState.seed);
  setText('mapSizeBadge', `${gameState.mapSize}×${gameState.mapSize}`);

  // คอลัมน์ขวา + แถบ "กำลังดู" + ลิ้นชัก (AI ของเมือง, แชท — เนื้อหาคงที่ใน HudDrawer.tsx)
  renderKingdomCard(k, entries);
  renderRightColumn();
  renderInspectCard();
  renderViewBanner(k);
  renderAiPanel(k);
  renderChatFeed(document.getElementById('liveAiChatFeed'), gameState.aiChatLogs, 30);
  syncChatComposer();
  syncHudTopHeight();
  renderInboxBadge();
}

/**
 * ป้าย "📨 N" บนปุ่มเจรจา (แถบบน): ข้อเสนอค้า/ที่ดินที่รอผู้เล่นตอบ (kingdom.diplo.inbox — ENGINE.md §17)
 * = เมืองของผู้เล่นเสมอ (§19) ไม่ขึ้นกับเมืองที่กำลังดู
 */
function renderInboxBadge() {
  const badge = document.getElementById('inboxBadge');
  if (!badge) return;
  const kId = myKingdom();
  // เรื่องที่รอเราตอบ (game/ui/diplomacy.js — กรองแบบเดียวกับที่หมวดการทูตแสดง): ข้อเสนอ (คำขาดนับที่สงคราม)
  // + สงครามที่เราถูกประกาศและยังไม่ได้เลือกว่าจะจ่าย/สู้
  const offers = kId ? inboxOf(gameState.kingdoms[kId]).filter((o) => o.type !== 'tribute').length : 0;
  const wars = kId ? liveWarsOf(kId).filter((w) => w.defender === kId && w.stance !== 'fight').length : 0;
  const n = offers + wars;
  if (badge.hidden !== (n === 0)) badge.hidden = n === 0;
  setText('inboxCount', n);
  badge.classList.toggle('is-danger', wars > 0);
  const btn = badge.closest('button');
  const parts = [wars ? `ถูกประกาศสงคราม ${wars}` : '', offers ? `ข้อเสนอรอตอบ ${offers}` : ''].filter(Boolean).join(' • ');
  setTitle(btn, n ? `การทูต — ${parts} (กดเพื่อดูและตอบ)` : btn?.dataset.title || 'การทูต');
}

/**
 * ปุ่มความเร็ว active ตรงกับ gameState.speed (เรียกจาก updateUI ทุกรอบ แต่เขียน DOM เฉพาะเมื่อค่าเปลี่ยน
 * เช่น ออนไลน์ admin เปลี่ยนความเร็ว → tick ส่งค่าใหม่มา) | force = เขียนใหม่แม้ค่าเดิม (events.js syncControls)
 */
let shownSpeed = null;
export function syncSpeedButtons(force = false) {
  const speed = Number(gameState.speed) || 0;
  if (!force && speed === shownSpeed) return;
  shownSpeed = speed;
  const activeId = speed === 0 ? 'btnPause' : `btn${speed}x`;
  document.querySelectorAll('.speed-btn').forEach((b) => {
    const isActive = b.id === activeId;
    b.classList.toggle('active', isActive);
    b.setAttribute('aria-pressed', String(isActive));
  });
}

export function selectKingdomTab(kId) {
  if (!gameState.kingdoms[kId]) return;
  gameState.activeKingdom = kId;
  isoWorld.focusKingdom(kId);
  updateZoomBadge();
  updateUI();
  // ลิ้นชัก/หน้าต่างที่เปิดค้างแสดงข้อมูลของเมืองที่ดู → วาดใหม่ให้ตรงเมืองใหม่ (อ่านชื่อแบบ dynamic กันโมดูลยังไม่พร้อม)
  const refresh = modals[REFRESH_OPEN];
  if (typeof refresh === 'function') refresh();
}
const REFRESH_OPEN = 'refreshOpenModal';

export function updateZoomBadge() {
  const badge = document.getElementById('zoomPercentBadge');
  if (badge) badge.textContent = `${Math.round(isoWorld.camera.zoom * 100)}%`;
}

/** พับ/กางแผง: สลับ class ให้ CSS และ aria-expanded ของปุ่มพับ (components/hud/CollapsiblePanel.tsx) */
export function togglePanelCollapse(panelId) {
  const el = document.getElementById(panelId);
  if (!el) return;
  const collapsed = el.classList.toggle('is-collapsed');
  const caret = el.querySelector('.collapse-caret');
  if (caret) {
    caret.setAttribute('aria-expanded', String(!collapsed));
    caret.textContent = collapsed ? '▶' : '▼';
  }
}

// ---------------------------------------------------------------------------
// "ทำไม AI ทำแบบนี้" — แสดงความต้องการและคะแนนทางเลือกใน genericModal
// ---------------------------------------------------------------------------
export function showAiExplanation() {
  const kId = gameState.activeKingdom;
  const k = gameState.kingdoms[kId];
  const modal = document.getElementById('genericModal');
  if (!k || !modal) return;
  let info = null;
  try {
    info = explainOptions(kId, 8);
  } catch (err) {
    console.error('[hud] explainOptions ผิดพลาด', err);
  }
  document.getElementById('genericModalTitle').textContent = `🧠 ทำไม AI ของ ${k.name} ถึงคิดแบบนี้`;
  const body = document.getElementById('genericModalBody');
  if (!info?.options?.length) {
    body.innerHTML = '<p class="empty-state">ยังไม่มีข้อมูลการคิดของอาณาจักรนี้</p>';
  } else {
    const maxU = Math.max(...info.options.map((o) => Number(o.utility) || 0), 0.0001);
    const needs = Object.entries(info.needs || {})
      .filter(([, v]) => typeof v === 'number')
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
    body.innerHTML = `
      <div class="card"><div class="card-body">
        <span class="card-title">${escapeHtml(personalityLabel(k))}</span>
        <span class="card-desc">${escapeHtml(PERSONALITY_INFO[k.personality]?.desc ?? '')}</span>
        <span class="card-meta">${aiModeOf(k) === 'off' ? 'อาณาจักรนี้ปิด AI อยู่ ตารางด้านล่างคือสิ่งที่ AI จะเลือกถ้าเปิด' : 'คะแนน = ความต้องการ × ความเหมาะกับระบอบการปกครอง (ไม่รวมการสุ่มเล็กน้อย)'}</span>
      </div></div>
      ${needs.length ? `<h4 class="section-title">ความต้องการตอนนี้</h4>
      <div class="cluster">${needs.map(([key, v]) => `<span class="pill ${v >= 0.66 ? 'pill-danger' : v >= 0.33 ? 'pill-warn' : 'pill-muted'}">${escapeHtml(needLabel(key))} ${Math.round(v * 100)}%</span>`).join('')}</div>` : ''}
      <h4 class="section-title">ทางเลือกที่ AI ให้คะแนนสูงสุด</h4>
      <div class="stack">${info.options.map((o) => `
        <div class="card"><div class="card-body">
          <span class="card-title">${escapeHtml(o.label || o.key)}</span>
          <div class="meter"><div class="meter-fill meter-ok" style="--value:${Math.round(((Number(o.utility) || 0) / maxU) * 100)}%"></div></div>
          <span class="card-meta">คะแนน ${escapeHtml(o.utility)}${o.drivers?.length ? ` • เพราะต้องการ${escapeHtml(o.drivers.slice(0, 3).map((d) => needLabel(Array.isArray(d) ? d[0] : d)).join(', '))}` : ''}</span>
        </div></div>`).join('')}
      </div>`;
  }
  modal.classList.remove('hidden');
}
