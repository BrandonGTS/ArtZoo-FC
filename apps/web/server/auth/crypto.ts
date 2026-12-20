import { createHash, randomBytes, scrypt } from 'node:crypto';
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
function derive(value: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(value, salt, 32, options, (error, result) => (error ? reject(error) : resolve(result)))
  );
}
export async function hashSecret(value: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  return `scrypt-v1$${salt}$${(await derive(value, salt)).toString('hex')}`;
}
export const tokenDigest = (token: string): string => createHash('sha256').update(token).digest('hex');
