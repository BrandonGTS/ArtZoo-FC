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
