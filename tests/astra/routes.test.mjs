import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRoute, safeDestination, routeLabel } from '../../apps/web/app/preview/routes.ts';
import { openDetail, closeDetail, detailSection } from '../../apps/web/app/preview/list-navigation.ts';
import { previewRestriction, previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';

const id = '25b0179f-0700-41d7-a2ae-9d430fa1d457';
test('all twelve screens have exactly one public name and a preview alias', () => {
  const screens = [
    'home',
    'daily',
    'album',
    'wishes',
    'activities',
    'lotteries',
    'members',
    'profile',
    'messages',
    'my-activities',
    'activity-penalties',
    'management'
  ];
  const guest = previewAccess('anonymous', '正式成员', 'SUPER_ADMIN');
  for (const [index, label] of screens.entries()) {
    const path = label === 'home' ? '/' : '/' + label;
    assert.equal(resolveRoute(path).path, path);
    assert.equal(
      resolveRoute('/preview/' + label, { as: 'owner', access: '1', state: 'disabled' }).redirect,
      path
    );
    assert.notEqual(routeLabel(path), '页面未找到');
    assert.equal(previewRestriction(path, guest), index >= 6 ? 'login' : undefined);
  }
});
test('deep links and administrator shortcuts preserve approved context only', () => {
  for (const [old, now] of Object.entries({
    '/preview/share': '/wishes',
    '/home': '/',
    '/albums': '/album',
    ['/albums/' + id]: '/album/' + id,
    ['/members/' + id + '/photos']: '/profile/' + id + '?tab=photos',
    '/me/profile': '/profile',
    '/me/activities': '/my-activities',
    '/me/messages': '/messages',
    '/me/activity-penalties': '/activity-penalties',
    '/admin': '/management',
    '/admin/bot-management': '/management?tab=robot',
    '/admin/announcements': '/management?tab=announcements',
    '/admin/featured': '/album?manage=featured',
    '/admin/roles': '/management?tab=members',
    '/admin/attendance-appeals': '/management?tab=appeals',
    '/admin/contact-requests': '/management?tab=letters'
  }))
    assert.equal(resolveRoute(old).redirect, now);
  for (const name of ['activities', 'daily', 'album', 'lotteries', 'wishes', 'profile']) {
    const path = '/' + name + '/' + id;
    assert.equal(resolveRoute(path).path, path);
    assert.equal(
      resolveRoute('/preview' + path, { commentId: id, as: 'friend' }).redirect,
      path + '?commentId=' + id
    );
  }
  for (const value of [
    '//external.test',
    'https://external.test',
    '/login',
    '/api/private',
    '/invite/secret',
    '/unknown',
    '/\\external.test',
    '/daily/fake',
    '/teams',
    '/resources',
    '/admin/official-events',
    '/help-demo'
  ])
    assert.equal(safeDestination(value), '/');
  assert.equal(
    safeDestination('/wishes/' + id + '?commentId=' + id + '&secret=unused'),
    '/wishes/' + id + '?commentId=' + id
  );
  assert.equal(resolveRoute('/wishes/new').path, '/wishes/new');
  assert.equal(resolveRoute('/wishes/' + id + '/edit').path, '/wishes/' + id + '/edit');
  for (const path of ['/wishes/' + id + '/activity', '/preview/wishes/' + id + '/activity']) {
    assert.equal(resolveRoute(path), null);
    assert.equal(safeDestination(path), '/');
  }
  assert.equal(resolveRoute('/activities/' + id + '/activity'), null);
});
test('相册旧路径与编号组合直达、登录回跳保留照片，丢弃身份和多余字段', () => {
  const photoId = 'c536116c-63e7-40fb-ae50-4bc80f4ddce8';
  for (const path of ['/albums', '/preview/albums', '/album', '/preview/album']) {
    const query = { albumId: id.toUpperCase(), photoId: photoId.toUpperCase(), as: 'owner', unused: 's' };
    const target = '/album/' + id + '?photoId=' + photoId;
    assert.deepEqual(resolveRoute(path, query), { path: '/album/' + id, redirect: target });
    assert.equal(safeDestination(path + '?' + new URLSearchParams(query)), target);
    assert.equal(resolveRoute(path, { albumId: 'invalid' }).path, '/album');
  }
  assert.equal(safeDestination('/albums?albumId=' + id + '&albumId=' + id), '/');
  assert.equal(resolveRoute('/albums/' + id, { albumId: photoId }).redirect, '/album/' + id);
});
test('详情页统一 UUID 大小写，保留私密邀请的原始大小写', () => {
  const upper = id.toUpperCase();
  for (const name of ['activities', 'daily', 'album', 'wishes', 'lotteries', 'profile']) {
    const next = '/' + name + '/' + id;
    assert.deepEqual(resolveRoute('/' + name + '/' + upper), { path: next, redirect: next });
    assert.equal(safeDestination('/' + name + '/' + upper), next);
    assert.deepEqual(resolveRoute(next), { path: next });
  }
  const album = '/album/' + id;
  assert.equal(resolveRoute(album, { photoId: upper }).redirect, album + '?photoId=' + id);
  assert.deepEqual(resolveRoute(album, { photoId: id }), { path: album });
  assert.equal(resolveRoute('/members/' + upper + '/photos').redirect, '/profile/' + id + '?tab=photos');
  assert.equal(safeDestination('/profile/' + upper + '?tab=photos'), '/profile/' + id + '?tab=photos');
  const invitation = '/invite/' + 'Ab_'.repeat(14) + 'X';
  assert.deepEqual(resolveRoute(invitation), { path: invitation });
});

test('a detail opened here consumes exactly one entry, a direct link stays on site', () => {
  const entries = [{ url: new URL('http://localhost/daily?tag=source'), state: { astraList: 'visit' } }];
  const browser = {
    get location() {
      return entries.at(-1).url;
    },
    history: {
      get state() {
        return entries.at(-1).state;
      },
      pushState(state, _, url) {
        entries.push({ url, state });
      },
      replaceState(state, _, url) {
        entries[entries.length - 1] = { url, state };
      },
      back() {
        assert.ok(entries.length > 1);
        entries.pop();
      }
    }
  };
  assert.equal(detailSection(browser), undefined);
  openDetail('/daily/' + id, browser);
  assert.equal(detailSection(browser), '/daily');
  assert.equal(browser.history.state.astraList, 'visit');
  closeDetail('/daily', browser);
  assert.equal(browser.location.search, '?tag=source');
  entries[0].url = new URL('http://localhost/daily/' + id);
  closeDetail('/daily', browser);
  assert.equal(browser.location.pathname, '/daily');
  for (const path of ['/', '/activities/' + id, '/album/' + id]) {
    entries[0].url = new URL('http://localhost' + path);
    openDetail('/album/' + id + '?photoId=' + id, browser);
    assert.equal(detailSection(browser), '/' + path.split('/')[1]);
    closeDetail('/album', browser);
    assert.equal(browser.location.pathname, path);
    assert.equal(detailSection(browser), undefined);
  }
  entries[0].state = { astraDetail: 'stale-document' };
  assert.equal(detailSection(browser), undefined);
});
