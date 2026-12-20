'use client';

import { beijingDateKey, isMemberId } from '@artzoo/domain';
import { Button } from 'antd';
import dynamic from 'next/dynamic';
import { useState } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { profileDialog } from '../profile/profile-dialog';
import { readWish } from './wish-discussion-client';
import { activitySource, showWishActivity } from './wish-activity';
import { wishChanged } from './wish-session';

const CreateActivityDialog = dynamic(() => import('../activities/create-activity-dialog'), {
  loading: () => <p role="status">正在打开活动表单…</p>
});

export default function WishActivityDialog({
  id,
  close,
  fromForm = false
}: {
  id: string;
  close(): void;
  fromForm?: boolean;
}) {
  const { access } = usePreviewAccount();
  const [day] = useState(() => beijingDateKey(Date.now()));
  // Fetch a fresh version for every opening. Never advance a pending form
  // to the version seen by an underlying paper or a background refresh.
  const { data, loading, error, code, refresh } = useAstra(
    access.canHost && isMemberId(id) ? 'wishes/detail?id=' + id.toLowerCase() : null,
    access.accountId,
    0,
    readWish
  );
  const source = data && activitySource(data, access);
  if (source)
    return (
      <CreateActivityDialog
        key={source.id}
        open
        day={day}
        calendarCard={null}
        referenceHasActivities={false}
        wish={source}
        onClose={close}
        onPublished={(result) => {
          window.dispatchEvent(new Event(wishChanged));
          showWishActivity(source.id, result.id, fromForm);
        }}
      />
    );
  const linked = data?.activity;
  return (
    <PaperModal {...profileDialog} open title="转为活动" onCancel={close} footer={null}>
      {loading ? (
        <p role="status">正在读取心愿…</p>
      ) : code === 'NOT_FOUND' || !isMemberId(id) ? (
        <p role="status">这张心愿单已无法查看。</p>
      ) : error ? (
        <p role="alert">
          {error} <Button onClick={refresh}>重试</Button>
        </p>
      ) : linked ? (
        <>
          <p role="status">这张心愿单已关联活动{linked.canceled ? '，该活动已取消' : ''}。</p>
          <Button onClick={() => showWishActivity(id, linked.id, fromForm)}>查看活动</Button>
        </>
      ) : (
        <p role="status">只有仍为正式成员的心愿作者可以转为活动。</p>
      )}
      <Button type="link" onClick={close}>
        返回心愿
      </Button>
    </PaperModal>
  );
}
