// ชั้นเชื่อมต่อโหมดออนไลน์ (docs/MULTIPLAYER.md): ขอตั๋ว → ต่อ WebSocket → รับสำเนาโลกจาก server → ส่งคำสั่งผ่าน dispatchCommand
// ตอนออนไลน์ เอนจิ้นในเบราว์เซอร์ไม่เดินเวลาเอง (engine/loop.js เช็ค isOnline()) — server เป็นเจ้าของโลก
import { gameState } from '@/game/core/state';
import { emit, EVENTS } from '@/game/core/events';
import { LOG_LIMITS, appendKingdomLog } from '@/game/core/logs';
import { simulation } from '@/game/sim/Simulation';
import { loadGameFromText } from '@/game/persistence/save';
import { rejectLocally, setTransport } from '@/game/client/dispatch';
import { PROTOCOL_VERSION, CLOSE_OUTDATED, CLOSE_SEASON } from '@/game/core/protocol';

const CMD_TIMEOUT_MS = 10_000;
const RECONNECT_DELAYS = [1000, 2000, 5000, 10_000, 20_000];

/**
 * @typedef {'connecting'|'online'|'reconnecting'|'signed-out'|'closed'|'error'} NetStatus
 * @typedef {{ userId: string, name: string, kingdomId: string|null, role: string|null, aiWhenOffline: boolean }} NetYou
 */

/**
 * เริ่มโหมดออนไลน์
 * @param {{ world: object, onStatus?: (s: { status: NetStatus, message?: string, you?: NetYou, freeKingdoms?: string[], worldInfo?: object }) => void }} options
 *   world = ภาชนะข้อมูลโลกของ client (isoWorld) ที่ renderer อ่าน
 * @returns {{ claim(kingdomId: string): void, setAiWhenOffline(value: boolean): void, setSpeed(value: number): void, close(): void, get you(): NetYou|null }}
 */
export function connectOnline({ world, onStatus = () => {} }) {
  let ws = null;
  let you = null;
  let closedByUser = false;
  let attempt = 0;
  let nextCmdId = 1;
  let seasonJustEnded = false; // ถูกตัดด้วย CLOSE_SEASON → welcome ถัดไปแจ้ง UI ให้แสดงผลซีซั่น
  const pending = new Map();

  // reason/message ล้างทุกครั้ง (setSession รวมค่าเดิมไว้ จึงต้องส่ง undefined ทับ ไม่งั้นค่าเก่าค้าง)
  const report = (status, extra = {}) => onStatus({ status, you, reason: undefined, message: undefined, ...extra });

  const failPending = (reason) => {
    for (const { resolve, timer } of pending.values()) {
      clearTimeout(timer);
      resolve({ ok: false, reason });
    }
    pending.clear();
  };

  const transport = {
    get kingdomId() {
      return you?.kingdomId ?? null;
    },
    send(type, params) {
      return new Promise((resolve) => {
        if (!ws || ws.readyState !== WebSocket.OPEN) return resolve(rejectLocally('ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์'));
        if (!you?.kingdomId) return resolve(rejectLocally('ยังไม่ได้เลือกอาณาจักร'));
        const id = nextCmdId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          resolve(rejectLocally('เซิร์ฟเวอร์ไม่ตอบ ลองใหม่อีกครั้ง'));
        }, CMD_TIMEOUT_MS);
        pending.set(id, { resolve, timer });
        ws.send(JSON.stringify({ t: 'cmd', id, type, params }));
      });
    },
  };

  async function open() {
    report(attempt === 0 ? 'connecting' : 'reconnecting');
    let ticket;
    let url;
    try {
      const res = await fetch('/api/game/ticket', { cache: 'no-store' });
      if (res.status === 401) return report('signed-out', { message: 'กรุณาเข้าสู่ระบบก่อนเล่นออนไลน์' });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ticket) {
        // ข้อความจาก API ของเราเป็นภาษาไทยอยู่แล้ว ถ้าไม่มีใช้ข้อความกลาง
        return scheduleReconnect(body?.error?.message || 'ขอสิทธิ์เข้าโลกออนไลน์ไม่สำเร็จ');
      }
      ({ ticket, url } = body);
    } catch {
      // error ของเบราว์เซอร์เป็นภาษาอังกฤษ (เช่น Failed to fetch) → แสดงข้อความไทยตายตัวแทน
      return scheduleReconnect('ติดต่อเว็บไม่ได้ ตรวจการเชื่อมต่ออินเทอร์เน็ต');
    }

    ws = new WebSocket(url);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', ticket, v: PROTOCOL_VERSION }));
    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      handle(msg);
    };
    ws.onclose = (ev) => {
      ws = null;
      setTransport(null);
      failPending('การเชื่อมต่อหลุด');
      if (closedByUser) return report('closed');
      if (ev.code === 4003) return report('signed-out', { message: 'ตั๋วหมดอายุ กรุณาเข้าสู่ระบบใหม่' });
      // เกมถูกอัปเดตระหว่างที่เปิดแท็บค้างไว้ → ต่อใหม่ก็ไม่หาย ต้องโหลดหน้าใหม่
      if (ev.code === CLOSE_OUTDATED) return report('error', { reason: 'outdated', message: 'เกมมีเวอร์ชันใหม่ กรุณาโหลดหน้าใหม่' });
      // จบซีซั่น: server สร้างโลกใหม่แล้ว → ต่อใหม่ทันที (welcome จะส่งโลกใหม่ทั้งก้อน)
      if (ev.code === CLOSE_SEASON) {
        attempt = 0;
        seasonJustEnded = true;
        emit(EVENTS.TOAST, { message: '🌅 ซีซั่นใหม่เริ่มแล้ว — กำลังโหลดโลกใหม่', tone: 'info' });
        report('reconnecting', { message: 'ซีซั่นใหม่เริ่มแล้ว กำลังโหลดโลกใหม่' });
        setTimeout(() => void open(), 300);
        return;
      }
      scheduleReconnect('การเชื่อมต่อหลุด กำลังเชื่อมต่อใหม่');
    };
  }

  function scheduleReconnect(message) {
    if (closedByUser) return;
    const delay = RECONNECT_DELAYS[Math.min(attempt, RECONNECT_DELAYS.length - 1)];
    attempt++;
    report('reconnecting', { message: `${message} (ลองใหม่ใน ${Math.round(delay / 1000)} วินาที)` });
    setTimeout(() => void open(), delay);
  }

  function handle(msg) {
    switch (msg.t) {
      case 'welcome': {
        attempt = 0;
        you = msg.you;
        const res = loadGameFromText(JSON.stringify(msg.snapshot), { sim: simulation, world });
        if (!res.ok) {
          report('error', { message: `รับข้อมูลโลกไม่สำเร็จ: ${res.reason}` });
          return;
        }
        if (you.kingdomId) gameState.activeKingdom = you.kingdomId;
        setTransport(transport);
        // worldInfo = { id, name, timeScale, season, lastSeason } — lastSeason = ผลซีซั่นก่อน (null = ยังไม่เคยจบ)
        report('online', { freeKingdoms: msg.freeKingdoms, worldInfo: { ...msg.world, lastSeason: msg.lastSeason ?? null } });
        // ต่อเข้ามาระหว่างนับถอยหลังจบซีซั่น → แจ้ง UI ทันทีด้วยรูปแบบเดียวกับประกาศจาก server (ไม่ต้องรอรอบประกาศถัดไป)
        if (msg.seasonEnding) emit(EVENTS.SEASON, msg.seasonEnding);
        // เพิ่งขึ้นซีซั่นใหม่ระหว่างเล่นอยู่ → ให้ UI เปิดหน้าผลซีซั่นที่จบไป
        if (seasonJustEnded) {
          seasonJustEnded = false;
          emit(EVENTS.SEASON, { phase: 'new', season: msg.world?.season ?? null, last: msg.lastSeason ?? null });
        }
        return;
      }
      case 'claimed':
        you = { ...you, kingdomId: msg.kingdomId, role: msg.role };
        gameState.activeKingdom = msg.kingdomId;
        setTransport(transport);
        report('online', { freeKingdoms: [] });
        emit(EVENTS.TOAST, { message: `👑 คุณเป็นเจ้าของอาณาจักร ${gameState.kingdoms[msg.kingdomId]?.name ?? msg.kingdomId} แล้ว`, tone: 'ok' });
        return;
      case 'tick':
        applyTick(msg);
        return;
      case 'cmdResult': {
        const p = pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        pending.delete(msg.id);
        p.resolve(msg.result ?? { ok: false, reason: 'ผลลัพธ์ว่าง' });
        return;
      }
      case 'event':
        if (msg.type === EVENTS.TOAST || msg.type === EVENTS.SFX || msg.type === EVENTS.QUEST || msg.type === EVENTS.SEASON) emit(msg.type, msg.payload);
        return;
      case 'error':
        emit(EVENTS.TOAST, { message: `⚠️ ${msg.message}`, tone: 'warn' });
        return;
      default:
    }
  }

  /** ใส่ข้อมูลจาก server ลงสำเนาโลก (renderer/UI อ่านจากที่เดิม จึงไม่ต้องรู้ว่าออนไลน์) */
  function applyTick(msg) {
    gameState.minutes = msg.minutes;
    gameState.day = msg.day;
    gameState.speed = msg.speed;
    // server ส่งเฉพาะส่วนที่เปลี่ยน: ส่วนที่ไม่มีใน tick นี้ = เหมือนเดิม
    if (msg.kingdoms) gameState.kingdoms = msg.kingdoms;
    if (msg.relations) gameState.relations = msg.relations;
    // §21: สงคราม / สัญญา / ผู้ชนะ (victory เป็น null ได้ จึงเช็คว่ามีคีย์)
    if (msg.wars) gameState.wars = msg.wars;
    if (msg.pacts) gameState.pacts = msg.pacts;
    if (Object.prototype.hasOwnProperty.call(msg, 'victory')) gameState.victory = msg.victory;
    if (msg.agents) world.agents = msg.agents;
    if (msg.monsters) world.monsters = msg.monsters;
    if (msg.drops) world.drops = msg.drops;
    for (const t of msg.tiles ?? []) {
      if (world.grid[t.gx]) world.grid[t.gx][t.gy] = t;
    }
    if (msg.buildingsVersion !== undefined) world.buildingsVersion = msg.buildingsVersion;
    const h = msg.history;
    if (h?.last && gameState.history.length < h.length) gameState.history.push(h.last);
    appendLogs('eventLogs', msg.logs?.eventLogs, EVENTS.LOG);
    appendLogs('aiLogs', msg.logs?.aiLogs, null);
    appendLogs('aiChatLogs', msg.logs?.aiChatLogs, EVENTS.CHAT);
    // ส่งตามลำดับเวลา → appendKingdomLog ใส่ใหม่สุดไว้หน้าเอง
    for (const entry of msg.logs?.kingdomLogs ?? []) appendKingdomLog(entry);
    emit(EVENTS.WORLD_TICK, { minutes: msg.minutes });
  }

  function appendLogs(key, entries, eventType) {
    if (!entries?.length) return;
    const list = gameState[key];
    // server ส่งเรียงตามเวลาที่เกิด บันทึกในเกมเก็บใหม่สุดไว้หน้า
    for (const entry of entries) {
      list.unshift(entry);
      if (key === 'eventLogs') appendKingdomLog(entry);
      if (eventType) emit(eventType, eventType === EVENTS.CHAT ? { entry } : entry);
    }
    if (list.length > LOG_LIMITS[key]) list.length = LOG_LIMITS[key];
  }

  void open();

  return {
    claim(kingdomId) {
      ws?.send(JSON.stringify({ t: 'claim', kingdomId }));
    },
    setAiWhenOffline(value) {
      ws?.send(JSON.stringify({ t: 'setAiWhenOffline', value: Boolean(value) }));
    },
    /** ปรับความเร็วโลก 0/1/2/4 (server รับเฉพาะผู้ดูแลโลก ผลกลับมาทาง tick.speed + toast) */
    setSpeed(value) {
      ws?.send(JSON.stringify({ t: 'setSpeed', value: Number(value) }));
    },
    close() {
      closedByUser = true;
      setTransport(null);
      ws?.close(1000, 'ผู้เล่นออก');
    },
    get you() {
      return you;
    },
  };
}
