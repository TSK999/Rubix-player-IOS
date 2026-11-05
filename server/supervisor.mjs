// Windows Scheduled Task entry. No npm dependency; ships with the production package.
import { fork } from 'node:child_process';
import {
  open,
  readFile,
  writeFile,
  appendFile,
  unlink,
  stat,
  rename,
  mkdir,
} from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const state = resolve(root, 'state'),
  logs = resolve(root, 'logs');
await mkdir(state, { recursive: true });
await mkdir(logs, { recursive: true });
const lock = resolve(state, 'supervisor.lock'),
  stop = resolve(state, 'stop');
try {
  const old = JSON.parse(await readFile(lock, 'utf8'));
  try {
    process.kill(old.pid, 0);
    console.error('Rubix supervisor is already running.');
    process.exit(1);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  await unlink(lock);
} catch (error) {
  if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  if (error instanceof SyntaxError) await unlink(lock);
}
const handle = await open(lock, 'wx');
await handle.writeFile(JSON.stringify({ pid: process.pid }));
await handle.close();
let closing = false,
  child,
  timer;
async function log(message) {
  const stamp = new Date().toISOString();
  console.log(`${stamp} ${message}`);
  const file = resolve(logs, 'supervisor.log');
  if ((await stat(file).catch(() => null))?.size > 2 * 1024 * 1024) {
    await unlink(file + '.1').catch(() => {});
    await rename(file, file + '.1');
  }
  await appendFile(file, `${stamp} ${message}\n`).catch(() => {});
}
async function launch() {
  if (closing || existsSync(stop)) return shutdown();
  const config = JSON.parse(await readFile(resolve(root, 'web-config.json'), 'utf8'));
  for (const name of ['server.log', 'error.log']) {
    const file = resolve(logs, name);
    if ((await stat(file).catch(() => null))?.size > 2 * 1024 * 1024) {
      await unlink(file + '.1').catch(() => {});
      await rename(file, file + '.1');
    }
  }
  const output = createWriteStream(resolve(logs, 'server.log'), { flags: 'a' }),
    errors = createWriteStream(resolve(logs, 'error.log'), { flags: 'a' });
  child = fork(resolve(root, 'server/index.mjs'), [], {
    cwd: root,
    execPath: process.execPath,
    env: {
      ...process.env,
      RUBIX_PUBLIC_ORIGIN: config.publicOrigin ?? '',
      RUBIX_NAVIDROME_URL: config.navidromeUrl ?? 'http://127.0.0.1:4533/',
    },
    silent: true,
    windowsHide: true,
  });
  await writeFile(resolve(state, 'server.pid'), JSON.stringify({ pid: child.pid }));
  child.stdout.pipe(output);
  child.stderr.pipe(errors);
  child.on('exit', (code) => {
    output.end();
    errors.end();
    child = undefined;
    if (closing) {
      void release();
      return;
    }
    void log(`Server exited (${code ?? 'signal'}). Restarting in 3 seconds.`);
    timer = setTimeout(() => void launch().catch(fatal), 3000);
  });
  child.on('error', () => void log('Server process failed to start.'));
}
async function release() {
  await unlink(lock).catch(() => {});
  process.exit(0);
}
function shutdown() {
  if (closing) return;
  closing = true;
  clearTimeout(timer);
  clearInterval(poll);
  if (child?.connected) {
    child.send({ type: 'rubix-shutdown' });
    const current = child;
    setTimeout(() => {
      current.kill();
      void release();
    }, 8000).unref();
  } else void release();
}
function fatal() {
  console.error('Supervisor failed. Check deployment configuration and directory permissions.');
  closing = true;
  void unlink(lock).finally(() => process.exit(1));
}
const poll = setInterval(() => {
  if (existsSync(stop)) shutdown();
}, 1000);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, shutdown);
await log('Starting Rubix web supervisor.');
await launch().catch(fatal);
