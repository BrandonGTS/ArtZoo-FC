import * as database from '@artzoo/db/astra';
import { ACTIVITY_JOBS, toBeijingPicker } from '@artzoo/domain';
import { dataOf, request } from '../_shared/astra-api.mjs';
import {
  activityConfirmation,
  activityDraft,
  activityEffect,
  activityTime,
  registerActivity,
  scheduleOf
} from './astra-activities.mjs';

export const minute = 60_000;
export const hour = 60 * minute;
export const day = 24 * hour;
export const week = 7 * day;
export const base = Math.floor(Date.now() / minute) * minute + week;

export async function getAt(actor, path, query, at, status = 200) {
  return dataOf(
    await request(path, { cookie: actor?.cookie, query, registry: activityTime(path, at) }),
    status
  );
}
export async function writeAt(actor, path, body, at, status = 200) {
  return dataOf(
    await request(path, { cookie: actor?.cookie, body, registry: activityTime(path, at) }),
    status
  );
}
export const scores = (actor, at) => getAt(actor, 'scores', {}, at);
export const records = (actor, at) => getAt(actor, 'scores/records', {}, at);
export const settle = (activityId, at) =>
  database.transaction((tx) => database.settleActivity(tx, activityId, new Date(at)));
export const decay = (accountId, at) =>
  database.transaction((tx) => database.decayAccount(tx, accountId, new Date(at)));

export function game(host, start, patch = {}) {
  const draft = activityDraft({ capacity: 1, duration: 60, ...patch, startsAt: toBeijingPicker(start) });
  return writeAt(host, 'activities/create', { draft }, start - 6 * hour);
}

export async function fullGame(host, people, start, patch = {}) {
  const event = await game(host, start, { capacity: people.length, ...patch });
  const actual = Date.parse(event.startsAt);
  const at = actual - 6 * hour + 1;
  const view = await getAt(host, 'activities/detail', { id: event.id }, at);
  const registrations = [];
  for (const [i, person] of people.entries()) {
    const slot = view.registrationSeats?.[i];
    const rule = slot?.requirement;
    const job = view.dutyType
      ? rule.kind === 'JOB'
        ? rule.job
        : ACTIVITY_JOBS.find((x) => rule.kind === 'ANY' || x.role === rule.role)?.name
      : undefined;
    const result = await registerActivity(person, view, slot ? i + 1 : undefined, job, { at });
    registrations.push(result.registration);
  }
  return { event, registrations, start: actual, end: actual + view.durationMinutes * minute };
}

export function mark(host, event, registration, status, at, version = 0, expectedStatus = 200) {
  const registrationId = typeof registration === 'string' ? registration : registration.id;
  return writeAt(
    host,
    'activities/attendance',
    { ...scheduleOf(event), registrationId, version, status },
    at,
    expectedStatus
  );
}

export async function finishAction(actor, id, action, at, extra = {}) {
  const effect = await activityEffect(actor, id, action, { at });
  return writeAt(actor, 'activities/' + action, { ...activityConfirmation(effect, action), ...extra }, at);
}

export async function lateCancel(host, at) {
  const event = await game(host, at + 3 * hour);
  await finishAction(host, event.id, 'cancel', at);
  return event;
}
export async function lateWithdraw(host, participant, at) {
  const { event } = await fullGame(host, [participant], at + hour);
  await finishAction(participant, event.id, 'withdraw', at);
  return event;
}
