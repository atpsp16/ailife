-- โลกที่สร้างก่อนเปลี่ยนค่าเริ่มต้น (timeScale 1 = 24 นาทีจริง/วันเกม) → 3 ตามที่ผู้ใช้เลือก (8 นาที/วัน)
UPDATE "worlds" SET "time_scale" = 3 WHERE "time_scale" = 1;
