// การเชื่อมต่อฐานข้อมูล ใช้ได้ทั้ง Next.js (ฝั่ง server) และ game server
// (ไม่ใส่ import 'server-only' เพราะ game server เป็น Node ธรรมดา ห้าม import ไฟล์นี้จาก client component)
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

// ค่าตั้งต้นตรงกับ docker-compose.yml (postgres.js ยังไม่ต่อจริงจนกว่าจะมี query แรก จึงไม่พังตอน build)
const url = process.env.DATABASE_URL ?? "postgres://ailife:ailife_dev@127.0.0.1:5432/ailife";

// ใน dev Next.js โหลดโมดูลซ้ำบ่อย เก็บ connection ไว้ที่ globalThis จะได้ไม่เปิดใหม่ทุกครั้ง
const globalForDb = globalThis as unknown as { ailifeSql?: ReturnType<typeof postgres> };
const sql = globalForDb.ailifeSql ?? postgres(url, { max: 10 });
if (process.env.NODE_ENV !== "production") globalForDb.ailifeSql = sql;

export const db = drizzle(sql, { schema });
export { schema };
