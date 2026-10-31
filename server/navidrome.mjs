import { createHash, randomBytes } from 'node:crypto';

export const operations = {
  ping: [],
  getArtists: [],
  getPlaylists: [],
  getStarred2: [],
  getAlbumList2: ['type', 'size', 'offset', 'fromYear', 'toYear', 'genre'],
  getAlbum: ['id'],
  getArtist: ['id'],
  getSong: ['id'],
  getPlaylist: ['id'],
  search3: [
    'query',
    'artistCount',
    'artistOffset',
    'albumCount',
    'albumOffset',
    'songCount',
    'songOffset',
  ],
  createPlaylist: ['name', 'playlistId', 'songId'],
  updatePlaylist: ['playlistId', 'name', 'songIdToAdd', 'songIndexToRemove'],
  star: ['id', 'albumId', 'artistId'],
  unstar: ['id', 'albumId', 'artistId'],
  scrobble: ['id', 'time', 'submission'],
};
export const mutations = new Set([
  'createPlaylist',
  'updatePlaylist',
  'star',
  'unstar',
  'scrobble',
]);
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function validateCall(endpoint, params) {
  if (!Object.hasOwn(operations, endpoint))
    throw new HttpError(400, 'Unsupported library operation.');
  if (!Array.isArray(params) || params.length > 2000)
    throw new HttpError(400, 'Invalid parameters.');
  for (const p of params) {
    if (
      !Array.isArray(p) ||
      p.length !== 2 ||
      !operations[endpoint].includes(p[0]) ||
      typeof p[1] !== 'string' ||
      p[1].length > 2048 ||
      /[\u0000-\u001f]/.test(p[1])
    )
      throw new HttpError(400, 'Invalid library parameter.');
    if (/^(size|.*Count)$/.test(p[0]) && (!/^\d+$/.test(p[1]) || Number(p[1]) > 500))
      throw new HttpError(400, 'Request at most 500 items at a time.');
    if (/^(offset|.*Offset|songIndexToRemove)$/.test(p[0]) && !/^\d{1,9}$/.test(p[1]))
      throw new HttpError(400, 'Invalid offset.');
  }
}
export function requestUrl(base, session, endpoint, params = []) {
  const url = new URL(`rest/${endpoint}.view`, base);
  const salt = randomBytes(16).toString('hex');
  const token = createHash('md5')
    .update(session.password + salt)
    .digest('hex');
  for (const [k, v] of [
    ['u', session.username],
    ['t', token],
    ['s', salt],
    ['v', '1.16.1'],
    ['c', 'RubixMobile'],
    ['f', 'json'],
    ...params,
  ])
    url.searchParams.append(k, v);
  return url;
}
export async function jsonCall(base, session, endpoint, params, signal) {
  const response = await fetch(requestUrl(base, session, endpoint, params), {
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
    headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new HttpError(
      response.status === 401 || response.status === 403 ? 401 : 502,
      'Navidrome request failed. Check its connection and account permissions.',
    );
  }
  // Bound metadata, independently of any untrusted upstream Content-Length.
  const reader = response.body.getReader();
  let length = 0;
  const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 12 * 1024 * 1024) {
      await reader.cancel();
      throw new HttpError(502, 'Library response is too large.');
    }
    chunks.push(value);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))['subsonic-response'];
  } catch {
    throw new HttpError(502, 'Navidrome returned invalid metadata.');
  }
  if (!data || data.status !== 'ok') {
    const code = data?.error?.code;
    // Never return an upstream message; it can contain private URLs or credentials.
    throw new HttpError(
      [40, 41, 42, 43, 44].includes(code) ? 401 : code === 70 ? 404 : 502,
      [40, 41, 42, 43, 44].includes(code)
        ? 'Authentication failed. Sign in again.'
        : 'Navidrome could not complete this operation.',
    );
  }
  // Local filesystem paths are not part of the mobile API.
  function sanitize(v) {
    if (!v || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map(sanitize);
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !['path', 'parent', 'absolutePath', 'error'].includes(k))
        .map(([k, x]) => [k, sanitize(x)]),
    );
  }
  return sanitize(data);
}
