// ผู้ดูแล: ผู้ช้วย6 — ให้เมืองพูดในแชท ผ่านบทพูดของผู้ช่วย2 (game/ai/dialogue)
// เมืองที่ผู้เล่นคุม (ai.mode ไม่ใช่ auto) จะไม่พูดเอง
import { composeChat } from '@/game/ai/dialogue';
import { pushChat } from '@/game/core/logs';
import { isAutoAi } from '@/game/ai/mode';

const RECENT_CHAT = 6;

/** ctx ที่ส่งให้ฟังก์ชันบทพูด */
export function dialogueContext(ctx, kingdomId, extra = {}) {
  const kingdom = ctx.state.kingdoms[kingdomId];
  return {
    ...ctx,
    kingdomId,
    kingdom,
    recentChat: (ctx.state.aiChatLogs || []).slice(0, RECENT_CHAT),
    ...extra,
  };
}

/** เมืองที่ผู้เล่นคุม (โหมดที่ปรึกษา/เล่นเอง) ไม่พูดเอง — ผู้เล่นพูดผ่านคำสั่ง say */
export const canSpeak = (ctx, kingdomId) => { const k = ctx.state.kingdoms[kingdomId]; return Boolean(k) && isAutoAi(k); };

/**
 * ให้เมืองพูดตาม intent (ไม่พูดถ้าเป็น dryRun, ปิด AI, หรือบทพูดคืน null)
 * @param {{ replyTo?: string|null, extra?: object, logIntent?: string }} [options] logIntent = intent ที่บันทึกในแชท
 *   (ถ้าต่างจากที่ใช้แต่งประโยค เช่น market_buy → market_buy_build ให้เมืองอื่นตอบแบบชื่นชม)
 * @returns {object|null} entry ของแชทที่บันทึก
 */
export function speak(ctx, kingdomId, intent, slots = {}, { replyTo = null, extra, logIntent } = {}) {
  if (ctx.dryRun || !canSpeak(ctx, kingdomId)) return null;
  let text = null;
  try {
    text = composeChat(dialogueContext(ctx, kingdomId, extra), intent, slots);
  } catch (err) {
    console.error('composeChat error', err);
    text = null;
  }
  if (!text) return null;
  return pushChat({ kingdomId, message: text, intent: logIntent || intent, replyTo });
}
