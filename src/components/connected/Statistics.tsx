import { useEffect, useState, useMemo } from 'react';
import { useRubixAccount } from '../../services/rubix/auth';
import { rubixClient } from '../../services/rubix/client';
import { localListens } from '../../services/rubix/outbox';
import { calculateStatistics } from '../../services/rubix/statistics';
import type { ListenRow } from '../../services/rubix/database.types';
export function Statistics() {
  const user = useRubixAccount((s) => s.session?.user.id),
    [events, setEvents] = useState<ListenRow[]>([]),
    [period, setPeriod] = useState<'week' | 'month' | 'all'>('week'),
    [message, setMessage] = useState(''),
    [loading, setLoading] = useState(false);
  useEffect(() => {
    let disposed = false;
    setEvents([]);
    if (!user) return;
    setLoading(true);
    void (async () => {
      let local: ListenRow[] = [];
      try {
        local = (await localListens(user)).map((x) => x.event);
      } catch {
        /* Cloud can still be read. */
      }
      const remote: ListenRow[] = [];
      try {
        for (let offset = 0; ; offset += 1000) {
          const { data, error } = await rubixClient()
            .from('player_listen_events')
            .select('*')
            .eq('user_id', user)
            .order('started_at', { ascending: false })
            .order('event_id')
            .range(offset, offset + 999);
          if (error) throw error;
          if (disposed) return;
          remote.push(...(data ?? []));
          if (!data || data.length < 1000) break;
          if (offset >= 99000) {
            if (!disposed) setMessage('Showing the most recent 100,000 cloud events.');
            break;
          }
        }
      } catch {
        if (!disposed)
          setMessage(
            'Showing listening events saved on this device. Cloud history is unavailable or awaiting deployment.',
          );
      }
      if (!disposed) {
        setEvents([...remote, ...local]);
        setLoading(false);
      }
    })();
    return () => {
      disposed = true;
    };
  }, [user]);
  const stats = useMemo(
    () =>
      calculateStatistics(
        events.filter((event) => event.user_id === user),
        period === 'all' ? 0 : Date.now() - (period === 'week' ? 7 : 30) * 86400000,
      ),
    [events, period, user],
  );
  if (!user)
    return (
      <div className="connected-statistics">
        <h1>Listening statistics</h1>
        <p>Sign in to your Rubix account to record and synchronize listening.</p>
      </div>
    );
  const duration = (seconds: number) =>
    `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return (
    <div className="connected-statistics">
      <div className="page-heading">
        <h1>Listening statistics</h1>
        <select
          aria-label="Statistics period"
          value={period}
          onChange={(e) => setPeriod(e.target.value as typeof period)}
        >
          <option value="week">Last 7 days</option>
          <option value="month">Last 30 days</option>
          <option value="all">All time</option>
        </select>
      </div>
      {loading && <p role="status">Loading listening history…</p>}
      {message && <p className="audio-note">{message}</p>}
      <div className="connected-totals">
        <span>
          <strong>{duration(stats.seconds)}</strong>Listened
        </span>
        <span>
          <strong>{stats.plays}</strong>Tracks played
        </span>
      </div>
      {!events.length && !loading && (
        <p>No listening events yet. Link your music server and play a track to begin.</p>
      )}
      <h2>Most played songs</h2>
      <table>
        <thead>
          <tr>
            <th>Track</th>
            <th>Artist</th>
            <th>Plays</th>
            <th>Listening time</th>
          </tr>
        </thead>
        <tbody>
          {stats.songs.slice(0, 20).map((song, index) => (
            <tr key={index}>
              <td>{song.name}</td>
              <td>{song.artist}</td>
              <td>{song.plays.size}</td>
              <td>{duration(song.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="connected-stats-grid">
        {(
          [
            ['Artists', stats.artists],
            ['Albums', stats.albums],
            ['Daily activity (UTC)', stats.days],
          ] as const
        ).map(([label, rows]) => (
          <section key={label}>
            <h2>{label}</h2>
            <table>
              <tbody>
                {rows.slice(-30).map(([name, seconds]) => (
                  <tr key={name}>
                    <td>{name || 'Unknown'}</td>
                    <td>{duration(seconds)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
      <h2>Recently played</h2>
      <table>
        <tbody>
          {stats.recent.map((event) => (
            <tr key={`${event.user_id}:${event.event_id}`}>
              <td>{event.title}</td>
              <td>{event.artist}</td>
              <td>{new Date(event.started_at).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
