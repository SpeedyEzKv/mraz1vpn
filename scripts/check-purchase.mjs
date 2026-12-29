import EmbeddedPostgres from 'embedded-postgres';
import { chromium } from 'playwright-core';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
import { createDatabases } from '../server/dist/db/db.js';
import { migrate } from '../server/dist/db/migrate.js';
import { buildApp } from '../server/dist/http.js';
import { createVpnService } from '../server/dist/vpn/service.js';
import { createPaymentService } from '../server/dist/payments/service.js';
import { createReferrals } from '../server/dist/referrals.js';
import { signInitDataForTest } from '../server/dist/auth/initData.js';
import { PRIVACY_URL, TERMS_URL, SUPPORT_USERNAME } from '../server/dist/legal.js';
import { createGateway } from './local-gateway.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
await mkdir(join(root, '.local'), { recursive: true });
const dir = await mkdtemp(join(root, '.local', 'purchase-db-'));
const password = randomBytes(24).toString('hex');
const dbPort = await new Promise((resolve) => {
  const socket = createServer();
  socket.listen(0, '127.0.0.1', () => { const port = socket.address().port; socket.close(() => resolve(port)); });
});
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password, port: dbPort, persistent: true, autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog() {}, onError() {} });
let dbs, app, gateway, browser;
try {
  await pg.initialise();
  await pg.start();
  const url = (user) => `postgres://${user}:${password}@127.0.0.1:${dbPort}/postgres`;
  await migrate(url('postgres'), password, password);
  dbs = createDatabases(url('mraz_app'), url('mraz_system'));
  const log = { info() {}, warn() {}, error() {} };
  const topology = async () => { throw new Error('VPN disabled in browser test'); };
  const vpn = createVpnService({ dbs, config: { trialDays: 3, deviceLimit: 3, subscriptionBaseUrl: 'https://example.test/sub/' }, xui: {}, topology, log });
  const payments = createPaymentService({ dbs, cryptobot: null, domain: 'example.test', botUsername: 'mraz1vpn_bot', deviceLimit: 3, referralBonusDays: 7, onSubscriptionChanged: async () => {}, notifier: { async send() {} }, log });
  const referrals = createReferrals({ dbs, botUsername: 'mraz1vpn_bot', bonusDays: 7 });
  const botToken = '1:LOCAL-PURCHASE-TEST';
  app = buildApp({ botToken, sessionSecret: 'purchase-test-secret'.repeat(4), sessionTtlSec: 3600, initDataMaxAgeSec: 86400, adminIds: new Set(), botUsername: 'mraz1vpn_bot', supportUsername: SUPPORT_USERNAME, privacyUrl: PRIVACY_URL, termsUrl: TERMS_URL }, dbs, { vpn: { service: vpn, topology, endpoint: { host: 'example.test', port: 443 }, enabled: false }, payments: { service: payments, cryptobotToken: null }, referrals });
  await app.listen({ host: '127.0.0.1', port: 0 });
  gateway = createGateway({ webDir: join(root, 'web', 'dist'), apiPort: app.server.address().port });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${gateway.address().port}`;
  const initData = signInitDataForTest({ auth_date: String(Math.floor(Date.now()/1000)), user: JSON.stringify({ id: 12345, first_name: 'Проверка' }) }, botToken);
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
  // Exercise the real signed-initData login without a third-party Telegram webview.
  await context.route('https://telegram.org/**', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  const page = await context.newPage();
  let paymentRequests = 0;
  page.on('request', (request) => { if (new URL(request.url()).pathname === '/api/payments' && request.method() === 'POST') paymentRequests++; });
  await page.goto(`${base}/#tgWebAppData=${encodeURIComponent(initData)}`);
  await page.getByText('VPN пока недоступен', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Тарифы', exact: true }).click();
  for (const plan of payments.catalog().plans) {
    await page.getByRole('button', { name: new RegExp(`^Купить: ${plan.title} за`) }).click();
    const dialog = page.getByRole('dialog');
    const pay = dialog.getByRole('button', { name: /^Оплатить .* · СБП$/ });
    await pay.waitFor();
    const text = (await dialog.innerText()).replace(/\s+/g, ' ');
    assert.ok(text.includes(`${plan.title} — ${plan.priceRub} ₽`));
    assert.ok(text.includes(`${plan.days} дней`));
    await dialog.getByRole('button', { name: 'Пользовательское соглашение', exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Политика конфиденциальности', exact: true }).waitFor();
    assert.equal(await pay.isEnabled(), true);
    if (plan.id === 'm1') await page.screenshot({ path: join(root, '.local', 'checkout-ready.png'), animations: 'disabled' });
    await pay.click();
    assert.match(await dialog.getByRole('status').innerText(), /Оплата временно недоступна.*СБП/);
    await dialog.getByRole('button', { name: 'Поддержка @Durovasdas', exact: true }).waitFor();
    if (plan.id === 'm1') await page.screenshot({ path: join(root, '.local', 'checkout-unavailable.png'), animations: 'disabled' });
    await dialog.getByRole('button', { name: 'Понятно', exact: true }).click();
  }
  // A tariff button from Telegram must open the same checkout even with no payment provider.
  await page.goto(`${base}/?screen=plans&plan=m3#tgWebAppData=${encodeURIComponent(initData)}`);
  await page.getByRole('dialog').getByRole('button', { name: /^Оплатить .* · СБП$/ }).waitFor();
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('button', { name: 'Помощь', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Поддержка @Durovasdas', exact: true }).waitFor();
  assert.equal(paymentRequests, 0, 'The placeholder must never create a real payment');
  const count = await dbs.system.selectFrom('payments').select((eb) => eb.fn.countAll().as('n')).executeTakeFirstOrThrow();
  assert.equal(Number(count.n), 0);
  console.log('PASS: all four plans show exact price, enabled SBP pay button and temporary SBP message; legal links and support present; zero payment requests or invoices.');
} finally {
  await browser?.close();
  if (gateway) { gateway.closeAllConnections(); await new Promise((resolve) => gateway.close(resolve)); }
  await app?.close();
  await dbs?.close();
  await pg.stop();
}
