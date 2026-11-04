import { refreshLibrary, clearLibraryCache } from './synchronization';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient } from '../../services/navidrome/api';
import { messageOf } from '../../stores/app';
import { desktopLibrary, useLibraryScope, useLibraryStatus, type Progress } from './library';

function Job({ progress }: { progress?: Progress }) {
  if (!progress?.operation) return null;
  return (
    <div className="library-job" role="status">
      <span>
        {progress.operation}
        {progress.total > 0 ? ` · ${progress.completed} / ${progress.total}` : ''}
      </span>
      {progress.running && (
        <progress
          max={progress.total || undefined}
          value={progress.total ? progress.completed : undefined}
        />
      )}
      {progress.error && <p className="inline-error">{progress.error}</p>}
      {!progress.running && progress.finishedAt > 0 && (
        <span className="muted small">{new Date(progress.finishedAt * 1000).toLocaleString()}</span>
      )}
    </div>
  );
}
export function LibrarySettings() {
  const status = useLibraryStatus(),
    scope = useLibraryScope();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [clear, setClear] = useState<string>(),
    [review, setReview] = useState(false),
    [filter, setFilter] = useState('');
  const [selected, setSelected] = useState<string[]>([]),
    [audiodb, setAudiodb] = useState(''),
    [fanart, setFanart] = useState('');
  const confirm = useRef<HTMLDivElement>(null);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    if (!clear) return;
    const previous = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setClear(undefined);
      }
      if (e.key === 'Tab') {
        const buttons = Array.from(
          confirm.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [],
        );
        const first = buttons[0],
          last = buttons.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key, true);
    confirm.current?.querySelector('button')?.focus();
    return () => {
      document.removeEventListener('keydown', key, true);
      previous?.focus();
    };
  }, [clear]);
  const matches = useQuery({
    queryKey: ['album-review', scope],
    queryFn: () => desktopLibrary.review(),
    enabled: review && !!scope,
  });
  const data = status.data,
    running = data?.job?.running || data?.scan?.running;
  async function run(action: () => Promise<unknown>, message = '') {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      await status.refetch();
      setNotice(message);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function changeMatches(action: 'merge' | 'split' | 'undo') {
    await desktopLibrary.review(action, selected);
    setSelected([]);
    await matches.refetch();
    await queryClient.invalidateQueries();
  }
  return (
    <section className="settings-section metadata-settings" aria-label="Library & Metadata">
      <h2>Library &amp; Metadata</h2>
      <div className="metadata-actions">
        <button
          className="button secondary"
          disabled={busy}
          onClick={() => void run(refreshLibrary, 'Library synchronized.')}
        >
          Synchronize library
        </button>
        <button className="button secondary" disabled={busy} onClick={() => setClear('library')}>
          Clear library cache
        </button>
      </div>
      <p className="muted">
        Desktop enrichment and grouping. Music files and their tags are unchanged.
      </p>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {status.isError && (
        <p role="alert">
          Library status could not be loaded.{' '}
          <button className="text-link" onClick={() => void status.refetch()}>
            Retry
          </button>
        </p>
      )}
      <div className="setting-row">
        <div>
          <strong>Automatic enrichment</strong>
          <p>
            Look up artist information, release metadata and lyrics when opening a page or playing a
            track.
          </p>
        </div>
        <button
          className={`toggle ${data?.automatic ? 'checked' : ''}`}
          role="switch"
          aria-label="Automatic enrichment"
          aria-checked={!!data?.automatic}
          disabled={busy || !data}
          onClick={() =>
            void run(async () => {
              await desktopLibrary.configure({ automatic: !data?.automatic });
              await queryClient.invalidateQueries({ queryKey: ['desktop-metadata'] });
              await queryClient.invalidateQueries({ queryKey: ['desktop-lyrics'] });
            })
          }
        >
          <span />
        </button>
      </div>
      <div className="library-cache-stats">
        <span>{data?.albumCount ?? '—'} logical albums</span>
        <span>{data?.sourceAlbumCount ?? '—'} Navidrome entries</span>
        <span>{data?.trackCount ?? '—'} tracks</span>
        <span>
          Enrichment cache · {data?.cache ? (data.cache.bytes / 1024 / 1024).toFixed(1) : '—'} / 512
          MiB
        </span>
        <span>
          Library refreshed ·{' '}
          {data?.refreshedAt
            ? new Date(data.refreshedAt * 1000).toLocaleString()
            : 'Not yet indexed'}
        </span>
      </div>
      <div className="metadata-actions">
        {(['artists', 'albums', 'lyrics'] as const).map((kind) => (
          <button
            key={kind}
            className="button secondary"
            disabled={busy || running}
            onClick={() => void run(() => desktopLibrary.manage('refresh', kind))}
          >
            Refresh{' '}
            {kind === 'artists'
              ? 'artist metadata'
              : kind === 'albums'
                ? 'album metadata'
                : 'lyrics'}
          </button>
        ))}
        <button
          className="button secondary"
          disabled={busy || running}
          onClick={() => void run(() => refreshLibrary())}
        >
          Rebuild logical album grouping
        </button>
        <button
          className="button secondary"
          aria-expanded={review}
          onClick={() => setReview(!review)}
        >
          Review Album Matches{data?.reviewCount ? ` (${data.reviewCount})` : ''}
        </button>
        {data?.job?.running && (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => void run(() => desktopLibrary.manage('cancel'))}
          >
            Cancel refresh
          </button>
        )}
      </div>
      <Job progress={data?.scan} />
      <Job progress={data?.job} />
      {review && (
        <section className="album-review" aria-label="Review Album Matches">
          <h3>Review Album Matches</h3>
          <p className="muted small">
            Only merge entries that represent the same release. Splitting restores the original
            Navidrome album boundaries. Changes can be undone.
          </p>
          {matches.isPending ? (
            <p role="status">Loading matches…</p>
          ) : matches.isError ? (
            <p role="alert">Album matches could not be loaded.</p>
          ) : (
            <>
              <details>
                <summary>{matches.data.matches.length} ambiguous title groups</summary>
                {matches.data.matches.map((m, i) => (
                  <p className="muted small" key={i}>
                    <strong>{m.title}</strong> · {m.reason}
                  </p>
                ))}
              </details>
              <input
                aria-label="Filter album matches"
                placeholder="Filter albums or artists"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
              <div className="review-list">
                {matches.data.albums
                  .filter((a) =>
                    `${a.name} ${a.artist} ${a.year ?? ''}`
                      .toLowerCase()
                      .includes(filter.toLowerCase()),
                  )
                  .slice(0, 100)
                  .map((a) => (
                    <label key={a.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(a.id)}
                        onChange={(e) =>
                          setSelected((s) =>
                            e.target.checked ? [...s, a.id] : s.filter((id) => id !== a.id),
                          )
                        }
                      />
                      <span>
                        <strong>{a.name}</strong>
                        <small>
                          {a.artist || 'Unknown artist'} · {a.year || 'Year missing'} ·{' '}
                          {a.songCount ?? 0} tracks · {a.sourceAlbumIds?.length || 1} source entries
                        </small>
                      </span>
                    </label>
                  ))}
              </div>
              <p className="muted small">Showing up to 100 matching albums. Filter to find more.</p>
              <div className="metadata-actions">
                <button
                  className="button secondary"
                  disabled={busy || selected.length < 2}
                  onClick={() => void run(() => changeMatches('merge'), 'Selected albums merged.')}
                >
                  Merge selected albums
                </button>
                <button
                  className="button secondary"
                  disabled={busy || !selected.length}
                  onClick={() =>
                    void run(
                      () => changeMatches('split'),
                      'Selected albums split into source entries.',
                    )
                  }
                >
                  Split selected albums
                </button>
                <button
                  className="button secondary"
                  disabled={busy || !matches.data.canUndo}
                  onClick={() => void run(() => changeMatches('undo'), 'Album change undone.')}
                >
                  Undo album change
                </button>
              </div>
            </>
          )}
        </section>
      )}
      <h3>Provider keys</h3>
      <p className="muted small">
        MusicBrainz and LRCLIB need no key. TheAudioDB uses its public free key unless you save your
        own. Fanart.tv requires a project API key. Saved keys are stored in the operating system
        credential store.
      </p>
      {(['audiodb', 'fanart'] as const).map((provider) => (
        <form
          className="provider-key"
          key={provider}
          onSubmit={(e) => {
            e.preventDefault();
            const value = provider === 'audiodb' ? audiodb : fanart;
            void run(async () => {
              try {
                await desktopLibrary.key(provider, value);
              } finally {
                if (provider === 'audiodb') setAudiodb('');
                else setFanart('');
              }
            }, 'Provider key saved.');
          }}
        >
          <label htmlFor={`provider-${provider}`}>
            {provider === 'audiodb' ? 'TheAudioDB' : 'Fanart.tv'}
            <small>
              {data?.keys?.[provider]
                ? 'Configured'
                : provider === 'audiodb'
                  ? 'Public free key'
                  : 'Not configured'}
            </small>
          </label>
          <input
            id={`provider-${provider}`}
            type="password"
            autoComplete="new-password"
            value={provider === 'audiodb' ? audiodb : fanart}
            placeholder="API key"
            maxLength={256}
            onChange={(e) =>
              provider === 'audiodb' ? setAudiodb(e.target.value) : setFanart(e.target.value)
            }
          />
          <button
            className="button secondary"
            disabled={busy || !(provider === 'audiodb' ? audiodb : fanart)}
          >
            Save key
          </button>
          {data?.keys?.[provider] && (
            <button
              type="button"
              className="quiet-button"
              disabled={busy}
              onClick={() =>
                void run(
                  () => desktopLibrary.key(provider, ''),
                  'Saved provider key removed. Environment keys remain active.',
                )
              }
            >
              Remove saved key
            </button>
          )}
        </form>
      ))}
      <h3>Cache management</h3>
      <p className="muted small">
        Clearing enrichment does not remove grouping overrides, timing offsets or the offline
        library index.
      </p>
      <div className="metadata-actions">
        {['metadata', 'artwork', 'lyrics'].map((kind) => (
          <button
            className="button secondary"
            key={kind}
            disabled={busy || running}
            onClick={() => setClear(kind)}
          >
            Clear {kind} cache
          </button>
        ))}
      </div>
      {clear && (
        <div
          ref={confirm}
          className="cache-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="cache-confirm-title"
        >
          <div>
            <h3 id="cache-confirm-title">Clear {clear} cache?</h3>
            <p>
              Previously cached {clear} will need to be downloaded again. Music files are unchanged.
            </p>
            <div className="metadata-actions">
              <button
                autoFocus
                className="button secondary"
                disabled={busy}
                onClick={() => setClear(undefined)}
              >
                Cancel
              </button>
              <button
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    if (clear === 'library') await clearLibraryCache();
                    else await desktopLibrary.manage('clear', clear, true);
                    setClear(undefined);
                    await queryClient.invalidateQueries({
                      queryKey: clear === 'lyrics' ? ['desktop-lyrics'] : ['desktop-metadata'],
                    });
                  }, 'Selected cache cleared.')
                }
              >
                Confirm clear
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
