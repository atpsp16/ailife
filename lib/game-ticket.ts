// "ตั๋ว" อายุสั้นสำหรับยืนยันตัวตนบน WebSocket ของ game server
// Next.js (/api/game/ticket) เซ็นให้ผู้ที่ล็อกอินแล้ว → client ส่งเป็นข้อความแรก → game server ตรวจลายเซ็นและอายุ
// ใช้ทั้งใน Next.js และ game server (Node ธรรมดา) จึงไม่ใส่ 'server-only' ห้าม import จาก client component
import { createHmac, timingSafeEqual } from "node:crypto";

export type GameTicket = { userId: string; name: string; exp: number };

const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64url");

export function signGameTicket(payload: Omit<GameTicket, "exp">, secret: string, ttlSeconds = 60): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

/** คืนข้อมูลในตั๋วถ้าลายเซ็นถูกและยังไม่หมดอายุ ไม่งั้นคืน null */
export function verifyGameTicket(token: unknown, secret: string): GameTicket | null {
  if (typeof token !== "string" || token.length > 2048) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body, secret));
  const actual = Buffer.from(sig);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as GameTicket;
    if (typeof data.userId !== "string" || typeof data.exp !== "number") return null;
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return data;
  } catch {
    return null;
  }
}
