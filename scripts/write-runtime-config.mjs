import { mkdirSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Only public settings may enter the browser bundle. Never copy the full env.
const overrides = parseEnv(process.env.STAGING_ENV || '');
const allowed = ['API_URL', 'DASHBOARD_URL'];
if (Object.keys(overrides).some((key) => !allowed.includes(key))) {
  throw new Error('Dashboard STAGING_ENV may contain only API_URL and DASHBOARD_URL');
}
const values = {};
for (const key of allowed) {
  const value = overrides[key] || process.env[key];
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) {
    throw new Error(`${key} must be an HTTPS origin without a path or credentials`);
  }
  values[key] = value;
}
// A Sentry DSN carries a public key and project path, unlike API_URL/DASHBOARD_URL
// above, and is optional: error tracking is simply off without it.
let sentryDsn;
if (process.env.SENTRY_DSN) {
  const url = new URL(process.env.SENTRY_DSN);
  if (url.protocol !== 'https:') throw new Error('SENTRY_DSN must be an HTTPS URL');
  sentryDsn = process.env.SENTRY_DSN;
}
mkdirSync('public', { recursive: true });
writeFileSync('public/runtime-config.json', JSON.stringify({
  apiUrl: values.API_URL,
  dashboardUrl: values.DASHBOARD_URL,
  ...(sentryDsn ? { sentryDsn } : {}),
}, null, 2) + '\n');
console.log('Public dashboard runtime configuration generated');
