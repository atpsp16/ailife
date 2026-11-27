import type { ReactNode } from 'react';
import Icon from '@/components/ui/Icon';
import CollapsiblePanel from './CollapsiblePanel';
import { act } from './act';

// element ที่มี id ซึ่ง engine เขียน textContent มีแค่ข้อความ — ไอคอน/หน่วยอยู่นอก element เสมอ

const RESOURCES = [
  { icon: '🌾', name: 'อาหาร', note: 'เกษตร/ประมง', value: 'resFood', rate: 'rateFood', initValue: '40', initRate: 'pos' },
  { icon: '🪵', name: 'ไม้', value: 'resWood', rate: 'rateWood', initValue: '45', initRate: 'neu' },
  { icon: '🪨', name: 'หิน', value: 'resStone', rate: 'rateStone', initValue: '25', initRate: 'neu' },
  { icon: '🪙', name: 'ทอง', value: 'resGold', rate: 'rateGold', initValue: '15', initRate: 'neu' },
  { icon: '🌿', name: 'สมุนไพร', note: 'รักษาโรค', value: 'resHerbs', rate: 'rateHerbs', initValue: '5', initRate: 'pos' },
] as const;

function Kv({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className ? `kv ${className}` : 'kv'}>
      <span className="kv-label">{label}</span>
      <span className="kv-value">{children}</span>
    </div>
  );
}

// 2. แผงข้อมูลด้านซ้าย
export default function LeftSidebar() {
  return (
    <aside className="left-panels" id="leftSidebar" aria-label="ข้อมูลอาณาจักร">
      <CollapsiblePanel
        id="panelKingdomSwitcher"
        label="อาณาจักร"
        icon="crown"
        title={
          <span>
            อาณาจักร <span className="pill pill-muted"><span id="activeKingdomCountBadge">3</span> แห่ง</span>
          </span>
        }
        headerExtras={
          <button className="btn btn-sm" {...act('openModal', 'settingsModal')} title="ตั้งชื่อ บุคลิก และเปิด/ปิด AI รายอาณาจักร">
            <Icon name="sliders" />
            <span className="btn-text">ตั้งค่า AI</span>
          </button>
        }
      >
        <div className="kingdom-tabs" id="kingdomTabs"></div>
      </CollapsiblePanel>

      <CollapsiblePanel
        id="panelResources"
        label="ทรัพยากร"
        icon="package"
        title={
          <span>
            ทรัพยากร <span id="resKingdomName" className="res-chip-name">—</span>
          </span>
        }
      >
        <div className="res-table">
          {RESOURCES.map((r) => (
            <div className="res-row" key={r.value}>
              <span className="res-icon" aria-hidden="true">{r.icon}</span>
              <span className="res-name">
                {r.name}
                {'note' in r ? <small>{r.note}</small> : null}
              </span>
              <span id={r.value} className="res-value">{r.initValue}</span>
              <span id={r.rate} className={`rate ${r.initRate}`} title="อัตราต่อวัน">+0/วัน</span>
            </div>
          ))}
        </div>
        {/* ส่งคำสั่งผ่าน runCommand → dispatchCommand (คนเดียว = เมืองที่เลือก, ออนไลน์ = เมืองของคุณ) */}
        <div className="action-grid">
          <button className="btn btn-sm" {...act('runCommand', 'inviteImmigrant')} title="เชิญผู้อพยพเข้าเมือง (ต้องมีเตียงว่าง)" data-title="เชิญผู้อพยพเข้าเมือง (ต้องมีเตียงว่าง)">🧳 เชิญผู้อพยพ</button>
          <button className="btn btn-sm" {...act('runCommand', 'holdFestival')} title="จัดเทศกาลเพิ่มความสุขและประชากร" data-title="จัดเทศกาลเพิ่มความสุขและประชากร">🎉 จัดเทศกาล</button>
          <button className="btn btn-sm" {...act('runCommand', 'healSick')} title="จ่ายยารักษาผู้ป่วย (ใช้สมุนไพร)" data-title="จ่ายยารักษาผู้ป่วย (ใช้สมุนไพร)">💊 จ่ายยา</button>
        </div>
        <div className="kv-list">
          <Kv label="🗺️ พื้นที่เมือง"><strong id="resTerritoryCount">0</strong> ช่อง</Kv>
          <Kv label="🤒 ผู้ป่วย"><strong id="resSickCount" className="text-danger">0</strong> คน</Kv>
          <Kv label="💎 คริสตัล">
            <span title="เล็ก">🔹 <strong id="crysSmall">0</strong></span> • <span title="กลาง">💠 <strong id="crysMed">0</strong></span> • <span title="หายาก">🌟 <strong id="crysRare">0</strong></span>
          </Kv>
        </div>
      </CollapsiblePanel>

      <CollapsiblePanel id="panelGovernance" icon="landmark" title="การปกครอง & ความสุข">
        <div className="gov-head">
          <strong id="govRegimeName" className="gov-regime">ราชาธิปไตย</strong>
          <span className="gov-pills">
            {/* hud.js: แสดงเมื่อ econ.wages.unpaidDays > 0 (ค้างค่าจ้างมืออาชีพ) tooltip บอกจ่ายได้กี่ % ค้างกี่ทอง */}
            <span id="govWagePill" className="pill pill-danger" hidden>
              💰 ค้างค่าจ้าง <span id="govWageDays">1</span> วัน
            </span>
            {/* hud.js ใส่ tooltip ปัจจัยความไม่สงบทั้งหมด (econ.mood.unrestFactors) */}
            <span className="pill pill-warn" title="ความไม่สงบ">ไม่สงบ <span id="govUnrest">10</span></span>
          </span>
        </div>
        <div className="kv-grid">
          <Kv label="ภาษี"><span id="govTax">10%</span></Kv>
          <Kv label="สุขจากภาษี"><span id="govTaxHappy">+0</span></Kv>
          <Kv label="คอร์รัปชัน"><span id="govGoldLost">0.0</span> ทอง</Kv>
          <Kv label="ไร้บ้าน"><span id="govHomeless">5</span> คน</Kv>
          <Kv label="สุขเป้าหมาย"><strong id="govRestScore">65</strong></Kv>
          <Kv label="สิ่งรบกวน"><strong id="govNoiseScore">0</strong></Kv>
          <Kv label="โรงเรียน"><strong id="govSchoolStatus" className="text-danger">ยังไม่สร้าง</strong></Kv>
          <Kv label="มีอาชีพ"><span id="govClassCount">0</span> คน</Kv>
          <Kv label="กิลด์">Lv.<span id="govGuildLv">1</span></Kv>
        </div>
        <div className="kv">
          <span className="kv-label">ปันส่วน</span>
          <span id="govRation" className="kv-value">—</span>
        </div>
        <p className="meta-line" id="comfortBreakdownLine">ปัจจัยความสุขจะสรุปเมื่อจบวัน</p>
      </CollapsiblePanel>

      <CollapsiblePanel
        id="panelAiThought"
        className="ai-thought-panel"
        icon="sparkles"
        title="ความคิด AI"
        headerExtras={
          <>
            {/* aiThink มี cooldown และใช้ไม่ได้ถ้าเมืองปิด AI: เหตุผลกลับมาเป็น toast | hud.js ปิดปุ่มเมื่อดูเมืองอื่น (ออนไลน์) */}
            <button id="btnForceAiThink" className="btn btn-sm btn-warning" {...act('runCommand', 'aiThink')} title="สั่งให้ AI ของอาณาจักรนี้คิดทันที">
              <Icon name="zap" />
              <span className="btn-text">คิดทันที</span>
            </button>
            <span className="pill pill-ok" id="aiModelBadge" title="สถานะสมอง AI ของอาณาจักรนี้">AI เปิด</span>
          </>
        }
      >
        <div className="ai-log-meta">
          <strong id="thoughtKingdom" className="k-chip">—</strong>
          <span id="thoughtProviderBadge" className="pill pill-info" title="ระบอบการปกครอง">ราชาธิปไตย</span>
          <span id="thoughtSourceBadge" className="pill pill-muted" title="สถานะล่าสุด">พร้อม</span>
          <button type="button" className="btn btn-sm btn-ghost ai-why-btn" {...act('explainAi')} title="ดูว่า AI ให้คะแนนทางเลือกแต่ละอย่างเท่าไร">
            <Icon name="help" />
            ทำไม?
          </button>
        </div>
        {/* hud.js: "กำลังเก็บของรอ: …" (ai.memory.plan.label) ว่างเมื่อไม่มีแผน */}
        <p id="thoughtModelName" className="ai-plan"></p>
        <blockquote className="thought-quote">
          <p id="aiThoughtText" className="ai-thought-body">
            กำลังโหลด…
          </p>
        </blockquote>
        <div className="ai-action-footer">
          <span className="ai-action-label">คำสั่งล่าสุด</span>
          <strong id="aiLastAction">—</strong>
        </div>
      </CollapsiblePanel>
    </aside>
  );
}
