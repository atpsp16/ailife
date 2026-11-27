// ลงทะเบียนทุกระบบและทุกคำสั่งในที่เดียว ลำดับในรายการ = ลำดับที่ hook ถูกเรียกในแต่ละ step
// ผู้ดูแลไฟล์นี้: ai-16 (ต้องการเปลี่ยนลำดับ แจ้งก่อน)
import { simulation } from '@/game/sim/Simulation';
import { registerCommands } from '@/game/commands';
import { agentsSystem, agentsCommands } from '@/game/sim/systems/agents';
import { guildSystem, guildCommands } from '@/game/sim/systems/guild';
import { constructionSystem, constructionCommands } from '@/game/sim/systems/construction';
import { economySystem, economyCommands } from '@/game/sim/systems/economy';
import { populationSystem, populationCommands } from '@/game/sim/systems/population';
import { healthSystem, healthCommands } from '@/game/sim/systems/health';
import { professionsSystem, professionsCommands } from '@/game/sim/systems/professions';
import { researchSystem, researchCommands } from '@/game/sim/systems/research';
import { territorySystem, territoryCommands } from '@/game/sim/systems/territory';
import { diplomacySystem, diplomacyCommands } from '@/game/sim/systems/diplomacy';
import { worldEventsSystem, worldEventsCommands } from '@/game/sim/systems/worldEvents';
import { aiSystem, aiCommands } from '@/game/ai/aiSystem';
import { historySystem, historyCommands } from '@/game/sim/systems/history';
import { questsSystem, questsCommands } from '@/game/sim/systems/quests';
import { victorySystem, victoryCommands } from '@/game/sim/systems/victory';
import { kingdomCommands } from '@/game/commands/kingdom';

const MODULES = [
  [agentsSystem, agentsCommands],             // onTick: เดิน/ทำงาน/ส่งของ
  [guildSystem, guildCommands],               // onTick: มอนสเตอร์/การล่า
  [constructionSystem, constructionCommands],
  [economySystem, economyCommands],           // onDay: ผลผลิต/บริโภค/ภาษี (ก่อนประชากร)
  [populationSystem, populationCommands],     // onDay: เกิด/ย้ายเข้า-ออก
  [healthSystem, healthCommands],             // onDay/onHour: ป่วย/หิว/รักษา
  [professionsSystem, professionsCommands],
  [researchSystem, researchCommands],
  [territorySystem, territoryCommands],
  [diplomacySystem, diplomacyCommands],       // onDay: ความสัมพันธ์ค่อยๆ กลับหาค่ากลาง
  [worldEventsSystem, worldEventsCommands],
  [aiSystem, aiCommands],                     // onHour: แต่ละเมืองคิดเมื่อถึงเวลา
  [questsSystem, questsCommands],             // onTick ทุก 10 นาที: ภารกิจของเมืองผู้เล่น (§19, ผู้ช่วย2)
  [victorySystem, victoryCommands],           // onDay: ทางชนะ 4 แบบทุกเมือง (§21, ผู้ช่วย2) — หลังทุกระบบที่ขยับทอง/ดินแดน/ความสัมพันธ์ของวันนั้น
  [historySystem, historyCommands],           // onDay: เก็บสถิติท้ายสุด
];

let registered = false;

export function registerAllSystems() {
  if (registered) return;
  registered = true;
  for (const [system, commands] of MODULES) {
    simulation.register(system);
    registerCommands(commands);
  }
  registerCommands(kingdomCommands); // ตั้งค่าอาณาจักร (ไม่ใช่ระบบที่เดินตามเวลา)
}
