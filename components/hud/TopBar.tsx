import Icon from '@/components/ui/Icon';

// แถบบน (UI แบบ A): ซ้าย = เวลา + ความเร็ว | ต่อกัน = แถบทรัพยากรของเมืองผู้เล่น (+/−ต่อวัน) คน/เตียง ความสุข
// element ที่มี id ซึ่ง engine เขียน textContent มีแค่ข้อความ — ไอคอน/หน่วยอยู่นอก element เสมอ
// class "top-bar" = พื้นที่ที่กล้องเว้นไว้ด้านบน (game/world/IsometricWorld.js hudInsets)

const RESOURCES = [
  { icon: '🌾', label: 'อาหาร', key: 'Food', init: '40' },
  { icon: '🪵', label: 'ไม้', key: 'Wood', init: '45' },
  { icon: '🪨', label: 'หิน', key: 'Stone', init: '25' },
  { icon: '🪙', label: 'ทอง', key: 'Gold', init: '30' },
  { icon: '🌿', label: 'สมุนไพร', key: 'Herbs', init: '5' },
] as const;

export default function TopBar() {
  return (
    <header className="top-bar">
      <section className="panel time-card" aria-label="เวลาในเกม">
        <div className="time-main">
          <span id="clockText" className="clock">06:30</span>
          <div className="time-meta">
            <span className="time-day">
              วันที่ <strong id="topDay">1</strong> • <span id="seasonDisplay">🌸 ฤดูใบไม้ผลิ</span>
            </span>
            <div className="time-pills">
              <span id="dayPhaseBadge" className="pill pill-gold">🌅 เช้า</span>
              <span id="speedLabel" className="pill pill-muted" title="ความเร็วปัจจุบัน">1x</span>
            </div>
          </div>
        </div>
        {/* ออนไลน์: server เป็นเจ้าของเวลา เฉพาะ admin ของโลกเห็นปุ่มความเร็ว (.admin-or-local) */}
        <div className="segmented speed-buttons admin-or-local" role="group" aria-label="ความเร็วเกม">
          <button id="btnPause" className="speed-btn" title="หยุดชั่วคราว" aria-label="หยุดชั่วคราว">
            <Icon name="pause" />
          </button>
          <button id="btn1x" className="speed-btn active" data-speed="1" title="ความเร็วปกติ">1x</button>
          <button id="btn2x" className="speed-btn" data-speed="2" title="เร็ว 2 เท่า">2x</button>
          <button id="btn4x" className="speed-btn" data-speed="4" title="เร็ว 4 เท่า">4x</button>
        </div>
      </section>

      {/* = เมืองของผู้เล่นเสมอ แม้กำลังดูเมืองอื่น (hud.js updateUI) | ชี้/แตะชิปดูที่มา (title) */}
      <section className="panel resource-bar" aria-label="ทรัพยากรของเมืองคุณ">
        {RESOURCES.map((r) => (
          <span className="res-chip2" key={r.key} id={`chip${r.key}`} title={r.label} tabIndex={0}>
            <span className="res-chip2-icon" aria-hidden="true">{r.icon}</span>
            <span className="visually-hidden">{r.label}</span>
            <span className="res-chip2-tx">
              <strong id={`top${r.key}`}>{r.init}</strong>
              <small id={`topRate${r.key}`} className="rate neu">±0/วัน</small>
            </span>
          </span>
        ))}
        <span className="res-divider" aria-hidden="true"></span>
        <span className="res-chip2" id="chipPop" title="ประชากร / เตียง" tabIndex={0}>
          <span className="res-chip2-icon" aria-hidden="true">👥</span>
          <span className="res-chip2-tx">
            <strong id="topPopBeds">5/8</strong>
            <small>คน/เตียง</small>
          </span>
        </span>
        <span className="res-chip2" id="chipHappy" title="ความสุข" tabIndex={0}>
          <span className="res-chip2-icon" aria-hidden="true">😊</span>
          <span className="res-chip2-tx">
            <strong id="topHappiness">65</strong>
            <small>ความสุข</small>
          </span>
        </span>
        {/* แสดงเมื่อมีปัญหาเท่านั้น (hud.js) */}
        <span className="res-chip2 is-warn" id="chipSick" title="ผู้ป่วย — จ่ายยาได้ที่หมวดประชาชน" hidden>
          <span className="res-chip2-icon" aria-hidden="true">🤒</span>
          <span className="res-chip2-tx">
            <strong id="topSickCount">0</strong>
            <small>ป่วย</small>
          </span>
        </span>
        <span id="govWagePill" className="pill pill-danger" hidden>
          💰 ค้างค่าจ้าง <span id="govWageDays">1</span> วัน
        </span>
      </section>
    </header>
  );
}
