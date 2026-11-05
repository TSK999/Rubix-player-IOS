import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { Download, ImagePlus, X } from 'lucide-react';
import { useDialogs } from '../stores/dialogs';
import { library } from '../services/navidrome/api';
import { useApp, coverUrl, messageOf } from '../stores/app';
import type { Track } from '../types/music';
import type { MetadataFields } from '../types/metadata';
import { Artwork, IconButton } from './ui';

export function metadataFields(track: Track): MetadataFields {
  return {
    title: track.title ?? '',
    artist: track.artist ?? '',
    album: track.album ?? '',
    albumArtist: track.albumArtist ?? track.albumArtists?.map((a) => a.name).join('; ') ?? '',
    genre: track.genre ?? track.genres?.map((g) => g.name).join('; ') ?? '',
    year: track.year ? String(track.year) : '',
    trackNumber: track.track ? String(track.track) : '',
    discNumber: track.discNumber ? String(track.discNumber) : '',
  };
}
const fields: [keyof MetadataFields, string][] = [
  ['title', 'Title'],
  ['artist', 'Artist'],
  ['album', 'Album'],
  ['albumArtist', 'Album Artist'],
  ['genre', 'Genre'],
  ['year', 'Year'],
  ['trackNumber', 'Track number'],
  ['discNumber', 'Disc number'],
];
const blank: MetadataFields = {
  title: '',
  artist: '',
  album: '',
  albumArtist: '',
  genre: '',
  year: '',
  trackNumber: '',
  discNumber: '',
};
export function MetadataEditor() {
  const selected = useDialogs((state) => state.metadataTrack),
    close = useDialogs((state) => state.closeMetadata);
  const query = useQuery({
    queryKey: ['song', selected?.id],
    queryFn: () => library.song(selected!.id),
    enabled: !!selected,
    retry: false,
  });
  const [draft, setDraft] = useState(blank),
    [original, setOriginal] = useState(blank);
  const [artwork, setArtwork] = useState<Blob | null>(null),
    [preview, setPreview] = useState<string>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string>();
  const edited = useRef(false),
    box = useRef<HTMLDivElement>(null),
    busyRef = useRef(false);
  busyRef.current = busy;
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    edited.current = false;
    setError(undefined);
    setArtwork(null);
    if (selected) {
      const value = metadataFields(selected);
      setDraft(value);
      setOriginal(value);
    }
  }, [selected]);
  useEffect(() => {
    if (query.data) {
      const value = metadataFields(query.data);
      if (!edited.current) setDraft(value);
      setOriginal(value);
    }
  }, [query.data]);
  useEffect(() => {
    if (!artwork) {
      setPreview(undefined);
      return;
    }
    const url = URL.createObjectURL(artwork);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [artwork]);
  useEffect(() => {
    if (!selected) return;
    const prior = document.activeElement as HTMLElement;
    box.current?.querySelector('input')?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.stopPropagation();
        close();
      }
      if (event.key === 'Tab') {
        const nodes = [
          ...box.current!.querySelectorAll<HTMLElement>(
            'input:not([disabled]),button:not([disabled])',
          ),
        ].filter((n) => n.getAttribute('type') !== 'file');
        if (event.shiftKey && document.activeElement === nodes[0]) {
          event.preventDefault();
          nodes.at(-1)?.focus();
        } else if (!event.shiftKey && document.activeElement === nodes.at(-1)) {
          event.preventDefault();
          nodes[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', keyboard, true);
    return () => {
      document.removeEventListener('keydown', keyboard, true);
      prior?.focus();
    };
  }, [selected, close]);
  if (!selected) return null;
  async function choose(file: File | undefined) {
    if (!file) return;
    setError(undefined);
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 8 * 1024 * 1024
    ) {
      setError('Choose a JPEG, PNG, or WebP image smaller than 8 MB.');
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
      setArtwork(file);
    } catch {
      setError('Cannot decode this artwork file.');
    }
  }
  async function exportDraft() {
    if (!selected) return;
    for (const field of ['year', 'trackNumber', 'discNumber'] as const) {
      if (
        draft[field] &&
        (!/^\d{1,5}$/.test(draft[field]) ||
          Number(draft[field]) > (field === 'year' ? 9999 : 65535))
      ) {
        setError('Year, track number, and disc number must be whole numbers or empty.');
        return;
      }
    }
    setBusy(true);
    setError(undefined);
    try {
      let image = artwork;
      const url = coverUrl(query.data?.coverArt ?? selected.coverArt, 1200);
      if (!image && url) {
        const response = await fetch(url, {
          mode: 'cors',
          credentials: 'omit',
          signal: AbortSignal.timeout(10000),
        });
        if (!response.ok)
          throw new Error('Cannot retrieve existing artwork. Choose a local image or retry.');
        image = await response.blob();
      }
      let attachment = null;
      if (image) {
        // Export a standard PNG regardless of Navidrome's artwork encoding.
        const bitmap = await createImageBitmap(image),
          canvas = document.createElement('canvas');
        const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
        canvas.width = Math.round(bitmap.width * scale);
        canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        const png = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (blob) => (blob ? resolve(blob) : reject(new Error('Cannot encode artwork.'))),
            'image/png',
          ),
        );
        if (png.size > 8 * 1024 * 1024)
          throw new Error('Artwork export exceeds 8 MB. Choose a smaller image.');
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('Cannot read artwork.'));
          reader.readAsDataURL(png);
        });
        attachment = { mimeType: 'image/png', base64 };
      }
      const saved = await library.exportMetadata({
        trackId: selected.id,
        serverPath: query.data?.path ?? selected.path ?? null,
        original,
        draft,
        artwork: attachment,
      });
      if (saved) {
        useApp.getState().notify('Metadata draft exported. Original audio files were not changed.');
        close();
      }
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
        className="modal metadata-modal"
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby="metadata-title"
      >
        <header>
          <div>
            <p className="eyebrow">Metadata</p>
            <h2 id="metadata-title">Edit metadata</h2>
          </div>
          <IconButton label="Close metadata editor" disabled={busy} onClick={close}>
            <X size={18} />
          </IconButton>
        </header>
        <p className="metadata-notice">
          Export a draft for an external tag editor. Rubix cannot change files through Navidrome,
          and does not write to the server music mount.
        </p>
        {query.isError && (
          <p className="inline-error">
            Additional metadata could not be loaded. Values from the track listing are shown.
          </p>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void exportDraft();
          }}
        >
          <div className="metadata-form">
            {fields.map(([key, label]) => (
              <label key={key}>
                {label}
                {!original[key] && <span className="missing-tag">Missing</span>}
                <input
                  value={draft[key]}
                  maxLength={1024}
                  inputMode={
                    ['year', 'trackNumber', 'discNumber'].includes(key) ? 'numeric' : 'text'
                  }
                  disabled={busy}
                  onChange={(event) => {
                    edited.current = true;
                    setDraft((value) => ({ ...value, [key]: event.target.value }));
                  }}
                />
              </label>
            ))}
          </div>
          <div className="metadata-artwork">
            {preview ? (
              <img src={preview} alt="Selected cover artwork" />
            ) : (
              <Artwork id={query.data?.coverArt ?? selected.coverArt} size={160} />
            )}
            <div>
              <p>
                Cover artwork
                {!(query.data?.coverArt ?? selected.coverArt) && !artwork && (
                  <span className="missing-tag">Missing</span>
                )}
              </p>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => picker.current?.click()}
              >
                <ImagePlus size={15} />
                Choose local image
              </button>
              <input
                ref={picker}
                type="file"
                hidden
                tabIndex={-1}
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(e) => void choose(e.target.files?.[0])}
              />
              <small>JPEG, PNG, WebP · up to 8 MB</small>
            </div>
          </div>
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="metadata-footer">
            <span>Original files remain unchanged.</span>
            <button className="button" disabled={busy || query.isPending}>
              <Download size={15} />
              {busy ? 'Exporting…' : 'Export metadata draft'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
