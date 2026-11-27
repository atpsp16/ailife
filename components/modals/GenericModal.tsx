import ModalFrame from './ModalFrame';

// Modal แสดงข้อมูลทั่วไป — engine เขียน #genericModalTitle (textContent) และ #genericModalBody (innerHTML) เอง
// เปิดจากแถบหมวดล่าง = รูปลิ้นชัก (class is-drawer + แท็บหมวดใน #genericModalTabs — game/ui/drawer.js)
export default function GenericModal() {
  return <ModalFrame id="genericModal" wide title="หัวข้อ" titleId="genericModalTitle" bodyId="genericModalBody" tabsId="genericModalTabs" />;
}
