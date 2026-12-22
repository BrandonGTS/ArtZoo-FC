import type { ReactNode } from 'react';
import { formatPreviewDateTime } from '../preview-format';
import { Dialog } from './controls';
import MenuIcon from '../profile/menu-icon';
import type { Announcement } from './desk';
import s from './management.module.css';

export default function AnnouncementDialog({
  item,
  close,
  status,
  actions
}: {
  item: Announcement;
  close(): void;
  status?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Dialog
      title={
        <span className={s.line}>
          <MenuIcon name="bell" />
          公告 {status}
        </span>
      }
      close={close}
      actions={actions}
    >
      <article className={s.reading}>
        <small>{formatPreviewDateTime(item.createdAt).label} 发布</small>
        <p className={s.noticeText}>{item.text}</p>
      </article>
    </Dialog>
  );
}
