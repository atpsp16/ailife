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

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="th" className={k2d.variable}>
      <body>{children}</body>
    </html>
  );
}
