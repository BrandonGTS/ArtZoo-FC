import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { notFound } from 'next/navigation';
import { isMemberId } from '@artzoo/domain';
import LotteryDetail from '../../../../components/lottery/lottery-detail';
import LotteryPublisher from '../../../../components/lottery/lottery-publisher';
import WishDetail from '../../../../components/wishes/wish-detail';
import WishPublisher from '../../../../components/wishes/wish-publisher';
import PreviewOtherFeature from '../../other/preview-other-feature';
import PreviewOtherLanding from '../../other/preview-other-landing';
import PreviewWishForm from '../../other/preview-wish-form';
import { previewOtherPages } from '../../preview-pages';

type Props = {
  params: Promise<{ section: string; parts?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { section } = await params;
  const page = previewOtherPages.find(({ id }) => id === section);
  return { title: page && 'ArtZoo-D-Astra ' + page.title + '预览' };
}

export default async function PreviewOtherPage({ params, searchParams }: Props) {
  const { section, parts = [] } = await params;
  const page = previewOtherPages.find(({ id }) => id === section);
  if (!page || parts.length > 2) notFound();
  const [id, action] = parts;
  if (!id) return <PreviewOtherLanding page={page} />;
  let content: ReactNode;
  switch (page.id) {
    case 'wishes': {
      const query = await searchParams;
      const commentId = typeof query.commentId === 'string' ? query.commentId : undefined;
      if (id === 'new' && !action) content = <WishPublisher />;
      else if (!isMemberId(id)) notFound();
      else if (!action)
        content = <WishDetail key={id + ':' + (commentId ?? '')} id={id} commentId={commentId} />;
      else if (action === 'edit' || action === 'activity')
        content = <PreviewWishForm id={id} action={action} />;
      else notFound();
      break;
    }
    case 'lotteries':
      if (action) notFound();
      if (id === 'new') content = <LotteryPublisher />;
      else if (isMemberId(id)) content = <LotteryDetail id={id} />;
      else notFound();
      break;
  }
  return <PreviewOtherFeature page={page}>{content}</PreviewOtherFeature>;
}
