import { useApp } from '../stores/app';
import { currentTrack, usePlayback } from '../stores/playback';
import { native } from './navidrome/api';
/** Only explicitly selected public track strings and playback timing cross this boundary. */
export function startDiscordSync() {
  let timer: ReturnType<typeof setTimeout> | undefined,
    signature = '',
    anchorTime = 0,
    anchorPosition = 0,
    anchorSpeed = 1;
  function send(force = false) {
    const app = useApp.getState(),
      state = usePlayback.getState(),
      track = currentTrack(state),
      settings = app.snapshot?.preferences.experience?.discord;
    const enabled = !!settings?.enabled,
      speed = app.snapshot?.preferences.audio.speed ?? 1;
    const key = JSON.stringify([
      enabled,
      settings?.applicationId,
      track?.id,
      track?.title,
      track?.artist,
      track?.album,
      state.status,
      speed,
    ]);
    const now = performance.now(),
      expected =
        anchorPosition +
        (state.status === 'playing' ? ((now - anchorTime) / 1000) * anchorSpeed : 0);
    if (!force && key === signature && Math.abs(state.time - expected) < 1.5) return;
    signature = key;
    anchorTime = now;
    anchorPosition = state.time;
    anchorSpeed = speed;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const s = usePlayback.getState(),
        t = currentTrack(s),
        prefs = useApp.getState().snapshot?.preferences;
      const presence =
        prefs?.experience?.discord.enabled &&
        t &&
        ['playing', 'paused', 'loading'].includes(s.status)
          ? {
              title: t.title || null,
              artist: t.artist || null,
              album: t.album || null,
              status: s.status,
              playing: s.status === 'playing',
              position: s.time,
              duration: s.duration,
              speed: prefs.audio.speed,
            }
          : null;
      void native('update_presence', { presence }).catch(() => {});
    }, 200);
  }
  const stopPlayer = usePlayback.subscribe(() => send()),
    stopApp = useApp.subscribe((state, previous) => {
      if (
        state.snapshot?.preferences.experience?.discord !==
          previous.snapshot?.preferences.experience?.discord ||
        state.snapshot?.preferences.audio.speed !== previous.snapshot?.preferences.audio.speed
      )
        send(true);
    });
  send(true);
  return () => {
    clearTimeout(timer);
    stopPlayer();
    stopApp();
    void native('update_presence', { presence: null }).catch(() => {});
  };
}
