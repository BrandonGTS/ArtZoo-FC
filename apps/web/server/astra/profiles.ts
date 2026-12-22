import { lockShared, type Prisma, type Tx } from '@artzoo/db/astra';
import { validateMemberProfile } from '@artzoo/domain';
import { JOBS } from '../../components/members/job-catalog';
import {
  assertVersion,
  choice,
  forbidden,
  id,
  integer,
  missing,
  page,
  paged,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from './contract';
import { publicPerson } from './session';
import { imageId, imageUrl, setImages } from './media/references';

const fields = {
  id: true,
  name: true,
  world: true,
  region: true,
  bio: true,
  avatar: true,
  cover: true,
  coverX: true,
  coverY: true,
  membership: true,
  jobs: true
} as const;
const orderBy = [{ createdAt: 'desc' }, { id: 'desc' }] satisfies Prisma.AccountOrderByWithRelationInput[];
const jobs = new Set<string>(JOBS.map((job) => job.name));
const defaults = { avatar: '/artzoo/icons/user-round.svg', cover: '/artzoo/preview/profile/bay.webp' };

function filters(query: URLSearchParams): Prisma.AccountWhereInput {
  const term = text(query.get('q') ?? '', 'q', 80, 0).replace(/[\\%_]/g, '\\$&');
  const group = choice(
    query.get('membership') ?? '全部成员',
    ['全部成员', '正式成员', '其他亲友'] as const,
    'membership'
  );
  return {
    disabledAt: null,
    ...(term ? { name: { contains: term, mode: 'insensitive' } } : {}),
    ...(group === '全部成员' ? {} : { membership: group === '正式成员' ? 'MEMBER' : 'FRIEND' })
  };
}

async function directory(tx: Tx, ctx: Context) {
  const options = page(ctx.query);
  const rows = await tx.account.findMany({ where: filters(ctx.query), select: fields, orderBy, ...options });
  const { items, next } = paged(rows, options.take);
  if (next) ctx.headers.set('X-Astra-Next-Cursor', next);
  return items.map(publicPerson);
}
async function pageOfMembers(tx: Tx, ctx: Context) {
  const requested = integer(Number(ctx.query.get('page') ?? 1), 'page', 1, 1000000);
  const where = filters(ctx.query);
  const total = await tx.account.count({ where });
  const totalPages = Math.ceil(total / 9),
    current = Math.max(1, Math.min(totalPages, requested));
  const rows = await tx.account.findMany({
    where,
    orderBy,
    skip: (current - 1) * 9,
    take: 9,
    select: fields
  });
  return { people: rows.map(publicPerson), current, totalPages, total };
}
// The picker loads only the requested slice. Duplicate names are counted
// independently of the search and the page, matching the publish-time check.
async function memberPicker(tx: Tx, ctx: Context, includeSelf: boolean) {
  const viewer = signed(ctx).id;
  if (ctx.query.get('expectedViewer') !== viewer) reject('SESSION_CHANGED', '请为当前账号重新选择。', 409);
  const requested = integer(Number(ctx.query.get('page') ?? 1), 'page', 1, 1000000);
  const terms = text(ctx.query.get('q') ?? '', 'q', 80, 0)
    .split(/[\s·]+/u)
    .filter(Boolean)
    .slice(0, 8);
  const where: Prisma.AccountWhereInput = {
    disabledAt: null,
    ...(!includeSelf && { id: { not: viewer } }),
    AND: terms.map((term) => {
      const filter = { contains: term.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' as const };
      return { OR: [{ name: filter }, { world: filter }, { region: filter }] };
    })
  };
  const take = 12;
  const totalPages = Math.ceil((await tx.account.count({ where })) / take);
  const page = Math.max(1, Math.min(totalPages, requested));
  const rows = await tx.account.findMany({
    where,
    orderBy,
    take,
    skip: take * (page - 1),
    select: { id: true, name: true, region: true, world: true, avatar: true }
  });
  const names = await tx.account.groupBy({
    by: ['name'],
    where: { disabledAt: null, name: { in: rows.map((item) => item.name) } },
    _count: { _all: true }
  });
  const duplicates = new Set(names.filter((item) => item._count._all > 1).map((item) => item.name));
  return {
    page,
    totalPages,
    items: rows.map(({ id, name, avatar, region, world }) => ({
      id,
      name,
      avatar,
      location: [region, world],
      duplicate: duplicates.has(name)
    }))
  };
}

async function detail(tx: Tx, ctx: Context) {
  const memberId = id(ctx.query.get('id'));
  await lockShared(tx, 'account:' + memberId);
  const row = await tx.account.findUnique({ where: { id: memberId, disabledAt: null }, select: fields });
  if (!row) missing();
  return publicPerson(row);
}

function editable(ctx: Context, allowed: string[]) {
  const actor = signed(ctx);
  if (
    Object.keys(ctx.body).some((key) => !['requestId', 'version', 'expectedViewer', ...allowed].includes(key))
  )
    forbidden();
  assertVersion(ctx.body.version, actor.version);
  return { id: actor.id, version: actor.version, disabledAt: null };
}
async function profileImage(tx: Tx, ownerId: string, kind: 'avatar' | 'cover', src: unknown) {
  const standard = src === defaults[kind];
  const url = standard ? defaults[kind] : imageUrl(imageId(src));
  await setImages(
    tx,
    { targetId: ownerId, subject: 'profile-' + kind, ownerId, kind, audience: 'SIGNED' },
    standard ? [] : [url]
  );
  return url;
}
async function saveProfile(tx: Tx, ctx: Context) {
  const where = editable(ctx, ['name', 'location', 'bio', 'jobs', 'avatar']);
  const { name, location, bio } = ctx.body;
  if (!Array.isArray(location) || location.length !== 2)
    reject('VALIDATION_ERROR', '请选择有效区服。', 400, 'gameLocation');
  const data = validateMemberProfile({
    displayName: name,
    gameRegion: location[0],
    gameServer: location[1],
    bio,
    commonJobs: ctx.body.jobs,
    preferredPlaystyles: [],
    revision: where.version
  });
  if (Array.from(data.bio).length > 1000 || /[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/u.test(data.bio))
    reject('VALIDATION_ERROR', '简介最多 1000 字，不能含控制字符。', 400, 'bio');
  if (data.commonJobs.some((job) => !jobs.has(job)))
    reject('VALIDATION_ERROR', '请选择列表中的职业。', 400, 'jobs');
  const { displayName, gameRegion: region, gameServer: world, commonJobs } = data;
  if (
    await tx.account.findFirst({
      where: { id: { not: where.id }, name: displayName, world },
      select: { id: true }
    })
  )
    reject('CONFLICT', '该服务器已有同名成员。', 409, 'displayName');
  const avatar = await profileImage(tx, where.id, 'avatar', ctx.body.avatar);
  return tx.account.update({
    where,
    data: {
      avatar,
      name: displayName,
      region,
      world,
      bio: data.bio,
      jobs: commonJobs,
      version: { increment: 1 }
    },
    select: { version: true }
  });
}
async function saveCover(tx: Tx, ctx: Context) {
  const where = editable(ctx, ['cover', 'coverX', 'coverY']);
  const coverX = integer(ctx.body.coverX, 'coverX', 0, 100),
    coverY = integer(ctx.body.coverY, 'coverY', 0, 100);
  const cover = await profileImage(tx, where.id, 'cover', ctx.body.cover);
  return tx.account.update({
    where,
    data: { cover, coverX, coverY, version: { increment: 1 } },
    select: { version: true }
  });
}
export const profiles: Registry = {
  members: { access: 'user', run: directory },
  'members/page': { access: 'user', run: pageOfMembers },
  'members/candidates': {
    access: 'user',
    async run(tx, ctx) {
      const picker = ctx.query.get('picker');
      if (picker === '1' || picker === 'author') return memberPicker(tx, ctx, picker === 'author');
      const options = page(ctx.query);
      const rows = await tx.account.findMany({
        where: filters(ctx.query),
        orderBy,
        ...options,
        select: { id: true, name: true, avatar: true, region: true, world: true, membership: true }
      });
      const { items, next } = paged(rows, options.take);
      if (next) ctx.headers.set('X-Astra-Next-Cursor', next);
      return items.map(({ id, name, region, world, avatar, membership }) => ({
        id,
        name,
        location: [region, world],
        avatar,
        membership: membership === 'MEMBER' ? '正式成员' : '其他亲友'
      }));
    }
  },
  'members/mentions': {
    access: 'user',
    async run(tx, ctx) {
      const items = await directory(tx, ctx);
      return items.map(({ id, name, location, avatar }) => ({ id, name, location, avatar }));
    }
  },
  'members/profile': { access: 'user', run: detail },
  profile: { access: 'user', write: true, exclusive: true, run: saveProfile },
  'profile/cover': { access: 'user', write: true, exclusive: true, run: saveCover }
};
