// ตัวช่วยเทสต์ของผู้ช้วย5: โลกเล็กๆ ที่วางอาคาร/ชาวเมืองเองได้ (ไม่พึ่ง generateWorld)
import { BALANCE } from '@/game/config/balance';
import { cloneDefaultState, gameState, setGameState } from '@/game/core/state';
import { createRng } from '@/game/core/rng';
import { emit } from '@/game/core/events';
import { dayNumber, hourOf } from '@/game/core/clock';
import { updateKingdomSpawnsForMapSize } from '@/game/core/map';
import { simulation } from '@/game/sim/Simulation';

let agentSeq = 0;

export function makeWorld(size = 24) {
  const grid = [];
  for (let gx = 0; gx < size; gx++) {
    const col = [];
    for (let gy = 0; gy < size; gy++) {
      col.push({ gx, gy, terrain: 'grass', biome: 'mint', deco: 0, elevation: 0, hasWaterfall: false, object: null, building: null, owner: null, explored: true, reserved: null });
    }
    grid.push(col);
  }
  return { grid, agents: [], monsters: [], drops: [] };
}

/** วางอาคาร type ให้เมือง kId ในช่องว่างถัดไป */
export function placeBuilding(world, kId, type, extra = {}) {
  for (const col of world.grid) {
    for (const t of col) {
      if (!t.building) {
        t.building = { id: `b_${t.gx}_${t.gy}`, type, kingdom: kId, door: { gx: t.gx, gy: t.gy + 1 }, ...extra };
        t.owner = kId;
        if (typeof world.buildingsVersion === 'number') world.buildingsVersion++;
        return t.building;
      }
    }
  }
  throw new Error('world full');
}

export function addAgent(world, kId, extra = {}) {
  const a = {
    id: `agent_t${++agentSeq}`, name: `คนที่ ${agentSeq}`, kingdom: kId, gx: 2, gy: 2, dir: 'SE', walkPhase: 0, state: 'IDLE',
    profession: 'villager', rank: 1, achProgress: 0, inGuild: false, isSick: false, carrying: null,
    skinTone: '#fff', hairColor: '#000', casualColor: '#f00', age: 25, ...extra,
  };
  world.agents.push(a);
  return a;
}

/** state ใหม่ + โลกเปล่าที่ผูกกับ simulation กลาง คืน { world, ctx() } */
export function freshGame({ size = 24, kingdomIds = ['K1', 'K2', 'K3'] } = {}) {
  agentSeq = 0;
  const st = cloneDefaultState();
  setGameState(st);
  updateKingdomSpawnsForMapSize(size, kingdomIds);
  const world = makeWorld(size);
  world.buildingsVersion = 0;
  simulation.attachWorld(world);
  return { world, ctx: () => makeCtx(world) };
}

/** ลงทะเบียนเฉพาะระบบของผู้ช้วย5 (ตามลำดับใน systems/index.js) บน simulation กลาง แล้ว reset */
export async function registerEconSystems() {
  const { registerCommands } = await import('@/game/commands');
  const mods = await Promise.all([
    import('@/game/sim/systems/guild'),
    import('@/game/sim/systems/economy'),
    import('@/game/sim/systems/professions'),
    import('@/game/sim/systems/research'),
    import('@/game/sim/systems/worldEvents'),
    import('@/game/sim/systems/history'),
  ]);
  const pairs = [
    [mods[0].guildSystem, mods[0].guildCommands],
    [mods[1].economySystem, mods[1].economyCommands],
    [mods[2].professionsSystem, mods[2].professionsCommands],
    [mods[3].researchSystem, mods[3].researchCommands],
    [mods[4].worldEventsSystem, mods[4].worldEventsCommands],
    [mods[5].historySystem, mods[5].historyCommands],
  ];
  simulation.systems = [];
  for (const [s, c] of pairs) {
    simulation.register(s);
    registerCommands(c);
  }
  simulation.reset();
}

export const runDays = (n) => simulation.runMinutes(Math.round(n * 1440));

export function makeCtx(world) {
  const minutes = gameState.minutes;
  return { state: gameState, world, rng: simulation.rng || createRng(1), emit, balance: BALANCE, minutes, day: dayNumber(minutes), hour: hourOf(minutes) };
}
