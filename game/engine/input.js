// เมาส์/นิ้ว: ลาก = เลื่อนกล้อง, ล้อ/pinch = ซูม, คลิก = ดูข้อมูลสิ่งที่อยู่ใต้เมาส์, มินิแมพ = ย้ายกล้อง
// ใช้ขนาด CSS (window.innerWidth/innerHeight) เป็นพิกัดจอ ให้ตรงกับตัววาดและ hitTest
import { buildingLabel } from '@/game/config/buildings';
import { getAgentRankTitle } from '@/game/config/professions';
import { TILE_H } from '@/game/config/constants';
import { MAP_SIZE } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { hitTest } from '@/game/render/hitTest';
import { showToast } from '@/game/ui/toast';
import { isoWorld } from '@/game/world/IsometricWorld';

const OBJECT_NAMES = {
  oak: '🌳 ต้นโอ๊ก', pine: '🌲 ต้นสน', jungle_tree: '🌴 ต้นไม้ป่า', berry: '🫐 พุ่มเบอร์รี่', herb: '🌿 สมุนไพร',
  stone: '🪨 หิน', gold_ore: '🪙 แร่ทอง', fish_spot: '🐟 ฝูงปลา',
};

const kingdomName = (id) => gameState.kingdoms[id]?.name || id;

export function initCameraControls(signal) {
  const canvas = document.getElementById('gameCanvas');
  const minimap = document.getElementById('minimapCanvas');
  let isDragging = false;
  let dragDistance = 0;
  let lastMouse = { x: 0, y: 0 };
  let lastTouchDist = null;

  canvas.addEventListener('mousedown', (e) => {
    isDragging = true;
    dragDistance = 0;
    lastMouse = { x: e.clientX, y: e.clientY };
  }, { signal });

  window.addEventListener('mousemove', (e) => {
    if (isDragging) {
      const dx = e.clientX - lastMouse.x;
      const dy = e.clientY - lastMouse.y;
      dragDistance += Math.hypot(dx, dy);
      isoWorld.camera.x += dx;
      isoWorld.camera.y += dy;
      lastMouse = { x: e.clientX, y: e.clientY };
    }
    isoWorld.hoveredTile = isoWorld.screenToGrid(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
  }, { signal });

  window.addEventListener('mouseup', (e) => {
    if (isDragging && dragDistance < 5 && e.target === canvas) inspectAt(e.clientX, e.clientY);
    isDragging = false;
  }, { signal });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    isoWorld.zoomAt(factor, e.clientX, e.clientY);
  }, { passive: false, signal });

  canvas.addEventListener('touchstart', (e) => {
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
    // แตะเบาๆ (ไม่ได้ลาก) = ดูข้อมูล เหมือนคลิก
    if (isDragging && dragDistance < 8 && e.changedTouches.length === 1) inspectAt(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
    isDragging = false;
    lastTouchDist = null;
  }, { signal });

  let minimapDragging = false;
  const moveCameraFromMinimap = (e) => {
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

/** ดูข้อมูลสิ่งที่อยู่ใต้จุดบนจอ: ใช้กรอบรูปที่วาดจริง (หัว/หลังคา/พุ่มไม้) ก่อน ไม่โดนอะไรค่อยดูช่องพื้น */
export function inspectAt(sx, sy) {
  const hit = hitTest(isoWorld, sx, sy, window.innerWidth, window.innerHeight);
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
  else if (t.owner) showToast(`🗺️ พื้นที่ของ ${kingdomName(t.owner)} (${gx}, ${gy})${t.reserved === 'plaza' ? ' • ลานศาลากลาง' : ''}`);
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
  const name = OBJECT_NAMES[o.type] || o.type;
  const amount = Number.isFinite(o.amount) && Number.isFinite(o.maxAmount) && o.type !== 'fish_spot' ? ` เหลือ ${Math.round(o.amount)}/${o.maxAmount}` : '';
  return `${name} (${gx}, ${gy})${amount}`;
}
