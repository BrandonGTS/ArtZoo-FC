import type { ComponentProps } from 'react';
import type MenuIcon from '../profile/menu-icon';
import { getPreviewPage, getStandalonePage } from '../preview-pages';

// A lesson describes a local illustration. These are labels, never selectors for the live app.
export const targets = {
  menu: '个人菜单',
  post: '分享详情',
  activity: '部队合照',
  seat: '选择席位',
  album: '打开相册',
  wish: '添加心愿单',
  lottery: '普通抽奖',
  day: '创建活动卡片',
  host: '创建一个活动',
  fishing: '海钓之夜',
  appeal: '发起申诉',
  edit: '编辑资料',
  settings: '账号设置',
  groups: '绑定 QQ',
  navigation: '主导航',
  announcement: '查看完整公告',
  guestContact: '联系我们',
  feature: '精选相册',
  recent: '近期活动',
  ticket: '公会抽奖',
  bell: '消息',
  searchDaily: '搜索分享',
  compose: '说点什么',
  like: '点赞',
  reply: '回复',
  today: '今天',
  times: '时间信息',
  confirm: '确认报名',
  tabs: '全部',
  upload: '上传照片',
  photo: '查看照片',
  shuffle: '重新排列',
  title: '心愿名称',
  time: '时间',
  pin: '发布心愿',
  stamp: '点击签到',
  prizes: '奖品清单',
  kind: '副本 · 聚会 · 线下',
  name: '活动名称',
  publish: '发布活动',
  period: '当前　历史',
  mine: '我的席位',
  withdraw: '退出报名',
  standing: '当前记点',
  reason: '申诉理由',
  unread: '仅看未读',
  wave: '回个招呼',
  comment: '评论通知',
  searchMembers: '搜索成员昵称',
  member: '成员主页',
  cover: '更换封面',
  portrait: '更换头像',
  jobs: '擅长的职业',
  group: '选择目标群',
  issue: '生成一次性密钥',
  tasks: '栏目待办数',
  reviews: '申诉处理',
  letters: '访客留言',
  publishNotice: '公告管理',
  invitations: '成员与邀请',
  delivery: 'QQ 机器人'
};

const openers = new Set<keyof typeof targets>([
  'menu',
  'post',
  'activity',
  'seat',
  'album',
  'wish',
  'lottery',
  'day',
  'host',
  'fishing',
  'appeal',
  'edit',
  'settings',
  'groups'
]);
export type Step = [target: keyof typeof targets, heading: string, detail: string];
type Icon = ComponentProps<typeof MenuIcon>['name'];
export type Lesson = { id: string; icon: Icon; title: string; aliases: string; page: string; steps: Step[] };

export function opensExample([key]: Step) {
  return openers.has(key);
}

export function nextExample(steps: Step[], opened: number, index: number) {
  return steps.findIndex((step, i) => i >= opened && i < index && opensExample(step));
}

// Rebuild each panel from its steps so going backwards never has to replay an action.
export function examplePanel(steps: Step[], index: number) {
  let start = 0;
  let next = nextExample(steps, start, index);
  while (next >= 0) {
    start = next + 1;
    next = nextExample(steps, start, index);
  }
  const end = nextExample(steps, start, steps.length);
  return steps.slice(start, end < 0 ? steps.length : end + 1);
}

const examples: Record<string, string> = {
  host: 'activities',
  qq: 'home'
};
function lesson(id: string, icon: Icon, title: string, aliases: string, steps: Step[]): Lesson {
  return { id, icon, title, aliases, steps, page: examples[id] ?? id };
}

export const lessons = [
  lesson('home', 'home', '认识公会手记', '新手入门 导航', [
    ['navigation', '从首页出发', '用左侧导航切换页面，点「首页」回到公会手记。'],
    [
      'announcement',
      '读完顶部公告',
      '点击公告文字查看全文。关闭后回到刚才的位置。没有展示中的公告时，这里显示「暂无公告」。'
    ],
    [
      'guestContact',
      '访客联系管理员',
      '以访客身份浏览时，点右上角「联系我们」。填写联系方式和想说的话，再点「提交留言」。只有管理员能查看。'
    ],
    ['feature', '翻看精选相册', '精选照片会自动轮播，也可以点圆点切换照片。'],
    ['recent', '看看最近的活动', '左右滑动卡片切换场次。点「活动详情」查看集合地点和空位。'],
    [
      'ticket',
      '参加公会抽奖',
      '滚动鼠标滚轮或横滑翻券，点券面看奖品和开奖时间。普通券直接撕票，签到券要先攒够天数。'
    ],
    ['bell', '查收新消息', '铃铛亮起小圆点时有新消息。展开后点「查看全部消息」进入消息中心。'],
    ['menu', '打开个人菜单', '点头像，进入个人主页、我的活动、处罚与申诉、成员名册或账号设置。']
  ]),
  lesson('daily', 'daily', '分享日常与回复', '发日常 发帖 评论 点赞', [
    ['searchDaily', '找一条日常', '输入关键词搜索分享，清空搜索框就能回到全部内容。'],
    ['compose', '发布日常', '点「说点什么」展开编辑区，可以配图、插入表情或 @ 成员。'],
    ['post', '展开完整分享', '点开日常，在原处查看正文、图片和回复。'],
    ['like', '送一颗心', '点爱心为这条日常点赞，再点一次就能取消。'],
    ['reply', '写下回复', '在这里回复作者。想回复某位成员，点对方留言下的对话图标。']
  ]),
  lesson('activities', 'activities', '报名参加活动', '报名活动 活动报名 报名席位', [
    ['today', '在月历上选日期', '圆点表示当天有活动。选日期，查看当天的活动卡片。'],
    ['activity', '打开活动详情', '用卡片下方的圆点切换场次。这里以部队合照为例，打开详情看看。'],
    ['times', '核对报名时间', '注意活动报名截止时间。往下看活动安排和参与要求，再决定是否报名。'],
    ['seat', '选一个空位', '点空位查看报名确认框。如果是副本，还要按席位要求选择职业。'],
    ['confirm', '确认后才算报名', '核对后点「确认报名」。之后可以在「我的活动」里查看或换位。']
  ]),
  lesson('album', 'album', '浏览与上传照片', '看照片 上传图片', [
    ['tabs', '按分类找相册', '在活动、摄影、日常和线下之间切换，也可以按相册名称搜索。'],
    ['album', '打开一本相册', '点封面打开相册，先看可见范围和上传权限。'],
    ['upload', '分享自己的照片', '有上传权限时，点「上传照片」选择图片，检查预览后再提交。'],
    ['photo', '放大看照片', '点缩略图看大图，用左右箭头切换，或从底部缩略图跳到指定照片。']
  ]),
  lesson('wishes', 'wishes', '发现与发布心愿', '许愿 发心愿 心愿单', [
    ['shuffle', '翻一翻心愿板', '点这里重新排列便签。打开心愿，可以表示感兴趣或留言。'],
    ['wish', '写一张新便签', '正式成员可以点「添加心愿单」写下计划。亲友可以表示感兴趣或留言。'],
    ['title', '说清想做的事', '先取个名字，比如「周末一起挖宝」，再选分类。'],
    ['time', '约个方便的时间', '写下大致时间，再补充人数、地点或其他想法。配图可以留空。'],
    ['pin', '把心愿贴上去', '检查内容再发布。打开自己的便签，点右上角的「…」可以编辑心愿。']
  ]),
  lesson('lotteries', 'lotteries', '签到与抽奖', '中奖 领奖 开奖结果', [
    [
      'stamp',
      '看看签到进度',
      '在首页或抽奖页点签到券上的「点击签到」，也可以在抽奖详情里签到。按北京时间每天记一次，达标后自动参加抽奖。'
    ],
    ['tabs', '开奖后去哪里看', '从开奖消息或「待揭晓」里刮开自己的券，之后可以到「历史抽奖」回看结果。'],
    ['lottery', '打开一张普通券', '点券面查看奖品、参与范围、开奖时间和领奖方式。'],
    ['prizes', '核对奖品和规则', '确认参与条件后，到「我的参与」点「撕票参加」。每人最多中一次。']
  ]),
  lesson('host', 'calendar', '发起一场活动', '创建活动 发布活动 组织活动', [
    ['day', '找到创建入口', '正式成员先选日期。当天已有活动时，点最后一个圆点切到创建卡片。'],
    ['host', '开始创建', '点「创建一个活动」，日期沿用月历上的选择。'],
    ['kind', '选活动类型', '按玩法选副本、聚会或线下活动。副本可以设置职业要求和多期安排。'],
    ['name', '写清活动信息', '填写名称和开始时间。副本和线下活动可补充集合说明，游客看不到。'],
    ['publish', '发布前预览', '核对卡片上的信息，确认后再发布。后续可以从「我的活动」管理。']
  ]),
  lesson('my-activities', 'history', '管理我的活动', '退出活动 取消报名 换位', [
    ['tabs', '按参与方式查找', '从头像菜单进入「我的活动」。切到「我报名的」或「我发起的」缩小范围。'],
    ['period', '回看历史活动', '已结束和已取消的场次都在「历史活动」里。回到当前活动可以管理报名。'],
    ['fishing', '查看已报名的场次', '点「海钓之夜」右侧的箭头，看看自己的席位和可用操作。'],
    ['mine', '查看自己的席位', '想换位时，点另一个可用的空位，核对新旧席位后确认。'],
    ['withdraw', '退出前先看提醒', '点「退出报名」查看是否记点。想保留原报名，点「取消」即可。']
  ]),
  lesson('activity-penalties', 'shield', '查看记点与申诉', '扣分 记点规则 恢复报名', [
    ['standing', '查看当前点数', '从头像菜单打开「处罚与申诉」。累计 3 点将限制游戏活动的报名和发起。'],
    ['tabs', '筛选可申诉记录', '记点后 7 天内可以申诉。核对场次和截止时间，点「记点规则」看恢复条件。'],
    ['appeal', '核对这条记录', '点「发起申诉」核对活动、记点时间和点数。'],
    ['reason', '写明事情经过', '写下需要核实的细节。提交后在「已申诉」中查看进度和结果。']
  ]),
  lesson('messages', 'bell', '查看和回复消息', '未读消息 回个招呼 通知', [
    ['bell', '从铃铛进入', '点铃铛预览最近的消息，点「查看全部消息」打开消息中心。'],
    ['tabs', '按来源找消息', '切到互动、活动、抽奖或系统。互动和活动还可以按具体类型筛选。'],
    [
      'unread',
      '只看还没读的',
      '打开开关筛选未读。「本类已读」会处理筛选下的所有页，点提示中的「撤销」可以恢复。'
    ],
    ['wave', '回应招呼', '点「回个招呼」选一个表情。招呼和回应分开显示，隔天也能回应之前的招呼。'],
    ['comment', '回到相关内容', '点评论通知直接看日常详情。关闭详情后，消息列表仍停在原来的位置。']
  ]),
  lesson('members', 'members', '查找公会成员', '找人 搜索成员 打招呼', [
    ['tabs', '浏览成员名册', '在头像菜单打开「成员名册」，可以只看正式成员或其他亲友。'],
    ['searchMembers', '按昵称搜索', '输入昵称的一部分即可筛选成员。清空关键词可恢复列表。'],
    ['member', '看看成员主页', '点名片看个人介绍和职业。每天可以向同一位成员打一次招呼，按北京时间换日。']
  ]),
  lesson('profile', 'profile', '装扮个人主页', '查看个人主页 修改昵称 更换头像', [
    ['cover', '换张喜欢的封面', '从头像菜单打开个人主页。点「更换封面」选择图片，调整位置后保存。'],
    ['edit', '编辑个人资料', '点「编辑资料」修改头像、昵称、区服或个人简介。'],
    ['portrait', '选一张头像', '点头像选择新图片，裁剪到合适的位置。'],
    ['jobs', '展示擅长的职业', '点职业图标选中，再点一次取消。检查资料后点「保存」。']
  ]),
  lesson('qq', 'reply', '绑定 QQ 群身份', '账号设置 解绑QQ 绑定群身份', [
    ['menu', '打开个人菜单', '点右上角自己的头像，展开个人菜单。'],
    ['settings', '找到账号设置', '点「账号设置」，找到 QQ 群身份。'],
    ['groups', '查看已绑定的群', '点「绑定 QQ」或「管理绑定」。已经绑定的群可以在这里单独解绑。'],
    ['group', '选择目标群', '选好公会群，再生成一次性密钥。密钥 5 分钟内有效，请勿转发。'],
    ['issue', '等待机器人确认', '生成密钥后复制命令，在目标群里手动 @机器人 并粘贴发送。']
  ])
];

type HelpRole = 'NONE' | 'ADMIN' | 'SUPER_ADMIN';
function topics(role: HelpRole) {
  if (role === 'NONE') return lessons;
  const steps: Step[] = [
    ['tasks', '查看栏目旁的数字', '数字只统计你能处理的待办。选择带数字的栏目查看详情，全部处理后数字消失。'],
    [
      'reviews',
      '核对申诉记录',
      '先查看当时的活动和变更后的点数。如果是你自己的申诉，或原记录由你登记，请交给其他管理员。'
    ],
    [
      'letters',
      '处理访客留言',
      '打开留言查看联系信息。处理完再标记为已处理，之后可在「已处理」里查看。请勿转发联系方式。'
    ],
    ['publishNotice', '核对公告内容', '新公告发布后立即展示。可停止展示，也可以从发布历史中重新展示。']
  ];
  if (role === 'SUPER_ADMIN')
    steps.push(
      [
        'invitations',
        '管理成员与邀请',
        '核对账号后再调整身份或权限。停用前请逐项查看影响。邀请链接只交给受邀人。'
      ],
      [
        'delivery',
        '核实群消息',
        '先核对群内是否已收到消息，再选已送达或关闭记录，填写依据并确认。两种处理都不会再次发送。'
      ]
    );
  return [...lessons, lesson('management', 'shield', '处理管理待办', '管理中心 审核', steps)];
}

export function helpTopicId(path: string) {
  if (path === '/activities/new' || /^\/activities\/[^/]+\/edit$/.test(path)) return 'host';
  return (getStandalonePage(path) ?? getPreviewPage(path))?.id;
}
export function searchLessons(query: string, source: Lesson[] = lessons) {
  const normalize = (s: string) => s.toLowerCase().replace(/\s/g, '');
  const text = normalize(query)
    .replace(/^(怎么|如何|怎样|我要|我想)(?=.)/, '')
    .replace(/[?？]$/, '');
  const matches = (s: string) => normalize(s).includes(text);
  const primary = ({ id, title, aliases }: Lesson) => {
    const path = id === 'home' ? '/' : '/' + id;
    const page = getStandalonePage(path) ?? getPreviewPage(path);
    return [title, page?.label ?? '', ...aliases.split(' ')].some(matches);
  };
  const rows = source.filter(
    (item) => primary(item) || item.steps.some(([, title, body]) => matches(title) || matches(body))
  );
  return rows.sort((a, b) => Number(primary(b)) - Number(primary(a)));
}

export function helpTopics(
  current: string | undefined,
  query: string,
  expanded: boolean,
  role: HelpRole = 'NONE'
) {
  const available = topics(role);
  const featured = available.find((topic) => topic.id === current) ?? lessons[0]!;
  const others = available.filter((topic) => topic !== featured);
  const rows = query.trim() ? searchLessons(query, available) : expanded ? others : others.slice(0, 6);
  return { featured, rows };
}
