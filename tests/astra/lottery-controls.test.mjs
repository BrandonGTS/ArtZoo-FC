import assert from 'node:assert/strict';
import test from 'node:test';
import { lotteryControls } from '../../apps/web/components/lottery/participation-controls.ts';

const drawAt = '2030-03-01T00:00:00+08:00';
const at = Date.parse(drawAt);
function controls(mode, state, mine = {}, now = at - 1, phase = 'OPEN') {
  return lotteryControls({ mode, state: phase, drawAt, mine: { state, eligible: true, ...mine } }, now);
}
const inactive = (label) => ({ label, disabled: true, action: null });
const leave = (mode) => ({
  label: mode === 'AUTO' ? '退出抽奖' : '取消报名',
  disabled: false,
  action: 'leave'
});

test('普通券可重新报名，自动纳入的券只有真实入选者可以退出，退出后不提供恢复入口', () => {
  for (const state of ['NONE', 'WITHDRAWN'])
    assert.deepEqual(controls('MANUAL', state), [{ label: '报名参与', disabled: false, action: 'join' }]);
  assert.deepEqual(controls('MANUAL', 'ACTIVE'), [leave('MANUAL')]);
  assert.deepEqual(controls('AUTO', 'NONE'), [inactive('尚未自动纳入')]);
  assert.deepEqual(controls('AUTO', 'ACTIVE'), [inactive('已参与'), leave('AUTO')]);
  for (const eligible of [true, false])
    assert.deepEqual(controls('AUTO', 'WITHDRAWN', { eligible }), [inactive('已退出，不可恢复')]);
});

test('身份失效显示真实原因，已报名者仍可退出，未入选者不能报名', () => {
  const mine = { eligible: false, reason: '本场仅限正式成员' };
  for (const mode of ['MANUAL', 'AUTO']) {
    assert.deepEqual(controls(mode, 'NONE', mine), [inactive(mine.reason)]);
    assert.deepEqual(controls(mode, 'ACTIVE', mine), [inactive(mine.reason), leave(mode)]);
    assert.deepEqual(controls(mode, 'ACTIVE', { eligible: false, reason: null }), [
      inactive('当前不符合参与资格'),
      leave(mode)
    ]);
  }
});

test('截止瞬间收回报名与退出操作，已取消和已开奖优先于旧报名状态', () => {
  for (const mode of ['MANUAL', 'AUTO']) {
    for (const state of ['NONE', 'ACTIVE', 'WITHDRAWN']) {
      assert.deepEqual(controls(mode, state, {}, at), [inactive('等待开奖')]);
      assert.deepEqual(controls(mode, state, {}, at + 1), [inactive('等待开奖')]);
      for (const [phase, label] of [
        ['CANCELLED', '本场已取消'],
        ['DRAWN', '本场已开奖']
      ]) {
        for (const now of [at - 1, at + 1])
          assert.deepEqual(controls(mode, state, { eligible: false }, now, phase), [inactive(label)]);
      }
    }
  }
});
