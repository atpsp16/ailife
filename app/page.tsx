import UserMenu from '@/components/auth/UserMenu';
import GameBootstrap from '@/components/game/GameBootstrap';
import BottomToolbar from '@/components/hud/BottomToolbar';
import LeftSidebar from '@/components/hud/LeftSidebar';
import MapControls from '@/components/hud/MapControls';
import RightSidebar from '@/components/hud/RightSidebar';
import SidebarToggles from '@/components/hud/SidebarToggles';
import TopBar from '@/components/hud/TopBar';
import ClaimKingdomModal from '@/components/modals/ClaimKingdomModal';
import GenericModal from '@/components/modals/GenericModal';
import NewWorldModal from '@/components/modals/NewWorldModal';
import SettingsModal from '@/components/modals/SettingsModal';
import Icon from '@/components/ui/Icon';

// หน้าเกม: canvas + HUD (#uiLayer) + หน้าต่าง + toast | engine ผูกกับ id/class ใน DOM นี้
export default function Page() {
  return (
    <>
      <canvas id="gameCanvas" />

      <div id="uiLayer">
        <TopBar />
        <SidebarToggles />
        {/* แถวกลางใต้แถบบน: แถบสถานะออนไลน์ (game/ui/settings.js renderSession) + ชิปผู้ใช้
            UserMenu เป็น client component อ่าน session ในเบราว์เซอร์ หน้านี้จึงยัง prerender เป็น static */}
        <div className="session-bar">
          <div id="netBanner" className="net-banner" role="status" aria-live="polite" hidden></div>
          <UserMenu />
        </div>
        <LeftSidebar />
        <RightSidebar />
        <MapControls />
        <BottomToolbar />
      </div>

      <button id="btnShowUiFloating" className="floating-restore-btn hidden" title="แสดงแผงทั้งหมดอีกครั้ง">
        <Icon name="eye" />
        แสดงแผง
      </button>

      <SettingsModal />
      <NewWorldModal />
      <ClaimKingdomModal />
      <GenericModal />

      <div id="toastContainer" />

      <GameBootstrap />
    </>
  );
}
