import type { ReactNode } from 'react';

// พื้นหลังของหน้า สมัคร/เข้าสู่ระบบ (html/body มาจาก app/layout.tsx; body ล็อก scroll ไว้สำหรับเกม จึงให้ main เลื่อนเอง)
export default function AuthLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <main className="auth-screen">{children}</main>;
}
