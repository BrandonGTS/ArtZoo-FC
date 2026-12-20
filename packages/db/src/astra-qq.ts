// Lock order: authenticated account, activity calendar (when applicable),
// then QQ settings/deliveries. Never obtain a new account lock afterwards.
export const qqKey = 'qq-groups';
