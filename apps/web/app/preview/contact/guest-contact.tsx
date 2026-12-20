'use client';

import { useOffline, offlineDraft } from '../use-offline';
import { Button, Input } from 'antd';
import { useId, useRef, useState } from 'react';
import MenuIcon from '../profile/menu-icon';
import { Icon, usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import ContactModal from './contact-modal';
import { guestErrors } from './contact-client';
import { validateContact, type ContactErrors, type Draft } from './preview-contact';
import s from './contact.module.css';

// A phone's keyboard can shrink just the visual viewport while the page stays full height.
function fitKeyboard(form: HTMLFormElement | null) {
  const layer = form?.closest<HTMLElement>('.' + s.viewport);
  const viewport = window.visualViewport;
  if (!form || !layer || !viewport) return;
  const fit = () => {
    const keyboard = viewport.scale === 1 && viewport.height < window.innerHeight - 1;
    layer.toggleAttribute('data-keyboard', keyboard);
    if (keyboard) {
      layer.style.setProperty('--visible-top', viewport.offsetTop + 'px');
      layer.style.setProperty('--visible-height', viewport.height + 'px');
    }
    const field = document.activeElement;
    if (field && form.contains(field)) field.parentElement?.scrollIntoView({ block: 'nearest' });
  };
  form.addEventListener('focusin', fit);
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  return () => {
    form.removeEventListener('focusin', fit);
    viewport.removeEventListener('resize', fit);
    viewport.removeEventListener('scroll', fit);
    layer.removeAttribute('data-keyboard');
  };
}

export default function GuestContact() {
  const offline = useOffline();
  const { dialog, closeAccount } = usePreviewIdentity();
  const {
    contacts: { submit }
  } = usePreviewAccount();
  const [qq, setQQ] = useState('');
  const [message, setMessage] = useState('');
  const [errors, fail] = useState<ContactErrors>({});
  const [state, change] = useState<'ready' | 'sending' | 'sent'>('ready');
  const id = useId();
  const open = dialog === 'contact',
    busy = state === 'sending',
    sent = state === 'sent';

  const attempt = useRef<(Draft & { requestId: string }) | null>(null);
  const sending = useRef(false);

  return (
    <ContactModal
      open={open}
      title="联系我们"
      busy={busy}
      focusPrimary={sent || !!errors.form}
      close={closeAccount}
      afterClose={() => {
        change('ready');
        fail({});
      }}
      actions={
        sent ? (
          <Button type="primary" onClick={closeAccount} className={s.confirm}>
            知道了
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={closeAccount}>
              取消
            </Button>
            <Button type="primary" htmlType="submit" form={id} disabled={busy || offline || !submit}>
              {busy ? '提交中…' : errors.form ? '重新提交' : '提交留言'}
            </Button>
          </>
        )
      }
    >
      {sent ? (
        <div className={s.success} role="status">
          <MenuIcon name="sent" />
          <strong>留言已收到</strong>
          <p>管理员会通过 QQ 联系你，请留意好友申请。</p>
        </div>
      ) : (
        <form
          ref={fitKeyboard}
          id={id}
          className={s.form}
          aria-busy={busy}
          autoComplete="off"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            if (offline || busy || sending.current || !submit) return;
            const form = event.currentTarget;
            const errors = validateContact({ qq, message });
            fail(errors);
            if (errors.qq || errors.message) {
              form.querySelector<HTMLElement>(errors.qq ? 'input' : 'textarea')?.focus();
              return;
            }
            const draft = { qq: qq.trim(), message: message.trim() };
            sending.current = true;
            change('sending');
            try {
              if (attempt.current?.qq !== draft.qq || attempt.current.message !== draft.message) {
                attempt.current = { ...draft, requestId: crypto.randomUUID() };
              }
              await submit(draft, attempt.current.requestId);
              attempt.current = null;
              setQQ('');
              setMessage('');
              change('sent');
            } catch (reason) {
              const feedback = guestErrors(reason);
              fail(feedback);
              if (feedback.qq || feedback.message)
                form.querySelector<HTMLElement>(feedback.qq ? 'input' : 'textarea')?.focus();
              change('ready');
            } finally {
              sending.current = false;
            }
          }}
        >
          <p>
            想加入部队，或有事想聊？<span>留下 QQ 号，我们会主动联系你。</span>
          </p>
          <div>
            <label htmlFor={id + '-qq'}>QQ 号</label>
            <Input
              id={id + '-qq'}
              inputMode="numeric"
              autoComplete="off"
              required
              aria-invalid={!!errors.qq}
              aria-describedby={id + '-qq-error ' + id + '-privacy'}
              readOnly={busy}
              placeholder="请输入 QQ 号"
              value={qq}
              onChange={(e) => {
                setQQ(e.target.value);
                fail({ message: errors.message });
              }}
              onPressEnter={(e) => {
                if (e.nativeEvent.isComposing) return;
                e.preventDefault();
                e.currentTarget.form?.querySelector('textarea')?.focus();
              }}
            />
            <div className={s.error} id={id + '-qq-error'} role="alert">
              {errors.qq}
            </div>
          </div>
          <div>
            <div className={s.caption}>
              <label htmlFor={id + '-message'}>留言</label>
              <small>{message.length} / 500</small>
            </div>
            <Input.TextArea
              id={id + '-message'}
              required
              autoComplete="off"
              aria-invalid={!!errors.message}
              aria-describedby={id + '-message-error ' + id + '-privacy'}
              rows={4}
              maxLength={500}
              readOnly={busy}
              placeholder="可以说说想了解的事，或方便联系的时间。"
              value={message}
              onChange={(e) => {
                setMessage(e.target.value);
                fail({ qq: errors.qq });
              }}
            />
            <div className={s.error} id={id + '-message-error'} role="alert">
              {errors.message}
            </div>
          </div>
          <div className={s.note} id={id + '-privacy'}>
            <Icon name="lock" />
            仅管理员可见
          </div>
          {offline && <p role="status">{offlineDraft}</p>}
          {!offline && errors.form && (
            <div className={s.error} role="alert">
              {errors.form}
            </div>
          )}
        </form>
      )}
    </ContactModal>
  );
}
