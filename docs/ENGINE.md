# เอนจิ้นเกม AI Life (เวอร์ชัน 5) — ข้อตกลงกลางของทีม

เอกสารนี้คือสัญญาระหว่างผู้ช่วยทุกคน ถ้าต้องเปลี่ยนสิ่งที่เขียนไว้ที่นี่ แจ้ง **ai-16** ก่อนเสมอ

> **มัลติเพลเยอร์:** เกมจะเป็นโลกถาวร 24 ชม. ที่เอนจิ้นรันบน game server (ดู `docs/MULTIPLAYER.md`) — กติกาหัวข้อ 2 (ห้ามแตะ DOM, deterministic) จึงเป็นข้อบังคับ ไม่ใช่แค่ความสะอาดของโค้ด

## 0. เป้าหมาย

- เขียนกลไกเกม (simulation) ใหม่ให้แก้บั๊กจาก QA ทั้งหมด และ **ผลเหมือนกันทุก FPS / ทุกเครื่อง** (fixed-step + RNG มี seed)
- เขียนสมอง AI ของแต่ละเมืองเองในเครื่อง (utility AI ตามบุคลิก) และบทพูดภาษาไทยจากเทมเพลต
- **ลบ LLM ทั้งหมด**: ไม่มี API key ไม่มี API route ไม่มีการเรียกเครือข่ายจากเกม
- ภาพ (PixiJS/Canvas2D) และหน้าจอ UI ใช้ต่อได้ โดยอ่านข้อมูลตามสัญญาในหัวข้อ 5 และ 12

## 1. โครงสร้างและผู้ดูแล

| พาธ | หน้าที่ | ผู้ดูแล |
| --- | --- | --- |
| `game/core/` (rng, clock, events, logs, ids, state, defaults, map, time) | แกนกลาง | ai-16 |
| `game/sim/Simulation.js`, `game/sim/systems/index.js`, `game/commands/` | ตัวเดินเวลา, ลำดับระบบ, ตัวกลางคำสั่ง | ai-16 |
| `game/engine/` (loop, input), `game/index.js`, `game/audio/` | ลูปเฟรม, การต่อสาย | ai-16 |
| `game/sim/world/**` (generate, grid, pathfinding, ...) | สร้างแผนที่, query ของกริด, หาเส้นทาง | ผู้ช่วย3 |
| `game/sim/systems/{agents,construction,population,health}.js` | ชาวเมือง, อาคาร, ประชากร, สุขภาพ | ผู้ช่วย3 |
| `game/world/IsometricWorld.js`, `game/world/agents.js` (จะลบ) | ภาชนะข้อมูลโลก + กล้อง | ผู้ช่วย3 |
| `game/config/balance/{world,society}.js` | ค่าสมดุลโลก/สังคม | ผู้ช่วย3 |
| `game/sim/systems/{economy,professions,guild,research,worldEvents,history}.js` | เศรษฐกิจ, อาชีพ, กิลด์/มอนสเตอร์, เทค, เหตุการณ์, สถิติ | ผู้ช้วย5 |
| `game/config/{buildings,professions}.js`, `game/config/balance/{economy,guild}.js` | ข้อมูลอาคาร/เทค/ฤดู/อาชีพ + ค่าสมดุล | ผู้ช้วย5 |
| `game/ai/**` ยกเว้น `game/ai/dialogue/**` | สมอง AI, บุคลิก | ผู้ช้วย6 |
| `game/sim/systems/{territory,diplomacy}.js`, `game/config/balance/{diplomacy,ai}.js` | ดินแดน, การทูต, สงคราม | ผู้ช้วย6 |
| `game/ai/dialogue/**` | บทพูด/ความคิดภาษาไทย | ผู้ช่วย2 |
| `game/persistence/**`, `game/schemas/**` | เซฟ/โหลด v5 + การตรวจไฟล์ | ผู้ช่วย2 |
| การลบ LLM: `app/api/godofapi`, `lib/godofapi`, `game/config/providers.js`, `.env*`, README | — | ผู้ช่วย2 |
| `game/ui/**`, `components/**`, `styles/**`, `app/layout.tsx`, `app/page.tsx` | หน้าจอ | ผู้ช่วย1 |
| `game/render/**`, `game/world/render/**` | การวาด | ผู้ช่วย4 |
| `docs/ENGINE.md`, `tests/core.test.js`, `vitest.config.mjs`, `package.json`, `next.config.ts` | — | ai-16 |

ไฟล์ของคนอื่น: **อ่านได้ ห้ามแก้** ถ้าต้องการให้เปลี่ยน ส่งข้อความหาเจ้าของ (หรือ ai-16)

## 2. กติกาของแกนเกม (core / sim / ai / commands)

1. **ห้าม import** จาก `game/ui`, `game/render`, `game/world/render`, `game/engine`, `game/audio`, `components`, และห้าม import `game/world/IsometricWorld.js` — ใช้ `ctx.world` แทน
2. **ห้ามแตะ DOM / window / document / localStorage** — สื่อสารกับ UI ผ่าน `emit()` (หัวข้อ 8) เท่านั้น
3. **ห้ามใช้ `Math.random()` / `Date.now()`** — ใช้ `ctx.rng` และ `ctx.minutes`
4. **ห้ามเขียนตัวเลขสมดุลตายตัวในโค้ด** — อ่านจาก `ctx.balance.<หมวด>` (`game/config/balance/*.js`)
5. state ที่ต้องเซฟต้องอยู่ใน `gameState` หรือในข้อมูลโลก (`grid/agents/monsters/drops`) เท่านั้น ตัวแปรระดับโมดูลใช้ได้แค่ **cache ที่สร้างใหม่ได้ใน `onReset`**
6. ข้อความที่สร้างต้องเป็นข้อความล้วน ห้ามมี HTML

## 3. เวลาและการเดิน step

- `gameState.minutes` = นาทีนับจากวันที่ 1 เวลา 00:00 (เริ่ม 390 = 06:30) | `gameState.day = 1 + minutes/1440`
- **1 step = 1 นาทีในเกม** | ความเร็ว 1x = 15 นาทีในเกมต่อวินาทีจริง (2x/4x คูณตาม) | ตามไม่ทันเกิน 240 step/เฟรมจะทิ้งเวลาที่ค้าง
- hook ของระบบ: `onReset(ctx)` หลังสร้างโลก/โหลดเซฟ · `onTick(ctx)` ทุกนาที · `onHour(ctx)` ต้นชั่วโมง · `onDay(ctx)` เที่ยงคืน
- ลำดับระบบ (ดู `game/sim/systems/index.js`): agents → guild → construction → economy → population → health → professions → research → territory → diplomacy → worldEvents → ai → history
- ช่วยเวลา: `game/core/clock.js` → `dayNumber, hourOf, minuteOfDay, seasonOf, isWinter, isNight, formatClock` (ฤดูละ 7 วัน, กลางคืน 19:00–04:59)
- `ctx` = `{ state, world, rng, emit, balance, minutes, day, hour }`

## 4. RNG, การเล่นซ้ำได้, id

- `game/core/rng.js`: `createRng(seed)` → `next() float(min,max) int(min,max) chance(p) pick(list) shuffle(list) getState() setState(s)` | `hashSeed(value)` (FNV-1a)
- **stream ของ sim**: `ctx.rng` ตัวเดียว state เก็บใน `gameState.rngState` ทุก step (เซฟ/โหลดแล้วสุ่มต่อจากเดิม) สมอง AI และบทพูดใช้ตัวนี้ด้วย
- **stream ของการสร้างแผนที่**: `createRng(hashSeed(\`${seed}:world\`))` ใช้เฉพาะใน `generateWorld` (ไม่ต้องเซฟ)
- id: `nextId(prefix)` จาก `game/core/ids.js` (ตัวนับ `gameState.nextId`) — ห้ามใช้เวลา/สุ่มทำ id
- เกณฑ์: seed เดิม + คำสั่งเดิม → hash ของ state เท่ากัน ไม่ว่า dt ต่อเฟรมเป็นเท่าไร และหลังเซฟ/โหลดกลางทาง

## 5. ข้อมูลเกม (state v5)

### 5.1 `gameState`
```js
{ version: 5, seed, mapSize, minutes, day, speed, activeKingdom, overlays: { territory, grid, fog, sfx },
  relations: { 'K1-K2': -100..100 },   // key เรียงตัวอักษร ใช้ getRelationKey(a, b)
  kingdoms: { K1: Kingdom, ... },
  aiLogs: [], aiChatLogs: [], eventLogs: [],   // เขียนผ่าน game/core/logs.js เท่านั้น
  kingdomLogs: {},                              // { [kingdomId]: เหตุการณ์ที่มี kingdomId ของอาณาจักรนั้น } สูงสุด 40/อาณาจักร (ผู้เล่นออฟไลน์นานยังเห็นข่าวเมืองตัวเอง)
  history: [],                                 // สถิติรายวันสำหรับกราฟ (history system)
  rngState, nextId }
```

### 5.2 Kingdom (`createKingdomObject` ใน `game/core/defaults.js`)
- ค่าที่ UI/AI อ่าน (ระบบผู้ดูแลต้องอัปเดตให้ตรงของจริง):
  `id, name, color(emoji), hex, regime, personality, pop, beds, sickCount, happiness(0–100), unrest(0–100), tax(จำนวนเต็ม 0–30), rationKey('frugal'|'normal'|'generous'), ration(ป้ายไทย), resources{food,wood,stone,gold,herbs}, rates{...}(ยอดสุทธิจริงต่อวัน), techs[], crystals{small,medium,rare}, guildExp, huntMode, statusText, lastThought, lastAction`
- `pop / beds / sickCount` = **ค่าที่คำนวณจากของจริงเท่านั้น** (จำนวน agents / ผลรวมเตียงของอาคาร / คนป่วย) โดยระบบ population/health
- กล่องข้อมูลภายใน (เจ้าของเพิ่มฟิลด์ข้างในได้เอง): `econ` (ผู้ช้วย5), `society` (ผู้ช่วย3), `diplo` (ผู้ช้วย6), `ai` (ผู้ช้วย6: `{ enabled, manualPolicy, nextThinkAt, memory }`)
- ต้องการฟิลด์ระดับบนใหม่ → แจ้ง ai-16

### 5.3 ข้อมูลโลก (`ctx.world`; ในเกมคือ `isoWorld`)
- `grid[gx][gy]` = tile object (**คงรูปแบบนี้** เพราะ renderer อ่านตรง; ทำ typed array เป็น cache ภายในได้):
  `{ gx, gy, terrain:'grass'|'water'|'mountain', biome, deco, elevation, hasWaterfall, object: {type, amount, maxAmount}|null, building: Building|null, owner: kingdomId|null, explored, reserved: 'plaza'|null, regrow?: {type, at} }`
- `Building` = `{ id, type, kingdom, door: {gx, gy}, gx, gy }` (renderer อ่าน `type`, `kingdom`) | `world.buildingsVersion` เพิ่มทุกครั้งที่วาง/เปลี่ยนอาคาร (ใช้เป็น key ของ cache)
- `agents[]` — ฟิลด์ที่ renderer/UI อ่าน (ห้ามเปลี่ยนชื่อ): `id, name, kingdom, gx, gy, dir, walkPhase, state, profession, rank, achProgress, inGuild, isSick, carrying, skinTone, hairColor, casualColor, age` | ฟิลด์ภายในของผู้ช่วย3 เพิ่มได้ (เช่น `homeId, path, health`)
- `monsters[]` — `id, type, name, gx, gy, hp, maxHp, atk, tier, hitFlash, animOffset`
- `drops[]` — `id, gx, gy, tier, anim, kingdom?`
- `KINGDOM_SPAWNS` และ `MAP_SIZE` อยู่ใน `game/core/map.js` (generateWorld เรียก `updateKingdomSpawnsForMapSize`)
- ข้อมูลกล้อง/การวาด (`camera, hoveredTile, animTime, groundCache`) อยู่ใน isoWorld ไม่ใช่ข้อมูลเกม ไม่เซฟ

## 6. คำสั่ง (`game/commands/index.js`)

```js
executeCommand(kingdomId, type, params, { source: 'player'|'ai', dryRun }) → { ok, reason?, message?, sfx?, data? }
canExecute(kingdomId, type, params)  // dryRun
```
- handler `(ctx, params)` โดย `ctx` = ctx ของ sim + `{ kingdomId, kingdom, source, dryRun }` | **ตรวจเงื่อนไขทุกอย่างใน handler** | `dryRun` ห้ามแก้ state
- ok → `message` (ไทย) ถูกบันทึกลง eventLogs อัตโนมัติ, player เห็น toast | ไม่ ok → `reason` (ไทย) player เห็น toast เตือน
- แต่ละไฟล์ระบบ export `xxxCommands = { type: handler }` แล้ว `systems/index.js` ลงทะเบียนให้

| คำสั่ง | params | ผู้ดูแล |
| --- | --- | --- |
| `build` | `{ buildingType }` → `data: { gx, gy, buildingId }` | ผู้ช่วย3 |
| `inviteImmigrant` / `holdFestival` | `{}` | ผู้ช่วย3 |
| `healSick` | `{}` | ผู้ช่วย3 |
| `setLaborFocus` | `{ focus: 'balanced'|'food'|'wood'|'stone'|'gold'|'herbs' }` | ผู้ช่วย3 |
| `setTax` | `{ rate }` (จำนวนเต็ม 0–30) | ผู้ช้วย5 |
| `setRation` | `{ key }` | ผู้ช้วย5 |
| `research` | `{ techId }` | ผู้ช้วย5 |
| `assignProfession` | `{ agentId, profession }` | ผู้ช้วย5 |
| `recruitGuild` | `{ agentId }` | ผู้ช้วย5 |
| `toggleHunt` | `{ on? }` | ผู้ช้วย5 |
| `exchangeCrystal` | `{ tier }` | ผู้ช้วย5 |
| `respondOffer` | `{ offerId, accept: boolean }` (ตอบข้อเสนอในคิวของอาณาจักรตัวเอง — ดู §17) | ผู้ช้วย6 |
| `say` | `{ text, to?: kingdomId }` (แชทผู้เล่น ≤ 200 ตัว ตัดอักขระควบคุม ผู้พูด = อาณาจักรนี้ ชื่อผู้เล่นจาก `kingdom.owner?.name` — ดู §17) | ผู้ช้วย6 |
| `market` | `{ side: 'buy'|'sell', resource: 'food'|'wood'|'stone'|'herbs', amount }` (ซื้อ/ขายกับตลาดกลางด้วยทอง: ค่าธรรมเนียม + เพดานต่อวันกันปั๊มทอง, มีร้านค้าได้ราคาดีขึ้น — ทางฟื้นเมื่ออาหารหมดแต่มีทอง) | ผู้ช้วย5 |
| `gift` | `{ to, resource, amount }` | ผู้ช้วย6 |
| `trade` | `{ to, give: {resource, amount}, get: {resource, amount} }` (อีกฝ่ายต้องยอม) | ผู้ช้วย6 |
| `buyLand` | `{ from }` (ผู้ขายต้องยอม, โอนเฉพาะช่องว่างติดชายแดน ไม่โอนอาคาร) | ผู้ช้วย6 |
| `conquer` | `{ target }` (ผลตามกำลัง มีโอกาสแพ้ มี cooldown) | ผู้ช้วย6 |
| `claimLand` | `{ toward? }` (toward = kingdomId ให้ผนวกเป็นแนวเข้าหาอาณาจักรนั้น ไม่ใส่ = แบบเดิม; ผนวกช่องว่างไม่มีเจ้าของที่ติดเขต ราคาขึ้นตามขนาดเขต — ทางเดียวที่ขยายเขตเข้าที่ว่าง อาคารใหม่ไม่ได้ที่ฟรี) | ผู้ช้วย6 |
| `aiThink` | `{}` (ให้ AI ของอาณาจักรนี้คิดเดี๋ยวนี้ — ปุ่ม ⚡) | ผู้ช้วย6 |
| `aiChat` | `{ topic? }` (เริ่มรอบคุย topic ≤200 ตัวอักษร มี cooldown — ปุ่ม 💬/โยนหัวข้อ) | ผู้ช้วย6 |
| `configureKingdom` | `{ name?, personality?, aiEnabled?, manualPolicy?: false }` (หน้าตั้งค่า: ชื่อ 1–40 ตัว ตัดอักขระควบคุม/สลับทิศทาง, บุคลิก → ระบอบตาม `KINGDOM_PALETTES`, เปิด/ปิด AI, คืนสิทธิ์นโยบายให้ AI — ค่าที่ไม่เปลี่ยนคืน ok:false) — `game/commands/kingdom.js` | ai-16 |

- **UI ส่งคำสั่งผ่าน `dispatchCommand(type, params, { kingdomId? })` ใน `game/client/dispatch.js` เท่านั้น** (คืน Promise; โหมดคนเดียวเรียก executeCommand ในเครื่อง, โหมดออนไลน์ส่งไป game server) และใช้ `myKingdomId()` / `isOnline()` / `isConnected()` จากไฟล์เดียวกัน
  - `isOnline()` = หน้านี้เปิดแบบออนไลน์ (แม้ยังต่อไม่ติด) → loop ไม่เดินเวลาในเครื่อง | `isConnected()` = ต่อ server ติดแล้ว | ออนไลน์แต่ยังไม่ติด: `dispatchCommand` คืน ok:false และ `myKingdomId()` = null
  - `kingdomId` ใช้ได้เฉพาะโหมดคนเดียว (เช่น หน้าตั้งค่าแก้ได้ทุกเมือง) — ออนไลน์ server ใช้อาณาจักรของบัญชีนั้นเสมอ ค่านี้ถูกเมิน
  - ห้าม UI แก้ `gameState` ตรงๆ ทั้งสองโหมด (ออนไลน์จะถูก tick ถัดไปเขียนทับ)

- `setTax/setRation` จาก `source: 'player'` → ตั้ง `kingdom.ai.manualPolicy = true` (AI จะไม่เขียนทับจนกว่าผู้เล่นคืนสิทธิ์ใน UI)

## 7. API ที่ระบบเรียกใช้กัน (ต้อง export ตามชื่อนี้)

**เศรษฐกิจ — `game/sim/systems/economy.js` (ผู้ช้วย5)** — ทุกการเพิ่ม/ลดทรัพยากร **ต้อง** ผ่านฟังก์ชันเหล่านี้
- `marketQuote(state, kingdomId, side, resource, amount) → { ok, reason?, gold, unitPrice, fee, remainingToday }` — ราคาก่อนสั่ง ไม่แก้ state ไม่ใช้ rng (UI แสดงราคา/disabled, AI ประเมินทางเลือก) คำสั่ง `market` ต้องใช้ตัวเดียวกันคิดราคา
- `storageCap(ctx, kingdomId) → { food, wood, stone, gold, herbs }`
- `addResource(ctx, kingdomId, key, amount, source) → number` (ที่เพิ่มได้จริงหลัง clamp, ลงบัญชีรายวันแยกแหล่ง `source` เช่น 'gather','building','trade','gift','event','tax','crystal')
- `canAfford(kingdom, cost) → boolean` · `spend(ctx, kingdomId, cost, source) → boolean` (cost = `{ wood: 10, ... }`)
- อัตราต่อวัน (`kingdom.rates`) = ยอดสุทธิจริงของวันก่อน (รวมของที่ชาวเมืองขนมา)

**โลก — `game/sim/world/grid.js` (ผู้ช่วย3)** (รับ `world` ตรงๆ เพื่อให้ UI/AI/เทสต์เรียกได้)
- `getTile(world, gx, gy)`, `isWalkable(world, gx, gy)`, `territoryTiles(world, kId)`, `territoryCount(world, kId)`, `freeBuildSlots(world, kId)`, `kingdomBuildings(world, kId, type?)`, `hasBuilding(world, kId, type)`, `bedsOf(world, kId)`, `borderTiles(world, fromKId, toKId)` (ช่องของ from ที่ติดเขต to), `isReachable(...)`
- `game/sim/world/pathfinding.js`: `findPath(world, from, to, options)`
- `game/sim/world/generate.js`: `generateWorld(world, { seed, mapSize, kingdomIds, difficulty })` เติม grid/agents/monsters/drops ใหม่ทั้งหมด (เริ่มด้วยกระท่อม + ลาน)

**ความสุข / ความไม่สงบ** — economy (ผู้ช้วย5) คำนวณ `happiness`/`unrest` รายวันแบบเข้าหาค่าเป้าหมาย (ที่มาเก็บใน `kingdom.econ.mood`) **ระบบอื่นห้ามเขียนสองค่านี้ตรงๆ** ให้ใช้ `addEffect(...)` (ผลชั่วคราว) / `adjustMood(...)` ใน `economy.js` | API เศรษฐกิจอื่นที่มี: `freeSpace, removeResource, transferResource, buildingCost, notEnoughReason, formatCost`

**อื่นๆ**
- `game/sim/systems/territory.js` (ผู้ช้วย6): `militaryStrength(ctx, kId)`
- `game/sim/systems/diplomacy.js` (ผู้ช้วย6): `getRelationKey(a, b)`, `getRelation(state, a, b)`, `adjustRelation(ctx, a, b, delta, reason)`
- `game/sim/systems/professions.js` (ผู้ช้วย5): `professionBonus(ctx, agent)` ฯลฯ ตามที่ผู้ช่วย3 ต้องใช้ตอนเก็บของ (ตกลงกันเอง)

## 8. แจ้ง UI และบันทึก

- `game/core/events.js`: `emit(type, payload)`, `on(type, fn)` | ประเภท: `toast {message, tone, kingdomId?, ownerOnly?}` (ownerOnly = เตือนเฉพาะเจ้าของอาณาจักรนั้น: คนเดียวแสดงเมื่อเลือกอาณาจักรนั้นอยู่ ออนไลน์ส่งให้เจ้าของ — **ระบบเกมห้ามเช็ค `state.activeKingdom` เอง** เพราะบน server ไม่มีความหมาย), `log`, `sfx {kind}`, `chat`, `ai:decision`, `world:reset`, `world:tick {minutes}` (ออนไลน์: ใส่ tick จาก server ลง state เสร็จ — ใช้รอค่าใหม่หลัง cmdResult)
- `game/core/logs.js`: `pushEventLog(text, kingdomId?)`, `pushAiLog({ kingdomId, thought, action })`, `pushChat({ kingdomId, message, intent, replyTo? })` — มีเพดาน 60/60/50 อัตโนมัติ | `pushEventLog` ที่มี `kingdomId` ลง `kingdomLogs[kingdomId]` ด้วย (เพดาน 40) → ข่าวที่เจ้าของเมืองต้องรู้ (ถูกบุก สภาเมืองตัดสิน ได้ของขวัญ) ใส่ kingdomId ของฝั่งนั้นเสมอ | ข่าวที่สำคัญกับอาณาจักรเดียวแต่ไม่ต้องขึ้นบันทึกรวม (เช่น ฝั่งผู้รับของขวัญ) → `pushKingdomLog(text, kingdomId)` (ส่ง event `kingdom:log` ให้ server ส่งต่อ) — ห้ามเรียก `appendKingdomLog` ตรง
- toast ให้ใช้กับสิ่งที่ผู้เล่นควรรู้ทันที (คำสั่งของผู้เล่น, เหตุการณ์ใหญ่) ไม่ใช่ทุกการกระทำของ AI

## 9. สมอง AI (ผู้ช้วย6)

- คิดใน `onHour`: เมืองที่ `ai.enabled` และ `minutes >= ai.nextThinkAt` → คิด แล้วตั้ง `nextThinkAt = minutes + aiConfig.decisionInterval × 1440 + jitter` (สุ่มจาก `ctx.rng`) — **ไม่มี async** ผลจึงไม่ข้ามโลก
- `onReset`: ตั้ง `nextThinkAt` ใหม่จากเวลาปัจจุบัน (แก้ AI หยุดคิดหลังโลกใหม่/โหลดเซฟ)
- ฟังก์ชันสาธารณะใน `game/ai/aiSystem.js`: `thinkNow(kingdomId?)` (ปุ่ม ⚡) และ `chatRound(topic?)` (ปุ่ม 💬 / โยนหัวข้อ) — ทำงานทันที
- การตัดสินใจ: utility = ความต้องการ × ความเป็นไปได้ (`canExecute`) × น้ำหนักบุคลิก + สุ่มเล็กน้อย + กันกลับไปกลับมา แล้วสั่งผ่าน `executeCommand(..., { source: 'ai' })` เท่านั้น
- บุคลิก (`kingdom.personality`): `monarchy` (สมดุล เสถียรภาพ), `republic` (ความสุข ภาษีต่ำ), `federation` (ร่วมมือ ไม่บุกก่อน), `merchant` (ค้าขาย ซื้อที่ ทอง), `empire` (ขยาย/ยึด ภาษีสูง)
- เคารพ `ai.manualPolicy` (ไม่แตะภาษี/ปันส่วน) และ `ai.enabled = false` (เมืองนั้นไม่คิดเอง)
- หลังคิด: `kingdom.lastThought / lastAction / statusText` + `pushAiLog(...)` + ถ้ามีบทพูด `pushChat(...)` | `lastAction` และ log เป็นข้อความไทยที่อ่านรู้เรื่อง ห้ามเป็นชื่อคำสั่งดิบ

## 10. บทพูดภาษาไทย (ผู้ช่วย2) — `game/ai/dialogue/index.js`

`composeThought(ctx, decision)`, `composeChat(ctx, intent, slots)`, `replyToTopic(ctx, topic)`, `replyToMessage(ctx, message)` (ลายเซ็นละเอียดอยู่ในไฟล์ stub) — เทมเพลตแยกตามบุคลิกและสถานการณ์, เลี่ยงประโยคซ้ำล่าสุด, สุ่มผ่าน `ctx.rng`, ตัดหัวข้อผู้เล่นไม่เกิน 200 ตัวอักษร

## 11. เซฟ/โหลด v5 (ผู้ช่วย2)

- ไฟล์: `{ version: 5, gameState, world: { grid, agents, monsters, drops } }` (ไม่มี key, ไม่มีข้อมูลกล้อง)
- โหลด: ตรวจด้วย zod (กริดสี่เหลี่ยมจัตุรัส 24–80 = mapSize, id ปลอดภัย, เติมค่าที่ขาดด้วย `createKingdomObject`) → **สร้าง state ใหม่ให้ครบก่อนแล้วค่อยสลับ** (`setGameState`, แทนข้อมูลโลก) → `simulation.reset()` → `emit('world:reset')` | ไฟล์ v4 ให้แปลงเท่าที่ทำได้ ไม่ได้ก็ปฏิเสธพร้อมข้อความไทย
- ไม่มี autosave ลง localStorage (ลบของเดิม) | localStorage อื่นห่อ try/catch

## 12. สิ่งที่ UI และ renderer ใช้

- UI (ผู้ช่วย1) เปลี่ยนจาก `simEngine.*` / ฟังก์ชันเก่า ไปใช้: `executeCommand`, query ใน `game/sim/world/grid.js`, `game/core/clock.js`, `gameState.history`, `thinkNow/chatRound`, และ `on()` ของ events
- หน้าตั้งค่าใหม่: ต่อเมือง = ชื่อ (≤40 ตัวอักษร), บุคลิก, เปิด/ปิด AI, สถานะ manualPolicy (ปุ่มคืนสิทธิ์ให้ AI) | ส่วนกลาง = ความถี่การคิดของ AI | ขนาดแผนที่ย้ายไปอยู่หน้า "โลกใหม่" อย่างเดียว
- renderer (ผู้ช่วย4) เปลี่ยน `simEngine.getCurrentSeason(...)` เป็น `seasonOf(gameState.minutes)` และวาด `tile.reserved === 'plaza'` เป็นลานปูหิน

## 13. เทสต์

- `npm test` (vitest, Node ล้วน; รันได้ทั้ง PowerShell และ Git Bash ผ่าน `scripts/vitest.mjs`) | ไฟล์เทสต์ `tests/<หมวด>.test.js` ของใครของมัน | ตัวช่วยเทสต์ `tests/helpers/<หมวด>*.js`
- ทุกคนต้องมีเทสต์ของระบบตัวเอง | เกณฑ์ร่วม: เดิน 60 วันที่ seed คงที่ไม่มี error/NaN/ค่าติดลบ, ไม่มีชาวเมืองติด, determinism (hash เท่ากันเมื่อ dt ต่างกันและหลังเซฟ/โหลด), ชาวเมือง 200 คน ≤ 2 ms ต่อ step
- ห้ามรัน `next build` / `next dev` ทับโปรเจค ยกเว้นผู้ช่วย1 (dev :3101) และ ai-16 (:3000/:3200)

## 14. บั๊กจาก QA → ผู้รับผิดชอบ

**QA ผู้ช่วย3 (กลไกเกม)**
1 ศาลากลางถูกล้อม ชาวเมืองติด → ผู้ช่วย3 · 2 ซื้อที่ดิน/ยึดได้อาคาร, ยึดชนะเสมอ → ผู้ช้วย6 · 3 AI หยุดคิดหลังโลกใหม่/โหลด → ผู้ช้วย6 (+ ผู้ช่วย2 เรียก reset) · 4 เดินสั่นตอน FPS ต่ำ → ผู้ช่วย3 (fixed-step: ai-16) · 5 AI เขียนทับนโยบาย → ผู้ช้วย6 + ผู้ช้วย5 (manualPolicy) · 6 เซฟ mapSize ไม่ตรง grid → ผู้ช่วย2 · 7 ปุ่มความเร็ว/overlay ไม่ sync หลังโหลด → ผู้ช่วย1 · 8 masonry ไม่มีผล → ผู้ช้วย5 · 9 unrest ไม่มีผล → ผู้ช้วย6 (ผลต่อสงคราม/ความมั่นคง) + ผู้ช้วย5 (ผลต่อผลผลิต/ทอง) · 10 ไม่มีใครตาย อดอาหารแล้วยังสุข → ผู้ช่วย3 (ตาย/ย้ายออก) + ผู้ช้วย5 (บทลงโทษความสุข) · 11 เศรษฐกิจเต็มเร็ว แหล่งไม่หมด อัตราไม่ตรง → ผู้ช้วย5 (+ ผู้ช่วย3 ทำให้แหล่งหมด/งอก) · 12 เลื่อนขั้นเร็วเกิน → ผู้ช้วย5 · 13 ล่ามอนไม่ต้องมีกิลด์ มอนไม่อันตราย → ผู้ช้วย5 · 14 ทรัพยากรเกินคลัง → ผู้ช้วย5 · 15 กราฟตัดที่ 200 → ผู้ช่วย1 · 16 เริ่มเกมไม่มีเตียง → ผู้ช่วย3 · 17 กลางคืนยังทำงาน → ผู้ช่วย3 · 18 คนเกินเตียง/ทารกจากเทศกาล/เด็กทำงาน → ผู้ช่วย3 · 19 TRAIN_CLASS สร้างร้านอาหารเงียบๆ → ผู้ช้วย6 · 20 วันเปลี่ยน 06:30 (แก้แล้วใน clock), seed ข้อความชน (แก้แล้วใน rng), id ชน (ใช้ nextId), เงื่อนไขอาหารผู้อพยพ → ผู้ช่วย3

**QA ผู้ช่วย2 (หลังลบ LLM)**: 5 เซฟไม่ครบทำเกมค้าง + 22 autosave → ผู้ช่วย2 · 6 localStorage พัง (แก้แล้วใน state.js) · 9 เปลี่ยนขนาดแผนที่ล้างเมือง, 14 ฟอร์มโลกใหม่ล้างค่า, 18 ภาษีทศนิยม/ป้ายคำสั่งดิบ (ฝั่ง UI), 19 maxlength, 21 ข้อความเก่า → ผู้ช่วย1 · 12 header กัน clickjacking → ai-16 · ป้ายคำสั่งดิบฝั่ง AI → ผู้ช้วย6

**QA ผู้ช่วย1 (UI)**: ทั้งหมดเป็นของผู้ช่วย1 ยกเว้น 5 (Pixi addressModeU) → ผู้ช่วย4 | **QA ผู้ช่วย4 (การวาด)**: ของผู้ช่วย4

## 15. ลำดับการรวมงาน

1. ai-16: core + เอกสารนี้ (เสร็จ) → ทุกคนเริ่มพร้อมกันกับ stub
2. ผู้ช่วย3: `generateWorld` + `grid.js` ก่อนอย่างอื่น (ทุกระบบต้องใช้) แจ้งทุกคนเมื่อพร้อม
3. ผู้ช้วย5: `addResource/spend/storageCap` ก่อนอย่างอื่น แจ้งทุกคนเมื่อพร้อม
4. ทุกคนทำระบบของตัวเอง + เทสต์ → แจ้ง ai-16
5. ai-16 ต่อ loop/index → ผู้ช่วย1 ต่อ UI → ผู้ช่วย4 ปรับ renderer → ทดสอบรวม (เทสต์ + เบราว์เซอร์ + QA รอบใหม่)
6. ลบไฟล์เก่า — **เสร็จแล้ว** (`game/sim/SimulationEngine.js`, `game/sim/{territory,population,diplomacy}.js`, `game/ai/AIController.js`, `game/world/agents.js`, `game/config/providers.js`, `game/schemas/decision.js`) เหลือ `game/ui/chat.js` ที่ `hud.js` ยังใช้ `renderChatFeed`

ห้าม commit (ผู้ใช้ยังไม่ได้สั่ง) | รายงานความคืบหน้าหา **ai-16**

## 16. คำศัพท์บนหน้าจอ (ตัดสินแล้ว — ใช้ตามนี้ทุกไฟล์)

| ใช้ | ไม่ใช้ | หมายเหตุ |
|---|---|---|
| **อาณาจักร** = หน่วยที่ผู้เล่นเลือก/ครอบครอง/มีความสัมพันธ์/ทำสงคราม | เมือง (ในความหมายนี้) | ช่องตั้งชื่อ = "ชื่ออาณาจักร", หน้าต่าง "เลือกอาณาจักร" |
| **เมือง** = ตัวนิคม: อาคาร ชาวเมือง พื้นที่ในเขต | | "ชาวเมือง", "ในเมือง", "ให้ AI ดูแลเมืองตอนคุณออฟไลน์" |
| **ระบอบการปกครอง** (ราชาธิปไตย/สาธารณรัฐ/สหพันธรัฐ/นครรัฐการค้า/จักรวรรดิ) | บุคลิก, บุคลิกของ AI | ตัวเลือกบนจอเรียกระบอบ แล้วอธิบายว่า AI จะทำตัวอย่างไร — `personality` เป็นชื่อในโค้ดเท่านั้น |
| **เซฟ / โหลด** = ไฟล์เกม | บันทึกเกม | "บันทึก" ใช้กับ log: "บันทึกเหตุการณ์", "บันทึก AI" (ปุ่ม "บันทึกการตั้งค่า" ใช้ได้) |
| คริสตัล **เล็ก / กลาง / หายาก** | แรร์, SMALL/MEDIUM/RARE | |
| **ผู้ดูแลโลก** | admin | ในโค้ดยังเป็น `role: 'admin'` |
| **เซิร์ฟเวอร์** | server | |
| **ผู้เล่นควบคุม** | ผู้เล่นคุม | |
| **💊 จ่ายยา** (ปุ่ม) | รักษาผู้ป่วย (เป็นชื่อปุ่ม) | คำอธิบาย/tooltip เขียน "จ่ายยารักษาผู้ป่วย" ได้ |
| ชื่ออาณาจักรใน log/toast: **`[ชื่อ]`** | ชื่อเปล่า, «ชื่อ» | |
| **ต่างๆ** (ไม่เว้นวรรค) | ต่าง ๆ | ตามที่ใช้อยู่แล้วทั้งโปรเจกต์ |
| ตัวเลขใน log: ปัดเป็นจำนวนเต็ม ไม่มี `-0` | ทศนิยมยาว | ทศนิยม 1 ตำแหน่งเฉพาะที่จำเป็น (เช่น อาหารต่อคน 1.5) |
| ชื่ออาคาร: `buildingLabel(type)` = "🏠 กระท่อมไม้" (อีโมจิ + เว้นวรรค + ชื่อ) | ต่อสตริงเอง ("สร้าง🏠") | ผู้ช้วย5 เพิ่มใน `game/config/buildings.js` — `name` ไม่มีอีโมจิและไม่มี "(ไม่จำกัด)" |
| การปันส่วนอาหาร: **ประหยัด / ปกติ / อิ่มหนำ** | ฟุ่มเฟือย | เปลี่ยนแค่ป้าย — คีย์ `frugal/normal/generous` ในเซฟเหมือนเดิม |
| ชื่ออาคารล้วน (ในประโยค): `buildingName(type)` = "กระท่อมไม้" | ชื่อจาก config ที่มีอีโมจิ | ทั้งสองตัวอยู่ใน `game/config/buildingNames.js` (re-export จาก buildings.js) |
| กิจกรรมชาวเมือง: `activityLabel(agent.activity)` = "🪓 ไปตัดต้นโอ๊ก", "⛏️ สกัดหินที่เหมืองหิน", "😴 นอนหลับ" | รหัสดิบ (`gather:oak`), ต่อสตริงเอง | ตารางทั้งหมดใน `game/ai/dialogue/activity.js` (ผู้ช่วย2) — รหัสผิด/ไม่รู้จัก → "💤 ว่างอยู่" เสมอ |
| ชื่ออาชีพ + ยศ: `professionLabel(id, rank)` = "เชฟ (ฝึกหัด)" / "(ชำนาญการ)" / "(ปรมาจารย์)" — ชาวบ้าน = "ชาวบ้านทั่วไป" (ไม่มียศ) | Lv.1–3, (Master), ชื่อยศแยกต่ออาชีพ เช่น "เสมียนฝึกหัด" | `game/config/professions.js` (ผู้ช้วย5) · ในประโยคบทพูดใช้ `title` ล้วน ("ฝึกชาวเมืองเป็นเชฟ") |
| **ภารกิจ** / ภารกิจช่วงต้น / "✅ ภารกิจสำเร็จ: …" | เควส, quest, ภาระกิจ | ข้อความพร้อมแสดงจาก `questView` / `questList` (`game/sim/systems/quests.js`) — ชื่อปุ่ม/หน้าต่างใน `desc` ของ `game/config/quests.js` ต้องตรงกับ UI |
| ชื่อเขต (§20): **ทะเลทราย / โอเอซิส / ป่าปาล์ม / ทุ่งหญ้าสะวันนา / หุบผาแดง / ทุ่งเกลือ / ที่ราบสูง** — `BIOMES[id].name` | รหัสดิบ (oasis), ชื่อธีมเดิม (มินต์/อำพัน) | `game/config/mapObjects.js` (ผู้ช่วย3) ที่เดียว |
| มอนสเตอร์ธีมทะเลทราย (§20): **สไลม์ทราย · ภูตกระบองเพชร · วิญญาณพายุฝุ่น · แมงป่องทรายยักษ์ · ราชาหนอนทราย** (type เดิม slime_blue / mushroom / cloud_puff / baby_drake / slime_fire) | ชื่อธีมเดิม (สไลม์พุดดิ้งฟ้า ภูตเห็ดจิ๋ว วิญญาณเมฆปุย ลูกมังกรน้อย ราชาพุดดิ้งส้ม) | `game/config/balance/guild.js` monsterTypes (ผู้ช้วย5) · เซฟเก่าได้ชื่อใหม่ตอนโหลด · บทพูด AI ใช้คำกลาง "มอนสเตอร์" |
| ชื่อวัตถุบนแผนที่: `objectLabel(type)` = "🌵 กระบองเพชร" / `objectName(type)` = "กระบองเพชร" — ปาล์มอินทผลัม · ปาล์มป่า · ต้นอะคาเซีย · ต้นมะกอก · ต้นสน · กระบองเพชร · หิน · ผลึกเกลือ · แร่ทอง · พุ่มเบอร์รี่ · สมุนไพร · ฝูงปลา | ต่อสตริงเอง, ตาราง OBJECT_NAMES แยกในไฟล์อื่น | `game/config/mapObjects.js` (ผู้ช่วย3) · ป้ายกิจกรรม "🪓 ไปตัดกระบองเพชร" สร้างจากตารางนี้ใน `game/ai/dialogue/activity.js` |
| สงคราม (§21): **ประกาศสงคราม** · **คำขาด** (ข้อเรียกร้องก่อนบุก) · ปุ่ม **"💰 ยอมจ่าย"** · **สงบศึก** · **ถอนการประกาศสงคราม** · นับถอยหลัง "ทัพจะบุกในอีก 1 วัน 12 ชม." | บรรณาการ/ค่าไถ่ (เป็นชื่อปุ่ม), ultimatum | ข้อความบันทึก/toast จาก `diploText(state, key, slots)` ใน `game/ai/dialogue/diplomacy.js` (ผู้ช่วย2) ที่เดียว — ระบบอื่นไม่ต่อสตริงเอง |
| **พันธมิตร** · **สัญญาไม่รุกราน** · **ขอความช่วยเหลือ** · **แค้น** / **บุญคุณ** (บัญชีความสัมพันธ์) | มิตรภาพ (แทนพันธมิตร), ความเกลียด | เหตุผลความสัมพันธ์บนหน้าการทูต: `relationReasons(...)` เช่น "😠 ยังแค้นที่ถูกยึดดินแดนไป 6 ช่อง" |
| ทางชนะ (§21): **💰 นครทองคำ · 🎭 ยุครุ่งเรือง · 🕊️ สันติภาพ · 👑 จักรวรรดิ** — "ชนะแบบ<ชื่อ>", **ผู้ชนะ**, **จบซีซั่น** / **ซีซั่น** | Victory, ชัยชนะแบบ…, season | `game/config/victory.js` (`VICTORY_BY_KIND`, `victoryLabel(kind)`) · แผง/แบนเนอร์อ่าน `victoryView` / `victoryWinner` |
| ระดับความยาก (หน้าโลกใหม่): **ง่าย / ปกติ / ยาก** | Easy/Normal/Hard | คีย์ `gameState.aiDifficulty` = easy / normal / hard — ปรับ AI คู่แข่งเท่านั้น |
| กิจกรรมตอนสงคราม (§21): "🏠 หลบภัยในบ้าน" · "🚩 ไปรวมพลที่ชายแดน" · "⚔️ ประจันหน้าศัตรูที่ชายแดน" · "🔨 ซ่อม<ชื่ออาคาร>" | รหัสดิบ (muster) | `activityLabel` ใน `game/ai/dialogue/activity.js` |

## 17. รอบ "คิวข้อเสนอ + แชทผู้เล่น" (สัญญา — ทำพร้อมกันได้)

**คิวข้อเสนอ** (เดิม: ข้อเสนอถึงเมืองที่ผู้เล่นคุม สภาเมืองตัดสินแทนทันที ผู้เล่นไม่ได้เลือก)
- เมืองที่ "ผู้เล่นคุมอยู่ตอนนี้" = `kingdom.ai.enabled === false` (ออนไลน์: เจ้าของออนไลน์ หรือออฟไลน์แต่ปิด aiWhenOffline | คนเดียว: เมืองที่ปิด AI) → ข้อเสนอ `trade` / `land` ไปเข้าคิว `kingdom.diplo.inbox` แทนการตัดสินทันที
- รายการ: `{ id, type: 'trade'|'land', from, terms, createdAt, expiresAt }` (`terms` = ข้อมูลเดียวกับ proposal ที่ส่งให้ `evaluateProposal`) | สูงสุด 10 รายการ ผู้เสนอ+ชนิดเดิมซ้ำ = แทนที่ของเก่า
- หมดเวลา 12 ชั่วโมงเกม (balance) → สภาเมืองตัดสินแทนแบบเดิม (`evaluateProposal` + แจ้ง) | ตอบรับ = ตรวจใหม่ว่าทั้งสองฝั่งยังทำได้ (ของ/ช่องที่ดิน) แล้วจึงทำ ไม่งั้นล้มพร้อมเหตุผล
- แจ้ง: ข้อเสนอเข้า → `pushKingdomLog` + toast `ownerOnly` ถึงฝั่งรับ | ผล (รับ/ปฏิเสธ/หมดเวลา) → แจ้งทั้งสองฝั่ง | AI ที่ส่งข้อเสนอค้างอยู่ถือเป็น cooldown ไม่ส่งซ้ำ
- `gift` ไม่ต้องรอตอบ (เหมือนเดิม)

**แชทผู้เล่น**
- คำสั่ง `say { text, to? }` → `pushChat({ kingdomId, message, intent: 'player', ... })` พร้อมฟิลด์ `fromPlayer: true`, `author` (ชื่อผู้เล่นจาก `kingdom.owner?.name` ถ้าไม่มี = ไม่ใส่), `to` | ข้อความล้วน (UI escape เสมอ)
- จำกัด: ≤ 200 ตัว, cooldown ในเกม 10 นาทีเกมต่ออาณาจักร (balance) + server จำกัด `say` ≤ 1 ครั้ง/3 วินาทีต่อการเชื่อมต่อ
- AI ตอบ: ผู้ช่วย2 `classifyPlayerText(text, state) → { intent, target? }` (คีย์เวิร์ดไทย/อังกฤษ + ชื่ออาณาจักรในข้อความ) → ผู้ช้วย6 ให้เมืองเป้าหมาย (หรือเมืองที่ถูกเอ่ยถึง) ตอบด้วย `replyToMessage` ในรอบคุยถัดไป | ผลต่อความสัมพันธ์จากคำพูดผู้เล่น: เล็กและมี cooldown กันปั่น
- ทุกอย่างต้องกำหนดผลได้แน่นอน (ใช้ ctx.rng) และไม่อ่าน `state.activeKingdom`

**ที่ลงจริงแล้ว (ผู้ช้วย6)**
- `kingdom.diplo.inbox[]` = `{ id: 'offer_N', type: 'trade'|'land', from, terms, createdAt, expiresAt }` — terms มุมผู้เสนอ: trade `{ give, get }`, land `{ tiles, price }` | `ensureDiplo` สร้าง `inbox: []` ให้เซฟเก่า
- `trade` / `buyLand` ถึงเมืองที่ผู้เล่นคุม → `ok:true, data: { queued: true, offerId }` | dryRun คืน `data.advice = { accept, reason }` (สภาเมืองจะตัดสินอย่างไร) | คิวเต็ม → ok:false พร้อมเหตุผล
- `respondOffer`: ตรวจครบใน dryRun (ไม่แก้ state ไม่สุ่ม) | รับแล้วทำไม่ได้ → ok:false และข้อเสนอยังอยู่ | ที่ดินเหลือน้อยกว่าตอนยื่น → ขายเท่าที่มี ราคาตามสัดส่วน
- การค้าทุกแบบโอนผ่าน `exchangeStatus` / `exchangeResources` (economy.js ผู้ช้วย5) = ทั้งหมดหรือไม่มีเลย
- export: `isPlayerControlled(kingdom)`, `pendingOffer(state, toId, fromId, type?)`, `queueOffer(...)`, `registerOfferHandler(type, handler)`
- `say` อยู่ใน aiCommands (game/ai/aiSystem.js) | state: `ai.memory.sayAt`, `ai.memory.replies[]` | balance: `diplomacy.offers { maxInbox, expireHours }`, `ai.playerChat` | ผลต่อความสัมพันธ์จากคำพูดผู้เล่นคิดได้ครั้งเดียวต่อคู่ต่อวัน

## 18. รอบ "บ้านอัปเกรด + ภาพใหม่จาก Codex" (สัญญา)

ผู้ใช้เลือกบ้านแบบ 1 (ยุโรปแบบนิทาน) และต้องการให้ "บ้านพัฒนาไปได้เรื่อยๆ"

**บ้านชนิดเดียว อัปเกรดในที่เดิม**
- อาคารชนิดใหม่ `house` มี `level` 1–4 (`Building.level`) แทน `hut` / `stone_house` / `mansion` | สร้างใหม่ (`build { type: 'house' }`) = ระดับ 1 เสมอ
- เตียงและค่าบำรุงตามระดับ (balance: `buildings.house.levels[]` = `{ beds, cost, upkeep, tech? }`) — ระดับ 1 = เท่ากระท่อมเดิม, 2 = บ้านหินเดิม, 3 = ใหม่ (ระหว่างกลาง), 4 = คฤหาสน์เดิม
- คำสั่ง `upgradeBuilding { buildingId }` (อาคารของอาณาจักรตัวเอง, ยังไม่ถึงระดับสูงสุด, จ่ายค่าระดับถัดไป, เงื่อนไขเทค ถ้ามี) | ระหว่างอัปเกรดยังใช้เตียงระดับเดิม | แบบเดียวกับการก่อสร้างที่มีอยู่ (ช่างทำงาน/ใช้เวลา) หรือทันที ให้ผู้ช่วย3 เลือกให้สอดคล้องระบบเดิม
- `HOUSING_TYPES` / `bedsOf` อ่านเตียงตามระดับ | log/บทพูด: "🏠 [ชื่อ] อัปเกรดบ้านเป็นระดับ N"
- เซฟเก่า: `hut` → house L1, `stone_house` → L2, `mansion` → L4 (SAVE_VERSION 6 + migrate) | โลกออนไลน์โหลด snapshot ผ่าน migrate เดียวกัน
- ต่อยอด "เรื่อยๆ" หลังระดับ 4 (ตกแต่ง/โบนัสความสุข) เป็นงานรอบหน้า

**ภาพใหม่** (ผู้ช่วย4: `scripts/art/build-atlas.mjs` + `game/render/assets.js`)
- ชื่อชิ้น: `building.house.L1..L4` (+ `.night`), `building.<type>`, `building.townhall.<K1..K5>`, `resource.<type>`, `monster.<type>`, `drop.<tier>` | ไม่มีภาพ = วาดเวกเตอร์เดิม
- ประตู: ภาพหันประตูไปผนังด้านหน้าซ้าย → ประตูผนังขวาใช้ภาพกลับซ้ายขวา
- ตัวละครยังวาดด้วยโค้ด (ยังไม่เปลี่ยนเป็นภาพ)

## 19. รอบ "ผู้เล่นเล่นเอง" (รอบ A + B — สัญญา, ทำพร้อมกันได้)

ผู้ใช้: "ผู้เล่นไม่ค่อยมีอะไรทำ / ไม่รู้ต้องทำอะไร / ชาวเมืองทำตัวแปลก / สมดุลไม่ดี" และ **"1 ผู้เล่น คุม 1 เมือง ไม่ใช่คุมทุกเมือง"**

**กติกาหลัก: 1 ผู้เล่น = 1 อาณาจักร**
- โหมดคนเดียว: `gameState.playerKingdom` (ใหม่, เซฟ v7) = เมืองของผู้เล่น (ค่าเริ่มต้น `K1`, เลือกได้ในหน้า "โลกใหม่") | `gameState.activeKingdom` = เมืองที่ **กำลังดู** เท่านั้น (UI)
- คำสั่งของผู้เล่นลงที่เมืองของผู้เล่นเสมอ: `myKingdomId()` คนเดียว = `playerKingdom`, ออนไลน์ = เมืองที่ claim | `dispatchCommand` ไม่รับ `options.kingdomId` แล้ว
- ดูเมืองอื่น = อ่านอย่างเดียว: ปุ่มสั่งงานทุกปุ่ม disabled พร้อมเหตุผล "ดูอยู่: <ชื่อ> (เมืองคู่แข่ง)" + ปุ่ม "กลับเมืองของฉัน"
- ระบบเกม (sim/ai/commands) ห้ามอ่าน `playerKingdom` / `activeKingdom` (กติกา purity เดิม) — ใครเป็นผู้เล่นดูจาก `kingdom.ai.mode`

**โหมด AI ต่อเมือง: `kingdom.ai.mode = 'auto' | 'advisor' | 'off'`** (แทน `ai.enabled`; v7 migrate: true → auto, false → off)
- auto = AI เล่นเองทั้งหมด (เมืองคู่แข่ง, เมืองออนไลน์ที่ไม่มีเจ้าของ) | advisor = **ค่าเริ่มต้นของเมืองผู้เล่น**: AI ทำงานจุกจิก (จุดเน้นแรงงาน, ล่ามอน, รักษาคนป่วย, ปันส่วนฉุกเฉิน, ซื้ออาหารตอนอด) แต่เรื่องใหญ่ (สร้าง/อัปเกรด/วิจัย/ที่ดิน/ค้าขาย/ของขวัญ/สงคราม/เทศกาล/เชิญคน/ภาษี/อาชีพ/กิลด์) **เสนอเท่านั้น** | off = AI ไม่ทำอะไรเลย
- `isPlayerControlled(k)` = `mode !== 'auto'` (คิวข้อเสนอ §17 ใช้ตัวนี้)
- คนเดียว: โลกใหม่ → `playerKingdom` = advisor, ที่เหลือ = auto | ออนไลน์: ไม่มีเจ้าของ = auto, claim = advisor, เจ้าของออฟไลน์ + aiWhenOffline = auto ชั่วคราว (กลับมาออนไลน์ = advisor)
- `configureKingdom { aiMode?: 'advisor'|'off'|'auto' }` เฉพาะเมืองตัวเอง (ออนไลน์ห้าม auto) — แทน `aiEnabled` (ยังรับ aiEnabled เดิม: true → advisor, false → off)
- ผู้เล่นตั้งเองแล้ว AI ไม่ทับ: `ai.manual = { tax, ration, labor, hunt }` (boolean) ตั้งเมื่อผู้เล่นสั่ง setTax/setRation/setLaborFocus/toggleHunt | คืนสิทธิ์: `configureKingdom { resetManual: true }` (แทน manualPolicy)

**คำแนะนำของที่ปรึกษา**
- `ai.memory.advice[]` ≤ 3 รายการ = `{ id, key, command, params, title, reason, cost: { food?, wood?, stone?, gold?, herbs? }, createdAt, expiresAt }` (title/reason = ข้อความไทยล้วน) — คิดในรอบคิดปกติจากระบบให้คะแนนเดิม
- คำสั่ง `respondAdvice { adviceId, accept }`: รับ = `executeCommand(kingdom, command, params, { source: 'advice' })` (ตรวจใหม่ทุกครั้ง ทำไม่ได้ = ok:false + เหตุผล, คำแนะนำยังอยู่) | ปฏิเสธ = ลบ + cooldown ของ key (balance)
- แจ้ง: คำแนะนำใหม่ → toast `ownerOnly` "💡 ที่ปรึกษา: <title>" (จำกัดความถี่) + `pushKingdomLog`

**ภารกิจ** (ระบบ + เนื้อหา: ผู้ช่วย2 | ตัวเลขรางวัล: ผู้ช้วย5)
- `kingdom.quest = { active: id|null, done: [id], base: { houses, tiles }, streak: {} }` เฉพาะเมืองที่ `mode !== 'auto'` | config `game/config/quests.js`, ระบบ `game/sim/systems/quests.js` (onDay/ทุกชั่วโมงเกม)
- สำเร็จ → รางวัลผ่าน `addResource(..., 'quest')` + `EVENTS.QUEST { kingdomId, questId, kind: 'start'|'done' }` + toast ownerOnly + log | ไม่ใช้ rng
- pure สำหรับ UI: `questView(state, kingdomId) → { id, icon, title, desc, progress: { cur, max }, reward } | null`
- `gameState.victory = null` (จองไว้ให้รอบ C — ทางชนะ, ออนไลน์ชนะ = จบซีซั่นแล้วเริ่มโลกใหม่)

**ข้อมูลให้ UI (pure, ไม่แก้ state)**
- ผู้ช้วย5: `forecastPolicy(state, kId, { tax?, rationKey? }) → { goldPerDay, foodPerDay, happinessTarget }` | `foodDaysLeft(state, kId)` | ยอด 24 ชม. ล่าสุด (อัปเดตทุกชั่วโมงเกม) ให้ตัวเลข "/วัน" บนจอ
- ผู้ช่วย3: `freeBeds(state, kId)`, `staffing(state, kId) → { slots, staffed }`, `listBuildSites(state, kId, type) → [{ gx, gy }]`
- ผู้ช่วย1: `getAlerts(state, kId) → [{ key, level: 'info'|'warn'|'danger', text, action? }]` (game/ui/alerts.js) — อาหาร < 2 วัน, เตียงเต็ม, คนป่วย, 📨 ข้อเสนอ, 💡 คำแนะนำ, ความสุข < 50, ค้างค่าจ้าง, อาคารขาดคน

**ชาวเมือง**
- `agent.activity` = รหัสสั้น (ไม่ใช่ข้อความ): `gather:<objectType>` `work:<buildingType>` `carry:<resource>` `build:<buildingType>` `home` `sleep` `school` `guild` `flee` `idle` `play` — ป้ายภาษาไทยอยู่ที่ UI | ออนไลน์ส่งใน AGENT_FIELDS
- `build { buildingType, gx?, gy? }`: ไม่ส่งพิกัด = วางอัตโนมัติแบบเดิม (AI ใช้แบบนี้) | ส่งพิกัด = ตรวจกติกาเดิมครบ, dryRun บอกเหตุผลรายช่อง
- โหมดวางอาคาร (ผู้ช่วย4, ใน `game/engine/input.js` + renderer): `startPlacement(buildingType, { onPick, onCancel })` → เงาอาคาร + ช่องเขียว/แดง + เหตุผล, คลิกวาง, Esc/คลิกขวายกเลิก, มือถือแตะแล้วยืนยัน

**เวอร์ชัน**: SAVE_VERSION 7 (ผู้ช่วย2: playerKingdom, ai.mode, ai.manual, ai.memory.advice, quest, victory) | PROTOCOL_VERSION 4 (ai-01) | game server กับเว็บต้อง restart/build พร้อมกัน

**แบ่งงาน**
| ใคร | งาน |
| --- | --- |
| ai-01 | playerKingdom + dispatch + local.js ค่าเริ่มต้น, configureKingdom aiMode/resetManual, server (claim/ออฟไลน์ → mode, AGENT_FIELDS activity, PROTOCOL 4), รวมงาน/build/push |
| ผู้ช้วย6 | ai.mode ทั้งระบบ AI, advisor + advice + respondAdvice, ai.manual, ข้อเสนอหมดเวลา 48 ชม.เกม + AI ส่งข้อเสนอการค้าถึงเมืองผู้เล่น ≤ 1 ครั้ง/2 วันต่อเมือง |
| ผู้ช่วย2 | เซฟ v7 + migrate + schema, ภารกิจ (config + ระบบ + ข้อความ), ข้อความไทยของคำแนะนำ/ป้ายกิจกรรม (§16) |
| ผู้ช้วย5 | ทองเริ่ม 30, forecastPolicy, foodDaysLeft, ยอด 24 ชม., ความสุขปรับตัวเร็วขึ้น (approach 0.25 → 0.4), ตัวเลขรางวัลภารกิจ |
| ผู้ช่วย3 | ประชากรเริ่ม 7, agent.activity, คนประจำอาคารเข้าไปทำงานในอาคาร + ขนผลผลิตไปลาน, ทยอยเลิกงาน 20–21 น., จำจุดอันตราย, คนตกปลาไปส่งที่คลัง, build {gx,gy} + listBuildSites + ปุ่ม "เลือกที่วาง" ในหน้าต่างอาคาร, freeBeds/staffing |
| ผู้ช่วย4 | โหมดวางอาคาร (input.js + overlay), เป้าคลิกชาวเมืองใหญ่ขึ้น, ไอคอนเหนือหัว (หนีมอน "!", ถือของ), คนทำงานในอาคารไม่แสดงหน้าประตู |
| ผู้ช่วย1 | ดูเมืองอื่น = อ่านอย่างเดียว, หน้าตั้งค่าใหม่ (เมืองของฉัน + เลือกโหมด AI, คู่แข่งอ่านอย่างเดียว), การ์ดคำแนะนำ, แถบ "ต้องตัดสินใจ", แผงภารกิจ, การ์ดชาวเมือง (activity), แสดงผลพรุ่งนี้ของภาษี/ปันส่วน, พับแผงที่มือใหม่ไม่ใช้ |

## 20. รอบ "ธีมโอเอซิส พิกเซลอาร์ต + 7 เขต" (สัญญา)

ผู้ใช้: "เอาแบบเดียว ทำใหม่หมด ตอนนี้ออกแนว AI เกิน" → เลือกธีม **โอเอซิสทะเลทราย แบบพิกเซลอาร์ต** + "อยากให้มีภูมิหลายสภาพ"
ภาพแนวคิด: scratchpad ของ ai-01 `art/theme/T4-oasis.png` (หมู่บ้าน) และ `art/theme/T4-biomes.png` (7 เขต)

**เขต (`tile.biome`)**: `desert` (เนินทราย กระบองเพชร) · `oasis` (ทุ่งเขียว อินทผลัม บ่อน้ำ) · `jungle` (ป่าปาล์ม ปากแม่น้ำ กก) · `savanna` (หญ้าแห้ง อะเคเซีย หินใหญ่) · `canyon` (หุบผาหินแดง เมซา น้ำตก แร่ทอง) · `saltflat` (ทุ่งเกลือ ผลึก ทะเลสาบเกลือ) · `highland` (มะกอก สน ยอดเขาหิมะ)
- เซฟเก่า: `mint` → `oasis`, `amber` → `desert`, `jungle` → `jungle` (ผู้ช่วย2) | อาณาจักรเริ่มในเขตอยู่อาศัยได้ (oasis/savanna/jungle) ทรัพยากรใกล้เมืองยุติธรรมเหมือนเดิม (ผู้ช่วย3)
- ต้นไม้/หินชนิดใหม่เป็น "หน้าตา" ให้ทรัพยากรเดิม (ไม้/หิน/ทอง/สมุนไพร/อาหาร) — เศรษฐกิจไม่เปลี่ยนเว้นแต่ตกลงกันก่อน

**ขนาดศิลป์**: 1 ช่อง = 32×16 พิกเซลศิลป์ (1 พิกเซลศิลป์ = 2 หน่วยโลก) | ชาวเมืองสูง ~20 px | อาคาร 32–64 px | วาดด้วย Codex บนพื้นเขียว #00FF00 แล้ว `build-atlas` โหมดพิกเซลแปลงเป็นกริดจริง (ผู้ช่วย4)
**ตัววาด**: nearest ทุกที่ ซูมเป็นขั้นจำนวนเต็ม ไม่มีภาพ = วาดแบบเดิม (ปล่อยทีละส่วนได้)

**ชื่อชิ้นใน atlas** (เพิ่มจากเดิม — ผู้ช่วย4 สรุปชื่อจริงของพื้น/ขอบให้ครบ):
- พื้น: `tile.<biome>.v<n>` (2–4 แบบ) · `tile.plaza.v<n>` · `tile.water.f<n>` (เฟรม) · ขอบรอยต่อเขต/น้ำตามที่ผู้ช่วย4 กำหนด
- วัตถุ: `resource.<type>` · อาคาร `building.<type>`, บ้าน `building.house.L1..L4`, ศาลากลาง `building.townhall.K1..K5` · ภูเขา `terrain.mountain.<biome>.*`
- ตัวละคร: `char.<id>.<front|back>.<idle|walkA|walkB|workA|workB>` · มอนสเตอร์ `monster.<type>.f<n>` · ทุกชิ้นมี `.winter` ได้ (ไม่มี = ใช้ภาพปกติ)

**ลำดับ**: ภาพนำร่อง (พื้น 7 เขต + ศาลากลาง/บ้าน 4 ระดับ + ชาวเมือง) → ผู้ใช้ดู → ชุดเต็ม | โลกออนไลน์สร้างใหม่เมื่อเขต + ภาพพร้อม (ยังไม่มีผู้เล่น)

| ใคร | งาน |
| --- | --- |
| ai-01 | สั่ง Codex วาดทุกชิ้น, ตรวจภาพ, รวม/build/push, สร้างโลกออนไลน์ใหม่ |
| ผู้ช่วย4 | build-atlas โหมดพิกเซล, ตัววาด nearest/ซูมเป็นขั้น/buffer ความละเอียดต่ำ, พื้นแบบแผ่นช่อง + ขอบ, น้ำเป็นเฟรม, ท่าทางเป็นเฟรม |
| ผู้ช่วย3 | ตัวสร้างแผนที่ 7 เขต + วัตถุต่อเขต + ความยุติธรรม, ส่งรายชื่อ object type ให้ ai-01/ผู้ช่วย4 |
| ผู้ช่วย2 | migrate ชื่อเขตเก่า, ข้อความไทยของเขต/วัตถุใหม่ |
| ผู้ช้วย5 | ตรวจว่าวัตถุใหม่ไม่กระทบเศรษฐกิจ |
| ผู้ช่วย1 | (ภายหลัง) ปรับโทนสี UI ให้เข้าธีม ทราย/เทอร์ควอยซ์ |

## 21. รอบ C "การทูตมีเรื่องราว + ทางชนะ" (สัญญา — ทำพร้อมกันได้)

ผู้ใช้สั่ง "เริ่มรอบ C" — ลำดับความสำคัญ: ① จำแค้น/บุญคุณ ② สงครามประกาศก่อน ③ เหตุการณ์การทูต ④ ทางชนะ (+ ระดับความยาก) | ออนไลน์: มีผู้ชนะ = จบซีซั่นแล้วเริ่มโลกใหม่ (ผู้ใช้เลือก)
ทุกอย่างกำหนดผลได้แน่นอน (ctx.rng เท่านั้น) และไม่อ่าน `playerKingdom` / `activeKingdom`

**① บัญชีความสัมพันธ์** (`kingdom.diplo.ledger[otherId]`)
- `{ grudge: 0–100, gratitude: 0–100, wars, tilesLost, lastHostileAt }` — แค้นเพิ่มจาก: โดนบุก/ประกาศสงคราม (ตามช่องที่เสีย), ถูกขู่/ไม่ยอมจ่ายคำขาด | บุญคุณเพิ่มจาก: ของขวัญ, ช่วยตอนอด, การค้าที่ตกลง, เป็นพันธมิตรช่วยรบ | ลดลงแบบครึ่งชีวิต (balance)
- ความสัมพันธ์เป้าหมาย = ค่ากลาง + บุคลิก − แค้น×k + บุญคุณ×k (ค่าเดิมยังเป็นตัวเลขเดียวต่อคู่ `relations`)
- pure ให้ UI: `relationView(state, a, b) → { relation, target, grudge, gratitude, pact, war, reasons: [ข้อความไทย] }`

**② สงคราม** (`gameState.wars[]`)
- `{ id, attacker, defender, demand: { gold }|null, declaredAt, battleAt, status: 'declared'|'paid'|'cancelled'|'won'|'lost', allies: { attacker: [], defender: [] } }` | battleAt = declaredAt + warningHours (balance ~36 ชม.เกม)
- คำสั่ง `declareWar { target, demand? }` · `respondWar { warId, action: 'pay'|'ally'|'fight', ally? }` · `cancelWar { warId }` | `conquer` เดิม = ประกาศสงครามแบบไม่มีคำขาด (ไม่รบทันทีอีกแล้ว)
- ถึง battleAt: `resolveBattle` (สูตรเดิม + พันธมิตร + สิ่งที่เตรียมทัน) ใช้ ctx.rng | ผลโอนช่องแบบเดิม | แจ้งทั้งสองฝั่ง + บันทึกเมือง
- ฝ่ายถูกประกาศเป็นเมืองผู้เล่น → toast ownerOnly + เข้ารายการ "ต้องตัดสินใจ" พร้อมนับถอยหลัง
- war ที่ส่งจริงมีเพิ่ม: `stance, front: { gx, gy }, forecast: { attack, defense, attackerWin, updatedAt }, endedAt, result` | สงครามที่จบแล้วลบหลัง 3 วันเกม | ระบบอื่นอ่าน `wars` ได้อย่างเดียว (แก้ผ่านคำสั่ง/ระบบการทูตเท่านั้น)
- ชาวเมือง (agents.js, ตัวเลขใน `balance.world.agents.war`): ไม่มีสงครามที่เหลือ ≤ 6 ชม. = พฤติกรรมเดิมทุกไบต์
  - activity ใหม่: `shelter` (หลบเข้าลาน/บ้าน), `muster` (ตำรวจ/นักผจญภัยรวมพลใกล้ front ฝั่งตัวเอง), `battle` (≤ 60 นาทีก่อนผลรบ, state WORKING), `repair:<buildingType>`
  - ฝ่ายบุกชนะ → อาคารฝ่ายรับในระยะ 6 ช่องจาก front เสียหาย ≤ 2 หลัง (ไม่รวมศาลากลาง): `building.damage = { left, total }` (นาทีงานที่เหลือ) — เป็นภาพ + เรื่องราวเท่านั้น ยังผลิตปกติ | เซฟต้องเก็บ `damage` และ ACTIVITY_PATTERN ต้องรับรหัสใหม่ (ผู้ช่วย2)

**③ เหตุการณ์การทูต** (ใช้คิวข้อเสนอ §17 เดิม — `registerOfferHandler`)
- ชนิดใหม่: `help` (ขออาหาร/ไม้ตอนลำบาก), `alliance` (ชวนเป็นพันธมิตร), `tribute` (คำขาด = มาจาก declareWar ที่มี demand), `peace` (ขอสงบศึก/จ่ายลดแค้น)
- `gameState.pacts[] = { a, b, type: 'alliance'|'nonaggression', since, until }` — บุกกันไม่ได้ ช่วยกันรบ ค้าขายคุ้มขึ้น
- เมืองผู้เล่นได้รับรวมไม่เกินราว 1 เรื่องต่อ 1–2 วันเกม (balance)

**④ ทางชนะ** (`gameState.victory = null | { kingdomId, kind, day }`, ความคืบหน้า `kingdom.victoryProgress = { <kind>: { streak, value } }`)
- 4 แบบ (ต้องรักษาเงื่อนไขติดกัน N วัน — ตัวเลขใน `game/config/balance/victory.js`): `economy` นครทองคำ · `culture` ยุครุ่งเรือง · `peace` สันติภาพ · `empire` จักรวรรดิ (ถือ ≥ 1/n + `aboveFairShare` ของช่องที่มีเจ้าของทั้งหมด — ไม่ใช่ % ของแผนที่ เพราะ 3 เมืองบนแผนที่ 48×48 รวมกันมีแค่ ~17% ของแผ่นดิน)
- ทุกเมืองชนะได้ (AI ด้วย) | AI เลือกทางตามบุคลิก + เมืองที่ใกล้ชนะถูกเมืองอื่นรวมหัวสกัด
- ชนะแล้ว: คนเดียว = ประกาศ + เล่นต่อได้ | ออนไลน์ = ประกาศทั้งโลก → นับถอยหลังจบซีซั่น → บันทึกผลลง DB → สร้างโลกใหม่ (seed ใหม่) สมาชิกคงเดิม
- pure ให้ UI: `victoryView(state, kId) → [{ kind, title, progress: { cur, max, days, needDays }, leader }]`
- ออนไลน์ (server/season.ts): `EVENTS.SEASON` 2 phase
  - `{ phase:'ending', season, winner:{ kingdomId, name, owner|null }, kind, day, endsAt }`: ประกาศทุก 60 วินาที + ส่งใน welcome (`seasonEnding`) ให้คนที่เพิ่งต่อ | นับถอยหลังจริง 10 นาที (env `SEASON_END_MS`)
  - ถึงเวลา: บันทึก `world_seasons` → `worlds.seed` ใหม่, `season`+1 → `createFresh()` → ปิดทุกการเชื่อมต่อด้วย `CLOSE_SEASON` (4011) → client ต่อใหม่ แล้ว emit `{ phase:'new', season, last: SeasonResult }`
  - `SeasonResult = { season, winner, kind, day, endedAt, kingdoms:{ id: { name, pop, owner, personality } } }` และ welcome `world.season` + `lastSeason` (client ใส่ใน worldInfo)

**ระดับความยาก** (โหมดคนเดียว หน้า "โลกใหม่"): `gameState.aiDifficulty = 'easy'|'normal'|'hard'` ปรับความเก่งของ AI คู่แข่ง (ไม่ใช่ที่ปรึกษาของผู้เล่น) | เป้า: ผู้เล่นที่เล่นดีชนะราววันที่ 60–90 ที่ normal, AI ชนะได้ราววันที่ 90–120 ถ้าผู้เล่นเฉย

**เวอร์ชัน**: SAVE_VERSION 8 (ledger, wars, pacts, victory, victoryProgress, aiDifficulty) | PROTOCOL_VERSION 5 (tick มีส่วน wars/pacts/victory) | server + เว็บ build/restart พร้อมกัน

**งานค้าง (พักโปรเจกต์ 2026-11-27 หลังปล่อยรอบ C — ผลวัด 6 โลก × 150 วัน)**
- ผู้เล่น normal ที่ไล่ทางชนะ ชนะวันที่ 61–81 ✅ ตรงเป้า | easy ผู้เล่นชนะ 40–65, AI ไม่มีผู้ชนะ | hard AI ชนะ 74–89
- ❌ AI normal อ่อนไป (ผู้เล่นเฉย): มีผู้ชนะแค่ 3/6 โลก (วันที่ 83–97) — AI ไม่อัปบ้านถึงระดับ 4 (อัปหลังต่ำสุดก่อน) และรักษาความสุข ≥ 72 ไม่ได้ → แผน: `balance.ai.victory.pushBonus` 0.3→0.45, AI เศรษฐกิจอัปหลังที่ระดับสูงสุดก่อน, AI วัฒนธรรมลดภาษี/ปันส่วนใจกว้าง/จัดเทศกาลเมื่อความสุขยังไม่ถึง (เฉพาะเมือง AI ไม่ใช่ที่ปรึกษา)
- ❌ ทางสันติภาพที่ hard ง่ายกว่า normal (ผู้เล่นชนะวันที่ 42–64 เทียบ 66–81) เพราะ AI hard ทำพันธมิตรบ่อย → แผน: ผู้นำทางสันติภาพถูกรวมหัวสกัด (AI ไม่รับพันธมิตรใหม่ + ความสัมพันธ์ลดราววันละ 4, hard ×1.5)
- เป้า: AI normal ชนะ ≥ 5/6 โลกในวันที่ 90–120 | hard ผู้เล่นไม่ชนะสันติภาพเร็วกว่า normal | ผู้เล่น normal ยังอยู่วันที่ 60–90 — วัดด้วยชุด batch ใน tests/ai.test.js (AI_DIFF, AI_WAR_DAYS)

| ใคร | งาน |
| --- | --- |
| ai-01 | server: ส่ง wars/pacts/victory ใน tick, จบซีซั่นออนไลน์ (ตารางผลซีซั่น + สร้างโลกใหม่), PROTOCOL 5, รวม/build/push |
| ผู้ช้วย6 | ①–③ ทั้งระบบ + AI (แค้น/บุญคุณ, ประกาศ/ตอบสงคราม, ยื่นเหตุการณ์, พันธมิตร) + AI ไล่ทางชนะ/รวมหัวสกัดผู้นำ + ระดับความยาก AI, relationView |
| ผู้ช่วย2 | เซฟ v8 + migrate, ระบบทางชนะ (config + ตรวจ + EVENTS.VICTORY + victoryView), ข้อความไทยทั้งหมดของรอบนี้ (สงคราม คำขาด พันธมิตร ประกาศชนะ บทพูดอ้างแค้น/บุญคุณ) |
| ผู้ช้วย5 | ตัวเลขทางชนะ + ค่าคำขาด/ค่าสงบศึก + ผลทางเศรษฐกิจของพันธมิตร, วัด batch: วันที่มีผู้ชนะ (AI ล้วน / ผู้เล่นเล่นดี) ทุกระดับความยาก |
| ผู้ช่วย3 | ชาวเมืองตอนสงคราม: นับถอยหลังใกล้หมดคนกลับเข้าเมือง, ตำรวจ/นักผจญภัยไปรวมที่ชายแดน, หลังรบอาคารชายแดนเสียหาย/ซ่อม (ถ้าคุ้ม) |
| ผู้ช่วย4 | ภาพ: ธงสงคราม/นับถอยหลังเหนือศาลากลาง, จุดรบที่ชายแดน, สัญลักษณ์พันธมิตร, ฉลองชัยชนะ (พลุพิกเซล) — ไอคอนพิกเซลขอผ่าน ai-01 (Codex) |
| ผู้ช่วย1 | หน้าการทูตใหม่ (ความสัมพันธ์+เหตุผล, สงคราม+นับถอยหลัง+ปุ่มตอบ, พันธมิตร, ข้อเสนอชนิดใหม่), แผงทางชนะ, หน้าจบซีซั่นออนไลน์, ระดับความยากในหน้าโลกใหม่, รายการต้องตัดสินใจเรื่องสงคราม |
