import { Button } from 'antd';
import PreviewImage from '../preview-image';
import { useState } from 'react';
import { CollectionSearch } from '../../../components/collection-controls';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Choices, Dialog, Records, Tag, usePanel } from './controls';
import { canAdjust, duties, searchMembers, type ManagedMember } from './members';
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
  save
}: {
  member: ManagedMember;
  close(): void;
  save(next: ManagedMember): void;
}) {
  const { viewerId } = usePreviewAccount();
  const editable = canAdjust(viewerId, member);
  const [next, set] = useState(member);
  const [confirm, review] = useState(false);
  const disabled = next.disabled;
  const state = (off: boolean) => (off ? '停用' : '正常');
  const changes = [
    ['参与身份', member.membership, next.membership],
    ['管理职责', duties[member.role], duties[next.role]],
    ['账号状态', state(member.disabled), state(disabled)]
  ].filter(([, before, after]) => before !== after);
  const account = disabled !== member.disabled;
  const title = account
    ? disabled
      ? '停用账号？'
      : '恢复账号？'
    : changes.length > 1
      ? '确认调整成员信息？'
      : next.role !== member.role
        ? next.role === 'ADMIN'
          ? '设为管理员？'
          : '解除管理职责？'
        : '确认调整参与身份？';
  const duty = next.role === 'ADMIN' ? '可处理申诉和留言、管理公告。' : '不能进入管理中心。';
  const hint = disabled
    ? member.disabled
      ? '账号已停用，恢复后可以重新登录。'
      : '停用后无法登录，原有记录会保留。'
    : member.disabled
      ? '恢复后可以重新登录。'
      : '成员可以正常登录。';
  const options = [
    {
      label: '参与身份',
      value: next.membership,
      items: ['正式成员', '其他亲友'],
      hint: membershipHint(next.membership),
      change: (membership: string) => set({ ...next, membership })
    },
    {
      label: '管理职责',
      value: duties[next.role],
      items: ['无', '管理员'],
      hint: duty,
      change: (role: string) => set({ ...next, role: role === '管理员' ? 'ADMIN' : 'NONE' })
    },
    {
      label: '账号状态',
      value: state(disabled),
      items: ['正常', '停用'],
      hint,
      change: (status: string) => set({ ...next, disabled: status === '停用' })
    }
  ];
  return (
    <Dialog
      title={confirm ? title : '成员信息'}
      close={close}
      actions={
        !editable ? undefined : confirm ? (
          <>
            <Button onClick={() => review(false)}>返回修改</Button>
            <Button type="primary" danger={account && disabled} onClick={() => save(next)}>
              {account && changes.length === 1 ? (disabled ? '确认停用' : '确认恢复') : '确认调整'}
            </Button>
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
      <div className={s.line + ' ' + s.note}>
        <Identity member={member} />
      </div>
      {confirm ? (
        <>
          <dl className={p.facts}>
            {changes.map(([label, before, after]) => (
              <div className={s.pair} key={label}>
                <dt>{label}</dt>
                <dd>
                  {before} → {after}
                </dd>
              </div>
            ))}
          </dl>
          <p>
            {account || disabled ? hint : next.role !== member.role ? duty : membershipHint(next.membership)}
          </p>
        </>
      ) : (
        <>
          {options.map((option) => (
            <section className={s.setting} key={option.label}>
              <div className={s.field}>
                <strong>{option.label}</strong>
                {editable ? (
                  <Choices
                    label={option.label}
                    options={option.items}
                    value={option.value}
                    choose={option.change}
                  />
                ) : (
                  <strong>{option.value}</strong>
                )}
              </div>
              {editable && <p>{option.hint}</p>}
            </section>
          ))}
          {!editable && (
            <p>{viewerId === member.id ? '不能调整自己的身份、职责或账号状态。' : '不能调整超级管理员。'}</p>
          )}
        </>
      )}
    </Dialog>
  );
}

export default function Members() {
  const { roster, adjust, viewerId } = usePreviewAccount();
  const [view, choose] = useState('成员身份');
  const [query, search] = useState('');
  const { selected, open, success, failure, contextHolder } = usePanel<ManagedMember>();
  const members = searchMembers(roster(), query);
  const tabs = <Choices label="成员与邀请" options={['邀请链接', '成员身份']} value={view} choose={choose} />;
  if (view === '邀请链接') return <Invitations tabs={tabs} />;
  return (
    <>
      {contextHolder}
      <div className={[s.tools, directory.filters, daily.searchField].join(' ')}>
        {tabs}
        <CollectionSearch
          query={query}
          searchLabel="搜索昵称、服务器或职责"
          placeholder="昵称、服务器或职责"
          maxLength={80}
          onQueryChange={search}
          onSearch={search}
          onClear={() => search('')}
        />
      </div>
      <Records
        label="成员列表"
        items={members}
        key={query}
        size={6}
        empty={
          <>
            <p>没有找到匹配的成员</p>
            <span>试试其他昵称、服务器或职责。</span>
            <Button onClick={() => search('')}>清空搜索</Button>
          </>
        }
      >
        {(m) => (
          <button
            type="button"
            key={m.id}
            className={s.row + ' ' + s.person}
            aria-haspopup="dialog"
            onClick={() => open(m)}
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
      {selected && (
        <EditMember
          member={selected}
          close={() => open(undefined)}
          save={async (next) => {
            const problem = await adjust(next.id, next);
            if (problem) return failure(problem);
            open(undefined);
            success('已更新' + next.name + '的成员信息');
          }}
        />
      )}
    </>
  );
}
