import { ACCOUNT_RULES } from '@artzoo/domain';

type Purpose = 'register' | 'reset' | 'change';
export type PreviewCode = { purpose: Purpose | 'used'; time: number; attempts: number; token?: string };

// Resending is per phone. A code itself is only valid for the flow that issued it.
export function previewCodeState(
  sent: PreviewCode | undefined,
  mode: Purpose | 'login',
  now: number,
  token?: string
) {
  const age = sent ? Math.max(0, now - sent.time) : Infinity;
  return {
    remaining: Math.max(0, ACCOUNT_RULES.resendSeconds - Math.floor(age / 1000)),
    active:
      sent?.purpose === mode &&
      sent.token === token &&
      age < ACCOUNT_RULES.codeSeconds * 1000 &&
      sent.attempts < ACCOUNT_RULES.codeAttempts
  };
}
