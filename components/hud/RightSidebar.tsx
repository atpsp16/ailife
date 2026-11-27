import Icon from '@/components/ui/Icon';
import CollapsiblePanel from './CollapsiblePanel';
import { act } from './act';

// 3. แผงอาณาจักรและแชท AI คุยกันสดด้านขวา
export default function RightSidebar() {
  return (
    <aside className="right-panels" id="rightSidebar" aria-label="อาณาจักรและแชท AI">
      <CollapsiblePanel
        id="panelKingdomList"
        label="รายชื่ออาณาจักร"
        icon="globe"
        title={<span id="rightKingdomHeader">อาณาจักร • แผนที่ 48×48</span>}
      >
        <div id="kingdomStatusList" className="k-status-list"></div>
      </CollapsiblePanel>

      <CollapsiblePanel
        id="panelLiveChat"
        icon="messages"
        title="แชท"
        label="แชทระหว่างอาณาจักร"
        headerExtras={
          <>
            <button className="btn btn-sm" {...act('runCommand', 'aiChat')} title="ให้ AI สนทนาโต้ตอบกันทันที (มีช่วงพักระหว่างรอบ)">
              <Icon name="zap" />
              <span className="btn-text">คุยทันที</span>
            </button>
            <button className="btn btn-sm btn-ghost" {...act('openModal', 'aiChatModal')} title="เปิดห้องสนทนาสภา AI">
              {/* ไอคอนนี้แสดงเฉพาะจอแคบที่ปุ่มหัวแผงเหลือแต่ไอคอน */}
              <Icon name="message" className="icon-compact" />
              <span className="btn-text">ห้องสภา</span>
            </button>
          </>
        }
      >
        <div id="liveAiChatFeed" className="chat-feed-box" aria-live="polite"></div>
        {/* แชทผู้เล่น (ENGINE.md §17): game/ui/chat.js ส่งคำสั่ง say { text, to? } และเติมรายชื่อผู้รับ/ปิดช่องเมื่อยังส่งไม่ได้ */}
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
        </div>
      </CollapsiblePanel>
    </aside>
  );
}
