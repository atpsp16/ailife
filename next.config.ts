import type { NextConfig } from "next";

// STATIC_EXPORT=1 = เวอร์ชันไฟล์นิ่งสำหรับ GitHub Pages (.github/workflows/pages.yml): เล่นคนเดียวอย่างเดียว
// ไม่มีล็อกอิน/โลกออนไลน์ (ต้องมีเซิร์ฟเวอร์) — workflow ลบ app/api กับหน้า (auth) ออกก่อน build
// NEXT_PUBLIC_BASE_PATH = โฟลเดอร์ที่เว็บอยู่ (เช่น /ailife บน <user>.github.io/ailife) โค้ดเกมใช้เติมหน้า URL ไฟล์ภาพ
const isStaticExport = process.env.STATIC_EXPORT === "1";
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  ...(isStaticExport
    ? {
        // PPR (cacheComponents/partialPrefetching) ใช้กับ output export ไม่ได้ — หน้าเกมเป็นหน้า static อยู่แล้วจึงไม่เสียอะไร
        output: "export",
        basePath,
        trailingSlash: true,
        images: { unoptimized: true },
        env: { NEXT_PUBLIC_STATIC_EXPORT: "1" },
      }
    : {
        cacheComponents: true,
        partialPrefetching: true,
        // กันเว็บอื่นฝังเกมใน iframe แล้วหลอกให้กดปุ่ม (clickjacking) — ไฟล์นิ่งตั้ง header เองไม่ได้
        headers() {
          return [
            {
              source: "/:path*",
              headers: [
                { key: "X-Frame-Options", value: "DENY" },
                { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
                { key: "X-Content-Type-Options", value: "nosniff" },
                { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
