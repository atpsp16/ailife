// แปลง error จาก Better Auth (signIn.email / signUp.email) เป็นข้อความไทยที่ผู้เล่นอ่านรู้เรื่อง
export type AuthErrorLike = { code?: string; message?: string; status?: number } | null | undefined;

const BY_CODE: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
  USER_ALREADY_EXISTS: 'อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบแทน',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบแทน',
  PASSWORD_TOO_SHORT: 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร',
  PASSWORD_TOO_LONG: 'รหัสผ่านยาวเกินไป (ไม่เกิน 128 ตัวอักษร)',
  INVALID_PASSWORD: 'รหัสผ่านไม่ถูกต้อง',
  INVALID_EMAIL: 'รูปแบบอีเมลไม่ถูกต้อง',
  USER_EMAIL_NOT_FOUND: 'ไม่พบบัญชีที่ใช้อีเมลนี้',
  FAILED_TO_CREATE_USER: 'สร้างบัญชีไม่สำเร็จ กรุณาลองใหม่อีกครั้ง',
  TOO_MANY_REQUESTS: 'ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่',
};

export const NETWORK_ERROR = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบการเชื่อมต่อแล้วลองใหม่';

export function authErrorMessage(error: AuthErrorLike): string {
  if (!error) return 'เกิดข้อผิดพลาด กรุณาลองใหม่';
  if (error.code && BY_CODE[error.code]) return BY_CODE[error.code];
  if (error.status === 429) return BY_CODE.TOO_MANY_REQUESTS;
  if (error.status === 403) return 'คำขอถูกปฏิเสธ: ที่อยู่เว็บนี้ไม่ได้รับอนุญาตให้เข้าสู่ระบบ';
  if (error.status && error.status >= 500) return 'เซิร์ฟเวอร์ขัดข้อง กรุณาลองใหม่ภายหลัง';
  return 'เกิดข้อผิดพลาด กรุณาลองใหม่';
}

/** "ลองเข้าสู่ระบบแทน" ควรมีลิงก์ไปหน้าเข้าสู่ระบบ */
export function isDuplicateEmail(error: AuthErrorLike): boolean {
  return !!error?.code && error.code.startsWith('USER_ALREADY_EXISTS');
}

export const NAME_MAX = 40;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(v: string): string | null {
  if (!v.trim()) return 'กรุณากรอกอีเมล';
  if (!EMAIL_RE.test(v.trim())) return 'รูปแบบอีเมลไม่ถูกต้อง เช่น name@example.com';
  return null;
}

export function validateNewPassword(v: string): string | null {
  if (!v) return 'กรุณาตั้งรหัสผ่าน';
  if (v.length < PASSWORD_MIN) return `รหัสผ่านต้องมีอย่างน้อย ${PASSWORD_MIN} ตัวอักษร (ตอนนี้ ${v.length})`;
  if (v.length > PASSWORD_MAX) return `รหัสผ่านต้องไม่เกิน ${PASSWORD_MAX} ตัวอักษร`;
  return null;
}

export function validateName(v: string): string | null {
  const name = v.trim();
  if (!name) return 'กรุณากรอกชื่อที่แสดง';
  if ([...name].length > NAME_MAX) return `ชื่อที่แสดงต้องไม่เกิน ${NAME_MAX} ตัวอักษร`;
  return null;
}
