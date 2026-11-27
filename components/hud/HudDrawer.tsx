import type { ReactNode } from 'react';
import UserMenu from '@/components/auth/UserMenu';
import Icon, { type IconName } from '@/components/ui/Icon';
import { act, type ActionProps } from './act';

// ลิ้นชักของ UI (เนื้อหาคงที่ที่ engine ผูก id ไว้): เมนู · AI ของเมือง · แชท
// เนื้อหาจาก game/ui/modals.js (อาคาร โรงเรียน การทูต ฯลฯ) ใช้ #genericModal ในรูปลิ้นชักแทน — game/ui/drawer.js สลับให้
// เปิดทีละส่วน: drawer.js เอา hidden ออกจาก [data-drawer-section] ที่เลือก | Esc / ปุ่มปิด = ปิด (game/ui/events.js)

function MenuItem({ icon, label, id, className, action, toggle, title }: {
  icon: IconName; label: ReactNode; id?: string; className?: string; action?: ActionProps; toggle?: string; title?: string;
}) {
  return (
    <button type="button" id={id} className={className ? `btn menu-item ${className}` : 'btn menu-item'} data-toggle={toggle} title={title} {...action}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="menu-group" role="group" aria-label={label}>
      <h4 className="section-title">{label}</h4>
      <div className="menu-grid">{children}</div>
    </div>
  );
}

export default function HudDrawer() {
  return (
    <div id="hudDrawer" className="modal-backdrop hidden is-drawer">
      <div className="modal-card wide" role="dialog" aria-modal="false" aria-labelledby="hudDrawerTitle" tabIndex={-1}>
        <div className="modal-header">
          <div className="drawer-head">
            <h3 id="hudDrawerTitle">เมนู</h3>
            <nav id="hudDrawerTabs" className="drawer-tabs" aria-label="หัวข้อในหมวด"></nav>
          </div>
          <button className="close-btn" {...act('closeModal', 'hudDrawer')} title="ปิด (Esc)" aria-label="ปิดลิ้นชัก">
            <Icon name="x" />
          </button>
        </div>
        <div className="modal-body">
          {/* ---------- เมนู ---------- */}
          <section data-drawer-section="menu" className="drawer-section" hidden>
            {/* บัญชี: เข้าสู่ระบบ (โหมดคนเดียว) / ชิปผู้ใช้ + สลับโหมด + ออกจากระบบ — UserMenu เป็น client component
                อ่าน session ในเบราว์เซอร์ หน้าเกมจึงยัง prerender เป็น static | เวอร์ชันไฟล์นิ่ง (Pages) คืน null */}
            <div className="menu-account">
              <UserMenu />
            </div>
            <MenuGroup label="เกม">
              <MenuItem icon="save" label="เซฟ" id="btnSaveGame" title="เซฟเกมเป็นไฟล์ .json" />
              <MenuItem icon="folderOpen" label="โหลด" id="btnLoadTrigger" className="local-only" title="โหลดเกมจากไฟล์ .json" />
              <MenuItem icon="plusCircle" label="โลกใหม่" className="local-only" title="เริ่มโลกใหม่" action={act('menuOpen', 'newGameModal')} />
              <MenuItem icon="sliders" label="ตั้งค่าเมือง" title="ชื่อ ระบอบการปกครอง และโหมด AI ของเมืองคุณ" action={act('menuOpen', 'settingsModal')} />
            </MenuGroup>
            <input type="file" id="fileLoadInput" accept=".json" hidden />
            <MenuGroup label="ข้อมูล">
              <MenuItem icon="bell" label="บันทึกเหตุการณ์" action={act('menuOpen', 'eventsModal')} />
              <MenuItem icon="chart" label="กราฟสถิติ" action={act('menuOpen', 'graphModal')} />
              <MenuItem icon="fileText" label="บันทึก AI" action={act('menuOpen', 'aiLogsModal')} />
              <MenuItem icon="help" label="วิธีเล่น" action={act('menuOpen', 'helpModal')} />
            </MenuGroup>
            <MenuGroup label="การแสดงผล">
              {/* events.js สลับ class active/aria-pressed และเขียน "หมอก: เปิด/ปิด" ลง .btn-label */}
              <MenuItem icon="flag" label="อาณาเขต" className="toggle-chip active" toggle="territory" title="แสดงอาณาเขตของแต่ละอาณาจักร" />
              <MenuItem icon="grid" label="ตาราง" className="toggle-chip active" toggle="grid" title="แสดงเส้นตาราง" />
              <MenuItem icon="cloud" label={<span className="btn-label">หมอก: ปิด</span>} className="toggle-chip" toggle="fog" title="หมอกบังพื้นที่ที่ยังไม่สำรวจ" />
              <MenuItem icon="volume" label="เสียง" id="btnSfx" className="toggle-chip active" title="เปิด/ปิดเสียงประกอบ" />
              <MenuItem icon="eye" label="ตาบอดสี" id="btnColorblind" className="toggle-chip" title="โหมดช่วยผู้ตาบอดสี (เพิ่มคอนทราสต์)" />
              <MenuItem icon="eyeOff" label="ซ่อนแผง" id="btnHideUi" title="ซ่อนแผงทั้งหมดเพื่อดูแผนที่" />
            </MenuGroup>
            <div className="menu-footer">
              {/* game/ui/settings.js renderSession เขียนข้อความ/สีตามสถานะ | ค่าเริ่มต้นเป็นกลางจนกว่าเกมจะบูต */}
              <span id="netStatusPill" className="pill net-pill pill-muted" role="status" aria-live="polite">กำลังโหลด…</span>
              <span className="pill fps-pill" title="เฟรมต่อวินาที">FPS <span id="fpsCounter">60</span></span>
              <span className="seed-text" title="รหัสแผนที่ (seed) และขนาดแผนที่">
                รหัส <strong id="worldSeedDisplay">—</strong> • <span id="mapSizeBadge">48×48</span>
              </span>
            </div>
          </section>

          {/* ---------- AI ของเมือง (หมวดนโยบาย) ---------- */}
          <section data-drawer-section="ai" className="drawer-section ai-thought-panel" hidden>
            <div className="ai-log-meta">
              <strong id="thoughtKingdom" className="k-chip">—</strong>
              <span className="pill pill-ok" id="aiModelBadge" title="โหมด AI ของเมืองนี้">AI</span>
              <span id="thoughtProviderBadge" className="pill pill-info" title="ระบอบการปกครอง">ราชาธิปไตย</span>
              <span id="thoughtSourceBadge" className="pill pill-muted" title="สถานะล่าสุด">พร้อม</span>
            </div>
            {/* hud.js: "กำลังสะสมทรัพยากรเพื่อ: …" (ai.memory.plan.label) ว่างเมื่อไม่มีแผน */}
            <p id="thoughtModelName" className="ai-plan"></p>
            <blockquote className="thought-quote">
              <p id="aiThoughtText" className="ai-thought-body">—</p>
            </blockquote>
            <div className="ai-action-footer">
              <span className="ai-action-label">คำสั่งล่าสุด</span>
              <strong id="aiLastAction">—</strong>
            </div>
            <div className="cluster">
              {/* aiThink มี cooldown และใช้ไม่ได้ถ้าปิด AI: เหตุผลกลับมาเป็น toast | hud.js ปิดปุ่มเมื่อดูเมืองอื่น */}
              <button id="btnForceAiThink" className="btn btn-sm btn-warning" {...act('runCommand', 'aiThink')} title="สั่งให้ AI ของเมืองคิดทันที">
                <Icon name="zap" />
                คิดทันที
              </button>
              <button type="button" className="btn btn-sm" {...act('explainAi')} title="ดูว่า AI ให้คะแนนทางเลือกแต่ละอย่างเท่าไร">
                <Icon name="help" />
                ทำไม AI คิดแบบนี้?
              </button>
              <button type="button" className="btn btn-sm btn-ghost" {...act('menuOpen', 'settingsModal')} title="เปลี่ยนโหมด AI / คืนสิทธิ์ภาษีและปันส่วนให้ AI">
                <Icon name="sliders" />
                เปลี่ยนโหมด AI
              </button>
            </div>
          </section>

          {/* ---------- แชท (หมวดการทูต) — game/ui/chat.js ---------- */}
          <section data-drawer-section="chat" className="drawer-section" hidden>
            <div id="liveAiChatFeed" className="chat-feed-box" aria-live="polite"></div>
            <div className="chat-compose">
              <label className="chat-to" htmlFor="playerChatTo">
                <span>ถึง</span>
                <select id="playerChatTo" defaultValue="">
                  <option value="">ทุกอาณาจักร</option>
                </select>
              </label>
              <div className="chat-input-row">
                <input type="text" id="playerChatInput" placeholder="พิมพ์ข้อความถึงอาณาจักรอื่น…" aria-label="ข้อความแชท" maxLength={200} autoComplete="off" />
                <button id="btnPlayerChatSend" className="btn btn-primary" {...act('sendPlayerChat')} title="ส่งข้อความ (Enter)">
                  <Icon name="send" />
                  ส่ง
                </button>
              </div>
              <div className="cluster">
                <button className="btn btn-sm" {...act('runCommand', 'aiChat')} title="ให้ AI สนทนาโต้ตอบกันทันที (มีช่วงพักระหว่างรอบ)">
                  <Icon name="zap" />
                  ให้ AI คุยกันทันที
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
