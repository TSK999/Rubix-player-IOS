import { beforeEach, it, expect, vi } from 'vitest';
const h = vi.hoisted(() => ({
  state: { target: null as string | null, states: {} as Record<string, unknown> },
  local: { playTracks: vi.fn(), toggle: vi.fn(), pause: vi.fn() },
  remote: vi.fn(async () => {}),
}));
vi.mock('../../services/playback/engine', () => ({ player: h.local }));
vi.mock('./connect', () => ({ useConnect: { getState: () => h.state }, sendRemote: h.remote }));
import { player } from './transport';
beforeEach(() => {
  h.state.target = null;
  h.state.states = {};
  vi.clearAllMocks();
});
it('keeps existing local transport when this device is selected', () => {
  player.playTracks([{ id: '1', title: 'Track' }]);
  expect(h.local.playTracks).toHaveBeenCalledOnce();
  expect(h.remote).not.toHaveBeenCalled();
});
it('routes remote play and pause without starting controller audio', async () => {
  h.state.target = 'remote';
  h.state.states.remote = {
    serverId: 'server',
    status: 'playing',
    shuffle: false,
    repeat: 'off',
    queue: [],
  };
  player.toggle();
  expect(h.remote).toHaveBeenCalledWith('pause');
  expect(h.local.toggle).not.toHaveBeenCalled();
  player.playTracks([{ id: '1', title: 'Track', path: 'C:/Private/file.mp3' }]);
  await Promise.resolve();
  expect(h.remote).toHaveBeenCalledWith('queue', {
    tracks: [{ id: '1', title: 'Track' }],
    index: 0,
    serverId: 'server',
  });
  expect(h.remote).toHaveBeenCalledWith('play');
  expect(h.local.playTracks).not.toHaveBeenCalled();
});
