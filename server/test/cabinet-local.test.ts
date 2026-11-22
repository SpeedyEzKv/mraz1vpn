import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestDb, fakeXui } from './helpers.js';
import { buildApp } from '../src/http.js';
import { createVpnService } from '../src/vpn/service.js';
import { issueSession } from '../src/auth/session.js';

test('local cabinet reads real data while VPN actions remain disabled', async () => {
  const db = await createTestDb();
  const xui = fakeXui();
  const secret = 'local-cabinet-test-secret'.repeat(3);
  const service = createVpnService({
    dbs: db.dbs,
    config: { trialDays: 3, deviceLimit: 3, subscriptionBaseUrl: 'https://test.example/sub/' },
    xui: xui.api,
    topology: async () => { throw new Error('Disabled VPN must not request topology'); },
    log: { info() {}, warn() {}, error() {} },
  });
  const app = buildApp({ botToken: '1:test', sessionSecret: secret, sessionTtlSec: 3600, initDataMaxAgeSec: 86400, adminIds: new Set(), botUsername: 'test_bot' }, db.dbs, {
    vpn: { service, topology: async () => { throw new Error('disabled'); }, endpoint: { host: 'test.example', port: 443 }, enabled: false },
  });
  try {
    await db.admin.query('INSERT INTO users(id) VALUES (456)');
    const headers = { authorization: `Bearer ${issueSession(456, secret, 3600).token}` };
    assert.equal((await app.inject('/api/vpn')).statusCode, 401);
    const summary = await app.inject({ url: '/api/vpn', headers });
    assert.equal(summary.statusCode, 200);
    assert.equal(summary.json().available, false);
    assert.equal(summary.json().trialAvailable, false);
    for (const url of ['/api/vpn/trial', '/api/vpn/rotate']) {
      const response = await app.inject({ method: 'POST', url, headers });
      assert.equal(response.statusCode, 503);
      assert.equal(response.json().error, 'vpn_unavailable');
    }
    const user = await db.admin.query('SELECT trial_used_at FROM users WHERE id = 456');
    assert.equal(user.rows[0].trial_used_at, null);
    assert.equal((await db.admin.query('SELECT count(*)::int AS n FROM subscriptions')).rows[0].n, 0);
    assert.deepEqual(xui.calls, []);
  } finally { await app.close(); await db.drop(); }
});
