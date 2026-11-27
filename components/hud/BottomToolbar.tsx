import type { ReactNode } from 'react';
import Icon, { type IconName } from '@/components/ui/Icon';
import { act, type ActionProps } from './act';

type ToolProps = {
  icon: IconName;
  label: ReactNode;
  title: string;
  className?: string;
  id?: string;
  toggle?: string;
  action?: ActionProps;
};

function Tool({ icon, label, title, className, id, toggle, action }: ToolProps) {
  return (
    <button id={id} className={className ? `tool-btn ${className}` : 'tool-btn'} data-toggle={toggle} title={title} {...action}>
      <Icon name={icon} />
      {label}
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tool-group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

// 4. แถบเครื่องมือด้านล่าง: มุมมอง | เมือง | บันทึก | ไฟล์ | ระบบ
export default function BottomToolbar() {
  return (
    <footer className="bottom-toolbar panel" aria-label="แถบเครื่องมือ">
      {/* ตัวเลื่อนแนวนอนอยู่ข้างในแผง: mask ไล่จางขอบจะจางเฉพาะปุ่ม ไม่จางขอบกระจกของแผง */}
      <div className="toolbar-scroll">
        <Group label="มุมมอง">
          <Tool icon="flag" label="อาณาเขต" title="แสดงอาณาเขตของแต่ละอาณาจักร" className="toggle-chip active" toggle="territory" />
          <Tool icon="grid" label="ตาราง" title="แสดงเส้นตาราง" className="toggle-chip active" toggle="grid" />
          {/* engine เขียน "หมอก: เปิด/ปิด" ลง .btn-label */}
          <Tool icon="cloud" label={<span className="btn-label">หมอก: ปิด</span>} title="หมอกบังพื้นที่ที่ยังไม่สำรวจ" className="toggle-chip" toggle="fog" />
        </Group>
        <div className="divider" aria-hidden="true"></div>
        <Group label="เมือง">
          <Tool icon="school" label="โรงเรียน" title="โรงเรียน & อาชีพ" action={act('openModal', 'schoolModal')} />
          <Tool icon="sword" label="กิลด์" title="กิลด์ & ล่ามอน" action={act('openModal', 'guildModal')} />
          <Tool icon="home" label="อาคาร" title="บ้าน & อาคาร" action={act('openModal', 'shopModal')} />
        </Group>
        <div className="divider" aria-hidden="true"></div>
        <Group label="บันทึก">
          <Tool icon="bell" label="เหตุการณ์" title="เหตุการณ์ล่าสุด" action={act('openModal', 'eventsModal')} />
          <Tool icon="fileText" label="บันทึก AI" title="บันทึกการคิดของ AI" action={act('openModal', 'aiLogsModal')} />
          <Tool icon="flask" label="เทคโนโลยี" title="ผังวิจัยเทคโนโลยี" action={act('openModal', 'techModal')} />
        </Group>
        <div className="divider" aria-hidden="true"></div>
        <Group label="ไฟล์">
          <Tool icon="save" label="เซฟ" title="เซฟเกมเป็นไฟล์ .json" id="btnSaveGame" />
          <Tool icon="folderOpen" label="โหลด" title="โหลดเกมจากไฟล์ .json" id="btnLoadTrigger" className="local-only" />
          <input type="file" id="fileLoadInput" accept=".json" hidden />
          <Tool icon="plusCircle" label="โลกใหม่" title="เริ่มโลกใหม่" className="local-only" action={act('openModal', 'newGameModal')} />
        </Group>
        <div className="divider" aria-hidden="true"></div>
        <Group label="ระบบ">
          <Tool icon="sliders" label="ตั้งค่า" title="ตั้งค่า AI และเกม" action={act('openModal', 'settingsModal')} />
          <Tool icon="volume" label="เสียง" title="เปิด/ปิดเสียงประกอบ" className="toggle-chip active" id="btnSfx" />
          <Tool icon="eyeOff" label="ซ่อนแผง" title="ซ่อนแผงทั้งหมดเพื่อดูแผนที่" id="btnHideUi" />
          <Tool icon="help" label="วิธีเล่น" title="วิธีเล่นและคำอธิบาย" action={act('openModal', 'helpModal')} />
        </Group>
      </div>
    </footer>
  );
}
