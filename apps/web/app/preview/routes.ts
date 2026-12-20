import { getPreviewPage, getStandalonePage, previewPages, standalonePages } from './preview-pages';

export type Query = Record<string, string | string[] | undefined>;
const aliases = new Map([
  ['/home', '/'],
  ['/me/profile', '/profile'],
  ['/me/messages', '/messages'],
  ['/me/activities', '/my-activities'],
  ['/me/activity-penalties', '/activity-penalties'],
  ['/admin', '/management'],
  ['/featured', '/#featured'],
  ['/admin/featured', '/album?manage=featured']
]);
const tabs = new Map([
  ['attendance-appeals', 'appeals'],
  ['penalty-appeals', 'appeals'],
  ['contact-requests', 'letters'],
  ['announcements', 'announcements'],
  ['accounts', 'members'],
  ['account-lifecycle', 'members'],
  ['roles', 'members'],
  ['invitations', 'members'],
  ['bot-management', 'robot']
]);
const main = [...previewPages, ...standalonePages];
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const publicIds = ['notice', 'commentId', 'photoId', 'periodActivityId'];
const child = /^\/(daily|activities|album|wishes|lotteries|profile)\/([^/]+)(?:\/(edit|activity))?$/;
const token = /^\/invite\/[A-Za-z0-9_-]{43}$/;
const create = new Set(['wishes', 'activities', 'lotteries']);

function validPage(path: string) {
  if (main.some((page) => page.href === path)) return true;
  const parts = child.exec(path);
  if (!parts) return false;
  const [, section, id, action] = parts;
  if (id === 'new') return !action && create.has(section!);
  return (
    uuid.test(id!) && (!action || section === 'wishes' || (section === 'activities' && action === 'edit'))
  );
}

// Only identifiers and public display filters can cross an alias or a sign-in boundary.
function target(url: string, query: Query) {
  const dest = new URL(url, 'https://astra.invalid');
  const path = dest.pathname;
  for (const key of publicIds) {
    const value = query[key];
    if (typeof value === 'string' && uuid.test(value)) dest.searchParams.set(key, value.toLowerCase());
  }
  if (path === '/lotteries' && query.category === 'completed') dest.searchParams.set('category', 'completed');
  if (path.startsWith('/profile') && query.tab === 'photos') dest.searchParams.set('tab', 'photos');
  if (
    path === '/management' &&
    typeof query.tab === 'string' &&
    [...tabs.values()].includes(query.tab) &&
    !dest.searchParams.has('tab')
  )
    dest.searchParams.set('tab', query.tab);
  if (path === '/album' && query.manage === 'featured') dest.searchParams.set('manage', 'featured');
  return dest.pathname + dest.search + dest.hash;
}

export function resolveRoute(path: string, query: Query = {}): { path: string; redirect?: string } | null {
  if (!path.startsWith('/') || /[?#\\\s]|\/\//.test(path)) return null;
  const preview = path.startsWith('/preview/');
  let next = preview ? path.slice('/preview'.length) : path;
  if (preview && next === '/share') next = '/wishes';
  if (next === '/login' && !preview) return { path: next };
  if (token.test(next) && !preview) return { path: next };
  if (next.startsWith('/invite/') && !preview && next.split('/').length === 3)
    return { path: '/invite/invalid' };
  const admin = /^\/admin\/([^/]+)$/.exec(next);
  const member = /^\/members\/([^/]+)(\/photos)?$/.exec(next);
  if (admin && tabs.has(admin[1]!)) next = '/management?tab=' + tabs.get(admin[1]!);
  else if (member && uuid.test(member[1]!)) next = '/profile/' + member[1] + (member[2] ? '?tab=photos' : '');
  else if (next === '/members' && typeof query.view === 'string' && uuid.test(query.view))
    next = '/profile/' + query.view;
  else if (
    (next === '/album' || next === '/albums') &&
    typeof query.albumId === 'string' &&
    uuid.test(query.albumId)
  )
    next = '/album/' + query.albumId;
  else if (next === '/lotteries' && query.create === '1') next = '/lotteries/new';
  else next = aliases.get(next) ?? next.replace(/^\/albums(?=\/|$)/, '/album');
  const page = next.split(/[?#]/)[0]!;
  if (!validPage(page)) return null;
  // All accepted page names are lowercase. Only their UUIDs accept capitals.
  // Invite tokens and login destinations have already been handled separately.
  const canonical = page.toLowerCase();
  next = canonical + next.slice(page.length);
  if (
    path === next &&
    !publicIds.some((key) => {
      const value = query[key];
      return typeof value === 'string' && uuid.test(value) && value !== value.toLowerCase();
    })
  )
    return { path: canonical };
  const redirect = target(next, query);
  return { path: canonical, redirect };
}

export function safeDestination(value: string | null) {
  if (
    !value ||
    value.length > 2048 ||
    !/^\/(?!\/)/.test(value) ||
    /[\\\s]/.test(value) ||
    [...value].some((c) => c.charCodeAt(0) < 32)
  )
    return '/';
  const u = new URL(value, 'https://astra.invalid');
  // URL parsing normalizes dot segments. Do not turn an ambiguous input into a different destination.
  if (
    u.origin !== 'https://astra.invalid' ||
    u.pathname !== value.split(/[?#]/, 1)[0] ||
    (u.hash && !(u.pathname === '/' && u.hash === '#featured')) ||
    u.searchParams.has('returnTo') ||
    u.searchParams.has('next') ||
    new Set(u.searchParams.keys()).size !== u.searchParams.size
  )
    return '/';
  if (u.hash === '#featured') return '/#featured';
  const query = Object.fromEntries(u.searchParams);
  const resolved = resolveRoute(u.pathname, query);
  if (!resolved || !validPage(resolved.path)) return '/';
  return resolved.redirect ?? target(resolved.path, query);
}
export function routeLabel(path: string) {
  if (path === '/login') return '登录';
  if (path.startsWith('/invite/')) return '邀请注册';
  return getStandalonePage(path)?.label ?? getPreviewPage(path)?.label ?? '页面未找到';
}
