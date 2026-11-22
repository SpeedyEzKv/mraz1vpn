import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createGateway } from './local-gateway.mjs';
import { ensureLocalConfig } from './local-config.mjs';

test('local configuration preserves secrets across restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mraz-config-'));
  const first = ensureLocalConfig(dir);
  const second = ensureLocalConfig(dir);
  assert.equal(first.SESSION_SECRET, second.SESSION_SECRET);
  assert.equal(first.POSTGRES_PASSWORD, second.POSTGRES_PASSWORD);
  assert.ok(first.SESSION_SECRET.length >= 64);
});

test('public gateway serves only built files and keeps API authentication intact', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'mraz-gateway-'));
  await mkdir(join(dir, 'assets'));
  await mkdir(join(dir, 'brand'));
  await writeFile(join(dir, 'index.html'), '<html>Mini App</html>');
  await writeFile(join(dir, 'assets', 'app.js'), 'console.log("app")');
  await writeFile(join(dir, 'brand', 'star-hero.png'), 'png-fixture');
  await writeFile(join(dir, 'brand', 'liquid.jpg'), 'jpg-fixture');
  await writeFile(join(dir, '.env'), 'SECRET=must-not-be-public');
  let observedAuth;
  const api = createServer((req, res) => {
    observedAuth = req.headers.authorization;
    res.writeHead(observedAuth === 'Bearer test-session' ? 200 : 401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => api.listen(0, '127.0.0.1', resolve));
  let ready = false;
  const gateway = createGateway({ webDir: dir, apiPort: api.address().port, isApiReady: () => ready });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  t.after(() => { gateway.closeAllConnections(); gateway.close(); api.closeAllConnections(); api.close(); });
  const url = `http://127.0.0.1:${gateway.address().port}`;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(`${url}/brand/star-hero.png`)).status, 200);
  assert.equal((await fetch(`${url}/brand/liquid.jpg`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${url}/open`)).status, 200);
  assert.equal((await fetch(`${url}/assets/app.js`)).headers.get('cache-control'), 'public, max-age=31536000, immutable');
  for (const path of ['/.env', '/server/src/config.ts', '/.local/status.json', '/bot/webhook', '/assets/../.env', '/assets/%2e%2e%2f.env']) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
  assert.equal((await fetch(`${url}/api/me`)).status, 503);
  ready = true;
  assert.equal((await fetch(`${url}/api/me`)).status, 401);
  assert.equal((await fetch(`${url}/api/me`, { headers: { authorization: 'Bearer test-session' } })).status, 200);
  assert.equal(observedAuth, 'Bearer test-session');
});
