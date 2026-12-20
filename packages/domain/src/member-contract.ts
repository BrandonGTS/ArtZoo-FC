import { invalid, validateGameNickname, validateGameServer } from './account-contract.js';

export interface ProfileInput {
  displayName: string;
  gameRegion: string;
  gameServer: string;
  bio: string;
  commonJobs: string[];
  preferredPlaystyles: string[];
  revision: number;
}
export const AVATAR_RULES = {
  maxBytes: 10_000_000,
  maxPixels: 24_000_000,
  maxDimension: 8192,
  outputSize: 512,
  smallSize: 128
} as const;
export function isMemberId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
export function profileRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    invalid('revision', '资料版本无效，请刷新后再试');
  return value;
}
function tags(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string'))
    invalid(field, '请填写有效标签');
  const values = value.map((item: string) => item.trim()).filter(Boolean);
  if (values.some((item) => /[\p{Cc}\p{Cf}\u2028\u2029]/u.test(item)))
    invalid(field, '标签不能包含控制或不可见格式字符');
  return [...new Set(values)];
}
export function validateMemberProfile(body: Record<string, unknown>): ProfileInput {
  const fields = [
    'displayName',
    'gameRegion',
    'gameServer',
    'bio',
    'commonJobs',
    'preferredPlaystyles',
    'revision'
  ];
  if (Object.keys(body).some((key) => !fields.includes(key))) invalid('profile', '资料包含不允许修改的字段');
  if (typeof body.bio !== 'string' || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body.bio))
    invalid('bio', '请填写有效自我介绍');
  return {
    displayName: validateGameNickname(body.displayName),
    ...validateGameServer(body.gameRegion, body.gameServer),
    bio: body.bio.trim(),
    commonJobs: tags(body.commonJobs, 'commonJobs'),
    preferredPlaystyles: tags(body.preferredPlaystyles, 'preferredPlaystyles'),
    revision: profileRevision(body.revision)
  };
}
