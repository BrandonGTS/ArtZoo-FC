import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual
} from 'node:crypto';
import { membershipInput, validateGameNickname, validateGameServer, validatePassword } from '@artzoo/domain';
import { reject } from '../contract';
import { fingerprint, secret } from '../service';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export function normalizePhone(value: unknown) {
  const digits =
    typeof value === 'string'
      ? value
          .trim()
          .replace(/[ -]/g, '')
          .replace(/^(?:\+86|0086)/, '')
      : '';
  if (!/^1[3-9]\d{9}$/.test(digits)) reject('VALIDATION_ERROR', '请输入有效的中国大陆手机号。', 400, 'phone');
  return '+86' + digits;
}
export const phoneKey = (phone: string) => fingerprint('phone:' + phone);

function derive(value: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, rejectHash) => {
    scrypt(value, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (err, key) =>
      err ? rejectHash(err) : resolve(key)
    );
  });
}
export async function hash(value: string) {
  const salt = randomBytes(16);
  return Buffer.concat([salt, await derive(value, salt)]).toString('base64url');
}
const absent = randomBytes(48);
export async function matches(value: string, encoded?: string) {
  const bytes = encoded ? Buffer.from(encoded, 'base64url') : absent;
  const wellFormed = bytes.length === 48;
  const record = wellFormed ? bytes : absent;
  const actual = await derive(value, record.subarray(0, 16));
  return timingSafeEqual(actual, record.subarray(16)) && wellFormed && !!encoded;
}

export function seal(value: string, keyName: string, aad: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(keyName), iv);
  cipher.setAAD(Buffer.from(aad));
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}
export function unseal(value: string, keyName: string, aad: string) {
  const encoded = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', secret(keyName), encoded.subarray(0, 12));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(encoded.subarray(12, 28));
  return Buffer.concat([decipher.update(encoded.subarray(28)), decipher.final()]).toString('utf8');
}
type Registration = {
  phone: unknown;
  password: unknown;
  confirmPassword: unknown;
  name: unknown;
  location: unknown;
  membership: unknown;
};
export async function accountData(input: Registration) {
  const phone = normalizePhone(input.phone);
  const phoneHash = phoneKey(phone);
  const password = validatePassword(input.password, input.confirmPassword);
  const name = validateGameNickname(input.name);
  if (!Array.isArray(input.location) || input.location.length !== 2)
    reject('VALIDATION_ERROR', '请选择大区和服务器。', 400, 'gameLocation');
  const { gameRegion: region, gameServer: world } = validateGameServer(input.location[0], input.location[1]);
  const membership = membershipInput(input.membership);
  return {
    phoneHash,
    phoneTail: phone.slice(-4),
    phoneCipher: seal(phone, 'ASTRA_PHONE_KEY', phoneHash),
    name,
    region,
    world,
    membership,
    passwordHash: await hash(password)
  };
}
