import Icon from '@/components/ui/Icon';

// ปุ่มเปิด-ปิด Sidebar ซ้าย/ขวา — engine ผูก onclick ด้วย id และเขียนข้อความลง .btn-label เท่านั้น
// chevron หมุนด้วย CSS ตาม .collapsed-drawer (styles/toolbar.css)
export default function SidebarToggles() {
  return (
    <>
      <button id="btnToggleLeftSidebar" className="drawer-toggle-btn" title="เปิด/ปิดแถบด้านซ้าย">
        <Icon name="chevronLeft" />
        <span className="btn-label">ซ่อนแถบซ้าย</span>
      </button>
      <button id="btnToggleRightSidebar" className="drawer-toggle-btn" title="เปิด/ปิดแถบด้านขวา">
        <span className="btn-label">ซ่อนแถบขวา</span>
        <Icon name="chevronRight" />
      </button>
    </>
  );
}
