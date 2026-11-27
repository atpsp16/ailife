// ผู้ดูแล: ผู้ช่วย3 — ตัวส่งคำสั่งจากหน้าต่างต่างๆ ไปที่เอนจิ้น (ผ่าน dispatchCommand เท่านั้น ใช้ได้ทั้งโหมดคนเดียวและออนไลน์)
// actions.js (ผู้ช่วย1) ลงทะเบียนฟังก์ชันในไฟล์นี้เป็น data-action: "runCommand", "runCommandWithValue", "sendChatTopic", "pickBuildSite"
// ผลลัพธ์ (toast/บันทึก) จัดการโดย executeCommand / ตัวส่งออนไลน์ หน้าต่างแค่รอ promise แล้วเปิดซ้ำ (data-reopen)
import { dispatchCommand, isOnline } from '@/game/client/dispatch';
import { EVENTS, on } from '@/game/core/events';

/** ความยาวหัวข้อแชทสูงสุด (ตรงกับคำสั่ง aiChat) */
export const MAX_TOPIC_LENGTH = 200;

/** ค่าที่ต้องเป็นจำนวนเต็ม (เช่น ภาษี) */
const INTEGER_KEYS = new Set(['rate', 'amount']);

function coerce(key, value) {
  if (INTEGER_KEYS.has(key)) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n) : value;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  return value;
}

/**
 * ออนไลน์: ผลคำสั่ง (cmdResult) มาถึงก่อนข้อมูลโลกรอบถัดไป ถ้าเปิดหน้าต่างซ้ำทันทีจะเห็นค่าเก่า
 * จึงรอ event world:tick (net.js ส่งหลังใส่ข้อมูลจาก server เสร็จ) หรือหมดเวลา (กันค้างตอนหลุด)
 */
function nextServerUpdate(timeoutMs = 1200) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      off();
      clearTimeout(timer);
      resolve();
    };
    const off = on(EVENTS.WORLD_TICK, finish);
    const timer = setTimeout(finish, timeoutMs);
  });
}

/** ส่งคำสั่งของเมืองที่ผู้เล่นคุม @returns {Promise<{ ok: boolean, reason?: string, message?: string, data?: any }>} */
export function runCommand(type, params = {}) {
  const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
  const pending = dispatchCommand(String(type), safeParams);
  if (!isOnline()) return pending;
  return pending.then(async (result) => {
    if (result?.ok) await nextServerUpdate();
    return result;
  });
}

/**
 * ส่งคำสั่งจาก dropdown (data-change ต่อค่าที่เลือกเป็น arg สุดท้าย)
 * เช่น changeAttr('runCommandWithValue', 'setTax', {}, 'rate') → setTax { rate: <ค่าที่เลือก> }
 */
export function runCommandWithValue(type, baseParams, key, value) {
  const base = baseParams && typeof baseParams === 'object' && !Array.isArray(baseParams) ? baseParams : {};
  return runCommand(type, { ...base, [key]: coerce(key, value) });
}

/**
 * ปุ่ม "📍 เลือกที่วาง" (§19): ปิดหน้าต่าง → โหมดวางอาคารของผู้ช่วย4 (game/engine/input.js startPlacement)
 * เลือกช่อง → build { buildingType, gx, gy } (ตรวจกติกาครบที่เอนจิ้น) | ยกเลิก → เปิดแผงสร้างกลับ (reopenId เช่น shopModal:build)
 * วางเสร็จ: จอกว้างเปิดแผงสร้างกลับ (สร้างต่อหลายหลังได้ทันที) | มือถือเปิดกลับเฉพาะตอนสร้างไม่สำเร็จ (สำเร็จ = ให้เห็นอาคารใหม่บนแผนที่)
 * แผงสร้าง = ลิ้นชักหมวดของผู้ช่วย1 (game/ui/drawer.js reopenBuildDrawer) ถ้าไม่มีใช้หน้าต่างเดิม (openModal)
 * import แบบ dynamic: กัน import วน (modals ↔ commands) และไม่พังถ้าโหมดวาง/ลิ้นชักยังไม่พร้อม
 */
export function pickBuildSite(buildingType, reopenId = 'shopModal:build') {
  const type = String(buildingType ?? '');
  if (!type || typeof document === 'undefined') return undefined;
  const id = String(reopenId || 'shopModal:build');
  // ลิ้นชักสร้างเปิดแท็บ build เสมอ (ปุ่มจากหน้าต่างอาคารแบบไม่มีแท็บส่ง 'shopModal' มา)
  const drawerId = id === 'shopModal' ? 'shopModal:build' : id;
  const reopenShop = () => import('@/game/ui/drawer').then((d) => (typeof d['reopenBuildDrawer'] === 'function'
    ? d['reopenBuildDrawer'](drawerId)
    : import('@/game/ui/modals').then((m) => m['openModal']?.(id))));
  const narrow = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 900px)').matches;
  document.getElementById('genericModal')?.classList.add('hidden');
  return import('@/game/engine/input').then((input) => {
    const start = input['startPlacement'];
    if (typeof start !== 'function') {
      reopenShop();
      return undefined;
    }
    const started = start(type, {
      onPick: (pick) => runCommand('build', { buildingType: type, gx: pick?.gx, gy: pick?.gy }).then((result) => {
        if (!narrow() || !result?.ok) reopenShop();
        return result;
      }),
      onCancel: reopenShop,
    });
    if (started === false) reopenShop();
    return undefined;
  });
}

/** ส่งหัวข้อจากช่องพิมพ์ให้ AI คุยกัน (ว่าง = คุยตามสถานการณ์) แล้วล้างช่อง */
export function sendChatTopic(inputId) {
  const el = typeof document !== 'undefined' ? document.getElementById(inputId) : null;
  const topic = [...String(el?.value ?? '').trim()].slice(0, MAX_TOPIC_LENGTH).join('');
  if (el) el.value = '';
  return runCommand('aiChat', topic ? { topic } : {});
}
