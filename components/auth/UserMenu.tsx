'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/ui/Icon';
import { signOut, useSession } from '@/lib/auth-client';

// ชิปผู้ใช้ในหน้าเกม (อ่าน session ฝั่ง client หน้าเกมจึงยัง prerender เป็น static ได้)
// ยังไม่ล็อกอิน → ปุ่ม "เข้าสู่ระบบ" | ล็อกอินแล้ว → ชื่อ + เมนู "ออกจากระบบ"
// เวอร์ชันไฟล์นิ่ง (GitHub Pages) ไม่มี /api/auth และหน้า /login → ไม่แสดงชิปเลย (ไม่เรียก session)
export default function UserMenu() {
  if (process.env.NEXT_PUBLIC_STATIC_EXPORT === '1') return null;
  return <SessionUserMenu />;
}

function SessionUserMenu() {
  const { data: session, isPending } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const modeRef = useRef<HTMLButtonElement>(null);
  // โหมดออนไลน์อ่านจาก URL ตอนเปิดเมนู (ไม่ใช้ useSearchParams เพื่อให้หน้าเกมไม่ต้องห่อ Suspense)
  const [online, setOnline] = useState(false);

  // ปิดเมื่อคลิกนอกเมนู หรือกด Esc (แล้วคืน focus ให้ชิป)
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        chipRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    modeRef.current?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (isPending) {
    return (
      <div className="user-menu">
        <span className="user-chip is-loading" aria-label="กำลังตรวจสอบการเข้าสู่ระบบ" role="status" />
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="user-menu">
        <Link href="/login" className="btn btn-sm user-login-btn" title="เข้าสู่ระบบเพื่อเล่นออนไลน์ในโลกถาวร">
          <Icon name="logIn" />
          เข้าสู่ระบบ
        </Link>
      </div>
    );
  }

  const { name, email } = session.user;

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOut();
    } finally {
      // โหลดหน้าเกมใหม่ให้ตัดการเชื่อมต่อออนไลน์และบูตเป็นโหมดคนเดียว (เอนจิ้นสร้างโลกครั้งเดียวต่อการโหลดหน้า)
      window.location.reload();
    }
  }

  return (
    <div className="user-menu" ref={rootRef}>
      <button
        ref={chipRef}
        type="button"
        className="user-chip"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="userMenuDropdown"
        onClick={() => {
          setOnline(new URLSearchParams(window.location.search).get('mode') === 'online');
          setOpen((v) => !v);
        }}
        title={`${name} (${email})`}
      >
        <span className="user-avatar" aria-hidden="true">{[...name.trim()][0] ?? '?'}</span>
        <span className="user-name">{name}</span>
        <Icon name="chevronDown" className="user-caret" />
      </button>
      {open ? (
        <div className="user-dropdown" id="userMenuDropdown" role="menu" aria-label="เมนูผู้ใช้">
          <div className="user-dropdown-head">
            <strong>{name}</strong>
            <span>{email}</span>
          </div>
          {/* สลับโหมด: ต้องโหลดหน้าใหม่ทั้งหน้า (ไม่ใช่ <Link>) เพราะเอนจิ้นเลือกโหมดครั้งเดียวตอนบูต
              (game/index.js อ่าน ?mode=online) การนำทางฝั่ง client ไปหน้าเดิมจะไม่บูตเกมใหม่ */}
          <button
            ref={modeRef}
            type="button"
            role="menuitem"
            className="user-menu-item is-neutral"
            onClick={() => window.location.replace(online ? '/' : '/?mode=online')}
          >
            <Icon name={online ? 'home' : 'globe'} />
            {online ? 'กลับไปเล่นคนเดียว' : 'เข้าโลกออนไลน์ 24 ชม.'}
          </button>
          <button type="button" role="menuitem" className="user-menu-item" onClick={handleSignOut} disabled={busy}>
            {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="logOut" />}
            {busy ? 'กำลังออกจากระบบ…' : 'ออกจากระบบ'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
