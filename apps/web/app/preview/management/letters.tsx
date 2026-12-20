import { Button } from 'antd';
import { useState } from 'react';
import { useOffline } from '../use-offline';
import ContactDetail from '../contact/contact-detail';
import { contactTime } from '../contact/preview-contact';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import MenuIcon from '../profile/menu-icon';
import { Chevron, Queue, SectionIcon } from './controls';
import s from './management.module.css';

export default function Letters() {
  const { contacts } = usePreviewAccount();
  const { mark, now } = useInbox();
  const offline = useOffline();
  const [selected, open] = useState<string>();
  if (selected && contacts.blocked) open(undefined);
  return (
    <>
      {contacts.data ? (
        <Queue items={contacts.data} kind="留言" done={(item) => !!item.processed}>
          {(item) => (
            <button
              key={item.id}
              type="button"
              className={s.row}
              aria-haspopup="dialog"
              onClick={() => {
                if (item.noticeId) void mark(item.noticeId);
                open(item.id);
              }}
            >
              <SectionIcon name="mail" />
              <span className={s.text}>
                <strong>访客留言</strong>
                <span className={s.clamp}>{item.message}</span>
                <small className={s.line}>
                  <MenuIcon name="clock" />
                  {contactTime(item.createdAt, now)}提交
                </small>
              </span>
              <Chevron />
            </button>
          )}
        </Queue>
      ) : contacts.loading ? (
        <p role="status">正在加载留言…</p>
      ) : (
        <p role="alert">
          {offline ? '网络已断开，请联网后重试。' : (contacts.error ?? '留言暂时无法查看。')}{' '}
          <Button disabled={offline} onClick={contacts.retry}>
            {contacts.blocked ? '重新确认' : '重试'}
          </Button>
        </p>
      )}
      {selected && !contacts.blocked && (
        <ContactDetail key={selected} id={selected} now={now} close={() => open(undefined)} />
      )}
    </>
  );
}
