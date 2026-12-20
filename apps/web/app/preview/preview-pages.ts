export const penaltiesPath = '/activity-penalties';
export const managementPath = '/management';
export const myActivitiesPath = '/my-activities';

export const standalonePages = [
  { id: 'profile', href: '/profile', label: '个人主页' },
  { id: 'members', href: '/members', label: '成员名册' },
  { id: 'messages', href: '/messages', label: '消息中心' },
  { id: 'my-activities', href: myActivitiesPath, label: '我的活动' },
  { id: 'activity-penalties', href: penaltiesPath, label: '处罚与申诉' },
  { id: 'management', href: managementPath, label: '管理中心' }
] as const;

export function getStandalonePage(pathname: string) {
  const path = pathname.replace(/^\/preview\//, '/');
  return standalonePages.find(
    (page) => page.href === path || (page.id === 'profile' && path.startsWith('/profile/'))
  );
}

const previewMainPages = [
  { id: 'home', href: '/', label: '首页' },
  { id: 'daily', href: '/daily', label: '日常' },
  { id: 'activities', href: '/activities', label: '活动' },
  { id: 'album', href: '/album', label: '相册' }
] as const;

export const previewOtherPages = [
  { id: 'wishes', href: '/wishes', label: '心愿', title: '心愿板', sectionTitle: 'Wishes' },
  { id: 'lotteries', href: '/lotteries', label: '抽奖', title: '抽奖', sectionTitle: 'Lottery' }
] as const;

export const previewPages = [...previewMainPages, ...previewOtherPages] as const;
export type PreviewPage = (typeof previewPages)[number];
export type PreviewOtherPage = (typeof previewOtherPages)[number];

export function isPreviewOtherPage(page: PreviewPage): page is PreviewOtherPage {
  return 'title' in page;
}

export function getPreviewPage(pathname: string) {
  if (pathname === '/preview/home') return previewPages[0];
  pathname = pathname.replace(/^\/preview\//, '/');
  return previewPages.find(
    (page) => pathname === page.href || (page.id !== 'home' && pathname.startsWith(page.href + '/'))
  );
}
