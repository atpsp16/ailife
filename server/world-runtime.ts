// โลกที่รันอยู่บน server: ต่อเอนจิ้นเกมเข้ากับข้อมูลโลกของ server (ไม่มี DOM, ไม่มี renderer)
// เอนจิ้นใช้ state แบบ singleton ของโมดูล จึงรันได้ 1 โลกต่อ 1 process
/* eslint-disable @typescript-eslint/no-explicit-any */
import { gameState, setGameState, cloneDefaultState } from "@/game/core/state";
import { createKingdomObject } from "@/game/core/defaults";
import { KINGDOM_IDS } from "@/game/config/kingdoms";
import { simulation } from "@/game/sim/Simulation";
import { registerAllSystems } from "@/game/sim/systems/index";
import { generateWorld } from "@/game/sim/world/generate";
import { loadGameFromText, serializeGame } from "@/game/persistence/save";
import type { WorldRow } from "./repo";

export type WorldData = { grid: any[][]; agents: any[]; monsters: any[]; drops: any[]; [key: string]: unknown };

const relationKey = (a: string, b: string) => [a, b].sort().join("-");

export class WorldRuntime {
  readonly world: WorldData = { grid: [], agents: [], monsters: [], drops: [] };

  constructor(public row: WorldRow) {}

  /** โหลดจาก snapshot ล่าสุด หรือสร้างโลกใหม่ถ้ายังไม่มี */
  boot(snapshot: unknown | null): "loaded" | "created" {
    registerAllSystems();
    simulation.attachWorld(this.world);
    if (snapshot) {
      const res = loadGameFromText(JSON.stringify(snapshot), { sim: simulation, world: this.world });
      if (!res.ok) throw new Error(`โหลด snapshot ไม่สำเร็จ: ${res.reason}`);
      return "loaded";
    }
    this.createFresh();
    return "created";
  }

  /** โลกใหม่: ครบ 5 อาณาจักร (ทุกเมือง AI คุมจนกว่าจะมีผู้เล่นมาจอง) */
  createFresh(): void {
    const state: any = cloneDefaultState();
    state.seed = this.row.seed;
    state.mapSize = this.row.mapSize;
    state.speed = 1;
    state.kingdoms = Object.fromEntries(KINGDOM_IDS.map((id: string) => [id, createKingdomObject(id)]));
    state.relations = {};
    for (let i = 0; i < KINGDOM_IDS.length; i++) {
      for (let j = i + 1; j < KINGDOM_IDS.length; j++) state.relations[relationKey(KINGDOM_IDS[i], KINGDOM_IDS[j])] = 20;
    }
    setGameState(state);
    generateWorld(this.world, { seed: state.seed, mapSize: state.mapSize, kingdomIds: KINGDOM_IDS, difficulty: "normal", minutes: state.minutes });
    simulation.reset();
  }

  /** เดินเวลาตามเวลาจริงที่ผ่านไป: อัตราเวลาของโลก (timeScale) × ความเร็วที่ admin ตั้ง (gameState.speed, 0 = หยุด) */
  advance(realDtSeconds: number): number {
    if (this.row.status !== "running") return 0;
    const speed = Number(gameState.speed);
    return simulation.advance(realDtSeconds, this.row.timeScale * (Number.isFinite(speed) ? speed : 1));
  }

  /** ข้อมูลสำหรับเก็บลง DB / ส่งให้ client ตอนเชื่อมต่อ (รูปแบบเดียวกับไฟล์เซฟ v5) */
  snapshotData(): any {
    return JSON.parse(serializeGame({ state: gameState, world: this.world }));
  }

  get state(): any {
    return gameState;
  }
}
