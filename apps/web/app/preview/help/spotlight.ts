import type { Lesson } from './lessons';

// Prefer existing accessible names and guide markers, scoped to the practice document.
const targets: Record<string, string> = {
  navigation: '[aria-label="主导航"]',
  announcement: '[aria-label^="查看全文，公告"]',
  feature: '[aria-label="显示第 2 张"]',
  recent: '[aria-label^="活动详情："]',
  ticket: '[aria-label*="夏夜星光礼"]',
  bell: '[aria-label^="消息"]',
  menu: '[aria-label$="的个人菜单"]',
  searchDaily: '[placeholder="搜索分享"]',
  compose: '[data-guide=post]',
  mention: '[aria-label="@ 用户"]',
  post: '[aria-label$="的分享详情"]',
  like: '[aria-label="点赞"],[aria-label="取消点赞"]',
  reply: '[data-guide=reply]',
  today: '[aria-label$="，星空合影"]',
  activity: '[aria-label="活动详情：星空合影"]',
  times: '=报名截止时间',
  seat: '[aria-label$="· 空位"]',
  confirm: '=确认报名',
  tabs: '[role=tablist],[role=radiogroup],[role=radio],.ant-segmented',
  album: '[aria-label^="打开相册："]',
  upload: '=上传照片',
  photo: '[aria-label^="查看 星海"]',
  shuffle: '=翻一翻心愿',
  paper: '[data-wish] button[data-open]:enabled',
  interest: 'button.wb-interest',
  wish: '=添加心愿单',
  title: 'input[id$=title]',
  time: 'input[id$=time]',
  pin: '=贴上心愿板',
  stamp: '=点击签到',
  lottery: '[aria-label*="夏夜星光礼"]',
  prizes: '=撕票参加',
  pending: '=待揭晓',
  newDraw: '=发起抽奖',
  drawName: '[placeholder="给这场抽奖起个名字"]',
  award: '[placeholder="填写奖品名称"]',
  drawSubmit: '[aria-label="抽奖券预览"]',
  day: '[aria-label="回到今天"]',
  host: '[data-guide=create]',
  kind: '=副本',
  name: '[data-guide=title]',
  seats: '[aria-label^="席位 1："]',
  publish: '=发布活动',
  period: '[aria-label=历史活动]',
  fishing: '[aria-label="活动详情：海钓之夜"]',
  mine: '[aria-label$="我的席位"]',
  withdraw: '[data-guide=withdraw]',
  standing: '[data-guide=points]',
  appeal: 'button[data-guide=appeal]',
  reason: 'textarea',
  unread: '[aria-label=只看未读]',
  comment: '=也带上我吧',
  wave: '=回个招呼',
  searchMembers: '[placeholder="搜索成员昵称"]',
  member: '[aria-label="小满的个人主页"]',
  cover: '[data-guide=cover]',
  edit: '[data-guide=edit]',
  portrait: '[aria-label=更换头像]',
  jobs: '[aria-label=骑士]',
  settings: '[data-guide=settings]',
  groups: '[data-guide=groups]',
  group: '[data-guide=group],#qq-choice',
  issue: '[data-guide=issue]',
  guestContact: '=联系我们',
  login: '=登录',
  tasks: '[role=tablist],[aria-label=管理栏目]',
  reviews: '=申诉处理',
  letters: '=访客留言',
  publishNotice: '=公告管理',
  invitations: '=成员与邀请',
  delivery: '=QQ 机器人'
};
const needs: Record<string, string> = {
  mention: 'compose',
  like: 'post',
  reply: 'post',
  activity: 'today',
  times: 'activity',
  seat: 'activity',
  confirm: 'seat',
  upload: 'album',
  photo: 'album',
  interest: 'paper',
  title: 'wish',
  time: 'wish',
  pin: 'wish',

  drawName: 'newDraw',
  award: 'newDraw',
  drawSubmit: 'newDraw',
  kind: 'host',
  name: 'host',
  seats: 'host',
  publish: 'host',
  mine: 'fishing',
  withdraw: 'fishing',
  reason: 'appeal',
  portrait: 'edit',
  jobs: 'edit',
  settings: 'menu',
  groups: 'settings',
  group: 'groups',
  issue: 'groups'
};
export function guideTarget(key: string) {
  return targets[key];
}
export function sequence(lesson: Lesson, index: number) {
  const chain = [lesson.steps[index]![0]];
  while (needs[chain[0]!]) chain.unshift(lesson.id === 'wishes' ? 'paper' : needs[chain[0]!]!);
  return chain;
}
function locate(doc: Document, key: string) {
  const selector = targets[key]!;
  const text = selector.startsWith('=') ? selector.slice(1) : '';
  const candidates = doc.querySelectorAll<HTMLElement>(
    text ? 'button,[role=tab],label,dt,span,h3,div' : selector
  );
  const matches = Array.from(candidates).filter((el) => {
    if (!el.getClientRects().length || el.closest('[hidden],[aria-hidden=true]')) return false;
    if (!text) return true;
    const value = el.textContent?.trim() ?? '';
    return value.includes(text) && value.length <= text.length + 12;
  });
  const exact = matches.find((el) => el.matches('button,[role=tab],label') && text);
  const item = exact ?? matches.at(key === 'like' || text ? -1 : 0);
  return item?.closest<HTMLElement>('button,[role=tab],label') ?? item;
}

export function follow(
  frame: HTMLIFrameElement,
  ring: HTMLElement,
  card: HTMLElement,
  lesson: Lesson,
  index: number,
  advance: () => void,
  back: () => void
) {
  const chain = sequence(lesson, index);
  const key = chain.at(-1)!;
  const used = new Set<string>();
  let previous: HTMLElement | undefined, attached: Document | undefined;
  let timer = 0;
  let attempts = 0;
  const click = (e: MouseEvent) => {
    if (
      (previous ?? (attached && locate(attached, key)))?.contains(e.target as Node) &&
      Object.values(needs).includes(key) &&
      lesson.steps[index + 1] &&
      sequence(lesson, index + 1).includes(key)
    )
      timer = window.setTimeout(advance, 100);
  };
  function keyboard(e: KeyboardEvent) {
    if (e.key === 'Escape' && !attached?.querySelector('[role=dialog],dialog[open]')) {
      e.preventDefault();
      back();
    }
  }
  function refresh() {
    const doc = frame.contentDocument;
    if (!doc) return;
    if (doc !== attached) {
      attached = doc;
      doc.addEventListener('click', click, true);
      doc.addEventListener('keydown', keyboard);
    }
    let item =
      previous?.isConnected &&
      previous.getClientRects().length &&
      !previous.closest('[hidden],[aria-hidden=true]')
        ? previous
        : locate(doc, key);
    if ((!item || item.closest('select')) && lesson.id === 'management')
      item = doc.querySelector<HTMLElement>('[aria-label=管理栏目]') ?? undefined;
    ring.hidden = !item;
    if (!item) {
      if (previous) return;
      for (const name of chain.slice(0, -1).reverse()) {
        const control = locate(doc, name);
        if (!control) continue;
        if (name === 'paper' && !control.matches('button,[role=button]')) continue;
        if (!used.has(name)) {
          if (name === 'paper' && attempts++ < 3) return;
          used.add(name);
          control.click();
        }
        break;
      }
      return;
    }
    if (item !== previous) {
      item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      previous = item;
    }
    const r = item.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= frame.clientHeight || r.right <= 0 || r.left >= frame.clientWidth) {
      ring.hidden = true;
      return;
    }
    Object.assign(ring.style, {
      left: r.left - 5 + 'px',
      top: r.top - 5 + 'px',
      width: r.width + 10 + 'px',
      height: r.height + 10 + 'px'
    });
    card.dataset.top = String(
      r.bottom > frame.clientHeight - card.offsetHeight - 32 && r.top > card.offsetHeight + 24
    );
  }
  const interval = window.setInterval(refresh, 220);
  refresh();
  return () => {
    clearInterval(interval);
    clearTimeout(timer);
    attached?.removeEventListener('click', click, true);
    attached?.removeEventListener('keydown', keyboard);
    ring.hidden = true;
  };
}
