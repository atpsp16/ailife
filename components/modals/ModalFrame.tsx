import type { ReactNode } from 'react';
import { act } from '@/components/hud/act';
import Icon, { type IconName } from '@/components/ui/Icon';

type ModalFrameProps = {
  /** id ของ .modal-backdrop (engine ใช้ openModal(id)/closeModal(id) สลับ class "hidden") */
  id: string;
  wide?: boolean;
  icon?: IconName;
  title: ReactNode;
  subtitle?: ReactNode;
  /** id ของ <h3> (genericModal ใช้ "genericModalTitle" ให้ engine เขียนชื่อ) */
  titleId?: string;
  bodyId?: string;
  footer?: ReactNode;
  children?: ReactNode;
};

export default function ModalFrame({ id, wide = false, icon, title, subtitle, titleId, bodyId, footer, children }: ModalFrameProps) {
  const headingId = titleId ?? `${id}Heading`;
  return (
    <div id={id} className="modal-backdrop hidden">
      {/* tabIndex -1: game/ui/events.js focus การ์ดได้ถ้าในหน้าต่างไม่มี control ให้ focus */}
      <div className={wide ? 'modal-card wide' : 'modal-card'} role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1}>
        <div className="modal-header">
          <div>
            {titleId ? (
              <h3 id={headingId}>{title}</h3>
            ) : (
              <h3 id={headingId}>
                {icon ? <Icon name={icon} /> : null}
                {title}
              </h3>
            )}
            {subtitle ? <span className="modal-subtitle">{subtitle}</span> : null}
          </div>
          <button className="close-btn" {...act('closeModal', id)} title="ปิด" aria-label="ปิดหน้าต่าง">
            <Icon name="x" />
          </button>
        </div>
        <div id={bodyId} className="modal-body">
          {children}
        </div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
}
