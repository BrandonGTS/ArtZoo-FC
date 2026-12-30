import Image from 'next/image';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { FeatureBoundary } from '../page-state';
import PreviewHeader, { PreviewPageTitle } from '../preview-header';
import AlbumPreview from './album-preview';
import EventPreview from '../../../components/home-activities';
import styles from './home-preview.module.css';
import LotteryPreview from './lottery-preview';

export default function PreviewContent({ empty, children }: { empty?: string; children?: ReactNode }) {
  const isHome = usePathname() === '/';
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
        {isHome && (
          <footer className={styles.filing} aria-label="网站备案">
            <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
              沪ICP备2025144695号-2
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="https://beian.mps.gov.cn/#/query/webSearch?code=31011502408523"
              target="_blank"
              rel="noopener noreferrer"
            >
              <Image src="/artzoo/icons/police-filing.png" alt="" width={16} height={18} unoptimized />
              沪公网安备31011502408523号
            </a>
          </footer>
        )}
      </div>
      {children}
    </>
  );
}
