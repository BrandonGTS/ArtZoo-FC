import { toBeijingParts, toBeijingPicker } from '@artzoo/domain';
import { useInvitations } from './use-management';
import { errorDetail } from '../client';
import { Button, ConfigProvider, DatePicker } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import 'dayjs/locale/zh-cn';
import '../../../components/activities/activity-publisher.css';
import { createPortal } from 'react-dom';
import { useLeavingPanel, usePanelReady } from './tab-panels';
import { useRef, useState } from 'react';
import { useInboxClock } from '../contact/use-preview-contacts';
import { formatPreviewDateTime } from '../preview-format';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAccount } from '../profile/preview-account';
import { Choices, Dialog, Explanation, NewButton, Records, SectionIcon, Tag, usePanel } from './controls';
import {
  day,
  invitationStatus,
  invitationUsage,
  invitationUrl,
  inviteExpiry,
  revokeError,
  type Invitation,
  type InviteDraft
} from './desk';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

dayjs.extend(utc);
const before = (end: number) => Array.from({ length: end }, (_, index) => index);

export const membershipHint = (membership: string) =>
  membership === '正式成员'
    ? '可报名、发起活动和抽奖，也可以发布心愿。'
    : '可报名和互动，不能发起活动、抽奖或发布心愿。';

type Desk = ReturnType<typeof useInvitations>;

// Keep one receipt for an unchanged submission, including a retry after a lost response.
function useInviteCommand() {
  const attempt = useRef<{ payload: string; id: string } | undefined>(undefined);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  async function submit(payload: object, write: (requestId: string) => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      const key = JSON.stringify(payload);
      if (attempt.current?.payload !== key) attempt.current = { payload: key, id: crypto.randomUUID() };
      await write(attempt.current.id);
    } catch (error) {
      setProblem(errorDetail(error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  return { busy, problem, setProblem, submit };
}

function Create({
  desk,
  now,
  close,
  created
}: {
  desk: Desk;
  now: number;
  close(): void;
  created(id: string): void;
}) {
  const [draft, change] = useState<InviteDraft>({ membership: '其他亲友', mode: '单次使用', expires: '' });
  const [quick, select] = useState<number>();
  const { busy, problem, setProblem, submit } = useInviteCommand();
  const valid = !!inviteExpiry(draft.expires, now);
  const today = toBeijingPicker(now).slice(0, 10);
  const earliest = dayjs.utc(toBeijingPicker(now + 60_000));
  const error = problem || (draft.expires && !valid ? '请选择晚于当前时间的有效期。' : '');
  function update(next: Partial<InviteDraft>) {
    if (busy) return;
    setProblem(undefined);
    change({ ...draft, ...next });
  }
  function date(expires: string, days?: number) {
    update({ expires });
    select(days);
  }
  function create() {
    if (!inviteExpiry(draft.expires, Date.now())) return setProblem('请选择晚于当前时间的有效期。');
    void submit(draft, async (requestId) => created((await desk.create(draft, requestId)).id));
  }
  return (
    <Dialog
      title="创建邀请链接"
      covered={busy}
      close={close}
      actions={
        <>
          <Button disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="primary" disabled={!valid || busy} loading={busy} onClick={create}>
            创建链接
          </Button>
        </>
      }
    >
      <section inert={busy}>
        <div className={s.field}>
          <strong>受邀身份</strong>
          <Choices
            label="受邀身份"
            options={['其他亲友', '正式成员']}
            value={draft.membership}
            choose={(membership) => update({ membership })}
          />
        </div>
        <p>{membershipHint(draft.membership)}</p>
      </section>
      <section inert={busy}>
        <div className={s.field}>
          <strong>使用次数</strong>
          <Choices
            label="使用次数"
            options={['单次使用', '多次使用']}
            value={draft.mode}
            choose={(mode) => update({ mode })}
          />
        </div>
        <p>
          {draft.mode === '单次使用'
            ? '一人注册成功后，链接自动失效。'
            : '到期前，多人可通过同一条链接注册。'}
        </p>
      </section>
      <section inert={busy}>
        <label htmlFor="invite-expiry">
          <strong>有效至</strong>
          <span>北京时间</span>
        </label>
        <ConfigProvider locale={zhCN} theme={{ token: { fontFamily: 'var(--artzoo-body-font)' } }}>
          <DatePicker
            id="invite-expiry"
            className={s.expiryPicker}
            value={draft.expires ? dayjs.utc(draft.expires) : null}
            placeholder="选择日期和时间"
            showTime={{ format: 'HH:mm', defaultOpenValue: earliest }}
            format="YYYY-MM-DD HH:mm"
            needConfirm
            inputReadOnly
            showNow={false}
            disabled={busy}
            minDate={earliest.startOf('day')}
            cellRender={(date, { type, originNode }) =>
              type === 'date' && dayjs.isDayjs(date) && date.format('YYYY-MM-DD') === today ? (
                <div aria-current="date">{originNode}</div>
              ) : (
                originNode
              )
            }
            defaultPickerValue={draft.expires ? dayjs.utc(draft.expires) : earliest}
            disabledTime={(value) =>
              value?.isSame(earliest, 'day')
                ? {
                    disabledHours: () => before(earliest.hour()),
                    disabledMinutes: (hour) => (hour === earliest.hour() ? before(earliest.minute()) : [])
                  }
                : {}
            }
            classNames={{ popup: { root: 'activity-publisher-date-popup ' + s.expiryPopup } }}
            getPopupContainer={(trigger) => trigger.closest<HTMLElement>('.ant-modal-wrap') ?? document.body}
            popupAlign={{
              offset: [0, 0],
              overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true }
            }}
            onChange={(value) => date(value?.format('YYYY-MM-DDTHH:mm') ?? '')}
            aria-invalid={!!draft.expires && !valid}
            aria-required
            aria-describedby={error ? 'invite-expiry-error' : undefined}
          />
        </ConfigProvider>
        <div role="group" aria-label="快捷有效期" className={s.quick}>
          {[1, 7, 30].map((days) => (
            <Button
              shape="round"
              key={days}
              aria-pressed={quick === days}
              onClick={() => date(toBeijingPicker(Date.now() + days * day), days)}
            >
              {days === 1 ? '24 小时' : days + ' 天'}
            </Button>
          ))}
        </div>
        {error && (
          <p id="invite-expiry-error" className={p.error} role="alert">
            {error}
          </p>
        )}
      </section>
    </Dialog>
  );
}

type Selection =
  'create' | { id: string; created?: boolean; manual?: boolean; copied?: boolean; revoking?: number };

function Revoke({
  desk,
  item,
  version,
  now,
  close,
  done
}: {
  desk: Desk;
  item: Invitation;
  version: number;
  now: number;
  close(): void;
  done(): void;
}) {
  const [reason, change] = useState('');
  const { busy, problem, setProblem, submit } = useInviteCommand();
  const invalid = revokeError(reason);
  const changed = version !== item.version || invitationStatus(item, now) !== '可使用';
  function revoke() {
    if (changed || invalid || desk.error || busy) return;
    if (invitationStatus(item, Date.now()) !== '可使用') return setProblem('这条链接已失效。');
    void submit({ id: item.id, version, reason: reason.trim() }, async (requestId) => {
      try {
        await desk.revoke(item, reason, requestId);
      } catch (error) {
        if (errorDetail(error).code === 'CONFLICT') await desk.refresh();
        throw error;
      }
      done();
    });
  }
  return (
    <Dialog
      title="确认撤回邀请链接？"
      close={close}
      covered={busy}
      actions={
        <>
          <Button disabled={busy} onClick={close}>
            返回
          </Button>
          <Button
            type="primary"
            danger
            disabled={busy || changed || !!invalid || !!desk.error}
            loading={busy}
            onClick={revoke}
          >
            确认撤回
          </Button>
        </>
      }
    >
      <p>
        {item.membership} · {item.mode} · 已用 {item.uses} 次
      </p>
      <p>撤回后链接立即失效，已注册的账号不受影响。此操作无法撤销。</p>
      <div inert={busy}>
        <Explanation
          label="撤回原因（选填）"
          unicode
          required={false}
          placeholder="可填写撤回原因"
          value={reason}
          change={(value) => {
            setProblem(undefined);
            change(value);
          }}
          error={reason ? invalid : undefined}
        />
      </div>
      {changed ? (
        <p role="alert" className={p.error}>
          邀请状态已更新，请返回详情核对。
        </p>
      ) : (
        (problem || desk.error) && (
          <p role="alert" className={p.error}>
            {problem || desk.error}
          </p>
        )
      )}
    </Dialog>
  );
}

const link = (item: Invitation, now: number) => invitationUrl(item, window.location.origin, now);

export default function Invitations({ actions }: { actions: HTMLDivElement | null }) {
  const { access } = usePreviewAccount();
  const leaving = useLeavingPanel();
  const desk = useInvitations(access, leaving);
  usePanelReady(desk.loading && !desk.error);
  const { invites } = desk;
  const { selected, open, success, failure, contextHolder } = usePanel<Selection>();
  const now = useInboxClock(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const copying = useRef(false);
  const [copyId, setCopyId] = useState<string>();
  if (!access.superAdmin) return null;
  const time = (at: number) =>
    (toBeijingParts(at).year === toBeijingParts(now).year ? '' : toBeijingParts(at).year + '年') +
    formatPreviewDateTime(at).label;
  const state = (item: Invitation) => invitationStatus(item, now);
  const status = (item: Invitation) => (
    <Tag tone={state(item) === '可使用' ? 'good' : 'muted'}>{state(item)}</Tag>
  );

  async function copy(item: Invitation, trigger: HTMLElement) {
    if (copying.current || !link(item, now)) return;
    copying.current = true;
    setCopyId(item.id);
    try {
      // A link can be consumed or revoked in another tab while this list is open.
      const rows = await desk.refresh();
      if (!trigger.isConnected || trigger.closest('[inert]')) return;
      const current = rows?.find((row) => row.id === item.id);
      const url = current && invitationUrl(current, window.location.origin);
      if (!url) return failure(rows ? '链接已失效，无法复制。' : '暂时无法确认链接状态，请重试。');
      try {
        await navigator.clipboard.writeText(url);
        if (!trigger.isConnected || trigger.closest('[inert]')) return;
        if (selected && selected !== 'create') open({ ...selected, manual: false, copied: true });
        else success('邀请链接已复制');
      } catch {
        if (!trigger.isConnected || trigger.closest('[inert]')) return;
        open({ id: item.id, created: selected && selected !== 'create' && selected.created, manual: true });
        requestAnimationFrame(() => {
          if (field.current?.value !== url) return;
          field.current.focus();
          field.current.select();
        });
      }
    } finally {
      copying.current = false;
      setCopyId(undefined);
    }
  }
  const button = (item: Invitation, primary = false) => (
    <Button
      type={primary ? 'primary' : 'default'}
      shape="round"
      icon={<MenuIcon name="copy" />}
      loading={copyId === item.id}
      disabled={!!copyId || !link(item, now)}
      aria-label={'复制链接 · ' + item.membership + ' · ' + item.id}
      onClick={(e) => void copy(item, e.currentTarget)}
    >
      复制链接
    </Button>
  );
  const close = () => open(undefined);
  const current = selected && selected !== 'create' ? invites.find((i) => i.id === selected.id) : undefined;
  const url = current && link(current, now);
  const retry = desk.error && (
    <p role="alert" className={p.error}>
      {desk.error} <Button onClick={() => void desk.refresh()}>重试</Button>
    </p>
  );
  return (
    <>
      {contextHolder}
      {actions &&
        !leaving &&
        !desk.loading &&
        !desk.error &&
        createPortal(<NewButton onClick={() => open('create')}>创建链接</NewButton>, actions)}
      {retry}
      <Records
        items={invites}
        key={invites.length}
        label="邀请链接"
        empty={desk.loading ? '正在加载邀请链接…' : desk.error ? '邀请列表暂不可用' : '还没有创建邀请链接'}
      >
        {(item) => (
          <article className={s.row + ' ' + s.invite} key={item.id}>
            <button
              type="button"
              className={s.details}
              aria-haspopup="dialog"
              onClick={() => open({ id: item.id })}
            >
              <SectionIcon name="copy" />
              <span className={s.text}>
                <span className={s.line}>
                  <strong>{item.membership}邀请</strong>
                  {status(item)}
                </span>
                <span className={s.line}>
                  <span>{invitationUsage(item)}</span>
                  <span className={s.expiry}>
                    {item.revokedAt
                      ? time(item.revokedAt) + ' 已撤回'
                      : state(item) === '已使用' && item.usedAt
                        ? time(item.usedAt) + ' 已使用'
                        : time(item.expiresAt) + (state(item) === '已过期' ? ' 已到期' : ' 到期')}
                  </span>
                </span>
                <small>{link(item, now) ? '查看完整邀请链接' : '查看邀请详情'}</small>
              </span>
            </button>
            {button(item)}
          </article>
        )}
      </Records>
      {selected === 'create' ? (
        <Create desk={desk} now={now} close={close} created={(id) => open({ id, created: true })} />
      ) : selected && !current ? (
        <Dialog title="邀请链接" close={close}>
          <p role="status">此邀请已无法查看，请返回列表。</p>
        </Dialog>
      ) : (
        selected &&
        current &&
        (selected.revoking !== undefined ? (
          <Revoke
            desk={desk}
            item={current}
            version={selected.revoking}
            now={now}
            close={() => open({ id: current.id })}
            done={() => {
              open({ id: current.id });
              success('邀请链接已撤回');
            }}
          />
        ) : (
          <Dialog
            title={
              <span className={s.line}>
                {selected.created ? '邀请链接已创建' : '邀请链接'}
                {status(current)}
              </span>
            }
            close={close}
            covered={!!copyId}
            actions={
              <>
                <Button disabled={!!copyId} onClick={close}>
                  {selected.created ? '完成' : '关闭'}
                </Button>
                {url && button(current, true)}
              </>
            }
          >
            {retry}
            {url && (
              <section>
                <label htmlFor="invite-link">
                  <strong>邀请链接</strong>
                </label>
                <textarea
                  readOnly
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="完整邀请链接"
                  id="invite-link"
                  className={s.date}
                  rows={3}
                  ref={field}
                  onClick={(e) => e.currentTarget.select()}
                  value={url}
                />
                {selected.manual && <p role="status">已选中链接，请手动复制。</p>}
                {selected.copied && <p role="status">邀请链接已复制</p>}
              </section>
            )}
            <dl className={p.facts}>
              <dt>受邀身份</dt>
              <dd>{current.membership}</dd>
              <dt>使用次数</dt>
              <dd>{invitationUsage(current)}</dd>
              <dt>有效至</dt>
              <dd>{time(current.expiresAt)}</dd>
              <dt>创建人</dt>
              <dd>{current.author}</dd>
              <dt>创建时间</dt>
              <dd>{time(current.createdAt)}</dd>
              {current.usedAt != null && (
                <>
                  <dt>使用时间</dt>
                  <dd>{time(current.usedAt)}</dd>
                </>
              )}
              {current.revokedAt != null && (
                <>
                  <dt>撤回时间</dt>
                  <dd>{time(current.revokedAt)}</dd>
                </>
              )}
            </dl>
            {url ? (
              <div className={s.field}>
                <small>请单独发给受邀人，勿公开分享。</small>
                <Button
                  danger
                  disabled={!!copyId}
                  onClick={() => open({ id: current.id, revoking: current.version })}
                >
                  撤回链接
                </Button>
              </div>
            ) : (
              !desk.error && <p role="status">此链接已失效，不能再用于注册。</p>
            )}
          </Dialog>
        ))
      )}
    </>
  );
}
