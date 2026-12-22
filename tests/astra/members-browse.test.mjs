import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allMembers,
  changeFilter,
  pageRequest,
  rememberCard,
  restoreCard
} from '../../apps/web/app/preview/members/browse.ts';

function params(filters, query = filters.query.trim()) {
  const url = new URL(pageRequest(filters, query), 'https://astra.invalid/');
  assert.equal(url.pathname, '/members/page');
  return Object.fromEntries(url.searchParams);
}

test('成员页保留昵称原输入，传给接口时去除首尾空白并安全编码，筛选从第一页开始', () => {
  const third = { ...allMembers, page: 3 };
  const search = changeFilter(third, { query: '  小白 + 云 & 星#舞%_  ' });
  assert.equal(search.query, '  小白 + 云 & 星#舞%_  ');
  assert.deepEqual(params(search), { q: '小白 + 云 & 星#舞%_', membership: '全部成员', page: '1' });
  const friends = changeFilter({ ...search, page: 8 }, { membership: '其他亲友' });
  assert.deepEqual(params(friends), { q: '小白 + 云 & 星#舞%_', membership: '其他亲友', page: '1' });
  assert.equal(params({ ...friends, page: 2 }).page, '2');
  assert.deepEqual(params(changeFilter(friends, { query: '' })), {
    q: '',
    membership: '其他亲友',
    page: '1'
  });
  assert.deepEqual(params(allMembers), { q: '', membership: '全部成员', page: '1' });
});

test('连续输入时，先前已经提交的关键词不能发出新查询或带出上页结果', () => {
  const first = changeFilter(allMembers, { query: '云' });
  const next = changeFilter({ ...first, page: 4 }, { query: '云海' });
  assert.equal(pageRequest(next, '云'), null);
  assert.equal(pageRequest(next, ''), null);
  assert.deepEqual(params(next, '云海'), { q: '云海', membership: '全部成员', page: '1' });
  assert.equal(pageRequest(first, '云海'), null);
});

function directory() {
  const fields = new Map([['memberFilters', { query: '云', membership: '正式成员', page: 2 }]]);
  const log = [];
  const screen = {
    scrollTop: 468,
    scrollTo(position) {
      log.push(['scroll', position.top]);
      this.scrollTop = position.top;
    },
    getBoundingClientRect: () => ({ top: 12, bottom: 800 })
  };
  const cards = ['first-id', 'second-id'].map((id) => ({
    dataset: { homeCardLink: id },
    focus(options) {
      log.push(['focus', id, options.preventScroll]);
    },
    getBoundingClientRect: () => ({ top: 100, bottom: 355 }),
    scrollIntoView(options) {
      log.push(['reveal', options.block]);
    }
  }));
  const body = {};
  const root = {
    ownerDocument: { body, activeElement: body },
    querySelectorAll: () => cards,
    querySelector: () => ({
      focus() {
        log.push(['heading']);
      }
    })
  };
  rememberCard(fields, screen, 'second-id');
  screen.scrollTop = 0;
  return { fields, screen, root, cards, log, restore: () => restoreCard(fields, root, screen) };
}

test('异步返回后按账号定位卡片，先恢复滚动再聚焦，只执行一次且不清除筛选', () => {
  const { restore, fields, log } = directory();
  restore();
  restore();
  assert.deepEqual(log, [
    ['scroll', 468],
    ['focus', 'second-id', true]
  ]);
  assert.deepEqual([...fields], [['memberFilters', { query: '云', membership: '正式成员', page: 2 }]]);
});

test('卡片移出可视范围时保证可见，成员已不在时焦点回到名册标题', () => {
  const moved = directory();
  moved.cards[1].getBoundingClientRect = () => ({ top: 804, bottom: 1033 });
  moved.restore();
  assert.deepEqual(moved.log.at(-1), ['reveal', 'nearest']);
  const missing = directory();
  missing.cards.pop();
  missing.restore();
  assert.deepEqual(missing.log, [['heading']]);
});

test('等待结果时已经主动移动焦点，不抢回焦点也不调整滚动位置', () => {
  const { root, restore, log } = directory();
  root.ownerDocument.activeElement = {};
  restore();
  root.ownerDocument.activeElement = root.ownerDocument.body;
  restore();
  assert.deepEqual(log, []);
});
