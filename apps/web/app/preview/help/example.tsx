import type { CSSProperties } from 'react';
import { getStandalonePage, previewPages } from '../preview-pages';
import MenuIcon from '../profile/menu-icon';
import home from '../home/home-preview.module.css';
import { examplePanel, targets, type Lesson, type Step } from './lessons';
import s from './example.module.css';

const tabs: Record<string, string> = {
  album: '全部　活动　摄影　日常　线下',
  lotteries: '进行中　待揭晓　历史抽奖',
  'activity-penalties': '全部　可申诉　已申诉',
  'my-activities': '全部　我报名的　我发起的',
  messages: '全部　互动　活动　抽奖　系统',
  members: '全部　正式成员　其他亲友'
};

function Illustration({ name, page }: { name: Step[0]; page: string }) {
  const label = targets[name];
  switch (name) {
    case 'tabs':
      return tabs[page] ?? label;
    case 'today':
      return (
        <div className={s.calendar}>
          <strong>{label}</strong>
          <div className={s.days}>
            {['一', '二', '三', '四', '五', '六', '日'].map((day) => (
              <small key={day}>{day}</small>
            ))}
            {Array.from({ length: 28 }, (_, index) => (
              <span key={index} data-demo-point={index === 13 ? '' : undefined}>
                {index + 1}
              </span>
            ))}
          </div>
        </div>
      );
    case 'day':
      return (
        <span className={s.dots}>
          ●　●　<b data-demo-point>●</b>
        </span>
      );
    case 'seat':
    case 'mine':
      return (
        <div>
          {label}
          <div className={s.seats}>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((seat) => (
              <span key={seat} data-demo-point={seat === (name === 'mine' ? 1 : 2) ? '' : undefined}>
                {seat}
              </span>
            ))}
          </div>
        </div>
      );
    case 'searchDaily':
    case 'searchMembers':
      return (
        <>
          <i className={s.search} />
          {label}
        </>
      );
    case 'like':
      return (
        <>
          <MenuIcon name="heart" />
          {label}
        </>
      );
    case 'reply':
      return (
        <>
          <MenuIcon name="reply" />
          {label}
        </>
      );
    case 'ticket':
    case 'stamp':
    case 'lottery':
      return (
        <>
          <MenuIcon name="ticket" />
          {label}
        </>
      );
    case 'portrait':
      return (
        <>
          <MenuIcon name="camera" />
          {label}
        </>
      );
    case 'times':
      return (
        <div>
          {label}
          <p>开始时间　结束时间　报名截止</p>
        </div>
      );
    case 'fishing':
      return (
        <>
          {label}
          <i className={home.arrow} data-demo-point />
        </>
      );
    case 'post':
      return (
        <>
          <MenuIcon name="daily" />
          {label}
          <i className={home.arrow} />
        </>
      );
    case 'member':
      return (
        <>
          <MenuIcon name="profile" />
          {label}
        </>
      );
    case 'unread':
      return (
        <>
          <i className={s.toggle} />
          {label}
        </>
      );
    default:
      return label;
  }
}

// Only inert artwork and labels. No links, inputs, account context or business components.
export default function Example({ lesson, index }: { lesson: Lesson; index: number }) {
  const { page, steps } = lesson;
  const [active] = steps[index]!;
  const mark = (name: Step[0]) => (name === active ? '' : undefined);
  const panel = examplePanel(steps, index);
  const navIndex = previewPages.findIndex((item) => item.id === page);
  const caption = getStandalonePage('/' + page)?.label ?? previewPages[navIndex]?.label;
  const samples = panel
    .map(([name]) => name)
    .filter((name) => !['navigation', 'announcement', 'guestContact', 'bell', 'menu'].includes(name));
  if (lesson.id === 'qq' && active === 'menu') samples.push('feature', 'recent', 'ticket');
  return (
    <div inert aria-hidden="true" data-demo-panel className={home.preview + ' ' + s.example}>
      <aside className={home.sidebar}>
        <div className={home.logo} />
        <div
          className={home.sidebarNav}
          data-demo-highlight={mark('navigation')}
          style={{ '--active-nav-index': navIndex, '--nav-page-count': previewPages.length } as CSSProperties}
        >
          {navIndex >= 0 && <span className={home.navHighlight} />}
          <ul>
            {previewPages.map(({ id, label }) => (
              <li key={id}>
                <span className={home.navItem} aria-current={id === page ? 'page' : undefined}>
                  <MenuIcon name={id} />
                  {label}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <span className={home.help}>?</span>
      </aside>
      <div className={home.pageContent}>
        <header className={home.pageHeader}>
          <div className={home.topActions}>
            {active === 'guestContact' ? (
              <>
                <span data-demo-highlight={mark('guestContact')} className={home.contact}>
                  联系我们
                </span>
                <span className={home.login}>登录</span>
              </>
            ) : (
              <>
                <span data-demo-highlight={mark('bell')}>
                  <MenuIcon name="bell" />
                </span>
                <span data-demo-highlight={mark('menu')} className={s.profile}>
                  <MenuIcon name="profile" />
                </span>
              </>
            )}
          </div>
          <dl className={home.announcement} data-demo-highlight={mark('announcement')}>
            <dt>公告</dt>
            <dd>引导演示</dd>
          </dl>
          <div className={home.hero}>
            <div className={home.subtitle}>{page === 'home' ? '公会手记' : caption}</div>
          </div>
        </header>
        <div className={s.panel}>
          {samples.map((name) => (
            <div key={name} className={s.control} data-kind={name} data-demo-highlight={mark(name)}>
              <Illustration name={name} page={page} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
