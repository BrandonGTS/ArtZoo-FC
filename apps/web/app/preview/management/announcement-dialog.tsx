import type { ReactNode } from 'react';
import { formatPreviewDateTime } from '../preview-format';
import { Dialog } from './controls';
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
    <Dialog title={<span className={s.line}>公告 {status}</span>} close={close} actions={actions}>
      <small>{formatPreviewDateTime(item.createdAt).label} 发布</small>
      <p className={s.noticeText}>{item.text}</p>
    </Dialog>
  );
}
