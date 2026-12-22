import { toBeijingPicker } from '@artzoo/domain';
import type { Activity } from '@artzoo/db/astra';

// Never pass a draft, meeting point, participant or account into the renderer.
type PublicFields = Pick<Activity, 'title' | 'startsAt' | 'kind' | 'composition' | 'registrationClosesAt'>;
const styles = [
  ['PUBLISHED', '活动发布', '活动发布后 10 分钟内，且早于开场。'],
  ['CHANGED', '活动更新', '日程变更后 10 分钟内，仅使用最新一期信息。'],
  ['CANCELED', '活动取消', '取消后 10 分钟内，原报名编号失效。'],
  ['REMIND_120', '活动提醒 · 提前 2 小时', '仅在距离开场 120 分钟时发送，过 1 分钟失效。'],
  ['REMIND_60', '活动提醒 · 提前 1 小时', '仅在距离开场 60 分钟时发送，过 1 分钟失效。']
] as const;
export function kindName(kind: string) {
  const style = styles.find((row) => row[0] === kind);
  if (!style) throw new Error('UNKNOWN_NOTICE_TYPE');
  return style[1];
}

// Expose only the public scope of the cancellation, never its internal cause.
export function noticeTitle(kind: string, row: Pick<Activity, 'title' | 'periodNumber' | 'cancelCause'>) {
  if (row.periodNumber === null) return row.title;
  if (kind === 'CANCELED' && (row.cancelCause === 'AUTOMATIC' || row.cancelCause === 'DISABLED'))
    return row.title + '（系列未结束的全部期次）';
  return row.title + '（第 ' + row.periodNumber + ' 期）';
}

function summary(row: PublicFields) {
  const title = row.title
    .replace(/[\p{C}\s]+/gu, ' ')
    .replace(/[@＠<>{}]/gu, '')
    .trim();
  return (title || '公会活动') + '\n北京时间 ' + toBeijingPicker(row.startsAt).replace('T', ' ');
}

function instruction(row: PublicFields, code: string, now: Date, formed: boolean) {
  if (formed) return '本系列已成团，详情请在网站查看。';
  if (row.registrationClosesAt <= now) return '报名已截止，请到网站查看。';
  const lead = '请在本群提及机器人，发送“报名 ' + code;
  if (row.kind === 'offline') return lead + '”。';
  if (row.kind !== 'duty' || row.composition === 'CUSTOM') return '请在网站查看席位并报名。';
  const slot = row.composition === 'ALLIANCE' ? ' A队 T' : row.composition === 'FULL' ? ' MT' : ' T';
  return lead + slot + ' 骑士”等命令，按实际要求填写席位和职业。';
}
export function renderQq(kind: string, row: PublicFields, code: string, now: Date, formed: boolean) {
  const header = '【' + kindName(kind) + '】' + summary(row);
  if (kind === 'CANCELED') return header + '\n本场已取消，原报名编号失效。';
  return [header, '活动编号 ' + code, instruction(row, code, now, formed)].join('\n');
}
export function templates() {
  const sample: PublicFields = {
    title: '周末副本练习',
    kind: 'duty',
    composition: 'FULL',
    startsAt: new Date('2030-06-01T12:00:00Z'),
    registrationClosesAt: new Date('2030-06-01T11:30:00Z')
  };
  return styles.map(([id, name, hint]) => ({
    id,
    name,
    hint,
    pattern:
      '【' +
      name +
      '】{活动标题}\n北京时间 {开始时间}\n' +
      (id === 'CANCELED' ? '本场已取消，原报名编号失效。' : '活动编号 {编号}\n{报名说明}'),
    example: renderQq(id, sample, '12345678', new Date('2030-06-01T10:00:00Z'), false)
  }));
}
