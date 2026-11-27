// ออกตั๋วเข้าร่วม game server ให้ผู้ที่ล็อกอินแล้ว (ดู docs/MULTIPLAYER.md หัวข้อ "การยืนยันตัวตนบน WebSocket")
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { signGameTicket } from "@/lib/game-ticket";

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) {
    return Response.json({ error: { message: "ยังไม่ได้ล็อกอิน" } }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const secret = process.env.GAME_TICKET_SECRET;
  if (!secret) {
    return Response.json({ error: { message: "server ยังไม่ได้ตั้ง GAME_TICKET_SECRET" } }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  const ticket = signGameTicket({ userId: session.user.id, name: session.user.name }, secret);
  const url = process.env.NEXT_PUBLIC_GAME_SERVER_URL ?? "ws://127.0.0.1:3001";
  return Response.json({ ticket, url }, { headers: { "Cache-Control": "no-store" } });
}
