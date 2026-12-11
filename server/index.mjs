import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile, stat, realpath } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, extname, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { HttpError, validateCall, mutations, requestUrl, jsonCall } from './navidrome.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};
const hash = (x) => createHash('sha256').update(x).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
function equal(a, b) {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};
async function body(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new HttpError(415, 'Use application/json.');
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new HttpError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  } catch {
    throw new HttpError(400, 'Invalid JSON request.');
  }
}
export function configuration(env = process.env) {
  const upstream = new URL(env.RUBIX_NAVIDROME_URL || 'http://127.0.0.1:4533/');
  if (
    !['http:', 'https:'].includes(upstream.protocol) ||
    upstream.username ||
    upstream.password ||
    upstream.search ||
    upstream.hash
  )
    throw Error('Invalid RUBIX_NAVIDROME_URL.');
  upstream.pathname = upstream.pathname.replace(/\/?$/, '/');
  const origins = new Set(['http://127.0.0.1:3000', 'http://localhost:3000']);
  if (env.RUBIX_PUBLIC_ORIGIN) {
    const publicUrl = new URL(env.RUBIX_PUBLIC_ORIGIN);
    if (
      publicUrl.protocol !== 'https:' ||
      !publicUrl.hostname.endsWith('.ts.net') ||
      publicUrl.port !== '8443' ||
      publicUrl.username ||
      publicUrl.password ||
      publicUrl.pathname !== '/' ||
      publicUrl.search ||
      publicUrl.hash
    )
      throw Error(
        'RUBIX_PUBLIC_ORIGIN must be the exact https://<machine>.<tailnet>.ts.net:8443 origin.',
      );
    origins.add(publicUrl.origin);
  }
  return { upstream: upstream.href, origins, dist: resolve(here, '../dist-web') };
}
export function createRubixServer(options = {}) {
  const config = { ...configuration(), ...options };
  const sessions = new Map(),
    attempts = new Map();
  const started = Date.now();
  let draining = false;
  const ttl = 7 * 24 * 3600_000,
    idle = 24 * 3600_000;
  function trim() {
    const now = Date.now();
    for (const [key, s] of sessions)
      if (now - s.created > ttl || now - s.seen > idle) sessions.delete(key);
    for (const [key, x] of attempts) if (x.until < now) attempts.delete(key);
  }
  const cleanup = setInterval(trim, 60_000).unref();
  function rate(key, limit) {
    const now = Date.now(),
      x = attempts.get(key);
    if (x?.until > now && x.count >= limit)
      throw new HttpError(429, 'Too many sign-in attempts. Try again in 15 minutes.');
    attempts.set(key, {
      count: x?.until > now ? x.count + 1 : 1,
      until: x?.until > now ? x.until : now + 900_000,
    });
    if (attempts.size > 5000) {
      const oldest = attempts.keys().next().value;
      attempts.delete(oldest);
    }
  }
  function session(req, secure) {
    const name = secure ? '__Host-rubix' : 'rubix_local';
    const values = (req.headers.cookie || '')
      .split(';')
      .map((x) => x.trim())
      .filter((x) => x.startsWith(name + '='));
    if (values.length !== 1) return null;
    const token = values[0].slice(name.length + 1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const s = sessions.get(hash(token));
    if (!s || Date.now() - s.created > ttl || Date.now() - s.seen > idle) {
      sessions.delete(hash(token));
      return null;
    }
    s.seen = Date.now();
    return { ...s, key: hash(token) };
  }
  async function handle(req, res) {
    const controller = new AbortController();
    req.on('aborted', () => controller.abort());
    res.on('close', () => {
      if (!res.writableFinished) controller.abort();
    });
    // A reverse proxy is allowed only because the listener is loopback-only.
    // Exact configured origin + Host protect against DNS rebinding and forwarded-host injection.
    const host = req.headers.host;
    const forwarded = req.headers['x-forwarded-host'];
    const protocol = req.headers['x-forwarded-proto'];
    let origin;
    if (typeof host === 'string' && config.origins.has(`https://${host}`))
      origin = `https://${host}`;
    else if (typeof host === 'string' && config.origins.has(`http://${host}`))
      origin = `http://${host}`;
    else if (
      ['127.0.0.1:3000', 'localhost:3000'].includes(host) &&
      typeof forwarded === 'string' &&
      protocol === 'https' &&
      config.origins.has(`https://${forwarded}`)
    )
      origin = `https://${forwarded}`;
    if (!origin)
      throw new HttpError(403, 'Unrecognized host. Configure the exact private Tailscale origin.');
    const secure = origin.startsWith('https:');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' https://ogkuwbdziljwbgspwoqp.supabase.co wss://ogkuwbdziljwbgspwoqp.supabase.co; object-src 'none'; frame-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    res.setHeader('Cache-Control', 'no-store');
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=86400');
    const authNavigation = req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document' && /^\/(?:auth\/callback|reset-password)(?:\?|$)/.test(req.url);
    if (req.headers['sec-fetch-site'] === 'cross-site' && !authNavigation)
      throw new HttpError(403, 'Cross-site requests are blocked.');
    let url;
    try {
      url = new URL(req.url, origin);
    } catch {
      throw new HttpError(400, 'Invalid request URL.');
    }
    if (url.origin !== origin || req.url.startsWith('//') || /%2f|%5c|\\|%00/i.test(req.url))
      throw new HttpError(400, 'Invalid request path.');
    if (!['GET', 'HEAD', 'POST'].includes(req.method))
      throw new HttpError(405, 'Method not allowed.');
    if (
      req.method === 'POST' &&
      (req.headers.origin !== origin || req.headers['x-rubix-client'] !== '1')
    )
      throw new HttpError(403, 'Same-origin request required.');
    if (url.pathname === '/health') {
      if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
      return json(res, 200, {
        status: draining ? 'stopping' : 'ok',
        service: 'Rubix Player',
        version: '0.3.0',
        uptimeSeconds: Math.floor((Date.now() - started) / 1000),
      });
    }
    if (url.pathname === '/api/auth/login' && req.method === 'POST') {
      rate('all', 50);
      const data = await body(req);
      if (
        typeof data.username !== 'string' ||
        !data.username.trim() ||
        data.username.length > 256 ||
        typeof data.password !== 'string' ||
        !data.password ||
        data.password.length > 2048 ||
        Object.keys(data).some((k) => !['username', 'password'].includes(k))
      )
        throw new HttpError(400, 'Enter a username and password.');
      const username = data.username.trim();
      rate(hash(username.toLowerCase()), 8);
      const credentials = { username, password: data.password };
      await jsonCall(config.upstream, credentials, 'ping', [], controller.signal);
      const token = secret(),
        csrf = secret(),
        now = Date.now();
      const previous = session(req, secure);
      if (previous) sessions.delete(previous.key);
      trim();
      if (sessions.size >= 200) throw new HttpError(503, 'Too many sessions. Try again later.');
      sessions.set(hash(token), {
        ...credentials,
        csrf,
        created: now,
        seen: now,
        delivery: new Map(),
      });
      res.setHeader(
        'Set-Cookie',
        `${secure ? '__Host-rubix' : 'rubix_local'}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800${secure ? '; Secure' : ''}`,
      );
      return json(res, 200, {
        authenticated: true,
        username,
        namespace: hash(config.upstream + '\n' + username),
        csrf,
      });
    }
    const s = session(req, secure);
    if (url.pathname === '/api/auth/session' && req.method === 'GET')
      return json(
        res,
        200,
        s
          ? {
              authenticated: true,
              username: s.username,
              namespace: hash(config.upstream + '\n' + s.username),
              csrf: s.csrf,
            }
          : { authenticated: false },
      );
    if (url.pathname.startsWith('/api/')) {
      if (!s) throw new HttpError(401, 'Sign in to Navidrome.');
      if (req.method === 'POST' && !equal(req.headers['x-rubix-csrf'], s.csrf))
        throw new HttpError(403, 'Session verification failed. Reload and try again.');
      if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
        sessions.delete(s.key);
        res.setHeader(
          'Set-Cookie',
          `${secure ? '__Host-rubix' : 'rubix_local'}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure ? '; Secure' : ''}`,
        );
        return json(res, 200, { ok: true });
      }
      const endpoint = url.pathname.match(/^\/api\/navidrome\/([A-Za-z0-9]+)$/)?.[1];
      if (endpoint) {
        const params =
          req.method === 'POST' ? (await body(req)).params : [...url.searchParams.entries()];
        validateCall(endpoint, params);
        if (mutations.has(endpoint) && req.method !== 'POST')
          throw new HttpError(405, 'Use a protected POST for this operation.');
        if (!mutations.has(endpoint) && req.method !== 'GET')
          throw new HttpError(405, 'Use GET for library requests.');
        return json(
          res,
          200,
          await jsonCall(config.upstream, s, endpoint, params, controller.signal),
        );
      }
      const deliveryId = url.pathname.match(/^\/api\/delivery-info\/([^/]+)$/)?.[1];
      if (deliveryId && req.method === 'GET')
        return json(
          res,
          200,
          s.delivery.get(
            decodeURIComponent(deliveryId) + '|' + (url.searchParams.get('quality') || 'original'),
          ) ?? null,
        );
      const media = url.pathname.match(/^\/api\/(stream|download|artwork|cover)\/([^/]+)$/);
      if (media && ['GET', 'HEAD'].includes(req.method)) {
        let id;
        try {
          id = decodeURIComponent(media[2]);
        } catch {
          throw new HttpError(400, 'Invalid item.');
        }
        if (!id || id.length > 256 || /[\u0000-\u001f\\/]/.test(id))
          throw new HttpError(400, 'Invalid item.');
        const artwork = ['cover', 'artwork'].includes(media[1]);
        const quality = url.searchParams.get('quality') || 'original';
        if (!['original', '320', '192', '128'].includes(quality))
          throw new HttpError(400, 'Invalid stream quality.');
        const size = Number(url.searchParams.get('size') || 600);
        if (artwork && (!Number.isInteger(size) || size < 32 || size > 1600))
          throw new HttpError(400, 'Invalid artwork size.');
        const params = [
          ['id', id],
          ...(artwork
            ? [['size', String(size)]]
            : quality === 'original'
              ? [['format', 'raw']]
              : [
                  ['format', 'mp3'],
                  ['maxBitRate', quality],
                ]),
        ];
        const range = req.headers.range;
        if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range))
          throw new HttpError(416, 'Use a single valid byte range.');
        const upstream = await fetch(
          requestUrl(config.upstream, s, artwork ? 'getCoverArt' : 'stream', params),
          {
            method: req.method,
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'Accept-Encoding': 'identity',
              ...(range ? { Range: range } : {}),
              ...(typeof req.headers['if-range'] === 'string' &&
              req.headers['if-range'].length <= 256
                ? { 'If-Range': req.headers['if-range'] }
                : {}),
            },
          },
        );
        if (![200, 206, 416].includes(upstream.status)) {
          await upstream.body?.cancel();
          throw new HttpError(502, 'Media unavailable. Check Navidrome and the requested format.');
        }
        const contentType = upstream.headers.get('content-type') || '';
        if (
          upstream.headers.get('content-encoding') &&
          upstream.headers.get('content-encoding') !== 'identity'
        ) {
          await upstream.body?.cancel();
          throw new HttpError(
            502,
            'Navidrome returned compressed media. Disable compression for streams to preserve byte seeking.',
          );
        }
        if (
          upstream.status !== 416 &&
          (artwork
            ? !/^image\/(jpeg|png|gif|webp|avif)(;|$)/i.test(contentType)
            : !/^audio\/|^application\/octet-stream/i.test(contentType))
        ) {
          await upstream.body?.cancel();
          throw new HttpError(502, 'Unexpected media response.');
        }
        for (const header of [
          'content-range',
          'accept-ranges',
          'content-length',
          'content-type',
          'etag',
          'last-modified',
        ]) {
          const value = upstream.headers.get(header);
          if (value) res.setHeader(header, value);
        }
        if (!artwork && upstream.status !== 416) {
          if (s.delivery.size >= 32) s.delivery.delete(s.delivery.keys().next().value);
          s.delivery.set(id + '|' + quality, { trackId: id, requestQuality: quality, contentType });
        }
        res.writeHead(upstream.status);
        if (req.method === 'HEAD' || !upstream.body) {
          res.end();
          return;
        }
        // Backpressure and disconnect cancellation, no whole-track buffering.
        await pipeline(Readable.fromWeb(upstream.body), res, { signal: controller.signal });
        return;
      }
      throw new HttpError(404, 'API endpoint not found.');
    }
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Method not allowed.');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, 'Invalid path.');
    }
    if (pathname.split('/').some((x) => x.startsWith('.')) || pathname.includes('\\'))
      throw new HttpError(404, 'File not found.');
    const root = await realpath(config.dist).catch(() => {
      throw new HttpError(503, 'Build the mobile application first: npm run web:build.');
    });
    let file = resolve(root, '.' + pathname);
    if (!file.startsWith(root + sep)) file = resolve(root, 'index.html');
    let info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      if (extname(pathname)) throw new HttpError(404, 'File not found.');
      file = resolve(root, 'index.html');
      info = await stat(file);
    }
    const canonical = await realpath(file);
    if (!canonical.startsWith(root + sep)) throw new HttpError(403, 'File not allowed.');
    res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.setHeader('Content-Length', info.size);
    res.setHeader(
      'Cache-Control',
      pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    );
    if (pathname === '/sw.js') res.setHeader('Service-Worker-Allowed', '/');
    res.writeHead(200);
    if (req.method === 'HEAD') res.end();
    else await pipeline(createReadStream(canonical), res, { signal: controller.signal });
  }
  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      json(res, error instanceof HttpError ? error.status : 502, {
        error:
          error instanceof HttpError
            ? error.message
            : 'Request failed. Check Navidrome and try again.',
      });
      // Deliberately do not log request URLs, headers, payloads or upstream errors.
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5000;
  server.maxHeadersCount = 60;
  server.on('close', () => {
    clearInterval(cleanup);
    sessions.clear();
  });
  return {
    server,
    async close() {
      draining = true;
      server.closeIdleConnections();
      await new Promise((r) => server.close(r));
    },
    sessionCount: () => sessions.size,
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let app;
  try {
    app = createRubixServer();
  } catch {
    console.error(
      'Invalid Rubix configuration. Check RUBIX_PUBLIC_ORIGIN and RUBIX_NAVIDROME_URL.',
    );
    process.exit(1);
  }
  app.server.on('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? 'Rubix port 3000 is already in use. No second instance was started.'
        : 'Rubix server could not start.',
    );
    process.exitCode = 1;
  });
  app.server.listen(3000, '127.0.0.1', () =>
    console.log('Rubix Player listening on http://127.0.0.1:3000'),
  );
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    const timeout = setTimeout(() => {
      app.server.closeAllConnections();
      process.exit(0);
    }, 5000).unref();
    void app.close().then(() => {
      clearTimeout(timeout);
      process.exit(0);
    });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(signal, shutdown);
  process.on('message', (message) => {
    if (message?.type === 'rubix-shutdown') shutdown();
  });
}
