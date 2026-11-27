// Better Auth ฝั่งเบราว์เซอร์ (ใช้ใน client component: หน้า สมัคร/ล็อกอิน/ออกจากระบบ)
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();
export const { signIn, signUp, signOut, useSession } = authClient;
