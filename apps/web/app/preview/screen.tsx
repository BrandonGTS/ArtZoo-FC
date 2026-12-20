'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { closeDetail } from './list-navigation';
import { getStandalonePage, getPreviewPage, isPreviewOtherPage } from './preview-pages';
import { MissingState, LoadingState, PreviewPageBody } from './page-state';
import PreviewContent from './home/preview-content';
import DailyPreviewContent from './daily/daily-preview-content';
import AlbumPreviewContent from './album/album-preview-content';
import ActivitiesPreviewContent from './activities/activities-preview-content';
import PreviewOtherLanding from './other/preview-other-landing';

const Profile = dynamic(() => import('./profile/profile'), { loading: LoadingState });
const Members = dynamic(() => import('./members/screen'), { loading: LoadingState });
const Messages = dynamic(() => import('./messages/screen'), { loading: LoadingState });
const MyActivities = dynamic(() => import('./my-activities/screen'), { loading: LoadingState });
const Penalties = dynamic(() => import('./activity-penalties/screen'), { loading: LoadingState });
const Management = dynamic(() => import('./management/screen'), { loading: LoadingState });

export default function Screen() {
  return (
    <PreviewPageBody>
      <Content />
    </PreviewPageBody>
  );
}
function Content() {
  const path = usePathname();
  const standalone = getStandalonePage(path);
  switch (standalone?.id) {
    case 'profile': {
      const id = path.split('/profile/')[1];
      return (
        <Profile key={id ?? 'self'} memberId={id} back={id ? () => closeDetail('/members') : undefined} />
      );
    }
    case 'members':
      return <Members />;
    case 'messages':
      return <Messages />;
    case 'my-activities':
      return <MyActivities />;
    case 'activity-penalties':
      return <Penalties />;
    case 'management':
      return <Management />;
  }
  if (path === '/login' || path.startsWith('/invite/')) return <PreviewContent />;
  const page = getPreviewPage(path);
  if (!page) return <MissingState />;
  if (isPreviewOtherPage(page)) return <PreviewOtherLanding page={page} />;
  if (page.id === 'daily') return <DailyPreviewContent />;
  if (page.id === 'activities') return <ActivitiesPreviewContent />;
  if (page.id === 'album') return <AlbumPreviewContent />;
  return <PreviewContent />;
}
