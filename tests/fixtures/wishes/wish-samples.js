const angles = [-3, 2.4, -1.6, 3.8, -2.1, 1.2, 3.1, -3.6, 1.8, -2.7, 2.9, -1.3];
export const paperAngle = (index) => angles[index % angles.length];
const surfaces = ['vellum', 'rag', 'fold', 'foxed'];
export const sampleWishes = [
  {
    id: 'maps',
    paper: 'large',
    coverUrl: '/artzoo/preview/wishes/maps.webp',
    category: '探索冒险',
    title: '周末挖宝，找搭子！',
    hook: '第一次也欢迎，我带路。',
    body: '攒了几张宝图，想找几位小伙伴一起开。第一次来也欢迎，我可以带路。我们在部队小屋门口集合，谁有顺路的宝图也可以带上。',
    author: '我',
    mine: true,
    time: '周六 20:00 后',
    count: 6,
    comments: [
      {
        author: '月下团子',
        authorId: /** @type {const} */ ('guest'),
        time: '12月6日 19:12',
        text: '我也有两张，可以一起带上。'
      },
      { author: '海风铃', time: '12月6日 19:30', text: '我大概九点到，你们可以先开一轮。' }
    ]
  },
  {
    id: 'mounts',
    paper: 'small',
    category: '坐骑收集',
    title: '极神坐骑补票',
    hook: '差最后一只，轮流刷。',
    body: '还差一只坐骑，想找人轮流刷。',
    author: '白桃苏打',
    time: '工作日晚间',
    count: 3,
    comments: []
  },
  {
    id: 'photos',
    interested: true,
    coverUrl: '/artzoo/preview/wishes/photos.webp',
    category: '其他心愿',
    title: '去海都拍一组雨天照',
    hook: '带上雨伞，沿海都一路拍。',
    body: '想拍斗篷和雨伞的合照。路线都想好了，从海都甲板走到码头。',
    author: '海风铃',
    time: '周日傍晚',
    count: 4,
    comments: [{ author: '栗子蘑菇', text: '我有把绿色的伞，正好。' }]
  },
  {
    id: 'craft',
    coverUrl: '/artzoo/preview/wishes/craft.webp',
    category: '生产采集',
    title: '一起给部队小屋做家具',
    body: '想给入口添两把椅子和一盏灯。会采集的也欢迎，材料可以分工准备。',
    author: '青豆',
    time: '周日 14:00',
    count: 2,
    comments: []
  },
  {
    id: 'raid',
    profileCoverUrl: '/artzoo/preview/activities/moonlit-raid.webp',
    category: '高难挑战',
    title: '想试一次零式开荒',
    hook: '打过普通本就可以来试试。',
    body: '打过普通本，还没试过零式。想找进度接近的伙伴边打边学。',
    author: '月下团子',
    authorId: /** @type {const} */ ('guest'),
    time: '周五或周六晚',
    count: 5,
    comments: []
  },
  {
    id: 'fishing',
    profileCoverUrl: '/artzoo/preview/activities/night-fishing.webp',
    paper: 'small',
    category: '成就收集',
    title: '约个鱼友蹲海钓',
    hook: '凑一班船，边钓边聊。',
    body: '冲一下海钓成就，想凑一班船顺便聊聊天。',
    author: '我',
    mine: true,
    time: '晚上 21:00 后',
    count: 1,
    comments: []
  },
  {
    id: 'sunrise',
    coverUrl: '/artzoo/preview/wishes/sunrise.webp',
    category: '探索冒险',
    title: '去山顶等一场日出',
    body: '走一走雪山旧路，到了山顶顺便拍张合照。',
    author: '海风铃',
    time: '周日早上',
    count: 3,
    comments: []
  },
  {
    id: 'orchestrion',
    category: '其他心愿',
    title: '在小屋开个点歌夜',
    hook: '每个人带一首最喜欢的曲子。',
    body: '每人带一首最喜欢的曲子，轮流放给大家听。',
    author: '白桃苏打',
    time: '周六晚饭后',
    count: 4,
    comments: []
  },
  {
    id: 'minions',
    category: '成就收集',
    title: '一起补掉漏掉的宠物',
    hook: '一起补齐副本掉落的宠物。',
    body: '想查漏补缺，有几只副本宠物可以一起刷。',
    author: '青豆',
    time: '工作日晚间',
    count: 2,
    comments: []
  },
  {
    id: 'baking',
    coverUrl: '/artzoo/preview/wishes/baking.webp',
    category: '生产采集',
    title: '做一桌野餐甜点',
    body: '我来做果挞，想找人一起采材料，再把甜点带到海边。',
    author: '春见',
    time: '周日下午',
    count: 4,
    comments: []
  },
  {
    id: 'tower',
    paper: 'large',
    coverUrl: '/artzoo/preview/wishes/tower.webp',
    category: '探索冒险',
    title: '陪第一次进水晶塔的朋友',
    hook: '慢慢看剧情，一起走完。',
    body: '想慢慢看剧情，也想认识几个进度差不多的伙伴。第一次来可以在留言里说一声，我们约好同一晚把几段剧情走完。',
    author: '栗子蘑菇',
    time: '周五 20:00 后',
    count: 5,
    comments: []
  },
  {
    id: 'roster',
    profileCoverUrl: '/artzoo/preview/profile/pier.webp',
    category: '高难挑战',
    title: '找人练练换位和机制',
    hook: '周末一起把容易忘的机制练熟。',
    body: '想把容易忘的几个机制练熟，周末可以一起复盘。',
    author: '月下团子',
    authorId: /** @type {const} */ ('guest'),
    time: '周六或周日晚上',
    count: 2,
    comments: []
  },
  {
    id: 'lighthouse',
    coverUrl: '/artzoo/preview/wishes/lighthouse.webp',
    category: '探索冒险',
    title: '在灯塔下等一次晴天',
    hook: '想拍一张天刚亮的合影。',
    body: '上次到灯塔刚好起雾，只拍到了大家的剪影。这回想在天亮前到海边，带上自己最喜欢的衣服就好。',
    author: '灯芯草',
    time: '周六上午',
    count: 2,
    comments: [{ author: '海风铃', text: '我来掌镜，拍完也给每个人留一张单人照。' }]
  },
  {
    id: 'dyes',
    paper: 'small',
    category: '生产采集',
    title: '交换一小袋染剂',
    hook: '我有蓝色，想换几种暖色。',
    body: '做衣服还剩了几组蓝色染剂。带你多出来的一种颜色到小屋，我们边试衣服边换。',
    author: '青豆',
    time: '周三晚饭后',
    count: 1,
    comments: []
  },
  {
    id: 'palace',
    category: '高难挑战',
    title: '从第一层逛死者宫殿',
    hook: '慢慢开箱，踩到陷阱也没关系。',
    body: '想从头走一遍死者宫殿，不赶进度。还没来过的朋友一起吧，我可以在入口接人。',
    author: '纸风车',
    time: '周日下午两点',
    count: 3,
    comments: []
  },
  {
    id: 'portrait',
    coverUrl: '/artzoo/preview/wishes/portrait.webp',
    category: '其他心愿',
    title: '来小屋当一晚模特',
    hook: '想给大家画职业速写。',
    body: '我把椅子摆在窗边了，穿你最得意的一套职业装过来吧。一人坐十分钟，画完把小像送给你。',
    author: '墨团',
    time: '周五 20:30',
    count: 4,
    comments: [{ author: '春见', text: '我可以穿渔夫那套来吗？' }]
  },
  {
    id: 'racing',
    paper: 'small',
    category: '成就收集',
    title: '陆行鸟赛道见！',
    hook: '新手鸟也一起跑。',
    body: '我的陆行鸟刚起了名字，想约几个人去金碟跑几圈。赛后在终点合个影。',
    author: '栗子蘑菇',
    time: '周末午后',
    count: 2,
    comments: []
  },
  {
    id: 'melody',
    category: '其他心愿',
    title: '找个搭档合奏一首曲子',
    hook: '我弹主旋律，你挑乐器。',
    body: '最近在练一首慢歌，想找个人一起试试和声。我们先在小屋排练，弹错了就从上一句接着来。',
    author: '白桃苏打',
    time: '周四 21:00 后',
    count: 1,
    comments: []
  }
].map((wish, index) => ({
  ...wish,
  angle: paperAngle(index),
  tint: index % 3,
  surface: surfaces[index % surfaces.length]
}));
