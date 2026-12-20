import type { Metadata } from 'next';

export const metadata: Metadata = { title: '我的活动' };

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
