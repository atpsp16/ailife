// สร้างโลกใหม่ในโหมดคนเดียว (เอนจิ้นรันในเบราว์เซอร์) — ใช้ตอนเปิดเกมครั้งแรกและหน้าต่าง "โลกใหม่"
import { cloneDefaultState, setGameState } from '@/game/core/state';
import { createKingdomObject } from '@/game/core/defaults';
import { emit, EVENTS } from '@/game/core/events';
import { simulation } from '@/game/sim/Simulation';
import { generateWorld } from '@/game/sim/world/generate';

const START_RESOURCES = {
  normal: { food: 40, wood: 45, stone: 25, gold: 15, herbs: 5 },
  rich: { food: 80, wood: 80, stone: 40, gold: 25, herbs: 10 },
  hard: { food: 15, wood: 10, stone: 0, gold: 0, herbs: 2 },
};

/**
 * @param {object} world ภาชนะข้อมูลโลก (isoWorld)
 * @param {{ seed?: number|string, mapSize?: number, kingdoms?: { id: string, name?: string, personality?: string, aiEnabled?: boolean }[],
 *   difficulty?: 'normal'|'rich'|'hard', activeKingdom?: string }} [options]
 */
export function startLocalWorld(world, options = {}) {
  const difficulty = START_RESOURCES[options.difficulty] ? options.difficulty : 'normal';
  const specs = options.kingdoms?.length ? options.kingdoms : [{ id: 'K1' }, { id: 'K2' }, { id: 'K3' }];
  const state = cloneDefaultState();
  state.seed = options.seed ?? Math.floor(100_000_000 + Math.random() * 900_000_000);
  state.mapSize = options.mapSize ?? 48;
  state.kingdoms = Object.fromEntries(
    specs.map((s) => [s.id, createKingdomObject(s.id, { name: s.name, personality: s.personality, aiEnabled: s.aiEnabled, resources: START_RESOURCES[difficulty] })]),
  );
  state.relations = {};
  const ids = Object.keys(state.kingdoms);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) state.relations[[ids[i], ids[j]].sort().join('-')] = 20;
  }
  state.activeKingdom = options.activeKingdom && state.kingdoms[options.activeKingdom] ? options.activeKingdom : ids[0];
  setGameState(state);
  generateWorld(world, { seed: state.seed, mapSize: state.mapSize, kingdomIds: ids, difficulty, minutes: state.minutes });
  simulation.reset();
  emit(EVENTS.WORLD_RESET, { source: 'new' });
}
