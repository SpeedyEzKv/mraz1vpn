import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

export function ensureLocalConfig(root) {
  const file = join(root, '.env.local');
  const existing = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {};
  const secret = () => randomBytes(32).toString('hex');
  const env = {
    DOMAIN: 'mraz1vpn.ru',
    BOT_USERNAME: 'mraz1vpn_bot',
    BOT_TOKEN: process.env.BOT_TOKEN ?? '',
    ADMIN_IDS: '8303871384',
    SUPPORT_USERNAME: 'Durovasdas',
    PRIVACY_URL: 'https://telegra.ph/Politika-konfidencialnosti-Mraz1VPN-11-22',
    TERMS_URL: 'https://telegra.ph/Polzovatelskoe-soglashenie-Mraz1VPN-11-22',
    SESSION_SECRET: secret(),
    BOT_WEBHOOK_SECRET: secret(),
    POSTGRES_PASSWORD: secret(),
    APP_DB_PASSWORD: secret(),
    SYSTEM_DB_PASSWORD: secret(),
    LOCAL_DB_PORT: '55432',
    LOCAL_WEB_PORT: '8787',
    LOCAL_API_PORT: '8786',
    LOCAL_CONTROL_PORT: '8788',
    ...existing,
  };
  if (!existsSync(file) || Object.keys(env).some((key) => !(key in existing))) {
    writeFileSync(file, Object.entries(env).map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n', { mode: 0o600 });
  }
  return env;
}

export function databaseUrl(env, role = 'postgres', dbName = 'mraz1vpn') {
  const password = role === 'mraz_app' ? env.APP_DB_PASSWORD : role === 'mraz_system' ? env.SYSTEM_DB_PASSWORD : env.POSTGRES_PASSWORD;
  return `postgres://${role}:${encodeURIComponent(password)}@127.0.0.1:${env.LOCAL_DB_PORT}/${dbName}`;
}
