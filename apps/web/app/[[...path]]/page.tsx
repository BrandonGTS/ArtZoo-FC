import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { resolveRoute, routeLabel, type Query } from '../preview/routes';
import Screen from '../preview/screen';

type PageProps = { params: Promise<{ path?: string[] }>; searchParams: Promise<Query> };
async function resolvePage({ params, searchParams }: PageProps) {
  const [segments, query] = await Promise.all([params, searchParams]);
  if (segments.path?.some((part) => part.includes('/'))) return null;
  return resolveRoute('/' + (segments.path ?? []).join('/'), query);
}

export async function generateMetadata(props: PageProps): Promise<Metadata> {
  const route = await resolvePage(props);
  return {
    title: route ? routeLabel(route.path) : '页面未找到',
    robots: { index: route?.path === '/', follow: false }
  };
}
export default async function AstraPage(props: PageProps) {
  const route = await resolvePage(props);
  if (!route) notFound();
  if (route.redirect) redirect(route.redirect);
  return <Screen />;
}
