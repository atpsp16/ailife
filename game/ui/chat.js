// ผู้ดูแล: ผู้ช่วย1 — แผงแชทในแผงขวา (docs/ENGINE.md §17 "แชทผู้เล่น")
// - วาดรายการแชทจาก gameState.aiChatLogs: ข้อความผู้เล่น (fromPlayer) แยกสไตล์จาก AI "👤 ชื่อผู้เล่น (อาณาจักร)"
// - ช่องพิมพ์: ส่งคำสั่ง say { text, to? } ผ่าน dispatchCommand (to ว่าง = ทุกอาณาจักร) | ≤200 ตัว | Enter ส่ง (events.js)
// - ปุ่ม "คุยทันที" ในหัวแผงยังใช้ aiChat ผ่าน runCommand (game/ui/commands.js)
// ข้อความทุกอย่างมาจากผู้เล่น/AI/ไฟล์เซฟ → escapeHtml เสมอ
import { gameState } from '@/game/core/state';
import { dispatchCommand, isConnected, isOnline, myKingdomId } from '@/game/client/dispatch';
import { showToast } from '@/game/ui/toast';
import { escapeHtml, kColorStyle, setHtmlIfChanged } from '@/game/utils/dom';

export const MAX_CHAT_LENGTH = 200;

const INTENT_LABELS = { trade: 'ค้าขาย', land: 'ที่ดิน', war: 'สงคราม', gift: 'ของขวัญ', topic: 'หัวข้อ', reply: 'ตอบ', greet: 'ทักทาย' };
const kingdomName = (id) => gameState.kingdoms?.[id]?.name ?? id;

function chatEntryHtml(c) {
  const day = c.day !== undefined ? `วันที่ ${Math.floor(Number(c.day) || 1)}` : '';
  if (c.fromPlayer) {
    // ผู้เล่น: "👤 ชื่อผู้เล่น (อาณาจักร)" ถ้าไม่มีชื่อผู้เล่น (โหมดคนเดียว) = "👤 ผู้เล่น (อาณาจักร)"
    const who = `👤 ${c.author ? c.author : 'ผู้เล่น'} (${c.sender})`;
    const meta = [day, c.to ? `ถึง ${kingdomName(c.to)}` : 'ถึงทุกอาณาจักร'].filter(Boolean).join(' • ');
    return `
      <div class="chat-msg is-player" ${kColorStyle(c.color)}>
        <div class="chat-sender">${escapeHtml(who)}</div>
        <div class="chat-meta">${escapeHtml(meta)}</div>
        <div class="chat-text">${escapeHtml(c.message)}</div>
      </div>`;
  }
  // เมือง AI ตอบข้อความผู้เล่น: entry มี replyTo + to = อาณาจักรที่พูด → "↩ ตอบคุณ" / "↩ ตอบ [ชื่อ]"
  const toMe = Boolean(c.to) && c.to === myKingdomId();
  const replyLabel = c.to ? (toMe ? '↩ ตอบคุณ' : `↩ ตอบ ${kingdomName(c.to)}`) : '';
  const meta = [day, replyLabel || INTENT_LABELS[c.intent]].filter(Boolean).join(' • ');
  return `
      <div class="chat-msg${toMe ? ' is-reply-me' : ''}" ${kColorStyle(c.color)}>
        <div class="chat-sender">${escapeHtml(c.sender)}</div>
        ${meta ? `<div class="chat-meta">${escapeHtml(meta)}</div>` : ''}
        <div class="chat-text">${escapeHtml(c.message)}</div>
      </div>`;
}

/** แสดงข้อความล่าสุด `limit` รายการ (เขียน DOM เฉพาะเมื่อเนื้อหาเปลี่ยน) */
export function renderChatFeed(container, logs, limit = 8) {
  if (!container) return;
  const list = Array.isArray(logs) ? logs.slice(0, limit) : [];
  setHtmlIfChanged(container, list.length === 0
    ? '<div class="empty-state">ยังไม่มีบทสนทนา พิมพ์ข้อความด้านล่าง หรือกด <span class="nowrap">"คุยทันที"</span></div>'
    : list.map(chatEntryHtml).join(''));
}

// ---------------------------------------------------------------------------
// ช่องพิมพ์แชทผู้เล่น
// ---------------------------------------------------------------------------
/** เหตุผลที่ส่งไม่ได้ตอนนี้ (null = ส่งได้) */
function composerBlockedReason() {
  if (!isOnline()) return null;
  if (!isConnected()) return 'ยังไม่ได้เชื่อมต่อโลกออนไลน์';
  if (!myKingdomId()) return 'เลือกอาณาจักรก่อนจึงคุยกับอาณาจักรอื่นได้';
  return null;
}

let lastRecipientsKey = '';

/** อัปเดตตัวเลือกผู้รับ + สถานะเปิด/ปิดของช่องพิมพ์ (hud.js เรียกทุกรอบ แต่เขียน DOM เฉพาะเมื่อเปลี่ยน) */
export function syncChatComposer() {
  const input = document.getElementById('playerChatInput');
  const to = document.getElementById('playerChatTo');
  const send = document.getElementById('btnPlayerChatSend');
  if (!input || !to) return;

  const me = myKingdomId();
  const others = Object.entries(gameState.kingdoms || {}).filter(([id]) => id !== me);
  const key = `${me}|${others.map(([id, k]) => `${id}:${k.name}`).join('|')}`;
  if (key !== lastRecipientsKey) {
    lastRecipientsKey = key;
    const current = to.value;
    to.innerHTML = `<option value="">ทุกอาณาจักร</option>${others.map(([id, k]) => `<option value="${escapeHtml(id)}">${escapeHtml(k.name)}</option>`).join('')}`;
    // คงผู้รับเดิมถ้ายังมีอยู่
    if (current && others.some(([id]) => id === current)) to.value = current;
  }

  const blocked = composerBlockedReason();
  const disabled = Boolean(blocked);
  if (input.disabled !== disabled) {
    input.disabled = disabled;
    to.disabled = disabled;
    if (send) send.disabled = disabled;
  }
  const placeholder = blocked ? `${blocked}…` : 'พิมพ์ข้อความถึงอาณาจักรอื่น…';
  if (input.placeholder !== placeholder) input.placeholder = placeholder;
  if (send) send.title = blocked || 'ส่งข้อความ (Enter)';
}

/** ปุ่ม "ส่ง" / Enter ในช่องแชท → คำสั่ง say */
export async function sendPlayerChat() {
  const input = document.getElementById('playerChatInput');
  const to = document.getElementById('playerChatTo');
  if (!input) return undefined;
  const blocked = composerBlockedReason();
  if (blocked) {
    showToast(`⚠️ ${blocked}`, 'warn');
    return undefined;
  }
  const text = [...input.value.trim()].slice(0, MAX_CHAT_LENGTH).join('');
  if (!text) {
    input.focus();
    return undefined;
  }
  const params = to?.value ? { text, to: to.value } : { text };
  const res = await dispatchCommand('say', params);
  if (res?.ok) {
    input.value = '';
  } else if (res?.reason) {
    // ถูกจำกัดความถี่จาก server ไม่มี toast มาให้ จึงแจ้งเอง (กรณีอื่นที่เอนจิ้นแจ้งไปแล้ว toast.js รวมข้อความซ้ำให้)
    showToast(`⚠️ ${res.reason}`, 'warn');
  }
  input.focus();
  return res;
}
