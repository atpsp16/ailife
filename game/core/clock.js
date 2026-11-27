// เวลาในเกม: gameState.minutes = จำนวนนาทีนับจาก "วันที่ 1 เวลา 00:00" (ค่าเริ่มต้น 390 = วันที่ 1 06:30)
// วันใหม่เริ่มตอนเที่ยงคืน และ gameState.day = 1 + minutes/1440 (ทศนิยม ใช้แสดงผล/กราฟ)
import { SEASONS } from '@/game/config/buildings';

export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 1440;
export const DAYS_PER_SEASON = 7;
export const START_MINUTES = 390;

/** วันที่แบบนับจาก 0 (ใช้เทียบว่าข้ามวันหรือยัง) */
export const dayIndex = (minutes) => Math.floor(minutes / MINUTES_PER_DAY);
/** วันที่แบบที่ผู้เล่นเห็น (เริ่มที่ 1) */
export const dayNumber = (minutes) => dayIndex(minutes) + 1;
/** ค่าที่เก็บใน gameState.day */
export const dayFloat = (minutes) => 1 + minutes / MINUTES_PER_DAY;
/** ชั่วโมง 0..23 */
export const hourOf = (minutes) => Math.floor(minutes / MINUTES_PER_HOUR) % 24;
/** นาทีของวัน 0..1439 */
export const minuteOfDay = (minutes) => ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;

export const seasonIndex = (minutes) => Math.floor(dayIndex(minutes) / DAYS_PER_SEASON) % SEASONS.length;
/** ฤดูปัจจุบัน (object จาก config/buildings.js SEASONS) */
export const seasonOf = (minutes) => SEASONS[seasonIndex(minutes)];
export const isWinter = (minutes) => seasonOf(minutes)?.id === 'winter';

/** กลางคืน 19:00–04:59 (ตรงกับ getDayPhaseInfo ใน core/time.js) */
export const isNight = (minutes) => {
  const h = hourOf(minutes);
  return h >= 19 || h < 5;
};

/** "07:14" */
export function formatClock(minutes) {
  const m = minuteOfDay(minutes);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
}
