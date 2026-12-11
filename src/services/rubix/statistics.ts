import type { ListenRow } from './database.types';
export function calculateStatistics(events: ListenRow[], since = 0) {
  const unique = new Map<string, ListenRow>();
  for (const event of events) {
    if (Date.parse(event.started_at) < since || !Number.isFinite(event.listened_seconds)) continue;
    const key = `${event.user_id.toLowerCase()}:${event.event_id.toLowerCase()}`,
      old = unique.get(key);
    if (!old || event.listened_seconds > old.listened_seconds) unique.set(key, event);
  }
  const songs = new Map<
      string,
      { name: string; artist: string; seconds: number; plays: Set<string> }
    >(),
    artists = new Map<string, number>(),
    albums = new Map<string, number>(),
    days = new Map<string, number>(),
    sessions = new Set<string>();
  let seconds = 0;
  for (const e of unique.values()) {
    const listened = Math.max(0, e.listened_seconds);
    if (!listened) continue;
    seconds += listened;
    sessions.add(
      `${e.user_id.toLowerCase()}:${e.server_id.toLowerCase()}:${e.playback_session_id.toLowerCase()}`,
    );
    const key = `${e.user_id.toLowerCase()}:${e.server_id.toLowerCase()}:${e.track_id}`,
      song = songs.get(key) ?? {
        name: e.title,
        artist: e.artist,
        seconds: 0,
        plays: new Set<string>(),
      };
    song.seconds += listened;
    song.plays.add(e.playback_session_id.toLowerCase());
    songs.set(key, song);
    artists.set(e.artist, (artists.get(e.artist) ?? 0) + listened);
    const album = `${e.artist} — ${e.album}`;
    albums.set(album, (albums.get(album) ?? 0) + listened);
    const day = e.started_at.slice(0, 10);
    days.set(day, (days.get(day) ?? 0) + listened);
  }
  return {
    seconds,
    plays: sessions.size,
    songs: [...songs.values()].sort((a, b) => b.seconds - a.seconds),
    artists: [...artists].sort((a, b) => b[1] - a[1]),
    albums: [...albums].sort((a, b) => b[1] - a[1]),
    days: [...days].sort((a, b) => a[0].localeCompare(b[0])),
    recent: [...unique.values()]
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .slice(0, 40),
  };
}
