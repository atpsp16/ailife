// ตัวจัดสรร id ที่ไม่ชนกันและเล่นซ้ำได้ (เก็บตัวนับใน gameState.nextId จึงต่อเนื่องหลังเซฟ/โหลด)
import { gameState } from '@/game/core/state';

/** nextId('agent') → "agent_42" */
export function nextId(prefix) {
  const n = gameState.nextId ?? 1;
  gameState.nextId = n + 1;
  return `${prefix}_${n}`;
}
