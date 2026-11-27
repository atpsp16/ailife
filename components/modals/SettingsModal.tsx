import Icon from '@/components/ui/Icon';
import ModalFrame from './ModalFrame';

// หน้าตั้งค่า — game/ui/settings.js (openSettingsModal) เติมการ์ดรายเมืองและตัวเลือกความถี่เอง
// ต่อเมือง: ชื่อ, บุคลิก, เปิด/ปิด AI (คนเดียว), คืนสิทธิ์นโยบาย | ส่วนกลาง: ความถี่การคิด (คนเดียว) | ออนไลน์: AI ดูแลตอนออฟไลน์
export default function SettingsModal() {
  return (
    <ModalFrame
      id="settingsModal"
      wide
      icon="sliders"
      title="ตั้งค่าอาณาจักรและสมอง AI"
      subtitle="ตั้งชื่ออาณาจักร เลือกระบอบการปกครอง และกำหนดว่าจะให้ AI บริหารอาณาจักรไหน"
      footer={
        <button className="btn btn-primary" id="btnSaveSettings">
          <Icon name="check" />
          บันทึกการตั้งค่า
        </button>
      }
    >
      <section className="modal-section">
        <h4 className="section-title">
          <Icon name="crown" />
          อาณาจักร
        </h4>
        <div id="perKingdomSettingsContainer" className="stack"></div>
      </section>

      <section className="modal-section">
        <h4 className="section-title">
          <Icon name="clock" />
          จังหวะการคิดของ AI
        </h4>
        <label className="field">
          <span className="field-label">ความถี่การคิดอัตโนมัติ</span>
          <select id="aiIntervalSelect" defaultValue="0.5">
            <option value="0.5">ทุก 12 ชั่วโมงในเกม</option>
          </select>
          <span id="aiIntervalHint" className="hint">ความถี่ที่ AI ของทุกอาณาจักรคิดและตัดสินใจเอง</span>
        </label>
      </section>

      {/* แสดงเฉพาะโหมดออนไลน์ (settings.js ตั้ง hidden) */}
      <section id="onlineSettingsSection" className="modal-section" hidden>
        <h4 className="section-title">
          <Icon name="globe" />
          โลกออนไลน์
        </h4>
        <label className="switch-field" htmlFor="aiWhenOfflineToggle">
          <input type="checkbox" className="switch" id="aiWhenOfflineToggle" />
          <span className="switch-text">
            <span className="field-label">ให้ AI ดูแลเมืองตอนคุณออฟไลน์</span>
            <span className="hint">เปิดไว้ เมืองจะยังสร้าง ค้าขาย และตอบข้อเสนอเองระหว่างที่คุณไม่อยู่ ปิดไว้ เมืองจะรอคำสั่งจากคุณ</span>
          </span>
        </label>
      </section>
    </ModalFrame>
  );
}
