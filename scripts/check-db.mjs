import EmbeddedPostgres from 'embedded-postgres';
import { mkdtemp, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = await mkdtemp(join(root, '.local', 'test-db-'));
const password = randomBytes(24).toString('hex');
const port = await new Promise((resolve, reject) => {
  const socket = createServer();
  socket.once('error', reject);
  socket.listen(0, '127.0.0.1', () => {
    const port = socket.address().port;
    socket.close(() => resolve(port));
  });
});
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password, port, persistent: true, autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog() {}, onError() {} });
try {
  await pg.initialise();
  await pg.start();
  const tests = (await readdir(join(root, 'server', 'test'))).filter((file) => file.endsWith('.test.ts')).map((file) => `test/${file}`);
  const testEnv = { ...process.env, TEST_ADMIN_DATABASE_URL: `postgres://postgres:${password}@127.0.0.1:${port}/postgres` };
  const windowsOpenSsl = 'C:/Program Files/Git/usr/bin/openssl.exe';
  if (process.platform === 'win32' && existsSync(windowsOpenSsl)) {
    const pathKey = Object.keys(testEnv).find((key) => key.toLowerCase() === 'path') ?? 'Path';
    testEnv[pathKey] = `${dirname(windowsOpenSsl)};${testEnv[pathKey] ?? ''}`;
  }
  const code = await new Promise((resolve, reject) => {
    // All test files alter the same cluster-wide roles. Run them serially.
    const proc = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...tests], {
      cwd: join(root, 'server'), stdio: 'inherit', windowsHide: true,
      env: testEnv,
    });
    proc.on('error', reject);
    proc.on('exit', resolve);
  });
  process.exitCode = code ?? 1;
} finally { await pg.stop(); }
