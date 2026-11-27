// สร้างโลกใหม่ในโหมดคนเดียว (เอนจิ้นรันในเบราว์เซอร์) — ใช้ตอนเปิดเกมครั้งแรกและหน้าต่าง "โลกใหม่"
import { cloneDefaultState, setGameState } from '@/game/core/state';
import { AI_MODES, createKingdomObject } from '@/game/core/defaults';
import { emit, EVENTS } from '@/game/core/events';
import { simulation } from '@/game/sim/Simulation';
import { generateWorld } from '@/game/sim/world/generate';

const START_RESOURCES = {
  normal: { food: 40, wood: 45, stone: 25, gold: 30, herbs: 5 },
  rich: { food: 80, wood: 80, stone: 40, gold: 45, herbs: 10 },
  hard: { food: 15, wood: 10, stone: 0, gold: 0, herbs: 2 },
};
const AI_DIFFICULTIES = ['easy', 'normal', 'hard'];

/**
 * @param {object} world ภาชนะข้อมูลโลก (isoWorld)
 * 1 ผู้เล่น = 1 เมือง (docs/ENGINE.md §19): playerKingdom ใช้โหมด AI ที่เลือก (ค่าเริ่มต้น "ที่ปรึกษา") ที่เหลือ AI เล่นเองเสมอ
 * @param {{ seed?: number|string, mapSize?: number, kingdoms?: { id: string, name?: string, personality?: string }[],
 *   difficulty?: 'normal'|'rich'|'hard', playerKingdom?: string, playerAiMode?: 'advisor'|'off'|'auto',
 *   aiDifficulty?: 'easy'|'normal'|'hard' }} [options]
 * difficulty = ทรัพยากรตั้งต้น | aiDifficulty = ความเก่งของ AI คู่แข่ง (§21) — คนละตัวกัน
 */
export function startLocalWorld(world, options = {}) {
  const difficulty = START_RESOURCES[options.difficulty] ? options.difficulty : 'normal';
  const aiDifficulty = AI_DIFFICULTIES.includes(options.aiDifficulty) ? options.aiDifficulty : 'normal';
  const specs = options.kingdoms?.length ? options.kingdoms : [{ id: 'K1' }, { id: 'K2' }, { id: 'K3' }];
  const state = cloneDefaultState();
  state.seed = options.seed ?? Math.floor(100_000_000 + Math.random() * 900_000_000);
  state.mapSize = options.mapSize ?? 48;
  const playerId = specs.some((s) => s.id === options.playerKingdom) ? options.playerKingdom : specs[0].id;
  const playerMode = AI_MODES.includes(options.playerAiMode) ? options.playerAiMode : 'advisor';
  state.kingdoms = Object.fromEntries(
    specs.map((s) => [s.id, createKingdomObject(s.id, {
      name: s.name,
      personality: s.personality,
      aiMode: s.id === playerId ? playerMode : 'auto',
      resources: START_RESOURCES[difficulty],
    })]),
  );
  state.relations = {};
  const ids = Object.keys(state.kingdoms);
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) state.relations[[ids[i], ids[j]].sort().join('-')] = 20;
  }
  state.playerKingdom = playerId;
  state.activeKingdom = playerId;
  state.aiDifficulty = aiDifficulty;
  setGameState(state);
  generateWorld(world, { seed: state.seed, mapSize: state.mapSize, kingdomIds: ids, difficulty, minutes: state.minutes });
  simulation.reset();
  emit(EVENTS.WORLD_RESET, { source: 'new' });
}
