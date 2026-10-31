import { Music2, LoaderCircle, AlertCircle, RefreshCw } from 'lucide-react';
import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { coverUrl, useApp } from '../stores/app';
import { mediaAdapter } from '../platforms/media';

export function IconButton({
  label,
  children,
  active,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={`icon-button ${active ? 'active' : ''} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
export function Artwork({
  id,
  size = 600,
  className = '',
  eager = false,
}: {
  id?: string;
  size?: number;
  className?: string;
  eager?: boolean;
}) {
  const revision = useApp((state) => state.artworkRevision);
  const server = useApp((state) => state.snapshot?.server?.url);
  const [nativeCover, setNativeCover] = useState<string>();
  useEffect(() => {
    let cancelled = false;
    setNativeCover(undefined);
    if (id && mediaAdapter.loadCover)
      void mediaAdapter
        .loadCover(id, size)
        .then((value) => {
          if (!cancelled) setNativeCover(value);
        })
        .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, size, revision, server]);
  const src = mediaAdapter.loadCover ? nativeCover : coverUrl(id, size);
  const [failed, setFailed] = useState<string>();
  return (
    <div className={`artwork ${className}`}>
      {src && failed !== src ? (
        <img
          src={src}
          alt=""
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(src)}
        />
      ) : (
        <Music2 aria-hidden="true" strokeWidth={1.2} />
      )}
    </div>
  );
}
export function Loading({ label = 'Loading library…' }: { label?: string }) {
  return (
    <div className="state">
      <LoaderCircle className="spin" size={22} />
      <span>{label}</span>
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <Music2 size={28} strokeWidth={1.2} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <AlertCircle size={21} />
      <p>{error instanceof Error ? error.message : 'Cannot load this part of the library.'}</p>
      {retry && (
        <button className="button secondary" onClick={retry}>
          <RefreshCw size={14} />
          Try again
        </button>
      )}
    </div>
  );
}
export function SkeletonAlbums() {
  return (
    <div className="album-grid" aria-label="Loading albums">
      {Array.from({ length: 12 }, (_, i) => (
        <div key={i} className="skeleton-album">
          <div className="skeleton aspect-square" />
          <div className="skeleton h-3 mt-4 w-3/4" />
          <div className="skeleton h-2 mt-2 w-1/2" />
        </div>
      ))}
    </div>
  );
}
export function formatTime(seconds = 0) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}
export function formatDuration(seconds = 0) {
  return seconds >= 3600
    ? `${Math.floor(seconds / 3600)} hr ${Math.floor((seconds % 3600) / 60)} min`
    : `${Math.round(seconds / 60)} min`;
}
