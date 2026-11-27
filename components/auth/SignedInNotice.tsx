'use client';

import { useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';
import { signOut } from '@/lib/auth-client';

type SignedInNoticeProps = { name: string; email: string };

// เปิดหน้า สมัคร/เข้าสู่ระบบ ทั้งที่ล็อกอินอยู่แล้ว: บอกว่าเป็นใคร + ไปเล่นต่อ หรือออกจากระบบเพื่อใช้บัญชีอื่น
export default function SignedInNotice({ name, email }: SignedInNoticeProps) {
  const [busy, setBusy] = useState(false);

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut();
    } finally {
      window.location.reload();
    }
  }

  return (
    <div className="auth-signed-in">
      <div className="auth-whoami">
        <span className="user-avatar is-lg" aria-hidden="true">{[...name.trim()][0] ?? '?'}</span>
        <span className="auth-whoami-text">
          <strong>{name}</strong>
          <span>{email}</span>
        </span>
      </div>
      <p className="auth-note">คุณเข้าสู่ระบบอยู่แล้ว</p>
      <div className="auth-actions">
        <Link href="/" className="btn btn-primary btn-block">
          <Icon name="castle" />
          ไปที่เกม
        </Link>
        <button type="button" className="btn btn-block" onClick={handleSignOut} disabled={busy} aria-busy={busy}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="logOut" />}
          {busy ? 'กำลังออกจากระบบ…' : 'ออกจากระบบเพื่อใช้บัญชีอื่น'}
        </button>
      </div>
    </div>
  );
}
