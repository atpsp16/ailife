import type { Metadata, Viewport } from 'next';
import { K2D } from 'next/font/google';
import type { ReactNode } from 'react';

// ลำดับ import = ลำดับ cascade: tokens ก่อน, responsive ท้ายสุดเสมอ
import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/controls.css';
import '@/styles/hud.css';
import '@/styles/panels.css';
import '@/styles/toolbar.css';
import '@/styles/modals.css';
import '@/styles/toast.css';
import '@/styles/auth.css';
import '@/styles/responsive.css';
// UI แบบ A (เมนูหมวดด้านล่าง) — ทับโครงเดิมด้วยตัวเลือก .hud-a จึงต้องมาหลัง responsive.css
import '@/styles/layout-a.css';
// ธีม UI พิกเซล (ทราย/เทอร์ควอยซ์) — มีผลเฉพาะ <html data-ui="pixel"> จึงต้องมาท้ายสุด
import '@/styles/theme-pixel.css';

// ฟอนต์ทั้ง UI (self-host ผ่าน next/font) — styles/tokens.css อ้าง --font-k2d
// ใช้ 3 น้ำหนักตามแบบที่ผู้ใช้เลือก (400 เนื้อหา / 600 ปุ่ม-ป้าย-หัวข้อ / 700 ตัวเลข-ชื่อ) × thai+latin = preload 6 ไฟล์ที่ใช้ตั้งแต่หน้าแรก
// (เดิมมี 500 ด้วย 8 ไฟล์ Chrome เตือน "preloaded but not used") — CSS ห้ามใช้ font-weight 500 ไม่งั้นเบราว์เซอร์จะสังเคราะห์น้ำหนักเอง
const k2d = K2D({
  weight: ['400', '600', '700'],
  subsets: ['thai', 'latin'],
  display: 'swap',
  variable: '--font-k2d',
});

export const metadata: Metadata = {
  title: 'AI Colony & Life Simulation (2.5D Isometric)',
  description:
    'เกมจำลองอาณาจักรและชีวิตชาวเมืองแบบ 2.5D ไอโซเมตริก ให้ AI ของแต่ละเมืองตัดสินใจบริหาร สร้างเมือง คุยกันสด และเจรจาการทูตกันเอง',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0d121e',
  colorScheme: 'dark',
};

// ธีม UI ตั้งก่อนวาดหน้า (ไม่กระพริบสีเดิม): ?ui=pixel|classic เลือกเอง (จำใน ailife.ui) ไม่งั้นตามชุดภาพ
// ?art=pixel|classic / ailife.art (ตรงกับ wantsPixelArt ใน game/render/assets.js) — styles/theme-pixel.css อ่าน data-ui
// ค่าเริ่มต้น = พิกเซล | อ่านพารามิเตอร์ก่อนแตะ localStorage และแยก try ต่อการเข้าถึง: storage ถูกบล็อก (โหมดส่วนตัว/ปิดคุกกี้)
// ยังได้ UI ตรงกับภาพ (assets.js ใน catch = พิกเซล) และ ?ui= / ?art=classic ยังมีผล
const UI_THEME_SCRIPT = `(function(){var u=null,a=null,s=null;
try{var q=new URLSearchParams(location.search);u=q.get('ui');a=q.get('art');}catch(e){}
try{s=window.localStorage;}catch(e){}
function g(k){try{return s?s.getItem(k):null;}catch(e){return null;}}
if(u==='pixel'||u==='classic'){try{if(s)s.setItem('ailife.ui',u);}catch(e){}}else u=g('ailife.ui');
if(u!=='pixel'&&u!=='classic'){if(a!=='pixel'&&a!=='classic')a=g('ailife.art');u=a==='classic'?'classic':'pixel';}
if(u==='pixel')document.documentElement.setAttribute('data-ui','pixel');})();`;

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    // suppressHydrationWarning: สคริปต์ธีมด้านล่างเติม data-ui ให้ <html> ก่อน React hydrate
    <html lang="th" className={k2d.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: UI_THEME_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
