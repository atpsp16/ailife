import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// เทสต์ของแกนเกม (core/sim/ai/commands) รันใน Node ล้วน ไม่ต้องมีเบราว์เซอร์
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'node',
  },
});
