import { toBeijingParts, toBeijingPicker } from '@artzoo/domain';
import { errorDetail } from '../client';
import { Button } from 'antd';
import { useRef, useState, type ReactNode } from 'react';
import { useInboxClock } from '../contact/use-preview-contacts';
import { formatPreviewDateTime } from '../preview-format';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAccount } from '../profile/preview-account';
import { Choices, Dialog, NewButton, Records, SectionIcon, Tag, usePanel } from './controls';
import {
  day,
  invitationStatus,
  invitationUrl,
  inviteExpiry,
  type Invitation,
  type InviteDraft
} from './desk';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

export const membershipHint = (membership: string) =>
  membership === '正式成员' ? '可报名和发起活动，也可以发布心愿。' : '可报名和互动，不能发起活动或发布心愿。';

function Create({ now, close, created }: { now: number; close(): void; created(invite: Invitation): void }) {
  const { management } = usePreviewAccount();
  const [draft, change] = useState<InviteDraft>({ membership: '其他亲友', mode: '单次使用', expires: '' });
  const [quick, select] = useState<number>();
  const [expired, fail] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const valid = inviteExpiry(draft.expires, now) && !expired;
  function date(expires: string, days?: number) {
    change({ ...draft, expires });
    select(days);
    fail(false);
  }
  return (
    <Dialog
      title="创建邀请链接"
      close={close}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button
            type="primary"
            disabled={!valid}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setProblem(undefined);
              try {
                created(await management.create(draft));
              } catch (e) {
                setProblem(errorDetail(e).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            创建链接
          </Button>
        </>
      }
    >
      <section>
        <div className={s.field}>
          <strong>受邀身份</strong>
          <Choices
            label="受邀身份"
            options={['其他亲友', '正式成员']}
            value={draft.membership}
            choose={(membership) => change({ ...draft, membership })}
          />
        </div>
        <p>{membershipHint(draft.membership)}</p>
      </section>
      <section>
        <div className={s.field}>
          <strong>使用次数</strong>
          <Choices
            label="使用次数"
            options={['单次使用', '多次使用']}
            value={draft.mode}
            choose={(mode) => change({ ...draft, mode })}
          />
        </div>
        <p>
          {draft.mode === '单次使用'
            ? '一人注册成功后，链接自动失效。'
            : '到期前，多人可通过同一条链接注册。'}
        </p>
      </section>
      <section>
        <label htmlFor="invite-expiry">
          <strong>有效至</strong>
          <span>北京时间</span>
        </label>
        <input
          className={s.date}
          id="invite-expiry"
          type="datetime-local"
          min={toBeijingPicker(now + 60000)}
          value={draft.expires}
          onChange={(e) => date(e.target.value)}
          aria-invalid={!!draft.expires && !valid}
          required
        />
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
        {problem && (
          <p role="alert" className={p.error}>
            {problem}
          </p>
        )}
        {draft.expires && !valid && (
          <p className={p.error} role="alert">
            请选择晚于当前时间的有效期。
          </p>
        )}
      </section>
    </Dialog>
  );
}

type Selection = 'create' | { item: Invitation; created?: boolean; manual?: boolean; copied?: boolean };
const link = (item: Invitation) => invitationUrl(item, window.location.origin);

export default function Invitations({ tabs }: { tabs: ReactNode }) {
  const {
    management: { invites }
  } = usePreviewAccount();
  const { selected, open, success, contextHolder } = usePanel<Selection>();
  const now = useInboxClock(true);
  const field = useRef<HTMLTextAreaElement>(null);
  const time = (at: number) =>
    (toBeijingParts(at).year === toBeijingParts(now).year ? '' : toBeijingParts(at).year + '年') +
    formatPreviewDateTime(at).label;
  const state = (item: Invitation) => invitationStatus(item, now);
  const status = (item: Invitation) => (
    <Tag tone={state(item) === '可使用' ? 'good' : 'muted'}>{state(item)}</Tag>
  );
  const uses = (item: Invitation) =>
    item.mode + (item.mode === '多次使用' ? ' · 已用 ' + item.uses + ' 次' : '');
  async function copy(item: Invitation, trigger: HTMLElement) {
    try {
      await navigator.clipboard.writeText(link(item));
      if (!trigger.isConnected) return;
      if (selected && selected !== 'create') open({ ...selected, manual: false, copied: true });
      else success('邀请链接已复制');
    } catch {
      if (!trigger.isConnected) return;
      open({ item, created: selected && selected !== 'create' && selected.created, manual: true });
      requestAnimationFrame(() => {
        field.current?.focus();
        field.current?.select();
      });
    }
  }
  const button = (item: Invitation, primary = false) => (
    <Button
      type={primary ? 'primary' : 'default'}
      shape="round"
      icon={<MenuIcon name="copy" />}
      aria-label={'复制链接 · ' + item.membership + ' · ' + item.id}
      onClick={(e) => copy(item, e.currentTarget)}
    >
      复制链接
    </Button>
  );
  const close = () => open(undefined);
  const current =
    selected && selected !== 'create'
      ? (invites.find((i) => i.token === selected.item.token) ??
        (selected.created ? selected.item : undefined))
      : undefined;
  return (
    <>
      {contextHolder}
      <div className={s.tools}>
        {tabs}
        <NewButton onClick={() => open('create')}>创建链接</NewButton>
      </div>
      <Records items={invites} key={invites.length} label="邀请链接">
        {(item) => (
          <article className={s.row + ' ' + s.invite} key={item.id}>
            <button type="button" className={s.details} aria-haspopup="dialog" onClick={() => open({ item })}>
              <SectionIcon name="copy" />
              <span className={s.text}>
                <span className={s.line}>
                  <strong>{item.membership}邀请</strong>
                  {status(item)}
                </span>
                <span className={s.line}>
                  <span>{uses(item)}</span>
                  <span className={s.expiry}>
                    {time(item.usedAt ?? item.expiresAt)}&nbsp;
                    {item.usedAt ? '已使用' : state(item) === '已过期' ? '已到期' : '到期'}
                  </span>
                </span>
                <small>{link(item)}</small>
              </span>
            </button>
            {button(item)}
          </article>
        )}
      </Records>
      {selected === 'create' ? (
        <Create now={now} close={close} created={(item) => open({ item, created: true })} />
      ) : (
        selected &&
        current && (
          <Dialog
            title={
              <span className={s.line}>
                {selected.created ? '邀请链接已创建' : '邀请链接'}
                {status(current)}
              </span>
            }
            close={close}
            actions={
              <>
                <Button onClick={close}>{selected.created ? '完成' : '关闭'}</Button>
                {button(current, true)}
              </>
            }
          >
            <section>
              <label htmlFor="invite-link">
                <strong>邀请链接</strong>
              </label>
              <textarea
                readOnly
                spellCheck={false}
                aria-label="完整邀请链接"
                id="invite-link"
                className={s.date}
                rows={3}
                ref={field}
                onClick={(e) => e.currentTarget.select()}
                value={link(current)}
              />
              {selected.manual && <p role="status">已选中链接，请手动复制。</p>}
              {selected.copied && <p role="status">邀请链接已复制</p>}
            </section>
            <dl className={p.facts}>
              <dt>受邀身份</dt>
              <dd>{current.membership}</dd>
              <dt>使用次数</dt>
              <dd>{uses(current)}</dd>
              <dt>有效至</dt>
              <dd>{time(current.expiresAt)}</dd>
              <dt>创建人</dt>
              <dd>{current.author}</dd>
              <dt>创建时间</dt>
              <dd>{time(current.createdAt)}</dd>
              {current.usedAt && (
                <>
                  <dt>使用时间</dt>
                  <dd>{time(current.usedAt)}</dd>
                </>
              )}
            </dl>
            <p>
              {state(current) === '可使用' ? (
                <>
                  请保留此页面，在同一浏览器的新标签页中打开链接。
                  <Button type="link" href={link(current)} target="_blank" rel="noopener noreferrer">
                    预览注册
                  </Button>
                </>
              ) : current.usedAt ? (
                '这条单次链接已使用，复制后也不能再次注册。'
              ) : (
                '这条链接已过期，复制后也不能用于注册。'
              )}
            </p>
          </Dialog>
        )
      )}
    </>
  );
}
