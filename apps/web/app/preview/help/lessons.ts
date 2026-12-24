import type { ComponentProps } from 'react';
import type MenuIcon from '../profile/menu-icon';
import { getPreviewPage, getStandalonePage } from '../preview-pages';

export type Step = [target: string, heading: string, detail: string];
type Icon = ComponentProps<typeof MenuIcon>['name'];
export type Lesson = { id: string; icon: Icon; title: string; aliases: string; page: string; steps: Step[] };
export const lessons: Lesson[] = [
  {
    id: 'home',
    icon: 'home',
    title: '首页与个人菜单',
    aliases: '新手入门 导航 轮播',
    page: 'home',
    steps: [
      ['navigation', '认识六个入口', '从主导航切换栏目。练习时可以放心点，退出后仍会回到原来的页面。'],
      ['announcement', '读公会公告', '公告在页面上方。点开后可以查看完整内容。'],
      ['feature', '切换精选照片', '点圆点切换照片，也可以暂停轮播。点照片进入相册。'],
      ['recent', '找近期活动', '切换活动卡片，点「活动详情」查看集合时间、地点和剩余席位。'],
      ['ticket', '看看公会抽奖', '券面会标明奖品和开奖时间。点券面可以查看参与条件。'],
      ['bell', '预览未读消息', '点铃铛展开最近的通知，从列表进入消息中心。'],
      ['menu', '找到个人功能', '点头像展开菜单，个人主页、我的活动、处罚与申诉、成员名册和账号设置都在这里。']
    ]
  },
  {
    id: 'daily',
    icon: 'daily',
    title: '发布日常与回复',
    aliases: '发日常 发帖 评论 点赞 草稿 @成员',
    page: 'daily',
    steps: [
      ['searchDaily', '边输入边查找', '试试输入「合照」。清空关键词，就能恢复全部分享。'],
      ['compose', '写一条日常', '点「说点什么…」展开编辑区。未发出的文字可作为草稿继续编辑。'],
      ['mention', '配图和提醒成员', '试试添加图片、表情或点「@ 用户」搜索小满。选中名字后再发布。'],
      ['post', '打开分享详情', '点小满的分享，查看完整正文、配图和留言。'],
      ['like', '给分享点赞', '点爱心后数字会变化，再点一次就能取消。'],
      ['reply', '回复一位成员', '点「写下回复…」回复作者。想单独回复白露，点她那条留言的回复图标。']
    ]
  },
  {
    id: 'activities',
    icon: 'activities',
    title: '报名参加活动',
    aliases: '报名活动 活动报名 报名席位',
    page: 'activities',
    steps: [
      ['today', '找有活动的日期', '点标有圆点的日期。示例中选「星空合影」所在的那天。'],
      ['activity', '查看当天场次', '同一天有多场活动时，用圆点切换。点「活动详情」打开星空合影。'],
      ['times', '先核对时间', '对照报名截止时间、开始时间和集合地点，往下看活动安排和参与要求。'],
      ['seat', '挑一个空席位', '点空位报名。副本活动还需要按席位要求选择职业。'],
      [
        'confirm',
        '确认报名',
        '检查席位再点「确认报名」。看到「已报名」后，可从个人菜单的「我的活动」管理席位。'
      ]
    ]
  },
  {
    id: 'album',
    icon: 'album',
    title: '浏览相册与上传照片',
    aliases: '发照片 上传图片 看照片',
    page: 'album',
    steps: [
      ['tabs', '找到相册', '按分类筛选，或在搜索框输入「星海」。清空后恢复全部相册。'],
      ['album', '查看相册权限', '打开「星海纪念册」，查看可见范围和上传权限。'],
      ['photo', '翻看大图', '点照片放大。可用方向键或底部缩略图切换，再关闭大图回到相册。'],
      ['upload', '上传一组照片', '点「上传照片」选择文件，核对预览再上传。练习时只在本页显示。']
    ]
  },
  {
    id: 'wishes',
    icon: 'wishes',
    title: '浏览心愿与留言',
    aliases: '许愿 感兴趣 心愿板',
    page: 'wishes',
    steps: [
      ['shuffle', '换个排列', '点「翻一翻心愿」重新排列便签，不会改变心愿内容。'],
      ['paper', '读一张便签', '打开高亮的便签，看看发起人、方便时间和具体计划。'],
      ['interest', '表达兴趣', '点「感兴趣」加入名单，再点一次可以取消。感兴趣不会直接报名活动。'],
      ['reply', '问问还有没有位置', '在回复区写下问题，或点已有留言旁的对话图标继续讨论。']
    ]
  },
  {
    id: 'writeWish',
    icon: 'wishes',
    title: '发布与编辑心愿',
    aliases: '发心愿 心愿单 添加心愿',
    page: 'wishes',
    steps: [
      ['wish', '添加一张便签', '点「添加心愿单」打开表单。'],
      ['title', '说清想做的事', '填写心愿名称，例如「周末一起挖宝」，再选合适的分类。'],
      ['time', '约个方便时间', '写下大致时间，在心愿说明中补充人数和地点，也可以添加配图。'],
      ['pin', '贴上心愿板', '核对后点「贴上心愿板」。再次打开自己的便签，可以从操作菜单编辑。']
    ]
  },
  {
    id: 'lotteries',
    icon: 'lotteries',
    title: '签到与抽奖',
    aliases: '中奖 领奖 开奖结果 刮奖',
    page: 'lotteries',
    steps: [
      [
        'stamp',
        '参加签到抽奖',
        '在签到券上点「点击签到」。按北京时间每天记一次，满足条件后自动参加对应抽奖。'
      ],
      ['lottery', '查看普通抽奖', '点「夏夜星光礼」查看奖品、参与范围和开奖时间。普通抽奖需要主动参加。'],
      ['prizes', '撕票参加', '核对奖品后点「撕票参加」。看到「已参加」就可以等开奖了。'],
      [
        'pending',
        '揭晓自己的奖券',
        '切到「待揭晓」，打开已开奖的券，刮开查看结果。之后可在「历史抽奖」回看。'
      ]
    ]
  },
  {
    id: 'draw',
    icon: 'lotteries',
    title: '发起抽奖',
    aliases: '创建抽奖 设置奖品',
    page: 'lotteries',
    steps: [
      ['newDraw', '打开抽奖表单', '在抽奖页点「发起抽奖」。'],
      ['drawName', '确定参与规则', '填写标题，选择普通或签到抽奖，核对参与范围和开奖时间。'],
      ['award', '设置奖品', '逐项填写名称和份数，可以添加图片。领奖说明只给中奖者查看。'],
      ['drawSubmit', '核对券面', '检查抽奖券预览、奖品和时间，再确认发起。']
    ]
  },
  {
    id: 'host',
    icon: 'calendar',
    title: '发起一场活动',
    aliases: '创建活动 发布活动 组织活动',
    page: 'activities',
    steps: [
      ['day', '选好日期', '在月历中选日期。如果当天有活动，点最后一个圆点切到创建卡片。'],
      ['host', '开始创建', '点「创建一个活动」。日期会沿用刚才的选择。'],
      ['kind', '选活动类型', '按玩法选择副本、聚会或线下。副本可设置队伍席位和多期安排。'],
      ['name', '填写集合信息', '写好活动名称，选择开始时间，检查时长和报名截止时间。'],
      ['seats', '安排席位与流程', '按需求调整职业限制，补充活动安排、参与要求和集合说明。'],
      ['publish', '检查预览', '核对活动卡片和相册选项，再点「发布活动」。发布后从「我的活动」管理。']
    ]
  },
  {
    id: 'my-activities',
    icon: 'history',
    title: '管理我的活动',
    aliases: '退出活动 取消报名 换位',
    page: 'my-activities',
    steps: [
      ['tabs', '查找参与记录', '「我报名的」和「我发起的」可以分别查看两种记录。'],
      ['period', '回看历史场次', '用「历史」查找已结束或取消的场次，切回「当前」管理报名。'],
      ['fishing', '查看海钓之夜', '点海钓之夜右边的详情按钮，查看已报名的席位。'],
      ['mine', '更换席位', '找到「我的席位」，点其他空位核对换位信息。取消确认可以保留原位。'],
      ['withdraw', '退出前检查影响', '点「退出报名」查看是否记点，确认后才会退出。']
    ]
  },
  {
    id: 'activity-penalties',
    icon: 'shield',
    title: '查看记点与申诉',
    aliases: '扣分 处罚 发起申诉',
    page: 'activity-penalties',
    steps: [
      ['standing', '查看当前点数', '先核对点数和报名状态。点「记点规则」查看限制与恢复条件。'],
      ['tabs', '找待核对的记录', '切换到「可申诉」，查看活动名称、原因与截止时间。'],
      ['appeal', '发起申诉', '点记录右侧的「发起申诉」，核对场次及记点情况。'],
      ['reason', '说明经过', '填写可核实的细节后提交，在「已申诉」里查看进度。']
    ]
  },
  {
    id: 'messages',
    icon: 'bell',
    title: '查看和处理消息',
    aliases: '未读消息 通知 回复消息',
    page: 'messages',
    steps: [
      ['tabs', '按来源筛选', '按互动、活动、抽奖或系统查看消息。部分分类还能细分类型。'],
      ['unread', '只看未读', '打开「只看未读」筛选。批量标记已读前，先确认当前筛选范围。'],
      ['wave', '回应招呼', '青禾向你挥了挥手。点「回个招呼」选择表情，回应只会显示在这次练习里。'],
      ['comment', '返回相关内容', '点小满的评论通知，跳到关联的分享。关闭后可以继续看消息。']
    ]
  },
  {
    id: 'members',
    icon: 'members',
    title: '查找公会成员',
    aliases: '找人 搜索成员 打招呼',
    page: 'members',
    steps: [
      ['tabs', '按身份找人', '用「正式成员」和「其他亲友」缩小范围。'],
      ['searchMembers', '搜索昵称', '输入「小满」试试。输入部分昵称即可筛选。'],
      ['member', '拜访成员', '点小满的名片查看个人介绍和职业，也可以在对方主页打招呼。']
    ]
  },
  {
    id: 'profile',
    icon: 'profile',
    title: '装扮个人主页',
    aliases: '修改昵称 更换头像 个人资料',
    page: 'profile',
    steps: [
      ['cover', '更换封面', '点「更换封面」选择图片，调整位置后保存。'],
      ['edit', '编辑资料', '点「编辑资料」，可以修改游戏昵称、大区、服务器和个人简介。'],
      ['portrait', '裁剪头像', '点「更换头像」，选图后调整裁剪区域，确认预览。'],
      ['jobs', '展示擅长的职业', '点亮职业图标，再点一次取消。核对后点「保存」。']
    ]
  },
  {
    id: 'qq',
    icon: 'reply',
    title: '账号设置与',
    aliases: 'QQ 绑定 绑定QQ 解绑QQ 绑定群身份',
    page: 'home',
    steps: [
      ['menu', '打开个人菜单', '点头像展开个人菜单。'],
      ['settings', '进入账号设置', '在账号设置中查看账号和群身份。练习时请勿输入真实账号信息。'],
      ['groups', '查看群身份', '点「绑定 QQ」或「管理绑定」。已绑定的群可以在这里解除绑定。'],
      ['group', '选择目标群', '在下拉列表中选「星海交流小组」。'],
      ['issue', '生成一次性密钥', '正式使用时按提示在目标群中发送绑定指令。这里仅演示，请勿复制或发送。']
    ]
  },
  {
    id: 'visitor',
    icon: 'home',
    title: '访客与加入公会',
    aliases: '联系我们 注册 邀请 登录',
    page: 'home',
    steps: [
      ['navigation', '以访客身份浏览', '访客可以查看公开内容。需要加入公会时，先向公会成员了解邀请方式。'],
      ['guestContact', '联系公会', '点「联系我们」打开留言框。练习请使用虚构信息，留言不会发送。'],
      [
        'login',
        '找到登录入口',
        '点「登录」查看账号入口。收到邀请链接后从链接进入注册，练习时请勿填写真实资料。'
      ]
    ]
  }
];
export type HelpRole = 'NONE' | 'ADMIN' | 'SUPER_ADMIN';
function topics(role: HelpRole) {
  if (role === 'NONE') return lessons;
  const steps: Step[] = [
    ['tasks', '查看管理待办', '数字只统计你能处理的待办。选择带数字的栏目查看详情，全部处理后数字消失。'],
    [
      'reviews',
      '核对小满的申诉',
      '打开「处理申诉」，对照原记录和处理后的点数。如果是你自己的申诉，或原记录由你登记，请交给其他管理员。'
    ],
    [
      'letters',
      '处理访客留言',
      '在「访客留言」中打开待处理的合影咨询。处理完再标记为已处理，之后可在「已处理」里查看。请勿转发联系方式。'
    ],
    [
      'publishNotice',
      '核对公告内容',
      '点「创建公告」，输入通知并发布，页头会立即更新。可停止展示，也可以从发布历史中重新展示。'
    ]
  ];
  if (role === 'SUPER_ADMIN')
    steps.push(
      [
        'invitations',
        '管理成员与邀请',
        '切到「成员与邀请」，先用昵称找到要核对的成员。停用前请逐项查看影响。邀请链接只交给受邀人。'
      ],
      [
        'delivery',
        '核实群消息',
        '在「QQ 机器人」中核对群消息是否已收到，再选已送达或关闭记录，填写依据并确认。两种处理都不会再次发送。'
      ]
    );
  return [
    ...lessons,
    {
      id: 'management',
      page: 'management',
      icon: 'shield' as const,
      title: '处理管理待办',
      aliases: '管理中心 审核',
      steps
    }
  ];
}

export function helpTopicId(path: string) {
  if (path === '/activities/new' || /^\/activities\/[^/]+\/edit$/.test(path)) return 'host';
  if (path === '/wishes/new' || (path.startsWith('/wishes/') && path.endsWith('/edit'))) return 'writeWish';
  if (path === '/lotteries/new') return 'draw';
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
  role: HelpRole = 'NONE',
  audience: 'guest' | 'friend' | 'member' = 'member'
) {
  const publicSteps: Record<string, string[]> = {
    home: ['navigation', 'announcement', 'feature', 'recent', 'ticket'],
    visitor: ['navigation', 'guestContact', 'login'],
    daily: ['searchDaily', 'post'],
    activities: ['today', 'activity', 'times'],
    album: ['tabs', 'album', 'photo'],
    wishes: ['shuffle', 'paper'],
    lotteries: ['lottery']
  };
  const available = topics(role)
    .filter((item) =>
      audience === 'guest'
        ? Object.hasOwn(publicSteps, item.id)
        : audience === 'member' || !['host', 'draw', 'writeWish'].includes(item.id)
    )
    .map((item) =>
      audience === 'guest'
        ? {
            ...item,
            title:
              (
                {
                  home: '认识首页',
                  daily: '浏览日常',
                  activities: '查看活动安排',
                  album: '浏览公开照片',
                  lotteries: '查看抽奖',
                  wishes: '浏览心愿'
                } as Record<string, string>
              )[item.id] ?? item.title,
            aliases: item.id === 'visitor' ? item.aliases : '',
            steps: item.steps.filter(([name]) => publicSteps[item.id]?.includes(name))
          }
        : item
    );
  const featured = available.find((topic) => topic.id === current) ?? available[0]!;
  const others = available.filter((topic) => topic !== featured);
  const rows = query.trim() ? searchLessons(query, available) : expanded ? others : others.slice(0, 6);
  return { featured, rows, canExpand: others.length > 6 };
}
