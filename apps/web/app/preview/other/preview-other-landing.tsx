import dynamic from 'next/dynamic';
import assets from '../../../static-assets.json';
import styles from '../home/home-preview.module.css';
import type { PreviewOtherPage } from '../preview-pages';

const WishBoard = dynamic(() => import('../wishes/wish-board'));
const LotteryBoard = dynamic(() => import('../lotteries/lottery-board'));

export default function PreviewOtherLanding({ page }: { page: PreviewOtherPage }) {
  const announcement = '暂无公告';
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
