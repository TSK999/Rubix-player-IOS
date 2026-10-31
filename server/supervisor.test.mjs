import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtemp, mkdir, cp, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
async function until(check, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const result = await check();
      if (result) return result;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error('Supervisor did not reach the expected state.');
}
test('production supervisor starts, restarts after failure, rejects duplicates and shuts down gracefully', async (t) => {
  const available = await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (error) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)));
    probe.listen(3000, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
  if (!available) {
    t.skip(
      'Port 3000 is occupied. Stop the production Rubix task before running the supervisor lifecycle test.',
    );
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'rubix-supervisor-'));
  await cp(new URL('./', import.meta.url), join(dir, 'server'), { recursive: true });
  await mkdir(join(dir, 'dist-web'));
  await writeFile(join(dir, 'dist-web/index.html'), 'Rubix');
  await writeFile(
    join(dir, 'web-config.json'),
    JSON.stringify({ publicOrigin: '', navidromeUrl: 'http://127.0.0.1:4533/' }),
  );
  const main = fork(join(dir, 'server/supervisor.mjs'), [], { silent: true });
  let output = '';
  main.stderr.on('data', (c) => (output += c));
  main.stdout.on('data', () => {});
  const exited = new Promise((r) => main.on('exit', r));
  let worker;
  try {
    await until(async () => {
      const r = await fetch('http://127.0.0.1:3000/health');
      return r.ok;
    });
    worker = JSON.parse(await readFile(join(dir, 'state/server.pid'), 'utf8')).pid;
    const duplicate = fork(join(dir, 'server/supervisor.mjs'), [], { silent: true });
    duplicate.stdout.resume();
    duplicate.stderr.resume();
    assert.equal(await new Promise((r) => duplicate.on('exit', r)), 1);
    process.kill(worker, 'SIGKILL');
    const replacement = await until(async () => {
      const p = JSON.parse(await readFile(join(dir, 'state/server.pid'), 'utf8')).pid;
      if (p === worker) return false;
      const r = await fetch('http://127.0.0.1:3000/health');
      return r.ok ? p : false;
    });
    assert.notEqual(replacement, worker);
    worker = replacement;
    await writeFile(join(dir, 'state/stop'), 'stop');
    assert.equal(await exited, 0);
    await assert.rejects(access(join(dir, 'state/supervisor.lock')));
    assert(!/password|token=|csrf/i.test(output));
  } finally {
    main.kill();
    if (worker)
      try {
        process.kill(worker);
      } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});
