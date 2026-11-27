// ตารางของเกม: โลก, สมาชิก (ใครเป็นเจ้าของอาณาจักรไหน), snapshot ของโลก, บันทึกคำสั่ง (ดู docs/MULTIPLAYER.md)
import { bigserial, boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

export const worlds = pgTable("worlds", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  seed: text("seed").notNull(),
  mapSize: integer("map_size").notNull().default(48),
  status: text("status", { enum: ["running", "paused"] }).notNull().default("running"),
  /** นาทีในเกมต่อ 1 วินาทีจริง */
  timeScale: real("time_scale").notNull().default(3),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const worldMembers = pgTable(
  "world_members",
  {
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kingdomId: text("kingdom_id").notNull(),
    role: text("role", { enum: ["player", "admin"] }).notNull().default("player"),
    aiWhenOffline: boolean("ai_when_offline").notNull().default(true),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.worldId, t.userId] }),
    uniqueIndex("world_members_world_kingdom_uq").on(t.worldId, t.kingdomId),
  ],
);

export const worldSnapshots = pgTable(
  "world_snapshots",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    minutes: integer("minutes").notNull(),
    version: integer("version").notNull(),
    /** { gameState, world: { grid, agents, monsters, drops } } รูปแบบเดียวกับไฟล์เซฟ v5 */
    data: jsonb("data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("world_snapshots_world_created_idx").on(t.worldId, t.createdAt)],
);

export const commandLog = pgTable(
  "command_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    worldId: uuid("world_id")
      .notNull()
      .references(() => worlds.id, { onDelete: "cascade" }),
    minutes: integer("minutes").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    kingdomId: text("kingdom_id").notNull(),
    type: text("type").notNull(),
    params: jsonb("params").notNull().default({}),
    ok: boolean("ok").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("command_log_world_minutes_idx").on(t.worldId, t.minutes)],
);
