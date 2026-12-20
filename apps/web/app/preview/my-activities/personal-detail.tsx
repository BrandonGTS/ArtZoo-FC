'use client';

import { Button } from 'antd';
import PaperModal from '../../../components/ui/paper-modal';
import { useActivityRead } from '../activities/activity-client';
import { activityReadPath } from '../activities/activity-calendar';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import type { PreviewActivity } from '../activities/activities-preview-data';
import { openDetail } from '../list-navigation';
import { profileDialog } from '../profile/profile-dialog';
import { usePreviewAccount } from '../profile/preview-account';
import { useOffline } from '../use-offline';

export function PersonalState({
  error,
  loading,
  refresh
}: {
  error?: string;
  loading: boolean;
  refresh(): void;
}) {
  const offline = useOffline();
  if (!error) return <p role="status">正在读取活动…</p>;
  return (
    <div role="alert" tabIndex={-1} data-activity-fallback="">
      <p>{offline ? '网络已断开，请联网后重试。' : error}</p>
      <Button disabled={offline} loading={loading} onClick={refresh}>
        重试
      </Button>
    </div>
  );
}

export default function PersonalDetail({ id, close }: { id: string; close(): void }) {
  const { access } = usePreviewAccount();
  const path = access.signed ? activityReadPath('/activities/' + id, false) : null;
  const request = useActivityRead<PreviewActivity>(path);
  const { data, code } = request;
  if (data && data.id === id.toLowerCase())
    return (
      <ActivityDetailDialog
        activity={data}
        openedFromNotice={close}
        onEdit={(activity) => openDetail('/activities/' + encodeURIComponent(activity.id) + '/edit')}
      />
    );
  const unavailable =
    !path ||
    !!data ||
    (!!code &&
      ['NOT_FOUND', 'FORBIDDEN', 'UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'SESSION_CHANGED'].includes(code));
  return (
    <PaperModal
      {...profileDialog}
      open
      title="活动详情"
      footer={null}
      onCancel={close}
      focusable={{ focusTriggerAfterClose: false }}
    >
      {unavailable ? (
        <p role="status">活动暂时无法查看，内容可能已移除，或当前账号没有查看权限。</p>
      ) : (
        <PersonalState {...request} />
      )}
      <Button type="link" onClick={close}>
        返回
      </Button>
    </PaperModal>
  );
}
