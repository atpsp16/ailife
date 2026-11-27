// Better Auth ฝั่ง server (อ่าน BETTER_AUTH_SECRET / BETTER_AUTH_URL จาก env อัตโนมัติ)
import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db, schema } from "@/lib/db/client";
import { devOrigins } from "@/lib/origins";

/** origin ที่ยอมให้ส่งฟอร์มล็อกอิน: BETTER_AUTH_TRUSTED_ORIGINS (คั่นด้วย ,) หรือค่าตั้งต้นของเครื่องพัฒนา */
function trustedOrigins(): string[] {
  const fromEnv = process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean);
  return fromEnv?.length ? fromEnv : devOrigins();
}

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
  },
  trustedOrigins: trustedOrigins(),
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
