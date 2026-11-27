import Icon from '@/components/ui/Icon';

// ปุ่มควบคุมการย่อ-ขยาย และย้ายมุมมองแผนที่ — engine ผูก onclick ด้วย id เอง
export default function MapControls() {
  return (
    <div className="map-zoom-controls" role="group" aria-label="ควบคุมกล้อง">
      <button className="zoom-btn" id="btnZoomIn" title="ขยายแผนที่ (+)" aria-label="ขยายแผนที่">
        <Icon name="plus" />
      </button>
      <div className="zoom-badge" id="zoomPercentBadge" title="ระดับการซูม">90%</div>
      <button className="zoom-btn" id="btnZoomOut" title="ย่อแผนที่ (-)" aria-label="ย่อแผนที่">
        <Icon name="minus" />
      </button>
      <button className="zoom-btn" id="btnFocusCity" title="ย้ายกล้องไปอาณาจักรที่เลือก" aria-label="ย้ายกล้องไปอาณาจักรที่เลือก">
        <Icon name="crosshair" />
      </button>
      <button className="zoom-btn" id="btnFitMap" title="ย่อดูภาพรวมทั้งแผนที่" aria-label="ดูภาพรวมทั้งแผนที่">
        <Icon name="maximize" />
      </button>
    </div>
  );
}
