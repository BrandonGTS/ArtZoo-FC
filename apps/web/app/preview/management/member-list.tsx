import { Button } from 'antd';
import PreviewImage from '../preview-image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiWrite, errorDetail, sessionInvalid } from '../client';
import { usePreviewIdentity } from '../profile/preview-identity';
import TabPanels, { usePanelReady } from './tab-panels';
import { useManagedMembers } from './use-management';
import MemberHistory, { Changes } from './member-history';
import MemberStatus from './member-status';
import { CollectionSearch } from '../../../components/collection-controls';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Choices, Dialog, Explanation, Records, Tag, usePanel } from './controls';
import {
  canAdjust,
  canChangeStatus,
  duties,
  memberChanges,
  memberReasonError,
  memberUpdate,
  searchMembers,
  type ManagedMember,
  type MemberSettings
} from './members';
import Invitations, { membershipHint } from './invitations';
import directory from '../members/members.module.css';
import daily from '../daily/daily-preview.module.css';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

function Identity({ member, self }: { member: ManagedMember; self?: boolean }) {
  return (
    <>
      <PreviewImage avatarSize={44} className={s.avatar} src={member.avatar} alt="" />
      <span className={s.text}>
        <strong>
          {member.name}
          {self && <small> 我</small>}
        </strong>
        <span>{member.location.join(' · ')}</span>
      </span>
    </>
  );
}

function EditMember({
  member,
  close,
  saved,
  reload
}: {
  member: ManagedMember;
  close(): void;
  saved(): void;
  reload(): void;
}) {
  const { access } = usePreviewAccount();
  const editable = canAdjust(access, member);
  const [next, set] = useState<MemberSettings>({
    membership: member.membership,
    role: member.role,
    disabled: member.disabled
  });
  const [confirm, review] = useState(false);
  const [status, showStatus] = useState(false);
  const [reason, change] = useState('');
  const [problem, fail] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const command = useRef<{ key: string; id: string } | undefined>(undefined);
  const panel = useRef<HTMLDivElement>(null);
  const reasonField = useRef<HTMLDivElement>(null);
  const changes = memberChanges(member, next);
  const payload = memberUpdate(access, member, next, reason);
  const canEditMembership = editable && member.role === 'NONE' && next.role === 'NONE';
  const canEditRole = editable && member.membership === '正式成员' && next.membership === '正式成员';
  const title =
    next.role !== member.role
      ? next.role === 'ADMIN'
        ? '设为管理员？'
        : '解除管理职责？'
      : '确认调整参与身份？';
  const duty = next.role === 'ADMIN' ? '可处理申诉和留言、管理公告。' : '不能进入管理中心。';
  const self = member.id === access.accountId;
  const blocked = self
    ? '不能调整自己的身份或职责。'
    : member.disabled
      ? '已停用的账号不能调整身份或职责。'
      : '不能调整其他超级管理员。';

  useLayoutEffect(() => {
    if (confirm) reasonField.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [confirm]);

  async function save() {
    if (!confirm || !payload || conflict || sending.current) return;
    sending.current = true;
    setBusy(true);
    fail(undefined);
    try {
      const key = JSON.stringify(payload);
      if (command.current?.key !== key) command.current = { key, id: crypto.randomUUID() };
      const response = await apiWrite<{ id: string; version: number }>(
        'management/members/update',
        { ...payload, expectedViewer: access.accountId },
        command.current.id
      );
      if (!panel.current?.isConnected) return;
      if (response?.id !== member.id || !(response.version > member.version)) {
        setConflict(true);
        fail('无法确认此次调整，请刷新成员信息。');
        return;
      }
      saved();
    } catch (error) {
      if (!panel.current?.isConnected) return;
      const detail = errorDetail(error);
      if (detail.code === 'CONFLICT') setConflict(true);
      fail(detail.message);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const identity = (
    <div className={s.line + ' ' + s.note} ref={panel}>
      <Identity member={member} self={self} />
    </div>
  );
  if (status)
    return (
      <MemberStatus
        member={member}
        identity={identity}
        draft={changes.length > 0}
        back={() => showStatus(false)}
        reload={reload}
        saved={saved}
      />
    );
  return (
    <Dialog
      title={confirm ? title : '成员信息'}
      close={close}
      covered={busy}
      actions={
        !editable ? undefined : confirm ? (
          <>
            <Button
              disabled={busy}
              onClick={() => {
                if (conflict) close();
                else {
                  review(false);
                  fail(undefined);
                }
              }}
            >
              {conflict ? '关闭' : '返回修改'}
            </Button>
            {conflict ? (
              <Button type="primary" onClick={reload}>
                刷新成员信息
              </Button>
            ) : (
              <Button type="primary" disabled={busy || !payload} loading={busy} onClick={() => void save()}>
                确认调整
              </Button>
            )}
          </>
        ) : (
          <>
            <Button onClick={close}>取消</Button>
            <Button type="primary" disabled={!changes.length} onClick={() => review(true)}>
              保存调整
            </Button>
          </>
        )
      }
    >
      {identity}
      {confirm ? (
        <>
          <Changes before={member} after={next} />
          {member.role !== next.role && <p>{duty}</p>}
          {member.membership !== next.membership && <p>{membershipHint(next.membership)}</p>}
          <div ref={reasonField} inert={busy || conflict}>
            <Explanation
              label="调整原因"
              unicode
              placeholder="请填写调整原因"
              value={reason}
              change={(value) => {
                change(value);
                fail(undefined);
              }}
              error={reason ? memberReasonError(reason) : undefined}
            />
          </div>
          {problem && (
            <p role="alert" className={p.error}>
              {problem}
            </p>
          )}
        </>
      ) : (
        <>
          <section className={s.setting}>
            <div className={s.field}>
              <strong>参与身份</strong>
              {canEditMembership ? (
                <Choices
                  label="参与身份"
                  options={['正式成员', '其他亲友'] as const}
                  value={next.membership}
                  choose={(membership) => set({ ...next, membership })}
                />
              ) : (
                <strong>{next.membership}</strong>
              )}
            </div>
            {editable && (
              <p>
                {member.role === 'ADMIN'
                  ? '如需改为其他亲友，请先解除管理职责并保存。'
                  : membershipHint(next.membership)}
              </p>
            )}
          </section>
          <section className={s.setting}>
            <div className={s.field}>
              <strong>管理职责</strong>
              {canEditRole ? (
                <Choices
                  label="管理职责"
                  options={['无', '管理员']}
                  value={duties[next.role]}
                  choose={(label) => set({ ...next, role: label === '管理员' ? 'ADMIN' : 'NONE' })}
                />
              ) : (
                <strong>{duties[next.role]}</strong>
              )}
            </div>
            {editable && (
              <p>{canEditRole ? duty : '只有正式成员能担任管理员。任命前请先保存正式成员身份。'}</p>
            )}
          </section>
          <section className={s.setting}>
            <div className={s.field}>
              <strong>账号状态</strong>
              <div className={s.line}>
                <strong>{member.disabled ? '已停用' : '正常'}</strong>
                {canChangeStatus(access, member) && (
                  <Button danger={!member.disabled} onClick={() => showStatus(true)}>
                    {member.disabled ? '恢复账号' : '停用账号'}
                  </Button>
                )}
              </div>
            </div>
          </section>
          {!editable && <p>{blocked}</p>}
          <MemberHistory memberId={member.id} />
        </>
      )}
    </Dialog>
  );
}

export default function Members() {
  const { access } = usePreviewAccount();
  const { refresh } = usePreviewIdentity();
  const [blocked, deny] = useState(false);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const [view, choose] = useState('成员身份');
  const [query, search] = useState('');
  useEffect(() => {
    // The shared API client revalidates the session. Remove private panels immediately.
    const hide = () => deny(true);
    window.addEventListener(sessionInvalid, hide);
    return () => window.removeEventListener(sessionInvalid, hide);
  }, []);
  if (!access.superAdmin) return null;
  if (blocked)
    return (
      <p role="alert">
        暂时无法确认管理权限。
        <Button
          onClick={async () => {
            const user = await refresh();
            if (user?.membership === '正式成员' && user.role === 'SUPER_ADMIN') deny(false);
          }}
        >
          重新确认
        </Button>
      </p>
    );
  const inviting = view === '邀请链接';
  return (
    <>
      <div className={[s.tools, directory.filters, daily.searchField].join(' ')}>
        <Choices label="成员与邀请" options={['邀请链接', '成员身份']} value={view} choose={choose} />
        {inviting ? (
          <div ref={setActions} />
        ) : (
          <CollectionSearch
            query={query}
            searchLabel="搜索昵称、服务器或职责"
            placeholder="昵称、服务器或职责"
            maxLength={80}
            onQueryChange={search}
            onSearch={search}
            onClear={() => search('')}
          />
        )}
      </div>
      <TabPanels activeKey={view}>
        {inviting ? <Invitations actions={actions} /> : <MemberList query={query} search={search} />}
      </TabPanels>
    </>
  );
}

function MemberList({ query, search }: { query: string; search(value: string): void }) {
  const { access, viewerId } = usePreviewAccount();
  const { items, error, loading, refresh } = useManagedMembers(access);
  const { selected, open, success, contextHolder } = usePanel<string>();
  usePanelReady(loading && !error);
  const members = searchMembers(items, query);
  const current = items.find((row) => row.id === selected);
  const close = () => open(undefined);
  const feedback = loading ? (
    <p role="status">正在加载成员信息…</p>
  ) : error ? (
    <p role="alert" className={p.error}>
      {error} <Button onClick={refresh}>重试</Button>
    </p>
  ) : undefined;
  return (
    <>
      {contextHolder}
      <Records
        label="成员列表"
        items={members}
        key={query}
        size={6}
        empty={
          feedback ??
          (!items.length ? (
            <p>暂无成员。</p>
          ) : (
            <>
              <p>没有找到匹配的成员</p>
              <span>试试其他昵称、服务器或职责。</span>
              <Button onClick={() => search('')}>清空搜索</Button>
            </>
          ))
        }
      >
        {(m) => (
          <button
            type="button"
            key={m.id}
            className={s.row + ' ' + s.person}
            aria-haspopup="dialog"
            onClick={() => open(m.id)}
          >
            <Identity member={m} self={m.id === viewerId} />
            <span className={s.line}>
              <Tag tone={m.membership === '正式成员' ? 'good' : 'friend'}>{m.membership}</Tag>
              {m.role !== 'NONE' && <Tag tone="staff">{duties[m.role]}</Tag>}
              {m.disabled && <Tag tone="alert">已停用</Tag>}
            </span>
            <Chevron />
          </button>
        )}
      </Records>
      {selected &&
        (feedback || !current ? (
          <Dialog title="成员信息" close={close}>
            {feedback ?? <p role="status">此成员已无法查看。</p>}
          </Dialog>
        ) : (
          <EditMember
            key={current.id + ':' + current.version}
            member={current}
            close={close}
            reload={refresh}
            saved={() => {
              close();
              success('已更新' + current.name + '的成员信息');
              refresh();
            }}
          />
        ))}
    </>
  );
}
