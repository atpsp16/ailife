import Icon from '@/components/ui/Icon';
import ModalFrame from './ModalFrame';

// หน้าโลกใหม่ (โหมดคนเดียว) — game/ui/settings.js (openNewWorldModal) เติมโหมด AI + แถวรายเมือง (เลือกเมืองของคุณได้ 1 เมือง)
// และจำค่าที่พิมพ์ไว้ตอนเปลี่ยนจำนวนเมือง
export default function NewWorldModal() {
  return (
    <ModalFrame
      id="newGameModal"
      wide
      icon="globe"
      title="เริ่มโลกใหม่"
      subtitle="เลือกเมืองของคุณ โหมด AI จำนวนอาณาจักร ขนาดแผนที่ ชื่อ และระบอบการปกครอง"
      footer={
        <button className="btn btn-primary" id="btnConfirmNewGame">
          <Icon name="plusCircle" />
          สร้างโลกใหม่ทันที
        </button>
      }
    >
      <section className="modal-section">
        <h4 className="section-title">
          <Icon name="flag" />
          รูปแบบโลก
        </h4>
        <div className="form-grid">
          <label className="field">
            <span className="field-label">จำนวนอาณาจักรในโลก</span>
            <select id="newKingdomCountSelect" defaultValue="3">
              <option value="2">2 อาณาจักร (ดวลเดือด)</option>
              <option value="3">3 อาณาจักร (สมดุล)</option>
              <option value="4">4 อาณาจักร (สี่ทิศ)</option>
              <option value="5">5 อาณาจักร (มหาสงคราม 5 อาณาจักร)</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">ขนาดแผนที่</span>
            <select id="newMapSizeSelect" defaultValue="48">
              <option value="28">เล็ก (28 × 28 ช่อง)</option>
              <option value="40">กลาง (40 × 40 ช่อง)</option>
              <option value="48">ใหญ่ (48 × 48 ช่อง)</option>
              <option value="64">มหึมา (64 × 64 ช่อง)</option>
            </select>
          </label>
          <label className="field">
            <span className="field-label">ทรัพยากรเริ่มต้น</span>
            <select id="startDifficulty">
              <option value="normal">มาตรฐาน (อาหาร 40, ไม้ 45, หิน 25, ทอง 30)</option>
              <option value="rich">อุดมสมบูรณ์ (อาหาร 80, ไม้ 80, หิน 40, ทอง 45)</option>
              <option value="hard">เอาชีวิตรอด (อาหาร 15, ไม้ 10, หิน 0, ทอง 0)</option>
            </select>
          </label>
          {/* §21: gameState.aiDifficulty — ความเก่งของเมืองคู่แข่ง (ไม่ใช่ที่ปรึกษาของคุณ) | game/ui/settings.js createNewWorld */}
          <label className="field">
            <span className="field-label">ระดับความยาก (ความเก่งของคู่แข่ง)</span>
            <select id="aiDifficultySelect" defaultValue="normal">
              <option value="easy">ง่าย — คู่แข่งพัฒนาช้า ไม่ค่อยรุกราน</option>
              <option value="normal">ปกติ — เล่นดีชนะได้ราววันที่ 60–90</option>
              <option value="hard">ยาก — คู่แข่งเก่ง รวมหัวสกัดเร็ว</option>
            </select>
          </label>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="newSeedInput">รหัสแผนที่ (seed)</label>
          <div className="input-row">
            <input type="text" id="newSeedInput" placeholder="เว้นว่างเพื่อสุ่มอัตโนมัติ" spellCheck={false} maxLength={32} />
            <button type="button" id="btnRandomSeed" className="btn">
              <Icon name="dice" />
              สุ่มรหัส
            </button>
          </div>
        </div>
      </section>

      <section className="modal-section">
        <h4 className="section-title">
          <Icon name="crown" />
          เมืองของคุณและคู่แข่ง
        </h4>
        <div id="newWorldKingdomsSetup" className="stack"></div>
      </section>
    </ModalFrame>
  );
}
