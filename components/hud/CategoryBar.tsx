import Icon, { type IconName } from '@/components/ui/Icon';
import { act } from './act';

// แถบหมวดล่าง (UI แบบ A): กดแล้วเปิด "ลิ้นชัก" เหนือแถบ ทีละอัน กดซ้ำ/Esc ปิด (game/ui/drawer.js openCategory)
// class "bottom-toolbar" = พื้นที่ที่กล้องเว้นไว้ด้านล่าง (game/world/IsometricWorld.js hudInsets)
// drawer.js ตั้ง aria-expanded + class is-open ให้ปุ่มของลิ้นชักที่เปิดอยู่

type Cat = { key: string; icon: IconName; label: string; title: string; primary?: boolean };

const CATS: Cat[] = [
  { key: 'build', icon: 'build', label: 'สร้าง', title: 'สร้างอาคารและบ้าน', primary: true },
  { key: 'people', icon: 'users', label: 'ประชาชน', title: 'ประชากร เชิญผู้อพยพ เทศกาล จ่ายยา โรงเรียน กิลด์' },
  { key: 'policy', icon: 'scroll', label: 'นโยบาย', title: 'ภาษี ปันส่วน จุดเน้นแรงงาน คลังและตลาด AI ของเมือง' },
  { key: 'research', icon: 'flask', label: 'วิจัย', title: 'ผังวิจัยเทคโนโลยี' },
  { key: 'diplomacy', icon: 'handshake', label: 'การทูต', title: 'ความสัมพันธ์ ดินแดน ค้าขาย แชท' },
];

export default function CategoryBar() {
  return (
    <nav className="bottom-toolbar category-bar panel" aria-label="หมวดคำสั่ง">
      {CATS.map((c) => (
        <button
          key={c.key}
          type="button"
          id={`cat-${c.key}`}
          className={c.primary ? 'cat-btn is-primary' : 'cat-btn'}
          title={c.title}
          data-title={c.title}
          aria-expanded="false"
          {...act('openCategory', c.key)}
        >
          <Icon name={c.icon} className="cat-icon" />
          <span className="cat-label">{c.label}</span>
          {c.key === 'diplomacy' ? (
            // hud.js renderInboxBadge: ข้อเสนอค้า/ที่ดินที่รอตอบ (kingdom.diplo.inbox) ซ่อนเมื่อไม่มี
            <span id="inboxBadge" className="cat-badge" hidden>
              <span id="inboxCount">0</span>
            </span>
          ) : null}
        </button>
      ))}
      <span className="cat-divider" aria-hidden="true"></span>
      <button type="button" id="cat-menu" className="cat-btn is-menu" title="เซฟ/โหลด ตั้งค่า บันทึก วิธีเล่น" data-title="เซฟ/โหลด ตั้งค่า บันทึก วิธีเล่น" aria-expanded="false" {...act('openCategory', 'menu')}>
        <Icon name="menu" className="cat-icon" />
        <span className="cat-label">เมนู</span>
      </button>
    </nav>
  );
}
