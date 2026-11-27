// จบซีซั่นของโลกออนไลน์ (§21): gameState.victory ถูกตั้งโดยระบบทางชนะ (game/sim/systems/victory.js)
// → ประกาศถึงทุกคน + นับถอยหลัง → บันทึกผลลง world_seasons → สร้างโลกใหม่ด้วย seed ใหม่ (สมาชิก/เมืองที่จองคงเดิม)
import { randomInt } from "node:crypto";
import { diploText } from "@/game/ai/dialogue/diplomacy";
import { dayNumber } from "@/game/core/clock";
import { EVENTS } from "@/game/core/events";
import * as repo from "./repo";
import type { GameNet } from "./net";
import type { WorldRuntime } from "./world-runtime";

/** มีผู้ชนะแล้ว ให้ทุกคนเห็นประกาศ 10 นาทีจริง ก่อนสร้างโลกใหม่ของซีซั่นถัดไป (ทดสอบ: SEASON_END_MS) */
const SEASON_END_MS = Number(process.env.SEASON_END_MS) > 0 ? Number(process.env.SEASON_END_MS) : 10 * 60_000;
/** ประกาศซ้ำทุกนาที คนที่เพิ่งต่อเข้ามาจะได้เห็นเวลาที่เหลือ */
const SEASON_ANNOUNCE_MS = 60_000;

/** gameState.victory */
export type Victory = { kingdomId: string; kind: string; day: number };
type KingdomSummary = { name?: string; pop?: number; owner?: { userId?: string; name?: string } | null; personality?: string };
type Save = (runtime: WorldRuntime) => Promise<void>;
type Net = Pick<GameNet, "announce" | "resetForNewSeason">;

/** ผลซีซั่นที่จบแล้ว (ส่งใน welcome เป็น lastSeason ให้ UI แสดงหน้าผลซีซั่น) */
export type SeasonResult = {
  season: number;
  winner: { kingdomId: string; name: string; owner: string | null };
  kind: string;
  day: number;
  endedAt: number;
  kingdoms: Record<string, { name?: string; pop?: number; owner?: string | null; personality?: string }>;
};

/** แถว world_seasons → SeasonResult */
export function toSeasonResult(row: {
  season: number; winnerKingdom: string; winnerName: string; kind: string; day: number; summary: unknown; endedAt: Date | string;
}): SeasonResult {
  const kingdoms = ((row.summary as { kingdoms?: SeasonResult["kingdoms"] } | null)?.kingdoms ?? {}) as SeasonResult["kingdoms"];
  return {
    season: row.season,
    winner: { kingdomId: row.winnerKingdom, name: row.winnerName, owner: kingdoms[row.winnerKingdom]?.owner ?? null },
    kind: row.kind,
    day: row.day,
    endedAt: new Date(row.endedAt).getTime(),
    kingdoms,
  };
}

/** เฝ้าดูผู้ชนะทุกวินาที คืน timer ไว้ให้ clearInterval ตอนปิด server */
export function watchSeason(runtime: WorldRuntime, net: Net, saveSnapshot: Save): ReturnType<typeof setInterval> {
  let ending: { endsAt: number; victory: Victory; announcedAt: number } | null = null;
  let resetting = false;
  return setInterval(() => {
    if (resetting) return;
    const v = runtime.state.victory as Victory | null;
    if (!v?.kingdomId) {
      ending = null;
      return;
    }
    const now = Date.now();
    if (!ending || ending.victory !== v) {
      ending = { endsAt: now + SEASON_END_MS, victory: v, announcedAt: 0 };
      console.log(`[season] ซีซั่น ${runtime.row.season} มีผู้ชนะ: ${v.kingdomId} (${v.kind}) วันที่ ${v.day} — เริ่มโลกใหม่ใน ${Math.round(SEASON_END_MS / 1000)} วินาที`);
    }
    if (now - ending.announcedAt >= SEASON_ANNOUNCE_MS) {
      ending.announcedAt = now;
      const k = runtime.state.kingdoms?.[v.kingdomId];
      net.announce(EVENTS.SEASON, {
        phase: "ending",
        season: runtime.row.season,
        winner: { kingdomId: v.kingdomId, name: k?.name ?? v.kingdomId, owner: k?.owner?.name ?? null },
        kind: v.kind,
        day: v.day,
        endsAt: ending.endsAt,
        // ข้อความไทยของผู้ช่วย2 (ไม่ใส่ wait เพราะ wait เป็นนาทีเกม — UI นับถอยหลังเวลาจริงจาก endsAt เอง)
        text: diploText(runtime.state, "season_end", { winner: v.kingdomId, kind: v.kind }) ?? `🏁 ซีซั่นนี้จบแล้ว — ผู้ชนะคือ [${k?.name ?? v.kingdomId}]`,
      });
    }
    if (now < ending.endsAt) return;
    resetting = true;
    const victory = ending.victory;
    ending = null;
    startNewSeason(runtime, net, saveSnapshot, victory)
      .catch((err) => console.error("[season] เริ่มซีซั่นใหม่ไม่สำเร็จ", err))
      .finally(() => {
        resetting = false;
      });
  }, 1000);
}

/** บันทึกผล + สร้างโลกใหม่ (seed ใหม่, ซีซั่น +1) แล้วให้ทุกคนต่อใหม่ */
export async function startNewSeason(runtime: WorldRuntime, net: Net, saveSnapshot: Save, victory: Victory): Promise<void> {
  const row = runtime.row;
  const state = runtime.state;
  const kingdoms = (state.kingdoms ?? {}) as Record<string, KingdomSummary>;
  const winner = kingdoms[victory.kingdomId];
  const nextSeed = String(randomInt(100_000_000, 999_999_999));
  await saveSnapshot(runtime); // ภาพสุดท้ายของโลกเก่า
  const entry = {
    worldId: row.id,
    season: row.season,
    seed: row.seed,
    winnerKingdom: victory.kingdomId,
    winnerUserId: winner?.owner?.userId ?? null,
    winnerName: winner?.name ?? victory.kingdomId,
    kind: String(victory.kind),
    day: Math.floor(Number(victory.day) || dayNumber(state.minutes)),
    summary: {
      kingdoms: Object.fromEntries(
        Object.entries(kingdoms).map(([id, k]) => [id, { name: k.name, pop: k.pop, owner: k.owner?.name ?? null, personality: k.personality }]),
      ),
    },
    nextSeed,
  };
  await repo.finishSeason(entry);
  row.seed = nextSeed;
  row.season += 1;
  runtime.createFresh();
  net.resetForNewSeason(toSeasonResult({ ...entry, endedAt: new Date() }));
  await saveSnapshot(runtime);
  console.log(`[season] เริ่มซีซั่น ${row.season} | seed ${row.seed}`);
}
