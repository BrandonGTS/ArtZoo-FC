import { AccountError } from '@artzoo/domain';
export interface PhonePolicy {
  ready: boolean;
  defaultRegion: string | null;
  hint: string;
  normalize(input: string): string;
}
export const mainlandChinaPhone: PhonePolicy = {
  ready: true,
  defaultRegion: 'CN',
  hint: '仅支持中国大陆手机号，可输入11位号码或带+86、0086前缀的号码。',
  normalize(input) {
    const compact = input.trim().replace(/[ -]/g, '');
    const national = compact.startsWith('+86')
      ? compact.slice(3)
      : compact.startsWith('0086')
        ? compact.slice(4)
        : compact;
    if (!/^1[3-9]\d{9}$/.test(national))
      throw new AccountError('VALIDATION_ERROR', '请输入有效的中国大陆手机号', 400, {
        phone: '请输入11位中国大陆手机号'
      });
    return `+86${national}`;
  }
};
