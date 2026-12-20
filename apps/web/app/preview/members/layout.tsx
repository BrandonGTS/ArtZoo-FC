import type { Metadata } from 'next';

export const metadata: Metadata = { title: '成员名册' };

export default function SectionLayout({ children }: { children: React.ReactNode }) {
  return children;
}
