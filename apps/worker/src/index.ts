// The retired scheduler must never fall back to the old environment or data store.
process.env.ARTZOO_PROCESS_ROLE = 'worker';
console.error(JSON.stringify({ service: 'astra-worker', status: 'NOT_CONFIGURED' }));
process.exitCode = 1;
export {};
