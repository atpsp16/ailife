import CollapsiblePanel from './CollapsiblePanel';
import { act } from './act';

// คอลัมน์ขวา (UI แบบ A): การ์ดเมืองของฉัน + มินิแมพ → เป้าหมาย → ที่ปรึกษาแนะนำ → ต้องตัดสินใจ (พับได้ทีละการ์ด)
// data-map-inset="right" = กล้องวางเมืองกลางพื้นที่ที่เหลือ (game/world/IsometricWorld.js hudInsets)
// game/ui/hud.js วาดการ์ดเมือง | game/ui/rightcol.js วาดเป้าหมาย/ที่ปรึกษา/ต้องตัดสินใจ (ซ่อนการ์ดที่ไม่มีอะไรแสดง)
// จอแคบ (≤900px) คอลัมน์เป็น sheet เปิดด้วยปุ่ม #btnToggleRightColumn (game/ui/drawer.js)
export default function RightColumn() {
  return (
    <aside id="rightColumn" className="right-column" data-map-inset="right" aria-label="เมืองของคุณและสิ่งที่ต้องทำ">
      {/* จอแคบ: ขีดจับ — ปัดลงเพื่อปิด sheet (game/ui/events.js bindSwipeClose) หรือแตะเพื่อปิด */}
      <button type="button" className="sheet-handle" {...act('toggleRightColumn')} aria-label="ปิดแผงเมืองของฉัน" title="ปัดลงหรือแตะเพื่อปิด"></button>
      <section className="panel hud-card kingdom-card" aria-label="เมืองของคุณ">
        <div className="kingdom-card-top">
          <canvas id="minimapCanvas" width={160} height={90} aria-label="แผนที่ย่อ: คลิกหรือลากเพื่อย้ายกล้อง" title="คลิกหรือลากเพื่อย้ายกล้อง" />
          {/* game/ui/hud.js renderKingdomCard: ชื่อ 👑 ระบอบ โหมด AI ดินแดน ความไม่สงบ คริสตัล */}
          <div id="kingdomCardInfo" className="kingdom-card-info">
            <strong className="kingdom-card-name">กำลังโหลด…</strong>
          </div>
        </div>
        {/* ดูเมืองอื่น = อ่านอย่างเดียว (ENGINE.md §19) */}
        <div id="kingdomCardRivals" className="rival-row" role="group" aria-label="ดูเมืองอื่น (อ่านอย่างเดียว)"></div>
      </section>

      {/* ประกาศผู้ชนะ (§21 ④) — game/ui/rightcol.js renderVictory, ซ่อนจนกว่าจะมีผู้ชนะ */}
      <div id="victorySlot" className="victory-slot" role="status" hidden></div>

      {/* ภารกิจ (questView ของผู้ช่วย2) */}
      <CollapsiblePanel
        id="questPanel"
        className="hud-card quest-card"
        icon="target"
        label="เป้าหมาย"
        title={<span id="questPanelTitle">เป้าหมาย</span>}
      >
        <div id="questBody" className="quest-body"></div>
      </CollapsiblePanel>

      {/* คำแนะนำของที่ปรึกษา (ai.memory.advice + คำสั่ง respondAdvice ของผู้ช้วย6) */}
      <CollapsiblePanel
        id="advicePanel"
        className="hud-card advice-card"
        icon="sparkles"
        label="ที่ปรึกษาแนะนำ"
        title={
          <span>
            ที่ปรึกษาแนะนำ <small className="panel-sub">AI เสนอ คุณเลือก</small>
          </span>
        }
      >
        <div id="adviceList" className="advice-list"></div>
      </CollapsiblePanel>

      {/* getAlerts (game/ui/alerts.js) — ซ่อนเมื่อไม่มีเรื่อง */}
      <CollapsiblePanel
        id="alertsPanel"
        className="hud-card alerts-card"
        icon="alert"
        label="ต้องตัดสินใจ"
        title={
          <span>
            ต้องตัดสินใจ <span id="alertsCount" className="pill pill-warn">0</span>
          </span>
        }
      >
        <ul id="alertsList" className="alert-list"></ul>
      </CollapsiblePanel>
    </aside>
  );
}
