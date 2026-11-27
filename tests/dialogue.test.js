// ผู้ดูแล: ผู้ช่วย2 — บทพูด/ความคิดภาษาไทย (game/ai/dialogue/**)
import { describe, expect, it } from 'vitest';
import { createRng } from '@/game/core/rng';
import { cloneDefaultState } from '@/game/core/state';
import { createKingdomObject } from '@/game/core/defaults';
import {
  CHAT_INTENTS, MAX_TOPIC_LENGTH, PLAYER_INTENTS, REPLY_INTENTS, TOPIC_KINDS, classifyPlayerText, composeChat, composeThought,
  replyToMessage, replyToTopic,
} from '@/game/ai/dialogue';
import { CHAT_TEMPLATES, REJECT_REASONS } from '@/game/ai/dialogue/chat';
import { DIPLO_TEXT_KEYS, diploText, relationReasons } from '@/game/ai/dialogue';
import { THOUGHT_CLOSERS, THOUGHT_TEMPLATES } from '@/game/ai/dialogue/thoughts';
import { TOPIC_TEMPLATES, classifyTopic } from '@/game/ai/dialogue/topics';
import { REPLY_TEMPLATES } from '@/game/ai/dialogue/replies';
import { PERSONALITY_IDS } from '@/game/ai/dialogue/text';
import { PROFESSIONS } from '@/game/config/professions';

const THAI = /[฀-๿]/;
const KNOWN_SLOTS = new Set(['me', 'self', 'addr', 'target', 'resource', 'amount', 'give', 'giveAmount', 'get', 'getAmount', 'building', 'tech',
  'profession', 'gained', 'gold', 'tiles', 'added', 'healed', 'tax', 'ration', 'loot', 'label', 'reason', 'reason2', 'topic', 'topicPhrase', 'food', 'sick',
  'offer', 'pop', 'happy', 'level', 'ally', 'enemy', 'wars', 'grudgeTiles', 'days', 'victoryTitle']);
const KINGDOM_BY_PERSONALITY = { monarchy: 'K1', republic: 'K2', federation: 'K3', merchant: 'K4', empire: 'K5' };

/** state 5 เมือง (K1..K5 = monarchy, republic, federation, merchant, empire) + ctx ของเมืองหนึ่ง */
function makeCtx(personality = 'monarchy', { seed = 1, state } = {}) {
  const s = state ?? cloneDefaultState();
  if (!state) {
    for (const id of ['K4', 'K5']) s.kingdoms[id] = createKingdomObject(id);
    s.relations = { 'K1-K2': 25, 'K1-K3': 35, 'K1-K4': 0, 'K1-K5': -10, 'K2-K3': 15, 'K2-K4': 10, 'K2-K5': 25, 'K3-K4': 5, 'K3-K5': 25, 'K4-K5': 0 };
  }
  const id = KINGDOM_BY_PERSONALITY[personality];
  return { state: s, kingdom: s.kingdoms[id], kingdomId: id, rng: createRng(seed), minutes: s.minutes };
}

const FULL_SLOTS = {
  target: 'K2', resource: 'wood', amount: 15, give: 'stone', giveAmount: 10, get: 'food', getAmount: 12, building: 'hut', tech: 'agriculture',
  profession: 'chef', gained: 6, gold: 15, tiles: 4, added: 3, healed: 2, tax: 15, ration: 'normal', loot: { gold: 12, food: 8 }, level: 3,
  ally: 'K3', wars: 2, grudgeTiles: 6, days: 10, kind: 'economy',
};

function expectPlainThai(text) {
  expect(typeof text).toBe('string');
  expect(text.length).toBeGreaterThan(0);
  expect([...text].length).toBeLessThanOrEqual(300);
  expect(text).toMatch(THAI);
  expect(text).not.toMatch(/[{}<>]|undefined|null|NaN/);
  expect(text).not.toMatch(/\s{2,}/);
  expect(text).toBe(text.trim());
}

function allTemplateStrings() {
  const out = [];
  for (const table of [CHAT_TEMPLATES, THOUGHT_TEMPLATES, TOPIC_TEMPLATES, REPLY_TEMPLATES]) {
    for (const entry of Object.values(table)) for (const list of Object.values(entry)) out.push(...list);
  }
  for (const list of Object.values(THOUGHT_CLOSERS)) out.push(...list);
  return out;
}

describe('เทมเพลต', () => {
  it('ไม่มี HTML และใช้เฉพาะช่องที่รู้จัก (กันพิมพ์ชื่อช่องผิด)', () => {
    const templates = allTemplateStrings();
    expect(templates.length).toBeGreaterThan(250);
    for (const t of templates) {
      expect(t, t).not.toMatch(/[<>]/);
      for (const [, name] of t.matchAll(/\{(\w+)\}/g)) expect(KNOWN_SLOTS.has(name), `${name} ใน "${t}"`).toBe(true);
    }
  });

  it('รองรับ intent ทั้งหมดที่ตกลงกับผู้ช้วย6', () => {
    const agreed = ['greet', 'smalltalk', 'propose_trade', 'accept_trade', 'reject_trade', 'propose_land', 'accept_land', 'reject_land', 'gift', 'thank',
      'offer_help', 'ally', 'warn', 'threaten', 'conquer_win', 'conquer_lose', 'condemn', 'complain_food', 'complain_crowded', 'complain_unrest',
      'announce_build', 'announce_research', 'announce_festival', 'announce_immigrant', 'announce_heal', 'announce_policy', 'celebrate', 'winter_prep',
      'monster_alert', 'monster_victory', 'defend_win', 'peace', 'declare_war', 'announce_land', 'announce_training', 'neutral',
      'market_buy', 'market_sell', 'complain_wages', 'offer_accepted', 'offer_declined', 'offer_expired', 'announce_upgrade'];
    for (const intent of agreed) expect(CHAT_INTENTS, intent).toContain(intent);
  });
});

describe('composeChat', () => {
  it('ทุก intent × ทุกบุคลิก ได้ข้อความไทยล้วนที่เติมครบ', () => {
    for (const p of PERSONALITY_IDS) {
      for (const intent of CHAT_INTENTS) {
        for (let seed = 1; seed <= 6; seed++) {
          const text = composeChat(makeCtx(p, { seed }), intent, FULL_SLOTS);
          expect(text, `${p}/${intent}`).not.toBeNull();
          expectPlainThai(text);
        }
      }
    }
  });

  it('intent ไม่รู้จัก หรือขาดช่องที่ต้องใช้ → null', () => {
    const ctx = makeCtx();
    expect(composeChat(ctx, 'dance', FULL_SLOTS)).toBeNull();
    expect(composeChat(ctx, 'propose_trade', { target: 'K2' })).toBeNull();
    expect(composeChat(ctx, 'gift', { target: 'K2' })).toBeNull();
    expect(composeChat(ctx, 'announce_build', {})).toBeNull();
    expect(composeChat(ctx, 'warn', {})).toBeNull();
  });

  it('แปลงรหัสเป็นชื่อไทย: เมือง ทรัพยากร อาคาร เทค อาชีพ ปันส่วน', () => {
    const ctx = makeCtx('monarchy');
    expect(composeChat(ctx, 'warn', { target: 'K2' })).toContain('Solis');
    const gift = composeChat(makeCtx('federation'), 'gift', { target: 'K1', resource: 'wood', amount: 15.4 });
    expect(gift).toContain('ไม้');
    expect(gift).toContain('15');
    for (let seed = 1; seed <= 5; seed++) {
      const b = composeChat(makeCtx('republic', { seed }), 'announce_build', { building: 'hut' });
      expect(b).toContain('กระท่อมไม้');
      expect(b).not.toMatch(/hut|🏠|ไม่จำกัด/);
    }
    expect(composeChat(ctx, 'announce_research', { tech: 'agriculture' })).toContain('เกษตรกรรมขั้นสูง');
    expect(composeChat(ctx, 'announce_training', { profession: 'chef' })).toContain(PROFESSIONS.chef.title); // ชื่ออาชีพจาก config (ผู้ช้วย5)
    const texts = Array.from({ length: 20 }, (_, i) => composeChat(makeCtx('merchant', { seed: i }), 'announce_policy', { tax: 12, ration: 'generous' }));
    expect(texts.some((t) => t.includes('อิ่มหนำ'))).toBe(true);
    expect(texts.join(' ')).not.toContain('ฟุ่มเฟือย');
    expect(texts.join(' ')).not.toContain('generous');
  });

  it('รับ give/get แบบ object ตามรูปแบบคำสั่ง trade ได้ด้วย', () => {
    const t = composeChat(makeCtx('merchant'), 'propose_trade', { target: 'K1', give: { resource: 'wood', amount: 20 }, get: { resource: 'gold', amount: 5 } });
    expect(t).toMatch(/ไม้/);
    expect(t).toMatch(/ทอง/);
  });

  it('ปฏิเสธตามเหตุผล (reason) ใช้ประโยคเฉพาะ และ condemn ที่ป้องกันได้ใช้ประโยค defend_win', () => {
    for (let seed = 1; seed <= 8; seed++) {
      expect(composeChat(makeCtx('republic', { seed }), 'reject_trade', { target: 'K1', reason: 'capacity' })).toMatch(/คลัง|โกดัง/);
      expect(composeChat(makeCtx('republic', { seed }), 'reject_land', { target: 'K1', reason: 'need' })).toMatch(/ที่ดิน/);
      const defend = composeChat(makeCtx('federation', { seed }), 'condemn', { target: 'K5', won: true });
      expect(CHAT_TEMPLATES.condemn.any.some((tpl) => defend.startsWith(tpl.slice(0, 6)))).toBe(false);
    }
    expect(composeChat(makeCtx('republic'), 'reject_trade', { target: 'K1', reason: 'weird' })).not.toBeNull();
  });

  it('ตลาดกลาง: ซื้อ/ขายบอกทรัพยากรเป็นคำไทย และขาด slot ที่ต้องใช้ → null', () => {
    for (let seed = 1; seed <= 8; seed++) {
      for (const p of PERSONALITY_IDS) {
        const buy = composeChat(makeCtx(p, { seed }), 'market_buy', { resource: 'food', amount: 20, gold: 18 });
        expect(buy).toContain('อาหาร');
        expect(buy).not.toContain('food');
        const sell = composeChat(makeCtx(p, { seed }), 'market_sell', { resource: 'stone', amount: 30, gold: 12 });
        expect(sell).toContain('หิน');
      }
    }
    expect(composeChat(makeCtx('merchant'), 'market_buy', {})).toBeNull();
    expect(replyToMessage(makeCtx('federation'), { kingdomId: 'K1', sender: 'K1', message: 'x', intent: 'market_buy' }).intent).toBe('neutral');
  });

  it('ตลาดกลาง purpose build: ทองเหลือซื้อวัสดุมาสร้าง ไม่ใช้น้ำเสียงขาดแคลน และเมืองอื่นตอบแบบชื่นชม', () => {
    const SHORTAGE = /ไม่พอ|ขาดแคลน|ลำบาก|ไม่ต้องเป็นห่วง/;
    const withBuilding = [];
    for (let seed = 1; seed <= 10; seed++) {
      for (const p of PERSONALITY_IDS) {
        const t = composeChat(makeCtx(p, { seed }), 'market_buy', { resource: 'stone', amount: 30, gold: 36, purpose: 'build', building: 'stone_house' });
        expectPlainThai(t);
        expect(t).toContain('หิน');
        expect(t).not.toMatch(SHORTAGE);
        withBuilding.push(t);
        const noBuilding = composeChat(makeCtx(p, { seed }), 'market_buy', { resource: 'wood', amount: 20, gold: 15, purpose: 'build' });
        expectPlainThai(noBuilding);
        expect(noBuilding).not.toMatch(SHORTAGE);
      }
    }
    expect(withBuilding.some((t) => t.includes('บ้านหิน'))).toBe(true);
    // ไม่มี purpose = ซื้อเพราะขาดแคลน (ประโยคเดิม)
    const shortage = Array.from({ length: 20 }, (_, i) => composeChat(makeCtx('monarchy', { seed: i }), 'market_buy', { resource: 'food', amount: 20, gold: 15 }));
    expect(shortage.some((t) => SHORTAGE.test(t))).toBe(true);
    expect(shortage.join(' ')).not.toContain('มาสร้าง');

    const from = (extra) => ({ kingdomId: 'K1', sender: 'K1', message: 'x', ...extra });
    expect(replyToMessage(makeCtx('merchant'), from({ intent: 'market_buy', purpose: 'build' })).intent).toBe('congratulate');
    expect(replyToMessage(makeCtx('merchant'), from({ intent: 'market_buy_build' })).intent).toBe('congratulate');
    expect(replyToMessage(makeCtx('merchant'), from({ intent: 'market_buy' })).intent).toBe('neutral');
    const hostile = makeCtx('republic');
    hostile.state.relations['K1-K2'] = -50;
    expect(replyToMessage(hostile, from({ intent: 'market_buy_build' })).intent).toBe('neutral');
  });

  it('ของที่ยึดได้ (loot) เขียนเป็นภาษาไทย', () => {
    const texts = Array.from({ length: 30 }, (_, i) => composeChat(makeCtx('monarchy', { seed: i }), 'conquer_win', { target: 'K2', gained: 5, loot: { gold: 12, food: 8 } }));
    expect(texts.some((t) => t.includes('ทอง 12 และอาหาร 8'))).toBe(true);
  });

  it('seed เดิมได้ข้อความเดิม (เล่นซ้ำได้) และ seed ต่างกันได้หลายแบบ', () => {
    expect(composeChat(makeCtx('empire', { seed: 7 }), 'greet', { target: 'K1' })).toBe(composeChat(makeCtx('empire', { seed: 7 }), 'greet', { target: 'K1' }));
    const variants = new Set(Array.from({ length: 30 }, (_, i) => composeChat(makeCtx('empire', { seed: i }), 'greet', { target: 'K1' })));
    expect(variants.size).toBeGreaterThanOrEqual(4);
  });

  it('ไม่พูดประโยคเดิมหรือขึ้นต้นเหมือนประโยคล่าสุดของตัวเองซ้ำ', () => {
    const ctx = makeCtx('merchant', { seed: 3 });
    let prev = null;
    for (let i = 0; i < 15; i++) {
      const text = composeChat(ctx, 'greet', { target: 'K2' });
      if (prev) {
        expect(text).not.toBe(prev);
        expect([...text].slice(0, 12).join('')).not.toBe([...prev].slice(0, 12).join(''));
      }
      ctx.state.aiChatLogs.unshift({ kingdomId: ctx.kingdom.id, message: text });
      prev = text;
    }
  });

  it('ชื่อเมืองที่มีอักขระควบคุม/ยาวเกิน ถูกทำความสะอาด (ข้อความยังเป็นข้อความล้วน)', () => {
    const ctx = makeCtx('monarchy');
    ctx.state.kingdoms.K2.name = `<b>Evil</b>‮${'x'.repeat(80)}`;
    const t = composeChat(ctx, 'warn', { target: 'K2' });
    expect(t).not.toContain('‮');
    expect(t).not.toMatch(/x{41}/);
  });
});

describe('composeThought', () => {
  const decision = { action: 'build', params: { buildingType: 'farm' }, label: 'สร้างแปลงเกษตร', reasons: ['อาหารเหลือน้อย', 'คนเกินเตียง 3 คน'], needs: { food: 0.9 } };

  it('มีวลีการกระทำและเหตุผล ไม่แสดงชื่อคำสั่งดิบ ทุกบุคลิก', () => {
    for (const p of PERSONALITY_IDS) {
      for (let seed = 1; seed <= 10; seed++) {
        const t = composeThought(makeCtx(p, { seed }), decision);
        expectPlainThai(t);
        expect(t).toContain('สร้างแปลงเกษตร');
        expect(t).toContain('อาหารเหลือน้อย');
        expect(t).not.toMatch(/\bbuild\b|farm/);
      }
    }
  });

  it('ไม่มีเหตุผล / ไม่มี label ก็ยังได้ประโยคที่อ่านรู้เรื่อง', () => {
    const t1 = composeThought(makeCtx('empire'), { action: 'research', label: 'วิจัยเกษตรกรรมขั้นสูง', reasons: [] });
    expectPlainThai(t1);
    expect(t1).toContain('วิจัยเกษตรกรรมขั้นสูง');
    const t2 = composeThought(makeCtx('republic'), { action: 'wait', reasons: ['ไม่มีอะไรเร่งด่วน'] });
    expectPlainThai(t2);
    expectPlainThai(composeThought(makeCtx('republic'), undefined));
  });

  it('ความต้องการเร่งด่วนถูกพูดถึงบ้าง และไม่คิดประโยคเดิมซ้ำติดกัน', () => {
    const ctx = makeCtx('monarchy', { seed: 11 });
    const seen = [];
    for (let i = 0; i < 12; i++) {
      const t = composeThought(ctx, decision);
      if (seen.length) expect(t).not.toBe(seen.at(-1));
      ctx.state.aiLogs.unshift({ kingdomId: ctx.kingdom.id, thought: t });
      seen.push(t);
    }
    expect(seen.some((t) => t.includes('เรื่องปากท้องรอไม่ได้'))).toBe(true);
  });
});

describe('replyToTopic', () => {
  it('จับประเภทหัวข้อจากคำสำคัญไทย/อังกฤษ (เลี่ยงคำที่ทำให้นับผิด)', () => {
    expect(classifyTopic('มาค้าขายกันเถอะ')).toBe('trade');
    expect(classifyTopic('Let us trade wood')).toBe('trade');
    expect(classifyTopic('ประกาศสงครามกับเพื่อนบ้าน')).toBe('war');
    expect(classifyTopic('บุกยึดดินแดนชายแดน')).toBe('war');
    expect(classifyTopic('สุขภาพของชาวเมือง')).toBe('health');
    expect(classifyTopic('อาหารไม่พอกิน')).toBe('food');
    expect(classifyTopic('ข่าวล่าสุดของเพื่อนบ้าน')).toBe('general');
    expect(classifyTopic('ฝนตกหนักมาก')).toBe('season');
    expect(TOPIC_KINDS).toContain('general');
  });

  it('ความรู้สึกตามบุคลิก: สงคราม empire เห็นด้วย federation ค้าน', () => {
    const empire = replyToTopic(makeCtx('empire'), 'เราควรทำสงครามไหม');
    const fed = replyToTopic(makeCtx('federation'), 'เราควรทำสงครามไหม');
    expect(empire).toMatchObject({ topicKind: 'war', intent: 'agree' });
    expect(fed).toMatchObject({ topicKind: 'war', intent: 'disagree' });
    expect(empire.sentiment).toBeGreaterThan(0.25);
    expect(fed.sentiment).toBeLessThan(-0.25);
    for (const r of [empire, fed]) {
      expectPlainThai(r.text);
      expect(r.sentiment).toBeGreaterThanOrEqual(-1);
      expect(r.sentiment).toBeLessThanOrEqual(1);
    }
    expect(replyToTopic(makeCtx('merchant'), 'เปิดตลาดค้าขาย').intent).toBe('agree');
    expect(replyToTopic(makeCtx('republic'), 'ขึ้นภาษี').intent).toBe('disagree');
  });

  it('เมืองที่ขาดอาหารจริงตอบเรื่องอาหารด้วยท่าทีกังวล', () => {
    const ctx = makeCtx('monarchy');
    ctx.kingdom.resources.food = 5;
    ctx.kingdom.pop = 8;
    const r = replyToTopic(ctx, 'อาหารพอไหม');
    expect(r.intent).toBe('concern');
    expect(r.sentiment).toBeGreaterThanOrEqual(0.3);
    expectPlainThai(r.text);
  });

  it('หัวข้อยาว/มีอักขระควบคุม ถูกตัดไม่เกิน 200 ตัวอักษร และยกมาพูดแบบย่อ', () => {
    const long = `‮${'ภาษี'.repeat(150)}\n\t<script>`;
    const r = replyToTopic(makeCtx('republic'), long);
    expect([...r.topic].length).toBeLessThanOrEqual(MAX_TOPIC_LENGTH);
    expect(r.topic).not.toMatch(/[‮\n\t]/);
    expectPlainThai(r.text.replace(/<script>/g, ''));
    const quoted = /"([^"]*)"/.exec(r.text)?.[1];
    if (quoted) expect([...quoted].length).toBeLessThanOrEqual(40);
  });

  it('หัวข้อว่างได้คำตอบกลางๆ', () => {
    const r = replyToTopic(makeCtx('merchant'), '   ');
    expect(r).toMatchObject({ intent: 'neutral', sentiment: 0, topicKind: 'general', topic: '' });
    expectPlainThai(r.text);
  });
});

describe('replyToMessage', () => {
  const msg = (kingdomId, intent, message = 'ข้อความ') => ({ kingdomId, sender: kingdomId, message, intent });

  it('ไม่ตอบข้อความของตัวเอง และไม่ตอบถ้าไม่รู้ว่าใครส่ง', () => {
    const ctx = makeCtx('monarchy');
    expect(replyToMessage(ctx, msg('K1', 'greet'))).toBeNull();
    expect(replyToMessage(ctx, { intent: 'greet', message: 'hi' })).toBeNull();
    expect(replyToMessage(ctx, null)).toBeNull();
  });

  it('ตอบตาม intent ขาเข้า ความสัมพันธ์ และบุคลิก', () => {
    const greet = replyToMessage(makeCtx('monarchy'), msg('K2', 'greet'));
    expect(greet.intent).toBe('greet_back');
    expect(greet.text).toContain('Solis');

    expect(replyToMessage(makeCtx('empire'), msg('K1', 'threaten')).intent).toBe('defy');
    expect(replyToMessage(makeCtx('federation'), msg('K1', 'threaten')).intent).toBe('apologize');
    expect(replyToMessage(makeCtx('republic'), msg('K1', 'gift')).intent).toBe('thank');
    expect(replyToMessage(makeCtx('republic'), msg('K1', 'propose_trade')).intent).toBe('neutral');
    expect(replyToMessage(makeCtx('republic'), msg('K1', 'announce_build')).intent).toBe('congratulate');
    expect(replyToMessage(makeCtx('republic'), msg('K1', 'something_new')).intent).toBe('neutral');

    const hostile = makeCtx('republic');
    hostile.state.relations['K1-K2'] = -60;
    expect(replyToMessage(hostile, msg('K1', 'propose_trade')).intent).toBe('reject');
    expect(replyToMessage(hostile, msg('K1', 'greet')).intent).toBe('neutral');
  });

  it('เมืองที่อาหารเหลือเสนอช่วยเมืองที่บ่นเรื่องอาหาร', () => {
    const rich = makeCtx('federation');
    rich.kingdom.resources.food = 200;
    const r = replyToMessage(rich, msg('K1', 'complain_food'));
    expect(r.intent).toBe('offer_help');
    expect(r.text).toContain('อาหาร');
    expect(r.text).toContain('20');
    const poor = makeCtx('federation');
    poor.kingdom.resources.food = 10;
    expect(replyToMessage(poor, msg('K1', 'complain_food')).intent).toBe('neutral');
  });

  it('intent ขาออกอยู่ในรายชื่อ REPLY_INTENTS และข้อความเป็นไทยล้วนทุกกรณี', () => {
    for (const p of PERSONALITY_IDS) {
      for (const incoming of [...CHAT_INTENTS, ...PLAYER_INTENTS, 'unknown']) {
        const ctx = makeCtx(p, { seed: 5 });
        const from = ctx.kingdom.id === 'K1' ? 'K2' : 'K1';
        const r = replyToMessage(ctx, msg(from, incoming, `ข่าวจาก ${ctx.kingdom.name}`));
        expect(r, `${p}/${incoming}`).not.toBeNull();
        expect(REPLY_INTENTS).toContain(r.intent);
        expectPlainThai(r.text);
      }
    }
  });
});

describe('classifyPlayerText (แชทผู้เล่น ENGINE.md §17)', () => {
  const state = makeCtx().state; // K1..K5 = Aurora, Solis, Sylva, Nova, Ares
  const cases = [
    ['สวัสดี Solis', { intent: 'greet', target: 'K2' }],
    ['hello there', { intent: 'greet' }],
    ['ขอบคุณสำหรับไม้นะ Aurora', { intent: 'thank', target: 'K1' }],
    ['ขอบคุณที่ช่วย', { intent: 'thank' }],
    ['มาแลกไม้กับอาหารกันไหม', { intent: 'propose_trade' }],
    ['ขอซื้อที่ดินหน่อย', { intent: 'propose_land' }],
    ['ช่วยด้วย ขาดอาหาร', { intent: 'complain_food' }],
    ['ช่วยด้วย', { intent: 'ask_help' }],
    ['ระวังไว้ให้ดี Ares', { intent: 'warn', target: 'K5' }],
    ['ระวังมอนสเตอร์', { intent: 'monster_alert' }],
    ['มีแมงป่องยักษ์โผล่ทางทิศใต้', { intent: 'monster_alert' }], // ธีมโอเอซิส (§20)
    ['หนอนทรายบุกแล้ว', { intent: 'monster_alert' }], // มีคำว่าบุก แต่ไม่ได้เอ่ยชื่ออาณาจักร = เตือนภัย
    ['มังกรโจมตีเมืองเรา', { intent: 'monster_alert' }],
    ['เห็นภูตกระบองเพชรแถวเนินทราย', { intent: 'monster_alert' }],
    ['เราจะบุกยึด Sylva', { intent: 'threaten', target: 'K3' }],
    ['we will attack you', { intent: 'threaten' }],
    ['เราจะไม่บุกใคร', { intent: 'peace' }],
    ['อย่าทำสงครามกันเลย', { intent: 'peace' }],
    ['ขอโทษนะ', { intent: 'peace' }],
    ['มาเป็นพันธมิตรกัน', { intent: 'ally' }],
    ['เก่งมาก Nova', { intent: 'praise', target: 'K4' }],
    ['Solis โง่มาก', { intent: 'insult', target: 'K2' }],
    ['เป็นไงบ้าง', { intent: 'ask_news' }],
    ['asdfgh', { intent: 'chat' }],
    ['', { intent: 'chat' }],
  ];
  it.each(cases)('"%s"', (text, expected) => {
    expect(classifyPlayerText(text, state)).toEqual(expected);
  });

  it('ผลแน่นอน ใช้ชื่อปัจจุบัน และเลือกชื่อที่ถูกเอ่ยก่อน', () => {
    expect(classifyPlayerText('สวัสดี Solis', state)).toEqual(classifyPlayerText('สวัสดี Solis', state));
    expect(classifyPlayerText('SOLIS กับ Aurora', state).target).toBe('K2');
    const renamed = structuredClone(state);
    renamed.kingdoms.K2.name = 'ทองคำ';
    expect(classifyPlayerText('สวัสดี ทองคำ', renamed)).toEqual({ intent: 'greet', target: 'K2' });
    expect(classifyPlayerText('สวัสดี Solis', renamed)).toEqual({ intent: 'greet' });
    expect(classifyPlayerText('สวัสดี', undefined)).toEqual({ intent: 'greet' });
    for (const [, r] of cases) expect(PLAYER_INTENTS).toContain(r.intent);
  });

  it('AI ตอบข้อความผู้เล่นตาม intent', () => {
    const from = (intent) => ({ kingdomId: 'K1', sender: 'ผู้เล่น', message: 'x', intent, fromPlayer: true });
    expect(replyToMessage(makeCtx('republic'), from('praise')).intent).toBe('thank');
    expect(replyToMessage(makeCtx('republic'), from('ask_help')).intent).toBe('agree');
    const news = replyToMessage(makeCtx('monarchy', { seed: 3 }), { ...from('ask_news'), kingdomId: 'K2' });
    expect(news.intent).toBe('neutral');
    expectPlainThai(news.text);
    expect(replyToMessage(makeCtx('empire'), from('insult')).intent).toBe('defy');
    expect(replyToMessage(makeCtx('federation'), from('insult')).intent).toBe('neutral');
    expect(replyToMessage(makeCtx('republic'), from('chat')).intent).toBe('neutral');
  });

  it('ข้อความของผู้เล่นไม่นับตอนกันพูดซ้ำ', () => {
    const ctx = makeCtx('merchant', { seed: 2 });
    const first = composeChat(ctx, 'greet', { target: 'K2' });
    ctx.state.aiChatLogs.unshift({ kingdomId: ctx.kingdom.id, message: first, fromPlayer: true });
    expect(composeChat(makeCtx('merchant', { seed: 2, state: ctx.state }), 'greet', { target: 'K2' })).toBe(first);
  });
});

describe('ผลของข้อเสนอในคิว (ENGINE.md §17)', () => {
  it('ตอบรับ/ปฏิเสธ/หมดเวลา บอกชนิดข้อเสนอเป็นคำไทย และหมดเวลาแยกตามผลที่สภาเมืองตัดสิน', () => {
    for (let seed = 1; seed <= 8; seed++) {
      for (const p of PERSONALITY_IDS) {
        const ctx = () => makeCtx(p, { seed });
        expectPlainThai(composeChat(ctx(), 'offer_accepted', { target: 'K2', kind: 'trade' }));
        expectPlainThai(composeChat(ctx(), 'offer_declined', { target: 'K2', kind: 'land' }));
        expect(composeChat(ctx(), 'offer_expired', { target: 'K2', kind: 'trade', accepted: true })).toMatch(/สภาเมือง/);
        expect(composeChat(ctx(), 'offer_expired', { target: 'K2', kind: 'land', accepted: false })).toMatch(/ปฏิเสธ|ไม่รับ/);
        expect(composeChat(ctx(), 'offer_expired', { target: 'K2' })).toMatch(/หมดเวลา/);
      }
    }
    const declined = Array.from({ length: 20 }, (_, i) => composeChat(makeCtx('monarchy', { seed: i }), 'offer_declined', { target: 'K2', kind: 'land' }));
    expect(declined.some((t) => t.includes('ข้อเสนอซื้อที่ดิน'))).toBe(true);
    expect(composeChat(makeCtx(), 'offer_declined', {})).toBeNull();
  });
});

describe('announce_upgrade (บ้านอัปเกรด ENGINE.md §18)', () => {
  it('ประกาศอัปเกรดบ้านเป็นระดับ N ทุกระบอบ ไม่มีชื่อรหัสอังกฤษ และเมืองอื่นแสดงความยินดี', () => {
    for (let seed = 1; seed <= 8; seed++) {
      for (const p of PERSONALITY_IDS) {
        const t = composeChat(makeCtx(p, { seed }), 'announce_upgrade', { building: 'house', level: 3 });
        expectPlainThai(t);
        expect(t).toContain('ระดับ 3');
        expect(t).not.toMatch(/house|upgradeBuilding/);
      }
    }
    expect(composeChat(makeCtx(), 'announce_upgrade', { building: 'house' })).toBeNull();
    expect(replyToMessage(makeCtx('republic'), { kingdomId: 'K1', sender: 'K1', message: 'x', intent: 'announce_upgrade' }).intent).toBe('congratulate');
    const thought = composeThought(makeCtx('merchant'), { action: 'upgradeBuilding', params: { buildingId: 'bld_1' }, label: 'อัปเกรดบ้านเป็นระดับ 3', reasons: ['เตียงเต็มแล้ว'] });
    expect(thought).toContain('อัปเกรดบ้านเป็นระดับ 3');
    expect(thought).not.toContain('upgradeBuilding');
  });
});

// ---------------------------------------------------------------------------
// รอบ C (§21): ข้อความประกาศ/บันทึก + บทพูดสงคราม/พันธมิตร/ทางชนะ
// ---------------------------------------------------------------------------
describe('diploText (ข้อความประกาศแบบไม่สุ่ม)', () => {
  const ALL = {
    a: 'K1', b: 'K2', from: 'K2', to: 'K1', attacker: 'K2', defender: 'K1', ally: 'K3', target: 'K3', friend: 'K1', enemy: 'K2', winner: 'K1',
    gold: 80, tiles: 6, amount: 30, days: 7, day: 74, wars: 2, season: 3, wait: 36 * 60, until: 40 * 1440 + 390, resource: 'food',
    loot: { gold: 12, food: 8 }, demand: { gold: 80 }, kind: 'economy',
  };

  it('ทุก key ได้ข้อความไทยล้วน ชื่อเมืองในวงเล็บ [ชื่อ] (§16) ไม่มีช่องค้าง', () => {
    const s = makeCtx().state;
    for (const key of DIPLO_TEXT_KEYS) {
      const text = diploText(s, key, ALL);
      expect(text, key).not.toBeNull();
      expectPlainThai(text);
      expect(text, key).not.toMatch(/\bK\d\b/);
    }
    expect(diploText(s, 'nope', ALL)).toBeNull();
  });

  it('เลือกประโยคที่ช่องครบ (ละเอียดสุดก่อน) — ผลเดิมทุกครั้ง', () => {
    const s = makeCtx().state;
    const [k1, k2, k3] = ['K1', 'K2', 'K3'].map((id) => `[${s.kingdoms[id].name}]`);
    expect(diploText(s, 'war_declared', { attacker: 'K2', defender: 'K1', wait: 36 * 60, demand: { gold: 80 } }))
      .toBe(`⚔️ ${k2} ประกาศสงครามกับ ${k1} พร้อมคำขาด: จ่ายทอง 80 ภายใน 1 วัน 12 ชม. ไม่งั้นทัพจะบุก`);
    expect(diploText(s, 'war_declared', { attacker: 'K2', defender: 'K1', wait: 36 * 60 })).toBe(`⚔️ ${k2} ประกาศสงครามกับ ${k1} — ทัพจะบุกในอีก 1 วัน 12 ชม.`);
    expect(diploText(s, 'war_declared', { attacker: 'K2', defender: 'K1' })).toBe(`⚔️ ${k2} ประกาศสงครามกับ ${k1}`);
    expect(diploText(s, 'battle_won', { attacker: 'K2', defender: 'K1', tiles: 6, loot: { gold: 12, food: 8 } }))
      .toBe(`⚔️ ${k2} ชนะศึก ยึดดินแดนจาก ${k1} ได้ 6 ช่อง (ยึดของได้ ทอง 12 และอาหาร 8)`);
    // ally_joined: side = ฝั่งที่ไปช่วย
    expect(diploText(s, 'war_ally_joined', { ally: 'K3', attacker: 'K2', defender: 'K1', side: 'defender' })).toBe(`🤝 ${k3} ส่งทัพเข้าร่วมรบข้าง ${k1} สู้กับ ${k2}`);
    expect(diploText(s, 'pact_ended', { a: 'K1', b: 'K2', type: 'alliance' })).toBe(`📜 พันธมิตรระหว่าง ${k1} กับ ${k2} ครบกำหนดแล้ว`);
    expect(diploText(s, 'pact_alliance', { a: 'K1', b: 'K2', until: 40 * 1440 + 390 })).toBe(`🤝 ${k1} กับ ${k2} เป็นพันธมิตรกันแล้ว (ถึงวันที่ 41)`);
    expect(diploText(s, 'victory_won', { a: 'K1', kind: 'culture', day: 61 })).toBe(`🏆 ${k1} ชนะแบบ 🎭 ยุครุ่งเรือง ในวันที่ 61!`);
    expect(diploText(s, 'season_end', {})).toBe('🏁 ซีซั่นนี้จบแล้ว');
    expect(diploText(s, 'war_cancelled', { attacker: 'K2' })).toBeNull(); // ขาดคู่กรณี
  });

  it('relationReasons: สงคราม แค้น บุญคุณ สัญญา แนวโน้ม — ไม่มีเรื่อง = ประโยคกลาง', () => {
    expect(relationReasons({})).toEqual(['ยังไม่มีเรื่องติดค้างกัน']);
    const r = relationReasons({
      self: 'K1', other: 'K2', relation: -20, target: -5, minutes: 1000,
      ledger: { grudge: 70, gratitude: 30, tilesLost: 6, wars: 1 },
      pact: { type: 'nonaggression', until: 40 * 1440 + 390 },
      war: { attacker: 'K2', defender: 'K1', battleAt: 1000 + 36 * 60 },
    });
    expect(r).toEqual([
      '⚔️ อีกฝ่ายประกาศสงครามกับเรา (ทัพจะปะทะในอีก 1 วัน 12 ชม.)',
      '😠 แค้นฝังใจที่ถูกยึดดินแดนไป 6 ช่อง',
      '💝 ยังจำบุญคุณที่อีกฝ่ายเคยมีน้ำใจช่วยเหลือ',
      '🕊️ มีสัญญาไม่รุกรานกัน (ถึงวันที่ 41)',
      '📈 ความสัมพันธ์ค่อยๆ ดีขึ้น',
    ]);
    expect(relationReasons({ ledger: { grudge: 2, gratitude: 3 } })).toEqual(['ยังไม่มีเรื่องติดค้างกัน']);
  });
});

describe('บทพูดรอบ C', () => {
  it('คำขาด/ช่วยรบ/ใกล้ชนะ/ชนะ ใช้ชื่อเมืองและชื่อทางชนะถูกต้อง', () => {
    const ctx = makeCtx('empire');
    const k2 = ctx.state.kingdoms.K2.name;
    expect(composeChat(ctx, 'demand_tribute', { target: 'K2', gold: 80 })).toContain('80');
    expect(composeChat(ctx, 'demand_tribute', { target: 'K2' })).toBeNull(); // ขาดจำนวนทอง
    expect(composeChat(ctx, 'ally_join_war', { target: 'K2', ally: 'K3' })).toContain(k2);
    expect(composeChat(makeCtx('federation'), 'near_victory', { target: 'K2', kind: 'economy' })).toContain(k2);
    expect(composeChat(makeCtx('monarchy'), 'victory_win', { kind: 'peace' })).toContain('สันติภาพ');
  });

  it('ขอให้ช่วยรบ (enemy) ใช้ประโยคเรื่องสงครามเท่านั้น | ไม่มี enemy = ขอของ', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const ctx = makeCtx('republic', { seed });
      const enemy = ctx.state.kingdoms.K5.name;
      expect(composeChat(ctx, 'ask_help', { target: 'K1', enemy: 'K5' })).toContain(enemy);
      expect(composeChat(ctx, 'ask_help', { target: 'K1', resource: 'food', amount: 30 })).toContain('อาหาร');
    }
  });

  it('เหตุผลใหม่ grudge/leader มีประโยคเฉพาะของ reject_trade/reject_land/help_refused', () => {
    expect(REJECT_REASONS).toEqual(expect.arrayContaining(['grudge', 'leader']));
    for (const intent of ['reject_trade', 'reject_land', 'help_refused']) {
      for (const reason of ['grudge', 'leader']) {
        const key = `${intent}:${reason}`;
        expect(CHAT_TEMPLATES[key], key).toBeTruthy();
        const ctx = makeCtx('merchant');
        const text = composeChat(ctx, intent, { target: 'K2', reason });
        const expected = CHAT_TEMPLATES[key].any.map((t) => t.replaceAll('{target}', ctx.state.kingdoms.K2.name).replaceAll('{me}', ctx.kingdom.name));
        expect(expected, key).toContain(text);
      }
    }
  });

  it('เมืองอื่นตอบบทพูดรอบ C ได้ (คำขาด = ศัตรู, ถอนทัพ = โล่งใจ, ชนะ = ยินดี/ไม่ยอม)', () => {
    const msg = (intent, from = 'K2', message = 'x') => ({ kingdomId: from, intent, message });
    expect(['defy', 'apologize']).toContain(replyToMessage(makeCtx('empire'), msg('demand_tribute')).intent);
    expect(replyToMessage(makeCtx('monarchy'), msg('cancel_war'))).toMatchObject({ intent: 'neutral' });
    expect(replyToMessage(makeCtx('monarchy'), msg('victory_win')).intent).toBe('congratulate');
    const ctx = makeCtx('monarchy');
    expect(replyToMessage(ctx, msg('victory_win', 'K2', `${ctx.kingdom.name} แพ้แล้ว`)).intent).toBe('defy');
    expect(replyToMessage(makeCtx('federation'), msg('near_victory')).intent).toBe('agree');
    for (const intent of ['ally_invite', 'peace_offer', 'pay_tribute', 'refuse_tribute', 'ally_join_war', 'help_given', 'grudge_remind', 'gratitude_remind']) {
      const r = replyToMessage(makeCtx('republic'), msg(intent, 'K1'));
      expect(r, intent).not.toBeNull();
      expectPlainThai(r.text);
    }
  });
});
