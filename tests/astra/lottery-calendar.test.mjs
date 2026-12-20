import assert from 'node:assert/strict';
import test from 'node:test';
import { earliestMonthlyDrawAt, monthBounds, monthlyLotteryWindow } from '@artzoo/domain';

const midnight = (day) => new Date(day + 'T00:00:00+08:00');

test('月签日历按北京零点跨月，覆盖平年、闰年、大小月、跨年和非闰世纪年', () => {
  for (const [month, days, next] of [
    ['2028-02', 29, '2028-03'],
    ['2030-02', 28, '2030-03'],
    ['2030-04', 30, '2030-05'],
    ['2030-12', 31, '2031-01'],
    ['2100-02', 28, '2100-03']
  ]) {
    const start = midnight(month + '-01');
    const end = midnight(next + '-01');
    assert.deepEqual(monthBounds(month), { start, end, days });
    assert.equal(monthlyLotteryWindow(month, start).maxDays, days);
    assert.deepEqual(earliestMonthlyDrawAt(month, days, start), end);
    const last = new Date(end.getTime() - 1);
    assert.equal(monthlyLotteryWindow(month, last).maxDays, 1);
    assert.deepEqual(earliestMonthlyDrawAt(month, 1, last), end);
    assert.equal(monthlyLotteryWindow(month, end).maxDays, 0);
  }
});

test('本月含今天，未来月从一号开始，未满一天的最后一分钟也算一个签到日', () => {
  const justBefore = new Date('2030-11-14T15:59:59.999Z');
  const at = new Date('2030-11-14T16:00:00Z');
  assert.equal(monthlyLotteryWindow('2030-11', justBefore).maxDays, 17);
  assert.deepEqual(monthlyLotteryWindow('2030-11', at), {
    firstAvailableDay: midnight('2030-11-15'),
    maxDays: 16
  });
  assert.deepEqual(earliestMonthlyDrawAt('2030-11', 16, at), midnight('2030-12-01'));
  assert.deepEqual(monthlyLotteryWindow('2030-12', at), {
    firstAvailableDay: midnight('2030-12-01'),
    maxDays: 31
  });
  assert.deepEqual(earliestMonthlyDrawAt('2030-12', 2, at), midnight('2030-12-03'));
});

test('错误月份不能依靠日期进位落入其他签到月', () => {
  for (const month of ['2030-00', '2030-13', '2030-1', '2030-02-01', '2019-12', '2101-01'])
    assert.throws(() => monthBounds(month));
});
