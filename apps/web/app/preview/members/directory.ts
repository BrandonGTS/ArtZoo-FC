import { JOBS } from '../../../components/members/job-catalog';

type Job = (typeof JOBS)[number]['name'];
const samples: [name: string, bio: string, jobs: Job[], friend?: boolean][] = [
  ['山岚', '在旅途中收集每一个日落。\n下一站，去云海一起拍照吧。', ['武士', '骑士'], true],
  [
    '北境来信',
    '从骑士入坑，慢慢练满了全职。\n平时喜欢带新人逛副本，周末也会约大家一起去雪地里找拍照的好地方。\n欢迎来找我组队！',
    JOBS.map((job) => job.name)
  ],
  ['薄荷拿铁', '钓鱼、采集，偶尔迷路。', ['白魔法师', '学者', '召唤师'], true],
  ['星屿', '想和大家一起看星星。', ['黑魔法师', '白魔法师', '占星术士']],
  ['绯红', '找我一起打本吧！', ['战士', '机工士']],
  ['风铃小路', '在海雾村经营一家小店。', ['舞者', '白魔法师']],
  ['旧港', '每天都在等一艘船。', ['绝枪战士', '武僧'], true],
  ['棉花糖', '喜欢拍照，欢迎来蹭合照。', ['白魔法师', '绘灵法师']],
  ['乌木', '周末一起挖宝。', ['暗黑骑士', '武士']],
  ['雪芽', '一起去看极光吧。', ['占星术士', '贤者'], true],
  ['寻鹿', '赶路的时候也会停下来听风。', ['吟游诗人', '忍者']],
  ['桃花酿', '一到春天就想去远东。', ['舞者', '赤魔法师'], true],
  ['铜星', '今天也要把图鉴填满。', ['龙骑士', '钐镰客']],
  ['深蓝回声', '喜欢雨夜的利姆萨。', ['贤者', '武僧']],
  ['木槿', '欢迎来我家喝杯茶。', ['机工士', '战士']],
  ['黄油曲奇', '陷在装修里的冒险者。', ['学者', '绘灵法师'], true],
  ['蓝晶', '睡前再来一局。', ['龙骑士', '骑士']],
  ['海盐', '主线慢慢看，我等你。', ['白魔法师', '召唤师']],
  ['晨曦', '喜欢晨光和刚出炉的面包。', ['贤者', '赤魔法师']],
  ['不眠夜', '夜猫子小队招募中。', ['暗黑骑士', '忍者'], true],
  ['浮光', '收集一切闪闪发光的东西。', ['占星术士', '舞者']],
  ['赤砂', '在沙漠的另一头等你。', ['蝰蛇剑士', '武士']],
  ['白露', '来听一首歌吧。', ['吟游诗人', '舞者'], true],
  ['焦糖', '欢迎交换装修灵感。', ['机工士', '学者']],
  ['向晚', '日常就是发呆和看海。', ['绘灵法师', '召唤师']],
  ['松风', '有空一起爬塔。', ['武僧', '战士'], true],
  ['初夏', '正在练习画大家的肖像。', ['绘灵法师', '白魔法师']],
  ['长风', '今天也在快乐带新。', ['骑士', '绝枪战士']],
  ['小夜曲', '常驻森都的吟游诗人。', ['吟游诗人', '占星术士']],
  ['麦田', '又是丰收的一天！', ['召唤师', '机工士'], true],
  ['红茶', '冒险结束后一起喝茶。', ['赤魔法师', '白魔法师']],
  ['渡鸦', '高难本和野外风景都喜欢。', ['钐镰客', '暗黑骑士']],
  ['金盏', '比起赶路更喜欢散步。', ['舞者', '学者']],
  ['寒星', '海上见。', ['黑魔法师', '贤者'], true]
];

const assets = '/artzoo/preview/members/';
export const directorySamples = samples.map(([name, bio, jobs, friend], i) => ({
  id: 'traveler-' + (i + 3),
  name,
  bio,
  jobs,
  membership: friend ? '其他亲友' : '正式成员',
  location: ['陆行鸟', '红玉海'],
  avatar: assets + 'avatar-' + (i + 3) + '.webp',
  cover: assets + 'cover-' + (((i + 2) % 12) + 1) + '.webp'
}));
export type DirectoryMember = Omit<(typeof directorySamples)[number], 'jobs'> & { jobs: string[] };

// These authors already appear in the sample feed. A nickname is never a profile key.
export const dailyWriters: DirectoryMember[] = (
  [
    ['pine', '松枝', '喜欢傍晚的光线和风景。', 'sunset'],
    ['inlet', '浅湾', '带上相机在海都散步。', 'pier'],
    ['leaf', '澄叶', '钓鱼、挖宝和收集图鉴。', 'flowers'],
    ['chestnut', '栗子', '在部队小屋布置温暖的角落。', 'welcome']
  ] as const
).map(([id, name, bio, image], index) => ({
  id: 'writer-' + id,
  name,
  bio,
  avatar: '/artzoo/preview/profile/' + image + '.webp',
  cover: assets + 'cover-' + (index + 1) + '.webp',
  location: ['莫古力', '神拳痕'],
  membership: '正式成员',
  jobs: []
}));

export function memberDirectory(
  accounts: DirectoryMember[],
  changes: Record<string, { membership: string }>
) {
  const people = [...accounts, ...directorySamples.slice(1), ...dailyWriters];
  return people.map(({ id, name, avatar, cover, location, membership, jobs, bio }) => ({
    id,
    name,
    avatar,
    cover,
    location,
    jobs,
    bio,
    membership: changes[id]?.membership ?? membership
  }));
}

export const categories = ['全部成员', '正式成员', '其他亲友'].map((label) => ({ key: label, label }));
export function directoryPage(members: DirectoryMember[], category: string, query: string, page: number) {
  const term = query.trim().toLowerCase();
  const matches = members.filter(
    (person) =>
      (category === '全部成员' || person.membership === category) && person.name.toLowerCase().includes(term)
  );
  const size = 9;
  const totalPages = Math.ceil(matches.length / size);
  const current = Math.max(1, Math.min(totalPages, page));
  return {
    total: matches.length,
    current,
    totalPages,
    people: matches.slice((current - 1) * size, current * size)
  };
}
