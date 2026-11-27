# มัลติเพลเยอร์: โลกถาวร 24 ชม.

ตัดสินใจโดยผู้ใช้: **โลกถาวรที่เดินตลอด 24 ชม.** · **รันบนเครื่องตัวเองก่อน (Docker)** · **ล็อกอินจริง**

## ภาพรวม

```
เบราว์เซอร์ (Next.js client)
  ├─ หน้าเว็บ/ล็อกอิน ── HTTP ──► Next.js (web :3000) ── Better Auth ──► PostgreSQL
  └─ เกม ─────────── WebSocket ─► Game server (:3001) ──── snapshot / log ──► PostgreSQL
                                   └─ รันเอนจิ้นเกม (game/core + sim + ai + commands) ตลอดเวลา
```

- **Game server เป็นเจ้าของโลก (authoritative)**: รัน `Simulation` ตลอด 24 ชม. ผู้เล่นส่ง "คำสั่ง" (ชุดเดียวกับ `executeCommand` ใน docs/ENGINE.md §6) server ตรวจสิทธิ์และเงื่อนไข แล้วส่งสถานะกลับให้ทุกคน → โกงไม่ได้ ทุกคนเห็นโลกเดียวกัน
- เอนจิ้นที่เขียนใหม่ไม่แตะ DOM และ deterministic จึงรันบน server ได้ทันทีโดยไม่ต้องแก้
- client เป็น "จอแสดงผล + ช่องส่งคำสั่ง": เก็บสำเนาโลกที่ได้จาก server แล้วให้ renderer (Pixi/Canvas2D) กับ UI อ่านสำเนานั้น
- โหมดเล่นคนเดียว (sim รันในเบราว์เซอร์) **ยังเก็บไว้** สำหรับพัฒนา/ทดสอบ/เล่นออฟไลน์

## เทคโนโลยี

| ส่วน | ใช้ | เหตุผล |
| --- | --- | --- |
| ฐานข้อมูล | **PostgreSQL 18** (Docker `postgres:18-alpine`) | เสถียร, JSONB เก็บ snapshot โลกได้ดี, ขยายได้ |
| ORM / migration | **Drizzle ORM 0.45 + drizzle-kit** | เบา, TypeScript, SQL ตรงไปตรงมา |
| ไดรเวอร์ | `postgres` (postgres.js) | เร็ว ใช้ได้ทั้ง Next.js และ game server |
| ล็อกอิน | **Better Auth 1.7** (อีเมล/รหัสผ่าน, เพิ่ม Google ทีหลัง) | ต่อ Drizzle + Postgres ตรง, มี handler สำหรับ Next.js |
| เรียลไทม์ | **WebSocket** (`ws`) บน game server (Node, รันด้วย `tsx`) | Next.js ถือการเชื่อมต่อค้างไม่ได้ จึงแยก server |
| Redis | ยังไม่ใช้ | ค่อยเพิ่มเมื่อมีหลาย server |

## ฐานข้อมูล (`lib/db/schema/*`)

- ตารางของ Better Auth: `user`, `session`, `account`, `verification`
- `worlds`: `id, name, seed, map_size, status ('running'|'paused'), time_scale (นาทีในเกมต่อวินาทีจริง), settings jsonb, created_at`
- `world_members`: `world_id, user_id, kingdom_id, role ('player'|'admin'), ai_when_offline boolean, joined_at, last_seen_at` — unique(world_id, kingdom_id), unique(world_id, user_id)
- `world_snapshots`: `world_id, minutes, version, data jsonb (gameState + world), created_at` — เก็บล่าสุด N อัน
- `command_log`: `id, world_id, minutes, user_id, kingdom_id, type, params jsonb, ok, created_at` — ไว้ตรวจย้อนหลัง/เล่นซ้ำ (เอนจิ้น deterministic: snapshot + คำสั่ง = กู้โลกได้)

## การยืนยันตัวตนบน WebSocket

client ขอ "ตั๋ว" จาก `GET /api/game/ticket` (Next.js ตรวจ session ของ Better Auth) → ได้ token อายุสั้นที่เซ็นด้วย `GAME_TICKET_SECRET` → ส่งเป็นข้อความแรกบน WebSocket → game server ตรวจลายเซ็นและอายุ แล้วผูกการเชื่อมต่อกับ `userId`

## โปรโตคอล (JSON บน WebSocket, เวอร์ชันแรก)

client → server: `hello {ticket, v}` (ภายใน 5 วินาที, `v` = `PROTOCOL_VERSION` ใน game/core/protocol.js ไม่ตรง → ปิดด้วยรหัส 4010 แล้ว client บอกให้โหลดหน้าใหม่ — **เพิ่มเลขทุกครั้งที่รูปแบบข้อความเปลี่ยน**) · `claim {kingdomId}` · `cmd {id, type, params}` (ใช้อาณาจักรของผู้เล่นเสมอ, ไม่เกิน 10 ครั้ง/วินาที) · `setAiWhenOffline {value}` · `setSpeed {value: 0|1|2|4}` (admin เท่านั้น) · `ping`
server → client:
- `welcome {you: {userId, name, kingdomId, role, aiWhenOffline}, world: {id, name, timeScale}, freeKingdoms, snapshot: {gameState, world}}` · `claimed {kingdomId, role}`
- `tick {minutes, day, speed, buildingsVersion, tiles?, logs?, kingdoms?, relations?, agents?, monsters?, drops?, history?: {length, last}}` สูงสุด 5 ครั้ง/วินาที — **ส่งเฉพาะส่วนที่เปลี่ยน** (ส่วนที่ไม่มี = เหมือนเดิม) และไม่ส่งเลยถ้าไม่มีอะไรเปลี่ยน (เช่น ตอนหยุดเวลา) | `tiles` = เฉพาะช่องที่เปลี่ยน, `logs` = รายการใหม่, `agents` = เฉพาะฟิลด์ใน `AGENT_FIELDS` (server/net.ts)
- `cmdResult {id, result}` · `event {type, payload}` (toast/sfx ที่มี `kingdomId` ส่งเฉพาะเจ้าของเมืองนั้น ไม่มี = ทุกคน) · `error {message}` (client แสดงเป็น toast) · `pong`
- คำสั่งพิเศษตอนออนไลน์: `configureKingdom` ส่ง `aiEnabled` ไม่ได้ (server คุม `ai.enabled` เอง) ให้ใช้ `setAiWhenOffline` แทน

## กติกาของโลกถาวร

- เวลาไม่หยุดเพราะผู้เล่น: ปุ่มหยุด/ความเร็วเป็นของ admin เท่านั้น (`setSpeed` → `gameState.speed` เซฟไปกับ snapshot ทุกคนได้ toast) | เวลาจริงที่เดิน = `time_scale` ต่อโลก (นาทีเกม/วินาที ค่าเริ่มต้น 3 → 1 วันเกม = 8 นาทีจริง, ผู้ใช้เลือก) × `speed`
- admin = คนแรกที่ครอบครองเมืองในโลกนั้น (ไม่ใช่คนแรกที่สมัคร)
- ผู้เล่นเป็นเจ้าของ 1 อาณาจักรต่อโลก อาณาจักรที่ไม่มีเจ้าของ AI คุม
- ผู้เล่นออฟไลน์: ถ้าเปิด `ai_when_offline` สมอง AI ดูแลแทน (`kingdom.ai.enabled = true` ตอนออฟไลน์) และข้อเสนอการค้า/ซื้อที่ "สภาเมือง" ตัดสินแทน
- server เซฟ snapshot ทุก 1 นาทีจริง และตอนปิด, โหลด snapshot ล่าสุดตอนเปิด
- ช่วงแรก: 1 โลก ต่อ 1 process, สูงสุด 5 อาณาจักร (K1–K5) | ขยายจำนวนเมือง/หลายโลกทีหลัง

## ลำดับงาน

1. **ฐาน (ทำคู่กับเอนจิ้นได้)**: Docker Compose + Postgres, Drizzle schema + migration, Better Auth + หน้า สมัคร/ล็อกอิน/ออกจากระบบ, `/api/game/ticket`
2. **Game server (หลังเอนจิ้นนิ่ง)**: ลูปโลก + เซฟ snapshot + WebSocket + ตรวจสิทธิ์คำสั่ง, ฝั่ง client: ชั้นเชื่อมต่อ + โหมดออนไลน์ + เลือก/รับอาณาจักร
3. **ขัดเกลา**: ต่อใหม่อัตโนมัติ, interpolate ตำแหน่ง, แชทผู้เล่น, คิวข้อเสนอ, เพิ่มจำนวนเมือง, ล็อกอิน Google, ขึ้น cloud

## วิธีรันในเครื่อง

ครั้งแรก: copy `.env.example` → `.env.local` แล้วตั้ง `BETTER_AUTH_SECRET` และ `GAME_TICKET_SECRET` เป็นค่าสุ่มยาว (ขั้นตอนเต็มอยู่ใน README หัวข้อ "เล่นออนไลน์ (หลายคน)")

```bash
npm run db:up                  # PostgreSQL (Docker, 127.0.0.1:5432)
npm run db:migrate             # สร้างตาราง (ครั้งแรก / เมื่อ schema เปลี่ยน)
npm run dev                    # เว็บ :3000
npm run server                 # game server ws://127.0.0.1:3001
```

แล้วสมัครที่ `/register` → เปิด `/?mode=online` → เลือกเมือง
