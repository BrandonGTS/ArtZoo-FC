import type { Metadata } from 'next';
import { MissingState } from './preview/page-state';

export const metadata: Metadata = { title: '页面未找到', robots: { index: false, follow: false } };
export default function NotFound() {
  return <MissingState />;
}
