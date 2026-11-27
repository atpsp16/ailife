'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';
import { signUp, useSession } from '@/lib/auth-client';
import AuthField from './AuthField';
import SignedInNotice from './SignedInNotice';
import {
  authErrorMessage, isDuplicateEmail, NAME_MAX, NETWORK_ERROR, PASSWORD_MAX, PASSWORD_MIN,
  validateEmail, validateName, validateNewPassword,
} from './errors';

type FieldErrors = { name?: string | null; email?: string | null; password?: string | null };

export default function RegisterForm() {
  const { data: session } = useSession();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<{ text: string; duplicate: boolean } | null>(null);
  const [loading, setLoading] = useState(false);

  if (session?.user) return <SignedInNotice name={session.user.name} email={session.user.email} />;

  const nameLen = [...name.trim()].length;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const errs: FieldErrors = { name: validateName(name), email: validateEmail(email), password: validateNewPassword(password) };
    setFieldErrors(errs);
    setFormError(null);
    if (errs.name || errs.email || errs.password) return;

    setLoading(true);
    try {
      const { error } = await signUp.email({ name: name.trim(), email: email.trim(), password });
      if (error) {
        setFormError({ text: authErrorMessage(error), duplicate: isDuplicateEmail(error) });
        setLoading(false);
        return;
      }
      // สมัครแล้ว Better Auth เข้าสู่ระบบให้อัตโนมัติ → โหลดหน้าเกมใหม่ทั้งหน้า (เหตุผลเดียวกับ LoginForm)
      window.location.replace('/');
    } catch {
      setFormError({ text: NETWORK_ERROR, duplicate: false });
      setLoading(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={handleSubmit} noValidate aria-busy={loading}>
      {formError ? (
        <div className="auth-alert" role="alert">
          <Icon name="alert" />
          <span>
            {formError.text}
            {formError.duplicate ? (
              <>
                {' '}
                <Link href="/login">ไปหน้าเข้าสู่ระบบ</Link>
              </>
            ) : null}
          </span>
        </div>
      ) : null}
      <AuthField
        label="ชื่อที่แสดง"
        icon="user"
        name="name"
        autoComplete="nickname"
        placeholder="ชื่อที่ผู้เล่นคนอื่นจะเห็น"
        maxLength={NAME_MAX}
        value={name}
        onChange={(e) => { setName(e.target.value); setFieldErrors((f) => ({ ...f, name: null })); }}
        error={fieldErrors.name}
        hint={`${nameLen}/${NAME_MAX} ตัวอักษร`}
        disabled={loading}
        autoFocus
        required
      />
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
        required
      />
      <AuthField
        label="รหัสผ่าน"
        icon="lock"
        password
        name="password"
        autoComplete="new-password"
        placeholder={`อย่างน้อย ${PASSWORD_MIN} ตัวอักษร`}
        maxLength={PASSWORD_MAX}
        value={password}
        onChange={(e) => { setPassword(e.target.value); setFieldErrors((f) => ({ ...f, password: null })); }}
        error={fieldErrors.password}
        hint={`อย่างน้อย ${PASSWORD_MIN} ตัวอักษร`}
        disabled={loading}
        required
      />
      <button type="submit" className="btn btn-primary btn-block auth-submit" disabled={loading}>
        {loading ? <span className="spinner" aria-hidden="true" /> : <Icon name="user" />}
        {loading ? 'กำลังสร้างบัญชี…' : 'สมัครสมาชิก'}
      </button>
    </form>
  );
}
