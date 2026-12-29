import { spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpsGet } from 'node:https';
import { isIPv4 } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ensureLocalConfig } from './local-config.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const local = join(root, '.local');
const paused = join(local, 'autostart-paused');
const failure = join(local, 'watchdog-failure.json');
const config = ensureLocalConfig(root);
const control = `http://127.0.0.1:${Number(config.LOCAL_CONTROL_PORT)}`;
const log = (message) => appendFileSync(join(local, 'watchdog.log'), `[${new Date().toISOString()}] ${message}\n`);

async function request(url, options = {}) {
  try {
    return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(6500), ...options });
  } catch {
    return null;
  }
}

async function controlRequest(path, method = 'GET') {
  const keyFile = join(local, 'control-key');
  if (!existsSync(keyFile)) return null;
  const key = readFileSync(keyFile, 'utf8');
  return request(`${control}/${path}`, { method, headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(2000) });
}

async function health(base) {
  const response = await request(`${base}/api/health`);
  return response?.ok && (await response.json().catch(() => null))?.ok === true;
}

async function publicHealth(base) {
  const url = new URL('/api/health', base);
  const response = await request(url);
  if (response) return response.ok && (await response.json().catch(() => null))?.ok === true;

  // This PC's DNS sometimes misses new quick-tunnel names that already resolve publicly.
  const dns = new URL('https://cloudflare-dns.com/dns-query');
  dns.searchParams.set('name', url.hostname);
  dns.searchParams.set('type', 'A');
  const answer = await request(dns, { headers: { accept: 'application/dns-json' } });
  if (!answer?.ok) return false;
  const records = (await answer.json().catch(() => null))?.Answer ?? [];
  for (const { type, data: address } of records) {
    if (type !== 1 || !isIPv4(address)) continue;
    const healthy = await new Promise((resolve) => {
      const req = httpsGet(url, {
        family: 4,
        lookup: (_host, _options, callback) => callback(null, address, 4),
        signal: AbortSignal.timeout(5000),
      }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 4096) req.destroy();
        });
        res.on('error', () => resolve(false));
        res.on('end', () => {
          try { resolve(res.statusCode === 200 && JSON.parse(body).ok === true); } catch { resolve(false); }
        });
      });
      req.on('error', () => resolve(false));
    });
    if (healthy) return true;
  }
  return false;
}

async function launch() {
  if (existsSync(paused)) return;
  if (!['server/dist/index.js', 'web/dist/index.html', '.local/bin/cloudflared.exe'].every((file) => existsSync(join(root, file)))) {
    throw new Error('Local build is missing. Run Start-Local.cmd.');
  }
  const out = openSync(join(local, 'watchdog-runtime.log'), 'a');
  try {
    const child = spawn(process.execPath, [join(root, 'scripts', 'local.mjs')], {
      cwd: root, detached: true, windowsHide: true, stdio: ['ignore', out, out],
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    log(`Started local supervisor (${child.pid}).`);
  } finally {
    closeSync(out);
  }
}

async function check() {
  if (existsSync(paused) || !config.BOT_TOKEN) return;
  const statusResponse = await controlRequest('status');
  if (!statusResponse) {
    if (await request(`http://127.0.0.1:${Number(config.LOCAL_WEB_PORT)}/api/health`)) {
      // A supervisor may still own the gateway while its control socket is shutting down.
      return;
    }
    rmSync(failure, { force: true });
    await launch();
    return;
  }
  if (!statusResponse.ok) return;
  const status = await statusResponse.json();
  if (['stopping', 'waiting_for_token', 'invalid_bot_token', 'wrong_bot_token', 'telegram_unreachable'].includes(status.state)) return;
  if (Date.now() - Date.parse(status.startedAt) < 150_000 && !status.botReady) return;

  const localUrl = `http://127.0.0.1:${Number(config.LOCAL_WEB_PORT)}`;
  const validTunnel = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(status.webUrl);
  const localHealthy = await health(localUrl);
  if (status.state === 'running' && status.botReady && localHealthy && validTunnel && await publicHealth(status.webUrl)) {
    rmSync(failure, { force: true });
    return;
  }

  // A WAN outage can recover on its own. Do not cycle a working local bot while offline.
  if (!(await request('https://api.telegram.org/'))) return;
  const incident = `${status.startedAt}:${status.state}`;
  let previous;
  try { previous = JSON.parse(readFileSync(failure, 'utf8')); } catch {}
  if (previous?.incident !== incident) {
    writeFileSync(failure, JSON.stringify({ incident, since: Date.now() }));
    return;
  }
  if (Date.now() - previous.since < 40_000 || existsSync(paused)) return;

  const stopped = await controlRequest('stop', 'POST');
  if (!stopped?.ok) return;
  log(`Restart requested after consecutive failed checks (${status.state}).`);
  for (let attempt = 0; attempt < 25; attempt++) {
    await delay(1000);
    if (existsSync(paused)) return;
    if (await controlRequest('status')) continue;
    if (await request(`${localUrl}/api/health`)) continue;
    // Give shutdown time to finish closing the database as well as the listeners.
    const stoppedState = JSON.parse(readFileSync(join(local, 'status.json'), 'utf8')).state;
    if (!['stopped', 'startup_failed'].includes(stoppedState)) continue;
    rmSync(failure, { force: true });
    await launch();
    return;
  }
}

try {
  await check();
} catch (error) {
  log(`Watchdog error: ${error.message}`);
  process.exitCode = 1;
}
