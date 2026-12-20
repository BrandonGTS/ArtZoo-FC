import { useState } from 'react';
import ContactDetail from '../contact/contact-detail';
import { contactTime } from '../contact/preview-contact';
import { useInbox, usePreviewAccount } from '../profile/preview-account';
import MenuIcon from '../profile/menu-icon';
import { Chevron, Queue, SectionIcon } from './controls';
import s from './management.module.css';

export default function Letters() {
  const { contacts } = usePreviewAccount();
  const { data, mark, now } = useInbox();
  const [selected, open] = useState<string>();
  return (
    <>
      <Queue items={contacts.entries} kind="留言" done={(item) => !!item.processed}>
        {(item) => (
          <button
            key={item.id}
            type="button"
            className={s.row}
            aria-haspopup="dialog"
            onClick={() => {
              const receipt = [...(data?.rows ?? []), ...(data?.bell ?? [])].find(
                (m) => m.target === 'contact' && m.subjectId === item.id
              );
              if ('noticeId' in item && typeof item.noticeId === 'string') void mark(item.noticeId);
              else if (receipt?.fresh) void mark(receipt.id);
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
      {selected && <ContactDetail id={selected} now={now} close={() => open(undefined)} />}
    </>
  );
}
