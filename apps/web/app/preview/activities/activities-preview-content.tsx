'use client';

import styles from './activities-preview.module.css';
import { beijingDateKey } from '@artzoo/domain';
import { Button } from 'antd';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import DetailModal from '../detail-modal';
import { openDetail, closeDetail } from '../list-navigation';
import { usePreviewAccount } from '../profile/preview-account';
import { profileDialog } from '../profile/profile-dialog';
import homeStyles from '../home/home-preview.module.css';
import PreviewHeader, { PreviewPageTitle } from '../preview-header';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import ActivitiesCalendar, { type CalendarForm } from './activities-calendar';
import type { PreviewActivity } from './activities-preview-data';
import ActivityDetailDialog from './activity-detail-dialog';
import CreateActivityDialog from './create-activity-dialog';
import { activityTarget } from './activity-session';
import { activityReadPath } from './activity-calendar';
import { useActivityDetail } from './activity-client';

function ReadingActivity({ close }: { close(): void }) {
  const [slow, show] = useState(false);
  useEffect(() => {
    const delay = window.setTimeout(() => show(true), 250);
    return () => window.clearTimeout(delay);
  }, []);
  return slow ? (
    <DetailModal {...profileDialog} open title="活动详情" onCancel={close} footer={null}>
      <p role="status">正在读取活动…</p>
      <Button onClick={close}>返回</Button>
    </DetailModal>
  ) : (
    <span role="status" className={homeStyles.cardAssistiveText}>
      正在读取活动…
    </span>
  );
}

export function ActivityRoute({ path, form }: { path: string; form?: CalendarForm }) {
  const { now } = usePreviewActivityPlanning();
  const { access } = usePreviewAccount();
  const request = activityReadPath(path, access.canHost);
  const { data, loading, error, code, refresh, stale } = useActivityDetail(request);
  const target = activityTarget(path, data ? [data] : [], access.canHost ? access.accountId : null, now);
  const close = () => closeDetail(request && path.endsWith('/edit') ? path.slice(0, -5) : '/activities');
  // The draft and its expected schedule version belong to this visit. Polls may
  // revoke the right to edit, but may not silently rebase unsaved changes.
  const [initial, remember] = useState<PreviewActivity>();
  if (target.kind === 'edit' && !initial) remember(target.activity);
  const denied =
    !!code &&
    ['FORBIDDEN', 'ACCOUNT_DISABLED', 'UNAUTHENTICATED', 'SESSION_CHANGED', 'NOT_FOUND'].includes(code);
  const editing =
    target.kind === 'edit' ? (initial ?? target.activity) : error && !denied ? initial : undefined;
  if (form && access.canHost && (target.kind === 'new' || editing)) {
    return (
      <CreateActivityDialog
        open
        calendarCard={form.calendarCard}
        referenceHasActivities={form.referenceHasActivities}
        day={editing ? beijingDateKey(editing.startsAt) : form.day}
        editing={editing}
        onClose={close}
        onPublished={(result) => {
          form.onPublished(result);
          close();
        }}
      />
    );
  }
  if (target.kind === 'detail') {
    return (
      <ActivityDetailDialog
        activity={target.activity}
        stale={stale}
        openedFromNotice={close}
        onEdit={(activity) => openDetail('/activities/' + encodeURIComponent(activity.id) + '/edit')}
      />
    );
  }
  if (loading && !error) return <ReadingActivity close={close} />;
  return (
    <DetailModal {...profileDialog} open title="活动详情" onCancel={close} footer={null}>
      <p role={error && !denied ? 'alert' : 'status'}>
        {error && !denied ? error : '活动暂时无法查看，内容可能已移除，或当前账号没有查看权限。'}
      </p>
      {error && !denied && (
        <Button onClick={refresh} loading={loading}>
          重试
        </Button>
      )}
      <Button type="link" onClick={close}>
        返回
      </Button>
    </DetailModal>
  );
}

export default function ActivitiesPreviewContent() {
  const path = usePathname().toLowerCase();
  const ready = useHydrated();
  const { access } = usePreviewAccount();
  return (
    <div className={homeStyles.pageContent}>
      <PreviewHeader>
        <PreviewPageTitle title="活动广场" />
        {access.canHost && (
          <button
            className={styles.mobileCreate}
            type="button"
            aria-haspopup="dialog"
            onClick={() => openDetail('/activities/new')}
          >
            ＋ 创建活动
          </button>
        )}
      </PreviewHeader>
      {ready && (
        <ActivitiesCalendar>
          {(form) =>
            path.startsWith('/activities/') ? <ActivityRoute key={path} path={path} form={form} /> : null
          }
        </ActivitiesCalendar>
      )}
    </div>
  );
}
