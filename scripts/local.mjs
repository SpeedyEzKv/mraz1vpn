import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import EmbeddedPostgres from 'embedded-postgres';
import { ensureLocalConfig, databaseUrl } from './local-config.mjs';
import { createGateway } from './local-gateway.mjs';
import { migrate } from '../server/dist/db/migrate.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const localDir = join(root, '.local');
mkdirSync(localDir, { recursive: true });
const env = ensureLocalConfig(root);
const statusFile = join(localDir, 'status.json');
const controlFile = join(localDir, 'control-key');
const controlPort = Number(env.LOCAL_CONTROL_PORT);

if (process.argv.includes('--stop')) {
  if (process.argv.includes('--pause')) writeFileSync(join(localDir, 'autostart-paused'), 'Paused by Stop-Local.cmd\n');
  try {
    const key = readFileSync(controlFile, 'utf8');
    const response = await fetch(`http://127.0.0.1:${controlPort}/stop`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('Stop request failed');
    console.log('Mraz1VPN: stopping. Database is preserved.');
  } catch {
    console.log('Mraz1VPN is not running, or the local control endpoint is unavailable.');
    process.exitCode = 1;
  }
} else {
  await run();
}

async function run() {
  if (existsSync(controlFile)) {
    try {
      const response = await fetch(`http://127.0.0.1:${controlPort}/status`, {
        headers: { authorization: `Bearer ${readFileSync(controlFile, 'utf8')}` },
        signal: AbortSignal.timeout(1500),
      });
      if (response.ok) {
        const current = await response.json();
        console.log(`Mraz1VPN is already running: ${current.state}`);
        return;
      }
    } catch {}
  }
  let stopping = false;
  let startupError = null;
  let apiReady = false;
  let apiChild;
  let tunnel;
  let database;
  let gateway;
  let control;
  const children = new Set();
  const controlKey = randomBytes(32).toString('hex');
  const status = { state: 'starting', bot: env.BOT_USERNAME, webUrl: null, localUrl: `http://127.0.0.1:${env.LOCAL_WEB_PORT}`, botReady: false, startedAt: new Date().toISOString() };
  const redact = (value) => {
    let text = String(value);
    const secrets = { ...env, ...ensureLocalConfig(root) };
    for (const [key, secret] of Object.entries(secrets)) {
      if (/TOKEN|PASSWORD|SECRET/.test(key) && secret) text = text.split(secret).join('<REDACTED>');
    }
    return text.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot<REDACTED>');
  };
  const log = (message) => {
    const line = `[${new Date().toISOString()}] ${redact(message).trim()}\n`;
    appendFileSync(join(localDir, 'runtime.log'), line);
    process.stdout.write(line);
  };
  const update = (patch) => {
    Object.assign(status, patch);
    writeFileSync(statusFile, JSON.stringify(status, null, 2));
  };
  const child = (file, args, options = {}) => {
    const proc = spawn(file, args, { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...options });
    children.add(proc);
    proc.once('exit', () => children.delete(proc));
    proc.on('error', (error) => log(`Process error: ${error.message}`));
    return proc;
  };
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    apiReady = false;
    update({ state: 'stopping', botReady: false });
    log('Stopping local services; preserving database.');
    for (const proc of children) proc.kill();
    gateway?.closeAllConnections();
    gateway?.close();
    control?.closeAllConnections();
    control?.close();
    if (database) await database.stop().catch(() => {});
    update({ state: startupError ? 'startup_failed' : 'stopped', botReady: false, ...(startupError ? { error: startupError } : {}) });
    process.exit(startupError ? 1 : 0);
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  try {
    // This control endpoint is loopback-only and never forwarded through the public tunnel.
    control = createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${controlKey}`) {
        res.writeHead(403).end();
        return;
      }
      if (req.method === 'POST' && req.url === '/stop') {
        res.writeHead(200).end('stopping');
        setImmediate(shutdown);
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(status));
      }
    });
    await listen(control, controlPort);
    writeFileSync(controlFile, controlKey, { mode: 0o600 });
    update({ state: 'starting_database' });
    database = new EmbeddedPostgres({
      databaseDir: join(localDir, 'postgres'),
      user: 'postgres', password: env.POSTGRES_PASSWORD, port: Number(env.LOCAL_DB_PORT),
      persistent: true, autoRehydrateSymlinks: true,
      initdbFlags: ['--encoding=UTF8'],
      postgresFlags: ['-h', '127.0.0.1', '-c', 'max_connections=30', '-c', 'shared_buffers=64MB'],
      onLog: (line) => appendFileSync(join(localDir, 'postgres.log'), redact(line)),
      onError: (error) => log(`Postgres: ${error?.message ?? error}`),
    });
    if (!existsSync(join(localDir, 'postgres', 'PG_VERSION'))) await database.initialise();
    await database.start();
    const admin = database.getPgClient('postgres');
    await admin.connect();
    try {
      if (!(await admin.query("SELECT 1 FROM pg_database WHERE datname = 'mraz1vpn'")).rowCount) await admin.query('CREATE DATABASE mraz1vpn');
    } finally { await admin.end(); }
    await migrate(databaseUrl(env), env.APP_DB_PASSWORD, env.SYSTEM_DB_PASSWORD);
    log('PostgreSQL and migrations ready.');

    gateway = createGateway({ webDir: join(root, 'web', 'dist'), apiPort: Number(env.LOCAL_API_PORT), isApiReady: () => apiReady, botUsername: env.BOT_USERNAME });
    await listen(gateway, Number(env.LOCAL_WEB_PORT));
    update({ state: 'starting_tunnel' });
    const cloudflared = join(localDir, 'bin', 'cloudflared.exe');
    if (!existsSync(cloudflared)) throw new Error('cloudflared.exe is missing. Run Start-Local.cmd to prepare dependencies.');
    log('Starting temporary HTTPS tunnel.');
    tunnel = child(cloudflared, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', status.localUrl, '--metrics', '127.0.0.1:8789']);
    const publicUrl = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('HTTPS tunnel did not start within 90 seconds.')), 90000);
      let output = '';
      const onData = (chunk) => {
        appendFileSync(join(localDir, 'tunnel.log'), redact(chunk));
        output = (output + chunk.toString()).slice(-12000);
        const match = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      };
      tunnel.stdout.on('data', onData);
      tunnel.stderr.on('data', onData);
      tunnel.once('exit', () => { clearTimeout(timer); reject(new Error('HTTPS tunnel exited. See .local/tunnel.log.')); });
    });
    update({ webUrl: publicUrl, state: 'waiting_for_token' });
    log(`Mini App URL: ${publicUrl}`);
    tunnel.on('exit', () => {
      if (!stopping) {
        update({ state: 'tunnel_disconnected' });
        log('HTTPS tunnel stopped. Restart with Start-Local.cmd to obtain a new URL.');
      }
    });

    let lastToken = '';
    let lastAttempt = 0;
    while (!stopping && !apiChild) {
      const token = ensureLocalConfig(root).BOT_TOKEN;
      if (!token) { await delay(1000); continue; }
      if (token === lastToken && Date.now() - lastAttempt < 30000) { await delay(1000); continue; }
      lastToken = token;
      lastAttempt = Date.now();
      let me;
      try {
        const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal: AbortSignal.timeout(15000) });
        const result = await response.json();
        if (!result.ok) {
          update({ state: 'invalid_bot_token' });
          log('Telegram rejected BOT_TOKEN. Enter a valid token using Set-Bot-Token.cmd.');
          continue;
        }
        me = result.result;
      } catch {
        update({ state: 'telegram_unreachable' });
        log('Cannot reach Telegram API; retrying in 30 seconds.');
        continue;
      }
      if (me.username.toLowerCase() !== env.BOT_USERNAME.toLowerCase()) {
        update({ state: 'wrong_bot_token' });
        log(`The supplied token belongs to @${me.username}, expected @${env.BOT_USERNAME}.`);
        continue;
      }
      log(`Telegram verified @${me.username}. Starting bot and API.`);
      update({ state: 'starting_bot' });
      apiChild = child(process.execPath, ['server/dist/index.js'], { env: {
        ...process.env, ...env, BOT_TOKEN: token, BOT_MODE: 'polling', HOST: '127.0.0.1', VPN_ENABLED: 'false',
        PORT: env.LOCAL_API_PORT, WEBAPP_URL: `${publicUrl}/`,
        APP_DATABASE_URL: databaseUrl(env, 'mraz_app'), SYSTEM_DATABASE_URL: databaseUrl(env, 'mraz_system'),
      } });
      let apiOutput = '';
      const onApiOutput = (chunk) => {
        log(chunk.toString());
        apiOutput = (apiOutput + chunk.toString()).slice(-16000);
        if (apiOutput.includes('bot: polling')) update({ state: 'running', botReady: true });
        if (apiOutput.includes('bot setup failed') || apiOutput.includes('bot polling failed')) update({ state: 'bot_setup_failed', botReady: false });
      };
      apiChild.stdout.on('data', onApiOutput);
      apiChild.stderr.on('data', onApiOutput);
      apiChild.on('exit', () => {
        apiReady = false;
        if (!stopping) { update({ state: 'server_stopped', botReady: false }); log('API stopped. Restart using Start-Local.cmd.'); }
      });
      for (let n = 0; n < 60 && !stopping; n++) {
        try {
          const response = await fetch(`http://127.0.0.1:${env.LOCAL_API_PORT}/api/health`, { signal: AbortSignal.timeout(500) });
          if (response.ok) { apiReady = true; log('API and Mini App are ready.'); break; }
        } catch {}
        await delay(500);
      }
    }
  } catch (error) {
    startupError = redact(error?.message ?? error);
    log(`Startup failed: ${startupError}`);
    await shutdown();
  }
}

async function listen(server, port) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
}
