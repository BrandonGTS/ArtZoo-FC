import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activityTarget,
  unavailableSchedule
} from '../../apps/web/app/preview/activities/activity-session.ts';
import {
  activityLocation,
  ownsActivity
} from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import {
  previewRegistrationStatus,
  previewSeatMember
} from '../../apps/web/app/preview/activities/registration-rules.ts';
import { previewActivities } from '../fixtures/activities/activities-preview-data.ts';

const creator = '4d85b54f-a291-4bf8-9edc-da7464f8fb48';
const event = { ...previewActivities[0], id: '2c65b80a-3714-44dd-8dcd-b893664c099d', creatorId: creator };
const start = Date.parse(event.startsAt);
const path = '/activities/' + event.id;
const route = (url, viewer = null, item = event, time = start - 1) =>
  activityTarget(url, [item], viewer, time).kind;

test('activity entry paths distinguish the calendar, one detail and missing resources', () => {
  assert.equal(route('/activities'), 'list');
  assert.equal(route(path), 'detail');
  assert.equal(route('/activities/missing'), 'missing');
  assert.equal(route(path + '/edit/other', creator), 'missing');
  assert.equal(route('/activities/new'), 'missing');
  assert.equal(route('/activities/new', creator), 'new');
});

test('direct editing requires an active event and its actual host', () => {
  const url = path + '/edit';
  assert.equal(route(url, creator), 'edit');
  assert.equal(route(url, creator, event, start), 'missing');
  assert.equal(route(url, creator, { ...event, canceled: true }), 'missing');
  assert.equal(route(url, creator, { ...event, mode: 'SERIES', confirmed: false }), 'missing');
  assert.equal(route(url, 'other', { ...event, owned: true }), 'missing');
  assert.equal(ownsActivity({ owned: true }, creator), false);
  assert.equal(ownsActivity(event, null), false);
});

test('offline meeting places and undisclosed participants stay private', () => {
  const offline = { ...event, scene: 'OFFLINE', location: '集合地点' };
  assert.equal(activityLocation(offline, false), '登录后查看集合地点');
  assert.equal(activityLocation(offline, true), offline.location);
  assert.equal(activityLocation(event, false), event.location);
  assert.equal(previewSeatMember(event, 0), undefined);
});

test('registration follows actual deadlines even if an old sample time is supplied in the record', () => {
  const deadline = Date.parse(event.registrationClosesAt);
  assert.equal(previewRegistrationStatus(event, undefined, deadline - 1), 'open');
  assert.equal(previewRegistrationStatus(event, undefined, deadline), 'closed');
});

test('the unavailable activity service cannot confirm a write or modify the roster', () => {
  const seat = { scene: 'GAME', seatNumber: 8 };
  assert.equal(unavailableSchedule.saveActivities([event]), false);
  assert.equal(unavailableSchedule.register(event, seat), false);
  assert.equal(unavailableSchedule.withdraw(event, seat), false);
  assert.equal(unavailableSchedule.move(event, seat, { ...seat, seatNumber: 7 }), false);
  assert.equal(unavailableSchedule.saveTemplate({}), false);
  assert.ok(unavailableSchedule.writeError);
  assert.deepEqual(unavailableSchedule.items, []);
  assert.deepEqual(unavailableSchedule.records, {});
});
