import { beijingDateKey, fromBeijingPicker } from '@artzoo/domain';
import { monthlyGiftTitle } from '../../../apps/web/app/preview/preview-format';
import type { Greeting } from '../../../apps/web/app/preview/profile/greeting';
import type { Notice } from '../../../apps/web/app/preview/messages/inbox';

export const sunset = '终于等到了海雾村的晚霞！';
export const comment = '这片晚霞好美！下次拍照也叫上我呀。';

const person = (name: string, number: number) => ({
  name,
  avatar: '/artzoo/preview/members/avatar-' + number + '.webp'
});
const mint = person('薄荷拿铁', 5);
const coast = { ...mint, picture: '/artzoo/preview/profile/sunset.webp' };
const hunt = {
  type: '我的招募',
  text: '报名了你发起的活动',
  summary: '周末寻宝',
  icon: 'calendar',
  picture: '/artzoo/preview/activities/treasure-maps.webp',
  target: 'treasure-maps'
} as const;
// Independent sample correspondents leave both demo profiles free to greet each other.
export function samples(
  guest: boolean,
  moves: Greeting[],
  answer: Greeting | undefined,
  reply: (item: Greeting) => void,
  now = Date.now()
): Notice[] {
  const today = (id: string, minutes: number) => ({
    id,
    time: !minutes ? '刚刚' : minutes < 60 ? minutes + ' 分钟前' : minutes / 60 + ' 小时前',
    day: 0,
    fresh: true,
    // Live messages from the last minute take precedence over the sample marked “刚刚”.
    createdAt: now - (minutes ? minutes * 60_000 : 59_999)
  });
  const previousDate = beijingDateKey(now - 86400000);
  const yesterday = (id: string, time: string) => ({
    id,
    time,
    day: 1,
    createdAt: fromBeijingPicker(previousDate + 'T' + time).getTime()
  });
  const earlier = (id: string, days: number) => ({
    id,
    time: days + ' 天前',
    day: 2,
    createdAt: now - days * 86400000
  });
  const sender = { ...today('wave', 0), ...person('星屿', 6), type: '打招呼' };
  const wave = { ...sender, sticker: moves[0], text: moves[0]!.text };
  const response = { ...today('response', 120), ...person('棉花糖', 10), type: '打招呼' };
  const daily = { ...coast, ...today('comment', 8), type: '评论', text: '评论了你的日常' };
  const liked = { ...coast, ...earlier('like', 2), type: '点赞收藏', text: '赞了你的日常' };
  const event = { ...today('move', 26), type: '我的报名', name: '海钓之夜', text: '集合时间有变' };
  const prize = { ...yesterday('prize', '21:46'), type: '抽奖', name: guest ? '星芒节抽奖' : '周年庆抽奖' };
  const draw = { ...earlier('draw', 3), type: '抽奖', name: monthlyGiftTitle(now), text: '新一期抽奖开始了' };
  const system = { ...earlier('system', 2), type: '系统', name: '系统消息', text: '你的入队申请已通过' };
  return [
    { ...wave, answer: answer && '已回应 · ' + answer.label, respond: answer ? undefined : reply },
    { ...daily, summary: comment, icon: 'reply', target: 'comment' },
    {
      ...event,
      summary: '20:00 → 20:30 · 利姆萨·罗敏萨',
      icon: 'calendar',
      picture: '/artzoo/preview/activities/night-fishing.webp',
      target: 'fishing'
    },
    { ...response, text: '回应了你的招呼', sticker: moves[1] },
    {
      ...prize,
      text: '恭喜你中奖了！',
      summary: '你抽中了' + (guest ? '冬日礼盒' : '限定坐骑') + '，中奖券已收入纪念票册。',
      icon: 'ticket',
      picture: '/artzoo/preview/profile/gift.webp',
      target: 'prize'
    },
    { ...hunt, ...person('山岚', 3), ...yesterday('join', '19:20') },
    { ...system, summary: '欢迎加入 ArtZoo！', icon: 'bell' },
    { ...liked, summary: sunset, icon: 'heart', target: 'like' },
    { ...draw, summary: '记得在副券上签到。', icon: 'ticket', target: 'coins' },
    { ...hunt, ...mint, ...earlier('organize', 4) }
  ];
}
