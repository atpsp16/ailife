// ค่าปรับสมดุลทั้งหมดของเกม แยกไฟล์ตามผู้ดูแล (ห้ามเขียนตัวเลขสมดุลตายตัวในโค้ดระบบ ให้อ่านจาก ctx.balance)
import { WORLD } from '@/game/config/balance/world';
import { SOCIETY } from '@/game/config/balance/society';
import { ECONOMY } from '@/game/config/balance/economy';
import { GUILD } from '@/game/config/balance/guild';
import { DIPLOMACY } from '@/game/config/balance/diplomacy';
import { AI } from '@/game/config/balance/ai';
import { VICTORY } from '@/game/config/balance/victory';

export const BALANCE = { world: WORLD, society: SOCIETY, economy: ECONOMY, guild: GUILD, diplomacy: DIPLOMACY, ai: AI, victory: VICTORY };
