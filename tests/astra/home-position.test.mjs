import test from 'node:test';
import assert from 'node:assert/strict';
import { featuredPath } from '../../apps/web/app/preview/album/featured.ts';
import { closeDetail, homeOverlay, openDetail } from '../../apps/web/app/preview/list-navigation.ts';
import {
  homeIndex,
  homeReturn,
  rememberHome,
  restoreHome
} from '../../apps/web/app/preview/home/home-position.ts';
import { frontTicket, homeTicketLocator, resumeDeck } from '../../apps/web/app/preview/home/home-ticket.ts';
import { lotteryPath } from '../../apps/web/app/preview/lotteries/lottery-client.ts';
import { deckRow, turnDeck } from '../../apps/web/app/preview/lotteries/lottery-deck.ts';

const uid = () => crypto.randomUUID();
const account = uid();
const featured = { albumId: uid(), photoId: uid() };
const visit = () => ({ path: '/', account, fields: new Map() });

function navigation(path) {
  const entries = [{ url: new URL(path, 'https://example.test'), state: { astraList: uid() } }];
  return {
    get location() {
      return entries.at(-1).url;
    },
    history: {
      get state() {
        return entries.at(-1).state;
      },
      pushState(state, _, url) {
        entries.push({ state, url });
      },
      replaceState(state, _, url) {
        entries[entries.length - 1] = { state, url };
      },
      back() {
        assert.ok(entries.length > 1);
        entries.pop();
      }
    }
  };
}

function view(selector, activeElement) {
  const calls = [];
  const element = { focus: (options) => calls.push(['focus', options]) };
  const screen = {
    scrollTo: (options) => calls.push(['scroll', options]),
    querySelector: (query) => (query.includes(selector) ? element : null)
  };
  return {
    calls,
    activeElement,
    location: { pathname: '/' },
    querySelector: () => screen
  };
}

test('featured photo, caption, event and ticket return to the actual homepage history entry', () => {
  for (const path of [
    featuredPath(featured, true),
    featuredPath(featured),
    '/activities/' + uid(),
    '/lotteries/' + uid()
  ]) {
    const tab = navigation('/#featured');
    const initial = tab.history.state.astraList;
    openDetail(path, tab);
    assert.equal(tab.location.pathname + tab.location.search, path);
    assert.deepEqual(Object.keys(tab.history.state).sort(), ['astraDetail', 'astraList']);
    assert.equal(tab.history.state.astraList, initial);
    closeDetail('/' + path.split('/')[1], tab);
    assert.equal(tab.location.pathname, '/');
    assert.equal(tab.location.hash, '#featured');
    assert.equal(tab.history.state.astraList, initial);
  }
});

test('only a home dialog keeps home mounted, including photo page turns and back', () => {
  for (const path of [featuredPath(featured, true), '/activities/' + uid(), '/lotteries/' + uid()]) {
    const tab = navigation('/');
    openDetail(path, tab);
    const { pathname } = tab.location;
    assert.equal(homeOverlay(pathname, tab), true);
    assert.equal(homeOverlay(pathname + '/edit', tab), false);
    assert.equal(homeOverlay(pathname, navigation(path)), false);
    tab.history.replaceState(tab.history.state, '', new URL(pathname, tab.location));
    assert.equal(homeOverlay(pathname, tab), true);
    closeDetail('/', tab);
    assert.equal(homeOverlay(pathname, tab), false);
  }
  for (const [source, target] of [
    ['/', featuredPath(featured)],
    ['/', '/activities/new'],
    ['/', '/lotteries/new'],
    ['/activities', '/activities/' + uid()],
    ['/album', featuredPath(featured, true)]
  ]) {
    const tab = navigation(source);
    openDetail(target, tab);
    assert.equal(homeOverlay(tab.location.pathname, tab), false);
  }
});

test('an independent tab with a photo URL closes to its album then list, never a previous account', () => {
  const tab = navigation(featuredPath(featured, true));
  assert.equal(tab.location.searchParams.get('photoId'), featured.photoId);
  closeDetail(featuredPath(featured), tab);
  assert.equal(tab.location.pathname, featuredPath(featured));
  assert.equal(tab.location.search, '');
  closeDetail('/album', tab);
  assert.equal(tab.location.pathname, '/album');
});

test('reordering uses the stable id, and an unavailable item falls back within the remaining list', () => {
  const ids = [uid(), uid(), uid()];
  const saved = { id: ids[2], index: 2 };
  assert.equal(homeIndex(ids), 0);
  assert.equal(homeIndex([], saved), 0);
  assert.equal(homeIndex(ids, saved), 2);
  assert.equal(homeIndex([ids[2], ids[0], ids[1]], saved), 0);
  assert.equal(homeIndex(ids.slice(0, 2), saved), 1);
  assert.equal(homeIndex([ids[1]], saved), 0);
});

test('each home trigger restores the right control and its scroll once after a successful read', () => {
  for (const [target, area, selector] of [
    ['caption', 'photo', '[data-home-caption]'],
    ['photo', 'photo', '[data-home-photo]'],
    ['event', 'event', '[data-home-event] button'],
    ['ticket', 'ticket', '[data-depth="0"] button']
  ]) {
    const entry = visit();
    const marker = rememberHome(entry, account, target, 272);
    assert.deepEqual(marker, { target, top: 272 });
    const ui = view(selector);
    restoreHome(entry, account, area, marker, ui);
    restoreHome(entry, account, area, marker, ui);
    assert.deepEqual(ui.calls, [
      ['scroll', { top: 272, behavior: 'instant' }],
      ['focus', { preventScroll: true }]
    ]);
    assert.equal(homeReturn(entry, account, area), undefined);
  }
});

test('a failed section restores its retry control and a late response cannot steal keyboard focus', () => {
  const entry = visit();
  const photo = rememberHome(entry, account, 'caption', 84);
  const error = view('[data-home-retry="photo"]');
  restoreHome(entry, account, 'photo', photo, error);
  assert.equal(error.calls.length, 2);
  const newer = rememberHome(entry, account, 'event', 179);
  const moved = view('[data-home-event] button', { getAttribute: () => null });
  restoreHome(entry, account, 'event', newer, moved);
  assert.deepEqual(moved.calls, []);
  assert.equal(homeReturn(entry, account, 'event'), undefined);
});

test('account, section and newer choices isolate in-memory locators', () => {
  const entry = visit();
  const other = uid();
  const photo = rememberHome(entry, account, 'photo', 94);
  const ui = view('[data-home-photo]');
  assert.equal(homeReturn(entry, other, 'photo'), undefined);
  assert.equal(homeReturn(entry, account, 'event'), undefined);
  assert.equal(homeReturn({ ...entry, path: '/album' }, account, 'photo'), undefined);
  assert.equal(rememberHome(entry, other, 'event', 0), undefined);
  restoreHome(entry, other, 'photo', photo, ui);
  assert.equal(homeReturn(entry, account, 'photo'), photo);
  const replacement = rememberHome(entry, account, 'caption', 135);
  restoreHome(entry, account, 'photo', photo, ui);
  assert.equal(homeReturn(entry, account, 'photo'), replacement);
  assert.deepEqual(ui.calls, []);
});

test('restoring an edge ticket can locate its new page directly while standby still turns by page', () => {
  const id = uid();
  const spot = { id, page: 2, index: 0 };
  const current = homeTicketLocator(spot);
  const spare = homeTicketLocator();
  const url = lotteryPath({ category: 'home', page: 2 }, account);
  const query = new URLSearchParams(current.path(url).split('?')[1]);
  assert.equal(query.get('target'), id);
  assert.equal(spare.path(url), url);
  assert.equal(current.path('lotteries/page?category=pending'), 'lotteries/page?category=pending');
  assert.equal(current.path('lotteries/detail?id=' + id), 'lotteries/detail?id=' + id);
  const now = frontTicket({ page: 1, items: [{ id: uid() }, { id }] }, spot);
  assert.deepEqual(now, { id, page: 1, index: 1 });
  assert.equal(frontTicket(undefined, now), now);
  assert.equal(frontTicket({ page: 1, items: [] }, now), now);
  current.clear();
  assert.equal(current.path(url), url);
  spare.pin('invalid');
  assert.equal(spare.path(url), url);
});

test('fifty-first ticket and the next backward flip remain recoverable after a failed adjacent request', () => {
  const items = Array.from({ length: 51 }, () => ({ id: uid(), mine: { private: true } }));
  const first = { page: 1, total: 51, pageSize: 50, items: items.slice(0, 50) };
  const last = { page: 2, total: 51, pageSize: 50, items: items.slice(50) };
  const spot = frontTicket(last);
  assert.deepEqual(spot, { page: 2, index: 0, id: items[50].id });
  const current = resumeDeck(spot);
  assert.equal(deckRow(current, 0, last).id, spot.id);
  const waiting = turnDeck(current, last, -1);
  assert.equal(waiting.waiting, -1);
  assert.equal(deckRow(waiting, 0, last).id, spot.id);
  const back = turnDeck(waiting, last, -1, first);
  assert.equal(deckRow(back, 0, first, last).id, items[49].id);
  const forward = turnDeck(back, first, 1, last);
  assert.equal(deckRow(forward, 0, last, first).id, spot.id);
  assert.deepEqual(resumeDeck(), { page: 1, index: 0, turns: 0, swapped: false });
});
