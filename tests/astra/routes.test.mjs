import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveRoute, safeDestination, routeLabel } from '../../apps/web/app/preview/routes.ts';
import { openDetail, closeDetail } from '../../apps/web/app/preview/list-navigation.ts';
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
  assert.equal(resolveRoute('/wishes/' + id + '/activity').path, '/wishes/' + id + '/activity');
  assert.equal(resolveRoute('/activities/' + id + '/activity'), null);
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
  openDetail('/daily/' + id, browser);
  assert.equal(browser.history.state.astraList, 'visit');
  closeDetail('/daily', browser);
  assert.equal(browser.location.search, '?tag=source');
  entries[0].url = new URL('http://localhost/daily/' + id);
  closeDetail('/daily', browser);
  assert.equal(browser.location.pathname, '/daily');
});
