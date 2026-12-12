import dynamic from 'next/dynamic';
import assets from '../../../static-assets.json';
import styles from '../home/home-preview.module.css';
import type { PreviewOtherPage } from '../preview-pages';

const WishBoard = dynamic(() => import('../wishes/wish-board'));
const LotteryBoard = dynamic(() => import('../lotteries/lottery-board'));

export default function PreviewOtherLanding({ page }: { page: PreviewOtherPage }) {
  const announcement = '本周六 20:00 公会团本开荒，记得提前上线集合。';
  return (
    <main className={styles.pageContent}>
      {page.id === 'wishes' ? (
        <>
          <link
            rel="stylesheet"
            href={assets.stylesheetMetadata.find((sheet) => sheet.source === 'DymonShouXieTi.css')?.url}
            precedence="default"
          />
          <WishBoard announcement={announcement} title={page.title} />
        </>
      ) : (
        <LotteryBoard announcement={announcement} />
      )}
    </main>
  );
}
