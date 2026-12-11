// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
const h = vi.hoisted(() => ({
  audio: {} as Record<string, unknown>,
  listeners: new Set<() => void>(),
  notify: vi.fn(),
  updateAudio: vi.fn(),
  read: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('../../stores/app', () => ({
  useApp: {
    getState: () => ({
      snapshot: { preferences: { audio: h.audio } },
      notify: h.notify,
      updateAudio: h.updateAudio,
    }),
    subscribe: (listener: () => void) => {
      h.listeners.add(listener);
      return () => h.listeners.delete(listener);
    },
  },
}));
vi.mock('./auth', () => ({
  useRubixAccount: {
    getState: () => ({ session: { user: { id: 'account-a' } } }),
    subscribe: () => () => {},
  },
}));
vi.mock('./client', () => ({
  rubixClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: h.read }) }) }),
    rpc: h.rpc,
  }),
}));
import { startPreferenceSync } from './preferences';
let stop = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  h.listeners.clear();
  h.notify.mockReset();
  h.updateAudio.mockReset();
  h.read.mockReset().mockResolvedValue({ data: null, error: null });
  h.rpc.mockReset().mockResolvedValue({ data: 1, error: null });
  h.audio = {
    speed: 1,
    preservePitch: false,
    eqEnabled: false,
    gains: Array(10).fill(0),
    preamp: 0,
    preset: 'flat',
    reverbEnabled: false,
    reverbMix: 0,
    reverbPreset: 'room',
    customPresets: [],
  };
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});
function edit(speed: number) {
  h.audio = { ...h.audio, speed };
  h.listeners.forEach((listener) => listener());
}
it('syncs an edit made while a previous preference write is still in flight', async () => {
  let resolve!: (value: unknown) => void;
  h.rpc.mockImplementationOnce(() => new Promise((done) => (resolve = done)));
  stop = startPreferenceSync();
  await vi.advanceTimersByTimeAsync(0);
  edit(1.05);
  await vi.advanceTimersByTimeAsync(30000);
  expect(h.rpc).toHaveBeenCalledTimes(1);
  edit(1.1);
  resolve({ data: 1, error: null });
  await vi.advanceTimersByTimeAsync(30000);
  expect(h.rpc).toHaveBeenCalledTimes(2);
  expect(h.rpc.mock.calls[1][1]).toMatchObject({
    expected_revision: 1,
    value: { audio: { speed: 1.1 } },
  });
});
it('retains local audio after a cloud revision conflict and uses the new revision for the next edit', async () => {
  stop = startPreferenceSync();
  await vi.advanceTimersByTimeAsync(0);
  h.rpc.mockResolvedValueOnce({ data: null, error: { code: '40001' } });
  edit(1.1);
  await vi.advanceTimersByTimeAsync(30000);
  h.read.mockResolvedValue({
    data: { revision: 3, preferences: { audio: { ...h.audio, speed: 1.25 }, customPresets: [] } },
    error: null,
  });
  await vi.advanceTimersByTimeAsync(30000);
  expect(h.updateAudio).not.toHaveBeenCalled();
  expect(h.audio.speed).toBe(1.1);
  edit(1.2);
  await vi.advanceTimersByTimeAsync(30000);
  expect(h.rpc.mock.calls[1][1]).toMatchObject({
    expected_revision: 3,
    value: { audio: { speed: 1.2 } },
  });
});
