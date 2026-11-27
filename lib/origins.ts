// origin ของหน้าเว็บบนเครื่องพัฒนา: เว็บหลัก :3000, dev server ของทีม :3101 และ :3200 ทั้ง 127.0.0.1 และ localhost
// (ตอนขึ้นใช้งานจริงให้ตั้ง BETTER_AUTH_TRUSTED_ORIGINS / GAME_ALLOWED_ORIGINS เป็นโดเมนจริงแทน)
export const DEV_PORTS = [3000, 3101, 3200];

export function devOrigins(): string[] {
  return DEV_PORTS.flatMap((port) => [`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
}
