import type { ReactNode } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';

type AuthCardProps = {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
};

// การ์ดกระจกกลางจอของหน้า สมัคร/เข้าสู่ระบบ
export default function AuthCard({ title, subtitle, children, footer }: AuthCardProps) {
  return (
    <section className="auth-card" aria-labelledby="authTitle">
      <div className="auth-brand">
        <span className="auth-logo" aria-hidden="true">
          <Icon name="castle" />
        </span>
        <span className="auth-brand-name">AI Colony</span>
        <span className="pill pill-gold">โลกถาวร 24 ชม.</span>
      </div>
      <header className="auth-head">
        <h1 id="authTitle">{title}</h1>
        <p>{subtitle}</p>
      </header>
      {children}
      <footer className="auth-foot">
        <p>{footer}</p>
        <Link href="/" className="auth-offline">
          เล่นคนเดียวโดยไม่ต้องเข้าสู่ระบบ
        </Link>
      </footer>
    </section>
  );
}
