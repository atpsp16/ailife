import type { ReactNode } from 'react';
import Icon, { type IconName } from '@/components/ui/Icon';
import { act } from './act';

type CollapsiblePanelProps = {
  /** id ของ section (engine ใช้ togglePanelCollapse(id) และหา .collapse-caret ข้างใน) */
  id: string;
  /** class เพิ่มเติมต่อจาก "panel side-panel" */
  className?: string;
  icon?: IconName;
  /** ชื่อแผง (ถ้ามี element ที่ engine เขียนข้อความ ให้ส่ง <span id=..> มา) */
  title: ReactNode;
  /** ชื่อแผงแบบข้อความล้วน ใช้ตั้งชื่อปุ่มพับให้ screen reader เมื่อ title ไม่ใช่ string */
  label?: string;
  /** ปุ่ม/ป้ายเสริมฝั่งขวาของหัวแผง (คลิกแล้วไม่พับแผง เพราะตัวดักจับเลือก [data-action] ที่ใกล้ที่สุด) */
  headerExtras?: ReactNode;
  bodyClassName?: string;
  children: ReactNode;
};

export default function CollapsiblePanel({
  id,
  className,
  icon,
  title,
  label,
  headerExtras,
  bodyClassName,
  children,
}: CollapsiblePanelProps) {
  const bodyId = `${id}Body`;
  const titleText = label ?? (typeof title === 'string' ? title : undefined);
  return (
    <section className={className ? `panel side-panel ${className}` : 'panel side-panel'} id={id}>
      {/* คลิกที่ไหนก็ได้บนหัวแผงเพื่อพับ (เมาส์) | ปุ่ม .collapse-caret ใช้กับคีย์บอร์ดและ screen reader */}
      <div className="panel-header" {...act('togglePanelCollapse', id)}>
        <h2 className="panel-title">
          {icon ? <Icon name={icon} className="panel-icon" /> : null}
          {typeof title === 'string' ? <span>{title}</span> : title}
        </h2>
        <div className="panel-tools">
          {headerExtras}
          {/* engine เขียน ▼/▶ ลงปุ่มนี้ (ตัวอักษรถูกซ่อน วาด chevron ด้วย CSS) และควรสลับ aria-expanded ตอนพับ/กาง */}
          <button
            type="button"
            className="collapse-caret"
            aria-expanded="true"
            aria-controls={bodyId}
            aria-label={titleText ? `พับ/กางแผง ${titleText}` : 'พับ/กางแผง'}
            title="พับ/กางแผง"
            {...act('togglePanelCollapse', id)}
          >
            ▼
          </button>
        </div>
      </div>
      <div id={bodyId} className={bodyClassName ? `panel-body ${bodyClassName}` : 'panel-body'}>
        {children}
      </div>
    </section>
  );
}
