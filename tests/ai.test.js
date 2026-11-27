// ผู้ดูแล: ผู้ช้วย6 — เทสต์สมอง AI (QA ข้อ 3, 5, 19 และป้ายคำสั่งดิบ)
// AI_DUMP=path npm test -- tests/ai.test.js → เขียนสรุปการเล่นยาว 30 วันไว้ดูพฤติกรรม (AI_KINGDOMS, AI_SIZE, AI_SEED)
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { cloneDefaultState, gameState, setGameState } from '@/game/core/state';
import { createKingdomObject } from '@/game/core/defaults';
import { clearListeners, on, EVENTS } from '@/game/core/events';
import { canExecute, executeCommand, listCommands, registerCommands } from '@/game/commands';
import { simulation } from '@/game/sim/Simulation';
import { registerAllSystems } from '@/game/sim/systems';
import { generateWorld } from '@/game/sim/world/generate';
import { CHAT_INTENTS } from '@/game/ai/dialogue';
import { PLAYER_STATUS, chatRound, cleanTopic, explainOptions, thinkNow } from '@/game/ai/aiSystem';
import { aiDifficultyOf, perceive } from '@/game/ai/perception';
import { computeNeeds, needReason } from '@/game/ai/needs';
import { manageWars } from '@/game/ai/war';
import { commonEnemy, evaluateProposal } from '@/game/ai/negotiation';
import { findWar } from '@/game/sim/systems/territory';
import { generateOptions } from '@/game/ai/options';
import { PERSONALITY_IDS } from '@/game/ai/personalities';
import { targetFocus, targetTax } from '@/game/ai/policy';
import { addPact, relationTarget } from '@/game/sim/systems/diplomacy';
import { BALANCE } from '@/game/config/balance';
import { BUILDING_BLUEPRINTS } from '@/game/config/buildings';
import { aiCommands, adviceList } from '@/game/ai/aiSystem';
import { aiModeOf, manualOf } from '@/game/ai/mode';
import { agentsCommands } from '@/game/sim/systems/agents';
import { guildCommands } from '@/game/sim/systems/guild';
import { constructionCommands } from '@/game/sim/systems/construction';
import { economyCommands } from '@/game/sim/systems/economy';
import { populationCommands } from '@/game/sim/systems/population';
import { healthCommands } from '@/game/sim/systems/health';
import { professionsCommands } from '@/game/sim/systems/professions';
import { researchCommands } from '@/game/sim/systems/research';
import { territoryCommands } from '@/game/sim/systems/territory';
import { diplomacyCommands } from '@/game/sim/systems/diplomacy';

const DUMP = process.env.AI_DUMP;
const DAY = 1440;

function start({ seed = 4242, mapSize = 40, kingdomIds = ['K1', 'K2', 'K3'] } = {}) {
  clearListeners();
  const st = cloneDefaultState();
  st.kingdoms = Object.fromEntries(kingdomIds.map((id) => [id, createKingdomObject(id)]));
  st.relations = Object.fromEntries(Object.entries(st.relations).filter(([key]) => key.split('-').every((id) => st.kingdoms[id])));
  st.seed = seed;
  st.mapSize = mapSize;
  setGameState(st);
  const world = { grid: [], agents: [], monsters: [], drops: [] };
  generateWorld(world, { seed, mapSize, kingdomIds, difficulty: 'normal' });
  registerAllSystems();
  simulation.attachWorld(world);
  simulation.reset();
  return world;
}

const logsOf = (kId) => gameState.aiLogs.filter((l) => l.kingdomId === kId);

/** สำเนา state + โลก แบบเดียวกับการเซฟ/โหลด */
function snapshot(world) {
  return structuredClone({ gameState, world: { grid: world.grid, agents: world.agents, monsters: world.monsters, drops: world.drops } });
}
function restore(snap) {
  const copy = structuredClone(snap);
  setGameState(copy.gameState);
  const world = { ...copy.world };
  simulation.attachWorld(world);
  simulation.reset();
  return world;
}
function stateHash() {
  const k = Object.values(gameState.kingdoms).map((x) => [x.tax, x.rationKey, x.resources, x.lastAction, x.ai.nextThinkAt]);
  return JSON.stringify({ k, ai: gameState.aiLogs.map((l) => `${l.minutes}${l.kingdomId}${l.action}${l.thought}`), rel: gameState.relations, rng: gameState.rngState });
}

const RAW_COMMAND = /\b(build|setTax|setRation|research|assignProfession|recruitGuild|toggleHunt|exchangeCrystal|gift|trade|buyLand|conquer|claimLand|inviteImmigrant|holdFestival|healSick|setLaborFocus|aiThink|aiChat|upgradeBuilding|respondOffer|respondAdvice|market)\b|[A-Z]{2,}_[A-Z]{2,}|undefined|NaN/;

// จดทุกคำสั่งที่สำเร็จจริง (ไม่นับ dryRun) แล้วคืนของเดิมเมื่อจบ — ใช้ตรวจว่าใครสั่งอะไรด้วย source ไหน
const COMMAND_MAPS = [agentsCommands, guildCommands, constructionCommands, economyCommands, populationCommands, healthCommands, professionsCommands, researchCommands, territoryCommands, diplomacyCommands, aiCommands];
function recordCommands() {
  const log = [];
  for (const map of COMMAND_MAPS) {
    registerCommands(Object.fromEntries(Object.entries(map).map(([type, fn]) => [type, (ctx, params) => {
      const r = fn(ctx, params);
      if (!ctx.dryRun && r?.ok) log.push({ kingdomId: ctx.kingdomId, type, source: ctx.source, params });
      return r;
    }])));
  }
  return { log, restore: () => COMMAND_MAPS.forEach((map) => registerCommands(map)) };
}

describe('รอบคิดของ AI (ENGINE §9, QA ข้อ 3)', () => {
  beforeEach(() => start());

  it('onReset ตั้งรอบคิดแบบเว้นช่วงกัน และทุกเมืองคิดภายใน 1 วัน', () => {
    const at = Object.values(gameState.kingdoms).map((k) => k.ai.nextThinkAt);
    expect(new Set(at).size).toBe(at.length);
    for (const t of at) expect(t).toBeGreaterThan(gameState.minutes);
    simulation.runMinutes(DAY);
    for (const id of Object.keys(gameState.kingdoms)) expect(logsOf(id).length).toBeGreaterThan(0);
  });

  it('สร้างโลกใหม่แล้ว AI ยังคิดต่อ (ไม่ค้าง nextThinkAt ของโลกเก่า)', () => {
    simulation.runMinutes(3 * DAY);
    start({ seed: 99 });
    simulation.runMinutes(DAY);
    for (const id of Object.keys(gameState.kingdoms)) expect(logsOf(id).length).toBeGreaterThan(0);
  });

  it('โหลดเซฟเก่า (เวลาย้อนกลับ) แล้ว AI ยังคิดต่อ', () => {
    const world = simulation.world;
    simulation.runMinutes(DAY);
    const early = snapshot(world);
    simulation.runMinutes(4 * DAY);
    restore(early);
    const before = gameState.aiLogs.length;
    simulation.runMinutes(DAY);
    expect(gameState.aiLogs.length).toBeGreaterThan(before);
  });

  it('AI รับช่วงจากผู้เล่น (เจ้าของออฟไลน์) → สถานะไม่ค้าง "ผู้เล่นควบคุม" และคิดภายในชั่วโมงถัดไป', () => {
    const k = gameState.kingdoms.K2;
    k.ai.mode = 'off';
    simulation.runMinutes(DAY);
    expect(k.statusText).toBe(PLAYER_STATUS);
    const before = logsOf('K2').length;
    k.ai.mode = 'auto'; // server เปิดให้ตอนเจ้าของออฟไลน์
    simulation.runMinutes(61);
    expect(k.statusText).not.toBe(PLAYER_STATUS);
    expect(logsOf('K2').length).toBeGreaterThan(before);
  });

  it('เมืองที่ปิด AI ไม่คิดเอง', () => {
    gameState.kingdoms.K2.ai.mode = 'off';
    simulation.runMinutes(2 * DAY);
    expect(logsOf('K2')).toHaveLength(0);
    expect(gameState.kingdoms.K2.statusText).toContain('ผู้เล่น');
    expect(logsOf('K1').length).toBeGreaterThan(0);
  });
});

describe('นโยบาย (QA ข้อ 5: AI เขียนทับนโยบายของผู้เล่น)', () => {
  beforeEach(() => start());

  it('ผู้เล่นตั้งภาษี/ปันส่วนแล้ว AI ไม่แตะจนกว่าจะคืนสิทธิ์', () => {
    expect(executeCommand('K1', 'setTax', { rate: 0 }, { source: 'player' }).ok).toBe(true);
    expect(executeCommand('K1', 'setRation', { key: 'generous' }, { source: 'player' }).ok).toBe(true);
    expect(manualOf(gameState.kingdoms.K1)).toMatchObject({ tax: true, ration: true, labor: false, hunt: false }); // §19 แทน manualPolicy
    simulation.runMinutes(4 * DAY);
    expect(gameState.kingdoms.K1.tax).toBe(0);
    expect(gameState.kingdoms.K1.rationKey).toBe('generous');
    expect(logsOf('K1').length).toBeGreaterThan(0);
  });

  it('ไม่ตัดสินใจกลับไปกลับมา: ภาษี/ปันส่วน/แรงงาน ไม่ย้อนค่าเดิมในช่วง revertDays', () => {
    const series = {};
    on(EVENTS.AI_DECISION, ({ kingdomId }) => {
      const k = gameState.kingdoms[kingdomId];
      (series[kingdomId] ||= []).push({ m: gameState.minutes, tax: k.tax, ration: k.rationKey, focus: k.society?.laborFocus ?? 'balanced', hunt: k.huntMode });
    });
    simulation.runMinutes(12 * DAY);
    const revert = BALANCE.ai.policy.revertDays * DAY;
    for (const list of Object.values(series)) {
      const changesOf = (field) => {
        const changes = [];
        for (let i = 1; i < list.length; i++) if (list[i][field] !== list[i - 1][field]) changes.push({ m: list[i].m, from: list[i - 1][field], to: list[i][field] });
        return changes;
      };
      // ภาษี/ปันส่วน: ห้ามย้อนกลับไปค่าก่อนหน้าภายใน revertDays
      for (const field of ['tax', 'ration']) {
        const changes = changesOf(field);
        for (let i = 1; i < changes.length; i++) {
          const flip = changes[i].to === changes[i - 1].from && changes[i].m - changes[i - 1].m < revert;
          // ยกเว้นลดปันส่วนตอนอาหารวิกฤต (ความอยู่รอดสำคัญกว่า)
          if (field !== 'ration' || changes[i].to !== 'frugal') expect(flip, `${field} ${JSON.stringify(changes)}`).toBe(false);
        }
      }
      // โหมดล่ามอน: กันกลับไปกลับมาด้วยช่องห่างของเกณฑ์ (huntOn/huntOff) + ถือไว้อย่างน้อย huntHoldDays
      // (ปิดหลังภัยหมดจริงเกิน huntHoldDays ถือว่าถูกต้อง ไม่ใช่การกลับไปกลับมา)
      const hunt = changesOf('hunt');
      for (let i = 1; i < hunt.length; i++) {
        expect(hunt[i].m - hunt[i - 1].m, `hunt ${JSON.stringify(hunt)}`).toBeGreaterThanOrEqual(BALANCE.ai.policy.huntHoldDays * DAY - 60);
      }
      // จุดเน้นแรงงานต้องถือไว้อย่างน้อย focusHoldDays ก่อนเปลี่ยน
      let last = null;
      for (let i = 1; i < list.length; i++) {
        if (list[i].focus === list[i - 1].focus) continue;
        if (last !== null) expect(list[i].m - last).toBeGreaterThanOrEqual(BALANCE.ai.policy.focusHoldDays * DAY - 60);
        last = list[i].m;
      }
    }
  });

  it('อดอาหาร → เน้นแรงงานหาอาหารทันที แม้มีแผนเก็บของอย่างอื่นอยู่', () => {
    const k = gameState.kingdoms.K1;
    k.ai.memory.plan = { key: 'research:tools', label: 'x', lack: 'wood', since: gameState.minutes, until: gameState.minutes + DAY };
    k.resources.food = 0;
    k.rates.food = -10;
    thinkNow('K1');
    expect(k.society?.laborFocus).toBe('food');
  });
});

describe('ข้อความที่ผู้เล่นเห็น (ป้ายคำสั่งดิบ, QA ข้อ 19)', () => {
  it('lastAction / log / ความคิด เป็นภาษาไทย ไม่มีชื่อคำสั่งดิบ และไม่มี HTML', () => {
    start({ kingdomIds: ['K1', 'K2', 'K3', 'K4', 'K5'], mapSize: 48 });
    simulation.runMinutes(8 * DAY);
    expect(gameState.aiLogs.length).toBeGreaterThan(10);
    for (const l of gameState.aiLogs) {
      expect(l.action, l.action).not.toMatch(RAW_COMMAND);
      expect(l.thought, l.thought).not.toMatch(RAW_COMMAND);
      expect(l.action).not.toMatch(/[<>]/);
      expect(l.thought.length).toBeGreaterThan(5);
    }
    for (const k of Object.values(gameState.kingdoms)) expect(k.lastAction).not.toMatch(RAW_COMMAND);
    for (const c of gameState.aiChatLogs) expect(c.message).not.toMatch(/[<>]/);
  });

  it('ทุก intent ที่ AI ใช้มีอยู่ในบทพูด', () => {
    const used = ['thank', 'reject_trade', 'accept_trade', 'reject_land', 'accept_land', 'conquer_win', 'condemn', 'conquer_lose', 'defend_win',
      'propose_trade', 'propose_land', 'declare_war', 'gift', 'offer_help', 'peace', 'announce_build', 'announce_immigrant', 'announce_festival',
      'announce_heal', 'announce_land', 'announce_research', 'announce_training', 'complain_food', 'complain_crowded', 'complain_unrest',
      'winter_prep', 'monster_alert', 'threaten', 'warn', 'ally', 'celebrate', 'greet', 'smalltalk', 'market_buy', 'market_sell', 'complain_wages'];
    for (const intent of used) expect(CHAT_INTENTS, intent).toContain(intent);
  });

  it('ไม่ใช้ชาวเมืองคนเดียวกันฝึกสองอาชีพในรอบเดียว และการฝึกไม่สร้างอาคารแอบๆ', () => {
    start();
    simulation.runMinutes(10 * DAY);
    for (const l of gameState.aiLogs) {
      const names = [...l.action.matchAll(/ฝึก (\S+) เป็น/g)].map((m) => m[1]);
      expect(new Set(names).size, l.action).toBe(names.length);
    }
  });
});

describe('เล่นซ้ำได้ผลเดิม (determinism)', () => {
  it('seed เดิมได้การตัดสินใจเดิมทุกข้อ', () => {
    start({ seed: 7 });
    simulation.runMinutes(4 * DAY);
    const a = stateHash();
    start({ seed: 7 });
    simulation.runMinutes(4 * DAY);
    expect(stateHash()).toBe(a);
  });

  it('เซฟ/โหลดกลางทางแล้วการตัดสินใจไม่เพี้ยน', () => {
    const world = start({ seed: 11 });
    simulation.runMinutes(2 * DAY + 333);
    const snap = snapshot(world);
    simulation.runMinutes(2 * DAY);
    const straight = stateHash();
    restore(snap);
    simulation.runMinutes(2 * DAY);
    expect(stateHash()).toBe(straight);
  });
});

describe('บุคลิก', () => {
  it('มีบุคลิกครบ 5 แบบตามระบอบ', () => {
    expect([...PERSONALITY_IDS].sort()).toEqual(['empire', 'federation', 'merchant', 'monarchy', 'republic']);
    for (const id of PERSONALITY_IDS) expect(BALANCE.ai.personalities[id]).toBeTruthy();
  });

  function hostileNeighbors(personality) {
    const world = start({ kingdomIds: ['K1', 'K2'], mapSize: 32 });
    // ให้เขต K1 ยื่นไปติดเขต K2 และ K1 แข็งกว่ามาก
    const k2Tiles = world.grid.flat().filter((t) => t.owner === 'K2');
    const edge = k2Tiles.find((t) => !t.building && !t.reserved);
    for (const t of world.grid.flat()) {
      if (!t.owner && Math.abs(t.gx - edge.gx) + Math.abs(t.gy - edge.gy) <= 40 && t.terrain === 'grass') t.owner = 'K1';
    }
    for (let i = 0; i < 25; i++) world.agents.push({ ...world.agents.find((a) => a.kingdom === 'K1'), id: `agent_x${i}`, inGuild: true, age: 30 });
    gameState.kingdoms.K1.personality = personality;
    gameState.kingdoms.K1.resources.food = 200;
    gameState.relations['K1-K2'] = -60;
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    return { ctx, s, options: generateOptions(ctx, s, computeNeeds(ctx, s)) };
  }

  it('จักรวรรดิพิจารณาประกาศสงคราม (พร้อมคำขาดถ้าอีกฝ่ายมีทอง) ส่วนสหพันธรัฐไม่บุกก่อน (บุกเฉพาะตอบโต้/ยังแค้นอยู่)', () => {
    const empire = hostileNeighbors('empire');
    expect(empire.s.neighbors[0].touching).toBe(true);
    expect(empire.options.some((o) => o.type === 'declareWar')).toBe(true);
    gameState.kingdoms.K2.resources.gold = 300;
    gameState.kingdoms.K2.pop = 60;
    const ctx1 = simulation.context();
    const s1 = perceive(ctx1, 'K1');
    const war = generateOptions(ctx1, s1, computeNeeds(ctx1, s1)).find((o) => o.type === 'declareWar');
    expect(war.params.demand.gold).toBeGreaterThanOrEqual(BALANCE.diplomacy.war.demand.min);
    expect(war.variants.at(-1)).toEqual({ target: 'K2' }); // คำขาดใช้ไม่ได้ → ประกาศแบบไม่มีคำขาด
    // มีสัญญากันอยู่ → ไม่คิดบุก
    gameState.pacts = [{ id: 'pact_t', a: 'K1', b: 'K2', type: 'nonaggression', since: 0, until: gameState.minutes + 1440 }];
    const sp = perceive(ctx1, 'K1');
    expect(generateOptions(ctx1, sp, computeNeeds(ctx1, sp)).some((o) => o.type === 'declareWar')).toBe(false);
    const fed = hostileNeighbors('federation');
    expect(fed.options.some((o) => o.type === 'declareWar')).toBe(false);
    // ถูกบุกมาก่อน → สหพันธรัฐตอบโต้ได้
    gameState.kingdoms.K1.diplo.recent.unshift({ with: 'K2', actor: 'K2', delta: -35, reason: 'war', minutes: gameState.minutes });
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    expect(generateOptions(ctx, s, computeNeeds(ctx, s)).some((o) => o.type === 'declareWar')).toBe(true);
    // ลืมไปนานแล้วแต่ยังแค้นอยู่ (บัญชีแค้น §21) → ยังตอบโต้ได้
    gameState.kingdoms.K1.diplo.recent = [];
    gameState.kingdoms.K1.diplo.ledger = { K2: { grudge: BALANCE.diplomacy.ledger.revengeGrudge, gratitude: 0, wars: 1, tilesLost: 12, lastHostileAt: 0, lastKindAt: null } };
    const s2 = perceive(ctx, 'K1');
    expect(s2.neighbors[0].attackedUs).toBe(true);
    expect(generateOptions(ctx, s2, computeNeeds(ctx, s2)).some((o) => o.type === 'declareWar')).toBe(true);
  });

  it('เปลี่ยนบุคลิกกลางเกมมีผลทันที (ไม่ cache): ค่ากลางความสัมพันธ์, ความต้องการกองทัพ, ภาษีเป้าหมาย', () => {
    start({ kingdomIds: ['K1', 'K2'] });
    const ctx0 = simulation.context();
    const before = relationTarget(ctx0, 'K1', 'K2');
    const res = executeCommand('K1', 'configureKingdom', { personality: 'empire' }, { source: 'player' });
    expect(res.ok).toBe(true);
    const ctx = simulation.context();
    expect(relationTarget(ctx, 'K1', 'K2')).toBe(before + BALANCE.ai.personalities.empire.relationBias - BALANCE.ai.personalities.monarchy.relationBias);
    const s = perceive(ctx, 'K1');
    expect(s.personality.id).toBe('empire');
    expect(s.personality.aggression).toBe(BALANCE.ai.personalities.empire.aggression);
    expect(targetTax(ctx, s, computeNeeds(ctx, s))).toBeGreaterThanOrEqual(BALANCE.ai.personalities.empire.tax.min);
    executeCommand('K1', 'configureKingdom', { personality: 'federation' }, { source: 'player' });
    const s2 = perceive(simulation.context(), 'K1');
    expect(s2.personality.firstStrike).toBe(false);
  });

  it('ความแออัด: เมืองที่คนเกินเกณฑ์ของเศรษฐกิจอยากโตต่อน้อยลง แต่ยังสร้างบ้านให้คนไร้บ้าน', () => {
    start();
    const ctx = simulation.context();
    const from = BALANCE.economy.crowding.from;
    const base = { ...perceive(ctx, 'K1'), freeBeds: 6, homeless: 0, happiness: 70 };
    const small = computeNeeds(ctx, { ...base, pop: from });
    const crowded = computeNeeds(ctx, { ...base, pop: from + BALANCE.ai.shape.crowdingSoftRange });
    expect(small.growth).toBeGreaterThan(0);
    expect(crowded.growth).toBe(0);
    const homeless = computeNeeds(ctx, { ...base, pop: from + 30, freeBeds: 0, homeless: 4 });
    expect(homeless.housing).toBeGreaterThan(0.5);
    // ยังโตต่อได้ในช่วงกลาง (เป้าเมือง AI 70–110 คน) แต่ความไม่สงบสูงหน่วงการโต
    const mid = computeNeeds(ctx, { ...base, pop: 70, unrest: 5 });
    expect(mid.growth).toBeGreaterThan(0);
    const unruly = computeNeeds(ctx, { ...base, pop: 70, unrest: BALANCE.ai.shape.growthUnrestFrom + BALANCE.ai.shape.growthUnrestRange });
    expect(unruly.growth).toBe(0);
  });

  it('แหล่งทรัพยากรที่เดินถึงจริง: ไม่มีแร่ทอง → ไม่เน้นงานทอง | ปลาน้อย → ชาวประมงคุ้มน้อยลง', () => {
    const world = start();
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    expect(s.sources.wood.nodes).toBeGreaterThan(0);
    // ลบแร่ทองทั้งแผนที่ → สำรวจแล้วไม่มี และนโยบายไม่เลือกเน้นทองแม้ทองขาดหนัก
    for (const col of world.grid) for (const t of col) if (t.object?.type === 'gold_ore') t.object = null;
    const noGold = perceive(ctx, 'K1');
    expect(noGold.sources.gold.nodes).toBe(0);
    const goldHungry = { food: 0, wood: 0, stone: 0, gold: 1, herbs: 0 };
    expect(targetFocus(ctx, noGold, goldHungry, 'balanced', null)).not.toBe('gold');
    expect(targetFocus(ctx, noGold, goldHungry, 'gold', null)).not.toBe('gold'); // เน้นทองค้างอยู่ → ถอยออก
    // มีแร่ทองติดศาลากลาง → เน้นทองได้
    const hall = world.grid.flat().find((t) => t.building?.type === 'townhall' && t.building.kingdom === 'K1');
    const near = world.grid.flat().filter((t) => t.terrain === 'grass' && !t.building && !t.reserved && Math.abs(t.gx - hall.gx) + Math.abs(t.gy - hall.gy) <= 6).slice(0, 2); // 2 ก้อนแบบที่ตัวสร้างแผนที่รับประกัน
    for (const t of near) t.object = { type: 'gold_ore', amount: 24, maxAmount: 24 };
    const withGold = perceive(ctx, 'K1');
    expect(withGold.sources.gold.amount).toBeGreaterThanOrEqual(BALANCE.ai.sources.minAmount);
    expect(targetFocus(ctx, withGold, goldHungry, 'balanced', null)).toBe('gold');
    // ชาวประมง: จุดตกปลาน้อย → คะแนนส่วนอาหารต่ำกว่าเมืองปลาเยอะ
    const villagers = Array.from({ length: 8 }, (_, i) => ({ id: `agent_f${i}`, name: `คน ${i}` }));
    const base = { ...s, villagers, activeBuildings: { ...s.activeBuildings, school: 1, fishing_dock: 1 } };
    const fisher = (spots) => generateOptions(ctx, { ...base, sources: { ...s.sources, fishSpots: { nodes: spots, amount: 0 } } }, computeNeeds(ctx, base)).find((o) => o.key === 'assignProfession:fisherman');
    expect(fisher(1).contrib.food).toBeLessThan(fisher(30).contrib.food);
  });

  it('วัตถุชนิดใหม่ของแผนที่ 7 เขต (§20) นับเป็นแหล่งทรัพยากร: กระบองเพชร/ปาล์ม = ไม้, ผลึกเกลือ = หิน', () => {
    const world = start();
    const ctx = simulation.context();
    const hall = world.grid.flat().find((t) => t.building?.type === 'townhall' && t.building.kingdom === 'K1');
    for (const col of world.grid) for (const t of col) if (t.object && t.terrain !== 'water') t.object = null;
    expect(perceive(ctx, 'K1').sources.wood.nodes).toBe(0);
    const near = world.grid.flat().filter((t) => t.terrain === 'grass' && !t.building && !t.reserved && Math.abs(t.gx - hall.gx) + Math.abs(t.gy - hall.gy) <= 6);
    const types = ['cactus', 'date_palm', 'acacia', 'olive', 'salt_crystal'];
    types.forEach((type, i) => { near[i].object = { type, amount: 20, maxAmount: 20 }; });
    const s = perceive(ctx, 'K1');
    expect(s.sources.wood).toEqual({ nodes: 4, amount: 80 });
    expect(s.sources.stone).toEqual({ nodes: 1, amount: 20 });
  });

  it('ค่าจ้างมืออาชีพค้างจ่าย → ไม่ฝึกอาชีพเพิ่ม และถือว่าทองขาด', () => {
    start();
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const villagers = Array.from({ length: 8 }, (_, i) => ({ id: `agent_w${i}`, name: `คน ${i}` }));
    const base = { ...s, villagers, activeBuildings: { ...s.activeBuildings, school: 1, townhall: 1 } };
    const paid = { ...base, wages: { due: 4, ratio: 1, unpaidDays: 0 } };
    const unpaid = { ...base, wages: { due: 4, ratio: 0.5, unpaidDays: 1 } };
    expect(generateOptions(ctx, paid, computeNeeds(ctx, paid)).some((o) => o.type === 'assignProfession')).toBe(true);
    expect(generateOptions(ctx, unpaid, computeNeeds(ctx, unpaid)).some((o) => o.type === 'assignProfession')).toBe(false);
    expect(computeNeeds(ctx, unpaid).gold).toBeGreaterThanOrEqual(BALANCE.ai.shape.unpaidWagesGoldNeed);
  });

  it('เมืองใหญ่สร้างตำรวจ/โรงพยาบาลได้มากขึ้น และทองล้นคลังลดภาษีเป้าหมาย', () => {
    start();
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const policeOpt = (pop, have) => generateOptions(ctx, { ...s, pop, buildings: { ...s.buildings, police_station: have } }, computeNeeds(ctx, s)).some((o) => o.key === 'build:police_station');
    expect(policeOpt(20, 2)).toBe(false); // เมืองเล็ก 2 หลังพอแล้ว
    expect(policeOpt(80, 2)).toBe(true); // เมืองใหญ่ยังสร้างเพิ่มได้
    const needs = computeNeeds(ctx, s);
    const poor = targetTax(ctx, { ...s, fill: { ...s.fill, gold: 0.3 } }, needs);
    const rich = targetTax(ctx, { ...s, fill: { ...s.fill, gold: 0.95 } }, needs);
    expect(rich).toBeLessThan(poor);
    // ลดแบบไล่ระดับ: คลังเต็มลดมากกว่าเพิ่งเกินเกณฑ์ (จักรวรรดิภาษีฐานสูงเห็นชัด)
    const emp = { ...s, personality: { ...s.personality, tax: BALANCE.ai.personalities.empire.tax } };
    const justRich = targetTax(ctx, { ...emp, fill: { ...s.fill, gold: BALANCE.ai.policy.richGoldFill } }, needs);
    const full = targetTax(ctx, { ...emp, fill: { ...s.fill, gold: 1 } }, needs);
    expect(full).toBeLessThan(justRich);
    expect(full).toBeGreaterThanOrEqual(BALANCE.ai.personalities.empire.tax.min);
  });

  it('ลัทธิทหาร: จักรวรรดิสะสมกองทัพจนชนะเป้าหมายได้ชัด บุคลิกอื่นไม่สะสม | ยังไม่ติดชายแดนใคร → ขยายเขตเข้าหา', async () => {
    const { pickClaimTiles } = await import('@/game/sim/systems/territory');
    const { getPersonality } = await import('@/game/ai/personalities');
    start({ kingdomIds: ['K1', 'K2'] });
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const rival = (winChance) => ({ ...s.neighbors[0], touching: true, relation: 0, sellableBorder: 5, strength: 100, outlook: { winChance } });
    const snap = (pers, pop, winChance) => ({ ...s, pop, strength: 100, personality: getPersonality(ctx, pers), neighbors: [rival(winChance)] });
    const even = computeNeeds(ctx, snap('empire', 60, 0.24)); // กำลังเท่ากัน (โบนัสตั้งรับทำให้โอกาสชนะต่ำ)
    const monarchy = computeNeeds(ctx, snap('monarchy', 60, 0.24));
    expect(even.military).toBeGreaterThan(0.9);
    expect(monarchy.military).toBeLessThan(0.3);
    expect(computeNeeds(ctx, snap('empire', 60, 0.8)).military).toBeLessThan(even.military / 2); // ได้เปรียบแล้ว เหลือแค่ความก้าวร้าวปกติ
    expect(computeNeeds(ctx, snap('empire', 15, 0.24)).military).toBeLessThan(even.military); // เมืองยังเล็ก โตก่อน
    // จักรวรรดิที่ตั้งตัวแล้วสร้างกิลด์ได้มากกว่า 1 หลัง (บุคลิกอื่นหลังเดียวพอ)
    const guildOpt = (pers) => generateOptions(ctx, { ...snap(pers, 60, 0.24), buildings: { ...s.buildings, guild_hall: 1 } }, even).some((o) => o.key === 'build:guild_hall');
    expect(guildOpt('empire')).toBe(true);
    expect(guildOpt('monarchy')).toBe(false);
    // ยังไม่ติดชายแดนใคร: จักรวรรดิผนวกที่ว่างเข้าหาเพื่อนบ้านที่ไม่สนิท บุคลิกอื่นไม่ทำ (เพื่อนสนิทไม่ใช่เป้าหมาย)
    expect(s.neighbors[0].touching).toBe(false);
    const apart = (pers, relation) => generateOptions(ctx, { ...s, pop: 40, personality: getPersonality(ctx, pers), neighbors: s.neighbors.map((nb) => ({ ...nb, relation })) }, computeNeeds(ctx, s)).find((o) => o.params?.toward);
    expect(apart('empire', 0)?.params.toward).toBe('K2');
    expect(apart('empire', BALANCE.ai.contrib.opportunistRelation)).toBeUndefined();
    expect(apart('monarchy', 0)).toBeUndefined();
    // ช่องที่ผนวกแบบ toward อยู่ใกล้ศาลากลางเป้าหมายกว่าแบบปกติ
    const hall2 = simulation.world.grid.flat().find((t) => t.building?.type === 'townhall' && t.building.kingdom === 'K2');
    const avgDist = (tiles) => tiles.reduce((sum, t) => sum + Math.abs(t.gx - hall2.gx) + Math.abs(t.gy - hall2.gy), 0) / tiles.length;
    const n = BALANCE.diplomacy.claim.tilesPerClaim;
    const toward = pickClaimTiles(ctx, 'K1', n, { toward: 'K2' });
    expect(avgDist(toward)).toBeLessThan(avgDist(pickClaimTiles(ctx, 'K1', n)));
    // เป็นแถบกว้าง ไม่ใช่เส้นบาง: ช่องที่ได้กระจายข้างเส้นแนวอย่างน้อย 3 แถว
    const hall1 = simulation.world.grid.flat().find((t) => t.building?.type === 'townhall' && t.building.kingdom === 'K1');
    const vx = hall2.gx - hall1.gx;
    const vy = hall2.gy - hall1.gy;
    const side = toward.map((t) => Math.round(((t.gx - hall1.gx) * vy - (t.gy - hall1.gy) * vx) / Math.hypot(vx, vy)));
    expect(new Set(side).size).toBeGreaterThanOrEqual(3);
    // คำสั่งจริงรับ params.toward
    gameState.kingdoms.K1.resources.gold = 200;
    gameState.kingdoms.K1.resources.wood = 200;
    expect(executeCommand('K1', 'claimLand', { toward: 'K2' }, { source: 'ai' }).ok).toBe(true);
  });

  it('เมืองเล็กต้นเกม: เตียงเต็มสำคัญกว่าโรงเรียน และเตียงว่างค้าง (ความสุขต่ำกว่าเกณฑ์เกิด) → อยากเชิญคน', () => {
    start();
    // อาหารพอกิน (ความต้องการอาหารอ่านจากคลังจริง — ต้นเกมคน 7 อาหาร 40 ≈ 6 วัน จะกดเรื่องบ้านจนเทสต์นี้ไม่ได้วัดเรื่องเตียง)
    gameState.kingdoms.K1.resources.food = 160;
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const adults = 7;
    const villagers = Array.from({ length: adults }, (_, i) => ({ id: `agent_y${i}`, name: `คน ${i}` }));
    const base = { ...s, pop: 8, adults, children: 1, villagers, professionals: {}, sick: 0, happiness: 60, unrest: 0, freeBeds: 0, homeless: 0 };
    const full = computeNeeds(ctx, base);
    expect(full.housing).toBeGreaterThan(full.education);
    // เมืองใหญ่เตียงเต็ม → ความต้องการบ้านไม่ถูกเร่งแบบเมืองเล็ก
    const big = computeNeeds(ctx, { ...base, pop: BALANCE.ai.shape.smallTownPop, adults: 25 });
    expect(big.housing).toBeLessThan(full.housing);
    // เหลือเตียงว่าง 1 เตียง: ความสุขพอให้คนเกิดเอง → ไม่ต้องรีบ | ต่ำกว่าเกณฑ์ → อยากเชิญคนอย่างน้อย stalledGrowth
    const birthHappy = BALANCE.society.births.minHappiness;
    const happy = computeNeeds(ctx, { ...base, pop: 11, freeBeds: 1, happiness: birthHappy + 5 });
    const stalled = computeNeeds(ctx, { ...base, pop: 11, freeBeds: 1, happiness: birthHappy - 2 });
    expect(stalled.growth).toBeGreaterThan(happy.growth);
    expect(stalled.growth).toBeGreaterThanOrEqual(BALANCE.ai.shape.stalledGrowth * (1 - stalled.food) - 1e-9);
  });

  it('จักรวรรดิตั้งภาษีสูงกว่าสาธารณรัฐ', () => {
    start({ kingdomIds: ['K1', 'K2'] });
    gameState.kingdoms.K1.personality = 'empire';
    gameState.kingdoms.K2.personality = 'republic';
    simulation.runMinutes(3 * DAY);
    expect(gameState.kingdoms.K1.tax).toBeGreaterThan(gameState.kingdoms.K2.tax);
  });

  it('explainOptions อ่านอย่างเดียว ไม่สุ่ม ไม่แก้ state', () => {
    start();
    const before = JSON.stringify(gameState);
    const e = explainOptions('K1');
    expect(e.options.length).toBeGreaterThan(0);
    expect(JSON.stringify(gameState)).toBe(before);
  });
});

describe('คำสั่ง aiThink / aiChat (มัลติเพลเยอร์)', () => {
  beforeEach(() => start());

  it('aiThink: คิดทันที มี cooldown ต่อผู้เล่น และไม่ทำงานถ้าปิด AI', () => {
    const r1 = executeCommand('K1', 'aiThink', {}, { source: 'player' });
    expect(r1.ok).toBe(true);
    expect(logsOf('K1').length).toBe(1);
    const r2 = executeCommand('K1', 'aiThink', {}, { source: 'player' });
    expect(r2.ok).toBe(false);
    gameState.kingdoms.K2.ai.mode = 'off';
    expect(executeCommand('K2', 'aiThink', {}, { source: 'player' }).ok).toBe(false);
  });

  it('aiChat: ทุกเมืองที่เปิด AI พูด หัวข้อถูกตัดไม่เกิน 200 ตัวอักษร มี cooldown', () => {
    gameState.kingdoms.K1.ai.mode = 'off'; // ผู้เล่นคุม K1 แล้วโยนหัวข้อ
    const before = gameState.aiChatLogs.length;
    const res = executeCommand('K1', 'aiChat', { topic: 'ค้าขาย'.repeat(100) }, { source: 'player' });
    expect(res.ok).toBe(true);
    const added = gameState.aiChatLogs.slice(0, gameState.aiChatLogs.length - before);
    expect(added.map((c) => c.kingdomId).sort()).toEqual(['K2', 'K3']);
    expect(executeCommand('K1', 'aiChat', {}, { source: 'player' }).ok).toBe(false);
    expect([...cleanTopic(simulation.context(), 'ก'.repeat(500))].length).toBe(BALANCE.ai.commands.topicMaxLength);
    expect(cleanTopic(simulation.context(), 'a\u0000b\nc')).toBe('a b c');
  });

  it('chatRound ตอบข้อความของเมืองอื่น (replyTo)', () => {
    chatRound();
    chatRound();
    expect(gameState.aiChatLogs.some((c) => c.replyTo)).toBe(true);
  });
});

describe('แชทผู้เล่น (คำสั่ง say — ENGINE §17)', () => {
  beforeEach(() => {
    start();
    gameState.kingdoms.K1.ai.mode = 'off'; // ผู้เล่นคุม K1
    gameState.kingdoms.K1.owner = { name: 'ผู้เล่นทดสอบ' };
  });
  const P = BALANCE.ai.playerChat;
  const say = (params) => executeCommand('K1', 'say', params, { source: 'player' });

  it('ลงแชทพร้อม fromPlayer/author/to | ตัดอักขระควบคุมและความยาว | ตรวจผู้รับ | dryRun ไม่แก้ state', () => {
    const before = JSON.stringify({ c: gameState.aiChatLogs, k: gameState.kingdoms, rng: simulation.rng.getState() });
    expect(canExecute('K1', 'say', { text: 'สวัสดี', to: 'K2' }).ok).toBe(true);
    expect(JSON.stringify({ c: gameState.aiChatLogs, k: gameState.kingdoms, rng: simulation.rng.getState() })).toBe(before);
    expect(say({ text: '   ' }).reason).toMatch(/พิมพ์ข้อความ/);
    expect(say({ text: 'hi', to: 'K9' }).ok).toBe(false);
    expect(say({ text: 'hi', to: 'K1' }).ok).toBe(false);
    const res = say({ text: `สวัสดี\u0000‮${'ก'.repeat(300)}`, to: 'K2' });
    expect(res.ok).toBe(true);
    const entry = gameState.aiChatLogs[0];
    expect(entry).toMatchObject({ kingdomId: 'K1', intent: 'player', fromPlayer: true, author: 'ผู้เล่นทดสอบ', to: 'K2' });
    expect([...entry.message].length).toBe(P.maxLength);
    expect(entry.message).not.toMatch(/[\u0000‮]/);
    // cooldown ต่ออาณาจักร
    expect(say({ text: 'อีกครั้ง' }).reason).toMatch(/ถี่เกินไป/);
    gameState.minutes += P.cooldownMinutes;
    expect(say({ text: 'อีกครั้ง' }).ok).toBe(true);
    expect(gameState.aiChatLogs[0].to).toBeUndefined(); // ไม่ระบุผู้รับ = พูดกับทุกอาณาจักร
  });

  it('เมือง AI ที่ถูกพูดด้วยตอบภายในชั่วโมงถัดไป (replyTo) | ไม่ระบุใคร → เมือง AI ที่สนิทที่สุดตอบ | เมืองผู้เล่นไม่ตอบเอง', () => {
    const k2 = gameState.kingdoms.K2.name;
    const asked = say({ text: `${k2} เป็นไงบ้าง`, to: 'K2' });
    expect(asked.data.responder).toBe('K2');
    simulation.runMinutes(60);
    const reply = gameState.aiChatLogs.find((c) => c.replyTo === asked.data.chatId);
    expect(reply?.kingdomId).toBe('K2');
    expect(reply.to).toBe('K1');
    gameState.minutes += P.cooldownMinutes;
    gameState.relations['K1-K3'] = 90;
    expect(say({ text: 'สวัสดีทุกคน' }).data.responder).toBe('K3');
    gameState.kingdoms.K2.ai.mode = 'off';
    gameState.minutes += P.cooldownMinutes;
    expect(say({ text: 'hi', to: 'K2' }).data.responder).toBeNull();
  });

  it('คำพูดมีผลต่อความสัมพันธ์เล็กน้อย นับได้ครั้งเดียวต่อคู่ต่อช่วง (กันปั่น) และผลเดิมทุกครั้ง', () => {
    const k2 = gameState.kingdoms.K2.name;
    const before = gameState.relations['K1-K2'];
    const res = say({ text: `${k2} โง่มาก` });
    expect(res.data.intent).toBe('insult');
    expect(res.data.target).toBe('K2'); // ถูกเอ่ยชื่อ
    expect(gameState.relations['K1-K2']).toBe(before + P.relation.insult);
    gameState.minutes += P.cooldownMinutes;
    say({ text: `${k2} โง่มาก` });
    expect(gameState.relations['K1-K2']).toBe(before + P.relation.insult); // ยังอยู่ในช่วงกันปั่น
    expect(Math.abs(P.relation.threaten)).toBeLessThanOrEqual(5); // ผลเล็ก
  });
});

describe('AI กับคิวข้อเสนอ (ENGINE §17)', () => {
  it('มีข้อเสนอของเราค้างในคิวของเมืองผู้เล่น → ไม่ยื่นซ้ำ | ยื่นข้อเสนอที่สภาเมืองมองว่าคุ้ม', () => {
    start({ kingdomIds: ['K1', 'K2'] });
    const ctx = simulation.context();
    gameState.kingdoms.K2.ai.mode = 'off';
    const s = perceive(ctx, 'K1');
    const nb = { ...s.neighbors[0], aiEnabled: false, surplus: { ...s.neighbors[0].surplus, stone: 60 } };
    const base = { ...s, neighbors: [nb], surplus: { ...s.surplus, wood: 80 }, res: { ...s.res, wood: 200 } };
    const needs = { ...computeNeeds(ctx, base), stone: 0.9, wood: 0 };
    const trade = generateOptions(ctx, base, needs).find((o) => o.key === 'trade:K2');
    expect(trade).toBeDefined();
    expect(trade.variants).toHaveLength(1);
    gameState.kingdoms.K2.diplo.inbox = [{ id: 'offer_1', type: 'trade', from: 'K1', terms: trade.params, createdAt: 0, expiresAt: 720 }];
    const s2 = perceive(ctx, 'K1');
    expect(s2.neighbors[0].pendingTrade).toBe(true);
    const pending = { ...base, neighbors: [{ ...nb, pendingTrade: true }] };
    expect(generateOptions(ctx, pending, needs).some((o) => o.key === 'trade:K2')).toBe(false);
  });
});

// บ้านอัปเกรดได้ในที่เดิม (ENGINE §18) — รันเมื่อ blueprint house มีหลายระดับแล้ว
describe.runIf(Array.isArray(BUILDING_BLUEPRINTS.house?.levels) && BUILDING_BLUEPRINTS.house.levels.length > 1)('อัปเกรดบ้าน (AI)', () => {
  /** สร้างบ้าน n หลังให้ K1 ด้วยคำสั่งจริง แล้วตั้งระดับตามที่ขอ */
  function withHouses(levels) {
    const world = start();
    const k = gameState.kingdoms.K1;
    for (const level of levels) {
      Object.assign(k.resources, { wood: 400, stone: 400, gold: 400 });
      const res = executeCommand('K1', 'build', { buildingType: 'house' }, { source: 'ai' });
      expect(res.ok).toBe(true);
      const b = world.grid.flat().find((t) => t.building?.id === res.data.buildingId).building;
      b.level = level;
      delete b.underConstruction;
      if (typeof b.progress === 'number') b.progress = 1;
    }
    world.buildingsVersion = (world.buildingsVersion || 0) + 1;
    return world;
  }
  const upgradeOf = (s, needs) => generateOptions(simulation.context(), s, needs).find((o) => o.key === 'upgrade:house');

  it('เลือกบ้านระดับต่ำสุดก่อน ป้าย "อัปเกรดบ้านเป็นระดับ N" และ explainOptions เห็นทางเลือกนี้', () => {
    withHouses([2, 1, 3]);
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const opt = upgradeOf(s, computeNeeds(ctx, s));
    expect(opt).toBeDefined();
    expect(opt.label).toBe('อัปเกรดบ้านเป็นระดับ 2');
    expect(s.houses.find((h) => h.id === opt.params.buildingId).level).toBe(1);
    expect(canExecute('K1', 'upgradeBuilding', opt.params)).toMatchObject({ ok: true });
    expect(explainOptions('K1', 100).options.some((o) => o.key === 'upgrade:house')).toBe(true);
  });

  it('ที่ว่างน้อย → อัปเกรดคุ้มกว่าสร้างใหม่ | ทองเหลือ → มีคะแนนพื้นฐาน (ทางใช้ทอง)', () => {
    withHouses([1]);
    const ctx = simulation.context();
    const s = perceive(ctx, 'K1');
    const crowded = { ...computeNeeds(ctx, s), housing: 0.6, land: 0.9 };
    const options = generateOptions(ctx, s, crowded);
    const mem = { recent: [], cooldowns: {}, policy: {} };
    const score = (key) => {
      const o = options.find((x) => x.key === key);
      return Object.entries(o.contrib).reduce((u, [n, c]) => u + (crowded[n] ?? 0) * c, o.base ?? 0);
    };
    expect(score('upgrade:house')).toBeGreaterThan(score('build:house'));
    expect(mem).toBeDefined();
    const poor = upgradeOf({ ...s, freeBeds: 0, fill: { ...s.fill, gold: 0.2 } }, crowded);
    const rich = upgradeOf({ ...s, freeBeds: 0, fill: { ...s.fill, gold: 1 } }, crowded);
    expect(poor.base).toBe(0);
    expect(rich.base).toBeCloseTo(BALANCE.ai.contrib.upgradeRichBase);
    // เตียงว่างเหลือเฟือ → ไม่อัปเกรดเพื่อใช้ทอง/ประหยัดที่ดิน (กันเตียงล้นจนคนเกิดเกินเมือง)
    const spare = upgradeOf({ ...s, freeBeds: 60, fill: { ...s.fill, gold: 1 } }, crowded);
    expect(spare.base).toBe(0);
    expect(spare.contrib.land ?? 0).toBe(0);
  });

  it('AI อัปเกรดจริงได้ บันทึก AI เป็นภาษาไทยไม่มีชื่อคำสั่งดิบ', () => {
    const world = withHouses([1, 1]);
    const k = gameState.kingdoms.K1;
    world.monsters = [];
    Object.assign(k.resources, { food: 150, wood: 80, stone: 80, gold: 80 });
    // เตียงเต็ม (เมืองอยากโต) และที่ว่างหมด (สร้างบ้านใหม่ไม่ได้) → ทางที่เพิ่มเตียงได้คืออัปเกรด
    const ctx0 = simulation.context();
    const template = world.agents.find((a) => a.kingdom === 'K1');
    let n = 0;
    while (perceive(ctx0, 'K1').freeBeds > 0) world.agents.push({ ...template, id: `agent_up${n++}`, age: 30, isSick: false });
    for (const t of world.grid.flat()) if (t.owner === 'K1' && !t.building && !t.reserved) t.reserved = 'plaza';
    for (let i = 0; i < 3; i++) thinkNow('K1');
    const levels = world.grid.flat().filter((t) => t.building?.type === 'house' && t.building.kingdom === 'K1').map((t) => t.building.level ?? 1);
    expect(Math.max(...levels)).toBeGreaterThan(1);
    for (const l of logsOf('K1')) expect(l.action).not.toMatch(RAW_COMMAND);
  });
});

describe('ตลาดกลาง (AI)', () => {
  // ถ้ายังไม่มีคำสั่ง market จริงของผู้ช้วย5 ใช้ตัวจำลองราคาคงที่ (ซื้อ 2 ทอง/หน่วย ขายได้ครึ่ง) — มีของจริงแล้วจะใช้ของจริงเอง
  function ensureMarket() {
    if (listCommands().includes('market')) return;
    registerCommands({
      market: (ctx, p) => {
        const price = { food: 2, wood: 1.5, stone: 2, herbs: 3 }[p.resource];
        const amount = Math.floor(Number(p.amount));
        if (!price || !(amount >= 1) || !['buy', 'sell'].includes(p.side)) return { ok: false, reason: 'ข้อเสนอไม่ถูกต้อง' };
        const k = ctx.kingdom;
        const gold = Math.ceil(amount * price * (p.side === 'buy' ? 1 : 0.5));
        if (p.side === 'buy' && k.resources.gold < gold) return { ok: false, reason: 'ทองไม่พอ' };
        if (p.side === 'sell' && k.resources[p.resource] < amount) return { ok: false, reason: 'ของไม่พอ' };
        if (ctx.dryRun) return { ok: true, data: { gold } };
        if (p.side === 'buy') { k.resources.gold -= gold; k.resources[p.resource] += amount; } else { k.resources[p.resource] -= amount; k.resources.gold += gold; }
        return { ok: true, message: `[${k.name}] ${p.side === 'buy' ? 'ซื้อ' : 'ขาย'} ${amount}`, data: { gold } };
      },
    });
  }

  function hungry(kId = 'K1') {
    const k = gameState.kingdoms[kId];
    Object.assign(k.resources, { food: 2, wood: 0, stone: 0, gold: 240 });
    k.rates.food = -10;
    for (const [id, o] of Object.entries(gameState.kingdoms)) if (id !== kId) o.resources.food = 0; // เพื่อนบ้านไม่มีอาหารเหลือให้ค้า
    return k;
  }

  beforeEach(() => {
    start();
    ensureMarket();
  });

  it('อาหารใกล้หมด + มีทอง → AI ซื้ออาหารจากตลาด', () => {
    const k = hungry();
    thinkNow('K1');
    expect(gameState.aiLogs[0].action).toMatch(/ซื้ออาหาร \d+ หน่วยจากตลาด/);
    expect(k.resources.food).toBeGreaterThan(2);
    expect(k.ai.memory.market.buy.food).toBe(gameState.minutes);
  });

  it('ของใกล้ล้นคลัง → มีทางเลือกขายให้ตลาด (และไม่ขายของที่ตัวเองยังขาด)', () => {
    const k = gameState.kingdoms.K1;
    const cap = perceive(simulation.context(), 'K1').cap;
    Object.assign(k.resources, { food: Math.floor(cap.food * 0.97), wood: 0, stone: Math.floor(cap.stone * 0.97), gold: 50 });
    k.rates.food = 5;
    const opts = explainOptions('K1', 80).options;
    const sellFood = opts.find((o) => o.key === 'market:sell:food');
    expect(sellFood.label).toMatch(/ขายอาหาร \d+ หน่วยให้ตลาด/);
    expect(sellFood.utility).toBeGreaterThan(BALANCE.ai.think.minUtility);
    expect(opts.find((o) => o.key === 'market:sell:wood')).toBeUndefined(); // ไม้หมดคลัง ไม่ขาย
  });

  it('ไม่ปั๊มซื้อ-ขายวน: เพิ่งขายอาหารไป แม้อาหารหมดก็ไม่ซื้อคืนภายใน noFlipDays (และกลับกัน)', () => {
    const k = hungry();
    k.ai.memory.market = { buy: {}, sell: { food: gameState.minutes } }; // เพิ่งขายอาหารไป
    thinkNow('K1');
    expect(gameState.aiLogs[0].action).not.toMatch(/ซื้ออาหาร/);
    gameState.minutes += BALANCE.ai.market.noFlipDays * DAY;
    thinkNow('K1');
    expect(gameState.aiLogs[0].action).toMatch(/ซื้ออาหาร/);
    // เพิ่งซื้ออาหาร → ต่อให้คลังล้นก็ยังไม่ขายอาหารทิ้งภายใน noFlipDays
    const cap = perceive(simulation.context(), 'K1').cap.food;
    k.resources.food = Math.floor(cap * 0.97);
    k.rates.food = 5;
    expect(explainOptions('K1', 80).options.find((o) => o.key === 'market:sell:food')).toBeUndefined();
  });

  it('นครรัฐการค้าให้คะแนนตลาดสูงกว่าราชาธิปไตย และ explainOptions แสดงทางเลือกตลาด', () => {
    hungry();
    gameState.kingdoms.K1.personality = 'monarchy';
    const mon = explainOptions('K1', 40).options.find((o) => o.key === 'market:buy:food');
    gameState.kingdoms.K1.personality = 'merchant';
    const mer = explainOptions('K1', 40).options.find((o) => o.key === 'market:buy:food');
    expect(mon.label).toMatch(/ซื้ออาหาร/);
    expect(mer.utility).toBeGreaterThan(mon.utility);
  });

  it('ทางใช้ทอง: ทองเหลือ + แผนสร้างที่รอหิน → ซื้อหินเท่าที่ขาด (ไม่มีแผน/ทองไม่เหลือ = ไม่ซื้อ)', () => {
    const k = gameState.kingdoms.K1;
    const cap = perceive(simulation.context(), 'K1').cap;
    Object.assign(k.resources, { food: 200, wood: 100, stone: 0, gold: Math.floor(cap.gold * 0.8) });
    k.rates.food = 5;
    const plan = { key: 'build:stone_house', label: 'สร้างบ้านหิน', cost: { wood: 20, stone: 30, gold: 5 }, building: 'stone_house', utility: 0.8, since: gameState.minutes, until: gameState.minutes + DAY };
    k.ai.memory.plan = { ...plan };
    const opt = explainOptions('K1', 80).options.find((o) => o.key === 'market:buy:stone');
    expect(opt.label).toMatch(/^ซื้อหิน \d+ หน่วยจากตลาดเพื่อสร้างบ้านหิน$/);
    expect(opt.utility).toBeGreaterThanOrEqual(BALANCE.ai.market.materialBase);
    expect(explainOptions('K1', 80).options.find((o) => o.key === 'market:buy:wood')).toBeUndefined(); // ไม้พอแล้ว
    // ไม่มีแผน → ไม่ซื้อ
    k.ai.memory.plan = null;
    expect(explainOptions('K1', 80).options.find((o) => o.key === 'market:buy:stone')).toBeUndefined();
    // ทองไม่เหลือ → ไม่ซื้อ
    k.ai.memory.plan = { ...plan };
    k.resources.gold = Math.floor(cap.gold * 0.3);
    expect(explainOptions('K1', 80).options.find((o) => o.key === 'market:buy:stone')).toBeUndefined();
  });

  it('ถ้าเพื่อนบ้านยอมค้า การค้าได้คะแนนสูงกว่าซื้อจากตลาด', () => {
    const k = hungry();
    k.resources.wood = 200; // มีไม้เหลือไปแลก
    const k2 = gameState.kingdoms.K2;
    Object.assign(k2.resources, { food: 200, wood: 0 });
    const opts = explainOptions('K1', 60).options;
    const trade = opts.find((o) => o.key === 'trade:K2');
    const market = opts.find((o) => o.key === 'market:buy:food');
    expect(trade).toBeTruthy();
    expect(trade.utility).toBeGreaterThan(market.utility);
  });
});

describe('โหมดที่ปรึกษา + ai.manual (ENGINE §19)', () => {
  const A = BALANCE.ai.advisor;
  const K1 = () => gameState.kingdoms.K1;
  const CHORES = new Set(['setLaborFocus', 'toggleHunt', 'setRation', 'healSick', 'market']);
  /** เมืองผู้เล่น K1 โหมดที่ปรึกษา มีของพอให้ที่ปรึกษามีเรื่องเสนอ */
  function advisorWorld(seed = 4242) {
    const world = start({ seed });
    K1().ai.mode = 'advisor';
    Object.assign(K1().resources, { food: 150, wood: 150, stone: 120, gold: 120, herbs: 20 });
    return world;
  }
  const firstWithCost = () => adviceList(gameState, 'K1').find((a) => Object.keys(a.cost).length > 0);
  const kingdomSnap = () => JSON.stringify({ k: gameState.kingdoms, n: gameState.nextId, rng: simulation.rng.getState(), logs: gameState.eventLogs.length });

  it('ที่ปรึกษาลงมือเองเฉพาะงานจุกจิก เรื่องใหญ่เก็บเป็นคำแนะนำ ≤ maxAdvice ตาม shape (ไทยล้วน) และเมืองผู้เล่นไม่พูดเอง', () => {
    advisorWorld();
    const rec = recordCommands();
    const seen = new Map();
    let maxLen = 0;
    try {
      for (let h = 0; h < 72; h++) {
        simulation.runMinutes(60);
        const list = K1().ai.memory.advice;
        maxLen = Math.max(maxLen, list.length);
        expect(new Set(list.map((a) => a.key)).size).toBe(list.length);
        for (const a of list) seen.set(a.id, structuredClone(a));
      }
    } finally {
      rec.restore();
    }
    const mine = rec.log.filter((c) => c.kingdomId === 'K1' && c.source === 'ai');
    for (const c of mine) expect(CHORES.has(c.type), `${c.type} ${JSON.stringify(c.params)}`).toBe(true);
    for (const c of mine.filter((x) => x.type === 'market')) expect(c.params).toMatchObject({ side: 'buy', resource: 'food' });
    expect(rec.log.some((c) => c.kingdomId !== 'K1' && c.source === 'ai' && c.type === 'build')).toBe(true); // เมืองคู่แข่งยังเล่นเอง
    expect(seen.size).toBeGreaterThan(0);
    expect(maxLen).toBeLessThanOrEqual(A.maxAdvice);
    for (const a of seen.values()) {
      expect(a).toMatchObject({ id: expect.any(String), key: expect.any(String), command: expect.any(String), params: expect.any(Object), title: expect.any(String), reason: expect.any(String), cost: expect.any(Object) });
      expect(a.expiresAt - a.createdAt).toBe(A.expireHours * 60);
      expect(a.title, a.title).not.toMatch(RAW_COMMAND);
      expect(a.reason, a.reason).not.toMatch(RAW_COMMAND);
      expect(a.reason, a.reason).not.toMatch(/— ใช้|\(ใช้/); // ราคาอยู่ใน cost (การ์ดแสดงแยกบรรทัด) ไม่ซ้ำใน reason
      expect(CHORES.has(a.command) && a.command !== 'setRation' && a.command !== 'market', a.command).toBe(false);
      for (const v of Object.values(a.cost)) expect(Number.isInteger(v) && v > 0).toBe(true);
    }
    expect(gameState.aiChatLogs.filter((c) => c.kingdomId === 'K1')).toHaveLength(0);
    expect(K1().statusText).toBe(PLAYER_STATUS);
    expect(aiModeOf(K1())).toBe('advisor');
    for (const l of logsOf('K1')) expect(l.action, l.action).not.toMatch(RAW_COMMAND);
  });

  it('respondAdvice รับ = ทำตามจริง (source advice) บันทึกครั้งเดียว ไม่นับเป็น manual และไม่เร่งรอบคิด', () => {
    advisorWorld();
    thinkNow('K1');
    const list = adviceList(gameState, 'K1');
    expect(list.length).toBeGreaterThan(0);
    const a = list.find((x) => x.command === 'build') ?? list[0];
    const thinkAt = K1().ai.nextThinkAt;
    const before = kingdomSnap();
    expect(canExecute('K1', 'respondAdvice', { adviceId: a.id, accept: true }).ok).toBe(true);
    expect(kingdomSnap()).toBe(before); // dryRun ไม่แก้ state
    const rec = recordCommands();
    let res;
    try {
      res = executeCommand('K1', 'respondAdvice', { adviceId: a.id, accept: true }, { source: 'player' });
    } finally {
      rec.restore();
    }
    expect(res.ok, res.reason).toBe(true);
    expect(res.data).toMatchObject({ adviceId: a.id, accepted: true, command: a.command });
    expect(rec.log.find((c) => c.type === a.command)).toMatchObject({ kingdomId: 'K1', source: 'advice', params: a.params });
    expect(res.message).toBeTruthy();
    expect(gameState.eventLogs.filter((l) => l.text === res.message)).toHaveLength(1);
    expect(adviceList(gameState, 'K1').some((x) => x.id === a.id)).toBe(false);
    expect(manualOf(K1())).toEqual({ tax: false, ration: false, labor: false, hunt: false });
    expect(K1().ai.memory.recent[0]).toMatchObject({ key: a.key, type: a.command });
    expect(K1().ai.nextThinkAt).toBe(thinkAt); // รับทุกเรื่องทันทีต้องไม่ได้คำสั่งต่อวันมากกว่า AI ทั่วไป
    // ตอบซ้ำ = ไม่พบแล้ว
    expect(executeCommand('K1', 'respondAdvice', { adviceId: a.id, accept: true }).reason).toMatch(/ไม่พบคำแนะนำนี้/);
  });

  it('respondAdvice ไม่รับ = ลบ + ไม่เสนอเรื่องเดิมอีก rejectDays | ทำไม่ได้แล้ว = ok:false พร้อมเหตุผล คำแนะนำยังอยู่ | ตรวจค่า', () => {
    advisorWorld();
    thinkNow('K1');
    const a = adviceList(gameState, 'K1')[0];
    expect(a).toBeTruthy();
    const before = kingdomSnap();
    expect(canExecute('K1', 'respondAdvice', { adviceId: a.id, accept: false }).ok).toBe(true);
    expect(kingdomSnap()).toBe(before);
    expect(executeCommand('K1', 'respondAdvice', { adviceId: a.id, accept: false }).ok).toBe(true);
    expect(adviceList(gameState, 'K1').some((x) => x.id === a.id)).toBe(false);
    expect(K1().ai.memory.cooldowns[a.key]).toBe(gameState.minutes + Math.round(A.rejectDays * DAY));
    expect(gameState.kingdomLogs.K1.some((l) => l.text === `🙅 [${K1().name}] ไม่รับคำแนะนำ: ${a.title} (ที่ปรึกษาจะไม่เสนอเรื่องนี้อีก ${A.rejectDays >= 1 ? `${Math.round(A.rejectDays)} วัน` : `${Math.round(A.rejectDays * 24)} ชั่วโมง`})`)).toBe(true);
    expect(K1().ai.nextThinkAt).toBeLessThanOrEqual(gameState.minutes + 60); // ไม่รับ → มีเรื่องอื่นมาแทนเร็ว
    thinkNow('K1');
    expect(adviceList(gameState, 'K1').some((x) => x.key === a.key)).toBe(false);

    const b = firstWithCost();
    expect(b).toBeTruthy();
    for (const key of Object.keys(K1().resources)) K1().resources[key] = 0;
    const fail = executeCommand('K1', 'respondAdvice', { adviceId: b.id, accept: true });
    expect(fail.ok).toBe(false);
    expect(typeof fail.reason).toBe('string');
    expect(fail.reason.length).toBeGreaterThan(0);
    expect(K1().ai.memory.advice.some((x) => x.id === b.id)).toBe(true);

    expect(executeCommand('K1', 'respondAdvice', {}).reason).toMatch(/ไม่พบคำแนะนำนี้/);
    expect(executeCommand('K1', 'respondAdvice', { adviceId: 'advice_x', accept: true }).reason).toMatch(/ไม่พบคำแนะนำนี้/);
    expect(executeCommand('K1', 'respondAdvice', { adviceId: b.id, accept: 'yes' }).reason).toMatch(/ต้องเลือกรับหรือไม่รับ/);
    // หมดเวลาแล้ว = ไม่พบ
    gameState.minutes = b.expiresAt;
    expect(executeCommand('K1', 'respondAdvice', { adviceId: b.id, accept: false }).reason).toMatch(/ไม่พบคำแนะนำนี้/);
  });

  it('แจ้ง "💡 ที่ปรึกษา" แบบ ownerOnly ไม่ถี่กว่า toastGapHours + บันทึกเมืองทุกเรื่องใหม่', () => {
    advisorWorld();
    const toasts = [];
    on(EVENTS.TOAST, (t) => { if (/💡 ที่ปรึกษา/.test(t.message)) toasts.push({ ...t, minutes: gameState.minutes }); });
    simulation.runMinutes(3 * DAY);
    expect(toasts.length).toBeGreaterThan(0);
    for (const t of toasts) expect(t).toMatchObject({ kingdomId: 'K1', ownerOnly: true, tone: 'info' });
    for (let i = 1; i < toasts.length; i++) expect(toasts[i].minutes - toasts[i - 1].minutes).toBeGreaterThanOrEqual(A.toastGapHours * 60);
    expect(gameState.kingdomLogs.K1.some((l) => /💡 \[.+\] ที่ปรึกษาแนะนำ: /.test(l.text))).toBe(true);
  });

  it('โหมด off ไม่คิดเลย | เปลี่ยนจากที่ปรึกษาเป็น auto → คำแนะนำหายและ AI รับช่วงทันที', () => {
    advisorWorld();
    K1().ai.mode = 'off';
    simulation.runMinutes(2 * DAY);
    expect(logsOf('K1')).toHaveLength(0);
    expect(K1().ai.memory.advice).toHaveLength(0);
    expect(executeCommand('K1', 'aiThink', {}).ok).toBe(false);
    K1().ai.mode = 'advisor';
    simulation.runMinutes(DAY);
    expect(K1().ai.memory.advice.length).toBeGreaterThan(0);
    K1().ai.mode = 'auto';
    simulation.runMinutes(61);
    expect(K1().ai.memory.advice).toHaveLength(0);
    expect(K1().statusText).not.toBe(PLAYER_STATUS);
  });

  it('ผู้เล่นตั้งจุดเน้นแรงงานเอง → AI ไม่ทับ (ทั้ง auto และที่ปรึกษา) จนกว่า configureKingdom { resetManual }', () => {
    for (const mode of ['auto', 'advisor']) {
      start({ seed: 101 });
      K1().ai.mode = mode;
      simulation.runMinutes(DAY);
      const pick = K1().society?.laborFocus === 'stone' ? 'wood' : 'stone';
      expect(executeCommand('K1', 'setLaborFocus', { focus: pick }, { source: 'player' }).ok).toBe(true);
      expect(manualOf(K1()).labor).toBe(true);
      expect(canExecute('K1', 'setLaborFocus', { focus: 'balanced' }).ok).toBe(true); // dryRun ไม่ตั้ง manual เพิ่ม
      simulation.runMinutes(4 * DAY);
      expect(K1().society.laborFocus, mode).toBe(pick);
      // AI ตั้งเอง/รับคำแนะนำ ไม่นับเป็นสิทธิ์ของผู้เล่น
      expect(manualOf(K1())).toEqual({ tax: false, ration: false, labor: true, hunt: false });
      expect(executeCommand('K1', 'configureKingdom', { resetManual: true }).ok).toBe(true);
      expect(manualOf(K1()).labor).toBe(false);
    }
  });

  it('ยังจ่ายไม่ไหว: เสนอได้ ≤ maxWaiting เรื่อง ไว้ท้ายรายการ พร้อม waitingFor/etaHours | กดรับบอกว่าขาดอะไร | ของพอแล้วสถานะหายในชั่วโมงถัดไป', () => {
    advisorWorld();
    Object.assign(K1().resources, { wood: 0, stone: 0, gold: 0 });
    K1().rates = { ...K1().rates, wood: 48, stone: 48, gold: 48 }; // ชั่วโมงละ 2
    thinkNow('K1');
    const list = adviceList(gameState, 'K1');
    const waiting = list.filter((a) => a.waitingFor);
    expect(waiting.length).toBeGreaterThan(0);
    expect(waiting.length).toBeLessThanOrEqual(A.maxWaiting);
    expect(list.findIndex((a) => a.waitingFor)).toBe(list.length - waiting.length); // จ่ายไหวขึ้นก่อน
    const w = waiting[0];
    expect(w.etaHours).toBe(Math.max(1, ...Object.values(w.waitingFor).map((v) => Math.ceil(v / 2))));
    expect(w.etaHours).toBeLessThanOrEqual(A.maxWaitHours);
    expect(w.reason).toMatch(/ — ยังขาด.+ \(อีกราว \d+ ชั่วโมงจะพอ\)$/);
    const dry = canExecute('K1', 'respondAdvice', { adviceId: w.id, accept: true });
    expect(dry.ok).toBe(false);
    expect(dry.reason).toMatch(/^ยังขาด.+จะพอ\)$/);
    expect(dry.data.waitingFor).toEqual(w.waitingFor);
    expect(executeCommand('K1', 'respondAdvice', { adviceId: w.id, accept: true }).ok).toBe(false);
    expect(K1().ai.memory.advice.some((a) => a.id === w.id)).toBe(true);
    // ของพอแล้ว → ชั่วโมงถัดไปไม่ขาดแล้ว
    Object.assign(K1().resources, { wood: 200, stone: 200, gold: 200 });
    simulation.runMinutes(60);
    const again = K1().ai.memory.advice.find((a) => a.id === w.id);
    if (again) {
      expect(again.waitingFor).toBeUndefined();
      expect(again.reason).not.toMatch(/ยังขาด/);
    }
  });

  it('ตรวจคำแนะนำทุกชั่วโมง: ทำไปแล้ว/ไม่มีเป้าแล้วหาย | ยังขาดของที่ไม่เพิ่มขึ้นเลยหาย', () => {
    advisorWorld();
    thinkNow('K1');
    const researched = 'agriculture';
    if (!K1().techs.includes(researched)) K1().techs.push(researched);
    const now = gameState.minutes;
    const base = { title: 'ทดสอบ', reason: 'ทดสอบ', createdAt: now, expiresAt: now + 10 * 60 };
    K1().ai.memory.advice.push(
      { id: 'advice_done', key: 'research:done', command: 'research', params: { techId: researched }, cost: {}, ...base },
      { id: 'advice_stuck', key: 'build:stuck', command: 'build', params: { buildingType: 'house' }, cost: { stone: 9999 }, ...base },
    );
    K1().rates = { ...K1().rates, stone: 0 };
    simulation.runMinutes(60);
    const ids = K1().ai.memory.advice.map((a) => a.id);
    expect(ids).not.toContain('advice_done');
    expect(ids).not.toContain('advice_stuck');
  });

  it('ปันส่วน: อาหารพอ → เสนอ "ปกติ" | ผู้เล่นตั้งเอง → ไม่เสนอเพิ่มและไม่ลดเอง แต่ยังเตือนลดตอนอาหารใกล้หมด | ไม่ได้ตั้งเอง + วิกฤต → ลดเอง', () => {
    advisorWorld();
    const setFood = (food) => { K1().resources.food = food; K1().rates = { ...K1().rates, food: 0 }; };
    K1().rationKey = 'frugal';
    setFood(200);
    thinkNow('K1');
    const up = adviceList(gameState, 'K1').find((a) => a.command === 'setRation');
    expect(up?.params).toEqual({ key: 'normal' });
    expect(up.reason).toMatch(/อาหารพอกินอีกราว \d+ วัน/);
    expect(executeCommand('K1', 'respondAdvice', { adviceId: up.id, accept: true }, { source: 'player' }).ok).toBe(true);
    expect(K1().rationKey).toBe('normal');
    expect(manualOf(K1()).ration).toBe(false);

    // ผู้เล่นตั้งเอง: ประหยัด + อาหารพอ → ไม่เสนอขึ้น
    expect(executeCommand('K1', 'setRation', { key: 'frugal' }, { source: 'player' }).ok).toBe(true);
    expect(manualOf(K1()).ration).toBe(true);
    K1().ai.memory.policy = {};
    thinkNow('K1');
    expect(adviceList(gameState, 'K1').some((a) => a.command === 'setRation')).toBe(false);
    // ผู้เล่นตั้งปกติเอง แล้วอาหารใกล้หมด → ไม่ลดเอง แต่เสนอลด
    expect(executeCommand('K1', 'setRation', { key: 'normal' }, { source: 'player' }).ok).toBe(true);
    setFood(5);
    K1().ai.memory.policy = {};
    thinkNow('K1');
    expect(K1().rationKey).toBe('normal');
    expect(adviceList(gameState, 'K1').find((a) => a.command === 'setRation')?.params).toEqual({ key: 'frugal' });
    // คืนสิทธิ์ → วิกฤตแล้วลดเอง (งานจุกจิก) — รอบก่อนอาจซื้ออาหารจากตลาดไปแล้ว ตั้งคลังใหม่
    expect(executeCommand('K1', 'configureKingdom', { resetManual: true }).ok).toBe(true);
    setFood(5);
    thinkNow('K1');
    expect(K1().rationKey).toBe('frugal');
  });

  it('ภารกิจปัจจุบันได้น้ำหนักเพิ่ม: เรื่องที่ตรงกับภารกิจขึ้นในรายการพร้อมเหตุผล "ช่วยทำภารกิจ…" แม้ทางเลือกปกติไม่มี', () => {
    advisorWorld();
    K1().quest = { ...(K1().quest || {}), active: 'food_source', done: [], streak: {} };
    thinkNow('K1');
    const quest = adviceList(gameState, 'K1').find((a) => a.key === 'build:farm' || a.key === 'build:fishing_dock');
    expect(quest, JSON.stringify(adviceList(gameState, 'K1').map((a) => a.key))).toBeTruthy();
    expect(quest.reason).toMatch(/ช่วยทำภารกิจ "แหล่งอาหารถาวร"/);
    expect(/ช่วยทำภารกิจ "แหล่งอาหารถาวร"/.test(adviceList(gameState, 'K1')[0].reason)).toBe(true); // เรื่องของภารกิจหลักอยู่บนสุดของการ์ด
    // ภารกิจที่ไม่รู้จัก → ไม่พัง ไม่มีเหตุผลภารกิจ
    K1().quest.active = 'not_a_quest';
    K1().ai.memory.advice = [];
    thinkNow('K1');
    for (const a of adviceList(gameState, 'K1')) expect(a.reason).not.toMatch(/ช่วยทำภารกิจ/);
  });

  it('ภารกิจหลักต้องใช้ของ (วิจัยแรก) → เรื่องอื่นไม่ใช้ของจนต่ำกว่าราคาภารกิจ | ของไม่เพิ่มขึ้นเลยก็ยังเสนอพร้อมบอกว่าขาดอะไร', () => {
    advisorWorld();
    K1().quest = { ...(K1().quest || {}), active: 'first_research', done: [], streak: {} };
    K1().resources.gold = 26;
    thinkNow('K1');
    const list = adviceList(gameState, 'K1');
    const quest = list.find((a) => a.command === 'research');
    expect(quest, JSON.stringify(list.map((a) => a.title))).toBeTruthy();
    expect(quest.reason).toMatch(/ช่วยทำภารกิจ "วิจัยแรก"/);
    for (const a of list.filter((x) => x !== quest)) {
      for (const [key, need] of Object.entries(quest.cost)) {
        if (a.cost[key] > 0) expect(K1().resources[key] - a.cost[key], `${a.title} ใช้${key}`).toBeGreaterThanOrEqual(need);
      }
    }
    // ทองหมดและไม่มีรายได้ทอง → ยังเสนอวิจัยไว้ (บอกว่าขาดอะไร) และชั่วโมงถัดไปไม่ถูกลบ
    K1().resources.gold = 0;
    K1().rates = { ...K1().rates, gold: 0 };
    K1().ai.memory.advice = [];
    thinkNow('K1');
    const waiting = adviceList(gameState, 'K1').find((a) => a.command === 'research');
    expect(waiting?.waitingFor?.gold).toBeGreaterThan(0);
    expect(waiting.etaHours).toBeNull();
    expect(waiting.reason).toMatch(/ทองไม่เพิ่มขึ้นเลย/);
    simulation.runMinutes(60);
    expect(K1().ai.memory.advice.some((a) => a.id === waiting.id)).toBe(true);
  });

  it('ภารกิจตลาดกลาง/เพื่อนบ้าน: เสนอซื้อขายหรือของขวัญเล็กน้อยให้แม้ทางเลือกปกติไม่มี | ไม่เสนอซื้ออาหารตอนอาหารยังพอ', () => {
    advisorWorld();
    K1().quest = { ...(K1().quest || {}), active: 'market', done: [], streak: {} };
    thinkNow('K1');
    const market = adviceList(gameState, 'K1').find((a) => a.command === 'market');
    expect(market, JSON.stringify(adviceList(gameState, 'K1').map((a) => a.key))).toBeTruthy();
    expect(market.reason).toMatch(/ช่วยทำภารกิจ "ตลาดกลาง"/);

    K1().quest.active = 'neighbor';
    K1().ai.memory.advice = [];
    thinkNow('K1');
    const gift = adviceList(gameState, 'K1').find((a) => a.command === 'gift' || a.command === 'trade');
    expect(gift, JSON.stringify(adviceList(gameState, 'K1').map((a) => a.key))).toBeTruthy();
    expect(gift.reason).toMatch(/ช่วยทำภารกิจ "เพื่อนบ้าน"/);

    // ไม่ใช่ภารกิจตลาด + อาหารพอราว 5 วัน → ไม่เสนอซื้ออาหาร
    K1().quest.active = 'first_house';
    K1().ai.memory.advice = [];
    K1().resources.food = Math.round(5 * perceive(simulation.context(), 'K1').dailyFood);
    K1().rates = { ...K1().rates, food: 0 };
    thinkNow('K1');
    expect(adviceList(gameState, 'K1').some((a) => a.key === 'market:buy:food')).toBe(false);
  });

  it('เล่นซ้ำได้ผลเดิมในโหมดที่ปรึกษา (คำแนะนำ/id เหมือนเดิม)', () => {
    const run = () => {
      advisorWorld(7);
      simulation.runMinutes(3 * DAY);
      return JSON.stringify({ h: stateHash(), advice: K1().ai.memory.advice, logs: gameState.kingdomLogs.K1 });
    };
    expect(run()).toBe(run());
  });
});

describe('พฤติกรรมรวม', () => {
  it('เดิน 20 วัน 3 เมือง: ไม่มีเมืองร้าง ไม่มี NaN และ AI ได้ทำหลายอย่าง', () => {
    start({ seed: 4242 });
    simulation.runMinutes(20 * DAY);
    for (const k of Object.values(gameState.kingdoms)) {
      expect(k.pop).toBeGreaterThan(0);
      for (const v of Object.values(k.resources)) expect(Number.isFinite(v) && v >= 0).toBe(true);
      expect(Number.isFinite(k.ai.nextThinkAt)).toBe(true);
    }
    const kinds = new Set(gameState.aiLogs.flatMap((l) => l.action.split(', ').map((a) => a.split(' ')[0].replace(/[^฀-๿]/g, ''))));
    expect(kinds.size).toBeGreaterThan(4);
  });
});

// สร้างไฟล์เซฟกลางเกมไว้ทดสอบหน้าจอ (QA): AI_SAVE=path AI_DAYS=45 AI_SIZE=28 AI_KINGDOMS=K1,...
describe.runIf(process.env.AI_SAVE)('save maker (AI_SAVE=path)', () => {
  it('เดินแล้วเซฟเป็นไฟล์ v5', async () => {
    const { serializeGame } = await import('@/game/persistence/save');
    start({ seed: Number(process.env.AI_SEED) || 4242, mapSize: Number(process.env.AI_SIZE) || 28, kingdomIds: (process.env.AI_KINGDOMS || 'K1,K2,K3,K4,K5').split(',') });
    simulation.runMinutes(Number(process.env.AI_DAYS || 45) * DAY);
    gameState.speed = 1;
    const out = serializeGame({ state: gameState, world: simulation.world });
    fs.writeFileSync(process.env.AI_SAVE, typeof out === 'string' ? out : JSON.stringify(out));
  }, 600000);
});

// ค่าอ้างอิงจากไฟล์เซฟ ไว้เทียบกับหน้าต่างการทูตใน UI (QA): AI_CHECK=path-to-save AI_ACTIVE=K1
describe.runIf(process.env.AI_CHECK)('diplomacy reference values (AI_CHECK=save)', () => {
  it('คำนวณค่าที่หน้าต่างการทูตควรแสดง', async () => {
    const { loadGameFromText } = await import('@/game/persistence/save');
    const territory = await import('@/game/sim/systems/territory');
    const diplo = await import('@/game/sim/systems/diplomacy');
    clearListeners();
    registerAllSystems();
    const world = { grid: [], agents: [], monsters: [], drops: [] };
    simulation.attachWorld(world);
    const res = loadGameFromText(fs.readFileSync(process.env.AI_CHECK, 'utf8'), { sim: simulation, world: simulation.world });
    expect(res?.ok ?? true).toBeTruthy();
    const ctx = simulation.context();
    const me = process.env.AI_ACTIVE || 'K1';
    const C = BALANCE.diplomacy.claim;
    const claimTiles = territory.pickClaimTiles(ctx, me, C.tilesPerClaim).length;
    const out = {
      day: gameState.day, me, strength: territory.militaryStrength(ctx, me),
      claim: { tiles: claimTiles, cost: claimTiles ? territory.claimCost(ctx, me, claimTiles) : null, wait: diplo.cooldownLeft(ctx, me, 'claimLand') },
      warWait: diplo.cooldownLeft(ctx, me, 'war'),
      others: Object.keys(gameState.kingdoms).filter((id) => id !== me).map((id) => {
        const offer = territory.landOffer(ctx, me, id);
        return {
          id, name: gameState.kingdoms[id].name, relation: diplo.getRelation(gameState, me, id), strength: territory.militaryStrength(ctx, id),
          war: territory.warOutlook(ctx, me, id), land: offer.error ? 'none' : { tiles: offer.tiles.length, price: offer.price },
          landWait: diplo.cooldownLeft(ctx, me, 'buyLand', id), truce: diplo.cooldownLeft(ctx, me, 'truce', id),
          canBuy: executeCommand(me, 'buyLand', { from: id }, { dryRun: true }), canConquer: executeCommand(me, 'conquer', { target: id }, { dryRun: true }),
        };
      }),
      explain: explainOptions(me, 5),
    };
    fs.writeFileSync(`${process.env.AI_CHECK}.ref-${me}.json`, JSON.stringify(out, null, 1));
  });
});

// สถานการณ์ "ทองเหลือแต่อาหารหมด" มี/ไม่มีตลาด (QA): AI_FAMINE=path
describe.runIf(process.env.AI_FAMINE)('famine recovery dump', () => {
  it('เทียบเมืองอาหารหมด+ทอง 241 ที่ใช้ตลาดได้/ไม่ได้', () => {
    const run = (useMarket, seed) => {
      start({ seed, mapSize: 40 });
      simulation.runMinutes((Number(process.env.AI_FAMINE_DAY) || 4) * DAY);
      const k = gameState.kingdoms.K1;
      const saved = BALANCE.ai.market.buyFoodNeed;
      if (!useMarket) BALANCE.ai.market.buyFoodNeed = 99;
      const events = [];
      on(EVENTS.LOG, (e) => { if (e.kingdomId === 'K1' && /ตลาด|🏪|เสียชีวิต|อดอาหาร|ย้ายออก|หิว/.test(e.text)) events.push(`[${e.day}] ${e.text}`); });
      Object.assign(k.resources, { food: 0, gold: 241 });
      for (const [id, o] of Object.entries(gameState.kingdoms)) if (id !== 'K1') o.resources.food = Math.min(o.resources.food, 5);
      const pop0 = k.pop;
      const rows = [];
      for (let d = 1; d <= 6; d++) {
        simulation.runMinutes(DAY);
        rows.push(`d${d} pop ${k.pop}/${k.beds} food ${Math.round(k.resources.food)} gold ${Math.round(k.resources.gold)} hap ${Math.round(k.happiness)} hungryDays ${k.econ?.hungryDays ?? '-'}`);
      }
      BALANCE.ai.market.buyFoodNeed = saved;
      return { useMarket, seed, pop0, popEnd: k.pop, rows, events: events.slice(-12) };
    };
    const out = [];
    for (const seed of [4242, 777, 2026]) for (const m of [true, false]) out.push(run(m, seed));
    fs.writeFileSync(`${process.env.AI_FAMINE}`, out.map((r) => [`=== seed ${r.seed} market=${r.useMarket} pop ${r.pop0} → ${r.popEnd}`, ...r.rows, ...r.events.map((e) => `   ${e}`)].join('\n')).join('\n'));
  }, 600000);
});

// วัดหลายโลกพร้อมกัน (QA ปรับสมดุล): AI_BATCH=path [AI_SEEDS=1,2,3] [AI_DAYS=60] [AI_SIZE=28] [AI_KINGDOMS=K1,..]
describe.runIf(process.env.AI_BATCH)('batch balance dump', () => {
  it('หลายโลก → สรุปค่าวันสุดท้าย', async () => {
    const { storageCap } = await import('@/game/sim/systems/economy');
    const seeds = (process.env.AI_SEEDS || '11,22,33,44,55').split(',').map(Number);
    const days = Number(process.env.AI_DAYS || 60);
    const kingdomIds = (process.env.AI_KINGDOMS || 'K1,K2,K3,K4').split(',');
    const rows = [];
    const totals = { kingdoms: 0, pop: 0, hap: 0, unrest: 0, capped: 0, riots: 0, deaths: 0, wars: 0, warWins: 0, upgrades: 0, marketBuy: 0, marketBuild: 0, goldFocus: 0 };
    // AI_MILITARISM=0 → วัดแบบจักรวรรดิไม่สะสมกองทัพ (เทียบก่อน/หลัง)
    const empire = BALANCE.ai.personalities.empire;
    const militarismBefore = empire.militarism;
    if (process.env.AI_MILITARISM !== undefined) empire.militarism = Number(process.env.AI_MILITARISM);
    // AI_OPP_WIN=0.7 → วัดเกณฑ์โอกาสชนะของบุคลิกก้าวร้าว (contrib.opportunistWinChance) ค่าอื่น (ไม่เปลี่ยนเกมจริง)
    const oppBefore = BALANCE.ai.contrib.opportunistWinChance;
    if (process.env.AI_OPP_WIN) BALANCE.ai.contrib.opportunistWinChance = Number(process.env.AI_OPP_WIN);
    for (const seed of seeds) {
      start({ seed, mapSize: Number(process.env.AI_SIZE) || 28, kingdomIds });
      if (process.env.AI_DIFF) gameState.aiDifficulty = process.env.AI_DIFF; // ระดับความยาก (§21): easy | normal | hard
      const counts = {};
      const warLines = [];
      on(EVENTS.LOG, (e) => {
        // สงคราม: นับเฉพาะข้อความของฝ่ายบุก (ฝ่ายรับก็ได้ข้อความ 'ต้านการบุก' เหมือนกัน แต่ไม่มีคำว่า 'สำเร็จ')
        if (/บุกชนะ|ต้านการบุก.*สำเร็จ/.test(e.text)) { warLines.push(`    [${e.day}] ${e.text.slice(0, 90)}`); if (/บุกชนะ/.test(e.text)) counts.warWins = (counts.warWins || 0) + 1; }
        const key = /เน้นเก็บทอง/.test(e.text) ? 'goldFocus' : /จลาจล/.test(e.text) ? 'riots' : /เสียชีวิต/.test(e.text) ? 'deaths' : /บุกชนะ|ต้านการบุก.*สำเร็จ/.test(e.text) ? 'wars' : /🏠.*อัปเกรด/.test(e.text) ? 'upgrades' : /🏪.*ซื้อ(ไม้|หิน)/.test(e.text) ? 'marketBuild' : /🏪.*ซื้อ/.test(e.text) ? 'marketBuy' : null;
        if (key) counts[key] = (counts[key] || 0) + 1;
      });
      let unrestPeak = 0;
      // §21: เก็บสงคราม/สัญญาทุกวัน (สงครามที่จบถูกลบหลัง keepEndedDays) → สรุปที่วัน AI_WAR_DAYS (ค่าตั้งต้น 60,90)
      const warSeen = new Map();
      const pactSeen = new Set();
      const checks = (process.env.AI_WAR_DAYS || '60,90').split(',').map(Number).filter((d) => d > 0 && d <= days);
      const warSummary = (d) => {
        const ws = [...warSeen.values()];
        const by = (st) => ws.filter((w) => w.status === st).length;
        const ended = ws.filter((w) => w.status !== 'declared');
        const fought = ended.filter((w) => w.status === 'won' || w.status === 'lost');
        const prepared = fought.filter((w) => w.stance === 'fight' || w.allies?.defender?.length);
        const demanded = ended.filter((w) => w.demand);
        const victory = gameState.victory ? `${gameState.victory.kingdomId}:${gameState.victory.kind}@${gameState.victory.day}` : '-';
        return { d, wars: ws.length, demanded: demanded.length, paid: by('paid'), cancelled: by('cancelled'), won: by('won'), lost: by('lost'), fought: fought.length,
          prepared: prepared.length, preparedHeld: prepared.filter((w) => w.status === 'lost').length, allied: ws.filter((w) => w.allies?.defender?.length || w.allies?.attacker?.length).length,
          pacts: pactSeen.size, victory };
      };
      const warText = (x) => `day ${x.d}: wars ${x.wars} (คำขาด ${x.demanded}) paid ${x.paid} cancelled ${x.cancelled} won ${x.won} lost ${x.lost} | รบจริง ${x.fought} ฝ่ายรับเตรียม ${x.prepared} ต้านได้ ${x.preparedHeld} | มีพันธมิตรร่วม ${x.allied} | สัญญา ${x.pacts} | ผู้ชนะ ${x.victory}`;
      const warRows = [];
      for (let d = 1; d <= days; d++) {
        simulation.runMinutes(DAY);
        for (const k of Object.values(gameState.kingdoms)) unrestPeak = Math.max(unrestPeak, k.unrest);
        for (const w of gameState.wars || []) warSeen.set(w.id, structuredClone(w));
        for (const p of gameState.pacts || []) pactSeen.add(`${p.id}:${p.type}`);
        if (checks.includes(d)) {
          const x = warSummary(d);
          warRows.push(`  seed ${seed} ${warText(x)}`);
          (totals.warAt ??= {})[d] ??= { wars: 0, demanded: 0, paid: 0, cancelled: 0, won: 0, lost: 0, fought: 0, prepared: 0, preparedHeld: 0, allied: 0, pacts: 0, victories: [] };
          const T = totals.warAt[d];
          for (const key of Object.keys(T)) if (key !== 'victories') T[key] += x[key];
          T.victories.push(x.victory);
        }
      }
      const ctx = simulation.context();
      for (const [id, k] of Object.entries(gameState.kingdoms)) {
        const cap = storageCap(ctx, id).gold;
        const capped = k.resources.gold >= cap * 0.98;
        const src = perceive(ctx, id).sources;
        const srcText = `src gold ${src.gold.nodes} fish ${src.fishSpots.nodes} wood ${src.wood.nodes} stone ${src.stone.nodes} focus ${k.society?.laborFocus ?? '-'}`;
        if (src.gold.nodes < BALANCE.ai.sources.minNodes) totals.noGold = (totals.noGold || 0) + 1;
        if (k.society?.laborFocus === 'gold' && src.gold.nodes < BALANCE.ai.sources.minNodes) totals.badGoldFocus = (totals.badGoldFocus || 0) + 1;
        rows.push(`seed ${seed} ${id} ${k.personality.padEnd(10)} pop ${String(k.pop).padStart(3)}/${String(k.beds).padStart(3)} hap ${Math.round(k.happiness)} unrest ${Math.round(k.unrest)} gold ${Math.round(k.resources.gold)}/${cap}${capped ? ' CAP' : ''} W${Math.round(k.resources.wood)} S${Math.round(k.resources.stone)} tax ${k.tax} | ${srcText}`);
        totals.kingdoms++; totals.pop += k.pop; totals.hap += k.happiness; totals.unrest += k.unrest; if (capped) totals.capped++;
      }
      rows.push(`  seed ${seed}: ${JSON.stringify(counts)} unrestPeak ${Math.round(unrestPeak)}`, ...warRows, ...warLines);
      for (const key of ['riots', 'deaths', 'wars', 'warWins', 'upgrades', 'marketBuy', 'marketBuild', 'goldFocus']) totals[key] += counts[key] || 0;
    }
    const n = totals.kingdoms;
    rows.unshift(`SUMMARY day ${days}: kingdoms ${n} avgPop ${(totals.pop / n).toFixed(1)} avgHap ${(totals.hap / n).toFixed(1)} avgUnrest ${(totals.unrest / n).toFixed(1)} goldCapped ${totals.capped}/${n} riots ${totals.riots} deaths ${totals.deaths} wars ${totals.wars} (won ${totals.warWins}) marketFood ${totals.marketBuy} marketBuild ${totals.marketBuild} upgrades ${totals.upgrades} noGoldOre ${totals.noGold || 0} goldFocusWithoutOre ${totals.badGoldFocus || 0} goldFocusSet ${totals.goldFocus}`);
    for (const [d, T] of Object.entries(totals.warAt || {})) {
      const pctOf = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
      rows.splice(1, 0, `WARS day ${d}: ${T.wars} สงคราม (${(T.wars / seeds.length).toFixed(1)}/โลก) คำขาด ${T.demanded} ยอมจ่าย ${T.paid} (${pctOf(T.paid, T.demanded)} ของคำขาด) ยกเลิก ${T.cancelled} บุกชนะ ${T.won} แพ้ ${T.lost} | ฝ่ายรับเตรียมแล้วต้านได้ ${pctOf(T.preparedHeld, T.prepared)} (${T.preparedHeld}/${T.prepared}) | มีพันธมิตรร่วม ${T.allied} | สัญญา ${T.pacts} | ผู้ชนะ ${T.victories.join(' ')}`);
    }
    empire.militarism = militarismBefore;
    BALANCE.ai.contrib.opportunistWinChance = oppBefore;
    fs.writeFileSync(process.env.AI_BATCH, rows.join('\n'));
  }, 1800000);
});

describe.runIf(DUMP)('longplay dump (AI_DUMP=path)', () => {
  it('เดินยาว แล้วสรุปพฤติกรรม', () => {
    start({ seed: Number(process.env.AI_SEED) || 4242, mapSize: Number(process.env.AI_SIZE) || 40, kingdomIds: (process.env.AI_KINGDOMS || 'K1,K2,K3').split(',') });
    const lines = [];
    const counts = {};
    const pers = (process.env.AI_PERS || '').split(',').filter(Boolean);
    Object.keys(gameState.kingdoms).forEach((id, i) => { if (pers[i]) gameState.kingdoms[id].personality = pers[i]; });
    const allEvents = [];
    on(EVENTS.LOG, (e) => allEvents.push(e));
    const trace = [];
    const TRACE = process.env.AI_TRACE; // AI_TRACE=K4 → บันทึกการตัดสินใจทุกครั้งของเมืองนั้นลง <AI_DUMP>.trace.txt
    if (TRACE) {
      on(EVENTS.AI_DECISION, ({ kingdomId, entry }) => {
        if (kingdomId !== TRACE) return;
        const k = gameState.kingdoms[kingdomId];
        const r = k.resources;
        trace.push(`[${entry.day}] pop ${k.pop}/${k.beds} W${Math.round(r.wood)} S${Math.round(r.stone)} G${Math.round(r.gold)} F${Math.round(r.food)} tax${k.tax} focus ${k.society?.laborFocus ?? '-'} plan ${k.ai?.memory?.plan?.label ?? '-'} str ${perceive(simulation.context(), kingdomId).strength} ${perceive(simulation.context(), kingdomId).neighbors.filter((nb) => nb.touching).map((nb) => `${nb.id}:w${nb.outlook.winChance.toFixed(2)}/r${Math.round(nb.relation)}/s${nb.sellableBorder}`).join(',')} | ${entry.action}`);
      });
    }
    for (let d = 1; d <= Number(process.env.AI_DAYS || 30); d++) {
      simulation.runMinutes(DAY);
      if (TRACE) {
        const ex = explainOptions(TRACE, Number(process.env.AI_TRACE_TOP) || 6);
        const topNeeds = Object.entries(ex.needs).filter(([, v]) => v >= 0.1).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n}${v.toFixed(2)}`).join(' ');
        trace.push(`  day ${d} needs: ${topNeeds}`, ...ex.options.map((o) => { const war = o.key.startsWith('conquer:') ? canExecute(TRACE, 'conquer', { target: o.key.slice(8) }) : null; return `    ${o.utility.toFixed(3)} ${o.label}${war && !war.ok ? ` ✗ ${war.reason}` : ''}`; }));
      }
      if (d % 3 === 0) {
        const parts = Object.entries(gameState.kingdoms).map(([id, k]) => {
          let terr = 0;
          for (const col of simulation.world.grid) for (const t of col) if (t.owner === id) terr++;
          return `${id} pop ${k.pop}/${k.beds} F${Math.round(k.resources.food)} W${Math.round(k.resources.wood)} S${Math.round(k.resources.stone)} G${Math.round(k.resources.gold)} hap${Math.round(k.happiness)} un${Math.round(k.unrest)} tax${k.tax} ${k.rationKey} terr${terr} wear${Math.round(k.diplo?.weariness || 0)}`;
        });
        lines.push(`day ${d}: ${JSON.stringify(gameState.relations)}`, ...parts.map((p) => `  ${p}`));
      }
    }
    for (const e of allEvents) {
      const m = e.text.match(/(ซื้อที่ดิน|บุกชนะ|ต้านการบุก|ผนวกที่ว่าง|แลก|ส่ง.*ให้|วิจัย|สร้าง|เทศกาล|ฝึกอาชีพ|ภาษี|ปันส่วน|แยกตัว|เสียชีวิต|ย้ายออก)/);
      if (m) counts[m[1].startsWith('ส่ง') ? 'ส่งของขวัญ' : m[1]] = (counts[m[1].startsWith('ส่ง') ? 'ส่งของขวัญ' : m[1]] || 0) + 1;
    }
    lines.push(JSON.stringify(counts));
    lines.push('--- diplomacy & war (all)', ...allEvents.filter((e) => /ซื้อที่ดิน|บุกชนะ|ต้านการบุก|แยกตัว|ปฏิเสธ/.test(e.text)).map((e) => `[${e.day}] ${e.text}`));
    const view = simulation.context();
    for (const id of Object.keys(gameState.kingdoms)) {
      const s = perceive(view, id);
      const needs = computeNeeds(view, s);
      lines.push(`${id} ${s.personality.id} land=${needs.land} freeSlots=${s.freeSlots} frontier=${s.frontier} str=${s.strength} | ` + s.neighbors.map((nb) => `${nb.id}:${nb.touching ? 'T' : '-'} rel${Math.round(nb.relation)} win${nb.outlook ? nb.outlook.winChance.toFixed(2) : '-'} sell${nb.sellableBorder}`).join(' '));
    }
    const rejects = gameState.aiChatLogs.filter((c) => /^reject_/.test(c.intent)).length;
    lines.push(`rejections in recent chat: ${rejects}`);
    lines.push('--- ai logs', ...gameState.aiLogs.slice(0, 30).map((l) => `[${l.day}] ${l.kingdom}: ${l.action} | ${l.thought}`));
    lines.push('--- chat', ...gameState.aiChatLogs.slice(0, 25).map((l) => `[${l.day}] ${l.sender} (${l.intent}): ${l.message}`));
    lines.push('--- events', ...gameState.eventLogs.slice(0, 40).map((l) => `[${l.day}] ${l.text}`));
    lines.push('--- deaths', ...allEvents.filter((e) => /เสียชีวิต/.test(e.text)).map((e) => `[${e.day}] ${e.text}`));
    if (TRACE) fs.writeFileSync(`${DUMP}.trace.txt`, trace.join('\n'));
    if (process.env.AI_MAP) {
      // แผนที่เขตแดนแบบตัวอักษร: เลข = เจ้าของ (K1 → 1), . = ที่ว่าง, ~ = น้ำว่าง
      const grid = simulation.world.grid;
      const map = [];
      for (let y = 0; y < grid.length; y++) map.push(grid.map((col) => (col[y].owner ? col[y].owner.slice(1) : col[y].terrain === 'water' ? '~' : '.')).join(''));
      fs.writeFileSync(`${DUMP}.map.txt`, map.join('\n'));
    }
    fs.writeFileSync(`${DUMP}.long.txt`, lines.join('\n'));
  }, 600000);
});

describe('สมอง AI รอบ C: สงคราม ข้อเสนอเหตุการณ์ ทางชนะ ระดับความยาก (ENGINE §21)', () => {
  /** K1 ติดชายแดน K2 (ผนวกช่องว่างรอบชายแดน K2 ให้ K1) + กองกำลังเพิ่ม */
  function warWorld({ k1 = 25, k2 = 0, k3 = 0 } = {}) {
    const world = start({ kingdomIds: ['K1', 'K2', 'K3'], mapSize: 32 });
    const edge = world.grid.flat().find((t) => t.owner === 'K2' && !t.building && !t.reserved);
    for (const t of world.grid.flat()) {
      if (!t.owner && Math.abs(t.gx - edge.gx) + Math.abs(t.gy - edge.gy) <= 40 && t.terrain === 'grass') t.owner = 'K1';
    }
    const add = (id, n) => {
      const proto = world.agents.find((a) => a.kingdom === id);
      for (let i = 0; i < n; i++) world.agents.push({ ...proto, id: `agent_w${id}_${i}`, inGuild: true, age: 30, isSick: false, health: 100 });
    };
    add('K1', k1);
    add('K2', k2);
    add('K3', k3);
    gameState.kingdoms.K1.resources.food = 400;
    gameState.relations['K1-K2'] = -60;
    return world;
  }
  const K = (id) => gameState.kingdoms[id];
  const ctxNow = () => simulation.context();

  it('AI ฝ่ายรับ: แพ้แน่และคำขาดถูกกว่าความเสียหาย → จ่าย | สู้ได้ → ตอบสู้ครั้งเดียว | ฝ่ายบุกที่ถูกสั่งประกาศตอนเสียเปรียบไม่ถอนทันที', () => {
    warWorld({ k1: 30 });
    K('K2').resources.gold = 100;
    K('K2').pop = 50;
    const res = executeCommand('K1', 'declareWar', { target: 'K2', demand: { gold: 20 } }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(manageWars(ctxNow(), 'K2')).toContain('pay');
    expect(findWar(gameState, res.data.warId).status).toBe('paid');
    expect(logsOf('K2').some((l) => l.thought.includes('คำขาด'))).toBe(true);

    warWorld({ k1: 6, k2: 25 });
    K('K2').resources.gold = 100;
    K('K2').pop = 50;
    const r2 = executeCommand('K1', 'declareWar', { target: 'K2', demand: { gold: 20 } }, { source: 'ai' });
    expect(r2.ok).toBe(true);
    expect(manageWars(ctxNow(), 'K2')).toContain('fight');
    expect(findWar(gameState, r2.data.warId).stance).toBe('fight');
    expect(manageWars(ctxNow(), 'K2')).not.toContain('fight');
    // ประกาศทั้งที่เสียเปรียบตั้งแต่แรก (เช่น ถูกสั่ง) → ไม่ยกเลิกทันที (เทียบกับโอกาสตอนเริ่ม — ผู้ช่วย3 พบประกาศแล้วยกเลิกใน 30 นาที)
    gameState.minutes += 12 * 60;
    expect(manageWars(ctxNow(), 'K1')).not.toContain('cancel');
    expect(findWar(gameState, r2.data.warId).status).toBe('declared');
  });

  it('AI ฝ่ายบุก: ฝ่ายรับได้พันธมิตรแข็งจนโอกาสชนะตก → ยกเลิกสงคราม', () => {
    warWorld({ k1: 14, k3: 60 });
    const res = executeCommand('K1', 'declareWar', { target: 'K2' }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(manageWars(ctxNow(), 'K1')).toEqual([]);
    addPact(ctxNow(), 'K2', 'K3', 'alliance', 20); // พันธมิตรเข้าร่วมเอง
    expect(findWar(gameState, res.data.warId).allies.defender).toEqual(['K3']);
    expect(manageWars(ctxNow(), 'K1')).not.toContain('cancel'); // เพิ่งประกาศ (< cancelMinHours)
    gameState.minutes += BALANCE.ai.war.cancelMinHours * 60;
    expect(manageWars(ctxNow(), 'K1')).toContain('cancel');
  });

  it('AI ไม่ถอนสงครามก่อน cancelMinHours | สงครามที่ผู้เล่นประกาศเองในเมือง auto → AI ไม่ถอน/ไม่รับสงบศึกแทนผู้เล่น', () => {
    warWorld({ k1: 14, k3: 60 });
    const byAi = executeCommand('K1', 'declareWar', { target: 'K2' }, { source: 'ai' });
    expect(K('K1').ai.memory.playerWars?.[byAi.data.warId]).toBeUndefined();
    manageWars(ctxNow(), 'K1'); // จำโอกาสตอนเริ่ม
    addPact(ctxNow(), 'K2', 'K3', 'alliance', 20);
    for (let h = 1; h < BALANCE.ai.war.cancelMinHours; h++) {
      gameState.minutes += 60;
      expect(manageWars(ctxNow(), 'K1')).not.toContain('cancel');
    }
    gameState.minutes += 60;
    expect(manageWars(ctxNow(), 'K1')).toContain('cancel');

    warWorld({ k1: 14, k3: 60 });
    const res = executeCommand('K1', 'declareWar', { target: 'K2' }, { source: 'player' });
    expect(res.ok).toBe(true);
    const warId = res.data.warId;
    expect(K('K1').ai.memory.playerWars[warId]).toBe(true);
    manageWars(ctxNow(), 'K1');
    addPact(ctxNow(), 'K2', 'K3', 'alliance', 20);
    gameState.minutes += 12 * 60;
    expect(manageWars(ctxNow(), 'K1')).not.toContain('cancel');
    // ทั้งระบบ (onHour ของ AI ทุกเมือง): ฝ่ายรับอาจยื่นสงบศึก แต่ AI ที่ดูแลเมืองผู้บุกไม่รับแทนผู้เล่น
    K('K2').resources.gold = 300;
    expect(evaluateProposal(ctxNow(), 'K1', { type: 'peace', from: 'K2', gold: 200, warId }).accept).toBe(false);
    simulation.runMinutes(6 * 60);
    expect(findWar(gameState, warId).status).toBe('declared');
    expect(executeCommand('K1', 'cancelWar', { warId }, { source: 'player' }).ok).toBe(true);
    expect(K('K1').ai.memory.playerWars?.[warId]).toBeUndefined();
  });

  it('ช่วงนับถอยหลัง ฝ่ายรับที่เสียเปรียบต้องการกองทัพ/ความปลอดภัยสูง และเหตุผลบอกเวลารบ', () => {
    warWorld({ k1: 30 });
    executeCommand('K1', 'declareWar', { target: 'K2' }, { source: 'ai' });
    const ctx = ctxNow();
    const s = perceive(ctx, 'K2');
    const needs = computeNeeds(ctx, s);
    expect(s.wars[0]).toMatchObject({ side: 'defender', main: true, enemy: 'K1' });
    expect(needs.military).toBeGreaterThanOrEqual(0.8);
    expect(needs.safety).toBeGreaterThanOrEqual(0.8);
    expect(needReason('military', s, ctx)).toMatch(/ชั่วโมงจะรบกับ/);
  });

  it('AI ขออาหารตอนอด: เมืองผู้เล่นได้รับข้อเสนอเหตุการณ์ไม่ถี่กว่า eventGapDays (รวมทุกผู้เสนอ)', () => {
    start({ kingdomIds: ['K1', 'K2', 'K3'] });
    K('K2').ai.mode = 'advisor';
    K('K2').resources.food = 2000;
    gameState.relations['K1-K2'] = 30;
    K('K1').resources.food = 0;
    const ctx = ctxNow();
    const s = perceive(ctx, 'K1');
    const ask = generateOptions(ctx, s, computeNeeds(ctx, s)).find((o) => o.type === 'propose' && o.params.type === 'help' && o.target === 'K2');
    expect(ask).toBeTruthy();
    const res = executeCommand('K1', 'propose', ask.params, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(res.data.queued).toBe(true);
    expect(K('K2').diplo.inbox.some((o) => o.type === 'help' && o.from === 'K1')).toBe(true);
    gameState.relations['K2-K3'] = 70;
    const again = executeCommand('K3', 'propose', { to: 'K2', type: 'alliance' }, { source: 'ai' });
    expect(again.ok).toBe(false);
    expect(again.reason).toContain('เพิ่งได้รับข้อเสนอ');
    const s2 = perceive(ctxNow(), 'K3');
    expect(generateOptions(ctxNow(), s2, computeNeeds(ctxNow(), s2)).some((o) => o.type === 'propose' && o.target === 'K2')).toBe(false);
    // ผู้เล่นยื่นถึงผู้เล่นได้ไม่จำกัด (ไม่ใช่เมือง AI)
    K('K3').ai.mode = 'advisor';
    expect(executeCommand('K3', 'propose', { to: 'K2', type: 'alliance' }).ok).toBe(true);
  });

  it('รวมหัวสกัดผู้นำ: เมืองที่ใกล้ชนะถูกปฏิเสธการค้า เป็นศัตรูร่วม และเป็นเป้าบุกแม้ไม่ใช่ศัตรู', () => {
    warWorld({ k1: 30 });
    K('K1').personality = 'monarchy';
    gameState.relations['K1-K2'] = 30;
    const ctx = ctxNow();
    let s = perceive(ctx, 'K1');
    expect(generateOptions(ctx, s, computeNeeds(ctx, s)).some((o) => o.type === 'declareWar')).toBe(false);
    K('K2').victoryProgress = { economy: { value: 100, streak: 6 } };
    s = perceive(ctx, 'K1');
    expect(s.victory.leader.kingdomId).toBe('K2');
    expect(generateOptions(ctx, s, computeNeeds(ctx, s)).some((o) => o.type === 'declareWar' && o.target === 'K2')).toBe(true);
    const verdict = evaluateProposal(ctx, 'K1', { type: 'trade', from: 'K2', give: { resource: 'gold', amount: 50 }, get: { resource: 'wood', amount: 1 } });
    expect(verdict.reasonKey).toBe('leader');
    expect(commonEnemy(ctx, 'K1', 'K3')).toBe('K2');
  });

  it('ระดับความยาก: hard คิดถี่กว่า easy เฉพาะเมือง AI | เมืองผู้เล่นใช้ normal เสมอ', () => {
    start({ kingdomIds: ['K1', 'K2'] });
    K('K1').ai.mode = 'advisor';
    const gap = (level) => {
      gameState.aiDifficulty = level;
      thinkNow('K2');
      return K('K2').ai.nextThinkAt - gameState.minutes;
    };
    expect(gap('hard')).toBeLessThan(gap('easy'));
    gameState.aiDifficulty = 'hard';
    expect(aiDifficultyOf(ctxNow(), K('K1'))).toBe('normal');
    expect(aiDifficultyOf(ctxNow(), K('K2'))).toBe('hard');
    gameState.aiDifficulty = 'nope';
    expect(aiDifficultyOf(ctxNow(), K('K2'))).toBe('normal');
  });

  it('สงครามของ AI ล้วนเล่นซ้ำได้ผลเดิม (seed เดิม) และ wars/pacts/ledger ไม่มีค่าเพี้ยน', () => {
    const run = () => {
      warWorld({ k1: 20 });
      K('K1').personality = 'empire';
      K('K2').resources.gold = 150;
      simulation.runMinutes(2 * DAY); // สงครามที่จบแล้วถูกลบหลัง keepEndedDays — 2 วันยังเห็นอยู่
      return JSON.stringify({ wars: gameState.wars, pacts: gameState.pacts, ledgers: Object.values(gameState.kingdoms).map((k) => k.diplo.ledger), rel: gameState.relations });
    };
    const a = run();
    expect(run()).toBe(a);
    expect(a).not.toMatch(/NaN|undefined/);
    expect(JSON.parse(a).wars.length).toBeGreaterThan(0);
  });
});
