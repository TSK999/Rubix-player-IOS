// @vitest-environment jsdom
import { defaultExperience } from '../../types/experience';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApp } from '../../stores/app';
import { currentTrack, usePlayback } from '../../stores/playback';
import type { Track } from '../../types/music';
import { defaultAudioPreferences } from '../../types/audio';

/** Media events are controllable here; actual codec decoding belongs to the browser E2E suite. */
class TestAudio extends EventTarget {
  static instances: TestAudio[] = [];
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
  error: { code: number } | null = null;
  loads = 0;
  constructor() {
    super();
    TestAudio.instances.push(this);
  }
  async play() {
    this.paused = false;
    this.ended = false;
    this.dispatchEvent(new Event('playing'));
  }
  pause() {
    this.paused = true;
    this.dispatchEvent(new Event('pause'));
  }
  load() {
    ++this.loads;
    if (this.src) this.dispatchEvent(new Event('durationchange'));
  }
  removeAttribute(name: string) {
    if (name === 'src') this.src = '';
  }
  getAttribute(name: string) {
    return name === 'src' ? this.src || null : null;
  }
}
let player: (typeof import('./engine'))['player'];
const tracks: Track[] = [
  { id: 'flac', title: 'FLAC', suffix: 'flac', duration: 12 },
  { id: 'mp3', title: 'MP3', suffix: 'mp3', duration: 12 },
];
const active = () => TestAudio.instances.find((audio) => !audio.paused)!;

beforeAll(async () => {
  vi.stubGlobal('Audio', TestAudio);
  vi.stubGlobal('MediaError', { MEDIA_ERR_SRC_NOT_SUPPORTED: 4 });
  player = (await import('./engine')).player;
});
beforeEach(() => {
  player.clear();
  useApp.setState({
    snapshot: {
      connected: true,
      server: { url: 'http://localhost:4533/', username: 'listener' },
      preferences: {
        audio: defaultAudioPreferences(),
        experience: defaultExperience(),
        volume: 0.5,
        streamQuality: 'original',
        compact: false,
        interfaceScale: 1,
        minimizeToTray: false,
        sidebarCollapsed: false,
        preloadNext: true,
      },
      mediaBaseUrl: 'http://127.0.0.1:12345/opaque-capability',
      version: '0.3.0',
      restoreError: null,
    },
  });
  usePlayback.setState({ shuffle: false, repeat: 'off', recent: [] });
  player.initialize(0.5);
});

describe('audio engine lifecycle', () => {
  it('changes speed live and preserves speed/pitch behavior across seeks, pause, resume and track swaps', () => {
    player.playTracks(tracks);
    const audio = active(),
      loads = audio.loads;
    useApp.getState().previewAudio({ speed: 0.8, preservePitch: false });
    expect(audio.playbackRate).toBe(0.8);
    expect(audio.preservesPitch).toBe(false);
    expect(audio.loads).toBe(loads);
    player.seek(4);
    player.pause();
    player.resume();
    expect(active()).toBe(audio);
    expect(audio.playbackRate).toBe(0.8);
    player.next();
    expect(active().playbackRate).toBe(0.8);
    expect(active().preservesPitch).toBe(false);
    useApp.getState().previewAudio({ speed: 1.25, preservePitch: true });
    expect(active().preservesPitch).toBe(true);
    expect(active().playbackRate).toBe(1.25);
  });
  it('loads original streams through the local bridge and keeps audio alive during navigation', () => {
    player.playTracks(tracks);
    const audio = active();
    expect(audio.src).toBe('http://127.0.0.1:12345/opaque-capability/stream/flac?quality=original');
    expect(usePlayback.getState().status).toBe('playing');
    useApp.getState().navigate({ page: 'artists' });
    expect(active()).toBe(audio);
    expect(audio.paused).toBe(false);
    player.seek(6);
    expect(audio.currentTime).toBe(6);
    player.setVolume(0.2);
    expect(audio.volume).toBe(0.2);
    player.toggle();
    expect(usePlayback.getState().status).toBe('paused');
  });
  it('stop preserves the queue and resumes through the same source', () => {
    player.playTracks(tracks);
    const audio = active(),
      loads = audio.loads;
    player.stop();
    expect(usePlayback.getState().status).toBe('stopped');
    expect(usePlayback.getState().queue).toHaveLength(2);
    expect(audio.currentTime).toBe(0);
    player.resume();
    expect(active()).toBe(audio);
    expect(audio.loads).toBe(loads);
  });
  it('preloads the next entry and reuses its media element on advance', () => {
    player.playTracks(tracks);
    const prepared = TestAudio.instances.find(
      (audio) => audio.paused && audio.src.includes('/mp3?'),
    )!;
    const loads = prepared.loads;
    player.next();
    expect(active()).toBe(prepared);
    expect(prepared.loads).toBe(loads);
    expect(currentTrack(usePlayback.getState())?.id).toBe('mp3');
  });
  it('ignores standby decoding errors and reports failures from the current element', () => {
    player.playTracks(tracks);
    const standby = TestAudio.instances.find((audio) => audio.paused && audio.src)!;
    standby.error = { code: 4 };
    standby.dispatchEvent(new Event('error'));
    expect(usePlayback.getState().status).toBe('playing');
    const audio = active();
    audio.error = { code: 4 };
    audio.dispatchEvent(new Event('error'));
    expect(usePlayback.getState().status).toBe('error');
    expect(usePlayback.getState().error).toContain('MP3 streaming');
  });
  it('repeats one on end and stops at the final entry with repeat off', () => {
    player.playTracks(tracks);
    usePlayback.setState({ repeat: 'one' });
    active().dispatchEvent(new Event('ended'));
    expect(usePlayback.getState().index).toBe(0);
    expect(active().currentTime).toBe(0);
    usePlayback.setState({ repeat: 'off' });
    player.next();
    active().dispatchEvent(new Event('ended'));
    expect(usePlayback.getState().status).toBe('stopped');
    expect(TestAudio.instances.every((audio) => audio.paused)).toBe(true);
  });
  it('removing an earlier entry does not restart the current audio', () => {
    player.playTracks(tracks, 1);
    const audio = active();
    player.remove(usePlayback.getState().queue[0].key);
    expect(active()).toBe(audio);
    expect(usePlayback.getState().index).toBe(0);
    expect(currentTrack(usePlayback.getState())?.id).toBe('mp3');
  });
  it('captures the effective quality and cancels both media sources on disconnect', () => {
    const snapshot = useApp.getState().snapshot!;
    useApp.setState({
      snapshot: { ...snapshot, preferences: { ...snapshot.preferences, streamQuality: '192' } },
    });
    player.playTracks(tracks);
    expect(active().src).toContain('quality=192');
    expect(usePlayback.getState().quality).toBe('192');
    player.clear();
    expect(TestAudio.instances.every((audio) => !audio.src && audio.paused)).toBe(true);
    expect(currentTrack(usePlayback.getState())).toBeUndefined();
  });
});
