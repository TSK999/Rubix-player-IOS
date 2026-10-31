// @vitest-environment jsdom
import { beforeAll, expect, it, vi } from 'vitest';
import { webDefaults } from './preferences';
import { useApp } from '../../stores/app';
import { usePlayback } from '../../stores/playback';
class AudioElement extends EventTarget {
  static elements: AudioElement[] = [];
  src = '';
  preload = '';
  volume = 1;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = true;
  currentTime = 0;
  duration = 12;
  paused = true;
  ended = false;
  error = null;
  constructor() {
    super();
    AudioElement.elements.push(this);
  }
  play() {
    this.paused = false;
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  load() {}
  removeAttribute() {
    this.src = '';
  }
  getAttribute() {
    return this.src || null;
  }
}
let player: (typeof import('../../services/playback/engine'))['player'];
beforeAll(async () => {
  vi.stubEnv('VITE_PLATFORM', 'web');
  vi.stubGlobal('Audio', AudioElement);
  vi.stubGlobal('MediaError', { MEDIA_ERR_SRC_NOT_SUPPORTED: 4 });
  player = (await import('../../services/playback/engine')).player;
  useApp.setState({
    snapshot: {
      connected: true,
      server: { url: 'Rubix Web', username: 'listener' },
      preferences: webDefaults(),
      mediaBaseUrl: '/api',
      version: '0.3.0',
      restoreError: null,
    },
  });
  player.initialize(0.75);
});
it('uses one persistent iOS element through navigation, seeks and track changes', () => {
  player.playTracks([
    { id: 'mp3', title: 'MP3' },
    { id: 'flac', title: 'FLAC' },
  ]);
  const element = AudioElement.elements[0];
  expect(AudioElement.elements).toHaveLength(1);
  expect(element.src).toBe('/api/stream/mp3?quality=original');
  useApp.getState().navigate({ page: 'search' });
  expect(element.paused).toBe(false);
  player.seek(3);
  expect(element.currentTime).toBe(3);
  player.next();
  expect(AudioElement.elements).toHaveLength(1);
  expect(element.src).toBe('/api/stream/flac?quality=original');
  expect(element.paused).toBe(false);
});
it('keeps actual speed and preserve-pitch flags while bypassing effects independently', () => {
  useApp.getState().previewAudio({ speed: 0.8, preservePitch: false, reverbEnabled: true });
  const element = AudioElement.elements[0];
  expect(element.playbackRate).toBe(0.8);
  expect(element.preservesPitch).toBe(false);
  useApp.getState().previewAudio({ eqEnabled: false, reverbEnabled: false, preservePitch: true });
  expect(element.playbackRate).toBe(0.8);
  expect(element.preservesPitch).toBe(true);
  player.pause();
  expect(usePlayback.getState().status).toBe('paused');
  player.resume();
  expect(element.paused).toBe(false);
});
it('clears queued tracks while preserving the playing element and current track', () => {
  player.playTracks(
    [
      { id: 'first', title: 'First' },
      { id: 'current', title: 'Current' },
      { id: 'next', title: 'Next' },
    ],
    1,
  );
  const element = AudioElement.elements[0],
    src = element.src;
  player.clearExceptCurrent();
  expect(usePlayback.getState().queue).toHaveLength(1);
  expect(usePlayback.getState().queue[0].track.id).toBe('current');
  expect(usePlayback.getState().index).toBe(0);
  expect(element.src).toBe(src);
  expect(element.paused).toBe(false);
});
