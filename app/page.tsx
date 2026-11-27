import GameBootstrap from '@/components/game/GameBootstrap';
import CategoryBar from '@/components/hud/CategoryBar';
import HudDrawer from '@/components/hud/HudDrawer';
import MapControls from '@/components/hud/MapControls';
import RightColumn from '@/components/hud/RightColumn';
import TopBar from '@/components/hud/TopBar';
import { act } from '@/components/hud/act';
import ClaimKingdomModal from '@/components/modals/ClaimKingdomModal';
import GenericModal from '@/components/modals/GenericModal';
import NewWorldModal from '@/components/modals/NewWorldModal';
import SettingsModal from '@/components/modals/SettingsModal';
import Icon from '@/components/ui/Icon';

// หน้าเกม (UI แบบ A — เมนูหมวดด้านล่าง): canvas + HUD (#uiLayer) + ลิ้นชัก/หน้าต่าง + toast
// ซ้ายบน เวลา | บน แถบทรัพยากร | ขวา คอลัมน์เมืองของฉัน | กลางล่าง แถบหมวด → ลิ้นชัก | ขวาล่าง กล้อง
// engine ผูกกับ id/class ใน DOM นี้ (game/ui/*, game/engine/*)
export default function Page() {
  return (
    <>
      <canvas id="gameCanvas" />

      <div id="uiLayer" className="hud-a">
        <div className="hud-top">
        <TopBar />
        {/* ใต้แถบบน: แถบสถานะออนไลน์ + "กำลังดูเมืองคู่แข่ง" (ชิปผู้ใช้/เข้าสู่ระบบอยู่ในเมนู — HudDrawer.tsx) */}
        <div className="session-bar">
          <div className="notice-stack">
            {/* ออนไลน์: มีผู้ชนะ → นับถอยหลังจบซีซั่น (game/ui/season.js, ENGINE.md §21) */}
            <div id="seasonBanner" className="season-banner" role="status" aria-live="polite" hidden></div>
            <div id="netBanner" className="net-banner" role="status" aria-live="polite" hidden></div>
            {/* ดูเมืองคู่แข่ง = อ่านอย่างเดียว (game/ui/hud.js renderViewBanner, ENGINE.md §19) */}
            <div id="viewBanner" className="view-banner" role="status" aria-live="polite" hidden>
              <span className="view-banner-text">
                <span aria-hidden="true">👁️</span> กำลังดู <span className="k-dot" aria-hidden="true"></span>
                <strong id="viewBannerName">—</strong> <span className="view-banner-note">เมืองคู่แข่ง • อ่านอย่างเดียว</span>
              </span>
              <button type="button" className="btn btn-sm btn-primary" {...act('returnToMyKingdom')} title="กลับไปดูเมืองของคุณ (สั่งงานได้)">
                👑 กลับ <span id="viewBannerMine">เมืองของฉัน</span>
              </button>
            </div>
          </div>
          {/* จอแคบ: คอลัมน์ขวาซ่อนเป็นค่าเริ่มต้น เปิดด้วยปุ่มนี้ (game/ui/drawer.js toggleRightColumn) */}
          <button type="button" id="btnToggleRightColumn" className="btn btn-sm column-toggle" aria-expanded="false" aria-controls="rightColumn" {...act('toggleRightColumn')}>
            <Icon name="crown" />
            <span>เมืองของฉัน</span>
            {/* game/ui/rightcol.js: เรื่องที่ต้องตัดสินใจ + คำแนะนำ */}
            <span id="rightColumnBadge" className="cat-badge" hidden>0</span>
          </button>
        </div>
        </div>
        <RightColumn />
        {/* การ์ดข้อมูลสิ่งที่คลิก (ชาวเมือง/อาคาร) — game/ui/inspect.js | ซ่อนเมื่อยังไม่เลือก/ระหว่างโหมดวางอาคาร */}
        <section id="inspectCard" className="panel inspect-card" aria-label="ข้อมูลสิ่งที่เลือก" aria-live="polite" hidden>
          <div id="inspectBody" className="inspect-body"></div>
        </section>
        <MapControls />
        <CategoryBar />
      </div>

      <button id="btnShowUiFloating" className="floating-restore-btn hidden" title="แสดงแผงทั้งหมดอีกครั้ง">
        <Icon name="eye" />
        แสดงแผง
      </button>

      <HudDrawer />
      <SettingsModal />
      <NewWorldModal />
      <ClaimKingdomModal />
      <GenericModal />

      <div id="toastContainer" />

      <GameBootstrap />
    </>
  );
}
