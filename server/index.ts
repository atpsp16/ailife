// Game server ของโลกถาวร: รันเอนจิ้นตลอดเวลา + WebSocket + เซฟ snapshot ลง Postgres
// รัน: npm run server   (ต้องมี Postgres: npm run db:up และ npm run db:migrate)
import { ENV } from "./env";
import { randomInt } from "node:crypto";
import { SAVE_VERSION } from "@/game/core/defaults";
import { formatClock, dayNumber } from "@/game/core/clock";
import * as repo from "./repo";
import { WorldRuntime } from "./world-runtime";
import { GameNet } from "./net";
import { watchSeason } from "./season";

const LOOP_MS = 50; // เดินเอนจิ้น 20 ครั้ง/วินาที (เวลาในเกมเดินตาม timeScale ของโลก ไม่ขึ้นกับค่านี้)
const SNAPSHOT_MS = 60_000;


async function main() {
  const row = await repo.getOrCreateWorld({ name: "โลกหลัก", seed: String(randomInt(100_000_000, 999_999_999)), mapSize: 48, timeScale: 3 }); // 3 นาทีเกม/วินาที → 1 วันเกม = 8 นาทีจริง (ผู้ใช้เลือก)
  const runtime = new WorldRuntime(row);
  const snapshot = await repo.latestSnapshot(row.id);
  const how = runtime.boot(snapshot?.data ?? null);
  if (how === "created") await saveSnapshot(runtime);
  console.log(`[world] ${row.name} (${row.id}) ${how === "loaded" ? "โหลดจาก snapshot" : "สร้างใหม่"} | seed ${row.seed} | ${row.mapSize}×${row.mapSize} | timeScale ${row.timeScale} นาที/วินาที`);

  const net = new GameNet(runtime);
  await net.start();
  console.log(`[net] WebSocket ที่ ws://${ENV.host}:${ENV.port} (origin ที่อนุญาต: ${ENV.allowedOrigins.join(", ")})`);

  let last = performance.now();
  let errorsInRow = 0;
  const loop = setInterval(() => {
    const now = performance.now();
    const dt = Math.min(1, (now - last) / 1000);
    last = now;
    try {
      runtime.advance(dt);
      errorsInRow = 0;
    } catch (err) {
      errorsInRow++;
      if (errorsInRow <= 3 || errorsInRow % 100 === 0) console.error(`[sim] error (${errorsInRow} ครั้งติดกัน)`, err);
    }
  }, LOOP_MS);

  const snapTimer = setInterval(() => {
    saveSnapshot(runtime).catch((err) => console.error("[db] เซฟ snapshot ไม่สำเร็จ", err));
  }, SNAPSHOT_MS);

  // จบซีซั่น (§21): ดู server/season.ts
  const seasonTimer = watchSeason(runtime, net, saveSnapshot);

  const status = setInterval(() => {
    const s = runtime.state;
    console.log(`[world] วันที่ ${dayNumber(s.minutes)} ${formatClock(s.minutes)} | ชาวเมือง ${runtime.world.agents.length} | ผู้เล่นออนไลน์ ${net.onlineCount}`);
  }, 60_000);

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`[server] ได้รับ ${signal} กำลังเซฟแล้วปิด...`);
    clearInterval(loop);
    clearInterval(snapTimer);
    clearInterval(status);
    clearInterval(seasonTimer);
    await net.stop();
    await saveSnapshot(runtime).catch((err) => console.error("[db] เซฟตอนปิดไม่สำเร็จ", err));
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  // Windows: ปิดหน้าต่าง terminal = SIGHUP (มีเวลาราว 10 วินาที), Ctrl+Break = SIGBREAK → เซฟก่อนปิดเหมือนกัน
  process.on("SIGHUP", () => void shutdown("SIGHUP"));
  if (process.platform === "win32") process.on("SIGBREAK", () => void shutdown("SIGBREAK"));
}

async function saveSnapshot(runtime: WorldRuntime) {
  const data = runtime.snapshotData();
  await repo.saveSnapshot(runtime.row.id, runtime.state.minutes, SAVE_VERSION, data);
}

main().catch((err) => {
  console.error("[server] เริ่มไม่สำเร็จ", err);
  process.exit(1);
});
