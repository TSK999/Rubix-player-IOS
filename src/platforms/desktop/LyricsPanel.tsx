import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { player } from '../../services/playback/engine';
import { currentTrack, usePlayback } from '../../stores/playback';
import { messageOf, useApp } from '../../stores/app';
import { activeLyric, desktopLibrary, useLyrics } from './library';

export function LyricsPanel() {
  const track = usePlayback(currentTrack),
    time = usePlayback((s) => s.time),
    status = usePlayback((s) => s.status);
  const visible = useApp((s) => s.windowVisible);
  const query = useLyrics();
  const [offset, setOffset] = useState(0),
    [manual, setManual] = useState(false),
    [saving, setSaving] = useState(false);
  const scroller = useRef<HTMLDivElement>(null),
    selected = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollUntil = useRef(0);
  useEffect(() => {
    setOffset(query.data?.offset ?? 0);
  }, [query.data?.recordingKey, query.data?.offset]);
  useEffect(() => {
    setManual(false);
    clearTimeout(timer.current);
    return () => clearTimeout(timer.current);
  }, [track?.id]);
  const lines = query.data?.lines ?? [];
  const active = status === 'stopped' || status === 'idle' ? -1 : activeLyric(lines, time, offset);
  useEffect(() => {
    if (manual || !visible || !selected.current || !scroller.current) return;
    scrollUntil.current = performance.now() + 700;
    scroller.current.scrollTo({
      top: Math.max(
        0,
        selected.current.offsetTop -
          scroller.current.offsetTop -
          scroller.current.clientHeight / 2 +
          selected.current.clientHeight / 2,
      ),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }, [active, manual, visible]);
  function pauseScroll() {
    setManual(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setManual(false), 6000);
  }
  async function saveOffset() {
    if (!query.data?.recordingKey) return;
    setSaving(true);
    try {
      await desktopLibrary.configure({ recordingKey: query.data.recordingKey, offset });
      await query.refetch();
    } catch (e) {
      useApp.getState().notify(messageOf(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="lyrics-panel" aria-label="Lyrics">
      <header>
        <h2>Lyrics</h2>
        <button
          className="quiet-button"
          disabled={query.isFetching || !track}
          onClick={() => {
            if (!track) return;
            void desktopLibrary
              .lyrics(track.id, usePlayback.getState().duration || track.duration || 0, true)
              .then(() => query.refetch())
              .catch((e) => useApp.getState().notify(messageOf(e)));
          }}
        >
          <RotateCcw size={14} /> Refresh lyrics
        </button>
      </header>
      {!track ? (
        <p className="muted">Select a track to view lyrics.</p>
      ) : query.isPending && query.fetchStatus !== 'idle' ? (
        <p role="status" className="muted">
          Finding lyrics…
        </p>
      ) : query.isError ? (
        <div role="alert">
          <p>Lyrics could not be loaded.</p>
          <button className="text-link" onClick={() => void query.refetch()}>
            Retry lyrics
          </button>
        </div>
      ) : query.data?.state === 'synchronized' ? (
        <>
          <div
            className="lyrics-scroll"
            ref={scroller}
            onWheel={pauseScroll}
            onTouchStart={pauseScroll}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) pauseScroll();
            }}
            onScroll={() => {
              if (performance.now() > scrollUntil.current && !manual) pauseScroll();
            }}
            onKeyDown={(e) => {
              if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key))
                pauseScroll();
            }}
            tabIndex={0}
            aria-label="Synchronized lyrics"
          >
            {lines.map((line, index) => (
              <button
                key={`${line.time}:${index}`}
                className={`lyric-line ${index === active ? 'active' : ''} ${index < active ? 'past' : ''}`}
                ref={index === active ? selected : undefined}
                aria-current={index === active ? 'true' : undefined}
                aria-label={`Seek to ${line.time.toFixed(2)} seconds: ${line.text || 'Instrumental section'}`}
                onClick={() => player.seek(Math.max(0, line.time + offset))}
              >
                {line.text || <span className="lyric-gap">···</span>}
              </button>
            ))}
          </div>
          {manual && (
            <button
              className="quiet-button resume-lyrics"
              onClick={() => {
                clearTimeout(timer.current);
                setManual(false);
              }}
            >
              Resume auto-scroll
            </button>
          )}
          <div className="lyrics-offset">
            <label>
              Timing offset{' '}
              <input
                aria-label="Lyrics timing offset"
                type="number"
                min={-30}
                max={30}
                step={0.1}
                value={offset}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) setOffset(Math.max(-30, Math.min(30, n)));
                }}
              />{' '}
              s
            </label>
            <button
              className="quiet-button"
              disabled={saving || offset === query.data.offset}
              onClick={() => void saveOffset()}
            >
              Save offset
            </button>
            <span className="muted small">Positive values delay lyrics.</span>
          </div>
        </>
      ) : query.data?.state === 'plain' ? (
        <div className="lyrics-scroll plain-lyrics">{query.data.plain}</div>
      ) : (
        <p className="muted lyrics-unavailable">
          {query.data?.state === 'instrumental'
            ? 'Instrumental recording'
            : query.data?.state === 'disabled'
              ? 'Automatic lyrics lookup is disabled. Use Refresh lyrics to search.'
              : 'Lyrics are not available for this recording.'}
        </p>
      )}
      {query.data?.source && (
        <p className="provider-credit">
          {query.data.cacheState === 'stale' ? 'Cached · ' : ''}
          <a href={query.data.source.url} target="_blank" rel="noreferrer">
            {query.data.source.provider}
          </a>
        </p>
      )}
      {query.data?.warning && <p className="muted small">{query.data.warning}</p>}
    </section>
  );
}
