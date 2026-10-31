// Shared by the service worker and Node protocol tests. No authentication data.
export function parseRange(header, size) {
  if (!header) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  let end = match[1] && match[2] ? Number(match[2]) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start >= size ||
    start > end ||
    (!match[1] && Number(match[2]) <= 0)
  )
    return null;
  return { start, end: Math.min(end, size - 1), partial: true };
}
export function blobResponse(blob, request) {
  const range = parseRange(request.headers.get('range'), blob.size);
  const headers = {
    'Content-Type': blob.type || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (!range)
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${blob.size}` },
    });
  headers['Content-Length'] = String(Math.max(0, range.end - range.start + 1));
  if (range.partial) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${blob.size}`;
  return new Response(
    request.method === 'HEAD' ? null : blob.slice(range.start, range.end + 1, blob.type),
    { status: range.partial ? 206 : 200, headers },
  );
}
