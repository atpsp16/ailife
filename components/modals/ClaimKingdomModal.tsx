import ModalFrame from './ModalFrame';

// โหมดออนไลน์: เลือกอาณาจักรที่จะครอบครอง — game/ui/settings.js (openClaimModal) เติมรายการและเปิดเอง
// เปิดอัตโนมัติครั้งแรกเมื่อบัญชียังไม่มีเมือง ปิดได้ (ดูโลกในฐานะผู้ชม) แล้วเปิดใหม่จากแถบสถานะ
export default function ClaimKingdomModal() {
  return (
    <ModalFrame id="claimModal" wide icon="crown" title="เลือกอาณาจักรของคุณ" subtitle="โลกนี้เดินต่อเนื่องตลอด 24 ชั่วโมง อาณาจักรที่คุณเลือกจะเป็นของบัญชีนี้">
      <p id="claimKingdomHint" className="hint"></p>
      <div id="claimKingdomList" className="stack"></div>
    </ModalFrame>
  );
}
