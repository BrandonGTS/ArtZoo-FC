import home from '../home/home-preview.module.css';

export default function Loading() {
  return (
    <p className={home.pageContent} role="status">
      正在读取活动…
    </p>
  );
}
