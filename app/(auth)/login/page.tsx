import type { Metadata } from 'next';
import Link from 'next/link';
import AuthCard from '@/components/auth/AuthCard';
import LoginForm from '@/components/auth/LoginForm';

export const metadata: Metadata = {
  title: 'เข้าสู่ระบบ • AI Colony',
  description: 'เข้าสู่ระบบเพื่อเล่น AI Colony ในโลกถาวรร่วมกับผู้เล่นคนอื่น',
};

export default function LoginPage() {
  return (
    <AuthCard
      title="เข้าสู่ระบบ"
      subtitle="กลับไปดูแลอาณาจักรของคุณในโลกที่เดินต่อเนื่องตลอด 24 ชั่วโมง"
      footer={
        <>
          ยังไม่มีบัญชี? <Link href="/register">สมัครสมาชิก</Link>
        </>
      }
    >
      <LoginForm />
    </AuthCard>
  );
}
