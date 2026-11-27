'use client';

import { useId, useState, type InputHTMLAttributes } from 'react';
import Icon, { type IconName } from '@/components/ui/Icon';

type AuthFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className'> & {
  label: string;
  icon: IconName;
  error?: string | null;
  hint?: string;
  /** ช่องรหัสผ่าน: มีปุ่มแสดง/ซ่อน */
  password?: boolean;
};

// ช่องกรอกของหน้า สมัคร/เข้าสู่ระบบ: ป้าย + ไอคอน + ข้อความช่วย/ข้อผิดพลาด (ผูก aria-describedby ให้ screen reader อ่าน)
export default function AuthField({ label, icon, error, hint, password, type, ...input }: AuthFieldProps) {
  const id = useId();
  const [show, setShow] = useState(false);
  const descId = error || hint ? `${id}-desc` : undefined;

  return (
    <div className={error ? 'auth-field has-error' : 'auth-field'}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="auth-input">
        <Icon name={icon} className="auth-input-icon" />
        <input
          id={id}
          type={password ? (show ? 'text' : 'password') : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={descId}
          {...input}
        />
        {password ? (
          <button
            type="button"
            className="auth-reveal"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
            aria-pressed={show}
            title={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
          >
            <Icon name={show ? 'eyeOff' : 'eye'} />
          </button>
        ) : null}
      </div>
      {error ? (
        <p id={descId} className="auth-field-msg is-error">
          <Icon name="alert" />
          {error}
        </p>
      ) : hint ? (
        <p id={descId} className="auth-field-msg">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
