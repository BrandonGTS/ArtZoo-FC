'use client';

import Link from 'next/link';
import ActivityPublisher from '../../../components/activities/activity-publisher';
import { ActivityHeading } from '../../../components/activities/activity-ui';
import { useAuthSession } from '../../../components/auth-session';
import { useApiResource } from '../../../components/shared/use-api-resource';
import { WishPublishingProvider } from '../../../components/wishes/activity-publishing';
import WishPublisher from '../../../components/wishes/wish-publisher';
import type { WishDetail } from '../../../server/wishes/contract';

export default function PreviewWishForm({ id, action }: { id: string; action: 'edit' | 'activity' }) {
  const { session } = useAuthSession();
  const resource = useApiResource<WishDetail>('/api/wishes/' + encodeURIComponent(id), {
    adapter: 'activity'
  });
  const wish = resource.data;
  const href = '/preview/wishes/' + encodeURIComponent(id);
  const editing = action === 'edit';
  if (wish?.isAuthor && !resource.error) {
    if (editing) return <WishPublisher initialWish={wish} />;
    if (session?.user?.membership === 'MEMBER' && !wish.activity) {
      return (
        <WishPublishingProvider wish={{ id, title: wish.title, body: wish.body, afterPublish: href }}>
          <ActivityPublisher />
        </WishPublishingProvider>
      );
    }
  }
  return (
    <main className="home-content">
      <ActivityHeading title={editing ? '修改心愿' : '创建关联正式活动'}>
        <Link href={href}>返回心愿详情</Link>
      </ActivityHeading>
      {resource.loading && <p role="status">正在读取心愿…</p>}
      {resource.error && <p role="alert">{resource.error}</p>}
      {!resource.loading && !resource.error && (
        <p>{wish?.activity && !editing ? '该心愿已关联正式活动。' : '当前账号无权进行此操作。'}</p>
      )}
    </main>
  );
}
