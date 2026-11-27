// ผู้ดูแล: ผู้ช่วย3 — หน้าต่างกลาง (game/ui/modals.js) + หมวดการทูตที่ลงทะเบียนผ่าน registerModal (game/ui/diplomacy.js ของผู้ช่วย1)
// บนโลกจริงทุกระบบ: render ได้ทุกอาณาจักร / เปิดหน้าต่างไม่แก้ state และไม่ขยับ rng (ปุ่มใช้ canExecute = dryRun) / แท็บบันทึกเหตุการณ์ / โหมดออนไลน์
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gameState } from '@/game/core/state';
import { clearListeners } from '@/game/core/events';
import { pushEventLog } from '@/game/core/logs';
import { simulation } from '@/game/sim/Simulation';
import { registerAllSystems } from '@/game/sim/systems/index';
import { startLocalWorld } from '@/game/client/local';
import { setOnlineMode, setTransport } from '@/game/client/dispatch';
import { executeCommand } from '@/game/commands';
import * as economy from '@/game/sim/systems/economy';
import { MARKET_AMOUNTS, MARKET_RESOURCES, closeModal, openModal, openModalId, refreshOpenModal, registerModal } from '@/game/ui/modals';
import { DIPLO_IDS, DIPLO_MODALS, setVictorySource } from '@/game/ui/diplomacy';
import * as victorySys from '@/game/sim/systems/victory';

// หมวดการทูต (§21) = หน้าต่างของผู้ช่วย1 ที่ลงทะเบียนเข้าหน้าต่างกลาง (เหมือน events.js ตอนเปิดหน้า)
const DIPLO = Object.values(DIPLO_IDS);
const WINDOWS = ['graphModal', ...DIPLO, 'schoolModal', 'guildModal', 'shopModal', 'techModal', 'aiChatModal', 'eventsModal', 'aiLogsModal', 'helpModal'];

// document จำลองเท่าที่ modals.js ใช้ (ไม่มี canvas: กราฟข้ามการวาด)
const els = new Map();
const el = (id) => {
  if (id === 'statsChartCanvas') return null;
  if (!els.has(id)) {
    const hidden = new Set(['hidden']);
    els.set(id, { id, innerHTML: '', textContent: '', classList: { add: (c) => hidden.add(c), remove: (c) => hidden.delete(c), contains: (c) => hidden.has(c) } });
  }
  return els.get(id);
};
const body = () => els.get('genericModalBody')?.innerHTML ?? '';
const snapshot = (world) => JSON.stringify({ s: gameState, w: { grid: world.grid, agents: world.agents, monsters: world.monsters, drops: world.drops }, rng: simulation.rng.getState() });

let world;
beforeAll(() => {
  globalThis.document = { getElementById: el, querySelector: () => null, querySelectorAll: () => [] };
  clearListeners();
  registerAllSystems();
  setVictorySource(victorySys);
  for (const [id, render, title] of DIPLO_MODALS) registerModal(id, render, title);
  world = { grid: [], agents: [], monsters: [], drops: [] };
  simulation.attachWorld(world);
  startLocalWorld(world, { seed: 2805, mapSize: 28, kingdoms: ['K1', 'K2', 'K3', 'K4', 'K5'].map((id) => ({ id })) });
  simulation.runMinutes(3 * 1440);
});
afterAll(() => {
  setTransport(null);
  setOnlineMode(false);
  delete globalThis.document;
});

describe('ทุกหน้าต่าง', () => {
  it('render ได้ทุกอาณาจักร และไม่แก้ state/โลก/rng (รวม canExecute ของปุ่ม)', () => {
    for (const kId of Object.keys(gameState.kingdoms)) {
      gameState.activeKingdom = kId;
      for (const id of WINDOWS) {
        const before = snapshot(world);
        openModal(id);
        expect(body().length, `${id} ${kId}`).toBeGreaterThan(50);
        expect(els.get('genericModalTitle').textContent, id).not.toBe('ข้อมูล');
        expect(snapshot(world), `${id} ${kId} แก้ state`).toBe(before);
      }
    }
    gameState.activeKingdom = 'K1';
  });

  it('ปุ่มการทูต/ก่อสร้างที่กดไม่ได้มีเหตุผลจากคำสั่งจริงเป็น tooltip', () => {
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    const disabled = [...body().matchAll(/<button[^>]* disabled[^>]*>/g)].map(([tag]) => tag);
    for (const tag of disabled) expect(tag, tag).toMatch(/title="[^"]+"/);
    for (const id of DIPLO) {
      openModal(id);
      for (const [tag] of body().matchAll(/<button[^>]* disabled[^>]*>/g)) expect(tag, `${id} ${tag}`).toMatch(/title="[^"]+"/);
    }
  });
});

describe('หน้าต่างเหตุการณ์: แท็บอาณาจักรของคุณ / ทั้งโลก', () => {
  // 1 ผู้เล่น = 1 เมือง (§19): แท็บ "ของคุณ" = เมืองของผู้เล่น (playerKingdom) ไม่ใช่เมืองที่กำลังดู
  it('ค่าเริ่มต้นเปิดแท็บเมืองของผู้เล่น (แม้กำลังดูเมืองอื่น) ใช้ kingdomLogs และสลับแท็บได้ (เปิดซ้ำคงแท็บเดิม)', () => {
    gameState.playerKingdom = 'K2';
    gameState.activeKingdom = 'K3';
    pushEventLog('ทดสอบเหตุการณ์ของ K2', 'K2');
    pushEventLog('ทดสอบเหตุการณ์ของ K3', 'K3');
    openModal('eventsModal');
    expect(body()).toMatch(/aria-selected="true"[^>]*eventsModal:kingdom/);
    expect(body()).toContain('ทดสอบเหตุการณ์ของ K2');
    expect(body()).not.toContain('ทดสอบเหตุการณ์ของ K3');

    openModal('eventsModal:world');
    expect(openModalId()).toBe('eventsModal:world');
    expect(body()).toMatch(/aria-selected="true"[^>]*eventsModal:world/);
    expect(body()).toContain('ทดสอบเหตุการณ์ของ K3');
    refreshOpenModal();
    expect(body()).toMatch(/aria-selected="true"[^>]*eventsModal:world/);
    closeModal('genericModal');
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K1';
  });

  it('kingdomLogs เก็บได้ไม่หายแม้บันทึกทั้งโลกถูกเหตุการณ์อื่นดันออก', () => {
    gameState.playerKingdom = 'K4';
    gameState.activeKingdom = 'K4';
    pushEventLog('เหตุการณ์สำคัญของ K4', 'K4');
    for (let i = 0; i < 80; i++) pushEventLog(`เหตุการณ์ของ K5 #${i}`, 'K5');
    openModal('eventsModal');
    expect(body()).toContain('เหตุการณ์สำคัญของ K4');
    openModal('eventsModal:world');
    expect(body()).not.toContain('เหตุการณ์สำคัญของ K4');
    closeModal('genericModal');
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K1';
  });
});

describe('โหมดออนไลน์', () => {
  it('ผู้ชม (ไม่มีอาณาจักร) ไม่มีแท็บอาณาจักร | เจ้าของ K2 เห็นแท็บ "อาณาจักรของคุณ" แม้ดูแท็บเมืองอื่น', () => {
    setOnlineMode(true);
    setTransport(null);
    gameState.activeKingdom = 'K1';
    openModal('eventsModal');
    expect(body()).not.toContain('eventsModal:kingdom');

    setTransport({ kingdomId: 'K2', send() {} });
    openModal('eventsModal');
    expect(body()).toContain('อาณาจักรของคุณ');
    expect(body()).toContain('ทดสอบเหตุการณ์ของ K2');
    setTransport(null);
    setOnlineMode(false);
    closeModal('genericModal');
  });

  it('ยังไม่ได้ต่อเซิร์ฟเวอร์: ปุ่มสั่งการปิดทั้งหมดพร้อมข้อความรอเชื่อมต่อ', () => {
    setOnlineMode(true);
    setTransport(null);
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    const html = body();
    expect(html).toContain('ยังไม่ได้เชื่อมต่อโลกออนไลน์');
    const buttons = [...html.matchAll(/<button[^>]*>/g)].map(([tag]) => tag);
    expect(buttons.length).toBeGreaterThan(0);
    for (const tag of buttons) expect(tag, tag).toMatch(/ disabled/);
    setOnlineMode(false);
    closeModal('genericModal');
  });
});

// ตลาดกลาง: คำสั่ง market + marketQuote (ผู้ช้วย5) — ก่อนมี marketQuote หน้าต่างต้องไม่พังและไม่มีส่วนตลาด
const hasMarket = typeof economy.marketQuote === 'function';
const marketButtons = () => [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)]
  .filter(([, attrs]) => attrs.includes('&quot;market&quot;') || attrs.includes('"market"'))
  .map(([, attrs, label]) => ({ attrs, label, disabled: / disabled/.test(attrs), title: attrs.match(/title="([^"]*)"/)?.[1] ?? '' }));

describe('ตลาดกลางในหน้าต่างอาคาร', () => {
  it.skipIf(hasMarket)('ยังไม่มี marketQuote: หน้าต่างเปิดได้ปกติ ไม่มีส่วนตลาด', () => {
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    expect(body()).toContain('คลังทรัพยากร');
    expect(body()).not.toContain('ตลาดกลาง');
  });

  it.skipIf(!hasMarket)('ปุ่มซื้อ/ขายครบทุกทรัพยากร ราคาตรง marketQuote และปุ่มที่ปิดมีเหตุผล', () => {
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { ...k.resources };
    k.resources.gold = 0;
    k.resources.herbs = 0;
    openModal('shopModal');
    const buttons = marketButtons();
    // ทุกทรัพยากรมีปุ่มซื้อและขาย (ปุ่มที่ถูกตัดเหลือจำนวนเท่ากันไม่แสดงซ้ำ จำนวนปุ่มจึงไม่ตายตัว)
    for (const r of MARKET_RESOURCES) {
      expect(buttons.some((b) => b.attrs.includes(`&quot;${r}&quot;`) && b.attrs.includes('&quot;buy&quot;')), r).toBe(true);
      expect(buttons.some((b) => b.attrs.includes(`&quot;${r}&quot;`) && b.attrs.includes('&quot;sell&quot;')), r).toBe(true);
    }
    for (const b of buttons) if (b.disabled) expect(b.title, b.label).not.toBe('');
    // ไม่มีทอง → ซื้อไม่ได้ | ไม่มีสมุนไพร → ขายสมุนไพรไม่ได้
    for (const b of buttons.filter((x) => x.attrs.includes('&quot;buy&quot;'))) expect(b.disabled, b.label).toBe(true);
    for (const b of buttons.filter((x) => x.attrs.includes('&quot;sell&quot;') && x.attrs.includes('&quot;herbs&quot;'))) expect(b.disabled, b.label).toBe(true);
    Object.assign(k.resources, saved);
  });

  it.skipIf(!hasMarket)('ราคาบนปุ่มคือทองที่เปลี่ยนจริงเมื่อสั่ง (คำสั่งใช้ marketQuote ตัวเดียวกัน)', () => {
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { ...k.resources };
    k.resources.gold = 200;
    k.resources.food = 0;
    openModal('shopModal');
    const q = economy.marketQuote(gameState, 'K1', 'buy', 'food', MARKET_AMOUNTS[0]);
    expect(q.ok).toBe(true);
    const btn = marketButtons().find((b) => b.attrs.includes('&quot;buy&quot;') && b.attrs.includes('&quot;food&quot;') && b.attrs.includes(`:${MARKET_AMOUNTS[0]}}`));
    expect(btn.disabled).toBe(false);
    expect(btn.label).toContain(String(q.gold));
    const res = executeCommand('K1', 'market', { side: 'buy', resource: 'food', amount: MARKET_AMOUNTS[0] }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(200 - k.resources.gold).toBeCloseTo(q.gold, 5);
    Object.assign(k.resources, saved);
  });

  it.skipIf(!hasMarket)('ทองไม่พอซื้อ 10 แต่พอซื้อน้อยกว่า: ปุ่ม 10 ปิดพร้อมเหตุผล และมีปุ่ม "ซื้อสูงสุด N" ให้กด', () => {
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { ...k.resources };
    k.resources.gold = 5;
    k.resources.food = 0;
    const q10 = economy.marketQuote(gameState, 'K1', 'buy', 'food', MARKET_AMOUNTS[0]);
    expect(q10.ok).toBe(false);
    expect(q10.maxAmount).toBeGreaterThan(0);
    openModal('shopModal');
    const food = marketButtons().filter((b) => b.attrs.includes('&quot;food&quot;') && b.attrs.includes('&quot;buy&quot;'));
    const ten = food.find((b) => b.attrs.includes(`:${MARKET_AMOUNTS[0]}}`));
    expect(ten.disabled).toBe(true);
    expect(ten.title).toContain('ทองไม่พอ');
    const max = food.find((b) => b.label.startsWith(`ซื้อสูงสุด ${q10.maxAmount} `));
    expect(max, JSON.stringify(food.map((b) => b.label))).toBeTruthy();
    expect(max.disabled).toBe(false);
    const res = executeCommand('K1', 'market', { side: 'buy', resource: 'food', amount: q10.maxAmount }, { source: 'ai' });
    expect(res.ok).toBe(true);
    expect(k.resources.food).toBe(q10.maxAmount);
    Object.assign(k.resources, saved);
  });

  it.skipIf(!hasMarket)('ออนไลน์ดูอาณาจักรอื่น: ปุ่มตลาดปิดทั้งหมด', () => {
    setOnlineMode(true);
    setTransport({ kingdomId: 'K2', send() {} });
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    const buttons = marketButtons();
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b.disabled, b.label).toBe(true);
    setTransport(null);
    setOnlineMode(false);
    closeModal('genericModal');
  });
});

// เมืองใหญ่ 80–130 คน: โรงเรียน/กิลด์มีแท็บกรองรายชื่อ (เปิดซ้ำหลังสั่งคงแท็บเดิม)
describe('แท็บกรองรายชื่อ โรงเรียน / กิลด์', () => {
  const adultsOf = (kId) => world.agents.filter((a) => a.kingdom === kId && a.age >= 15);
  const childrenOf = (kId) => world.agents.filter((a) => a.kingdom === kId && a.age < 15);

  it('โรงเรียน: ค่าเริ่มต้น = ผู้ใหญ่ที่ยังไม่มีอาชีพ | แท็บ "มีอาชีพแล้ว" แสดงเฉพาะมืออาชีพ และ select เปิดซ้ำแท็บเดิม', () => {
    gameState.activeKingdom = 'K1';
    const adults = adultsOf('K1');
    expect(adults.length).toBeGreaterThan(1);
    const pro = adults[0];
    const saved = pro.profession;
    pro.profession = 'fisherman';
    const villager = adults.find((a) => a !== pro && (!a.profession || a.profession === 'villager'));

    openModal('schoolModal');
    expect(body()).toMatch(/aria-selected="true"[^>]*schoolModal:todo/);
    expect(body()).toContain(villager.name);
    expect(body()).not.toContain(`สายอาชีพของ ${pro.name}`);
    for (const kid of childrenOf('K1')) expect(body()).not.toContain(`สายอาชีพของ ${kid.name}"`);

    openModal('schoolModal:pro');
    expect(body()).toMatch(/aria-selected="true"[^>]*schoolModal:pro/);
    expect(body()).toContain(`สายอาชีพของ ${pro.name}`);
    expect(body()).not.toContain(`สายอาชีพของ ${villager.name}"`);
    expect(body()).toContain('data-reopen="schoolModal:pro"');

    openModal('schoolModal:all');
    for (const a of world.agents.filter((x) => x.kingdom === 'K1')) expect(body()).toContain(`สายอาชีพของ ${a.name}`);
    pro.profession = saved;
    closeModal('genericModal');
  });

  it('กิลด์: แท็บสมาชิก / ยังไม่อยู่กิลด์ แยกรายชื่อถูก และปุ่มรับเข้ากิลด์เปิดซ้ำแท็บเดิม', () => {
    gameState.activeKingdom = 'K1';
    const adults = adultsOf('K1');
    const member = adults[0];
    const saved = member.inGuild;
    member.inGuild = true;
    const other = adults.find((a) => !a.inGuild);

    openModal('guildModal:members');
    expect(body()).toMatch(/aria-selected="true"[^>]*guildModal:members/);
    expect(body()).toContain(member.name);
    expect(body()).not.toContain(`>${other.name} `);

    openModal('guildModal:recruit');
    expect(body()).toMatch(/aria-selected="true"[^>]*guildModal:recruit/);
    expect(body()).toContain(other.name);
    expect(body()).toContain('data-reopen="guildModal:recruit"');
    member.inGuild = saved;
    closeModal('genericModal');
  });
});

describe('โรงเรียน: ค่าจ้างมืออาชีพ', () => {
  it('จ่ายครบ = ป้ายปกติ | จ่ายไม่ครบ = เตือนว่าโบนัสอาชีพลดตามสัดส่วน | ไม่มีมืออาชีพ = ไม่แสดง', () => {
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    k.econ = k.econ || {};
    const saved = k.econ.wages;
    k.econ.wages = { due: 4, paid: 4, ratio: 1, workers: 8, unpaidDays: 0 };
    openModal('schoolModal');
    expect(body()).toContain('ค่าจ้างเมื่อคืน ทอง 4/4 (8 คน)');
    expect(body()).not.toContain('โบนัสอาชีพลดเหลือ');
    k.econ.wages = { due: 4, paid: 1, ratio: 0.25, workers: 8, unpaidDays: 2 };
    openModal('schoolModal');
    expect(body()).toContain('โบนัสอาชีพลดเหลือ 25%');
    expect(body()).toContain('ค้าง 2 วัน');
    k.econ.wages = { due: 0, paid: 0, ratio: 1, workers: 0, unpaidDays: 0 };
    openModal('schoolModal');
    expect(body()).not.toContain('ค่าจ้างเมื่อคืน');
    k.econ.wages = saved;
    closeModal('genericModal');
  });
});

// คิวข้อเสนอ (docs/ENGINE.md §17): ข้อเสนอที่รอผู้เล่นตอบ (kingdom.diplo.inbox) + ป้าย "รอ [ชื่อ] ตอบ" ฝั่งผู้เสนอ
describe('ข้อเสนอที่รอตอบ (คิวข้อเสนอ)', () => {
  const withInbox = (kId, inbox, fn) => {
    const k = gameState.kingdoms[kId];
    const saved = k.diplo;
    k.diplo = { ...(k.diplo || {}), inbox };
    try { fn(); } finally { k.diplo = saved; }
  };
  const offers = () => {
    const m = gameState.minutes;
    return [
      { id: 'offer_t1', type: 'trade', from: 'K2', terms: { type: 'trade', from: 'K2', give: { resource: 'food', amount: 20 }, get: { resource: 'wood', amount: 10 } }, createdAt: m, expiresAt: m + 720 },
      { id: 'offer_l1', type: 'land', from: 'K3', terms: { type: 'land', from: 'K3', tiles: 3, price: 40 }, createdAt: m, expiresAt: m + 300 },
    ];
  };
  const respondButtons = () => [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].filter(([, a]) => a.includes('&quot;respondOffer&quot;'));

  it('หน้าต่างเจรจาและการทูต: แสดงผู้เสนอ เนื้อหา เวลาที่เหลือ และปุ่มรับ/ปฏิเสธที่เปิดซ้ำหน้าต่างเดิม', () => {
    gameState.activeKingdom = 'K1';
    const k2 = gameState.kingdoms.K2.name, k3 = gameState.kingdoms.K3.name;
    withInbox('K1', offers(), () => {
      for (const id of [DIPLO_IDS.trade]) {
        // canExecute('respondOffer') ของผู้ช้วย6 ต้องไม่แก้ state/rng (เปิดหน้าต่างอย่างเดียว)
        const before = snapshot(world);
        openModal(id);
        expect(snapshot(world), `${id} แก้ state`).toBe(before);
        const html = body();
        expect(html, id).toContain('📨 ข้อเสนอที่รอคุณตอบ (2)');
        expect(html).toContain(`${k2} ให้อาหาร 20 แลกกับไม้ 10 ของเรา`);
        expect(html).toContain(`${k3} ขอซื้อที่ดินชายแดนของเรา 3 ช่อง ราคาทอง 40`);
        expect(html).toContain('สภาเมืองตัดสินแทนอีก 12 ชม.');
        expect(html).toContain('สภาเมืองตัดสินแทนอีก 5 ชม.');
        // เรียงตามเวลาที่จะหมด: ที่ดิน (5 ชม.) มาก่อนการค้า (12 ชม.)
        expect(html.indexOf('ขอซื้อที่ดินชายแดน')).toBeLessThan(html.indexOf('แลกกับไม้'));
        const btns = respondButtons();
        expect(btns.length).toBe(4);
        for (const [, attrs] of btns) {
          expect(attrs).toContain(`data-reopen="${id}"`);
          expect(/&quot;offerId&quot;:&quot;offer_(t1|l1)&quot;/.test(attrs)).toBe(true);
          if (/ disabled/.test(attrs)) expect(attrs).toMatch(/title="[^"]+"/);
        }
      }
    });
    closeModal('genericModal');
  });

  it('ไม่มีข้อเสนอ = ไม่มีส่วนนี้ | ออนไลน์ดูอาณาจักรอื่น = เห็นข้อเสนอแต่ไม่มีปุ่ม', () => {
    gameState.activeKingdom = 'K1';
    withInbox('K1', [], () => {
      openModal(DIPLO_IDS.trade);
      expect(body()).not.toContain('📨 ข้อเสนอที่รอ');
    });
    withInbox('K1', offers(), () => {
      setOnlineMode(true);
      setTransport({ kingdomId: 'K3', send() {} });
      openModal(DIPLO_IDS.trade);
      expect(body()).toContain(`📨 ข้อเสนอที่รอ ${gameState.kingdoms.K1.name} ตอบ (2)`);
      expect(respondButtons().length).toBe(0);
      setTransport(null);
      setOnlineMode(false);
    });
    closeModal('genericModal');
  });

  it('ฝั่งผู้เสนอ: การ์ดของอาณาจักรที่ยังไม่ตอบขึ้น "รอ [ชื่อ] ตอบ" | ข้อมูลเสีย/ไม่ครบไม่ทำให้หน้าต่างพัง', () => {
    gameState.activeKingdom = 'K1';
    const m = gameState.minutes;
    const k2 = gameState.kingdoms.K2.name;
    withInbox('K2', [{ id: 'offer_x', type: 'trade', from: 'K1', terms: { give: { resource: 'gold', amount: 5 }, get: { resource: 'stone', amount: 8 } }, createdAt: m, expiresAt: m + 120 }], () => {
      for (const id of [DIPLO_IDS.trade, DIPLO_IDS.relations]) {
        openModal(id);
        expect(body(), id).toContain(`📨 รอ ${k2} ตอบ (อีก 2 ชม.)`);
      }
    });
    withInbox('K1', [null, { id: 'bad' }, { id: 'odd', from: 'K2', type: 'mystery' }, 'x'], () => {
      openModal(DIPLO_IDS.trade);
      expect(body()).toContain('📨 ข้อเสนอที่รอคุณตอบ (1)');
      expect(body()).toContain('ส่งข้อเสนอ');
    });
    closeModal('genericModal');
  });
});

describe('ห้องสภา: แชทผู้เล่น (คำสั่ง say)', () => {
  it('ข้อความผู้เล่นขึ้น 👤 ชื่อผู้เล่น • อาณาจักร → [ผู้รับ] และ escape HTML | ข้อความ AI เหมือนเดิม', () => {
    const saved = gameState.aiChatLogs;
    const k1 = gameState.kingdoms.K1, k2 = gameState.kingdoms.K2;
    gameState.aiChatLogs = [
      { id: 'c1', kingdomId: 'K1', sender: k1.name, color: k1.hex, message: 'ขอแลกไม้หน่อย <b>ด่วน</b>', fromPlayer: true, author: 'Earth', to: 'K2', day: 2, minutes: 600 },
      { id: 'c2', kingdomId: 'K2', sender: k2.name, color: k2.hex, message: 'ได้เลย', replyTo: 'c1', day: 2, minutes: 610 },
    ];
    openModal('aiChatModal');
    const html = body();
    expect(html).toContain(`👤 Earth • ${k1.name}`);
    expect(html).toContain(`→ [${k2.name}]`);
    expect(html).toContain('&lt;b&gt;ด่วน&lt;/b&gt;');
    expect(html).not.toContain('<b>ด่วน</b>');
    expect(html).toContain(`ตอบ ${k1.name}`);
    gameState.aiChatLogs = saved;
    closeModal('genericModal');
  });
});

// คิวข้อเสนอของจริง (ผู้ช้วย6): AI ยื่นข้อเสนอถึงเมืองผู้เล่น → หน้าต่างแสดง → กดรับ (คำสั่งจริง) → ของย้ายจริง และหายจากคิว
describe('คิวข้อเสนอ: ครบวงจรกับคำสั่งจริง', () => {
  it('รอตอบ → ฝั่งผู้เสนอเห็น "รอ … ตอบ" → รับแล้วของย้ายจริง | ของไม่พอ = ปุ่มรับปิดพร้อมเหตุผล', () => {
    const k1 = gameState.kingdoms.K1, k2 = gameState.kingdoms.K2;
    const saved = { ai: k1.ai.enabled, r1: { ...k1.resources }, r2: { ...k2.resources }, d1: k1.diplo, d2: k2.diplo };
    k1.ai.enabled = false; // ผู้เล่นควบคุม → ข้อเสนอเข้าคิว
    k1.resources.wood = 50; k1.resources.food = 0;
    k2.resources.food = 50; k2.resources.wood = 0;
    const res = executeCommand('K2', 'trade', { to: 'K1', give: { resource: 'food', amount: 10 }, get: { resource: 'wood', amount: 5 } }, { source: 'ai' });
    expect(res.ok, res.reason).toBe(true);
    expect(res.data?.queued).toBe(true);
    const offerId = res.data.offerId;

    gameState.activeKingdom = 'K1';
    openModal(DIPLO_IDS.trade);
    expect(body()).toContain(`${k2.name} ให้อาหาร 10 แลกกับไม้ 5 ของเรา`);
    expect(body()).toContain('ถ้าไม่ตอบ สภาเมืองน่าจะ');
    const accept = [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].find(([, a, l]) => a.includes(offerId) && l.includes('รับ'));
    expect(accept, 'ปุ่มรับ').toBeTruthy();
    expect(accept[1]).not.toMatch(/ disabled/);

    gameState.activeKingdom = 'K2';
    openModal(DIPLO_IDS.trade);
    expect(body()).toContain(`📨 รอ ${k1.name} ตอบ`);

    // ไม้ไม่พอแล้ว → ปุ่มรับปิดพร้อมเหตุผลจากคำสั่งจริง
    gameState.activeKingdom = 'K1';
    k1.resources.wood = 0;
    openModal(DIPLO_IDS.trade);
    const blocked = [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].find(([, a, l]) => a.includes(offerId) && l.includes('รับ'));
    expect(blocked[1]).toMatch(/ disabled/);
    expect(blocked[1]).toMatch(/title="[^"]*ไม่พอ[^"]*"/);

    // ของพอแล้วกดรับจริง
    k1.resources.wood = 50;
    const answer = executeCommand('K1', 'respondOffer', { offerId, accept: true }, { source: 'ai' });
    expect(answer.ok, answer.reason).toBe(true);
    expect(k1.resources.food).toBe(10);
    expect(k1.resources.wood).toBe(45);
    openModal(DIPLO_IDS.trade);
    expect(body()).not.toContain('📨 ข้อเสนอที่รอคุณตอบ');

    Object.assign(k1, { diplo: saved.d1 }); Object.assign(k2, { diplo: saved.d2 });
    k1.ai.enabled = saved.ai;
    Object.assign(k1.resources, saved.r1); Object.assign(k2.resources, saved.r2);
    closeModal('genericModal');
  });
});

// บ้านอัปเกรด (docs/ENGINE.md §18): หน้าต่างอาคารแสดงบ้านตามระดับ + ปุ่มอัปเกรดจากคำสั่งจริง
describe('หน้าต่างอาคาร: บ้านอัปเกรด', () => {
  const housesOf = (kId) => world.grid.flat().filter((t) => t.building?.kingdom === kId && t.building.type === 'house').map((t) => t.building);
  const buttons = () => [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attrs, label]) => ({ attrs, label, disabled: / disabled/.test(attrs), title: attrs.match(/title="([^"]*)"/)?.[1] ?? '' }));

  it('แยกบ้านตามระดับ ปุ่มอัปเกรดทีละหลัง (id น้อยสุดของระดับนั้น) เปิดซ้ำหน้าต่างเดิม | ระดับที่ต้องมีเทคปิดพร้อมเหตุผล | รายการก่อสร้างไม่มีชนิดเดิม', () => {
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { r: { ...k.resources }, techs: k.techs, levels: housesOf('K1').map((h) => [h, h.level]) };
    const houses = housesOf('K1');
    expect(houses.length).toBeGreaterThan(0);
    for (const h of houses) h.level = 1;
    houses[houses.length - 1].level = 3;
    k.techs = (k.techs || []).filter((t) => t !== 'masonry');
    Object.assign(k.resources, { wood: 300, stone: 300, gold: 300 });
    openModal('shopModal');
    const html = body();
    expect(html).toContain(`🏠 บ้านในเมือง (${houses.length} หลัง`);
    expect(html).toContain('ระดับ 1 · บ้านไม้');
    // ระดับที่ยังไม่มีบ้านไม่ขึ้นเป็นการ์ด (ดูได้ในรายละเอียดระดับบ้านที่พับไว้)
    expect(html).not.toContain('ระดับ 4 · คฤหาสน์');
    expect(html).toContain('ระดับ 4 คฤหาสน์');
    expect(html).toContain('รายละเอียดระดับบ้าน');
    const ups = buttons().filter((b) => b.attrs.includes('&quot;upgradeBuilding&quot;'));
    const toTwo = ups.find((b) => b.label.includes('เป็นระดับ 2'));
    const lowest = [...houses].filter((h) => h.level === 1).sort((a, b) => String(a.id).localeCompare(String(b.id), 'en', { numeric: true }))[0];
    expect(toTwo.attrs).toContain(`&quot;buildingId&quot;:&quot;${lowest.id}&quot;`);
    expect(toTwo.disabled).toBe(false);
    expect(toTwo.attrs).toContain('data-reopen="shopModal"');
    const toFour = ups.find((b) => b.label.includes('เป็นระดับ 4'));
    expect(toFour.disabled).toBe(true);
    expect(toFour.title).toContain('ต้องวิจัย');
    // สร้างใหม่ได้เฉพาะ "house" ไม่มีปุ่มสร้างชนิดเดิม
    const builds = buttons().filter((b) => b.attrs.includes('&quot;build&quot;'));
    expect(builds.some((b) => b.attrs.includes('&quot;buildingType&quot;:&quot;house&quot;'))).toBe(true);
    for (const legacy of ['hut', 'stone_house', 'mansion']) expect(builds.some((b) => b.attrs.includes(`&quot;${legacy}&quot;`)), legacy).toBe(false);

    Object.assign(k.resources, saved.r);
    k.techs = saved.techs;
    for (const [h, lv] of saved.levels) h.level = lv;
    closeModal('genericModal');
  });

  it('ออนไลน์ดูอาณาจักรอื่น: ปุ่มอัปเกรดปิดทั้งหมด', () => {
    setOnlineMode(true);
    setTransport({ kingdomId: 'K2', send() {} });
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    const ups = buttons().filter((b) => b.attrs.includes('&quot;upgradeBuilding&quot;'));
    expect(ups.length).toBeGreaterThan(0);
    for (const b of ups) expect(b.disabled).toBe(true);
    setTransport(null);
    setOnlineMode(false);
    closeModal('genericModal');
  });
});

// ---------------------------------------------------------------------------
// §19: 1 ผู้เล่น = 1 เมือง (ดูเมืองอื่นอ่านอย่างเดียว) + หน้าต่างอาคารแยกแท็บ (UI แบบ A) + ปุ่มเลือกที่วาง
// ---------------------------------------------------------------------------
describe('ดูเมืองอื่น = อ่านอย่างเดียว (§19)', () => {
  const CONTROL_WINDOWS = ['shopModal', 'schoolModal', 'guildModal', DIPLO_IDS.relations, DIPLO_IDS.war, DIPLO_IDS.trade, 'techModal'];
  const cmdButtons = () => [...body().matchAll(/<button[^>]*data-action="(runCommand|pickBuildSite)"[^>]*>/g)].map(([tag]) => tag);

  it('ดูเมืองคู่แข่ง: ปุ่ม/ตัวเลือกสั่งงานทุกอันปิดพร้อมเหตุผล "ดูอยู่:" + ปุ่มกลับเมืองของฉัน | ดูเมืองตัวเอง: สั่งได้', () => {
    gameState.playerKingdom = 'K1';
    for (const id of CONTROL_WINDOWS) {
      gameState.activeKingdom = 'K2';
      openModal(id);
      for (const tag of cmdButtons()) {
        expect(tag, `${id} ${tag}`).toMatch(/ disabled/);
        expect(tag, `${id} ${tag}`).toMatch(/title="[^"]*ดูอยู่:/);
      }
      for (const [tag] of body().matchAll(/<select[^>]*data-change="runCommandWithValue"[^>]*>/g)) expect(tag, id).toMatch(/ disabled/);
      expect(body(), id).toContain('returnToMyKingdom');
      expect(body(), id).toContain(`data-reopen="${id}"`);
    }
    gameState.activeKingdom = 'K1';
    openModal('shopModal');
    expect(body()).not.toContain('returnToMyKingdom');
    expect(body()).not.toMatch(/ดูอยู่:/);
    expect(cmdButtons().filter((tag) => !/ disabled/.test(tag)).length).toBeGreaterThan(0);
    closeModal('genericModal');
  });
});

describe('หน้าต่างอาคารแยกแท็บ (ลิ้นชัก UI แบบ A)', () => {
  const MARKS = {
    build: ['🏗️ อาคารที่สร้างได้', '🏠 บ้านในเมือง', '📍 เลือกที่วาง'],
    people: ['👥 ประชากร', 'เชิญผู้อพยพ'],
    policy: ['⚖️ นโยบายเมือง'],
    storage: ['📦 คลังทรัพยากร'],
  };
  const ALL = Object.values(MARKS).flat();

  it('แต่ละแท็บมีเฉพาะส่วนของตัวเอง ปุ่มสั่งงานเปิดแท็บเดิมซ้ำ | ไม่มีแท็บ/แท็บไม่รู้จัก = ครบทุกส่วน | ไม่แก้ state', () => {
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K1';
    for (const [tab, marks] of Object.entries(MARKS)) {
      const before = snapshot(world);
      openModal(`shopModal:${tab}`);
      expect(snapshot(world), tab).toBe(before);
      for (const m of marks) expect(body(), `${tab} มี ${m}`).toContain(m);
      for (const m of ALL.filter((x) => !marks.includes(x))) expect(body(), `${tab} ไม่ควรมี ${m}`).not.toContain(m);
      for (const [, r] of body().matchAll(/data-reopen="([^"]+)"/g)) expect(r, tab).toBe(`shopModal:${tab}`);
      expect(openModalId()).toBe(`shopModal:${tab}`);
    }
    for (const id of ['shopModal', 'shopModal:unknown']) {
      openModal(id);
      for (const m of ALL) expect(body(), `${id} ${m}`).toContain(m);
    }
    closeModal('genericModal');
  });

  it('แท็บสร้าง: อาคารที่สร้างได้ตอนนี้ขึ้นก่อนอาคารที่ขาดของ | ปุ่มเลือกที่วางส่งชนิดอาคาร + แท็บเดิม และปิดเมื่อของไม่พอ', () => {
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { ...k.resources };
    Object.assign(k.resources, { wood: 40, stone: 0, gold: 0 });
    openModal('shopModal:build');
    const builds = [...body().matchAll(/<button[^>]*>ก่อสร้าง<\/button>/g)].map(([tag]) => !/ disabled/.test(tag));
    expect(builds.includes(true) && builds.includes(false)).toBe(true);
    expect(builds.indexOf(false)).toBeGreaterThan(builds.lastIndexOf(true));
    const picks = [...body().matchAll(/<button[^>]*data-action="pickBuildSite"[^>]*>/g)].map(([tag]) => tag);
    expect(picks.length).toBe(builds.length);
    for (const tag of picks) expect(tag.replace(/&quot;/g, '"')).toMatch(/data-args='?"?\[?.*shopModal:build/);
    expect(picks.filter((tag) => / disabled/.test(tag)).length).toBeGreaterThan(0);
    Object.assign(k.resources, saved);
    closeModal('genericModal');
  });
});

// แท็บโรงเรียนแบบการ์ดสั้น (หลัง playtest): การ์ดอาชีพ + ปุ่ม "ฝึก 1 คน" ที่ใช้คำสั่งจริง
describe('โรงเรียน: การ์ดอาชีพแบบสั้น', () => {
  const btns = () => [...body().matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(([, attrs, label]) => ({ attrs, label, disabled: / disabled/.test(attrs), title: attrs.match(/title="([^"]*)"/)?.[1] ?? '' }));
  const argsOf = (attrs) => JSON.parse(attrs.match(/data-args="([^"]*)"/)[1].replace(/&quot;/g, '"'));
  const trainButtons = () => btns().filter((b) => b.label.includes('ฝึก 1 คน'));
  const schools = () => world.grid.flat().filter((t) => t.building?.kingdom === 'K1' && t.building.type === 'school');

  it('ไม่มีโรงเรียน: ปุ่มฝึกปิดพร้อมเหตุผล | มีโรงเรียน: ฝึกผู้บริหารการคลังได้ทันทีด้วยคำสั่งจริง | อาชีพที่ขาดอาคารไปท้ายพร้อมเหตุผล', () => {
    gameState.playerKingdom = 'K1';
    gameState.activeKingdom = 'K1';
    const k = gameState.kingdoms.K1;
    const saved = { ...k.resources };
    expect(schools().length).toBe(0);
    openModal('schoolModal');
    expect(body()).toContain('🎓 สายอาชีพ');
    expect(trainButtons().length).toBe(8);
    for (const b of trainButtons()) {
      expect(b.disabled, b.attrs).toBe(true);
      expect(b.title).toContain('ต้องสร้างโรงเรียนก่อน');
    }
    // สร้างโรงเรียนแล้วเปิดใหม่
    Object.assign(k.resources, { wood: 300, stone: 300, gold: 300 });
    expect(executeCommand('K1', 'build', { buildingType: 'school' }, { source: 'player' }).ok).toBe(true);
    const before = snapshot(world);
    openModal('schoolModal');
    expect(snapshot(world)).toBe(before);
    const office = trainButtons().find((b) => b.attrs.includes('office'));
    expect(office.disabled, office.title).toBe(false);
    // อาชีพที่ฝึกได้ขึ้นก่อน: ปุ่มที่เปิดทั้งหมดอยู่หน้าปุ่มที่ปิด
    const states = trainButtons().map((b) => b.disabled);
    expect(states.indexOf(true)).toBeGreaterThan(states.lastIndexOf(false));
    const locked = trainButtons().find((b) => b.attrs.includes('fisherman'));
    if (locked.disabled) expect(locked.title).toMatch(/ท่าเรือ|เต็ม|ต้องมี/);
    // กดปุ่ม = ส่งคำสั่ง assignProfession ด้วย args ของปุ่ม (ชาวบ้านว่างคนแรก)
    const [type, params] = argsOf(office.attrs);
    expect(type).toBe('assignProfession');
    const res = executeCommand('K1', type, params, { source: 'player' });
    expect(res.ok, res.reason).toBe(true);
    expect(world.agents.find((a) => a.id === params.agentId).profession).toBe('office');
    expect(office.attrs).toContain('data-reopen="schoolModal:todo"');
    Object.assign(k.resources, saved);
    closeModal('genericModal');
  });
});
