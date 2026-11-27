// ผู้ดูแล: ผู้ช่วย3 — กราฟสถิติย้อนหลังจาก gameState.history (สรุปรายวันของระบบ history)
// แกนซ้าย = ทรัพยากร (สเกลตามค่าสูงสุดจริงในช่วงที่แสดง ปัดเป็นตัวเลขสวย) | แกนขวา = ประชากรและความสุข (อย่างน้อย 0–100)
// แก้ QA ข้อ 15: เดิมตัดค่าที่ 200 จนเส้นแบนติดขอบ และไม่มีป้ายแกน
import { gameState } from '@/game/core/state';

/** เส้นในกราฟ (axis: 'left' = ทรัพยากร, 'right' = ประชากร/ความสุข) — หน้าต่างกราฟใช้ทำคำอธิบายสี */
export const CHART_SERIES = Object.freeze([
  { key: 'food', label: 'อาหาร', color: '#4ade80', axis: 'left' },
  { key: 'wood', label: 'ไม้', color: '#f97316', axis: 'left' },
  { key: 'stone', label: 'หิน', color: '#94a3b8', axis: 'left' },
  { key: 'gold', label: 'ทอง', color: '#facc15', axis: 'left' },
  { key: 'herbs', label: 'สมุนไพร', color: '#2dd4bf', axis: 'left' },
  { key: 'pop', label: 'ประชากร', color: '#38bdf8', axis: 'right' },
  { key: 'happiness', label: 'ความสุข', color: '#f472b6', axis: 'right' },
]);

const PAD = { left: 46, right: 42, top: 14, bottom: 30 };
const FONT = '12px system-ui, sans-serif';
const AXIS_COLOR = '#64748b';
const GRID_COLOR = 'rgba(148, 163, 184, 0.16)';
const TEXT_COLOR = '#94a3b8';

/** ปัดค่าสูงสุดขึ้นเป็นตัวเลขสวย (1, 2, 5 × 10^n) */
export function niceMax(value) {
  if (!(value > 0)) return 10;
  const exp = 10 ** Math.floor(Math.log10(value));
  const f = value / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * exp;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * วาดกราฟของเมืองลง canvas
 * @param {string} [kingdomId] ค่าตั้งต้น = เมืองที่เลือกอยู่
 * @param {{ canvasId?: string }} [options]
 */
export function drawStatsChart(kingdomId = gameState.activeKingdom, options = {}) {
  const { canvasId = 'statsChartCanvas' } = options;
  const canvas = typeof document !== 'undefined' ? document.getElementById(canvasId) : null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.font = FONT;

  const points = (gameState.history || []).filter((h) => h && h[kingdomId]);
  if (points.length < 2) {
    ctx.save();
    ctx.fillStyle = TEXT_COLOR;
    ctx.font = '15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('รอข้อมูลอย่างน้อย 2 วันในเกมเพื่อสร้างกราฟเส้น...', W / 2, H / 2);
    ctx.restore();
    return;
  }

  const left = CHART_SERIES.filter((s) => s.axis === 'left');
  let leftMax = 0;
  for (const p of points) for (const s of left) leftMax = Math.max(leftMax, num(p[kingdomId][s.key]));
  let rightMax = 100;
  for (const p of points) rightMax = Math.max(rightMax, num(p[kingdomId].pop));
  leftMax = niceMax(leftMax);
  rightMax = niceMax(rightMax);

  const x0 = PAD.left, x1 = W - PAD.right, y0 = H - PAD.bottom, y1 = PAD.top;
  const xAt = (i) => x0 + (i / (points.length - 1)) * (x1 - x0);
  const yAt = (v, max) => y0 - (Math.min(max, Math.max(0, v)) / max) * (y0 - y1);

  // เส้นตาราง + ป้ายแกน Y ทั้งสองฝั่ง
  const TICKS = 4;
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= TICKS; i++) {
    const y = y0 - (i / TICKS) * (y0 - y1);
    ctx.strokeStyle = GRID_COLOR;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.fillStyle = TEXT_COLOR;
    ctx.textAlign = 'right';
    ctx.fillText(String(Math.round((leftMax * i) / TICKS)), x0 - 6, y);
    ctx.textAlign = 'left';
    ctx.fillText(String(Math.round((rightMax * i) / TICKS)), x1 + 6, y);
  }
  ctx.strokeStyle = AXIS_COLOR;
  ctx.beginPath();
  ctx.moveTo(x0, y1);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x1, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();

  // ป้ายแกน X (วันที่) ไม่เกิน 6 จุด
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = TEXT_COLOR;
  const step = Math.max(1, Math.ceil((points.length - 1) / 5));
  for (let i = 0; i < points.length; i += step) ctx.fillText(`วัน ${Math.floor(num(points[i].day))}`, xAt(i), y0 + 6);
  if ((points.length - 1) % step !== 0) ctx.fillText(`วัน ${Math.floor(num(points[points.length - 1].day))}`, xAt(points.length - 1), y0 + 6);

  // เส้นข้อมูล
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  for (const s of CHART_SERIES) {
    const max = s.axis === 'left' ? leftMax : rightMax;
    ctx.strokeStyle = s.color;
    ctx.setLineDash(s.axis === 'right' ? [5, 3] : []);
    ctx.beginPath();
    points.forEach((p, i) => {
      const y = yAt(num(p[kingdomId][s.key]), max);
      if (i === 0) ctx.moveTo(xAt(i), y);
      else ctx.lineTo(xAt(i), y);
    });
    ctx.stroke();
  }
  ctx.setLineDash([]);
}
