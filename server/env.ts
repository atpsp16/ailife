// อ่าน .env.local แบบเดียวกับ Next.js แล้วตรวจค่าที่ game server ต้องใช้
import { loadEnvConfig } from "@next/env";
import { devOrigins } from "@/lib/origins";

loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`ยังไม่ได้ตั้ง ${name} (ดู .env.example)`);
  return v;
}

export const ENV = {
  databaseUrl: process.env.DATABASE_URL ?? "postgres://ailife:ailife_dev@127.0.0.1:5432/ailife",
  ticketSecret: required("GAME_TICKET_SECRET"),
  host: process.env.GAME_SERVER_HOST ?? "127.0.0.1",
  port: Number(process.env.GAME_SERVER_PORT ?? 3001),
  /** origin ของหน้าเว็บที่อนุญาตให้ต่อ WebSocket (กันเว็บอื่นแอบต่อ) */
  allowedOrigins: process.env.GAME_ALLOWED_ORIGINS
    ? process.env.GAME_ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : devOrigins(),
};
