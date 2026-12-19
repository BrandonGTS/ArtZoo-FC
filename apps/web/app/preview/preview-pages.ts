export const penaltiesPath = '/preview/activity-penalties';
export const managementPath = '/preview/management';
export const myActivitiesPath = '/preview/my-activities';

const standalonePages = [
  { id: 'profile', href: '/preview/profile', label: '个人主页' },
  { id: 'members', href: '/preview/members', label: '成员名册' },
  { id: 'messages', href: '/preview/messages', label: '消息中心' },
  { id: 'my-activities', href: myActivitiesPath, label: '我的活动' },
  { id: 'activity-penalties', href: penaltiesPath, label: '处罚与申诉' },
  { id: 'management', href: managementPath, label: '管理中心' }
] as const;

export function getStandalonePage(pathname: string) {
  return standalonePages.find((page) => page.href === pathname);
}

const previewMainPages = [
  { id: 'home', href: '/preview/home', label: '首页' },
  { id: 'daily', href: '/preview/daily', label: '日常' },
  { id: 'activities', href: '/preview/activities', label: '活动' },
  { id: 'album', href: '/preview/album', label: '相册' }
] as const;

export const previewOtherPages = [
  { id: 'wishes', href: '/preview/wishes', label: '心愿', title: '心愿板', sectionTitle: 'Wishes' },
  { id: 'lotteries', href: '/preview/lotteries', label: '抽奖', title: '抽奖', sectionTitle: 'Lottery' }
] as const;

export const previewPages = [...previewMainPages, ...previewOtherPages] as const;
export type PreviewPage = (typeof previewPages)[number];
export type PreviewOtherPage = (typeof previewOtherPages)[number];

export function isPreviewOtherPage(page: PreviewPage): page is PreviewOtherPage {
  return 'title' in page;
}

export function getPreviewPage(pathname: string) {
  return previewPages.find(
    (page) => pathname === page.href || (isPreviewOtherPage(page) && pathname.startsWith(page.href + '/'))
  );
}
