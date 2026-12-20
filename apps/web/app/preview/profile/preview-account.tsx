'use client';

import { createContext, startTransition, useContext, useRef, useState, type ReactNode } from 'react';
import type { Identity } from '@artzoo/domain';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { apiWrite, errorDetail, useAstra } from '../client';
import { readPages } from '../paged-client';
import { useReviews } from '../activity-penalties/use-reviews';
import { useManagement } from '../management/use-management';
import type { DirectoryMember } from '../members/directory';
import { canNavigate } from '../use-offline';
import { previewAccess } from './preview-access';
import { useInboxClock, usePreviewContacts } from '../contact/use-preview-contacts';
import { getStandalonePage, managementPath, myActivitiesPath, penaltiesPath } from '../preview-pages';
import { usePreviewIdentity } from './preview-identity';
import { useFeedbackMessage, FEEDBACK_DURATION_SECONDS } from '../../../components/use-feedback-message';
import AccountDropdown from './account-dropdown';
import { GreetingPicker, useGreetingExchange } from './greeting';
import { greetingNotices } from './greeting-inbox';
import MenuIcon from './menu-icon';
import {
  deliveredNotices,
  initialView,
  setStatus,
  visibleNotices,
  type Status,
  type Notice
} from '../messages/inbox';
import { Received } from '../messages/received';
import home from '../home/home-preview.module.css';
import s from './account.module.css';

export const art = '/artzoo/preview/profile/';
const AccountSettings = dynamic(() => import('../account/account-settings'), { ssr: false });
const blank: DirectoryMember = {
  id: 'anonymous',
  name: '',
  membership: '',
  avatar: '',
  cover: '',
  location: [],
  jobs: [],
  bio: ''
};

function useAccount() {
  const identity = usePreviewIdentity();
  const { logged, user, viewer: accountId } = identity;
  const page = usePathname() + '?' + useSearchParams();
  const [settingsAt, setSettingsAt] = useState<string>();
  if (settingsAt && settingsAt !== page) setSettingsAt(undefined);
  const person: DirectoryMember = user ?? blank;
  const role = user?.role ?? 'NONE';
  const access = previewAccess(accountId, person.membership, role);
  const management = useManagement(access);
  const reviews = useReviews(logged ? accountId : null, access.admin);
  const contacts = usePreviewContacts(accountId, access.admin);
  type Candidate = Pick<DirectoryMember, 'id' | 'name' | 'membership' | 'avatar' | 'location'>;
  const people = useAstra<Candidate[]>(
    logged ? 'members/candidates' : null,
    accountId,
    60000,
    readPages<Candidate>
  );
  const directory = people.data ?? (user ? [person] : []);
  async function refreshPerson() {
    await identity.refresh();
    people.refresh();
  }
  async function saveProfile(command: string, body: { version?: number }, requestId?: string) {
    const saved = await apiWrite<{ version: number }>(command, body, requestId);
    if (!saved || saved.version !== (body.version ?? 0) + 1)
      throw new Error('无法确认保存结果，请刷新后重试。');
    await refreshPerson();
  }
  const community = directory.map(({ id, name, location, avatar }) => ({
    id,
    name,
    location,
    avatar,
    active: true
  }));
  const names = Object.fromEntries(directory.map(({ id, name }) => [id, name]));
  const inbox = {
    marks: useState<Record<string, Status>>({}),
    undoRef: useRef<() => void>(null),
    pinned: useState<string>(),
    view: useState(initialView)
  };
  return {
    management,
    community,
    names,
    directory,
    directoryState: people,
    players: directory.map(({ id, name, membership }): Identity => ({
      id,
      displayName: name,
      membership: membership === '正式成员' ? 'MEMBER' : 'FRIEND',
      active: true
    })),
    viewerId: accountId,
    accountId,
    contacts,
    access,
    role,
    reviews,
    person,
    refreshPerson,
    setPerson({ name, location, bio, jobs, avatar, version }: DirectoryMember, requestId?: string) {
      const update = { name, location, bio, jobs, avatar, version };
      return saveProfile('profile', update, requestId);
    },
    setCover(update: { cover: string; coverX: number; coverY: number; version: number }, requestId?: string) {
      return saveProfile('profile/cover', update, requestId);
    },
    settings: {
      phone: user?.phoneTail ?? '',
      open: settingsAt === page,
      show: () => setSettingsAt(page),
      close: () => setSettingsAt(undefined)
    },
    ...useGreetingExchange(),
    logged,
    viewer: person,
    inbox,
    logout: identity.logout
  };
}

const Account = createContext<ReturnType<typeof useAccount> | null>(null);
function AccountScope({ children }: { children: ReactNode }) {
  const account = useAccount();
  const { openLogin, changed, setChanged } = usePreviewIdentity();
  return (
    <Account.Provider value={account}>
      {children}
      {((account.settings.open && account.logged) || changed) && (
        <AccountSettings
          onClose={(action) => {
            setChanged(false);
            account.settings.close();
            if (action === 'login') openLogin();
          }}
        />
      )}
    </Account.Provider>
  );
}
export function PreviewAccountProvider({ children }: { children: ReactNode }) {
  const { scopeKey } = usePreviewIdentity();
  return <AccountScope key={scopeKey}>{children}</AccountScope>;
}
export function usePreviewAccount() {
  return useContext(Account)!;
}

const symbols = {
  wave: 'M8 14.5 3.4 8a1.45 1.45 0 0 1 2.4-1.6l3.7 5.2L5 4.5A1.45 1.45 0 0 1 7.5 3l4.4 7.1-3.3-6a1.45 1.45 0 0 1 2.6-1.4l3.4 6.5-1.9-3.7a1.4 1.4 0 0 1 2.5-1.2l3.7 7.2.3-2.3a1.5 1.5 0 0 1 3 .4l-.8 6.2A7.5 7.5 0 0 1 10 21l-7.5-5a1.65 1.65 0 0 1 1.7-2.8L8 14.5ZM17.8 1.5q2.4.8 3.4 3.4M2 19q1 2 4 3',
  check: 'm4 12 5 5L20 6',
  lock: 'M6 10h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Zm2 0V6a4 4 0 0 1 8 0v4m-4 5v2',
  camera: 'M3 6h4l2-3h6l2 3h4a1 1 0 0 1 1 1v12H2V7q0-1 1-1M16 12.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  edit: 'm4 15 12-12 5 5-12 12-6 1ZM14 5l5 5',
  eye: 'M2 12Q12 -3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  manage: 'M3 6h6m4 0h8M3 18h10m4 0h4M3 12h2m4 0h12M9 4h4v4H9zM5 10h4v4H5zM13 16h4v4h-4z'
};
export function Icon({ name }: { name: keyof typeof symbols }) {
  return (
    <svg
      aria-hidden="true"
      width="1.2em"
      height="1.2em"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.7"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={symbols[name]} />
    </svg>
  );
}

export const inboxPath = '/messages';
export function useInbox() {
  const account = usePreviewAccount();
  const { conversation, inbox, logged, contacts, reviews } = account;
  const [marks, update] = inbox.marks;
  const { undoRef } = inbox;
  const [pinned, pin] = inbox.pinned;
  const feedback = useFeedbackMessage();
  const notice = useSearchParams().get('notice');
  const items = greetingNotices(account.access.accountId, account.community, conversation);
  const incoming = useContext(Received);
  const now = useInboxClock(contacts.hasNotices || reviews.results.length > 0 || incoming.length > 0);
  const messages = visibleNotices(
    [
      ...deliveredNotices(incoming, account.access.accountId, now),
      ...contacts.notices(now),
      ...reviews.notices(now),
      ...items
    ],
    marks
  );
  const unread = messages.filter((m) => m.fresh);
  function mark(batch: Notice[], status: Status = 'read') {
    if (status === 'read') for (const m of batch) if (m.fresh) m.markRead?.();
    undoRef.current?.();
    const ids = batch.map((m) => m.id);
    update((current) => setStatus(current, ids, status));
  }
  function readAll(batch: Notice[] = unread) {
    if (!batch.length) return;
    mark(batch);
    const hide = feedback.notify('success', '已将 ' + batch.length + ' 条消息标为已读', {
      label: '撤销',
      onClick: () => mark(batch, 'unread')
    });
    undoRef.current = hide;
    window.setTimeout(() => {
      if (undoRef.current === hide) undoRef.current = null;
      hide();
    }, FEEDBACK_DURATION_SECONDS * 1000);
  }
  function open(m: Notice) {
    if (m.respond) undoRef.current?.();
    if (m.target) {
      pin(m.fresh ? m.id : undefined);
      const url = new URL(location.href);
      url.searchParams.set('notice', m.id);
      window.history.pushState({ astraNotice: m.id }, '', url);
      if (m.fresh) startTransition(() => mark([m]));
    } else if (m.fresh) mark([m]);
  }
  return {
    now,
    messages,
    unread,
    mark,
    open,
    readAll,
    hasUnread: unread.length > 0,
    view: inbox.view,
    pinned: notice === pinned ? pinned : undefined,
    active: logged ? messages.find((m) => m.id === notice && m.target) : undefined,
    feedback
  };
}

export type InboxShortcut = Pick<Notice, 'name' | 'text' | 'summary' | 'icon' | 'avatar'> & { open(): void };

export function ContactStatus({ processed }: Pick<Notice, 'processed'>) {
  if (processed === undefined) return null;
  return (
    <span className={s.contactStatus} data-contact-status={processed ? 'processed' : 'pending'}>
      {processed ? '已处理' : '待处理'}
    </span>
  );
}

export function NoticePhoto({ item }: { item: Pick<Notice, 'icon' | 'avatar'> }) {
  const { icon, avatar } = item;
  return (
    <span className={s.photo}>
      {avatar && <PreviewImage avatarSize={44} src={avatar} alt="" />}
      {icon &&
        (avatar ? (
          <i data-kind={icon}>
            <MenuIcon name={icon} solid />
          </i>
        ) : (
          <MenuIcon name={icon === 'ticket' ? 'lotteries' : icon === 'calendar' ? 'activities' : icon} />
        ))}
    </span>
  );
}

function MessageList({
  close,
  inbox,
  shortcuts
}: {
  close: () => void;
  inbox: ReturnType<typeof useInbox>;
  shortcuts?: InboxShortcut[];
}) {
  const { messages, readAll, open, hasUnread } = inbox;
  const [replying, setReplying] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const current = messages.find((m) => m.id === replying);
  function back() {
    setReplying(undefined);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLButtonElement>('[data-receipt="' + replying + '"]')
        ?.focus({ preventScroll: true })
    );
  }
  if (current?.respond)
    return (
      <GreetingPicker
        reply
        name={current.name}
        close={back}
        send={(item) => {
          current.respond?.(item);
          back();
        }}
      />
    );

  return (
    <>
      <div className={s.heading}>
        <strong>消息</strong>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-disabled={!hasUnread}
          onClick={() => readAll()}
        >
          {hasUnread ? '全部已读' : '已全部阅读'}
        </button>
      </div>
      <div className={s.list} ref={list}>
        {shortcuts?.map((item) => (
          <button
            type="button"
            role="menuitem"
            aria-haspopup="dialog"
            tabIndex={-1}
            key={item.name}
            className={s.notice}
            onClick={() => {
              close();
              item.open();
            }}
          >
            <NoticePhoto item={item} />
            <span>
              <strong>{item.name}</strong> {item.text}
              <small>{item.summary}</small>
            </span>
          </button>
        ))}
        {messages.length === 0 && <p>暂无消息</p>}
        {messages.slice(0, 5).map((item) => (
          <button
            key={item.id}
            className={s.notice}
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={!item.fresh && !item.respond && !item.target}
            onClick={() => {
              if (item.target) close();
              open(item);
              if (item.respond) setReplying(item.id);
            }}
            data-receipt={item.id}
          >
            <NoticePhoto item={item} />
            <span>
              <span className={s.excerpt} title={item.summary}>
                <strong>{item.name}</strong> {item.text}
                {item.summary && ' · ' + item.summary}
              </span>
              <small>{item.respond ? '回个招呼' : (item.answer ?? item.time)}</small>
            </span>
            {item.sticker && (
              <Image unoptimized className={s.badge} src={item.sticker.url} alt="" width={38} height={45} />
            )}
            <ContactStatus processed={item.processed} />
            {item.fresh && <span className={s.dot} role="img" aria-label="未读" />}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={s.footer}
        role="menuitem"
        tabIndex={-1}
        onClick={() => {
          close();
          if (canNavigate(inbox.feedback.notify)) router.push(inboxPath);
        }}
      >
        <MenuIcon name="eye" />
        查看全部消息
      </button>
    </>
  );
}

export function AccountActions({ shortcuts }: { shortcuts?: InboxShortcut[] }) {
  const { logged, logout, viewer: person, settings, access } = usePreviewAccount();
  const { home: myProfile, visiting, openLogin, openContact, dialog } = usePreviewIdentity();
  const inbox = useInbox(),
    { hasUnread } = inbox;
  const router = useRouter(),
    path = usePathname();
  function navigate(path: string) {
    if (canNavigate(inbox.feedback.notify)) router.push(path);
  }
  if (!logged)
    return (
      <>
        <button
          type="button"
          className={home.contact}
          onClick={openContact}
          aria-haspopup="dialog"
          data-pause-page-wheel={dialog === 'contact' ? '' : undefined}
        >
          联系我们
        </button>
        <button className={home.login} type="button" onClick={openLogin}>
          登录
        </button>
      </>
    );
  const avatar = <PreviewImage avatarSize={32} src={person.avatar} alt="" />;
  return (
    <div className={s.account} data-pause-page-wheel={settings.open ? '' : undefined}>
      {inbox.feedback.contextHolder}
      <AccountDropdown
        label={hasUnread ? '消息，有未读' : '消息'}
        variant="inbox"
        trigger={
          <span className={s.bell}>
            <MenuIcon name="bell" />
            {hasUnread && <i />}
          </span>
        }
      >
        {(close) => <MessageList inbox={inbox} close={close} shortcuts={shortcuts} />}
      </AccountDropdown>
      <AccountDropdown
        label={person.name + '的个人菜单'}
        variant="menu"
        trigger={
          <span className={s.identity}>
            {avatar}
            <span>{person.name}</span>
            <MenuIcon name="down" />
          </span>
        }
      >
        {(close) => (
          <>
            <div className={s.info}>
              {avatar}
              <div>
                <strong title={person.name}>{person.name}</strong>
                {person.location.join(' · ')}
              </div>
              <span>{person.membership}</span>
            </div>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close();
                navigate(visiting ? '/profile' : myProfile);
              }}
            >
              <MenuIcon name="profile" />
              {visiting ? '切回本人视角' : '个人主页'}
            </button>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-current={path === myActivitiesPath ? 'page' : undefined}
              onClick={() => {
                close();
                navigate(myActivitiesPath);
              }}
            >
              <MenuIcon name="activities" />
              我的活动
            </button>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-current={path === penaltiesPath ? 'page' : undefined}
              onClick={() => {
                close();
                if (path !== penaltiesPath) navigate(penaltiesPath);
              }}
            >
              <MenuIcon name="shield" />
              处罚与申诉
            </button>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                close();
                navigate('/members');
              }}
            >
              <MenuIcon name="members" />
              成员名册
            </button>
            {access.admin && (
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                aria-current={path === managementPath ? 'page' : undefined}
                onClick={() => {
                  close();
                  if (path !== managementPath) navigate(managementPath);
                }}
              >
                <MenuIcon name="rules" />
                管理中心
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-haspopup="dialog"
              data-guide="settings"
              onClick={() => {
                close();
                settings.show();
              }}
            >
              <Icon name="manage" />
              账号设置
            </button>
            <div className={s.logout}>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close();
                  void logout().then(
                    () => {
                      if (getStandalonePage(path)) router.replace('/');
                    },
                    (e: unknown) => inbox.feedback.notify('error', errorDetail(e).message)
                  );
                }}
              >
                <MenuIcon name="logout" />
                退出登录
              </button>
            </div>
          </>
        )}
      </AccountDropdown>
    </div>
  );
}
