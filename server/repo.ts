// คำสั่งฐานข้อมูลของ game server (โลก, สมาชิก, snapshot, บันทึกคำสั่ง)
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";

const { worlds, worldMembers, worldSnapshots, worldSeasons, commandLog, user } = schema;

export type WorldRow = typeof worlds.$inferSelect;
export type MemberRow = typeof worldMembers.$inferSelect;

/** โลกที่ server นี้ดูแล (ช่วงแรก 1 โลกต่อ process) ถ้ายังไม่มีให้สร้าง */
export async function getOrCreateWorld(defaults: { name: string; seed: string; mapSize: number; timeScale: number }): Promise<WorldRow> {
  const existing = await db.select().from(worlds).orderBy(worlds.createdAt).limit(1);
  if (existing[0]) return existing[0];
  const [created] = await db.insert(worlds).values(defaults).returning();
  return created;
}

export async function latestSnapshot(worldId: string): Promise<{ minutes: number; data: unknown } | null> {
  const rows = await db
    .select({ minutes: worldSnapshots.minutes, data: worldSnapshots.data })
    .from(worldSnapshots)
    .where(eq(worldSnapshots.worldId, worldId))
    .orderBy(desc(worldSnapshots.id))
    .limit(1);
  return rows[0] ?? null;
}

/** เก็บ snapshot ใหม่ แล้วลบของเก่าให้เหลือ keep อันล่าสุด */
export async function saveSnapshot(worldId: string, minutes: number, version: number, data: unknown, keep = 20): Promise<void> {
  const [row] = await db.insert(worldSnapshots).values({ worldId, minutes, version, data }).returning({ id: worldSnapshots.id });
  await db.delete(worldSnapshots).where(and(eq(worldSnapshots.worldId, worldId), lt(worldSnapshots.id, row.id - keep + 1)));
}

export async function listMembers(worldId: string): Promise<(MemberRow & { name: string })[]> {
  return db
    .select({
      worldId: worldMembers.worldId,
      userId: worldMembers.userId,
      kingdomId: worldMembers.kingdomId,
      role: worldMembers.role,
      aiWhenOffline: worldMembers.aiWhenOffline,
      joinedAt: worldMembers.joinedAt,
      lastSeenAt: worldMembers.lastSeenAt,
      name: user.name,
    })
    .from(worldMembers)
    .innerJoin(user, eq(user.id, worldMembers.userId))
    .where(eq(worldMembers.worldId, worldId));
}

/** จองอาณาจักรให้ผู้เล่น (unique index กันสองคนจองที่เดียวกันพร้อมกัน) คืน null ถ้าถูกจองไปแล้ว */
export async function claimKingdom(worldId: string, userId: string, kingdomId: string, role: "player" | "admin"): Promise<MemberRow | null> {
  const rows = await db
    .insert(worldMembers)
    .values({ worldId, userId, kingdomId, role })
    .onConflictDoNothing()
    .returning();
  return rows[0] ?? null;
}

export async function touchMember(worldId: string, userId: string): Promise<void> {
  await db
    .update(worldMembers)
    .set({ lastSeenAt: sql`now()` })
    .where(and(eq(worldMembers.worldId, worldId), eq(worldMembers.userId, userId)));
}

export async function setAiWhenOffline(worldId: string, userId: string, value: boolean): Promise<void> {
  await db
    .update(worldMembers)
    .set({ aiWhenOffline: value })
    .where(and(eq(worldMembers.worldId, worldId), eq(worldMembers.userId, userId)));
}

export async function logCommand(entry: {
  worldId: string;
  minutes: number;
  userId: string;
  kingdomId: string;
  type: string;
  params: unknown;
  ok: boolean;
}): Promise<void> {
  await db.insert(commandLog).values({ ...entry, params: entry.params ?? {} });
}

/** จบซีซั่น (§21): บันทึกผู้ชนะ แล้วตั้ง seed ใหม่ + เลขซีซั่นถัดไปให้โลก (ทำในทรานแซกชันเดียว) */
export async function finishSeason(entry: {
  worldId: string;
  season: number;
  seed: string;
  winnerKingdom: string;
  winnerUserId: string | null;
  winnerName: string;
  kind: string;
  day: number;
  summary: Record<string, unknown>;
  nextSeed: string;
}): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(worldSeasons)
      .values({
        worldId: entry.worldId,
        season: entry.season,
        seed: entry.seed,
        winnerKingdom: entry.winnerKingdom,
        winnerUserId: entry.winnerUserId,
        winnerName: entry.winnerName,
        kind: entry.kind,
        day: entry.day,
        summary: entry.summary,
      })
      .onConflictDoNothing();
    await tx.update(worlds).set({ seed: entry.nextSeed, season: entry.season + 1 }).where(eq(worlds.id, entry.worldId));
  });
}

/** ผู้ชนะซีซั่นก่อนๆ ของโลกนี้ (ใหม่สุดก่อน) */
export async function listSeasons(worldId: string, limit = 10) {
  return db.select().from(worldSeasons).where(eq(worldSeasons.worldId, worldId)).orderBy(desc(worldSeasons.season)).limit(limit);
}
