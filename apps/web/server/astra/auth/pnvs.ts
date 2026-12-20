import { createHash, createHmac, randomUUID } from 'node:crypto';
import { request } from 'node:https';
import { AccountError } from '@artzoo/domain';
import type { Purpose } from './sms';

export interface AliyunSmsOptions {
  // Server-only configuration, never supplied by an HTTP request.
  accessKeyId: string;
  accessKeySecret: string;
  signName: string;
  registerTemplateCode: string;
  resetTemplateCode: string;
}
const encode = (value: string) =>
  encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

/**
 * Narrow ACS3 signer: POST, RPC path "/", query parameters, empty body.
 * Official algorithm and fixed vector:
 * https://help.aliyun.com/zh/sdk/product-overview/v3-request-structure-and-signature
 * Pure helper for offline verification; do not log its inputs or outputs.
 */
export function signAliyunRpcRequest(input: {
  accessKeyId: string;
  accessKeySecret: string;
  host: string;
  action: string;
  version: string;
  date: string;
  nonce: string;
  parameters: Readonly<Record<string, string>>;
}): { query: string; headers: Record<string, string> } {
  const query = Object.keys(input.parameters)
    .sort()
    .map((key) => `${encode(key)}=${encode(input.parameters[key]!)}`)
    .join('&');
  const payloadHash = sha256('');
  const headers: Record<string, string> = {
    host: input.host,
    'x-acs-action': input.action,
    'x-acs-version': input.version,
    'x-acs-date': input.date,
    'x-acs-signature-nonce': input.nonce,
    'x-acs-content-sha256': payloadHash
  };
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(';');
  const canonicalHeaders = names.map((name) => `${name}:${headers[name]!.trim()}\n`).join('');
  const canonicalRequest = ['POST', '/', query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const signature = createHmac('sha256', input.accessKeySecret)
    .update(`ACS3-HMAC-SHA256\n${sha256(canonicalRequest)}`, 'utf8')
    .digest('hex');
  headers.Authorization = `ACS3-HMAC-SHA256 Credential=${input.accessKeyId},SignedHeaders=${signedHeaders},Signature=${signature}`;
  return { query, headers };
}

type Input = { phone: string; code: string; purpose: Purpose };
type Options = { method: 'POST'; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' };
type Transport = (url: string, options: Options) => Promise<Response>;
const host = 'dypnsapi.aliyuncs.com';
export const deliveryMs = 10_000;

function invalid(): never {
  throw new AccountError('SMS_UNAVAILABLE', '短信配置不完整或无效，请由本机操作者检查配置', 503);
}

// Keep the sensitive URL out of the framework's fetch cache and request diagnostics.
// The fixed endpoint is contacted once, never following redirects or retrying.
const post: Transport = (url, { method, headers, signal }) =>
  new Promise((resolve, reject) => {
    const req = request(url, { method, headers, signal, agent: false }, (res) => {
      const fail = () => reject(new Error('SMS_DELIVERY'));
      res.on('error', fail);
      res.once('aborted', fail);
      if (res.statusCode !== 200) {
        res.destroy();
        fail();
        return;
      }
      const parts: Buffer[] = [];
      let size = 0;
      res.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > 65536) {
          res.destroy();
          fail();
          return;
        }
        parts.push(chunk);
      });
      res.on('end', () => resolve(new Response(new Uint8Array(Buffer.concat(parts)))));
    });
    req.once('error', () => reject(new Error('SMS_DELIVERY')));
    req.end();
  });

export function createAliyunSms(options: AliyunSmsOptions, transport: Transport) {
  const { accessKeyId, accessKeySecret, signName, registerTemplateCode, resetTemplateCode } = options;
  if (
    ![accessKeyId, accessKeySecret, signName].every(
      (v) => typeof v === 'string' && v && v === v.trim() && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(v)
    ) ||
    !/^[a-zA-Z0-9]{1,256}$/.test(accessKeyId) ||
    !/^[\x21-\x7e]{1,256}$/.test(accessKeySecret) ||
    signName.length > 128 ||
    registerTemplateCode !== '100001' ||
    resetTemplateCode !== '100003'
  )
    invalid();
  return {
    mode: 'aliyun-pnvs' as const,
    async send({ phone, code, purpose }: Input) {
      if (
        !['register', 'reset', 'change'].includes(purpose) ||
        typeof phone !== 'string' ||
        !/^\+861[3-9]\d{9}$/.test(phone) ||
        typeof code !== 'string' ||
        !/^\d{6}$/.test(code)
      )
        throw new AccountError('SMS_UNAVAILABLE', '短信参数无效', 503);
      const parameters = {
        CountryCode: '86',
        PhoneNumber: phone.slice(3),
        SignName: signName,
        TemplateCode: purpose === 'register' ? registerTemplateCode : resetTemplateCode,
        TemplateParam: JSON.stringify({ code, min: '5' }),
        ValidTime: '300',
        Interval: '60',
        CodeLength: '6',
        CodeType: '1',
        DuplicatePolicy: '1',
        ReturnVerifyCode: 'false',
        AutoRetry: '0'
      };
      try {
        const { query, headers } = signAliyunRpcRequest({
          accessKeyId,
          accessKeySecret,
          host,
          action: 'SendSmsVerifyCode',
          version: '2017-05-25',
          date: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
          nonce: randomUUID(),
          parameters
        });
        const response = await transport('https://' + host + '/?' + query, {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(deliveryMs),
          redirect: 'error'
        });
        const value: unknown = await response.json();
        if (
          response.status !== 200 ||
          !value ||
          typeof value !== 'object' ||
          !('Code' in value) ||
          value.Code !== 'OK' ||
          !('Success' in value) ||
          value.Success !== true
        )
          throw Error('SMS_DELIVERY');
      } catch {
        throw new AccountError('SMS_UNAVAILABLE', '短信发送失败，请稍后再试', 503);
      }
    }
  };
}

// No fallback to the former site's account credentials, even on a production host.
export function productionSender(
  env: Readonly<Record<string, string | undefined>>,
  transport: Transport = post
) {
  if (env.ARTZOO_DEPLOYMENT_ENV !== 'production' || env.ASTRA_SMS_PROVIDER !== 'aliyun-pnvs') invalid();
  const db = URL.parse(env.ASTRA_DATABASE_URL ?? '');
  if (
    !db ||
    !['postgresql:', 'postgres:'].includes(db.protocol) ||
    !/^\/astra_[a-z][a-z0-9_]{0,50}$/.test(db.pathname) ||
    /^\/astra_(?:test|local)(?:_|$)/.test(db.pathname)
  )
    invalid();
  return createAliyunSms(
    {
      accessKeyId: env.ASTRA_SMS_ACCESS_KEY_ID ?? '',
      accessKeySecret: env.ASTRA_SMS_ACCESS_KEY_SECRET ?? '',
      signName: env.ASTRA_SMS_SIGN_NAME ?? '',
      registerTemplateCode: env.ASTRA_SMS_REGISTER_TEMPLATE_CODE ?? '',
      resetTemplateCode: env.ASTRA_SMS_RESET_TEMPLATE_CODE ?? ''
    },
    transport
  );
}
