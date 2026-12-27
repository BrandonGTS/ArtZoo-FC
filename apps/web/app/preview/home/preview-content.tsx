import type { ReactNode } from 'react';
import { FeatureBoundary } from '../page-state';
import PreviewHeader, { PreviewPageTitle } from '../preview-header';
import AlbumPreview from './album-preview';
import EventPreview from '../../../components/home-activities';
import styles from './home-preview.module.css';
import LotteryPreview from './lottery-preview';

export default function PreviewContent({ empty, children }: { empty?: string; children?: ReactNode }) {
  return (
    <>
      <div className={styles.content} inert={!!children}>
        <PreviewHeader>
          <PreviewPageTitle title="公会手记" />
        </PreviewHeader>

        <section id="featured" className={styles.features} aria-label="公会精选">
          <FeatureBoundary label="精选相册">
            <AlbumPreview covered={!!children} empty={empty === '1' || empty === 'album'} />
          </FeatureBoundary>

          <div className={styles.featureStack}>
            <FeatureBoundary label="近期活动">
              <EventPreview empty={empty === '1' || empty === 'activity'} />
            </FeatureBoundary>
            <FeatureBoundary label="公会抽奖">
              <LotteryPreview empty={empty === '1' || empty === 'lottery'} />
            </FeatureBoundary>
          </div>
        </section>
      </div>
      {children}
    </>
  );
}
