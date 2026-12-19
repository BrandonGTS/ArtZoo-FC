'use client';

import {
  createContext,
  startTransition,
  useContext,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction
} from 'react';
import type { AdminRole, Membership, Identity } from '@artzoo/domain';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { PreviewCode } from '../account/preview-code';
import { useReviews } from '../activity-penalties/use-reviews';
import { useManagement } from '../management/use-management';
import { sendAdjustment, useEnrolledMember } from '../management/preview-invitations';
import { useCheckin } from '../lotteries/checkin';
import { bindingFor, type Bindings } from '../account/preview-binding';
import { canManageContacts, type PreviewLogin } from '../contact/preview-contact';
import { directorySamples, dailyWriters, memberDirectory } from '../members/directory';
import { PreviewRoles } from './preview-comparison';
import { previewAccess } from './preview-access';
import { useInboxClock, usePreviewContacts } from '../contact/use-preview-contacts';
import { createWishSession } from '../wishes/wish-session';
import type { WishDiscussion } from '../wishes/wish-detail';
import { sampleWishes } from '../wishes/wish-samples';
import { getStandalonePage, managementPath, myActivitiesPath, penaltiesPath } from '../preview-pages';
import { memberRoster, updateMember, type MemberChanges, type MemberSettings } from '../management/members';
import { usePreviewIdentity, type Member } from './preview-identity';
import { useFeedbackMessage, FEEDBACK_DURATION_SECONDS } from '../../../components/use-feedback-message';
import AccountDropdown from './account-dropdown';
import { GreetingPicker, greetings, type Greeting, useGreetingExchange } from './greeting';
import { greetingNotices } from './greeting-inbox';
import MenuIcon from './menu-icon';
import {
  deliveredNotices,
  initialView,
  samples,
  setStatus,
  visibleNotices,
  type Status,
  type Notice
} from '../messages/inbox';
import { Deliveries, Received } from '../messages/received';
import home from '../home/home-preview.module.css';
import s from './account.module.css';

export const art = '/artzoo/preview/profile/';
const AccountSettings = dynamic(() => import('../account/account-settings'), { ssr: false });

const guest = {
  membership: '正式成员',
  jobs: ['吟游诗人', '白魔法师', '占星术士'],
  bio: '一起去海边吧。',
  cover: '/artzoo/preview/members/cover-2.webp',
  name: '月下团子',
  avatar: '/artzoo/preview/members/avatar-2.webp',
  location: ['陆行鸟', '红玉海']
};
const memberIds: Member[] = ['owner', 'guest', 'friend'];
const friend = directorySamples[0]!;
const owner = {
  membership: '正式成员',
  name: '白桃乌龙',
  location: ['陆行鸟', '红玉海'],
  jobs: ['骑士', '白魔法师', '吟游诗人'],
  bio: '喜欢拍照，也喜欢和大家一起看海。',
  cover: art + 'bay.webp',
  avatar: art + 'avatar.webp'
};
function useMember(id: Member, initial: typeof owner & { accountId?: string }, changes: MemberChanges) {
  // Only the current preview remembers invited profiles. Other numbers keep using the demo member.
  const suffix = initial === owner ? '0612' : initial === friend ? '0316' : '0816';
  const [profiles, setProfiles] = useState<Record<string, typeof initial>>({ demo: initial });
  const demoProfile = { key: 'demo', phone: suffix };
  const [{ key, phone }, select] = useState(demoProfile);
  const [bindings, update] = useState<Record<string, Bindings>>({});
  const binding = bindingFor(bindings, phone, key, initial === owner);
  const settings = {
    phone,
    bindings: binding.state,
    save(next: Bindings) {
      update((all) => ({ ...all, [binding.key]: next }));
    }
  };
  function withMembership(profile: typeof initial) {
    const membership = changes[profile.accountId ?? id]?.membership;
    return membership ? { ...profile, membership } : profile;
  }
  const person = withMembership(profiles[key] ?? initial);
  const accountId = person.accountId ?? id;
  function setPerson(update: SetStateAction<typeof initial>) {
    setProfiles((all) => ({
      ...all,
      [key]: typeof update === 'function' ? update(all[key] ?? initial) : update
    }));
  }
  const hasProfile = (number: string) => !!profiles[number];
  const blocked = (number: string) => changes[profiles[number]?.accountId ?? id]?.disabled;
  const reset = () => select(demoProfile);
  function signIn(number: string) {
    const demo = !hasProfile(number);
    select({ key: demo ? 'demo' : number, phone: number });
    return { demo, phone: number };
  }
  function registerProfile(
    number: string,
    details: Pick<typeof initial, 'name' | 'location' | 'membership'>,
    accountId: string = crypto.randomUUID()
  ) {
    if (hasProfile(number)) return false;
    setProfiles((all) => ({ ...all, [number]: { ...initial, ...details, accountId } }));
    return true;
  }
  const [views, setViews] = useState<Record<string, typeof initialView>>({});
  const inbox = {
    marks: useState<Record<string, Status>>({}),
    example: useState<Greeting>(),
    undoRef: useRef<() => void>(null),
    pinned: useState<string>(),
    view: [
      views[accountId] ?? initialView,
      (next: typeof initialView) => setViews((all) => ({ ...all, [accountId]: next }))
    ] as const
  };
  return {
    person,
    accountId,
    accounts: () => Object.values(profiles).map((p) => ({ ...withMembership(p), id: p.accountId ?? id })),
    blocked,
    setPerson,
    inbox,
    signIn,
    registerProfile,
    settings,
    reset,
    hasProfile
  };
}
function useDemoAccount() {
  const identity = usePreviewIdentity();
  const router = useRouter();
  const { member, logged, setLogged, viewer: active } = identity;
  const [displays, setDisplays] = useState<Record<string, string[]>>({});
  const page = usePathname() + '?' + useSearchParams();
  const [settingsAt, setSettingsAt] = useState<string>();
  if (settingsAt && settingsAt !== page) setSettingsAt(undefined);
  const [codes, setCodes] = useState<Record<string, PreviewCode>>({});
  const { changes, setChanges, managementDemo } = identity;
  const [wishes] = useState(() =>
    createWishSession(
      sampleWishes,
      directorySamples
        .slice(1)
        .filter((p) => !changes[p.id]?.disabled)
        .map((p) => p.id)
    )
  );
  const [revision, refreshWishes] = useReducer((n: number) => n + 1, 0);
  const members = {
    owner: useMember('owner', owner, changes),
    guest: useMember('guest', guest, changes),
    friend: useMember('friend', friend, changes)
  };
  const { person: viewer, inbox, settings, accountId } = members[member];
  const listen = useEnrolledMember((id, next) => {
    setChanges((current) => ({ ...current, [id]: next }));
    if (next.disabled && logged && id === accountId) {
      setSettingsAt(undefined);
      setLogged(false);
      if (getStandalonePage(window.location.pathname)) router.replace('/preview/home');
    }
  });
  const registered = (phone: string) => memberIds.find((id) => members[id].hasProfile(phone));
  const [login, setLogin] = useState<PreviewLogin>();
  const [duty, setDuty] = useState<{ id: string; role: AdminRole } | undefined>(
    managementDemo ? { id: 'owner', role: 'SUPER_ADMIN' } : undefined
  );
  const assigned = changes[accountId]?.role ?? (canManageContacts(active, login) ? 'ADMIN' : 'NONE');
  const role =
    !logged || changes[accountId]?.disabled ? 'NONE' : duty?.id === accountId ? duty.role : assigned;
  const access = previewAccess(active, viewer.membership, role, accountId);
  const management = useManagement(access, viewer.name, managementDemo, [
    owner,
    guest,
    ...directorySamples,
    ...dailyWriters
  ]);
  const reviews = useReviews(logged ? accountId : null, access.admin, viewer.name, managementDemo);
  const contacts = usePreviewContacts(active, access.admin, viewer.name, managementDemo);
  const profiles = memberIds.flatMap((id) => members[id].accounts());
  const directory = memberDirectory(profiles, changes);
  function roster() {
    const invited = management.enrolled.map((p) => ({
      ...(p.membership === '正式成员' ? owner : friend),
      ...p
    }));
    return memberRoster([...directory, ...invited], access.superAdmin, accountId, changes);
  }
  const community = directory.map(({ id, name, location, avatar }) => ({
    id,
    name,
    location,
    avatar,
    active: !changes[id]?.disabled
  }));
  const names = Object.fromEntries(profiles.map(({ id, name }) => [id, name]));
  return {
    management,
    community,
    names,
    players: profiles.map(({ id, name, membership }): Identity => ({
      id,
      displayName: name,
      membership: membership === '正式成员' ? 'MEMBER' : 'FRIEND',
      active: !changes[id]?.disabled
    })),
    directory,
    roster,
    viewerId: accountId,
    adjust(id: string, next: MemberSettings) {
      const all = roster();
      const actor = all.find((m) => m.id === accountId);
      const target = all.find((m) => m.id === id);
      if (!actor || !target) return;
      const updated = updateMember(changes, actor, target, next);
      if (updated === changes) return;
      setChanges(updated);
      if (management.enrolled.some((person) => person.id === id)) sendAdjustment(id, next);
    },
    switchDemo(target: Member | null, next?: AdminRole) {
      if (!managementDemo || (target && changes[target]?.disabled)) return;
      identity.closeAccount();
      setSettingsAt(undefined);
      setLogin(undefined);
      setDuty(next ? { id: 'owner', role: next } : undefined);
      if (target) {
        members[target].reset();
        identity.setActive(target);
      }
      setLogged(!!target);
    },
    contacts,
    access,
    role,
    compare(next: Membership | null, role: AdminRole) {
      const target = next === 'FRIEND' ? 'friend' : 'owner';
      identity.closeAccount();
      setSettingsAt(undefined);
      setLogin(undefined);
      if (next && changes[target]?.disabled && next !== access.membership) return;
      setDuty(next ? { id: next === access.membership ? accountId : target, role } : undefined);
      if (next !== access.membership) {
        members[target].reset();
        identity.setActive(target);
        setLogged(!!next);
      }
    },
    wishes: {
      revision,
      receipts: wishes.receipts,
      list: (profile?: string) => wishes.list(access.accountId, names, profile, community),
      discussion: (id: string) => wishes.discussion(id, access.accountId, names),
      interestIds: (id: string) => (access.signed ? wishes.interestIds(id, community) : []),
      publish: wishes.publish,
      update(id: string, discussion: WishDiscussion) {
        wishes.update(id, access.accountId, discussion, community);
        refreshWishes();
      },
      remove(id: string) {
        wishes.remove(id, access.accountId, access.superAdmin);
        refreshWishes();
      }
    },
    reviews,
    ...members[member],
    displays,
    setShown(ids: string[]) {
      setDisplays((current) => ({ ...current, [accountId]: ids }));
    },
    settings: {
      ...settings,
      open: settingsAt === page,
      show: () => setSettingsAt(page),
      close: () => setSettingsAt(undefined)
    },
    signIn(number: string) {
      const demo = number === '13900000316' ? 'friend' : member === 'guest' ? 'guest' : 'owner';
      const target = registered(number) ?? demo;
      if (members[target].blocked(number)) return false;
      const account = members[target].signIn(number);
      identity.setActive(target);
      setDuty(undefined);
      setLogin({ member: target, ...account });
      return true;
    },
    registered,
    registerProfile(
      number: string,
      details: Parameters<typeof members.owner.registerProfile>[1],
      id?: string
    ) {
      const target = details.membership === '其他亲友' ? 'friend' : 'owner';
      const added = !registered(number) && members[target].registerProfile(number, details, id);
      if (added && id) listen(id);
      return added;
    },
    codes,
    setCodes,
    ...useGreetingExchange(),
    logged,
    setLogged,
    viewer,
    inbox,
    owner: members.owner.person,
    guest: members.guest.person,
    friend: members.friend.person
  };
}

const Account = createContext<ReturnType<typeof useDemoAccount> | null>(null);
export function PreviewAccountProvider({ children }: { children: ReactNode }) {
  const account = useDemoAccount();
  const { openLogin, managementDemo } = usePreviewIdentity();
  const path = usePathname();
  const router = useRouter();
  // Keep the success dialog mounted when changing the password removes the signed-in header.
  return (
    <Account.Provider value={account}>
      <PreviewRoles
        membership={account.access.membership}
        duty={account.role}
        change={(next, role) => {
          account.compare(next, role);
          if (!next && getStandalonePage(path)) router.replace('/preview/home');
        }}
      >
        {managementDemo && <ManagementViews />}
      </PreviewRoles>
      <Deliveries items={account.wishes.receipts} accountId={account.access.accountId}>
        {children}
      </Deliveries>
      {account.settings.open && (
        <AccountSettings
          onClose={(action) => {
            account.settings.close();
            if (!account.logged && getStandalonePage(path)) router.replace('/preview/home');
            if (action === 'login') openLogin();
          }}
        />
      )}
    </Account.Provider>
  );
}
export function usePreviewAccount() {
  return useContext(Account)!;
}

function ManagementViews() {
  const { role, switchDemo, logged, ...account } = usePreviewAccount();
  const { changes, member } = usePreviewIdentity();
  const router = useRouter();
  const members = (['guest', 'owner', 'friend'] as const).filter((id) => !changes[id]?.disabled);
  const staff = logged && member === 'owner' && role !== 'NONE';
  const recipient = staff && members.find((id) => id === account.reviews.recipient);
  function choose(id: Member | null, duty?: AdminRole) {
    switchDemo(id, duty);
    router.replace(duty ? managementPath : id ? penaltiesPath : '/preview/home');
  }
  return (
    <>
      <div role="group" aria-label="切换预览身份">
        <button aria-pressed={staff && role === 'SUPER_ADMIN'} onClick={() => choose('owner', 'SUPER_ADMIN')}>
          超级管理员
        </button>
        <button aria-pressed={staff && role === 'ADMIN'} onClick={() => choose('owner', 'ADMIN')}>
          管理员
        </button>
        <button aria-pressed={logged && !staff} onClick={() => choose(recipient || members[0] || 'owner')}>
          成员
        </button>
        <button aria-pressed={!logged} onClick={() => choose(null)}>
          访客
        </button>
      </div>
      {logged && !staff && (
        <label>
          查看成员
          <select value={member} onChange={(event) => choose(event.target.value as Member)}>
            {members.map((id) => (
              <option key={id} value={id}>
                {account[id].name}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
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

export const inboxPath = '/preview/messages';
export function useInbox() {
  const { member } = usePreviewIdentity();
  const visitor = member === 'guest';
  const account = usePreviewAccount();
  const { conversation, inbox, logged, contacts, reviews } = account;
  const [marks, update] = inbox.marks;
  const [answer, reply] = inbox.example;
  const { undoRef } = inbox;
  const [pinned, pin] = inbox.pinned;
  const feedback = useFeedbackMessage();
  const notice = useSearchParams().get('notice');
  const items = greetingNotices(account.access.accountId, account.community, conversation);
  const incoming = useContext(Received);
  const now = useInboxClock(contacts.hasNotices || reviews.results.length > 0 || incoming.length > 0);
  const examples =
    member === 'friend' || account.viewerId !== member ? [] : samples(visitor, greetings, answer, reply, now);
  const messages = visibleNotices(
    [
      ...deliveredNotices(incoming, account.access.accountId, now),
      ...contacts.notices(now),
      ...reviews.notices(now),
      ...items,
      ...examples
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
      {avatar && <Image unoptimized src={avatar} width={44} height={44} alt="" />}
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
              <strong>{item.name}</strong> {item.text}
              {item.summary && ' · ' + item.summary}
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
          router.push(inboxPath);
        }}
      >
        <MenuIcon name="eye" />
        查看全部消息
      </button>
    </>
  );
}

export function AccountActions({ shortcuts }: { shortcuts?: InboxShortcut[] }) {
  const { logged, setLogged, viewer: person, settings, access } = usePreviewAccount();
  const checkin = useCheckin();
  const { home: myProfile, visiting, openLogin, openContact, dialog } = usePreviewIdentity();
  const inbox = useInbox(),
    { hasUnread } = inbox;
  const router = useRouter(),
    path = usePathname();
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
  const avatar = <Image unoptimized src={person.avatar} width={32} height={32} alt="" />;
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
                router.push(visiting ? '/preview/profile' : myProfile);
              }}
            >
              <MenuIcon name="profile" />
              {visiting ? '切回本人视角' : '个人主页'}
            </button>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-label="签到记录"
              aria-haspopup="dialog"
              onClick={() => {
                close();
                checkin.show();
              }}
            >
              <MenuIcon name="calendar" />
              签到记录
              <small className={s.checkin}>{checkin.done ? '今日已签到' : '去签到'}</small>
            </button>
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-current={path === myActivitiesPath ? 'page' : undefined}
              onClick={() => {
                close();
                router.push(myActivitiesPath);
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
                if (path !== penaltiesPath) router.push(penaltiesPath);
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
                router.push('/preview/members');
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
                  if (path !== managementPath) router.push(managementPath);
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
                  setLogged(false);
                  if (getStandalonePage(path)) router.replace('/preview/home');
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
