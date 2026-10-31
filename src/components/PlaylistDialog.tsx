import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ListMusic, Plus, X } from 'lucide-react';
import { library, queryClient } from '../services/navidrome/api';
import { useDialogs } from '../stores/dialogs';
import { useApp, messageOf } from '../stores/app';
import { ErrorState, IconButton, Loading } from './ui';

export function PlaylistDialog() {
  const tracks = useDialogs((state) => state.playlistTracks);
  const close = useDialogs((state) => state.close);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  const [error, setError] = useState<string>();
  const ref = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ['playlists'],
    queryFn: library.playlists,
    enabled: tracks !== null,
  });
  useEffect(() => {
    if (tracks === null) return;
    setName('');
    setError(undefined);
    const previous = document.activeElement as HTMLElement;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) close();
      if (event.key === 'Tab') {
        const nodes = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled])',
          ) ?? [],
        );
        const first = nodes[0],
          last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    ref.current?.querySelector('input')?.focus();
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, [tracks, close]);
  if (tracks === null) return null;
  async function save(id?: string) {
    setBusy(true);
    setError(undefined);
    try {
      if (id) await library.updatePlaylist(id, { songIdToAdd: tracks!.map((t) => t.id) });
      else
        await library.createPlaylist(
          name.trim(),
          tracks!.map((t) => t.id),
        );
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      await queryClient.invalidateQueries({ queryKey: ['playlist'] });
      useApp.getState().notify(id ? 'Tracks added to playlist.' : 'Playlist created.');
      close();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) close();
      }}
    >
      <div
        ref={ref}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="playlist-title"
      >
        <header>
          <h2 id="playlist-title">{tracks.length ? 'Add to playlist' : 'Create playlist'}</h2>
          <IconButton label="Close dialog" onClick={close} disabled={busy}>
            <X size={18} />
          </IconButton>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <label htmlFor="playlist-name">New playlist</label>
          <div className="input-action">
            <input
              id="playlist-name"
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              placeholder="Playlist name"
              disabled={busy}
            />
            <button className="button" disabled={!name.trim() || busy}>
              <Plus size={15} />
              Create
            </button>
          </div>
        </form>
        {error && (
          <div className="inline-error" role="alert">
            {error}
          </div>
        )}
        {tracks.length > 0 && (
          <>
            <p className="eyebrow mt-6">Existing playlists</p>
            {query.isPending ? (
              <Loading label="Loading playlists…" />
            ) : query.isError ? (
              <ErrorState error={query.error} retry={() => void query.refetch()} />
            ) : (
              <div className="playlist-choices">
                {query.data.map((playlist) => (
                  <button key={playlist.id} disabled={busy} onClick={() => void save(playlist.id)}>
                    <ListMusic size={18} />
                    <span>{playlist.name}</span>
                    <small>{playlist.songCount ?? 0} tracks</small>
                  </button>
                ))}
                {!query.data.length && <p className="muted">No playlists on this server.</p>}
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
