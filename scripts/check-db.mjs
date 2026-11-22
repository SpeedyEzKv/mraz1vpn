import EmbeddedPostgres from 'embedded-postgres';
import { mkdtemp, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dir = await mkdtemp(join(root, '.local', 'test-db-'));
const password = randomBytes(24).toString('hex');
const port = 55433;
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password, port, persistent: true, autoRehydrateSymlinks: true, initdbFlags: ['--encoding=UTF8'], postgresFlags: ['-h', '127.0.0.1'], onLog() {}, onError() {} });
try {
  await pg.initialise();
  await pg.start();
  const tests = (await readdir(join(root, 'server', 'test'))).filter((file) => file.endsWith('.test.ts')).map((file) => `test/${file}`);
  const code = await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['--import', 'tsx', '--test', ...tests], {
      cwd: join(root, 'server'), stdio: 'inherit', windowsHide: true,
      env: { ...process.env, TEST_ADMIN_DATABASE_URL: `postgres://postgres:${password}@127.0.0.1:${port}/postgres` },
    });
    proc.on('error', reject);
    proc.on('exit', resolve);
  });
  process.exitCode = code ?? 1;
} finally { await pg.stop(); }
