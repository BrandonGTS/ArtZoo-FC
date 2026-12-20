import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromBeijingPicker } from '@artzoo/domain';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { createImageBatch } from '../../apps/web/app/preview/media-client.ts';
import {
  activityFromDraft,
  applyActivityTemplate,
  catalogDuty,
  createActivityDraft,
  draftFromActivity,
  draftSchedule,
  draftSeatTemplate,
  saveActivityTemplate,
  validatePreviewDraft
} from '../../apps/web/app/preview/activities/preview-activity-draft.ts';
import { activityPayload, activityWriter } from '../../apps/web/app/preview/activities/activity-submit.ts';

const uuid = () => crypto.randomUUID();
const owner = uuid();
const date = '2028-02-29';
const startsAt = date + 'T23:45';
const start = fromBeijingPicker(startsAt);
const now = start.getTime() - 3_600_000;
const meeting = { kind: 'offline', location: '线下地址', meeting: '见面说明' };
const draft = (changes = {}) => ({
  ...createActivityDraft(),
  title: '周末活动',
  startsAt,
  agenda: [
    { id: 'first', minutesAfterStart: 0, description: '集合' },
    { id: 'second', minutesAfterStart: 90, description: '合照' }
  ],
  requirements: '提前到场',
  ...changes
});
const issue = (state, options = {}) =>
  validatePreviewDraft(state, draftSchedule(state, date), { now, ...options })?.field;
const preview = (state) => activityFromDraft(state, uuid(), fromBeijingPicker(state.startsAt));
const create = { action: 'create' };
function receipt(id = uuid()) {
  return { id, ids: [id], startsAt: start.toISOString(), scheduleVersion: 1 };
}
const options = () => ({ signal: new AbortController().signal });
const invalid = (e) => errorDetail(e).code === 'VALIDATION_ERROR';

test('the game cutoff is strict and independent of the device timezone', () => {
  for (const kind of ['duty', 'social']) {
    const state = draft({ kind });
    assert.equal(issue(state), undefined);
    const game = preview(state);
    assert.equal(game.startsAt, '2028-02-29T15:45:00.000Z');
    assert.equal(game.registrationClosesAt, '2028-02-29T15:15:00.000Z');
    const close = Date.parse(game.registrationClosesAt);
    assert.equal(issue(state, { now: close - 1 }), undefined);
    assert.equal(issue(state, { now: close }), 'startsAt');
    assert.equal(issue(state, { now: close, editing: game }), undefined);
    assert.equal(issue({ ...state, startsAt: date + 'T23:44' }, { now: close, editing: game }), 'startsAt');
  }
  for (const value of ['2027-02-29T20:00', startsAt + ':30', '0000-01-01T00:00', 'invalid', null])
    assert.equal(issue(draft({ startsAt: value })), 'startsAt');
});

test('offline closes at opening by default, and an expired deadline locks both times only', () => {
  const base = draft(meeting);
  assert.equal(preview(base).registrationClosesAt, start.toISOString());
  for (const lead of [-1, 0.5, 60, 61])
    assert.equal(issue({ ...base, registrationLeadMinutes: lead }), 'registrationLeadMinutes');
  const state = { ...base, registrationLeadMinutes: 25 };
  const editing = preview(state);
  const options = { now: Date.parse(editing.registrationClosesAt), editing };
  assert.equal(issue({ ...state, title: '变更标题' }, options), undefined);
  assert.equal(issue({ ...state, registrationLeadMinutes: 0 }, options), 'registrationLeadMinutes');
  assert.equal(issue({ ...state, startsAt: '2028-03-01T00:30' }, options), 'registrationLeadMinutes');
  assert.equal(
    draftFromActivity({ ...editing, registrationLeadMinutes: undefined }).registrationLeadMinutes,
    25
  );
  assert.equal(issue(state, { now: start.getTime(), editing }), 'startsAt');
});

test('changing a template date preserves the agenda and lead through midnight without retaining the previous cover', () => {
  const state = draft({ ...meeting, registrationLeadMinutes: 90 });
  const saved = saveActivityTemplate(state, date);
  assert.equal(saved.time, '23:45');
  assert.equal(saved.seriesEndOffset, null);
  assert.equal('startsAt' in saved, false);
  const applied = applyActivityTemplate(saved, '2028-12-31');
  assert.equal(applied.startsAt, '2028-12-31T23:45');
  assert.equal(applied.artwork, undefined);
  assert.deepEqual(applied.agenda, state.agenda);
  assert.equal(preview(applied).registrationClosesAt, '2028-12-31T14:15:00.000Z');
  assert.equal(issue({ ...state, startsAt: null }, { template: true }), undefined);
  assert.equal(issue(state, { template: true, now: start.getTime() + 1 }), undefined);
  const untimed = saveActivityTemplate({ ...state, startsAt: null }, date);
  assert.equal(applyActivityTemplate(untimed, '2028-12-31').startsAt, null);
  const old = { ...saveActivityTemplate(draft(), date), dutyId: 'removed' };
  assert.equal(issue(applyActivityTemplate(old, date)), 'dutyId');
});

test('agenda order, end boundary, missing content and combined Unicode length are enforced', () => {
  const state = draft({ title: '🌙'.repeat(100) });
  assert.equal(issue(state), undefined);
  assert.equal(issue({ ...state, title: state.title + 'x' }), 'title');
  assert.equal(issue({ ...state, duration: 89 }), 'agenda-time-second');
  assert.equal(issue({ ...state, duration: 0 }), 'duration');
  assert.equal(issue({ ...state, agenda: state.agenda.toReversed() }), 'agenda-time-first');
  assert.equal(
    issue({ ...state, agenda: [{ ...state.agenda[0], minutesAfterStart: null }] }),
    'agenda-time-first'
  );
  assert.equal(issue({ ...state, agenda: [] }), 'requirements');
  assert.equal(issue({ ...state, requirements: ' ' }), 'requirements');
  assert.equal(issue({ ...state, requirements: '🌙'.repeat(1996) }), undefined);
  assert.equal(issue({ ...state, requirements: '🌙'.repeat(1997) }), 'requirements');
  assert.equal(issue(draft({ ...meeting, location: '🌙'.repeat(501) })), 'location');
  assert.equal(issue(draft({ ...meeting, meeting: '🌙'.repeat(2001) })), 'meeting');
});

test('custom and catalog duties fill missing seat rules and preserve the selected party on edit', () => {
  const state = draft({
    dutyType: 'OTHER',
    customDuty: '活动副本',
    composition: 'ALLIANCE',
    seatRequirements: [{ kind: 'JOB', job: '骑士' }]
  });
  assert.equal(issue(state), undefined);
  const seats = draftSeatTemplate(state);
  assert.deepEqual(seats.map((s) => s.groupKey).join(''), 'AAAAAAAABBBBBBBBCCCCCCCC');
  const saved = activityPayload(state);
  assert.equal(saved.capacity, 24);
  assert.equal(saved.seatRequirements.length, 24);
  assert.deepEqual(saved.seatRequirements[0], state.seatRequirements[0]);
  assert.deepEqual(saved.seatRequirements[1], { kind: 'ROLE', role: 'HEALER' });
  const restored = draftFromActivity({ ...preview(state), composition: state.composition });
  assert.equal(restored.composition, 'ALLIANCE');
  assert.equal(restored.customDuty, '活动副本');
  for (const n of [0, 201, 1.25])
    assert.equal(issue({ ...state, composition: 'CUSTOM', customCapacity: n }), 'customCapacity');
  for (const n of [1, 200])
    assert.equal(issue({ ...state, composition: 'CUSTOM', customCapacity: n }), undefined);
  const game = draft();
  const duty = catalogDuty(game);
  const restoredGame = draftFromActivity({ ...preview(game), dutyId: duty.id, location: '旧称' });
  assert.equal(restoredGame.dutyId, duty.id);
  assert.equal(restoredGame.composition, duty.partyComposition);
  assert.equal(activityPayload(game).capacity, duty.capacity);
});

test('a social draft does not send stale location, instructions or seats', () => {
  const state = draft({
    ...meeting,
    unlimited: true,
    seatRequirements: [{ kind: 'ANY' }],
    registrationLeadMinutes: 47
  });
  const offline = activityPayload(state);
  assert.equal(offline.capacity, null);
  assert.deepEqual(offline.seatRequirements, []);
  const social = activityPayload({ ...state, kind: 'social' });
  assert.equal(social.unlimited, false);
  assert.equal(social.location, '');
  assert.equal(social.meeting, '');
  assert.equal(social.registrationLeadMinutes, undefined);
  assert.deepEqual(social.seatRequirements, []);
  assert.equal(issue({ ...state, kind: 'social', capacity: 201 }), 'capacity');
  assert.throws(() => activityPayload({ ...state, mode: 'SERIES' }), invalid);
  for (const art of [
    'blob:browser-local',
    'data:image/png;base64,local',
    'https://example.invalid/photo.jpg'
  ])
    assert.throws(() => activityPayload(state, art), invalid);
});

test('cover transfer and create can both lose responses without duplicating either operation', async (t) => {
  const requests = [],
    sent = [];
  const media = uuid(),
    base = '/api/astra/media/' + media + '/';
  const old = globalThis.XMLHttpRequest;
  t.after(() => {
    if (old === undefined) delete globalThis.XMLHttpRequest;
    else globalThis.XMLHttpRequest = old;
  });
  globalThis.XMLHttpRequest = class {
    upload = {};
    headers = new Headers();
    open(method, path) {
      this.path = path;
    }
    setRequestHeader(key, value) {
      this.headers.set(key, value);
    }
    send(file) {
      sent.push([this.path, this.headers.get('X-Astra-Request-Id'), file]);
      if (sent.length === 1) {
        this.onerror();
        return;
      }
      this.status = 200;
      this.response = {
        ok: true,
        data: {
          kind: 'activity',
          id: media,
          preview: base + 'preview',
          thumbnail: base + 'thumbnail',
          original: base + 'original',
          width: 12,
          height: 12,
          frames: 1
        }
      };
      this.onload();
    }
  };
  const file = new File(['cover'], 'image.png', { type: 'image/png' });
  const cover = createImageBatch(owner, [file], 'activity');
  const write = activityWriter(owner, async (path, body, id) => {
    requests.push({ path, body, id });
    if (requests.length === 1) throw new Error('response lost');
    return path.endsWith('template-save') ? { id: uuid(), version: 1 } : receipt();
  });
  const submit = () => write(owner, create, draft(), { ...options(), cover });
  await assert.rejects(submit(), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  assert.equal(requests.length, 0);
  await assert.rejects(submit(), /response lost/);
  await write(owner, { action: 'template-save' }, draft(), { ...options(), cover });
  const accepted = await submit();
  assert.ok(accepted.startsAt);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[0][0], '/api/astra/media?kind=activity&ext=png');
  assert.equal(sent[0][2], file);
  assert.equal(requests[0].body.draft.artwork, base + 'preview');
  assert.deepEqual(requests[0], requests[2]);
  assert.notEqual(requests[0].id, requests[1].id);
  assert.deepEqual(
    requests.map((row) => row.path),
    ['activities/create', 'activities/template-save', 'activities/create']
  );
});

test('template writes carry only their own version and deletion skips cover and draft', async () => {
  const id = uuid(),
    calls = [];
  const write = activityWriter(owner, async (path, body, key) => {
    calls.push({ path, body, key });
    return { id, version: 8 };
  });
  const template = { id, version: 7 };
  await write(owner, { action: 'template-save', ...template }, draft(), options());
  await write(owner, { action: 'template-remove', ...template }, draft(), {
    ...options(),
    cover: { run: () => assert.fail() }
  });
  assert.equal(calls[0].path, 'activities/template-save');
  assert.deepEqual(calls[0].body, { ...template, draft: activityPayload(draft()) });
  assert.equal(calls[1].path, 'activities/template-remove');
  assert.deepEqual(calls[1].body, template);
});

test('invalid success and stale edits never close an editor and new versions get a new receipt', async () => {
  const id = uuid(),
    edit = { action: 'edit', id, scheduleVersion: 12 },
    calls = [];
  const write = activityWriter(owner, async (path, body, requestId) => {
    calls.push({ path, body, requestId });
    if (calls.length === 1) return receipt();
    if (calls.length === 2) return { id };
    if (calls.length === 3) throw new Error('version conflict');
    return { ...receipt(id), scheduleVersion: 14 };
  });
  const submit = (cmd = edit) => write(owner, cmd, draft(), options());
  for (let i = 0; i < 2; i++)
    await assert.rejects(submit(), (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE');
  await assert.rejects(submit(), /version conflict/);
  await submit({ ...edit, scheduleVersion: 13 });
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[1], calls[2]);
  assert.equal(calls[0].path, 'activities/edit');
  assert.equal(calls[0].body.scheduleVersion, 12);
  assert.equal(calls[3].body.scheduleVersion, 13);
  assert.notEqual(calls[0].requestId, calls[3].requestId);
});

test('a changed account or a discarded upload cannot publish a draft', async () => {
  const save = activityWriter(owner, () => assert.fail());
  await assert.rejects(save(uuid(), create, draft(), options()), invalid);
  const controller = new AbortController();
  const cover = {
    run: async () => {
      controller.abort();
      return [];
    }
  };
  await assert.rejects(save(owner, create, draft(), { signal: controller.signal, cover }), {
    name: 'AbortError'
  });
  const lost = new AbortController();
  const delayed = activityWriter(owner, async () => {
    lost.abort();
    return receipt();
  });
  await assert.rejects(delayed(owner, create, draft(), { signal: lost.signal }), { name: 'AbortError' });
});

test('an unchanged write version is not confirmation of a save', async () => {
  const id = uuid();
  const save = activityWriter(owner, async () => ({ ...receipt(id), scheduleVersion: 10, version: 10 }));
  for (const action of [
    { action: 'template-save', id, version: 10 },
    { action: 'edit', id, scheduleVersion: 10 }
  ])
    await assert.rejects(
      save(owner, action, draft(), options()),
      (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE'
    );
});
