// ผู้ดูแล: ผู้ช้วย6 — บุคลิกของสมอง AI ตามระบอบการปกครอง
// ตัวเลขทั้งหมดอยู่ใน game/config/balance/ai.js (AI.personalities) ไฟล์นี้มีแค่ชื่อ คำอธิบาย และตัวช่วยอ่านค่า
import { BALANCE } from '@/game/config/balance';

export const PERSONALITY_INFO = Object.freeze({
  monarchy: { id: 'monarchy', label: 'ราชาธิปไตย', desc: 'สมดุลและเน้นเสถียรภาพ ภาษีปานกลาง รบเมื่อได้เปรียบชัดเจน' },
  republic: { id: 'republic', label: 'สาธารณรัฐ', desc: 'เน้นความสุขของประชาชน ภาษีต่ำ ชอบจัดเทศกาล ไม่ชอบสงคราม' },
  federation: { id: 'federation', label: 'สหพันธรัฐ', desc: 'ร่วมมือกับเพื่อนบ้าน ใจกว้าง ค้าขายง่าย ไม่เคยบุกก่อน' },
  merchant: { id: 'merchant', label: 'นครรัฐการค้า', desc: 'ค้าขาย สะสมทอง ซื้อที่ดินแทนการรบ ต่อรองเก่ง' },
  empire: { id: 'empire', label: 'จักรวรรดิ', desc: 'ขยายดินแดน ภาษีสูง พร้อมบุกยึดเมื่อมีโอกาส' },
});

export const PERSONALITY_IDS = Object.freeze(Object.keys(PERSONALITY_INFO));

const EMPTY = Object.freeze({});

/**
 * ค่าบุคลิกของเมือง (จาก balance) พร้อมค่าตั้งต้นครบทุกฟิลด์
 * @param {{ balance?: object }|null} ctx ใช้ ctx.balance ถ้ามี (เทสต์ปรับค่าได้) ไม่งั้นใช้ BALANCE
 * @param {{ personality?: string }|string} kingdomOrId kingdom หรือรหัสบุคลิก
 */
export function getPersonality(ctx, kingdomOrId) {
  const aiBalance = (ctx?.balance ?? BALANCE).ai;
  const id = typeof kingdomOrId === 'string' ? kingdomOrId : kingdomOrId?.personality;
  const key = aiBalance.personalities[id] ? id : aiBalance.defaultPersonality;
  const p = aiBalance.personalities[key];
  return {
    id: key,
    label: PERSONALITY_INFO[key]?.label ?? key,
    needWeights: p.needWeights ?? EMPTY,
    actionBias: p.actionBias ?? EMPTY,
    tax: p.tax ?? { base: 10, min: 0, max: 30 },
    rationPref: p.rationPref ?? 'normal',
    aggression: p.aggression ?? 0.3,
    expansion: p.expansion ?? 0.1,
    firstStrike: p.firstStrike ?? true,
    minWinChance: p.minWinChance ?? 0.6,
    tradeGreed: p.tradeGreed ?? 1,
    landSale: p.landSale ?? { minRelation: 0, markup: 1 },
    generosity: p.generosity ?? 1,
    relationBias: p.relationBias ?? 0,
    // ลัทธิทหาร 0..1: สะสมกองทัพให้ได้เปรียบเพื่อนบ้าน (สร้างกิลด์/ตำรวจเพิ่ม) และขยายเขตเข้าหาเพื่อนบ้านเพื่อหาโอกาสบุก
    militarism: p.militarism ?? 0,
    // รอบ C (§21): ความหยิ่งเมื่อถูกยื่นคำขาด 0..1 | สัดส่วนคำขาดตอนประกาศสงคราม (0 = ไม่ยื่นคำขาด)
    tributePride: p.tributePride ?? 0.5,
    demandShare: p.demandShare ?? 0,
    victoryKind: p.victoryKind ?? 'economy', // ทางชนะที่ไล่ (§21)
  };
}

/** น้ำหนักของความต้องการด้านหนึ่งตามบุคลิก */
export const needWeight = (personality, need) => personality.needWeights[need] ?? 1;

/** ตัวคูณของคำสั่งตามบุคลิก */
export const actionBias = (personality, type) => personality.actionBias[type] ?? 1;
