import { KINGDOM_PALETTES } from '@/game/config/kingdoms';
import { KINGDOM_SPAWNS } from '@/game/core/map';
import { gameState } from '@/game/core/state';
import { screenToWorld, worldToGrid } from '@/game/render/iso';

// ============================================================================
// มินิแมพ (มุมมองจากด้านบน ช่อง (gx, gy) = พิกัด (gx * w/N, gy * h/N) — ตรงกับการคลิกใน input.js)
// - ชั้นพื้น (ภูมิประเทศ/เขตแดน/อาคาร/หมอก) เก็บเป็นภาพ cache วาดใหม่เมื่อข้อมูลช่องเปลี่ยน (เช็คทุก 250 ms)
// - ทุกเฟรมวาดแค่ภาพ cache + จุดชาวเมือง/มอนสเตอร์ + กรอบส่วนที่กล้องเห็น
// ============================================================================

const CHECK_EVERY_MS = 250;
const BIOME_COLORS = { mint: '#86efac', jungle: '#10b981', amber: '#facc15' };
const caches = new WeakMap();

function tileColor(t, fog) {
  if (fog && !t.explored) return null;
  if (t.terrain === 'water') return '#38bdf8';
  if (t.terrain === 'mountain') return '#94a3b8';
  if (t.building) return (t.building.cfg || KINGDOM_SPAWNS[t.building.kingdom] || KINGDOM_PALETTES.K1).color;
  if (t.reserved === 'plaza') return '#d6d3d1';
  return BIOME_COLORS[t.biome] || BIOME_COLORS.mint;
}

// ลายเซ็นของข้อมูลที่มีผลกับชั้นพื้น (hash 32 บิต)
function gridSignature(grid, fog) {
  let h = 2166136261 ^ grid.length ^ (fog ? 0x5bd1e995 : 0);
  for (let gx = 0; gx < grid.length; gx++) {
    const col = grid[gx];
    for (let gy = 0; gy < col.length; gy++) {
      const t = col[gy];
      let v = t.terrain.charCodeAt(0) * 31 + (t.biome ? t.biome.charCodeAt(0) : 0);
      if (t.owner) v = v * 131 + t.owner.charCodeAt(t.owner.length - 1);
      if (t.building) v = v * 137 + t.building.type.length * 7 + t.building.type.charCodeAt(0) + (t.building.kingdom ? t.building.kingdom.charCodeAt(t.building.kingdom.length - 1) * 3 : 0);
      if (t.reserved) v += 17;
      if (fog && t.explored) v += 101;
      h = Math.imul(h ^ v, 16777619);
    }
  }
  return h >>> 0;
}

function drawBase(c, grid, w, h, fog) {
  const N = grid.length;
  if (c.canvas.width !== w || c.canvas.height !== h) { c.canvas.width = w; c.canvas.height = h; }
  const ctx = c.canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, w, h);
  const sx = w / N, sy = h / N;
  const cw = Math.ceil(sx), ch = Math.ceil(sy);
  for (let gx = 0; gx < N; gx++) {
    for (let gy = 0; gy < N; gy++) {
      const t = grid[gx][gy];
      const color = tileColor(t, fog);
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(gx * sx, gy * sy, cw, ch);
      // เขตแดนทับสีพื้นแบบโปร่ง (อาคาร/น้ำ/ภูเขาไม่ทับ)
      if (t.owner && !t.building && t.terrain === 'grass' && KINGDOM_SPAWNS[t.owner]) {
        ctx.fillStyle = `${KINGDOM_SPAWNS[t.owner].color}66`;
        ctx.fillRect(gx * sx, gy * sy, cw, ch);
      }
    }
  }
}

export class MinimapRenderer {
  renderMinimap(minimapCanvas) {
    const grid = this.grid;
    if (!minimapCanvas || !grid || grid.length === 0) return;
    const N = grid.length;
    const w = minimapCanvas.width;
    const h = minimapCanvas.height;
    const fog = !!gameState.overlays?.fog;
    const now = performance.now();

    let c = caches.get(this);
    if (!c) { c = { canvas: document.createElement('canvas'), sig: -1, checkedAt: -Infinity, gridRef: null, fog: null }; caches.set(this, c); }
    const mustCheck = c.gridRef !== grid || c.fog !== fog || c.canvas.width !== w || c.canvas.height !== h || now - c.checkedAt >= CHECK_EVERY_MS;
    if (mustCheck) {
      c.checkedAt = now;
      const sig = gridSignature(grid, fog);
      if (sig !== c.sig || c.gridRef !== grid || c.fog !== fog || c.canvas.width !== w || c.canvas.height !== h) {
        drawBase(c, grid, w, h, fog);
        c.sig = sig; c.gridRef = grid; c.fog = fog;
      }
    }

    const mCtx = minimapCanvas.getContext('2d');
    mCtx.clearRect(0, 0, w, h);
    mCtx.drawImage(c.canvas, 0, 0);

    const scaleX = w / N;
    const scaleY = h / N;
    const visible = (e) => {
      if (!fog) return true;
      const t = grid[Math.round(e.gx)]?.[Math.round(e.gy)];
      return !!(t && t.explored);
    };

    mCtx.fillStyle = '#fb7185';
    for (const m of this.monsters) if (visible(m)) mCtx.fillRect((m.gx + 0.5) * scaleX - 1.1, (m.gy + 0.5) * scaleY - 1.1, 2.2, 2.2);
    mCtx.fillStyle = '#ffffff';
    for (const a of this.agents) if (!a.indoors && visible(a)) mCtx.fillRect((a.gx + 0.5) * scaleX - 1, (a.gy + 0.5) * scaleY - 1, 2, 2);

    // กรอบส่วนที่กล้องเห็น: ฉายมุมจอทั้ง 4 ลงพิกัดช่อง (บนมินิแมพจะเป็นรูปข้าวหลามตัดเพราะมุมมองหลักเป็น isometric)
    if (this.camera && typeof window !== 'undefined') {
      const vw = window.innerWidth, vh = window.innerHeight;
      const corners = [[0, 0], [vw, 0], [vw, vh], [0, vh]].map(([x, y]) => {
        const p = screenToWorld(this.camera, x, y, vw);
        const g = worldToGrid(p.x, p.y);
        return [g.gx * scaleX, g.gy * scaleY];
      });
      mCtx.save();
      mCtx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
      mCtx.lineWidth = 1;
      mCtx.beginPath();
      corners.forEach(([x, y], i) => (i ? mCtx.lineTo(x, y) : mCtx.moveTo(x, y)));
      mCtx.closePath();
      mCtx.stroke();
      mCtx.restore();
    }
  }

}
