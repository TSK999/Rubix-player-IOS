// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { it, expect } from 'vitest';
import { ListeningClock } from './listening';
import { eventUUID, storeListen, localListens, markListenSynced } from './outbox';
import { calculateStatistics } from './statistics';
import type { ListenRow } from './database.types';
const row = (patch: Partial<ListenRow> = {}): ListenRow => ({
  user_id: 'a',
  event_id: 'event1',
  playback_session_id: 'session1',
  server_id: 'server1',
  device_id: 'device1',
  track_id: '1',
  title: 'Test',
  artist: 'Artist',
  album: 'Album',
  started_at: '2026-12-11T12:00:00Z',
  listened_seconds: 20,
  duration_seconds: 100,
  completed: false,
  scrobble_status: 'pending',
  updated_at: '2026-12-11T12:00:20Z',
  ...patch,
});
it('counts actual advancing playback and excludes pauses, buffering, seeks and suspension', () => {
  const clock = new ListeningClock();
  expect(clock.sample(0, 0, 'playing')).toBe(0);
  expect(clock.sample(500, 0.5, 'playing')).toBe(0.5);
  expect(clock.sample(1000, 30, 'playing')).toBe(0);
  expect(clock.sample(1500, 30, 'paused')).toBe(0);
  expect(clock.sample(2000, 30, 'loading')).toBe(0);
  expect(clock.sample(2500, 30, 'playing')).toBe(0);
  expect(clock.sample(10000, 37, 'playing')).toBe(0);
  expect(clock.sample(10500, 37.75, 'playing', 1.5)).toBe(0.5);
});
it('deduplicates history and counts one playback session across a handoff while isolating server track IDs', () => {
  const stats = calculateStatistics([
    row(),
    row({ listened_seconds: 10 }),
    row({ event_id: 'event2', device_id: 'device2', listened_seconds: 15 }),
    row({
      event_id: 'event3',
      server_id: 'server2',
      playback_session_id: 'session2',
      listened_seconds: 30,
    }),
  ]);
  expect(stats.seconds).toBe(65);
  expect(stats.plays).toBe(2);
  expect(stats.songs).toHaveLength(2);
  expect(stats.songs[0].plays.size).toBe(1);
});
it('keeps offline outbox events durable, monotonic and account-isolated across retries', async () => {
  await storeListen(row());
  await storeListen(row({ listened_seconds: 30 }));
  await storeListen(row({ user_id: 'b', listened_seconds: 80 }));
  expect((await localListens('a'))[0].event.listened_seconds).toBe(30);
  expect((await localListens('b'))[0].event.listened_seconds).toBe(80);
  await markListenSynced('a', 'event1', 20);
  expect((await localListens('a'))[0].pending).toBe(true);
  await markListenSynced('a', 'event1', 30);
  expect((await localListens('a'))[0].pending).toBe(false);
});
it('creates stable event IDs independent of minute boundaries and separate IDs for handoff segments', async () => {
  // Use Node WebCrypto; jsdom does not expose SubtleCrypto.
  const { webcrypto } = await import('node:crypto');
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
  expect(await eventUUID('a', 'session', 'device1')).toBe(
    await eventUUID('a', 'session', 'device1'),
  );
  expect(await eventUUID('a', 'session', 'device1')).not.toBe(
    await eventUUID('a', 'session', 'device2'),
  );
  expect(await eventUUID('a', 'repeat-session', 'device1')).not.toBe(
    await eventUUID('a', 'session', 'device1'),
  );
});

it('normalizes UUID case when a handoff combines native and PostgreSQL event metadata', () => {
  const id = 'abcdefab-1111-4111-8111-111111111111';
  const stats = calculateStatistics([
    row({ playback_session_id: id, event_id: 'case1' }),
    row({ playback_session_id: id.toUpperCase(), event_id: 'case2', device_id: 'device2' }),
  ]);
  expect(stats.plays).toBe(1);
  expect(stats.songs[0].plays.size).toBe(1);
  expect(stats.seconds).toBe(40);
});
