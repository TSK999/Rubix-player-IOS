import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import {
  records,
  stored,
  writeDownload,
  removeDownload,
  putBackground,
  removeBackground,
} from './storage';
it('persists exact audio bytes atomically and isolates download metadata by account', async () => {
  const blob = new Blob([new Uint8Array([1, 4, 9, 16, 25])], { type: 'audio/mpeg' });
  const item = {
    key: 'a:track:original',
    namespace: 'a',
    track: { id: 'track', title: 'Actual bytes' },
    quality: 'original',
    bytes: 5,
    mime: 'audio/mpeg',
    savedAt: 1,
  };
  await writeDownload(item, blob);
  expect(await records('tracks', 'a')).toEqual([item]);
  expect(await records('tracks', 'b')).toEqual([]);
  const read = await stored<Blob>('audio', item.key);
  expect(new Uint8Array(await read!.arrayBuffer())).toEqual(
    new Uint8Array(await blob.arrayBuffer()),
  );
  await removeDownload(item.key);
  expect(await records('tracks', 'a')).toEqual([]);
  expect(await stored('audio', item.key)).toBeUndefined();
});
it('keeps original animated image bytes plus a still preview in device storage', async () => {
  const blob = new Blob(['GIF89a-original-animation'], { type: 'image/gif' }),
    poster = new Blob(['PNG-preview'], { type: 'image/png' });
  await putBackground({
    key: 'bg',
    namespace: 'a',
    name: 'cover.gif',
    animated: true,
    blob,
    poster,
  });
  const saved = await stored<{ blob: Blob; poster: Blob }>('backgrounds', 'bg');
  expect(await saved!.blob.text()).toBe(await blob.text());
  expect(await saved!.poster.text()).toBe('PNG-preview');
  expect(await records('backgrounds', 'b')).toEqual([]);
  await removeBackground('bg');
  expect(await stored('backgrounds', 'bg')).toBeUndefined();
});
