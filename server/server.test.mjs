import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createRubixServer, configuration } from './index.mjs';
import { parseRange, blobResponse } from '../public/offline-range.js';

let fixture, app, base, dir, origins, navBase;
const seen = [];
let slowClosed = false;
const audio = Buffer.from(Array.from({ length: 2048 }, (_, i) => i % 256));
async function listen(server) {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rubix-server-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<!doctype html><h1>Rubix</h1>');
  await writeFile(join(dir, 'assets', 'test.js'), 'document.title="Rubix"');
  fixture = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://localhost');
    seen.push(u);
    const token = createHash('md5')
      .update('private-password' + u.searchParams.get('s'))
      .digest('hex');
    if (u.searchParams.get('t') !== token || !/^listener/.test(u.searchParams.get('u'))) {
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          'subsonic-response': {
            status: 'failed',
            error: { code: 40, message: 'SECRET http://private/?token=SECRET' },
          },
        }),
      );
      return;
    }
    if (u.searchParams.get('id') === 'redirect') {
      res.writeHead(302, { Location: 'http://untrusted.invalid/?token=SECRET' });
      res.end();
      return;
    }
    if (req.url.startsWith('/rest/stream.view')) {
      if (u.searchParams.get('id') === 'slow') {
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        res.write(audio);
        const timer = setInterval(() => res.write(audio), 50);
        req.on('close', () => {
          slowClosed = true;
          clearInterval(timer);
        });
        return;
      }
      const range = parseRange(req.headers.range, audio.length);
      if (!range) {
        res.writeHead(416, {
          'Content-Range': `bytes */${audio.length}`,
          'Accept-Ranges': 'bytes',
        });
        res.end();
        return;
      }
      const slice = audio.subarray(range.start, range.end + 1);
      res.writeHead(range.partial ? 206 : 200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': slice.length,
        'Accept-Ranges': 'bytes',
        ...(range.partial
          ? { 'Content-Range': `bytes ${range.start}-${range.end}/${audio.length}` }
          : {}),
      });
      res.end(req.method === 'HEAD' ? undefined : slice);
      return;
    }
    if (req.url.startsWith('/rest/getCoverArt.view')) {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from([137, 80, 78, 71]));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        'subsonic-response': {
          status: 'ok',
          album: {
            id: 'a',
            name: 'Protocol fixture',
            path: 'C:\\private\\song.mp3',
            song: [{ id: 's', title: 'Source', path: '/music/private.mp3' }],
          },
          searchResult3: { song: [{ id: 's', title: 'Source' }] },
        },
      }),
    );
  });
  navBase = await listen(fixture);
  origins = new Set();
  app = createRubixServer({ upstream: navBase + '/', dist: dir, origins });
  base = await listen(app.server);
  origins.add(base);
});
after(async () => {
  app.server.closeAllConnections();
  await app.close();
  fixture.closeAllConnections();
  await new Promise((r) => fixture.close(r));
  await rm(dir, { recursive: true, force: true });
});
async function post(path, data, auth = {}, extra = {}) {
  return fetch(base + path, {
    method: 'POST',
    headers: {
      Origin: base,
      'Content-Type': 'application/json',
      'X-Rubix-Client': '1',
      ...auth,
      ...extra,
    },
    body: JSON.stringify(data),
  });
}
let sequence = 0;
async function raw(path, options = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    const r = http.request({ hostname: u.hostname, port: u.port, path, ...options }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve(
          new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers }),
        ),
      );
    });
    r.on('error', reject);
    r.end(options.body);
  });
}
async function login() {
  const res = await post('/api/auth/login', {
    username: 'listener-' + ++sequence,
    password: 'private-password',
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  return { cookie: res.headers.get('set-cookie').split(';')[0], 'X-Rubix-CSRF': data.csrf };
}
test('production config is loopback by default and only accepts private HTTPS origins', () => {
  const c = configuration({});
  assert.equal(c.upstream, 'http://127.0.0.1:4533/');
  assert.equal(c.origins.size, 2);
  for (const value of [
    'https://public.example:8443',
    'http://host.tail.ts.net:8443',
    'https://host.tail.ts.net',
    'https://host.tail.ts.net:8443/path',
  ])
    assert.throws(() => configuration({ RUBIX_PUBLIC_ORIGIN: value }));
  assert(
    configuration({ RUBIX_PUBLIC_ORIGIN: 'https://pc.tail.ts.net:8443' }).origins.has(
      'https://pc.tail.ts.net:8443',
    ),
  );
});
test('health and compiled static app work; missing assets and traversal do not leak files', async (t) => {
  assert.equal((await fetch(base + '/health')).status, 200);
  const res = await fetch(base + '/');
  assert((await res.text()).includes('Rubix'));
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(base + '/assets/missing.js')).status, 404);
  assert.equal((await fetch(base + '/.env')).status, 404);
  assert.equal((await fetch(base + '/%5c..%5cserver%5cindex.mjs')).status, 400);
  await writeFile(dir + '-outside.txt', 'outside');
  try {
    await symlink(dir + '-outside.txt', join(dir, 'outside.txt'));
    assert.equal((await fetch(base + '/outside.txt')).status, 403);
  } catch (error) {
    if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
    t.diagnostic(
      'Symlink edge check requires Windows Developer Mode or elevated symlink privileges. Other static confinement checks ran.',
    );
  }
  await rm(dir + '-outside.txt');
});
test('unauthenticated endpoints reject media and metadata without contacting Navidrome', async () => {
  const count = seen.length;
  for (const route of [
    '/api/stream/s',
    '/api/artwork/a',
    '/api/download/s',
    '/api/navidrome/getArtists',
  ])
    assert.equal((await fetch(base + route)).status, 401);
  assert.equal(seen.length, count);
});
test('login uses salted tokens only server-side and sanitizes upstream auth errors', async () => {
  const bad = await post('/api/auth/login', { username: 'listener', password: 'wrong' });
  assert.equal(bad.status, 401);
  assert(!/SECRET|private-password/.test(await bad.text()));
  const r = await post('/api/auth/login', { username: 'listener', password: 'private-password' });
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert(!r.headers.get('set-cookie').includes('private-password'));
  const result = await r.json();
  assert(!JSON.stringify(result).includes('private-password'));
  assert.equal(result.namespace.length, 64);
  const request = seen.at(-1);
  assert.equal(request.searchParams.has('p'), false);
  assert.equal(request.searchParams.has('password'), false);
});
test('secure tailnet cookies use __Host prefix, Secure and exact origin', async () => {
  const origin = 'https://pc.test.ts.net:8443';
  origins.add(origin);
  const res = await raw('/api/auth/login', {
    method: 'POST',
    headers: {
      Host: 'pc.test.ts.net:8443',
      Origin: origin,
      'Content-Type': 'application/json',
      'X-Rubix-Client': '1',
    },
    body: JSON.stringify({ username: 'listener-secure', password: 'private-password' }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('set-cookie'), /^__Host-rubix=/);
  assert.match(res.headers.get('set-cookie'), /; Secure/);
});
test('cross-site, DNS rebinding, client auth injection and unsupported methods are rejected', async () => {
  assert.equal(
    (
      await post(
        '/api/auth/login',
        { username: 'listener', password: 'private-password' },
        {},
        { Origin: 'https://attacker.invalid' },
      )
    ).status,
    403,
  );
  assert.equal((await raw('/health', { headers: { Host: 'attacker.invalid' } })).status, 403);
  assert.equal((await fetch(base + '/health', { method: 'DELETE' })).status, 405);
  const auth = await login();
  assert.equal(
    (await fetch(base + '/api/navidrome/ping?u=another', { headers: auth })).status,
    400,
  );
  assert.equal(
    (await fetch(base + '/api/navidrome/deleteMusicFolder', { headers: auth })).status,
    400,
  );
  assert.equal(
    (await fetch(base + '/api/navidrome/getAlbumList2?size=501', { headers: auth })).status,
    400,
  );
});
test('authenticated library metadata is real upstream data with host paths removed', async () => {
  const auth = await login();
  const res = await fetch(base + '/api/navidrome/getAlbum?id=a', { headers: auth });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.album.name, 'Protocol fixture');
  assert.equal(data.album.path, undefined);
  assert.equal(data.album.song[0].path, undefined);
  const search = await fetch(base + '/api/navidrome/search3?query=Source&songCount=100', {
    headers: auth,
  });
  assert.equal((await search.json()).searchResult3.song[0].title, 'Source');
});
test('mutations require POST, exact origin and session-bound CSRF', async () => {
  const auth = await login();
  assert.equal((await fetch(base + '/api/navidrome/star?id=s', { headers: auth })).status, 405);
  assert.equal(
    (await post('/api/navidrome/star', { params: [['id', 's']] }, { cookie: auth.cookie })).status,
    403,
  );
  assert.equal((await post('/api/navidrome/star', { params: [['id', 's']] }, auth)).status, 200);
  assert.equal(
    (
      await post('/api/navidrome/star', { params: [['id', 's']] }, auth, {
        'X-Rubix-CSRF': 'wrong',
      })
    ).status,
    403,
  );
});
test('streaming preserves actual bytes, 200/206/416, ranges, MIME and length', async () => {
  const auth = await login();
  const full = await fetch(base + '/api/stream/s?quality=original', { headers: auth });
  assert.equal(full.status, 200);
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), audio);
  assert.equal(seen.at(-1).searchParams.get('format'), 'raw');
  const part = await fetch(base + '/api/stream/s?quality=192', {
    headers: { ...auth, Range: 'bytes=100-199' },
  });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 100-199/2048');
  assert.equal(part.headers.get('content-length'), '100');
  assert.deepEqual(Buffer.from(await part.arrayBuffer()), audio.subarray(100, 200));
  assert.equal(seen.at(-1).searchParams.get('maxBitRate'), '192');
  const invalid = await fetch(base + '/api/stream/s', {
    headers: { ...auth, Range: 'bytes=5000-' },
  });
  assert.equal(invalid.status, 416);
  assert.equal(invalid.headers.get('content-range'), 'bytes */2048');
  const multi = await fetch(base + '/api/stream/s', {
    headers: { ...auth, Range: 'bytes=0-1,5-9' },
  });
  assert.equal(multi.status, 416);
  const head = await fetch(base + '/api/stream/s', { method: 'HEAD', headers: auth });
  assert.equal(head.headers.get('content-length'), '2048');
  assert.equal((await head.arrayBuffer()).byteLength, 0);
});
test('delivery information reports observed stream MIME without inventing codec or bitrate', async () => {
  const auth = await login();
  const before = await fetch(base + '/api/delivery-info/s?quality=192', { headers: auth });
  assert.equal(await before.json(), null);
  const stream = await fetch(base + '/api/stream/s?quality=192', { headers: auth });
  await stream.arrayBuffer();
  const info = await (
    await fetch(base + '/api/delivery-info/s?quality=192', { headers: auth })
  ).json();
  assert.deepEqual(info, { trackId: 's', requestQuality: '192', contentType: 'audio/mpeg' });
});
test('media rejects redirects and arbitrary destinations; artwork is authenticated', async () => {
  const auth = await login();
  const r = await fetch(base + '/api/stream/redirect', { headers: auth });
  assert.equal(r.status, 502);
  assert(!/SECRET|untrusted/.test(await r.text()));
  assert.equal((await fetch(base + '/api/artwork/a?size=600', { headers: auth })).status, 200);
  assert.equal(
    (await fetch(base + '/api/stream/s?quality=http://evil', { headers: auth })).status,
    400,
  );
});
test('playback starts before a long response completes and disconnection aborts upstream', async () => {
  const auth = await login(),
    controller = new AbortController();
  const res = await fetch(base + '/api/stream/slow', { headers: auth, signal: controller.signal });
  const first = await res.body.getReader().read();
  assert(first.value.length > 0);
  controller.abort();
  for (let i = 0; i < 20 && !slowClosed; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(slowClosed, true);
});
test('logout invalidates the server session and old cookie', async () => {
  const auth = await login();
  assert.equal((await post('/api/auth/logout', {}, auth)).status, 200);
  assert.equal((await fetch(base + '/api/stream/s', { headers: auth })).status, 401);
});
test('login rate limiting bounds repeated invalid authentication', async () => {
  let last;
  for (let i = 0; i < 9; i++)
    last = await post('/api/auth/login', { username: 'attacker-test', password: 'wrong' });
  assert.equal(last.status, 429);
});
test('offline byte range responses support Safari seeking and suffix ranges', async () => {
  const blob = new Blob([audio], { type: 'audio/mpeg' });
  for (const [header, start, end] of [
    ['bytes=0-1', 0, 1],
    ['bytes=100-', 100, 2047],
    ['bytes=-50', 1998, 2047],
    ['bytes=2000-9999', 2000, 2047],
  ]) {
    const r = blobResponse(
      blob,
      new Request('https://rubix.test/offline/x', { headers: { Range: header } }),
    );
    assert.equal(r.status, 206);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), audio.subarray(start, end + 1));
  }
  for (const header of [
    'bytes=3000-',
    'bytes=3-1',
    'bytes=-0',
    'bytes=0-1,4-5',
    'bytes=99999999999999999999-',
  ])
    assert.equal(
      blobResponse(
        blob,
        new Request('https://rubix.test/offline/x', { headers: { Range: header } }),
      ).status,
      416,
    );
});
