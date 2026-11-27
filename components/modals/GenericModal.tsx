import ModalFrame from './ModalFrame';

// Modal แสดงข้อมูลทั่วไป — engine เขียน #genericModalTitle (textContent) และ #genericModalBody (innerHTML) เอง
export default function GenericModal() {
  return <ModalFrame id="genericModal" wide title="หัวข้อ" titleId="genericModalTitle" bodyId="genericModalBody" />;
}
