import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bindingFor,
  confirmBinding,
  groups,
  issueBinding,
  secondsLeft,
  unlinkGroup
} from '../../apps/web/app/preview/account/preview-binding.ts';

const [first, second] = groups;
const initial = { bound: [], issued: [] };

test('switching phones on a shared sample profile isolates bindings and pending commands', () => {
  const sample = bindingFor({}, 'a', 'demo', true);
  const issued = issueBinding(sample.state, second, 10);
  const records = { [sample.key]: issued };
  const other = bindingFor(records, 'b', 'demo', true);
  assert.deepEqual(other.state, { bound: [first], issued: [] });
  assert.equal(confirmBinding(other.state, issued.pending, 11), null);
  const linked = confirmBinding(issued, issued.pending, 11);
  records[sample.key] = linked;
  assert.deepEqual(bindingFor(records, 'a', 'demo', true).state.bound, [first, second]);
  assert.deepEqual(bindingFor(records, 'b', 'demo', true).state.bound, [first]);
  assert.deepEqual(bindingFor(records, 'a', 'a', true).state, initial);
});

test('a preview binding command is single-use and scoped to the requested group', () => {
  const issued = issueBinding(initial, first, 0);
  assert.equal(confirmBinding(issued, { ...issued.pending, group: second }, 1), null);
  const linked = confirmBinding(issued, issued.pending, 1);
  assert.deepEqual(linked.bound, [first]);
  assert.equal(issueBinding(linked, first, 2), null);
  assert.equal(issueBinding(linked, 'unknown', 2), null);
  const unlinked = unlinkGroup(linked, first);
  assert.deepEqual(unlinked.bound, []);
  assert.equal(confirmBinding(unlinked, issued.pending, 3), null);
  assert.deepEqual(initial.bound, []);
});

test('expiry, replacement and unlinking invalidate a pending command', () => {
  const issued = issueBinding({ ...initial, bound: [first] }, second, 0);
  const command = issued.pending;
  assert.equal(secondsLeft(command, 299_999), 1);
  assert.deepEqual(confirmBinding(issued, command, 299_999).bound, [first, second]);
  assert.equal(confirmBinding(issued, command, 300_000), null);
  assert.equal(confirmBinding(issueBinding(issued, second, 1), command, 2), null);
  assert.equal(confirmBinding(unlinkGroup(issued, first), command, 2), null);
});

test('the five-command limit holds across groups for fifteen minutes', () => {
  let state = initial;
  for (let i = 0; i < 5; i++) state = issueBinding(state, first, i);
  assert.equal(issueBinding(state, second, 899_999), null);
  assert.equal(issueBinding(state, second, 900_000).pending.group, second);
});
