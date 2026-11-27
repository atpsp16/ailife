import Icon from '@/components/ui/Icon';
import { act } from '@/components/hud/act';
import ModalFrame from './ModalFrame';

// หน้าตั้งค่า (§19 "1 ผู้เล่น = 1 เมือง") — game/ui/settings.js (openSettingsModal) เติมเนื้อหาเอง
// อาณาจักรของคุณ: ชื่อ ระบอบ โหมด AI คืนสิทธิ์ | คู่แข่ง: อ่านอย่างเดียว | ขั้นสูง: ความถี่การคิด (คนเดียว) | ออนไลน์: AI ดูแลตอนออฟไลน์
export default function SettingsModal() {
  return (
    <ModalFrame
      id="settingsModal"
      wide
      icon="sliders"
      title="ตั้งค่าเมืองของคุณ"
      subtitle="ตั้งชื่อ เลือกระบอบการปกครอง และเลือกว่าจะให้ AI ช่วยแค่ไหน"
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
          อาณาจักรของคุณ
        </h4>
        <div id="perKingdomSettingsContainer" className="stack"></div>
      </section>

      <section className="modal-section">
        <h4 className="section-title">
          <Icon name="users" />
          คู่แข่ง (AI เล่นเอง — ดูได้อย่างเดียว)
        </h4>
        <div id="rivalSettingsContainer" className="rival-settings"></div>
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
        {/* ซีซั่น (§21): ป้าย "ซีซั่น N" + ปุ่มผลซีซั่นก่อน (worldInfo.lastSeason) — game/ui/settings.js เติม/ซ่อน, game/ui/season.js เปิดหน้าต่างผล */}
        <div className="cluster season-row">
          <span id="worldSeasonLabel" className="hint" hidden></span>
          <button type="button" id="btnLastSeason" className="btn btn-sm" {...act('showLastSeason')} hidden>
            🏆 ผลซีซั่นก่อน
          </button>
        </div>
      </section>

      <details className="modal-section settings-advanced">
        <summary className="section-title">
          <Icon name="clock" />
          ขั้นสูง
        </summary>
        {/* เล่นคนเดียวเท่านั้น (ออนไลน์เวลาเป็นของ server) — game/ui/events.js + autopause.js มีผลทันที */}
        <label className="switch-field local-only" htmlFor="autoPauseToggle">
          <input type="checkbox" className="switch" id="autoPauseToggle" defaultChecked />
          <span className="switch-text">
            <span className="field-label">หยุดเวลาอัตโนมัติขณะเปิดเมนู/หน้าต่าง</span>
            <span className="hint">อ่านและตัดสินใจได้โดยเมืองไม่เดินต่อ ปิดเมนูแล้วเวลาเดินต่อเอง (มีผลทันที ไม่ต้องกดบันทึก)</span>
          </span>
        </label>
        <label className="field">
          <span className="field-label">ความถี่การคิดอัตโนมัติของ AI</span>
          <select id="aiIntervalSelect" defaultValue="0.5">
            <option value="0.5">ทุก 12 ชั่วโมงในเกม</option>
          </select>
          <span id="aiIntervalHint" className="hint">ความถี่ที่ AI ของทุกอาณาจักรคิดและตัดสินใจเอง</span>
        </label>
      </details>
    </ModalFrame>
  );
}
