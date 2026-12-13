import { ACCOUNT_RULES } from '@artzoo/domain';

export type PreviewCode = { purpose: 'register' | 'reset' | 'used'; time: number; attempts: number };

// Resending is per phone. A code itself is only valid for the flow that issued it.
export function previewCodeState(
  sent: PreviewCode | undefined,
  mode: 'register' | 'reset' | 'login',
  now: number
) {
  const age = sent ? Math.max(0, now - sent.time) : Infinity;
  return {
    remaining: Math.max(0, ACCOUNT_RULES.resendSeconds - Math.floor(age / 1000)),
    active:
      sent?.purpose === mode &&
      age < ACCOUNT_RULES.codeSeconds * 1000 &&
      sent.attempts < ACCOUNT_RULES.codeAttempts
  };
}
