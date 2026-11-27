import type { Metadata } from 'next';
import Link from 'next/link';
import AuthCard from '@/components/auth/AuthCard';
import RegisterForm from '@/components/auth/RegisterForm';

export const metadata: Metadata = {
  title: 'สมัครสมาชิก • AI Colony',
  description: 'สร้างบัญชีเพื่อครอบครองอาณาจักรในโลกถาวรของ AI Colony',
};

export default function RegisterPage() {
  return (
    <AuthCard
      title="สมัครสมาชิก"
      subtitle="สร้างบัญชีเพื่อครอบครองอาณาจักรของคุณเองในโลกถาวร"
      footer={
        <>
          มีบัญชีอยู่แล้ว? <Link href="/login">เข้าสู่ระบบ</Link>
        </>
      }
    >
      <RegisterForm />
    </AuthCard>
  );
}
