// Explicit browser-test harness only. Never launched by production/startup commands.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRubixServer } from './index.mjs';
import { parseRange } from '../public/offline-range.js';
const mp3 = await readFile(new URL('../e2e/fixtures/tone.mp3', import.meta.url));
const cover = await readFile(new URL('../src-tauri/icons/128x128.png', import.meta.url));
const song = {
  id: 'test-song',
  title: 'Test tone',
  artist: 'Protocol test',
  album: 'Test album',
  coverArt: 'test-art',
  duration: 12,
  suffix: 'mp3',
};
export const fixture = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const valid =
    url.searchParams.get('u') === 'test-listener' &&
    url.searchParams.get('t') ===
      createHash('md5')
        .update('test-password' + url.searchParams.get('s'))
        .digest('hex');
  if (!valid) {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ 'subsonic-response': { status: 'failed', error: { code: 40 } } }));
    return;
  }
  if (url.pathname.endsWith('/stream.view')) {
    const r = parseRange(req.headers.range, mp3.length);
    if (!r) {
      res.writeHead(416, { 'Content-Range': `bytes */${mp3.length}` });
      res.end();
      return;
    }
    const bytes = mp3.subarray(r.start, r.end + 1);
    res.writeHead(r.partial ? 206 : 200, {
      'Content-Type': 'audio/mpeg',
      'Content-Length': bytes.length,
      'Accept-Ranges': 'bytes',
      ...(r.partial ? { 'Content-Range': `bytes ${r.start}-${r.end}/${mp3.length}` } : {}),
    });
    res.end(bytes);
    return;
  }
  if (url.pathname.endsWith('/getCoverArt.view')) {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(cover);
    return;
  }
  const album = {
    id: 'test-album',
    name: 'Test album',
    artist: 'Protocol test',
    coverArt: 'test-art',
    songCount: 1,
    song: [song],
  };
  const payload = {
    status: 'ok',
    albumList2: { album: [album] },
    album,
    searchResult3: {
      song: [song],
      album: [album],
      artist: [{ id: 'test-artist', name: 'Protocol test' }],
    },
    artists: { index: [{ artist: [{ id: 'test-artist', name: 'Protocol test' }] }] },
    artist: { id: 'test-artist', name: 'Protocol test', album: [album] },
    starred2: { song: [], album: [], artist: [] },
    playlists: { playlist: [] },
    song,
  };
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ 'subsonic-response': payload }));
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await new Promise((r) => fixture.listen(0, '127.0.0.1', r));
  const app = createRubixServer({ upstream: `http://127.0.0.1:${fixture.address().port}/` });
  app.server.listen(3000, '127.0.0.1');
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, () => {
      fixture.close();
      app.server.closeAllConnections();
      void app.close().then(() => process.exit(0));
    });
}
