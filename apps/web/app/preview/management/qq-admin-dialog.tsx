import { Button, Input } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import { toBeijingPicker } from '@artzoo/domain';
import { errorDetail } from '../client';
import { qqProblem } from '../account/qq-client';
import { usePreviewAccount } from '../profile/preview-account';
import { useOffline, offlineDraft } from '../use-offline';
import { Dialog, Explanation } from './controls';
import {
  adminWriter,
  reasonError,
  registrationErrors,
  type Operation,
  type AdminBoard,
  type Delivery,
  type Outcome
} from './qq-admin';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

export type Edit =
  | { action: 'create' }
  | { action: 'toggle'; id: string; version: number; enabled: boolean }
  | { action: 'resolve'; id: string; fence: number };

type Query = { data?: AdminBoard; loading: boolean; error?: string; refresh(): void };

export function useAdminPost(query: Query, success: (message: string) => void) {
  const { access, management } = usePreviewAccount();
  const [write] = useState(() => adminWriter(access.accountId));
  const [busy, pending] = useState(false);
  const [problem, fail] = useState('');
  const active = useRef<AbortController>(null);
  const offline = useOffline();
  const disabled = offline || busy || query.loading || !query.data;
  useEffect(() => () => active.current?.abort(), []);

  async function save(request: Operation, message: string) {
    if (active.current || disabled || !query.data || !navigator.onLine) return;
    const task = new AbortController();
    active.current = task;
    pending(true);
    fail('');
    try {
      await write(access, query.data, request);
      if (task.signal.aborted) return;
      success(message);
      query.refresh();
    } catch (error) {
      if (task.signal.aborted) return;
      const { code } = errorDetail(error);
      fail(
        code === 'CONFLICT' && request.action === 'create'
          ? '该群或名称可能已登记，请核对群设置。'
          : qqProblem(code)
      );
      if (['NOT_FOUND', 'CONFLICT'].includes(code)) query.refresh();
    } finally {
      if (!task.signal.aborted) {
        if (request.action === 'resolve') management.tasks.refresh();
        active.current = null;
        pending(false);
      }
    }
  }
  return { busy, disabled, problem, offline, save, clear: () => fail('') };
}

export function deliveryLabel(item: Delivery, data: AdminBoard) {
  const group = data.groups.find((g) => g.id === item.groupId)?.name;
  return [
    group ?? '原群已不可用',
    item.kind,
    toBeijingPicker(item.startedAt, 'second').replace('T', ' ') + '（北京时间）'
  ].join(' · ');
}

const results = { SENT: '已送达', CLOSED: '关闭记录' } as const;

export function AdminDialog({
  edit,
  query,
  close,
  done
}: {
  edit: Edit;
  query: Query;
  close(): void;
  done(message: string): void;
}) {
  const { data, loading, error, refresh } = query;
  const { busy, disabled, offline, save, problem, clear } = useAdminPost(query, done);
  const [mode] = useState(data?.mode);
  const [name, rename] = useState('');
  const [openId, assign] = useState('');
  const [outcome, choose] = useState<Outcome>();
  const [reason, explain] = useState('');
  const [confirmed, confirm] = useState(false);
  const [checked, check] = useState(false);
  const fields = useRef<HTMLDivElement>(null);
  const id = useId();
  const errors = registrationErrors(name, openId);
  const invalidReason = reasonError(reason);
  const group =
    edit.action === 'toggle' && data?.groups.find((g) => g.id === edit.id && g.version === edit.version);
  const delivery =
    edit.action === 'resolve' && data?.unknown.find((d) => d.id === edit.id && d.fence === edit.fence);
  const stale =
    !!data &&
    (data.mode !== mode ||
      (edit.action === 'resolve' ? !delivery : data.mode === 'off' || (edit.action === 'toggle' && !group)));
  const title =
    edit.action === 'create'
      ? '登记群'
      : edit.action === 'resolve'
        ? '核实投递'
        : edit.enabled
          ? '启用群'
          : '停用群';
  const invalid =
    edit.action === 'create'
      ? errors.name || errors.groupOpenId
      : edit.action === 'resolve' && (!outcome || invalidReason || !confirmed);

  function submit() {
    if (stale || disabled) return;
    check(true);
    if (invalid) {
      requestAnimationFrame(() =>
        fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      );
      return;
    }
    if (edit.action === 'create') {
      void save({ action: 'create', name, groupOpenId: openId }, '群已登记，请按需启用。');
    } else if (edit.action === 'toggle') {
      void save({ ...edit, confirmed: true }, edit.enabled ? '群已启用，主动通知保持关闭。' : '已停用该群。');
    } else if (outcome && confirmed) {
      void save(
        { ...edit, outcome, reason, confirmed },
        outcome === 'SENT' ? '已记录送达结果。' : '已关闭投递记录。'
      );
    }
  }
  return (
    <Dialog
      title={title}
      covered={busy}
      close={close}
      actions={
        <>
          <Button disabled={busy} onClick={close}>
            {stale ? '关闭' : '取消'}
          </Button>
          {!stale && (
            <Button
              type="primary"
              danger={edit.action === 'toggle' && !edit.enabled}
              loading={busy}
              disabled={disabled}
              onClick={submit}
            >
              {edit.action === 'resolve'
                ? '确认记录'
                : edit.action === 'toggle'
                  ? '确认' + title
                  : '确认登记'}
            </Button>
          )}
        </>
      }
    >
      {offline && <p role="status">{offlineDraft}</p>}
      {error && (
        <p role="alert">
          无法读取群设置。
          <Button disabled={offline || loading} onClick={refresh}>
            重试
          </Button>
        </p>
      )}
      {stale ? (
        <p role="alert">记录或群设置已有变化。请关闭后重新核对。</p>
      ) : (
        <div ref={fields} className={s.pair}>
          {edit.action === 'create' && (
            <>
              <section>
                <label htmlFor={id + '-name'}>
                  <strong>群名</strong>
                  <span>{Array.from(name.trim()).length} / 40</span>
                </label>
                <Input
                  id={id + '-name'}
                  value={name}
                  required
                  autoComplete="off"
                  disabled={busy}
                  aria-invalid={checked && !!errors.name}
                  aria-describedby={checked && errors.name ? id + '-error' : undefined}
                  onChange={(event) => {
                    rename(event.target.value);
                    clear();
                  }}
                />
                {checked && errors.name && (
                  <p id={id + '-error'} role="alert" className={p.error}>
                    {errors.name}
                  </p>
                )}
              </section>
              <section>
                <label htmlFor={id + '-open'}>
                  <strong>群 OpenID</strong>
                </label>
                <Input
                  id={id + '-open'}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  value={openId}
                  disabled={busy}
                  aria-invalid={checked && !!errors.groupOpenId}
                  aria-describedby={id + '-help'}
                  onChange={(event) => {
                    assign(event.target.value);
                    clear();
                  }}
                />
                <div id={id + '-help'}>
                  <p>请填写机器人平台提供的群 OpenID，不能填日常 QQ 群号。登记后无法查看。</p>
                  {checked && errors.groupOpenId && (
                    <p role="alert" className={p.error}>
                      {errors.groupOpenId}
                    </p>
                  )}
                </div>
              </section>
              <p className={s.note}>新登记的群默认停用，群通知默认关闭。</p>
            </>
          )}
          {group && edit.action === 'toggle' && (
            <section>
              <strong className={s.text}>
                {title}「{group.name}」
              </strong>
              <p>
                {edit.enabled
                  ? '启用后可在该群绑定和报名。群通知保持关闭，开启后也不会补发旧消息。'
                  : '停用后，该群将不再响应绑定和报名，群通知随之关闭，未使用的绑定密钥失效。已有绑定保留。重新启用不会自动开启通知或补发旧消息。'}
              </p>
            </section>
          )}
          {edit.action === 'resolve' && (
            <>
              {delivery && data && (
                <section className={s.note}>
                  <strong>{deliveryLabel(delivery, data)}</strong>
                  <p>{delivery.summary}</p>
                </section>
              )}
              <section>
                <strong>核实结果</strong>
                <p>先核对群消息。无论选择哪项，都不会再次发送。</p>
                <div role="group" aria-label="核实结果" className={s.quick}>
                  {(['SENT', 'CLOSED'] as const).map((item) => (
                    <Button
                      key={item}
                      disabled={busy}
                      aria-pressed={outcome === item}
                      aria-invalid={checked && !outcome}
                      aria-describedby={checked && !outcome ? id + '-outcome' : undefined}
                      onClick={() => {
                        choose(item);
                        confirm(false);
                        clear();
                      }}
                    >
                      {results[item]}
                    </Button>
                  ))}
                </div>
                {checked && !outcome && (
                  <p id={id + '-outcome'} role="alert" className={p.error}>
                    请选择核实结果。
                  </p>
                )}
              </section>
              <Explanation
                label="核实原因"
                unicode
                value={reason}
                error={checked ? invalidReason : undefined}
                placeholder="请简述核实依据，不要填写群号或个人信息。"
                change={(value) => {
                  if (!busy) {
                    explain(value);
                    confirm(false);
                    clear();
                  }
                }}
              />
              <section>
                <label className={s.confirmStatus}>
                  <input
                    type="checkbox"
                    required
                    disabled={busy || !outcome}
                    checked={confirmed}
                    aria-invalid={checked && !!outcome && !confirmed}
                    aria-describedby={checked && !!outcome && !confirmed ? id + '-confirmation' : undefined}
                    onChange={(event) => {
                      confirm(event.target.checked);
                      clear();
                    }}
                  />
                  我已核对群消息，确认{outcome ? results[outcome] : '核实结果'}。
                </label>
                {checked && !!outcome && !confirmed && (
                  <p id={id + '-confirmation'} className={p.error} role="alert">
                    请确认核实结果。
                  </p>
                )}
              </section>
            </>
          )}
          {problem && (
            <p className={p.error} role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </Dialog>
  );
}
