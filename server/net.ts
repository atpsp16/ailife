// WebSocket ของ game server (โปรโตคอลใน docs/MULTIPLAYER.md)
// client → server: hello {ticket} | claim {kingdomId} | cmd {id, type, params} | setAiWhenOffline {value} | ping
// server → client: welcome | claimed | tick | cmdResult | event | error | pong
/* eslint-disable @typescript-eslint/no-explicit-any */
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { executeCommand } from "@/game/commands";
import { applyAiMode } from "@/game/commands/kingdom";
import { on, EVENTS } from "@/game/core/events";
import { PROTOCOL_VERSION, CLOSE_OUTDATED, CLOSE_SEASON } from "@/game/core/protocol";
import { verifyGameTicket } from "@/lib/game-ticket";
import { ENV } from "./env";
import * as repo from "./repo";
import { toSeasonResult, type SeasonResult } from "./season";
import type { WorldRuntime } from "./world-runtime";

type Member = { userId: string; name: string; kingdomId: string; role: "player" | "admin"; aiWhenOffline: boolean };
type Conn = {
  ws: WebSocket;
  userId: string | null;
  name: string;
  member: Member | null;
  alive: boolean;
  cmdTimes: number[];
  lastSayAt: number;
  helloTimer: NodeJS.Timeout | null;
};

/** ฟิลด์ของชาวเมืองที่ renderer/UI ใช้ (docs/ENGINE.md §5.3) ไม่ส่งฟิลด์ภายในของเอนจิ้น */
const AGENT_FIELDS = ["id", "name", "kingdom", "gx", "gy", "dir", "walkPhase", "state", "profession", "rank", "achProgress", "inGuild", "isSick", "carrying", "skinTone", "hairColor", "casualColor", "age", "health", "indoors", "activity"]; // ฟิลด์ที่หน้าจอใช้ (เพิ่มเมื่อ UI อ่านฟิลด์ใหม่ของชาวเมือง)
const MAX_CMDS_PER_SECOND = 10;
const SAY_MIN_INTERVAL_MS = 3000; // แชทผู้เล่น (say) ไม่เกิน 1 ครั้ง/3 วินาทีต่อการเชื่อมต่อ กันสแปม
const WORLD_SPEEDS = [0, 1, 2, 4]; // เท่ากับปุ่มความเร็วในโหมดคนเดียว
const TICK_MS = 200;

const pick = (obj: any, fields: string[]) => {
  const out: any = {};
  for (const f of fields) if (obj[f] !== undefined) out[f] = obj[f];
  return out;
};

/** ค่าที่บอกว่าช่องนี้เปลี่ยนจนต้องส่งใหม่ */
const tileSig = (t: any) =>
  `${t.terrain}|${t.owner ?? ""}|${t.explored ? 1 : 0}|${t.reserved ?? ""}|${t.building ? `${t.building.id}:${t.building.type}:${t.building.kingdom}:${t.building.level ?? 1}` : ""}|${t.object ? t.object.type : ""}|${t.regrow ? t.regrow.type : ""}`;

export class GameNet {
  private wss: WebSocketServer | null = null;
  private conns = new Set<Conn>();
  private members = new Map<string, Member>(); // userId → member
  private tileSigs: string[] = [];
  private pendingLogs = { eventLogs: [] as any[], aiLogs: [] as any[], aiChatLogs: [] as any[], kingdomLogs: [] as any[] };
  /** JSON ของแต่ละส่วนที่ส่งใน tick ล่าสุด (ส่งเฉพาะส่วนที่ต่างจากนี้) */
  private lastSections: Record<string, string> = {};
  private lastMeta = "";
  /** ประกาศจบซีซั่นล่าสุด (phase 'ending') — ส่งไปกับ welcome ให้คนที่เพิ่งต่อเห็นนับถอยหลังทันที */
  private seasonEnding: any = null;
  /** ผลของซีซั่นก่อนหน้า (null = ยังไม่เคยจบซีซั่น) — ส่งไปกับ welcome ให้ UI แสดงหน้าผลซีซั่น */
  private lastSeason: SeasonResult | null = null;
  private timers: NodeJS.Timeout[] = [];
  private unsubscribe: (() => void)[] = [];

  constructor(private runtime: WorldRuntime) {}

  async start(): Promise<void> {
    for (const m of await repo.listMembers(this.runtime.row.id)) {
      this.members.set(m.userId, { userId: m.userId, name: m.name, kingdomId: m.kingdomId, role: m.role, aiWhenOffline: m.aiWhenOffline });
    }
    const [prev] = await repo.listSeasons(this.runtime.row.id, 1);
    this.lastSeason = prev ? toSeasonResult(prev) : null;
    this.syncOwnership();
    this.refreshAiModes();
    this.resetTileSigs();

    // เก็บบันทึกใหม่ไว้ส่งไปกับ tick ถัดไป | toast/sfx ที่มี kingdomId ส่งเฉพาะเจ้าของเมืองนั้น
    this.unsubscribe.push(
      on(EVENTS.LOG, (e: any) => this.pendingLogs.eventLogs.push(e)),
      on(EVENTS.AI_DECISION, (e: any) => this.pendingLogs.aiLogs.push(e.entry)),
      on(EVENTS.CHAT, (e: any) => this.pendingLogs.aiChatLogs.push(e.entry)),
      on(EVENTS.KINGDOM_LOG, (e: any) => this.pendingLogs.kingdomLogs.push(e.entry)),
      on(EVENTS.TOAST, (e: any) => this.sendEvent("toast", e)),
      on(EVENTS.SFX, (e: any) => this.sendEvent("sfx", e)),
      // ภารกิจเริ่ม/สำเร็จ (§19) มี kingdomId เสมอ → ส่งถึงเจ้าของเมืองนั้นคนเดียว
      on(EVENTS.QUEST, (e: any) => this.sendEvent(EVENTS.QUEST, e)),
      on(EVENTS.WORLD_RESET, () => this.resetTileSigs()),
    );

    this.wss = new WebSocketServer({
      host: ENV.host,
      port: ENV.port,
      maxPayload: 64 * 1024,
      // กันเว็บอื่นในเบราว์เซอร์ของผู้เล่นแอบต่อแทน
      verifyClient: ({ origin }: { origin?: string }) => !origin || ENV.allowedOrigins.includes(origin),
    });
    this.wss.on("connection", (ws) => this.onConnection(ws));
    this.timers.push(setInterval(() => this.broadcastTick(), TICK_MS));
    this.timers.push(setInterval(() => this.heartbeat(), 15_000));
    await new Promise<void>((resolve) => this.wss!.once("listening", () => resolve()));
  }

  async stop(): Promise<void> {
    for (const t of this.timers) clearInterval(t);
    for (const u of this.unsubscribe) u();
    for (const c of this.conns) c.ws.close(1001, "server shutting down");
    await new Promise<void>((resolve) => (this.wss ? this.wss.close(() => resolve()) : resolve()));
  }

  /** ประกาศถึงทุกคนที่ต่ออยู่ (ไม่มี kingdomId = ทุกคนเห็น) เช่น จบซีซั่น */
  announce(type: string, payload: any): void {
    if (type === EVENTS.SEASON) this.seasonEnding = payload?.phase === "ending" ? payload : null;
    this.sendEvent(type, payload);
  }

  /**
   * จบซีซั่น (§21): runtime สร้างโลกใหม่แล้ว → ผูกเจ้าของ/โหมด AI ใหม่ แล้วตัดทุกการเชื่อมต่อด้วย CLOSE_SEASON
   * client ต่อใหม่ทันทีและได้ welcome ของโลกใหม่ (สมาชิก/เมืองที่จองไว้คงเดิม)
   */
  resetForNewSeason(lastSeason: SeasonResult | null = null): void {
    this.seasonEnding = null;
    if (lastSeason) this.lastSeason = lastSeason;
    this.lastSections = {};
    this.lastMeta = "";
    this.pendingLogs = { eventLogs: [], aiLogs: [], aiChatLogs: [], kingdomLogs: [] };
    this.resetTileSigs();
    this.syncOwnership();
    this.refreshAiModes();
    for (const c of [...this.conns]) {
      try {
        c.ws.close(CLOSE_SEASON, "season");
      } catch {
        /* ปิดไปแล้ว */
      }
    }
  }

  get onlineCount(): number {
    return [...this.conns].filter((c) => c.userId).length;
  }

  // ---------------------------------------------------------------- การเชื่อมต่อ
  private onConnection(ws: WebSocket): void {
    const conn: Conn = { ws, userId: null, name: "", member: null, alive: true, cmdTimes: [], lastSayAt: 0, helloTimer: null };
    conn.helloTimer = setTimeout(() => ws.close(4001, "ต้องส่ง hello ภายใน 5 วินาที"), 5000);
    this.conns.add(conn);
    ws.on("pong", () => (conn.alive = true));
    ws.on("message", (raw) => this.onMessage(conn, raw).catch((err) => {
      console.error("message error", err);
      this.send(conn, { t: "error", message: "เกิดข้อผิดพลาดที่เซิร์ฟเวอร์" });
    }));
    ws.on("close", () => {
      if (conn.helloTimer) clearTimeout(conn.helloTimer);
      this.conns.delete(conn);
      if (conn.userId) {
        this.updateAiSteward(conn.userId);
        repo.touchMember(this.runtime.row.id, conn.userId).catch(() => {});
      }
    });
  }

  private async onMessage(conn: Conn, raw: RawData): Promise<void> {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return this.send(conn, { t: "error", message: "ข้อความไม่ใช่ JSON" });
    }
    if (!msg || typeof msg.t !== "string") return;

    if (msg.t === "hello") return this.onHello(conn, msg);
    if (!conn.userId) return this.send(conn, { t: "error", message: "ต้องยืนยันตัวตนก่อน" });

    switch (msg.t) {
      case "ping":
        return this.send(conn, { t: "pong", at: msg.at ?? null });
      case "claim":
        return this.onClaim(conn, msg);
      case "cmd":
        return this.onCommand(conn, msg);
      case "setAiWhenOffline":
        return this.onSetAiWhenOffline(conn, msg);
      case "setSpeed":
        return this.onSetSpeed(conn, msg);
      default:
        return this.send(conn, { t: "error", message: `ไม่รู้จักข้อความ ${String(msg.t).slice(0, 30)}` });
    }
  }

  private onHello(conn: Conn, msg: any): void {
    if (conn.userId) return;
    // แท็บที่เปิดค้างไว้ก่อนอัปเดต server อ่านรูปแบบใหม่ไม่ได้ → บอกให้โหลดหน้าใหม่ (client ไม่ต่อใหม่เอง)
    if (msg.v !== PROTOCOL_VERSION) {
      conn.ws.close(CLOSE_OUTDATED, "client outdated");
      return;
    }
    const ticket = verifyGameTicket(msg.ticket, ENV.ticketSecret);
    if (!ticket) {
      conn.ws.close(4003, "ตั๋วไม่ถูกต้องหรือหมดอายุ");
      return;
    }
    if (conn.helloTimer) clearTimeout(conn.helloTimer);
    conn.userId = ticket.userId;
    conn.name = ticket.name;
    conn.member = this.members.get(ticket.userId) ?? null;
    if (conn.member) {
      conn.member.name = ticket.name;
      this.syncOwnership();
    }
    this.updateAiSteward(ticket.userId);
    this.send(conn, {
      t: "welcome",
      you: { userId: ticket.userId, name: ticket.name, kingdomId: conn.member?.kingdomId ?? null, role: conn.member?.role ?? null, aiWhenOffline: conn.member?.aiWhenOffline ?? true },
      world: { id: this.runtime.row.id, name: this.runtime.row.name, timeScale: this.runtime.row.timeScale, season: this.runtime.row.season },
      freeKingdoms: this.freeKingdoms(),
      snapshot: this.runtime.snapshotData(),
      seasonEnding: this.seasonEnding,
      lastSeason: this.lastSeason,
    });
  }

  private async onClaim(conn: Conn, msg: any): Promise<void> {
    if (conn.member) return this.send(conn, { t: "error", message: "คุณมีอาณาจักรในโลกนี้แล้ว" });
    const kingdomId = String(msg.kingdomId ?? "");
    if (!this.freeKingdoms().includes(kingdomId)) return this.send(conn, { t: "error", message: "อาณาจักรนี้ไม่ว่างแล้ว" });
    // โลกที่ยังไม่มีผู้ดูแล (โลกใหม่ หรือบัญชีผู้ดูแลถูกลบ) → คนถัดไปที่ครอบครองเมืองเป็นผู้ดูแล
    const hasAdmin = [...this.members.values()].some((m) => m.role === "admin");
    const role = hasAdmin ? "player" : "admin";
    const row = await repo.claimKingdom(this.runtime.row.id, conn.userId!, kingdomId, role);
    if (!row) return this.send(conn, { t: "error", message: "อาณาจักรนี้เพิ่งถูกจองไป ลองเลือกที่อื่น" });
    const member: Member = { userId: conn.userId!, name: conn.name, kingdomId, role, aiWhenOffline: row.aiWhenOffline };
    this.members.set(member.userId, member);
    for (const c of this.conns) if (c.userId === member.userId) c.member = member;
    this.syncOwnership();
    this.updateAiSteward(member.userId);
    this.send(conn, { t: "claimed", kingdomId, role });
  }

  private onCommand(conn: Conn, msg: any): void {
    const id = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : null;
    const reply = (result: any) => this.send(conn, { t: "cmdResult", id, result });
    if (!conn.member) return reply({ ok: false, reason: "ยังไม่ได้เลือกอาณาจักร" });
    const type = typeof msg.type === "string" ? msg.type.slice(0, 40) : "";
    const params = msg.params && typeof msg.params === "object" && !Array.isArray(msg.params) ? { ...msg.params } : {};
    // ออนไลน์: เลือกได้แค่ ที่ปรึกษา / เล่นเองทั้งหมด (AI เล่นแทนทั้งเมือง = สวิตช์ "ให้ AI ดูแลเมืองตอนคุณออฟไลน์" เท่านั้น)
    if (type === "configureKingdom" && (params.aiMode === "auto" || params.aiEnabled !== undefined)) {
      if (params.aiMode === "auto") delete params.aiMode;
      if (params.aiEnabled !== undefined) { if (params.aiMode === undefined) params.aiMode = params.aiEnabled ? "advisor" : "off"; delete params.aiEnabled; }
      if (!Object.keys(params).length) return reply({ ok: false, reason: "โหมดออนไลน์ให้ AI เล่นแทนทั้งเมืองไม่ได้ ใช้สวิตช์ \"ให้ AI ดูแลเมืองตอนคุณออฟไลน์\" แทน" });
    }
    const now = Date.now();
    conn.cmdTimes = conn.cmdTimes.filter((t) => now - t < 1000);
    if (conn.cmdTimes.length >= MAX_CMDS_PER_SECOND) return reply({ ok: false, reason: "ส่งคำสั่งถี่เกินไป" });
    conn.cmdTimes.push(now);
    if (type === "say") {
      if (now - conn.lastSayAt < SAY_MIN_INTERVAL_MS) return reply({ ok: false, reason: "ส่งข้อความถี่เกินไป รอสักครู่" });
      conn.lastSayAt = now;
    }

    const result = executeCommand(conn.member.kingdomId, type, params, { source: "player" });
    reply(result);
    repo
      .logCommand({ worldId: this.runtime.row.id, minutes: this.runtime.state.minutes, userId: conn.userId!, kingdomId: conn.member.kingdomId, type, params, ok: Boolean(result?.ok) })
      .catch((err) => console.error("logCommand", err));
  }

  private async onSetAiWhenOffline(conn: Conn, msg: any): Promise<void> {
    if (!conn.member) return;
    conn.member.aiWhenOffline = Boolean(msg.value);
    await repo.setAiWhenOffline(this.runtime.row.id, conn.userId!, conn.member.aiWhenOffline);
    this.send(conn, { t: "event", type: "toast", payload: { message: conn.member.aiWhenOffline ? "AI จะดูแลเมืองแทนทั้งหมดตอนคุณออฟไลน์" : "ตอนคุณออฟไลน์ เมืองทำแค่งานประจำ (ตามโหมดที่เลือก) และเก็บเรื่องใหญ่ไว้รอคุณ", tone: "info" } });
  }

  /** ความเร็วโลก (คูณกับ timeScale) ปรับได้เฉพาะผู้ดูแลโลก ทุกคนเห็นผ่าน tick.speed และ toast */
  private onSetSpeed(conn: Conn, msg: any): void {
    if (conn.member?.role !== "admin") return this.send(conn, { t: "error", message: "ปรับความเร็วโลกได้เฉพาะผู้ดูแลโลก" });
    const value = Number(msg.value);
    if (!WORLD_SPEEDS.includes(value)) return this.send(conn, { t: "error", message: "ความเร็วต้องเป็น 0 (หยุด), 1, 2 หรือ 4" });
    const state = this.runtime.state;
    if (state.speed === value) return;
    state.speed = value;
    this.sendEvent("toast", { message: value === 0 ? `⏸️ ${conn.name} หยุดเวลาโลกไว้` : `⏩ ${conn.name} ตั้งความเร็วโลกเป็น ${value}x`, tone: "info" });
    repo
      .logCommand({ worldId: this.runtime.row.id, minutes: state.minutes, userId: conn.userId!, kingdomId: conn.member.kingdomId, type: "setSpeed", params: { value }, ok: true })
      .catch((err) => console.error("logCommand", err));
  }

  // ---------------------------------------------------------------- สถานะโลก
  private freeKingdoms(): string[] {
    const taken = new Set([...this.members.values()].map((m) => m.kingdomId));
    return Object.keys(this.runtime.state.kingdoms).filter((id) => !taken.has(id));
  }

  /** ใส่ชื่อเจ้าของลงใน gameState ให้ทุกคนเห็นว่าใครคุมเมืองไหน */
  private syncOwnership(): void {
    const kingdoms = this.runtime.state.kingdoms;
    for (const k of Object.values<any>(kingdoms)) k.owner = null;
    for (const m of this.members.values()) {
      if (kingdoms[m.kingdomId]) kingdoms[m.kingdomId].owner = { userId: m.userId, name: m.name };
    }
  }

  /** โหมด AI ของเมืองที่มีเจ้าของ (§19): ออนไลน์ = โหมดที่ผู้เล่นเลือก (ค่าเริ่มต้น ที่ปรึกษา)
   *  | ออฟไลน์ + aiWhenOffline = AI เล่นแทนชั่วคราว | ออฟไลน์ไม่เปิด = โหมดที่เลือกเหมือนตอนออนไลน์ */
  private updateAiSteward(userId: string): void {
    const member = this.members.get(userId);
    if (!member) return;
    const k = this.runtime.state.kingdoms[member.kingdomId];
    if (!k?.ai) return;
    const online = [...this.conns].some((c) => c.userId === userId);
    const chosen = k.ai.playerMode === "off" ? "off" : "advisor";
    applyAiMode(k, !online && member.aiWhenOffline ? "auto" : chosen);
  }

  /**
   * ตั้งโหมด AI ของทุกเมืองให้ตรงกับสมาชิกตอนนี้ — เรียกตอนเปิด server และตอนขึ้นซีซั่นใหม่
   * snapshot อาจค้างโหมด advisor ไว้ (เจ้าของออนไลน์อยู่ตอนเซฟล่าสุด / บัญชีเจ้าของถูกลบ) → เมืองไม่มีใครเล่น
   * เมืองที่ไม่มีเจ้าของ = AI เล่นเองเสมอ | มีเจ้าของ = ตาม updateAiSteward (ตอนเปิด server ยังไม่มีใครต่อ = ออฟไลน์)
   */
  private refreshAiModes(): void {
    const owned = new Set([...this.members.values()].map((m) => m.kingdomId));
    for (const [id, k] of Object.entries<any>(this.runtime.state.kingdoms)) {
      if (!owned.has(id) && k?.ai && k.ai.mode !== "auto") applyAiMode(k, "auto");
    }
    for (const m of this.members.values()) this.updateAiSteward(m.userId);
  }

  private resetTileSigs(): void {
    this.tileSigs = [];
    const grid = this.runtime.world.grid;
    for (let gx = 0; gx < grid.length; gx++) for (let gy = 0; gy < grid[gx].length; gy++) this.tileSigs.push(tileSig(grid[gx][gy]));
  }

  private changedTiles(): any[] {
    const out: any[] = [];
    const grid = this.runtime.world.grid;
    let i = 0;
    for (let gx = 0; gx < grid.length; gx++) {
      for (let gy = 0; gy < grid[gx].length; gy++, i++) {
        const sig = tileSig(grid[gx][gy]);
        if (sig !== this.tileSigs[i]) {
          this.tileSigs[i] = sig;
          out.push(grid[gx][gy]);
        }
      }
    }
    return out;
  }

  /**
   * ส่ง tick เฉพาะส่วนที่เปลี่ยนจากครั้งก่อน (เทียบ JSON) และไม่ส่งเลยถ้าไม่มีอะไรเปลี่ยน
   * — ที่ 1x เวลาเกมเดินวินาทีละครั้ง แต่ tick มา 5 ครั้ง/วินาที เดิม ~76% ของ tick ซ้ำทั้งก้อน
   * client ที่เพิ่งต่อได้ข้อมูลครบจาก welcome (ใหม่กว่าหรือเท่ากับที่ส่งล่าสุด) จึงรับส่วนต่างต่อได้ทันที
   */
  private broadcastTick(): void {
    const authed = [...this.conns].filter((c) => c.userId && c.ws.readyState === WebSocket.OPEN);
    const tiles = this.changedTiles();
    const logs = this.pendingLogs;
    this.pendingLogs = { eventLogs: [], aiLogs: [], aiChatLogs: [], kingdomLogs: [] };
    if (!authed.length) {
      this.lastSections = {};
      this.lastMeta = "";
      return;
    }
    const state = this.runtime.state;
    const world = this.runtime.world;
    const sections: Record<string, unknown> = {
      kingdoms: state.kingdoms,
      relations: state.relations,
      // §21 สงคราม / สัญญา / ผู้ชนะ (ผู้ช้วย6, ผู้ช่วย2)
      wars: state.wars ?? [],
      pacts: state.pacts ?? [],
      victory: state.victory ?? null,
      agents: world.agents.map((a) => pick(a, AGENT_FIELDS)),
      monsters: world.monsters,
      drops: world.drops,
      history: { length: state.history?.length ?? 0, last: state.history?.[state.history.length - 1] ?? null },
    };
    const parts: string[] = [];
    for (const [key, value] of Object.entries(sections)) {
      const json = JSON.stringify(value ?? null);
      if (this.lastSections[key] === json) continue;
      this.lastSections[key] = json;
      parts.push(`"${key}":${json}`);
    }
    const hasLogs = logs.eventLogs.length + logs.aiLogs.length + logs.aiChatLogs.length + logs.kingdomLogs.length > 0;
    const buildingsVersion = world.buildingsVersion ?? 0;
    const meta = `${state.minutes}|${state.day}|${state.speed}|${buildingsVersion}`;
    if (!parts.length && !tiles.length && !hasLogs && meta === this.lastMeta) return;
    this.lastMeta = meta;

    const head: any = { t: "tick", minutes: state.minutes, day: state.day, speed: state.speed, buildingsVersion };
    if (tiles.length) head.tiles = tiles;
    if (hasLogs) head.logs = logs;
    const headJson = JSON.stringify(head);
    const payload = parts.length ? `${headJson.slice(0, -1)},${parts.join(",")}}` : headJson;
    for (const c of authed) c.ws.send(payload);
  }

  private sendEvent(type: string, payload: any): void {
    for (const c of this.conns) {
      if (!c.userId) continue;
      if (payload?.kingdomId && c.member?.kingdomId !== payload.kingdomId) continue;
      this.send(c, { t: "event", type, payload });
    }
  }

  private send(conn: Conn, msg: any): void {
    if (conn.ws.readyState === WebSocket.OPEN) conn.ws.send(JSON.stringify(msg));
  }

  private heartbeat(): void {
    for (const c of this.conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }
}
