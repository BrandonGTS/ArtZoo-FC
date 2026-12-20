'use client';

import { Button } from 'antd';
import { useRef } from 'react';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import MenuIcon from '../profile/menu-icon';
import { ContactStatus, Icon, usePreviewAccount } from '../profile/preview-account';
import ContactModal from './contact-modal';
import { contactTime } from './preview-contact';
import s from './contact.module.css';

export default function ContactDetail({ id, now, close }: { id: string; now: number; close(): void }) {
  const { contacts } = usePreviewAccount();
  const detail = contacts.detail(id);
  const input = useRef<HTMLInputElement>(null);
  const { notify, contextHolder } = useFeedbackMessage();
  if (!detail)
    return (
      <ContactModal
        title="访客留言"
        close={close}
        focusPrimary
        actions={
          <Button type="primary" onClick={close}>
            关闭
          </Button>
        }
      >
        留言暂时无法查看，请稍后再试。
      </ContactModal>
    );
  const { entry, process } = detail;
  const { processed } = entry;
  async function copy() {
    const field = input.current;
    if (!field) return;
    try {
      await navigator.clipboard.writeText(field.value);
      if (field.isConnected) notify('success', 'QQ 号已复制');
    } catch {
      if (!field.isConnected) return;
      field.focus({ preventScroll: true });
      field.select();
      notify('warning', '已选中 QQ 号，请手动复制');
    }
  }
  return (
    <ContactModal
      title={
        <span className={s.title}>
          访客留言
          <ContactStatus processed={!!processed} />
        </span>
      }
      close={close}
      focusPrimary={!!processed}
      actions={
        processed ? (
          <Button type="primary" onClick={close}>
            完成
          </Button>
        ) : (
          <>
            <Button onClick={close}>稍后处理</Button>
            <Button type="primary" icon={<Icon name="check" />} disabled={!process} onClick={process}>
              标记为已处理
            </Button>
          </>
        )
      }
    >
      {contextHolder}
      <div className={s.note}>
        <MenuIcon name="clock" />
        {contactTime(entry.createdAt, now)}提交
      </div>
      <div className={s.number}>
        <label>
          QQ 号
          <input
            readOnly
            autoComplete="off"
            ref={input}
            value={entry.qq}
            onClick={(e) => e.currentTarget.select()}
          />
        </label>
        <Button shape="round" icon={<MenuIcon name="copy" />} onClick={copy}>
          复制 QQ 号
        </Button>
      </div>
      <div>
        <strong>留言</strong>
        <div className={s.message}>{entry.message}</div>
      </div>
      <div className={s.note + ' ' + s.handler} role="status">
        <MenuIcon name="members" />
        {processed
          ? processed.name + '已处理 · ' + contactTime(processed.at, now)
          : '通过 QQ 联系后，请标记为已处理，避免其他管理员重复联系。'}
      </div>
    </ContactModal>
  );
}
