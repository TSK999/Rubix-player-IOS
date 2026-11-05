import { useState, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useApp, coverUrl } from '../../stores/app';
import { usePlayback, currentTrack } from '../../stores/playback';
import { native } from '../../services/navidrome/api';
import type { BackgroundPreferences } from '../../types/experience';
interface Asset {
  id: string;
  path: string;
  posterPath: string;
  animated: boolean;
  width: number;
  height: number;
  frames: number;
}
export function BackgroundView({
  preferences,
  preview = false,
}: {
  preferences: BackgroundPreferences;
  preview?: boolean;
}) {
  const artwork = usePlayback((s) => currentTrack(s)?.coverArt),
    revision = useApp((s) => s.artworkRevision),
    visible = useApp((s) => s.windowVisible);
  const asset = useQuery({
    queryKey: ['background', preferences.asset],
    queryFn: () => native<Asset>('background_info', { id: preferences.asset }),
    enabled: !!preferences.asset && ['image', 'animated'].includes(preferences.mode),
    staleTime: Infinity,
    retry: false,
  });
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [preferences.asset, artwork, preferences.mode, revision]);
  const p = preferences,
    src =
      p.mode === 'artwork'
        ? coverUrl(artwork, 1200)
        : asset.data && ['image', 'animated'].includes(p.mode)
          ? convertFileSrc(asset.data.path)
          : undefined;
  const position = p.position === 'custom' ? `${p.x}% ${p.y}%` : p.position;
  const style = {
    objectFit: p.fit === 'stretch' ? 'fill' : p.fit,
    objectPosition: position,
    filter: `blur(${p.blur}px) brightness(${p.brightness}%) saturate(${p.saturation}%)`,
    opacity: p.opacity / 100,
  } as React.CSSProperties;
  return (
    <div
      className={`player-background ${preview ? 'background-preview' : ''}`}

      aria-label={preview ? 'Background preview' : undefined}
    >
      {p.mode === 'solid' && (
        <div
          className="solid-background"
          style={{ background: p.color, filter: style.filter, opacity: style.opacity }}
        />
      )}
      {!failed &&
        src &&
        (asset.data?.animated && p.mode === 'animated' ? (
          <AnimatedGif
            key={src}
            src={src}
            poster={convertFileSrc(asset.data.posterPath)}
            paused={p.paused || !visible}
            style={style}
            onError={() => setFailed(true)}
          />
        ) : (
          <img src={src} alt="" style={style} onError={() => setFailed(true)} />
        ))}
      <div
        className="background-dimmer"
        style={{ opacity: p.mode === 'default' ? 0 : p.dimming / 100 }}
      />
      {((asset.isError && ['image', 'animated'].includes(p.mode)) || failed) && (
        <span className="background-error">Background unavailable. Choose the image again.</span>
      )}
      {preview && !src && ['animated', 'image'].includes(p.mode) && (
        <span className="background-error">Choose a background image.</span>
      )}
    </div>
  );
}
function AnimatedGif({
  src,
  poster,
  paused,
  style,
  onError,
}: {
  src: string;
  poster: string;
  paused: boolean;
  style: React.CSSProperties;
  onError: () => void;
}) {
  const surface = useRef<HTMLDivElement>(null),
    worker = useRef<Worker | null>(null),
    [fallback, setFallback] = useState(false),
    [motion, setMotion] = useState(false),
    [inView, setInView] = useState(true),
    [hidden, setHidden] = useState(document.hidden);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)'),
      change = () => setMotion(media.matches),
      visibility = () => setHidden(document.hidden);
    change();
    media.addEventListener('change', change);
    document.addEventListener('visibilitychange', visibility);
    const observer = new IntersectionObserver((entries) =>
      setInView(entries[0]?.isIntersecting ?? true),
    );
    if (surface.current) observer.observe(surface.current);
    return () => {
      media.removeEventListener('change', change);
      document.removeEventListener('visibilitychange', visibility);
      observer.disconnect();
    };
  }, []);
  const stopped = paused || motion || hidden || !inView;
  useEffect(() => {
    const container = surface.current;
    if (!container) return;
    const element = document.createElement('canvas');
    container.appendChild(element);
    if (!('transferControlToOffscreen' in element) || typeof Worker === 'undefined') {
      element.remove();
      setFallback(true);
      return;
    }
    let alive = true;
    const controller = new AbortController();
    let task: Worker;
    try {
      task = new Worker(new URL('../../services/fullscreen/gif.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.current = task;
      task.onmessage = (e) => {
        if (e.data.error && alive) {
          task.terminate();
          worker.current = null;
          setFallback(true);
        }
      };
      task.onerror = () => {
        if (alive) {
          task.terminate();
          worker.current = null;
          setFallback(true);
        }
      };
      const offscreen = element.transferControlToOffscreen();
      task.postMessage({ type: 'canvas', canvas: offscreen }, [offscreen]);
      void fetch(src, { signal: controller.signal, mode: 'cors', credentials: 'omit' })
        .then((r) => {
          if (!r.ok) throw Error();
          return r.arrayBuffer();
        })
        .then((buffer) => {
          if (alive) task.postMessage({ type: 'load', buffer }, [buffer]);
        })
        .catch(() => {
          if (alive) onError();
        });
    } catch {
      setFallback(true);
    }
    return () => {
      alive = false;
      controller.abort();
      task?.terminate();
      worker.current = null;
      element.remove();
    };
  }, [src]);
  useEffect(() => {
    worker.current?.postMessage({ type: 'pause', paused: stopped });
  }, [stopped, fallback]);
  if (fallback) return <img src={stopped ? poster : src} alt="" style={style} onError={onError} />;
  return (
    <div
      ref={surface}
      className="gif-background"
      role="img"
      style={style}
      aria-label={stopped ? 'Paused animated background' : 'Animated background'}
    />
  );
}
