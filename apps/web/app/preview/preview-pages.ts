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
