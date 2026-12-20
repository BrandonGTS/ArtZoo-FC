'use client';

import { usePathname } from 'next/navigation';
import { useHydrated } from '../../../components/account/use-hydrated';
import { openDetail, closeDetail } from '../list-navigation';
import { MissingState } from '../page-state';
import { usePreviewAccount } from '../profile/preview-account';
import homeStyles from '../home/home-preview.module.css';
import PreviewHeader, { PreviewPageTitle } from '../preview-header';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import ActivitiesCalendar from './activities-calendar';
import ActivityDetailDialog from './activity-detail-dialog';
import { activityTarget } from './activity-session';

export default function ActivitiesPreviewContent() {
  const pathname = usePathname();
  const ready = useHydrated();
  const { activities, now } = usePreviewActivityPlanning();
  const { access } = usePreviewAccount();
  const target = activityTarget(pathname, activities, access.canHost ? access.accountId : null, now);
  const close = () => closeDetail('/activities');
  if (target.kind === 'missing') return <MissingState target="活动" back={close} />;
  return (
    <div className={homeStyles.pageContent}>
      <PreviewHeader announcement="暂无公告">
        <PreviewPageTitle section="Events" title="活动广场" />
      </PreviewHeader>
      {ready && (
        <ActivitiesCalendar
          create={target.kind === 'new'}
          editing={target.kind === 'edit' ? target.activity : undefined}
        />
      )}
      {ready && target.kind === 'detail' && (
        <ActivityDetailDialog
          key={target.activity.id}
          activity={target.activity}
          openedFromNotice={close}
          onEdit={(activity) => openDetail('/activities/' + encodeURIComponent(activity.id) + '/edit')}
        />
      )}
    </div>
  );
}
