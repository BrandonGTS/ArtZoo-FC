'use client';

import { Button } from 'antd';
import { useRef, useState } from 'react';
import { errorDetail } from '../client';
import { useOffline } from '../use-offline';
import { createContactProcessor } from './contact-client';
import { useContactDetail } from './use-preview-contacts';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import MenuIcon from '../profile/menu-icon';
import { ContactStatus, Icon, useInbox, usePreviewAccount } from '../profile/preview-account';
import ContactModal from './contact-modal';
import { contactTime } from './preview-contact';
import s from './contact.module.css';

export default function ContactDetail({ id, now, close }: { id: string; now: number; close(): void }) {
  const { contacts, viewerId, access, management } = usePreviewAccount();
  const { refresh: refreshInbox } = useInbox();
  const detail = useContactDetail(viewerId, access.admin, id);
  const { data: entry } = detail;
  const offline = useOffline();
  const input = useRef<HTMLInputElement>(null);
  const { notify, contextHolder } = useFeedbackMessage();
  const [save] = useState(createContactProcessor);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState<string>();
  const [confirmed, confirm] = useState<number>();
  const [removed, setRemoved] = useState(false);
  if (!entry || removed) {
    const loading = !removed && detail.loading;
    const retry = !removed && !!detail.error && detail.code !== 'NOT_FOUND';
    return (
      <ContactModal
        title="访客留言"
        close={close}
        focusPrimary={!loading}
        actions={
          <>
            <Button disabled={busy} type={retry ? 'default' : 'primary'} onClick={close}>
              关闭
            </Button>
            {retry && (
              <Button type="primary" disabled={busy || offline || loading} onClick={detail.retry}>
                {detail.blocked ? '重新确认' : '重试'}
              </Button>
            )}
          </>
        }
        busy={busy}
      >
        {loading ? (
          <p role="status">正在加载留言…</p>
        ) : (
          <p role="alert">
            {removed
              ? '这条留言已移除。'
              : offline
                ? '网络已断开，请联网后重试。'
                : (detail.error ?? '暂时无法查看这条留言。')}
          </p>
        )}
      </ContactModal>
    );
  }
  const { processed } = entry;
  const waiting = !processed && confirmed === entry.version;
  function refresh() {
    detail.refresh();
    contacts.refresh();
    management.tasks.refresh();
    refreshInbox();
  }
  async function process() {
    if (!entry || processed || waiting || offline || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    fail(undefined);
    try {
      await save(entry);
      confirm(entry.version);
      refresh();
    } catch (reason) {
      const { code, message } = errorDetail(reason);
      fail(message);
      if (code === 'NOT_FOUND') setRemoved(true);
      if (code === 'CONFLICT' || code === 'NOT_FOUND') {
        confirm(entry.version);
        refresh();
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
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
      busy={busy}
      focusPrimary={!!processed && !busy}
      actions={
        processed ? (
          <Button type="primary" disabled={busy} onClick={close}>
            完成
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={close}>
              稍后处理
            </Button>
            {waiting ? (
              <Button type="primary" disabled={offline || detail.loading} onClick={detail.refresh}>
                {detail.loading ? '正在更新…' : '刷新处理状态'}
              </Button>
            ) : (
              <Button
                type="primary"
                icon={<Icon name="check" />}
                loading={busy}
                disabled={offline || busy}
                onClick={process}
              >
                标记为已处理
              </Button>
            )}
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
      {error && (
        <div role="alert" className={s.error}>
          {error}
        </div>
      )}
      {offline && <p role="status">网络已断开，请联网后重试。</p>}
      <div className={s.note + ' ' + s.handler} role="status">
        <MenuIcon name="members" />
        {processed
          ? processed.name + '已处理 · ' + contactTime(processed.at, now)
          : waiting
            ? '正在确认处理结果，请勿重复联系。'
            : '通过 QQ 联系后，请标记为已处理，避免其他管理员重复联系。'}
      </div>
    </ContactModal>
  );
}
