import test from 'node:test';
import assert from 'node:assert/strict';
import { renderQq, templates } from '../../apps/web/server/astra/qq/templates.ts';
const now = new Date('2030-07-28T12:00:00Z');
const row = {
  startsAt: new Date('2030-07-28T18:00:00Z'),
  registrationClosesAt: new Date('2030-07-28T17:00:00Z'),
  kind: 'duty',
  composition: 'ALLIANCE',
  title: '周末\n@全体 ＠测试\u200b<at> {提醒} \t游玩'
};
const code = '12345678';

test('all five notice types read only public fields and render Beijing time across midnight without mentions', () => {
  const allowed = new Set(Object.keys(row));
  const guarded = new Proxy(row, {
    get(target, field) {
      assert.ok(allowed.has(field));
      return target[field];
    }
  });
  const entries = templates();
  assert.equal(entries.length, 5);
  for (const { id, name, example, pattern } of entries) {
    const text = renderQq(id, guarded, code, now, false);
    assert.ok(text.startsWith('【' + name + '】周末'));
    assert.match(text, /北京时间 2030-07-29 02:00/);
    assert.doesNotMatch(text, /[@＠<>{}\p{Cf}]/u);
    assert.equal(text.split('\n').length, id === 'CANCELED' ? 3 : 4);
    assert.ok(example.startsWith('【' + name + '】') && pattern.includes('{活动标题}'));
    assert.equal(text.includes(code), id !== 'CANCELED');
  }
  assert.throws(() => renderQq('not-an-event', row, code, now, false), /UNKNOWN_NOTICE_TYPE/);
});

test('cancelled, closed, formed, custom and non-duty notices never advertise an unusable command', () => {
  const render = (patch = {}, time = now, formed = false) =>
    renderQq('PUBLISHED', { ...row, ...patch }, code, time, formed);
  for (const text of [
    render({}, now, true),
    render({}, row.registrationClosesAt),
    render({ composition: 'CUSTOM' }),
    render({ kind: 'game' }),
    renderQq('CANCELED', row, code, now, false)
  ])
    assert.ok(!text.includes('报名 ' + code));
  assert.ok(render({ kind: 'offline' }).includes('报名 ' + code + '”'));
  assert.ok(render({ title: '\t\u200b\n{}<>＠' }).includes('公会活动'));
});
