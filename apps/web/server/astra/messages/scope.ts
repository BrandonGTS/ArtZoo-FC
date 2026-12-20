import { choice } from '../contract';

export const notificationTypes = [
  '打招呼',
  '评论',
  '点赞收藏',
  '心愿',
  '我的招募',
  '我的报名',
  '抽奖',
  '系统'
] as const;
export type NotificationType = (typeof notificationTypes)[number];

export const groups: Record<string, string[]> = {
  全部: [...notificationTypes],
  互动: ['打招呼', '评论', '点赞收藏', '心愿'],
  活动: ['我的招募', '我的报名'],
  抽奖: ['抽奖'],
  系统: ['系统']
};

export function filterTypes(category: unknown, type: unknown): string[] {
  const group = choice(
    category == null || category === '' ? '全部' : category,
    Object.keys(groups),
    'category'
  );
  const values = groups[group]!;
  if (type == null || type === '') return values;
  return [choice(type, values, 'type')];
}
