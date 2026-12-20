import { toBeijingPicker } from '@artzoo/domain';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { dataOf, request } from '../_shared/astra-api.mjs';

export function activityDraft(patch = {}) {
  return {
    kind: 'social',
    mode: 'SINGLE',
    title: '共同冒险',
    dutyType: 'OTHER',
    customDuty: '自由探索',
    composition: 'LIGHT',
    seatRequirements: [],
    capacity: 4,
    customCapacity: 4,
    unlimited: false,
    location: patch.kind === 'offline' ? '线下测试集合点' : '',
    meeting: '',
    startsAt: toBeijingPicker(Date.now() + 2 * 86400000),
    duration: 90,
    weekdays: [],
    seriesEnd: 'COUNT',
    periodCount: 4,
    seriesEndDate: null,
    agenda: [{ id: 'opening', minutesAfterStart: 0, description: '集合和确认分组' }],
    requirements: '请按时集合',
    ...patch
  };
}

// 只注入本次业务时刻，沿用真实 dispatch 的身份、幂等和事务检查。
export function activityTime(path, at) {
  const api = endpoints[path];
  return {
    [path]: {
      ...api,
      run(tx, ctx) {
        ctx.clock = () => new Date(at);
        ctx.now = ctx.clock();
        return api.run(tx, ctx);
      }
    }
  };
}

export async function publishActivity(actor, patch = {}, options = {}) {
  const { status = 200, registry, requestId } = options;
  const body = { draft: activityDraft(patch), ...(requestId ? { requestId } : {}) };
  const result = await request('activities/create', { cookie: actor?.cookie, body, registry });
  return dataOf(result, status);
}

export async function activityDetail(actor, id, status = 200) {
  return dataOf(await request('activities/detail', { cookie: actor?.cookie, query: { id } }), status);
}

function activityRequest(actor, action, input, options) {
  const path = 'activities/' + action;
  const { registry, at } = options;
  return request(path, {
    cookie: actor?.cookie,
    ...input,
    registry: registry ?? (at !== undefined ? activityTime(path, at) : undefined)
  });
}

export function activityPost(actor, action, body, options = {}) {
  return activityRequest(actor, action, { body }, options);
}
export async function activityWrite(actor, action, body, options = {}) {
  return dataOf(await activityPost(actor, action, body, options), options.status ?? 200);
}
export async function activityRead(actor, action, query, options = {}) {
  return dataOf(await activityRequest(actor, action, { query }, options), options.status ?? 200);
}
export const scheduleOf = ({ id, scheduleVersion }) => ({ id, scheduleVersion });
export const registrationOf = ({ id, version }) => ({ registrationId: id, version });
export async function registerActivity(actor, activity, number, job, options = {}) {
  const body = scheduleOf(activity);
  if (number !== undefined) {
    const detail = activity.registrationSeats ? activity : await activityDetail(actor, activity.id);
    body.seatId = detail.registrationSeats[number - 1].id;
  }
  if (job !== undefined) body.job = job;
  if (options.requestId) body.requestId = options.requestId;
  return activityWrite(actor, 'register', body, options);
}
export function activityEffect(actor, id, action, options = {}) {
  return activityRead(actor, 'effect', { id, action }, options);
}
export function activityConfirmation(effect, action) {
  const details =
    action === 'withdraw'
      ? { registrationId: effect.registrationId, version: effect.version }
      : { rosterVersion: effect.rosterVersion };
  return { ...scheduleOf(effect), ...details, expectedPoints: effect.points };
}
