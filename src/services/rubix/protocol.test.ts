import { describe, it, expect, vi } from 'vitest';
import {
  makeCommand,
  validateCommand,
  CommandLedger,
  safeTrack,
  validState,
  interpolatePosition,
  type ConnectState,
} from './protocol';
import { defaultAudioPreferences } from '../../types/audio';
const source = '11111111-1111-4111-8111-111111111111',
  target = '22222222-2222-4222-8222-222222222222';
export const stateFixture = (): ConnectState => ({
  version: 1,
  deviceId: source,
  serverId: '33333333-3333-4333-8333-333333333333',
  playbackSessionId: '44444444-4444-4444-8444-444444444444',
  epoch: '55555555-5555-4555-8555-555555555555',
  revision: 4,
  timestamp: Date.now(),
  track: { id: '1', title: '曲' },
  queue: [{ id: '1', title: '曲' }],
  index: 0,
  position: 30,
  duration: 100,
  status: 'playing',
  volume: 0.5,
  shuffle: false,
  repeat: 'off',
  audio: {
    speed: 1,
    preservePitch: false,
    eqEnabled: false,
    gains: Array(10).fill(0),
    preamp: 0,
    preset: 'flat',
    reverbEnabled: false,
    reverbMix: 25,
    reverbPreset: 'room',
  },
  listenedSeconds: 20,
  scrobbleStatus: 'pending',
});
describe('Connect security and command delivery', () => {
  it('rejects expired, future, wrong-target and non-finite commands', () => {
    const command = makeCommand(source, target, 'seek', { position: 30 }, null);
    expect(validateCommand(command, target)).toEqual(command);
    for (const bad of [
      { ...command, expiresAt: Date.now() - 1 },
      { ...command, createdAt: Date.now() + 10000 },
      { ...command, targetDeviceId: source },
      { ...command, payload: { position: Infinity } },
    ])
      expect(() => validateCommand(bad, target)).toThrow();
  });
  it('rejects credential-bearing and unknown payload fields', () => {
    const command = makeCommand(
      source,
      target,
      'queue',
      { tracks: [{ id: '1', title: 'Good' }], index: 0, serverId: stateFixture().serverId },
      null,
    );
    for (const track of [
      { id: '1', title: 'Track', path: 'C:/Music/file.mp3' },
      { id: '1', title: 'Track', streamUrl: 'https://private/?t=secret' },
      { id: 'https://server/stream?token=secret', title: 'Track' },
    ])
      expect(() =>
        validateCommand({ ...command, payload: { ...command.payload, tracks: [track] } }, target),
      ).toThrow();
    expect(
      safeTrack({
        id: '1',
        title: 'Æ音楽',
        path: 'C:/Music',
        coverArt: 'https://private/cover?token=secret',
      }),
    ).toEqual({ id: '1', title: 'Æ音楽' });
  });
  it('applies duplicate commands once even when delivery overlaps', async () => {
    const command = makeCommand(source, target, 'play', {}, null),
      ledger = new CommandLedger(),
      apply = vi.fn(async () => ({
        version: 1 as const,
        commandId: command.id,
        sourceDeviceId: target,
        targetDeviceId: source,
        ok: true,
        revision: 1,
      }));
    const results = await Promise.all([ledger.run(command, apply), ledger.run(command, apply)]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(results[0]).toBe(results[1]);
  });
  it('validates bounded states and interpolates without broadcasting animation frames', () => {
    const state = stateFixture();
    expect(validState(state)).toBe(true);
    expect(validState({ ...state, queue: Array(2001).fill(state.track) })).toBe(false);
    expect(validState({ ...state, audio: defaultAudioPreferences() })).toBe(false);
    expect(interpolatePosition(state, state.timestamp + 2000)).toBe(32);
    expect(interpolatePosition({ ...state, status: 'paused' }, state.timestamp + 2000)).toBe(30);
  });
});
