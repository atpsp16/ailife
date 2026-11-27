// ผู้ดูแล: ผู้ช่วย1 — แจ้งเตือนมุมล่างกลาง (styles/toast.css)
// ข้อความเดียวกันที่ยังแสดงอยู่ → ต่ออายุอันเดิม (+ ตัวนับ ×n) แทนการเพิ่มใหม่ (QA ข้อ 20: กดปุ่มรัวแล้ว toast ซ้ำกันเต็มจอ)
const LIFETIME_MS = 3400;
// ข้อความเดิมที่มาซ้ำภายในช่วงนี้ = เหตุการณ์เดียวกันที่ถูกแจ้งจากสองทาง (เช่น เอนจิ้นแจ้งเหตุผล + UI แจ้งผลคำสั่งเดียวกัน) ไม่นับเพิ่ม
const SAME_EVENT_MS = 600;
const TONES = new Set(['ok', 'warn', 'info', 'danger']);
const live = new Map(); // message → { el, timer, count, lastAt }

/**
 * คำแนะนำใหม่ของที่ปรึกษา ("💡 ที่ปรึกษา: …" — toast ownerOnly ของเอนจิ้น): ถ้าการ์ดที่ปรึกษาในคอลัมน์ขวาเห็นอยู่บนจอ
 * ไม่ต้องขึ้น toast ซ้ำ แค่กระพริบการ์ด | จอแคบที่คอลัมน์ซ่อนอยู่ = ขึ้น toast ตามเดิม
 */
const ADVICE_PREFIX = '💡 ที่ปรึกษา';
function flashAdviceCardInstead(text) {
  if (!text.startsWith(ADVICE_PREFIX)) return false;
  const card = document.getElementById('advicePanel');
  if (!card || card.hidden || card.getClientRects().length === 0) return false;
  card.classList.remove('is-flash');
  void card.offsetWidth; // เริ่มแอนิเมชันใหม่
  card.classList.add('is-flash');
  return true;
}

function schedule(entry, message) {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => {
    entry.el.remove();
    live.delete(message);
  }, LIFETIME_MS);
}

/**
 * @param {string} message ข้อความล้วน (ใส่ด้วย textContent)
 * @param {'ok'|'warn'|'info'|'danger'} [tone]
 */
export function showToast(message, tone) {
  const container = typeof document !== 'undefined' ? document.getElementById('toastContainer') : null;
  if (!container || !message) return;
  const text = String(message);
  if (flashAdviceCardInstead(text)) return;

  const existing = live.get(text);
  const now = Date.now();
  if (existing && existing.el.isConnected) {
    if (now - existing.lastAt < SAME_EVENT_MS) return; // แจ้งซ้ำจากอีกทางของเหตุการณ์เดียวกัน
    existing.lastAt = now;
    existing.count += 1;
    existing.badge.textContent = `×${existing.count}`;
    existing.badge.hidden = false;
    // เริ่มแอนิเมชันเลื่อนเข้า/จางออกใหม่ และย้ายไปเป็นอันล่าสุด (ล่างสุด)
    existing.el.style.animation = 'none';
    void existing.el.offsetWidth;
    existing.el.style.animation = '';
    container.appendChild(existing.el);
    schedule(existing, text);
    return;
  }

  const el = document.createElement('div');
  el.className = TONES.has(tone) ? `toast-item tone-${tone}` : 'toast-item';
  el.setAttribute('role', tone === 'warn' || tone === 'danger' ? 'alert' : 'status');
  const body = document.createElement('span');
  body.className = 'toast-text';
  body.textContent = text;
  const badge = document.createElement('span');
  badge.className = 'toast-count';
  badge.hidden = true;
  el.append(body, badge);
  container.appendChild(el);

  const entry = { el, badge, timer: null, count: 1, lastAt: now };
  live.set(text, entry);
  schedule(entry, text);
}
