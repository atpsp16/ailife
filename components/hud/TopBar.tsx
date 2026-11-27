import type { ReactNode } from 'react';
import Icon from '@/components/ui/Icon';
import { act } from './act';

// element ที่มี id ซึ่ง engine เขียน textContent มีแค่ข้อความ — ไอคอน/หน่วยอยู่นอก element เสมอ

type StatChipProps = { icon: string; label: string; children: ReactNode; unit?: string; className?: string };

function StatChip({ icon, label, children, unit, className }: StatChipProps) {
  return (
    <span className={className ? `stat-chip ${className}` : 'stat-chip'} title={label}>
      <span className="stat-icon" aria-hidden="true">{icon}</span>
      <span className="visually-hidden">{label}</span>
      {/* ตัวเลขกับหน่วยเรียงตาม baseline กันเอง ส่วนทั้งกลุ่มจัดกึ่งกลางในชิป (แก้ตัวหนังสือลอย) */}
      <span className="stat-tx">
        {children}
        {unit ? <small>{unit}</small> : null}
      </span>
    </span>
  );
}

export default function TopBar() {
  return (
    <header className="top-bar">
      <div className="top-left-group">
        <section className="panel time-card" aria-label="เวลาในเกม">
          <div className="time-main">
            <span id="clockText" className="clock">06:30</span>
            <div className="time-meta">
              <div className="time-pills">
                <span id="dayPhaseBadge" className="pill pill-gold">🌅 เช้า</span>
                <span id="speedLabel" className="pill pill-muted" title="ความเร็วปัจจุบัน">1x</span>
              </div>
              <span className="time-day">
                วันที่ <strong id="topDay">1</strong> • <span id="seasonDisplay">🌸 ฤดูใบไม้ผลิ</span>
              </span>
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

        <section className="panel status-box" aria-label="สถานะอาณาจักรที่เลือก">
          <div className="status-metrics">
            <div className="stat-row">
              <StatChip icon="👑" label="ระบอบการปกครอง"><strong id="topRegime">ราชาธิปไตย</strong></StatChip>
              <StatChip icon="👥" label="ประชากร / เตียง" unit="คน/เตียง"><strong id="topPopBeds">5/0</strong></StatChip>
              <StatChip icon="😊" label="ความสุข" unit="ความสุข"><strong id="topHappiness">65</strong></StatChip>
              <StatChip icon="🤒" label="ผู้ป่วย" unit="ป่วย"><strong id="topSickCount">0</strong></StatChip>
            </div>
            <div className="stat-row">
              <StatChip icon="🌾" label="อาหาร" className="res-chip"><strong id="topFood">40</strong></StatChip>
              <StatChip icon="🪵" label="ไม้" className="res-chip"><strong id="topWood">45</strong></StatChip>
              <StatChip icon="🪨" label="หิน" className="res-chip"><strong id="topStone">25</strong></StatChip>
              <StatChip icon="🪙" label="ทอง" className="res-chip"><strong id="topGold">15</strong></StatChip>
              <StatChip icon="🌿" label="สมุนไพร" className="res-chip"><strong id="topHerbs">5</strong></StatChip>
              <StatChip icon="💎" label="คริสตัล เล็ก/กลาง/หายาก" className="res-chip"><strong id="topCrystals">0/0/0</strong></StatChip>
            </div>
          </div>
        </section>
      </div>

      <div className="top-right-group">
        <section className="panel telemetry-box" aria-label="เครื่องมือและสถานะการเชื่อมต่อ">
          <div className="utility-btns">
            <button className="btn btn-sm" {...act('openModal', 'graphModal')} title="กราฟสถิติอาณาจักร">
              <Icon name="chart" />
              <span className="btn-text">กราฟ</span>
            </button>
            <button className="btn btn-sm" {...act('openModal', 'diplomacyModal')} title="ความสัมพันธ์การทูต">
              <Icon name="users" />
              <span className="btn-text">การทูต</span>
            </button>
            <button className="btn btn-sm" {...act('openModal', 'negotiateModal')} title="เจรจาแลกเปลี่ยนทรัพยากร">
              <Icon name="message" />
              <span className="btn-text">เจรจา</span>
              {/* hud.js: ข้อเสนอค้า/ที่ดินที่รอตอบ (kingdom.diplo.inbox) ซ่อนเมื่อไม่มี */}
              <span id="inboxBadge" className="inbox-badge" hidden>
                📨 <span id="inboxCount">0</span>
              </span>
            </button>
            <button id="btnColorblind" className="btn btn-sm toggle-chip" title="โหมดช่วยผู้ตาบอดสี (เพิ่มคอนทราสต์)">
              <Icon name="eye" />
              <span className="btn-text">ตาบอดสี</span>
            </button>
          </div>
          <div className="token-stats">
            {/* game/ui/settings.js renderSession เขียนข้อความ/สีตามสถานะ: คนเดียว | กำลังเชื่อมต่อ | ออนไลน์ • เมือง | … */}
            {/* ค่าเริ่มต้นเป็นกลาง: หน้า prerender ไม่รู้โหมด (?mode=online) จนกว่าเกมจะบูต กันป้าย "โหมดคนเดียว" แวบก่อนเชื่อมต่อ */}
            <span id="netStatusPill" className="pill net-pill pill-muted" role="status" aria-live="polite">กำลังโหลด…</span>
            <span className="pill fps-pill" title="เฟรมต่อวินาที">FPS <span id="fpsCounter">60</span></span>
          </div>
        </section>
        <div className="panel minimap-box">
          <canvas id="minimapCanvas" width={160} height={90} aria-label="แผนที่ย่อ: คลิกหรือลากเพื่อย้ายกล้อง" title="คลิกหรือลากเพื่อย้ายกล้อง" />
          <span className="seed-text" title="รหัสแผนที่ (seed) และขนาดแผนที่">
            รหัส <strong id="worldSeedDisplay">—</strong> • <span id="mapSizeBadge">48×48</span>
          </span>
        </div>
      </div>
    </header>
  );
}
