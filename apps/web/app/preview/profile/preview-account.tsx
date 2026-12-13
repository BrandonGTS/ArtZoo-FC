'use client';

import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type SetStateAction
} from 'react';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import type { PreviewCode } from '../account/preview-code';
import { createWishSession } from '../wishes/wish-session';
import { sampleWishes } from '../wishes/wish-samples';
import { usePreviewIdentity } from './preview-identity';
import AccountDropdown from './account-dropdown';
import { GreetingPicker, useGreetingExchange } from './greeting';
import { greetingInbox } from './greeting-inbox';
import MenuIcon from './menu-icon';
import { stickers } from '../../../components/stickers/sticker-codec';
import home from '../home/home-preview.module.css';
import s from './account.module.css';

export const art = '/artzoo/preview/profile/';

const guest = {
  membership: '正式成员',
  jobs: ['吟游诗人', '白魔法师', '占星术士'],
  bio: '一起去海边吧。',
  cover: '/artzoo/preview/members/cover-2.webp',
  name: '月下团子',
  avatar: '/artzoo/preview/members/avatar-2.webp',
  location: ['陆行鸟', '红玉海']
};
const owner = {
  membership: '正式成员',
  name: '白桃乌龙',
  location: ['陆行鸟', '红玉海'],
  jobs: ['骑士', '白魔法师', '吟游诗人'],
  bio: '喜欢拍照，也喜欢和大家一起看海。',
  cover: art + 'bay.webp',
  avatar: art + 'avatar.webp'
};
function useMember(initial: typeof owner) {
  // Only the current preview remembers invited profiles. Other numbers keep using the demo member.
  const [profiles, setProfiles] = useState<Record<string, typeof initial>>({ demo: initial });
  const [key, select] = useState('demo');
  const person = profiles[key] ?? initial;
  function setPerson(update: SetStateAction<typeof initial>) {
    setProfiles((all) => ({
      ...all,
      [key]: typeof update === 'function' ? update(all[key] ?? initial) : update
    }));
  }
  function signIn(number: string) {
    select(profiles[number] ? number : 'demo');
  }
  function registerProfile(
    number: string,
    details: Pick<typeof initial, 'name' | 'location' | 'membership'>
  ) {
    if (profiles[number]) return false;
    setProfiles((all) => ({ ...all, [number]: { ...initial, ...details } }));
    return true;
  }
  const [shown, setShown] = useState<string[]>();
  const [unread, setUnread] = useState(() => notices.slice(0, 3).map((item) => item.id));
  return { person, setPerson, shown, setShown, unread, setUnread, signIn, registerProfile };
}
function useDemoAccount() {
  const { member, profile, logged, setLogged } = usePreviewIdentity();
  const [codes, setCodes] = useState<Record<string, PreviewCode>>({});
  const [wishes] = useState(() => createWishSession(sampleWishes));
  const members = { owner: useMember(owner), guest: useMember(guest) };
  const { person: viewer, unread, setUnread } = members[member];
  return {
    wishes,
    ...members[profile],
    signIn: members[member].signIn,
    registerProfile: members[member].registerProfile,
    codes,
    setCodes,
    ...useGreetingExchange(),
    logged,
    setLogged,
    viewer,
    unread,
    setUnread,
    owner: members.owner.person,
    guest: members.guest.person
  };
}

const Account = createContext<ReturnType<typeof useDemoAccount> | null>(null);
export function PreviewAccountProvider({ children }: { children: ReactNode }) {
  return <Account.Provider value={useDemoAccount()}>{children}</Account.Provider>;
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

const notices = [
  {
    id: 'reply',
    name: '薄荷拿铁',
    text: '评论了你的日常「终于等到了海雾村的晚霞！」',
    time: '刚刚',
    avatar: stickers[3]!.url,
    icon: 'reply',
    page: 'daily'
  },
  {
    id: 'event',
    name: '部队合照',
    text: '报名成功。本周六 20:00，海雾村部队小屋集合。',
    time: '10 分钟前',
    avatar: art + 'friends.webp',
    icon: 'calendar',
    page: 'activities'
  },
  {
    id: 'like',
    name: '柚子汽水',
    text: '赞了你在「海雾村的夏天」中的照片。',
    time: '45 分钟前',
    avatar: stickers[5]!.url,
    icon: 'heart',
    page: 'album'
  },
  {
    id: 'prize',
    name: '周年庆抽奖',
    text: '恭喜你抽中了限定坐骑，中奖券已收入纪念票册。',
    time: '1 小时前',
    avatar: art + 'gift.webp',
    icon: 'ticket',
    page: 'profile'
  },
  {
    id: 'wish',
    name: '晴空',
    text: '对你的心愿「约个鱼友蹲海钓」感兴趣。',
    time: '3 小时前',
    avatar: '/artzoo/preview/wishes/portrait.webp',
    icon: 'heart',
    page: 'wishes'
  },
  {
    id: 'photo',
    name: '部队相册',
    text: '「海雾村的夏天」新增了 3 张照片。',
    time: '昨天',
    avatar: art + 'sunset.webp',
    icon: 'camera',
    page: 'album'
  },
  {
    id: 'daily',
    name: '薄荷拿铁',
    text: '在部队日常中提到了你。',
    time: '昨天',
    avatar: stickers[3]!.url,
    icon: 'reply',
    page: 'daily'
  },
  {
    id: 'draw',
    name: '十二月签到礼',
    text: '新一期抽奖开始了，记得在副券上签到。',
    time: '2 天前',
    avatar: '/artzoo/preview/activities/stargazing.webp',
    icon: 'ticket',
    page: 'lotteries'
  }
] as const;

const guestNotices = notices.map((item) => {
  switch (item.id) {
    case 'prize':
      return { ...item, name: '星芒节抽奖', text: '恭喜你抽中了冬日礼盒，中奖券已收入纪念票册。' };
    case 'wish':
      return { ...item, text: '对你的心愿「想试一次零式开荒」感兴趣。' };
    case 'reply':
      return { ...item, text: '评论了你的日常「一起去海边吧！」' };
    default:
      return item;
  }
});

function useInbox() {
  const { member } = usePreviewIdentity();
  const visitor = member === 'guest';
  const { owner, guest, conversation, unread, setUnread } = usePreviewAccount();
  const { greetings, respond } = greetingInbox(
    conversation(member),
    conversation(visitor ? 'owner' : 'guest')
  );
  return {
    greetings,
    respond,
    sender: visitor ? owner : guest,
    unread,
    setUnread,
    hasUnread: unread.length > 0 || greetings.some((notice) => notice.fresh)
  };
}

function MessageList({ close }: { close: () => void }) {
  const { home: myProfile, member } = usePreviewIdentity();
  const visitor = member === 'guest';
  const { unread, setUnread, greetings, sender, respond, hasUnread } = useInbox();
  const messages = visitor ? guestNotices : notices;
  const [replying, setReplying] = useState(false);
  const receipt = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  useLayoutEffect(() => {
    const box = list.current;
    if (box) box.scrollTop = all ? box.scrollHeight : 0;
  }, [all]);
  function back() {
    setReplying(false);
    requestAnimationFrame(() => receipt.current?.focus({ preventScroll: true }));
  }
  if (replying && respond)
    return (
      <GreetingPicker
        reply
        name={sender.name}
        close={back}
        send={(item) => {
          respond(item);
          back();
        }}
      />
    );

  return (
    <>
      <div className={s.heading}>
        <strong>{all ? '全部消息' : '消息'}</strong>
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-disabled={!hasUnread}
          onClick={() => {
            for (const notice of greetings) if (notice.fresh) notice.markRead();
            if (unread.length) setUnread([]);
          }}
        >
          {hasUnread ? '全部已读' : '已全部阅读'}
        </button>
      </div>
      <div id={listId} ref={list} className={s.list}>
        {greetings.map(({ kind, sticker, text, detail, fresh, markRead }) => (
          <button
            key={kind}
            ref={kind === 'greeting' ? receipt : undefined}
            className={s.notice}
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={!fresh && !(kind === 'greeting' && respond)}
            onClick={() => {
              if (fresh) markRead();
              if (kind === 'greeting' && respond) setReplying(true);
            }}
          >
            <span className={s.photo}>
              <Image unoptimized src={sender.avatar} width={44} height={44} alt="" />
            </span>
            <span>
              <strong>{sender.name}</strong> {text}
              <small>{detail}</small>
            </span>
            <Image unoptimized className={s.badge} src={sticker.url} alt="" width={38} height={45} />
            {fresh && <span className={s.dot} role="img" aria-label="未读" />}
          </button>
        ))}
        {(all ? messages : messages.slice(0, 5 - greetings.length)).map((item) => (
          <button
            key={item.id}
            className={s.notice}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              close();
              setUnread((current) => current.filter((id) => id !== item.id));
              router.push(item.page === 'profile' ? myProfile : '/preview/' + item.page);
            }}
          >
            <span className={s.photo}>
              <Image unoptimized src={item.avatar} width={44} height={44} alt="" />
              <i data-kind={item.icon}>
                <MenuIcon name={item.icon} solid />
              </i>
            </span>
            <span>
              <strong>{item.name}</strong> {item.text}
              <small>{item.time}</small>
            </span>
            {unread.includes(item.id) && <span className={s.dot} role="img" aria-label="未读" />}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={s.footer}
        role="menuitem"
        tabIndex={-1}
        aria-expanded={all}
        aria-controls={listId}
        onClick={() => setAll(!all)}
      >
        <MenuIcon name="eye" />
        {all ? '收起消息' : '查看全部消息'}
      </button>
    </>
  );
}

export function AccountActions() {
  const { logged, setLogged, viewer: person } = usePreviewAccount();
  const { home: myProfile, visiting, openLogin } = usePreviewIdentity();
  const { hasUnread } = useInbox();
  const router = useRouter(),
    path = usePathname();
  if (!logged)
    return (
      <>
        <button type="button" disabled>
          联系我们
        </button>
        <button className={home.login} type="button" onClick={openLogin}>
          登录
        </button>
      </>
    );
  const avatar = <Image unoptimized src={person.avatar} width={32} height={32} alt="" />;
  return (
    <div className={s.account}>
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
        {(close) => <MessageList close={close} />}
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
              onClick={() => {
                close();
                router.push('/preview/members');
              }}
            >
              <MenuIcon name="members" />
              成员名册
            </button>
            <div className={s.logout}>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  close();
                  setLogged(false);
                  if (path === '/preview/profile' || path === '/preview/members')
                    router.replace('/preview/home');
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
