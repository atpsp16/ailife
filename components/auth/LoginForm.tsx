'use client';

import { useState, type FormEvent } from 'react';
import Icon from '@/components/ui/Icon';
import { signIn, useSession } from '@/lib/auth-client';
import AuthField from './AuthField';
import SignedInNotice from './SignedInNotice';
import { authErrorMessage, NETWORK_ERROR, validateEmail } from './errors';

export default function LoginForm() {
  const { data: session } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{ email?: string | null; password?: string | null }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (session?.user) return <SignedInNotice name={session.user.name} email={session.user.email} />;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errs = { email: validateEmail(email), password: password ? null : 'กรุณากรอกรหัสผ่าน' };
    setFieldErrors(errs);
    setFormError(null);
    if (errs.email || errs.password) return;

    setLoading(true);
    try {
      const { error } = await signIn.email({ email: email.trim(), password });
      if (error) {
        setFormError(authErrorMessage(error));
        setLoading(false);
        return;
      }
      // โหลดหน้าเกมใหม่ทั้งหน้า (ไม่ใช่ router.push): เอนจิ้นสร้างโลกครั้งเดียวต่อการโหลดหน้า
      // จึงต้องเริ่มใหม่ให้เกมบูตพร้อม session และเลือกโหมดออนไลน์ได้ | replace = กด back ไม่กลับมาหน้าฟอร์ม
      window.location.replace('/');
    } catch {
      setFormError(NETWORK_ERROR);
      setLoading(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate aria-busy={loading}>
      {formError ? (
        <div className="auth-alert" role="alert">
          <Icon name="alert" />
          <span>{formError}</span>
        </div>
      ) : null}
      <AuthField
        label="อีเมล"
        icon="mail"
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        placeholder="name@example.com"
        value={email}
        onChange={(e) => { setEmail(e.target.value); setFieldErrors((f) => ({ ...f, email: null })); }}
        error={fieldErrors.email}
        disabled={loading}
        autoFocus
        required
      />
      <AuthField
        label="รหัสผ่าน"
        icon="lock"
        password
        name="password"
        autoComplete="current-password"
        placeholder="รหัสผ่านของคุณ"
        value={password}
        onChange={(e) => { setPassword(e.target.value); setFieldErrors((f) => ({ ...f, password: null })); }}
        error={fieldErrors.password}
        disabled={loading}
        required
      />
      <button type="submit" className="btn btn-primary btn-block auth-submit" disabled={loading}>
        {loading ? <span className="spinner" aria-hidden="true" /> : <Icon name="logIn" />}
        {loading ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
      </button>
    </form>
  );
}
