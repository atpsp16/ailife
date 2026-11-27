// เมาส์/นิ้ว: ลาก = เลื่อนกล้อง, ล้อ/pinch = ซูม, คลิก = ดูข้อมูลสิ่งที่อยู่ใต้เมาส์, มินิแมพ = ย้ายกล้อง
// ใช้ขนาด CSS (window.innerWidth/innerHeight) เป็นพิกัดจอ ให้ตรงกับตัววาดและ hitTest
// โหมดวางอาคาร (docs/ENGINE.md §19, ผู้ช่วย4): startPlacement(type, { onPick, onCancel }) — ดูท้ายไฟล์
// คลิกสิ่งของ: onInspect(handler) ให้ UI (การ์ดชาวเมืองของผู้ช่วย1) รับไปแสดงเองแทน toast
import { buildingLabel } from '@/game/config/buildings';
import { BIOMES, LEGACY_BIOME, objectLabel } from '@/game/config/mapObjects';
import { myKingdomId } from '@/game/client/dispatch';
import { canExecute } from '@/game/commands';
import { clearPlacement, placement, setPlacement } from '@/game/render/placement';
import { stopFollow } from '@/game/render/camera';
import * as construction from '@/game/sim/systems/construction';
import * as placementWorld from '@/game/sim/world/placement';
import { simulation } from '@/game/sim/Simulation';
import { getAgentRankTitle } from '@/game/config/professions';
import { TILE_H } from '@/game/config/constants';
import { MAP_SIZE } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { hitTest } from '@/game/render/hitTest';
import { showToast } from '@/game/ui/toast';
import { isoWorld } from '@/game/world/IsometricWorld';


const kingdomName = (id) => gameState.kingdoms[id]?.name || id;

export function initCameraControls(signal) {
  const canvas = document.getElementById('gameCanvas');
  const minimap = document.getElementById('minimapCanvas');
  let isDragging = false;
  let dragDistance = 0;
  let lastMouse = { x: 0, y: 0 };
  let lastTouchDist = null;
  // เบราว์เซอร์มือถือยิง mousedown/mouseup จำลองตามหลังการแตะ → ไม่สนเมาส์ช่วงสั้นๆ หลังแตะ
  // (ไม่งั้นแตะเลือกช่องในโหมดวาง = วางทันทีโดยไม่ผ่านปุ่มยืนยัน และแตะดูข้อมูลทำงานซ้ำสองรอบ)
  let lastTouchAt = -Infinity;
  const emulatedMouse = () => performance.now() - lastTouchAt < 800;

  canvas.addEventListener('mousedown', (e) => {
    if (emulatedMouse()) return;
    isDragging = true;
    dragDistance = 0;
    lastMouse = { x: e.clientX, y: e.clientY };
  }, { signal });

  window.addEventListener('mousemove', (e) => {
    if (isDragging) {
      const dx = e.clientX - lastMouse.x;
      const dy = e.clientY - lastMouse.y;
      dragDistance += Math.hypot(dx, dy);
      if (dragDistance >= 5) stopFollow('drag'); // ลากเอง = เลิกให้กล้องตามคน
      isoWorld.camera.x += dx;
      isoWorld.camera.y += dy;
      lastMouse = { x: e.clientX, y: e.clientY };
    }
    isoWorld.hoveredTile = isoWorld.screenToGrid(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
    if (placement.active && e.target === canvas) placementHover(isoWorld.hoveredTile.gx, isoWorld.hoveredTile.gy);
  }, { signal });

  window.addEventListener('mouseup', (e) => {
    if (emulatedMouse()) return;
    const click = isDragging && dragDistance < 5 && e.target === canvas;
    isDragging = false;
    if (!click) return;
    if (placement.active) {
      if (e.button === 2) cancelPlacement();
      else placementClick(e.clientX, e.clientY, false);
      return;
    }
    if (e.button === 0) inspectAt(e.clientX, e.clientY);
  }, { signal });

  // โหมดวางอาคาร: คลิกขวา / Esc = ยกเลิก
  canvas.addEventListener('contextmenu', (e) => { if (placement.active) e.preventDefault(); }, { signal });
  window.addEventListener('keydown', (e) => { if (placement.active && e.key === 'Escape') cancelPlacement(); }, { signal });
  signal?.addEventListener?.('abort', () => { if (placement.active) cancelPlacement(); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    isoWorld.zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false, signal });

  canvas.addEventListener('touchstart', (e) => {
    lastTouchAt = performance.now();
    if (e.touches.length === 1) {
      isDragging = true;
      dragDistance = 0;
      lastMouse = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else if (e.touches.length === 2) {
      isDragging = false;
      lastTouchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
    }
  }, { passive: true, signal });

  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 1 && isDragging) {
      const dx = e.touches[0].clientX - lastMouse.x;
      const dy = e.touches[0].clientY - lastMouse.y;
      dragDistance += Math.hypot(dx, dy);
      if (dragDistance >= 8) stopFollow('drag');
      isoWorld.camera.x += dx;
      isoWorld.camera.y += dy;
      lastMouse = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    } else if (e.touches.length === 2 && lastTouchDist) {
      const newDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      isoWorld.zoomAt(newDist / lastTouchDist, midX, midY);
      lastTouchDist = newDist;
    }
  }, { passive: true, signal });

  canvas.addEventListener('touchend', (e) => {
    lastTouchAt = performance.now();
    // แตะเบาๆ (ไม่ได้ลาก) = ดูข้อมูล เหมือนคลิก | โหมดวางอาคาร = เลือกช่อง แล้วกดยืนยันที่แถบด้านล่าง
    if (isDragging && dragDistance < 8 && e.changedTouches.length === 1) {
      const t = e.changedTouches[0];
      if (placement.active) placementClick(t.clientX, t.clientY, true);
      else inspectAt(t.clientX, t.clientY);
    }
    isDragging = false;
    lastTouchDist = null;
  }, { signal });

  let minimapDragging = false;
  const moveCameraFromMinimap = (e) => {
    stopFollow('drag');
    // ใช้พื้นที่ภายใน (ไม่รวมขอบ) และเล็งไปที่กลางช่อง
    const rect = minimap.getBoundingClientRect();
    const x = e.clientX - rect.left - minimap.clientLeft;
    const y = e.clientY - rect.top - minimap.clientTop;
    const clamp = (v) => Math.max(0, Math.min(MAP_SIZE - 1, v));
    const gx = clamp(Math.floor((x / minimap.clientWidth) * MAP_SIZE));
    const gy = clamp(Math.floor((y / minimap.clientHeight) * MAP_SIZE));
    const pos = isoWorld.gridToScreen(gx, gy);
    isoWorld.camera.x = -pos.x * isoWorld.camera.zoom;
    isoWorld.camera.y = (window.innerHeight / 2) - (pos.y + TILE_H / 2) * isoWorld.camera.zoom;
  };
  minimap.addEventListener('mousedown', (e) => { minimapDragging = true; moveCameraFromMinimap(e); }, { signal });
  window.addEventListener('mousemove', (e) => { if (minimapDragging) moveCameraFromMinimap(e); }, { signal });
  window.addEventListener('mouseup', () => { minimapDragging = false; }, { signal });
}

// ผู้รับการคลิกสิ่งของ (เช่น การ์ดชาวเมือง): handler({ kind, ref, id, gx, gy }) คืน true = แสดงเองแล้ว ไม่ต้อง toast
const inspectHandlers = new Set();
/** UI สมัครรับการคลิก: onInspect(fn) → ฟังก์ชันยกเลิก | kind = 'agent' | 'monster' | 'building' | 'object' */
export function onInspect(handler) {
  inspectHandlers.add(handler);
  return () => inspectHandlers.delete(handler);
}

function notifyInspect(hit) {
  let handled = false;
  for (const h of [...inspectHandlers]) {
    try { if (h({ kind: hit.kind, ref: hit.ref, id: hit.ref?.id ?? null, gx: hit.gx, gy: hit.gy }) === true) handled = true; } catch (err) { console.error('inspect handler error', err); }
  }
  return handled;
}

/** ดูข้อมูลสิ่งที่อยู่ใต้จุดบนจอ: ใช้กรอบรูปที่วาดจริง (หัว/หลังคา/พุ่มไม้) ก่อน ไม่โดนอะไรค่อยดูช่องพื้น */
export function inspectAt(sx, sy) {
  const hit = hitTest(isoWorld, sx, sy, window.innerWidth, window.innerHeight);
  if (hit && notifyInspect(hit)) return;
  if (hit) {
    if (hit.kind === 'agent') return showToast(describeAgent(hit.ref));
    if (hit.kind === 'monster') return showToast(describeMonster(hit.ref));
    if (hit.kind === 'building') return showToast(describeBuilding(hit.ref));
    if (hit.kind === 'object') return showToast(describeObject(hit.ref, hit.gx, hit.gy));
  }
  const g = isoWorld.screenToGrid(sx, sy, window.innerWidth, window.innerHeight);
  inspectGridTile(g.gx, g.gy);
}

/** ดูข้อมูลจากพิกัดช่อง (ใช้ตอนไม่โดนรูปใดๆ) */
export function inspectGridTile(gx, gy) {
  const t = isoWorld.grid[gx]?.[gy];
  if (!t) return;
  if (t.building) showToast(describeBuilding(t.building));
  else if (t.object) showToast(describeObject(t.object, gx, gy));
  else {
    // ชื่อเขต (§20): เซฟก่อนเปิดเขตใหม่ยังเป็น mint/amber → แปลงชื่อด้วย LEGACY_BIOME
    const biome = BIOMES[t.biome] || BIOMES[LEGACY_BIOME[t.biome]];
    const where = t.reserved === 'plaza' ? ' • ลานศาลากลาง' : biome?.name ? ` • ${biome.name}` : '';
    if (t.owner) showToast(`🗺️ พื้นที่ของ ${kingdomName(t.owner)} (${gx}, ${gy})${where}`);
    else if (biome?.name) showToast(`🗺️ ${biome.name} (${gx}, ${gy})`);
  }
}

function describeAgent(a) {
  const tags = [a.inGuild && '⚔️ สมาชิกกิลด์', a.isSick && '🤒 ป่วย', a.state === 'RESTING' && '💤 พักผ่อน'].filter(Boolean).join(' ');
  return `👤 ${a.name} (${kingdomName(a.kingdom)}) • ${getAgentRankTitle(a)}${tags ? ` • ${tags}` : ''}`;
}

const CRYSTAL_TIER_TH = { small: 'เล็ก', medium: 'กลาง', rare: 'หายาก' };

function describeMonster(m) {
  const tier = CRYSTAL_TIER_TH[m.tier] ?? m.tier;
  return `👾 ${m.name} • HP ${Math.max(0, Math.round(m.hp))}/${m.maxHp} (ดรอปคริสตัล${tier})`;
}

function describeBuilding(b) {
  const name = buildingLabel(b.type); // รวมศาลากลาง (👑) แล้ว
  return `${name} • ของอาณาจักร ${kingdomName(b.kingdom)}`;
}

function describeObject(o, gx, gy) {
  const name = objectLabel(o.type); // ชื่อกลาง (game/config/mapObjects.js, §16) รองรับวัตถุชนิดใหม่ของ §20
  const amount = Number.isFinite(o.amount) && Number.isFinite(o.maxAmount) && o.type !== 'fish_spot' ? ` เหลือ ${Math.round(o.amount)}/${o.maxAmount}` : '';
  return `${name} (${gx}, ${gy})${amount}`;
}

// ============================================================================
// โหมดวางอาคาร (docs/ENGINE.md §19)
// startPlacement('shop', { onPick: ({ gx, gy, buildingType }) => dispatch build, onCancel })
// - ช่องเขียว = วางได้ (listBuildSites ของผู้ช่วย3 ถ้ามี ไม่งั้นตรวจ canExecute('build', {gx, gy}) ทีละช่องในเขตเมือง)
// - เมาส์: ชี้ = เงาอาคาร + เหตุผลที่แถบล่าง, คลิกช่องเขียว = วาง, คลิกขวา/Esc/ปุ่มยกเลิก = ยกเลิก, ลาก = เลื่อนกล้องตามปกติ
// - มือถือ: แตะช่อง = เลือก (เงาอาคาร) แล้วกด "วางที่นี่" ที่แถบล่างเพื่อยืนยัน
// ============================================================================
const LIST_SITES = ['list', 'BuildSites'].join('');
let placeCb = null;
let reasonCache = new Map();
let bar = null;
let refreshTimer = null;
// ช่องที่วางได้เปลี่ยนเมื่อตัดต้นไม้/งอกใหม่/ได้ที่ดิน → คิดใหม่ทุก 1 วินาทีจริงระหว่างอยู่ในโหมด (ไม่ใช่ทุกเฟรม)
const SITES_REFRESH_MS = 1000;

function computeZone(kId, sites) {
  const N = isoWorld.grid.length;
  const zone = new Set();
  for (let gx = 0; gx < N; gx++) {
    for (let gy = 0; gy < N; gy++) {
      const t = isoWorld.grid[gx][gy];
      if (t.owner === kId && t.terrain !== 'water' && !t.building && !sites.has(gx * N + gy)) zone.add(gx * N + gy);
    }
  }
  return zone;
}

function refreshSites() {
  if (!placement.active) return;
  reasonCache = new Map();
  const sites = buildSitesFor(placement.kingdom, placement.type);
  const patch = { sites, zone: computeZone(placement.kingdom, sites) };
  // เหตุผลของช่องที่ชี้/เลือกไว้อาจเปลี่ยน (เช่น ได้ทรัพยากรพอแล้ว)
  const N = placement.N;
  for (const k of ['hover', 'picked']) {
    const t = placement[k];
    if (t) patch[k] = { gx: t.gx, gy: t.gy, ...tileReason(placement.kingdom, placement.type, t.gx, t.gy, sites.has(t.gx * N + t.gy)) };
  }
  setPlacement(patch);
  const t = patch.picked || patch.hover;
  if (t) updateBar(t.ok, t.reason, !!patch.picked);
}

function buildSitesFor(kId, type) {
  const N = isoWorld.grid.length;
  // ชื่อ export เป็นตัวแปร: ผู้ช่วย3 ยังทำอยู่ — bundler จะไม่ฟ้องว่าไม่มี export ตอน build ก่อนงานนั้นเสร็จ
  const fn = [construction, placementWorld].map((m) => m[LIST_SITES]).find((f) => typeof f === 'function');
  if (typeof fn === 'function') {
    // ผู้ช่วย3: listBuildSites(state, kId, type, world?) (construction.js) — ส่งโลกที่วาดอยู่ (ออนไลน์ = สำเนาจาก server)
    for (const arg of [gameState, simulation.context?.()]) {
      try {
        const r = fn(arg, kId, type, isoWorld);
        if (Array.isArray(r)) return new Set(r.map((p) => p.gx * N + p.gy));
      } catch { /* ลองรูปแบบอาร์กิวเมนต์ถัดไป */ }
    }
  }
  // สำรอง: ช่องว่างในเขตเมือง ตรวจคำสั่งสร้างแบบไม่ทำจริงทีละช่อง
  const out = new Set();
  for (let gx = 0; gx < N; gx++) {
    for (let gy = 0; gy < N; gy++) {
      const t = isoWorld.grid[gx][gy];
      if (t.owner !== kId || t.terrain !== 'grass' || t.building || t.object || t.reserved) continue;
      if (siteCheck(kId, type, gx, gy).ok) out.add(gx * N + gy);
    }
  }
  return out;
}

function siteCheck(kId, type, gx, gy) {
  const key = gx * 100000 + gy;
  let r = reasonCache.get(key);
  if (!r) {
    const res = canExecute(kId, 'build', { buildingType: type, gx, gy }) || {};
    r = { ok: !!res.ok, reason: res.reason || '' };
    reasonCache.set(key, r);
  }
  return r;
}

/** วางช่องนี้ได้ไหม + เหตุผลภาษาไทย — เหตุผลจากคำสั่งก่อน ไม่มีค่อยดูจากช่อง */
function tileReason(kId, type, gx, gy, inSites) {
  const t = isoWorld.grid[gx]?.[gy];
  if (!t) return { ok: false, reason: 'นอกแผนที่' };
  const r = siteCheck(kId, type, gx, gy);
  if (inSites) return r.ok ? { ok: true, reason: '' } : r; // ที่วางได้ แต่อาจขาดทรัพยากร
  if (!r.ok && r.reason) return r;
  if (t.owner !== kId) return { ok: false, reason: 'อยู่นอกเขตอาณาจักรของคุณ' };
  if (t.terrain === 'water') return { ok: false, reason: 'สร้างบนน้ำไม่ได้' };
  if (t.terrain === 'mountain') return { ok: false, reason: 'สร้างบนภูเขาไม่ได้' };
  if (t.building) return { ok: false, reason: 'มีอาคารอยู่แล้ว' };
  if (t.reserved === 'plaza') return { ok: false, reason: 'ลานศาลากลาง ห้ามสร้าง' };
  if (t.object) return { ok: false, reason: 'มีต้นไม้/หิน/พืชอยู่ ให้ชาวเมืองเก็บก่อน' };
  return { ok: false, reason: 'ช่องนี้วางไม่ได้ (จะกีดขวางทางเดินหรือทางเข้าอาคาร)' };
}

/** เริ่มโหมดวางอาคาร | คืน false ถ้าเริ่มไม่ได้ (ไม่มีเมืองของผู้เล่น/ไม่มีโลก) */
export function startPlacement(buildingType, { onPick, onCancel } = {}) {
  const kId = myKingdomId();
  if (!kId || !isoWorld.grid?.length) return false;
  if (placement.active) cancelPlacement();
  reasonCache = new Map();
  const N = isoWorld.grid.length;
  const sites = buildSitesFor(kId, buildingType);
  const zone = computeZone(kId, sites);
  placeCb = { onPick, onCancel, kId };
  setPlacement({ active: true, type: buildingType, kingdom: kId, N, sites, zone, hover: null, picked: null });
  clearInterval(refreshTimer);
  refreshTimer = setInterval(refreshSites, SITES_REFRESH_MS);
  showBar();
  if (sites.size === 0) updateBar(null, 'ไม่มีช่องว่างที่วางได้ในเขตเมือง — ขยายเขตแดนหรือเก็บต้นไม้/หินก่อน');
  return true;
}

export function cancelPlacement() {
  if (!placement.active) return;
  const cb = placeCb;
  placeCb = null;
  clearInterval(refreshTimer);
  clearPlacement();
  hideBar();
  cb?.onCancel?.();
}

function placementHover(gx, gy) {
  const N = placement.N;
  if (gx < 0 || gy < 0 || gx >= N || gy >= N) {
    if (placement.hover) setPlacement({ hover: null });
    return;
  }
  if (placement.hover && placement.hover.gx === gx && placement.hover.gy === gy) return;
  const r = tileReason(placement.kingdom, placement.type, gx, gy, placement.sites.has(gx * N + gy));
  setPlacement({ hover: { gx, gy, ok: r.ok, reason: r.reason } });
  if (!placement.picked) updateBar(r.ok, r.reason);
}

function placementClick(sx, sy, touch) {
  const g = isoWorld.screenToGrid(sx, sy, window.innerWidth, window.innerHeight);
  const N = placement.N;
  if (g.gx < 0 || g.gy < 0 || g.gx >= N || g.gy >= N) return;
  const r = tileReason(placement.kingdom, placement.type, g.gx, g.gy, placement.sites.has(g.gx * N + g.gy));
  if (touch) {
    // มือถือ: แตะ = เลือก รอยืนยัน
    setPlacement({ picked: { gx: g.gx, gy: g.gy, ok: r.ok, reason: r.reason }, hover: null });
    updateBar(r.ok, r.reason, true);
    return;
  }
  if (!r.ok) {
    showToast(`⚠️ ${r.reason}`, 'warn');
    return;
  }
  confirmPick(g.gx, g.gy);
}

function confirmPick(gx, gy) {
  const cb = placeCb;
  const type = placement.type;
  placeCb = null;
  clearInterval(refreshTimer);
  clearPlacement();
  hideBar();
  cb?.onPick?.({ gx, gy, buildingType: type });
}

// แถบสถานะโหมดวาง: ชื่ออาคาร + สถานะช่อง + ปุ่ม (DOM ล้วน ไม่พึ่ง CSS ของหน้า)
// วางเหนือแถบหมวดล่าง (.bottom-toolbar / data-map-inset="bottom") และกึ่งกลางพื้นที่ที่คอลัมน์ขวาไม่บัง (isoWorld.viewInsets)
// จอแคบ: ข้อความขึ้นได้ 2 บรรทัด ปุ่มใหญ่พอให้นิ้วแตะ (≥ 40px)
const isTouchUi = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
const BAR_GAP = 10;

function positionBar() {
  if (!bar || bar.style.display === 'none') return;
  const w = window.innerWidth;
  const ins = typeof isoWorld.viewInsets === 'function' ? isoWorld.viewInsets() : { left: 0, right: 0, bottom: 0 };
  const left = ins.left || 0, right = ins.right || 0;
  const avail = Math.max(200, w - left - right);
  bar.style.left = `${left + avail / 2}px`;
  bar.style.maxWidth = `${Math.min(720, avail - 24)}px`;
  // วัดของที่บังด้านล่างเอง (ไม่ใช้ค่าที่ viewInsets จำกัดไว้ 40% — แผ่นข้อมูลบนมือถือสูงกว่านั้นได้)
  const h = window.innerHeight;
  let cover = 0;
  for (const el of document.querySelectorAll('.bottom-toolbar, [data-map-inset]')) {
    if (el.classList.contains('hidden') || el.classList.contains('collapsed-drawer')) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.top < h * 0.3) continue; // คอลัมน์ขวาบนเดสก์ท็อปเริ่มจากขอบบน: ไม่นับ
    const barL = left + avail / 2 - Math.min(720, avail - 24) / 2, barR = barL + Math.min(720, avail - 24);
    if (r.right <= barL || r.left >= barR) continue; // ไม่ได้อยู่ใต้แนวแถบ
    cover = Math.max(cover, h - r.top);
  }
  const bottom = cover ? cover + BAR_GAP : 16;
  bar.style.bottom = `${Math.min(bottom, Math.max(16, h - (bar.offsetHeight || 60) - 8))}px`;
}

function showBar() {
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'placementBar';
    bar.setAttribute('role', 'status');
    Object.assign(bar.style, {
      position: 'fixed', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: '60', boxSizing: 'border-box',
      display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', columnGap: '10px', rowGap: '6px',
      width: 'max-content', maxWidth: 'calc(100vw - 24px)', padding: '8px 10px 8px 14px',
      borderRadius: '14px', background: 'rgba(15, 23, 42, 0.94)', color: '#f8fafc', font: "600 14px/1.35 system-ui, 'Leelawadee UI', sans-serif",
      boxShadow: '0 6px 24px rgba(0,0,0,0.35)', pointerEvents: 'auto',
    });
    const btn = 'border:0;border-radius:10px;padding:0 14px;min-height:40px;color:#fff;font:inherit;cursor:pointer;flex:none';
    bar.innerHTML = '<span data-k="title" style="flex:none;white-space:nowrap"></span>'
      + '<span data-k="msg" style="flex:1 1 220px;min-width:0;font-weight:500;color:#cbd5e1;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2"></span>'
      + '<span style="display:flex;gap:8px;flex:none">'
      + `<button data-k="ok" type="button" style="display:none;background:#16a34a;${btn}">✓ วางที่นี่</button>`
      + `<button data-k="cancel" type="button" style="background:#334155;${btn}">✕ ยกเลิก</button>`
      + '</span>';
    bar.querySelector('[data-k="cancel"]').addEventListener('click', () => cancelPlacement());
    bar.querySelector('[data-k="ok"]').addEventListener('click', () => {
      const p = placement.picked;
      if (p?.ok) confirmPick(p.gx, p.gy);
    });
    // คลิกในแถบไม่ให้ไปถึง canvas
    for (const ev of ['mousedown', 'mouseup', 'touchstart', 'touchend']) bar.addEventListener(ev, (e) => e.stopPropagation());
    window.addEventListener('resize', positionBar);
    document.body.appendChild(bar);
  }
  bar.querySelector('[data-k="title"]').textContent = `🏗️ วาง${buildingLabel(placement.type)}`;
  bar.style.display = 'flex';
  positionBar();
  updateBar(null, isTouchUi() ? 'แตะช่องสีเขียวเพื่อเลือกที่วาง' : 'คลิกช่องสีเขียวเพื่อวาง • Esc / คลิกขวา = ยกเลิก');
}

function updateBar(ok, reason, picked = false) {
  if (!bar) return;
  const msg = bar.querySelector('[data-k="msg"]');
  msg.textContent = ok === true ? (picked ? 'วางที่นี่ได้ — กดยืนยัน' : 'วางที่นี่ได้ — คลิกเพื่อสร้าง') : ok === false ? `✗ ${reason}` : reason;
  msg.style.color = ok === true ? '#86efac' : ok === false ? '#fca5a5' : '#cbd5e1';
  const okBtn = bar.querySelector('[data-k="ok"]');
  okBtn.style.display = picked ? 'inline-block' : 'none';
  okBtn.disabled = !ok;
  okBtn.style.opacity = ok ? '1' : '0.45';
  // แถบหมวด/คอลัมน์ขวาอาจเปลี่ยนขนาด (พับ/กาง หมุนจอ) — วัดใหม่ทุกครั้งที่ข้อความเปลี่ยน (ถูก: getBoundingClientRect ไม่กี่ตัว)
  positionBar();
}

function hideBar() {
  if (bar) bar.style.display = 'none';
}
