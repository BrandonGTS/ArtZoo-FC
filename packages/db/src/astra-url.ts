// Generation is offline. Runtime and migrations never fall back to DATABASE_URL or PG*.
export function astraUrl(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.ASTRA_DATABASE_URL;
  if (raw) {
    let url: URL | undefined;
    try {
      url = new URL(raw);
    } catch {
      /* Do not expose a connection string. */
    }
    if (
      url &&
      ['postgresql:', 'postgres:'].includes(url.protocol) &&
      url.hostname &&
      url.username &&
      /^\/astra_[a-z][a-z0-9_]{0,50}$/.test(url.pathname) &&
      !url.hash &&
      [...url.searchParams.keys()].every((key) => key === 'sslmode') &&
      (env.ARTZOO_DEPLOYMENT_ENV !== 'local' || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    )
      return raw;
  }
  throw new Error('ASTRA_DATABASE_UNCONFIGURED');
}
