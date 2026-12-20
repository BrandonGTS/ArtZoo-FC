import { FeatureBoundary } from '../page-state';
import PreviewHeader from '../preview-header';
import AlbumPreview from './album-preview';
import EventPreview from './event-preview';
import styles from './home-preview.module.css';
import LotteryPreview from './lottery-preview';

export default function PreviewContent({ empty, incoming }: { empty?: string; incoming?: boolean }) {
  return (
    <div className={styles.content}>
      <PreviewHeader announcement="部队相册欢迎投稿，带上你旅途中最喜欢的一帧。">
        <div className={styles.hero}>
          <h1 className={styles.visuallyHidden}>公会手记</h1>
          <div className={styles.titleGroup}>
            <div className={styles.title} lang="en" aria-hidden="true">
              Guild <em>Journal</em>
            </div>
          </div>
          <p className={styles.subtitle} aria-hidden="true">
            公会手记
          </p>
        </div>
      </PreviewHeader>

      <section id="featured" className={styles.features} aria-label="公会精选">
        <FeatureBoundary label="精选相册">
          <AlbumPreview empty={empty === '1' || empty === 'album'} />
        </FeatureBoundary>

        <div className={styles.featureStack}>
          <FeatureBoundary label="近期活动">
            <EventPreview empty={empty === '1' || empty === 'activity'} />
          </FeatureBoundary>
          <FeatureBoundary label="公会抽奖">
            <LotteryPreview incoming={incoming} empty={empty === '1' || empty === 'lottery'} />
          </FeatureBoundary>
        </div>
      </section>
    </div>
  );
}
