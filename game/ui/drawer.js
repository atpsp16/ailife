// ผู้ดูแล: ผู้ช่วย1 — แถบหมวดล่าง + ลิ้นชัก (UI แบบ A)
// หมวด = ปุ่มบนแถบล่าง (components/hud/CategoryBar.tsx) | แท็บ = หัวข้อในหมวด
//   แท็บ modal   → เนื้อหาจาก game/ui/modals.js (ผู้ช่วย3) ผ่าน openModal(id) ลง #genericModal ที่จัดรูปเป็นลิ้นชัก (class is-drawer)
//   แท็บ section → เนื้อหาคงที่ใน #hudDrawer (เมนู / AI ของเมือง / แชท — components/hud/HudDrawer.tsx)
// เปิดได้ทีละลิ้นชัก | กดปุ่มหมวดเดิมซ้ำ / Esc / ปุ่มปิด = ปิด (Esc + focus: game/ui/events.js initModalKeyboard)
import * as modals from '@/game/ui/modals';
import { escapeHtml, actionAttr } from '@/game/utils/dom';

/** @typedef {{ key: string, label: string, modal?: string, section?: string }} DrawerTab */
/** @type {Record<string, { title: string, tabs: DrawerTab[] }>} */
export const CATEGORIES = {
  build: { title: '🏗️ สร้าง', tabs: [{ key: 'build', label: 'อาคารและบ้าน', modal: 'shopModal:build' }] },
  people: {
    title: '👥 ประชาชน',
    tabs: [
      { key: 'people', label: 'ประชากร', modal: 'shopModal:people' },
      { key: 'school', label: 'โรงเรียน & อาชีพ', modal: 'schoolModal' },
      { key: 'guild', label: 'กิลด์ & ล่ามอน', modal: 'guildModal' },
    ],
  },
  policy: {
    title: '⚖️ นโยบาย',
    tabs: [
      { key: 'policy', label: 'ภาษี & ปันส่วน', modal: 'shopModal:policy' },
      { key: 'storage', label: 'คลัง & ตลาด', modal: 'shopModal:storage' },
      { key: 'ai', label: 'AI ของเมือง', section: 'ai' },
    ],
  },
  research: { title: '🔬 วิจัย', tabs: [{ key: 'tech', label: 'ผังเทคโนโลยี', modal: 'techModal' }] },
  // เนื้อหา: game/ui/diplomacy.js (ผู้ช่วย1, รอบ C §21) ลงทะเบียนเข้า modals.js ด้วย registerModal (events.js)
  diplomacy: {
    title: '🤝 การทูต',
    tabs: [
      { key: 'relations', label: 'ความสัมพันธ์', modal: 'diploRelations' },
      { key: 'war', label: 'สงคราม', modal: 'diploWar' },
      { key: 'trade', label: 'เจรจา', modal: 'diploTrade' },
      { key: 'victory', label: 'ทางชนะ', modal: 'diploVictory' },
      { key: 'chat', label: 'แชท', section: 'chat' },
      { key: 'council', label: 'สภา', modal: 'aiChatModal' },
    ],
  },
  menu: { title: '☰ เมนู', tabs: [{ key: 'menu', label: 'เมนู', section: 'menu' }] },
};

const baseOf = (id) => String(id ?? '').split(':')[0];

// จอแคบ (≤900px): ลิ้นชัก / คอลัมน์ขวา / การ์ดข้อมูล เป็น sheet เหนือแถบหมวดที่ทับกัน → เปิดอันหนึ่งแล้วปิดอันอื่น
// แจ้งกันผ่าน event "hud:sheet" (detail = 'drawer' | 'column' | 'inspect') ไม่ต้อง import กันไปมา
export const isSmallScreen = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;
export function announceSheet(kind) {
  if (typeof document !== 'undefined' && isSmallScreen()) document.dispatchEvent(new CustomEvent('hud:sheet', { detail: kind }));
}
const $ = (id) => (typeof document === 'undefined' ? null : document.getElementById(id));
const isShown = (el) => Boolean(el && !el.classList.contains('hidden'));

/** ลิ้นชักที่เปิดอยู่ { cat, tab } | null */
let current = null;
/** แท็บล่าสุดของแต่ละหมวด (เปิดหมวดเดิมอีกครั้ง = กลับไปแท็บเดิม) */
const lastTab = {};

function findTab(cat, key) {
  const tabs = CATEGORIES[cat]?.tabs ?? [];
  return tabs.find((t) => t.key === key) ?? null;
}

/** แท็บที่แสดง id ของหน้าต่างนี้ (ค้นในหมวดที่เปิดอยู่ก่อน) */
function findByModal(id) {
  const base = baseOf(id);
  const order = current ? [current.cat, ...Object.keys(CATEGORIES).filter((c) => c !== current.cat)] : Object.keys(CATEGORIES);
  for (const cat of order) {
    const tab = CATEGORIES[cat].tabs.find((t) => t.modal && (t.modal === id || baseOf(t.modal) === base));
    if (tab) return { cat, tab };
  }
  return null;
}

function tabsHtml(cat, activeKey) {
  const tabs = CATEGORIES[cat]?.tabs ?? [];
  if (tabs.length < 2) return '';
  return tabs.map((t) => `<button type="button" class="drawer-tab${t.key === activeKey ? ' is-active' : ''}" role="tab" aria-selected="${t.key === activeKey}" ${actionAttr('openCategory', cat, t.key)}>${escapeHtml(t.label)}</button>`).join('');
}

function setTabs(navId, cat, activeKey) {
  const nav = $(navId);
  if (!nav) return;
  const html = tabsHtml(cat, activeKey);
  if (nav.innerHTML !== html) nav.innerHTML = html;
  nav.hidden = !html;
}

/** ปุ่มบนแถบหมวด: ปุ่มของลิ้นชักที่เปิดอยู่ = is-open + aria-expanded */
function syncBar() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.category-bar .cat-btn').forEach((btn) => {
    const open = Boolean(current) && btn.id === `cat-${current.cat}`;
    btn.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
  });
  syncMapInset();
}

/**
 * จอกว้าง: ลิ้นชักเป็นแผงชิดซ้าย → การ์ดของลิ้นชักที่เปิดอยู่ใส่ data-map-inset="left"
 * (game/world/IsometricWorld.js hudInsets: focusKingdom / ดูทั้งแผนที่ / โหมดวางใช้พื้นที่ที่ไม่ถูกบัง — เปิดแผงเองไม่เลื่อนกล้อง)
 * จอแคบ (sheet ด้านล่าง) / หน้าต่างกลางจอ / ปิดอยู่ = ไม่ใส่
 */
function syncMapInset() {
  for (const id of ['genericModal', 'hudDrawer']) {
    const backdrop = $(id);
    const card = backdrop?.querySelector('.modal-card');
    if (!card) continue;
    const on = isShown(backdrop) && backdrop.classList.contains('is-drawer') && !isSmallScreen();
    if (on && card.getAttribute('data-map-inset') !== 'left') card.setAttribute('data-map-inset', 'left');
    else if (!on && card.hasAttribute('data-map-inset')) card.removeAttribute('data-map-inset');
  }
}

function showSection(name) {
  document.querySelectorAll('#hudDrawer [data-drawer-section]').forEach((sec) => {
    const on = sec.getAttribute('data-drawer-section') === name;
    if (sec.hidden === on) sec.hidden = !on;
  });
}

/** ลิ้นชักจาก modals.js: หัวเป็นชื่อหมวด ("🏗️ สร้าง") แทนชื่อหน้าต่างเดิม — แท็บที่เลือกอยู่บอกหัวข้อย่อยแล้ว */
function applyDrawerTitle() {
  const gm = $('genericModal');
  const title = $('genericModalTitle');
  if (!gm || !title || !current || !gm.classList.contains('is-drawer')) return;
  const text = CATEGORIES[current.cat]?.title;
  if (text && title.textContent !== text) title.textContent = text;
}

function closeHudDrawer() {
  const d = $('hudDrawer');
  if (isShown(d)) d.classList.add('hidden');
}

function closeGeneric() {
  if (isShown($('genericModal'))) modals.closeModal('genericModal');
}

/** แท็บแรกที่จะเปิดของหมวด: การทูตที่มีข้อเสนอรอตอบ → เจรจา, ไม่งั้นแท็บล่าสุด/แท็บแรก */
function defaultTab(cat) {
  if (cat === 'diplomacy' && $('inboxBadge') && !$('inboxBadge').hidden) return 'trade';
  return lastTab[cat] ?? CATEGORIES[cat].tabs[0].key;
}

/**
 * เปิดลิ้นชักของหมวด (data-action "openCategory") — กดปุ่มหมวดที่เปิดอยู่ซ้ำ (ไม่ระบุแท็บ) = ปิด
 * @param {string} cat build | people | policy | research | diplomacy | menu
 * @param {string} [tabKey]
 */
export function openCategory(cat, tabKey) {
  const def = CATEGORIES[cat];
  if (!def) return;
  if (!tabKey && current?.cat === cat && (isShown($('genericModal')) || isShown($('hudDrawer')))) {
    closeDrawers();
    return;
  }
  const tab = findTab(cat, tabKey ?? defaultTab(cat)) ?? def.tabs[0];
  lastTab[cat] = tab.key;
  current = { cat, tab: tab.key };

  if (tab.modal) {
    closeHudDrawer();
    const gm = $('genericModal');
    gm?.classList.add('is-drawer');
    setTabs('genericModalTabs', cat, tab.key);
    modals.openModal(tab.modal);
    applyDrawerTitle();
  } else {
    closeGeneric();
    const d = $('hudDrawer');
    const title = $('hudDrawerTitle');
    if (title) title.textContent = tab.key === 'menu' ? def.title : `${def.title} • ${tab.label}`;
    setTabs('hudDrawerTabs', cat, tab.key);
    showSection(tab.section);
    d?.classList.remove('hidden');
  }
  syncBar();
  announceSheet('drawer');
}

/** ปิดลิ้นชักทั้งหมด */
export function closeDrawers() {
  closeHudDrawer();
  if ($('genericModal')?.classList.contains('is-drawer')) closeGeneric();
  current = null;
  syncBar();
}

/**
 * openModal ของทั้ง UI (actions.js ใช้แทน modals.openModal ตรงๆ): ถ้าลิ้นชักเปิดอยู่และหน้าต่างนั้นอยู่ในหมวดใด
 * ให้แสดงในลิ้นชักต่อ (อัปเดตแท็บ) — data-reopen แบบไม่มีแท็บย่อย ("shopModal") ใช้แท็บที่เปิดอยู่ ("shopModal:build")
 * หน้าต่างที่ไม่อยู่ในหมวด (ตั้งค่า โลกใหม่ บันทึก กราฟ วิธีเล่น) = หน้าต่างกลางจอแบบเดิม
 */
export function openPanel(id) {
  const gm = $('genericModal');
  const drawerMode = isShown(gm) && gm.classList.contains('is-drawer');
  if (!drawerMode) return modals.openModal(id);
  const openTab = current ? findTab(current.cat, current.tab) : null;
  let target = String(id ?? '');
  if (openTab?.modal && !target.includes(':') && baseOf(openTab.modal) === target) target = openTab.modal;
  const hit = findByModal(target);
  if (hit) {
    current = { cat: hit.cat, tab: hit.tab.key };
    lastTab[hit.cat] = hit.tab.key;
    setTabs('genericModalTabs', hit.cat, hit.tab.key);
    syncBar();
    const result = modals.openModal(target);
    applyDrawerTitle();
    return result;
  }
  // ไม่อยู่ในหมวด: ปิดลิ้นชักแล้วเปิดเป็นหน้าต่างกลางจอ
  closeDrawers();
  return modals.openModal(target);
}

/** ปุ่มในเมนู: ปิดลิ้นชักก่อนแล้วเปิดหน้าต่างกลางจอ */
export function menuOpen(id) {
  closeDrawers();
  return modals.openModal(id);
}

/** แชท/AI ฯลฯ ที่อยู่ในลิ้นชักเปิดอยู่ไหม (hud.js ใช้ลดงานวาด) */
export const isSectionOpen = (name) => {
  const d = $('hudDrawer');
  if (!isShown(d)) return false;
  return document.querySelector(`#hudDrawer [data-drawer-section="${name}"]`)?.hidden === false;
};

/** คอลัมน์ขวาบนจอแคบ (≤900px): ปุ่ม #btnToggleRightColumn เปิด/ปิด */
export function toggleRightColumn(force) {
  const col = $('rightColumn');
  if (!col) return;
  const open = typeof force === 'boolean' ? force : !col.classList.contains('is-open');
  if (col.classList.contains('is-open') === open) return;
  col.classList.toggle('is-open', open);
  const btn = $('btnToggleRightColumn');
  btn?.setAttribute('aria-expanded', String(open));
  if (open) announceSheet('column');
}

let watching = false;
/**
 * ติดตามการปิดลิ้นชักจากทางอื่น (Esc, ปุ่มปิด, closeModal ของ modals.js): เคลียร์สถานะปุ่มหมวด + เอา is-drawer ออก
 * เรียกครั้งเดียวตอนเริ่มหน้า (game/ui/events.js initEvents)
 */
export function initDrawers() {
  if (watching || typeof MutationObserver === 'undefined') return;
  const gm = $('genericModal');
  const hd = $('hudDrawer');
  if (!gm || !hd) return;
  watching = true;
  const observer = new MutationObserver(() => {
    const gmOpen = isShown(gm);
    if (!gmOpen && gm.classList.contains('is-drawer')) gm.classList.remove('is-drawer');
    if (!gmOpen && !isShown(hd) && current) {
      current = null;
      syncBar();
    }
    syncMapInset();
    // genericModal เปิดเป็นหน้าต่างกลางจอ (ไม่ใช่ลิ้นชัก) → ซ่อนแถบแท็บหมวด
    if (gmOpen && !gm.classList.contains('is-drawer')) {
      const nav = $('genericModalTabs');
      if (nav && !nav.hidden) nav.hidden = true;
    }
  });
  observer.observe(gm, { attributes: true, attributeFilter: ['class'] });
  observer.observe(hd, { attributes: true, attributeFilter: ['class'] });
  // modals.js เขียนชื่อหน้าต่างใหม่ทุกครั้งที่วาดซ้ำ (refreshOpenModal / เปลี่ยนเมืองที่ดู) → คืนเป็นชื่อหมวด
  const title = $('genericModalTitle');
  if (title) new MutationObserver(applyDrawerTitle).observe(title, { childList: true, characterData: true, subtree: true });
  // จอแคบ: sheet อื่นเปิด → ปิดของตัวเอง
  document.addEventListener('hud:sheet', (e) => {
    if (e.detail !== 'column') toggleRightColumn(false);
    if (e.detail !== 'drawer' && current) closeDrawers();
  });
  // ขนาดจอเปลี่ยน (หมุนจอ/ย่อหน้าต่าง) → แผงซ้าย ↔ sheet ด้านล่าง
  window.addEventListener('resize', syncMapInset);
}

/**
 * เปิดหน้าต่างอาคารกลับมาหลังโหมดวาง ("📍 เลือกที่วาง" — pickBuildSite ของผู้ช่วย3 เรียกตอนวางเสร็จ/ยกเลิก)
 * = ลิ้นชักหมวดสร้าง (แผงซ้าย/sheet) แท็บเดิม ไม่ใช่หน้าต่างกลางจอ | เปิดอยู่แล้ว = วาดใหม่ (ไม่สลับปิด)
 * @param {string} [modalId] id ที่ปุ่มส่งมา เช่น 'shopModal' / 'shopModal:build'
 */
export function reopenBuildDrawer(modalId = 'shopModal:build') {
  const hit = findByModal(String(modalId || 'shopModal:build'));
  const cat = hit?.cat ?? 'build';
  const tab = hit?.tab.key ?? 'build';
  if (current?.cat === cat && isShown($('genericModal'))) return openPanel(findTab(cat, tab)?.modal ?? modalId);
  return openCategory(cat, tab);
}

/**
 * ปัดลงเพื่อปิด sheet บนจอสัมผัส: หัวลิ้นชัก / ขีดจับของคอลัมน์ขวา / หัวการ์ดข้อมูล
 * @param {Array<[string, () => void]>} targets [selector ของส่วนที่จับ, ฟังก์ชันปิด]
 */
export function bindSwipeClose(targets) {
  if (typeof document === 'undefined') return;
  let start = null;
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !(e.target instanceof Element)) return;
    const hit = targets.find(([sel]) => e.target.closest(sel));
    start = hit ? { y: e.touches[0].clientY, x: e.touches[0].clientX, close: hit[1] } : null;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dy = t.clientY - start.y;
    const dx = Math.abs(t.clientX - start.x);
    if (dy > 60 && dy > dx * 1.5) start.close();
    start = null;
  }, { passive: true });
}
