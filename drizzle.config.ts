import { defineConfig } from "drizzle-kit";
import { loadEnvConfig } from "@next/env";

// อ่าน .env.local แบบเดียวกับ Next.js
loadEnvConfig(process.cwd());

export default defineConfig({
  dialect: "postgresql",
  schema: "./lib/db/schema/index.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://ailife:ailife_dev@127.0.0.1:5432/ailife" },
  strict: true,
  verbose: true,
});
