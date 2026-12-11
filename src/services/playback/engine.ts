import { usePlayback, currentTrack } from '../../stores/playback';
import { useApp, coverUrl } from '../../stores/app';
import { library } from '../navidrome/api';
import { entries, nextIndex, removeEntry, shuffleTail } from './queue';
import type { Track } from '../../types/music';
import { audioGraph } from './audioGraph';
import { defaultAudioPreferences } from '../../types/audio';
import { applyMediaSpeed } from './speed';
import type { AudioPreferences } from '../../types/audio';
import { useRubixAccount } from '../rubix/auth';
import { mediaAdapter } from '../../platforms/media';

/** Browser decoding is isolated here so a native WASAPI backend can replace it. */
class PlaybackEngine {
  private active: HTMLAudioElement;
  private standby: HTMLAudioElement;
  private preloadedKey: string | null = null;
  private originalKeys: string[] = [];
  private generation = 0;
  private startedKey: string | null = null;
  private submittedKey: string | null = null;
  private listened = 0;
  private lastTick = 0;
  private recoveryTimer: ReturnType<typeof setTimeout> | undefined;
  private recoveryAttempts = 0;
  private desiredPlayback = false;

  constructor() {
    this.active = new Audio();
    // iOS grants media playback per element. Keep its unlocked element across tracks.
    this.standby = import.meta.env.VITE_PLATFORM === 'web' ? this.active : new Audio();
    for (const audio of new Set([this.active, this.standby])) {
      audio.preload = 'auto';
      // Required before src is assigned: CORS-safe media can be inspected by Web Audio.
      audio.crossOrigin = 'anonymous';
      audio.addEventListener('playing', () => {
        if (audio !== this.active) return;
        this.desiredPlayback = true;
        usePlayback.setState({ status: 'playing', error: null, time: audio.currentTime });
        this.lastTick = performance.now();
        this.updateMediaSession();
        this.recordStart();
      });
      audio.addEventListener('pause', () => {
        if (audio !== this.active || audio.ended) return;
        usePlayback.setState((state) => ({ status: state.queue.length ? 'paused' : 'idle' }));
        this.updateMediaSession();
        audioGraph.pause();
      });
      audio.addEventListener('waiting', () => {
        if (audio === this.active && !audio.paused) {
          this.lastTick = performance.now();
          usePlayback.setState({ status: 'loading' });
        }
      });
      audio.addEventListener('durationchange', () => {
        if (audio === this.active && Number.isFinite(audio.duration))
          usePlayback.setState({ duration: audio.duration });
      });
      audio.addEventListener('timeupdate', () => {
        if (audio !== this.active) return;
        usePlayback.setState({ time: audio.currentTime });
        if (!audio.paused && !audio.seeking && usePlayback.getState().status === 'playing') {
          const now = performance.now();
          this.listened += Math.min((now - this.lastTick) / 1000, 2);
          this.lastTick = now;
          this.maybeScrobble();
        }
        this.updatePosition();
      });
      audio.addEventListener('ended', () => {
        if (audio === this.active) {
          usePlayback.setState({
            lastCompletedSessionId: usePlayback.getState().playbackSessionId,
          });
          this.next(true);
        }
      });
      audio.addEventListener('error', () => {
        if (audio !== this.active || !currentTrack(usePlayback.getState())) return;
        if (
          audio.error?.code === MediaError.MEDIA_ERR_NETWORK &&
          this.desiredPlayback &&
          this.recoverStream()
        )
          return;
        const message =
          audio.error?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? 'This audio format could not be decoded. Try MP3 streaming in Settings.'
            : 'Playback failed. Check the server connection and try again.';
        usePlayback.setState({ status: 'error', error: message });
        audioGraph.pause();
        this.updateMediaSession();
      });
    }
    this.setupMediaSession();
    if (typeof window !== 'undefined')
      window.addEventListener('online', () => {
        if (this.desiredPlayback && usePlayback.getState().status === 'error') this.recoverStream();
      });
  }

  private recoverStream() {
    if (this.recoveryAttempts >= 3 || !currentTrack(usePlayback.getState())) return false;
    clearTimeout(this.recoveryTimer);
    const generation = this.generation,
      position = usePlayback.getState().time;
    const delay = Math.min(8000, 1000 * 2 ** this.recoveryAttempts++);
    usePlayback.setState({ status: 'loading', error: 'Music stream interrupted. Reconnecting…' });
    this.recoveryTimer = setTimeout(() => {
      if (generation !== this.generation || !this.desiredPlayback) return;
      const audio = this.active;
      audio.addEventListener(
        'loadedmetadata',
        () => {
          if (generation !== this.generation || !this.desiredPlayback) return;
          this.seek(position);
          void this.startAudio().catch(() => {
            if (generation === this.generation && !this.recoverStream())
              usePlayback.setState({
                status: 'error',
                error:
                  'Music server unreachable. Check Wi-Fi and Tailscale, then press Play to retry.',
              });
          });
        },
        { once: true },
      );
      audio.load();
    }, delay);
    return true;
  }
  private streamUrl(track: Track) {
    const snapshot = useApp.getState().snapshot;
    if (!snapshot?.connected) throw new Error('Connect to a Navidrome server first.');
    const local = mediaAdapter.track?.(track);
    if (local) return local;
    return `${snapshot.mediaBaseUrl}/stream/${encodeURIComponent(track.id)}?quality=${snapshot.preferences.streamQuality}`;
  }

  initialize(volume: number) {
    this.setVolume(volume);
    this.applyAudioPreferences(
      useApp.getState().snapshot?.preferences.audio ?? defaultAudioPreferences(),
    );
    this.loadHistory();
  }

  speedSupported() {
    return (
      'preservesPitch' in this.active ||
      'webkitPreservesPitch' in this.active ||
      'mozPreservesPitch' in this.active
    );
  }
  applyAudioPreferences(settings: AudioPreferences) {
    try {
      for (const element of [this.active, this.standby]) applyMediaSpeed(element, settings);
      this.updatePosition();
    } catch (error) {
      useApp
        .getState()
        .notify(error instanceof Error ? error.message : 'Speed control is unavailable.');
    }
    audioGraph.apply(settings);
  }

  enableAudioProcessing() {
    audioGraph.ensure(
      [...new Set([this.active, this.standby])],
      useApp.getState().snapshot?.preferences.audio ?? defaultAudioPreferences(),
      usePlayback.getState().volume,
    );
  }

  private async startAudio() {
    this.applyAudioPreferences(
      useApp.getState().snapshot?.preferences.audio ?? defaultAudioPreferences(),
    );
    this.enableAudioProcessing();
    // Both calls start synchronously in the originating user gesture.
    return Promise.all([audioGraph.resume(), this.active.play()]);
  }

  playTracks(tracks: Track[], start = 0) {
    if (!tracks.length || start < 0 || start >= tracks.length) return;
    const queue = entries(tracks);
    this.originalKeys = queue.map((entry) => entry.key);
    usePlayback.setState({
      queue: usePlayback.getState().shuffle ? shuffleTail(queue, start) : queue,
      index: start,
    });
    this.playIndex(start);
  }

  loadRemoteQueue(tracks: Track[], start = 0, autoplay = false) {
    if (!tracks.length || start < 0 || start >= tracks.length) throw Error('Invalid queue.');
    const queue = entries(tracks);
    this.originalKeys = queue.map((e) => e.key);
    usePlayback.setState({ queue, index: start });
    this.playIndex(start, autoplay);
  }
  playIndex(index: number, autoplay = true) {
    const entry = usePlayback.getState().queue[index];
    if (!entry) return;
    clearTimeout(this.recoveryTimer);
    this.recoveryAttempts = 0;
    this.desiredPlayback = autoplay;
    const generation = ++this.generation;
    const old = this.active;
    const prepared =
      this.active !== this.standby &&
      this.preloadedKey === entry.key &&
      this.standby.getAttribute('src');
    if (this.active !== this.standby) {
      this.active = this.standby;
      this.standby = old;
    }
    old.pause();
    old.removeAttribute('src');
    old.load();
    this.preloadedKey = null;
    this.startedKey = null;
    this.submittedKey = null;
    this.listened = 0;
    this.lastTick = performance.now();
    this.active.volume = audioGraph.status === 'ready' ? 1 : usePlayback.getState().volume;
    usePlayback.setState({
      index,
      playbackSessionId: crypto.randomUUID(),
      time: 0,
      duration: entry.track.duration ?? 0,
      status: autoplay ? 'loading' : 'paused',
      error: null,
      quality:
        mediaAdapter.quality?.(entry.track) ??
        useApp.getState().snapshot?.preferences.streamQuality ??
        'original',
    });
    try {
      if (!prepared) {
        this.active.src = this.streamUrl(entry.track);
        this.active.load();
      }
      this.seek(0);
      if (autoplay)
        void this.startAudio().catch(() => {
          if (generation === this.generation) {
            this.active.pause();
            usePlayback.setState({
              status: 'error',
              error:
                'Cannot start playback. Check the connection and audio format, then press Play.',
            });
          }
        });
      else audioGraph.pause();
      this.updateMediaSession();
      this.prepareNext();
    } catch (error) {
      usePlayback.setState({
        status: 'error',
        error: error instanceof Error ? error.message : 'Cannot start playback.',
      });
    }
  }

  toggle() {
    const state = usePlayback.getState();
    if (!currentTrack(state)) return;
    if (state.status === 'error') {
      this.playIndex(state.index);
      return;
    }
    if (this.active.paused) {
      this.desiredPlayback = true;
      void this.startAudio().catch(() => {
        this.active.pause();
        audioGraph.pause();
        usePlayback.setState({
          status: 'error',
          error: 'Cannot resume playback. Press Play to retry.',
        });
        this.updateMediaSession();
      });
    } else {
      this.desiredPlayback = false;
      clearTimeout(this.recoveryTimer);
      this.active.pause();
    }
  }
  pause() {
    this.desiredPlayback = false;
    clearTimeout(this.recoveryTimer);
    this.active.pause();
  }
  stop() {
    this.desiredPlayback = false;
    clearTimeout(this.recoveryTimer);
    this.active.pause();
    this.seek(0);
    audioGraph.pause();
    usePlayback.setState({ status: 'stopped' });
    this.updateMediaSession();
  }
  resume() {
    if (this.active.paused) this.toggle();
  }
  seek(time: number) {
    if (!Number.isFinite(time)) return;
    const duration = usePlayback.getState().duration;
    try {
      this.active.currentTime = Math.max(0, Math.min(time, duration || time));
      usePlayback.setState({ time: this.active.currentTime });
    } catch {
      /* Metadata has not loaded yet. */
    }
  }
  previous() {
    const state = usePlayback.getState();
    if (state.time > 3) this.seek(0);
    else if (state.index > 0) this.playIndex(state.index - 1);
    else this.seek(0);
  }
  next(automatic = false) {
    const state = usePlayback.getState();
    const index = nextIndex(state.index, state.queue.length, state.repeat, automatic);
    if (index === null) {
      this.active.pause();
      audioGraph.pause();
      usePlayback.setState({ status: 'stopped', time: state.duration });
      this.updateMediaSession();
    } else if (index === state.index) {
      this.playIndex(index);
    } else this.playIndex(index);
  }
  setVolume(volume: number) {
    const next = Math.max(0, Math.min(1, volume));
    if (!Number.isFinite(next)) return;
    this.active.volume = audioGraph.status === 'ready' ? 1 : next;
    this.standby.volume = audioGraph.status === 'ready' ? 1 : next;
    audioGraph.setVolume(next);
    usePlayback.setState({ volume: next });
  }
  enqueue(tracks: Track[], next = false) {
    if (!tracks.length) return;
    const state = usePlayback.getState();
    const added = entries(tracks);
    this.originalKeys.push(...added.map((e) => e.key));
    const queue = [...state.queue];
    queue.splice(next ? state.index + 1 : queue.length, 0, ...added);
    usePlayback.setState({ queue });
    if (state.index < 0) this.playIndex(0, false);
    this.prepareNext();
  }
  remove(key: string) {
    const state = usePlayback.getState();
    const result = removeEntry(state.queue, state.index, key);
    this.originalKeys = this.originalKeys.filter((k) => k !== key);
    if (!result.queue.length) {
      this.clear();
      return;
    }
    usePlayback.setState({ queue: result.queue, index: result.index });
    if (result.replaced)
      this.playIndex(result.index, state.status === 'playing' || state.status === 'loading');
    else this.prepareNext();
  }
  move(key: string, direction: -1 | 1) {
    const state = usePlayback.getState();
    const from = state.queue.findIndex((entry) => entry.key === key);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= state.queue.length) return;
    const queue = [...state.queue];
    [queue[from], queue[to]] = [queue[to], queue[from]];
    const currentKey = state.queue[state.index]?.key;
    usePlayback.setState({ queue, index: queue.findIndex((entry) => entry.key === currentKey) });
    this.originalKeys = queue.map((entry) => entry.key);
    this.prepareNext();
  }
  clearUpcoming() {
    const state = usePlayback.getState();
    usePlayback.setState({ queue: state.queue.slice(0, state.index + 1) });
    this.originalKeys = usePlayback.getState().queue.map((e) => e.key);
    this.prepareNext();
  }
  clearExceptCurrent() {
    const state = usePlayback.getState(),
      current = state.queue[state.index];
    if (!current) {
      this.clear();
      return;
    }
    this.originalKeys = [current.key];
    usePlayback.setState({ queue: [current], index: 0 });
    this.prepareNext();
  }
  clear() {
    this.desiredPlayback = false;
    clearTimeout(this.recoveryTimer);
    ++this.generation;
    this.preloadedKey = null;
    for (const audio of [this.active, this.standby]) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    this.originalKeys = [];
    audioGraph.pause();
    usePlayback.setState({
      queue: [],
      index: -1,
      status: 'idle',
      time: 0,
      duration: 0,
      error: null,
    });
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
    }
  }
  toggleShuffle() {
    const state = usePlayback.getState();
    const shuffle = !state.shuffle;
    const queue = shuffle
      ? shuffleTail(state.queue, state.index)
      : [
          ...state.queue.slice(0, state.index + 1),
          ...state.queue
            .slice(state.index + 1)
            .sort((a, b) => this.originalKeys.indexOf(a.key) - this.originalKeys.indexOf(b.key)),
        ];
    usePlayback.setState({ shuffle, queue });
    this.prepareNext();
  }
  cycleRepeat() {
    const repeat = usePlayback.getState().repeat;
    usePlayback.setState({ repeat: repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off' });
    this.prepareNext();
  }
  prepareNext() {
    if (this.active === this.standby) return;
    const state = usePlayback.getState();
    const next = nextIndex(state.index, state.queue.length, state.repeat, false);
    const entry = next === null ? undefined : state.queue[next];
    if (!useApp.getState().snapshot?.preferences.preloadNext || !entry) {
      this.standby.removeAttribute('src');
      this.standby.load();
      this.preloadedKey = null;
      return;
    }
    if (this.preloadedKey === entry.key && this.standby.src === this.streamUrl(entry.track)) return;
    try {
      this.standby.src = this.streamUrl(entry.track);
      this.standby.load();
      this.preloadedKey = entry.key;
    } catch {
      this.preloadedKey = null;
    }
  }

  private historyKey() {
    const server = useApp.getState().snapshot?.server;
    return server ? `rubix.history:${server.url}:${server.username}` : null;
  }
  private loadHistory() {
    try {
      const key = this.historyKey();
      const stored: unknown = key ? JSON.parse(localStorage.getItem(key) ?? '[]') : [];
      usePlayback.setState({
        recent: Array.isArray(stored)
          ? stored
              .filter(
                (t): t is Track => t && typeof t.id === 'string' && typeof t.title === 'string',
              )
              .slice(0, 40)
          : [],
      });
    } catch {
      usePlayback.setState({ recent: [] });
    }
  }
  forgetHistory() {
    try {
      const key = this.historyKey();
      if (key) localStorage.removeItem(key);
    } catch {
      /* Storage can be unavailable. */
    }
    usePlayback.setState({ recent: [] });
  }
  private recordStart() {
    const state = usePlayback.getState();
    const entry = state.queue[state.index];
    if (!entry || this.startedKey === entry.key) return;
    this.startedKey = entry.key;
    const recent = [
      entry.track,
      ...state.recent.filter((track) => track.id !== entry.track.id),
    ].slice(0, 40);
    usePlayback.setState({ recent });
    try {
      const key = this.historyKey();
      if (key) localStorage.setItem(key, JSON.stringify(recent));
    } catch {
      /* Playback does not depend on the history cache. */
    }
    if (!useRubixAccount.getState().session)
      void library.scrobble(entry.track, false).catch(() => {});
  }
  private maybeScrobble() {
    const state = usePlayback.getState();
    const entry = state.queue[state.index];
    if (
      !entry ||
      !state.duration ||
      this.submittedKey === entry.key ||
      this.listened < Math.min(state.duration / 2, 240)
    )
      return;
    this.submittedKey = entry.key;
    if (!useRubixAccount.getState().session)
      void library.scrobble(entry.track, true).catch(() => {});
  }
  private setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => this.resume(),
      pause: () => this.pause(),
      stop: () => this.stop(),
      previoustrack: () => this.previous(),
      nexttrack: () => this.next(),
      seekto: (event) => {
        if (event.seekTime !== undefined) this.seek(event.seekTime);
      },
      seekbackward: (event) => this.seek(this.active.currentTime - (event.seekOffset ?? 10)),
      seekforward: (event) => this.seek(this.active.currentTime + (event.seekOffset ?? 10)),
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(action as MediaSessionAction, handler!);
      } catch {
        /* Support differs by WebView runtime. */
      }
    }
  }
  private updateMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const state = usePlayback.getState();
    const track = currentTrack(state);
    if (!track) return;
    const artwork = coverUrl(track.coverArt, 600);
    if (typeof MediaMetadata !== 'undefined')
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        artwork: artwork ? [{ src: artwork, sizes: '600x600' }] : [],
      });
    navigator.mediaSession.playbackState =
      state.status === 'playing'
        ? 'playing'
        : state.status === 'stopped' || state.status === 'idle'
          ? 'none'
          : 'paused';
    this.updatePosition();
  }
  private updatePosition() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const { time, duration } = usePlayback.getState();
    if (Number.isFinite(duration) && duration > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration,
          playbackRate: useApp.getState().snapshot?.preferences.audio.speed ?? 1,
          position: Math.max(0, Math.min(time, duration)),
        });
      } catch {
        /* Ignore runtimes without position support. */
      }
    }
  }
}

export const player = new PlaybackEngine();
useApp.subscribe((state, previous) => {
  const settings = state.snapshot?.preferences.audio;
  if (settings && settings !== previous.snapshot?.preferences.audio)
    player.applyAudioPreferences(settings);
});
