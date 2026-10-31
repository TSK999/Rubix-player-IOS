import { useEffect, useState } from 'react';
import { coverUrl, useApp } from '../stores/app';
import { currentTrack, usePlayback } from '../stores/playback';
import { accountKey } from '../platforms/web/adapter';
import { stored, type BackgroundRecord } from '../platforms/web/storage';
import type { BackgroundPreferences } from '../types/experience';
export function MobileBackground({ preferences: p }: { preferences: BackgroundPreferences }) {
  const id = usePlayback((s) => currentTrack(s)?.coverArt),
    visible = useApp((s) => s.windowVisible);
  const [asset, setAsset] = useState<{ src: string; poster: string; animated: boolean }>(),
    [failed, setFailed] = useState(false),
    [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = matchMedia('(prefers-reduced-motion: reduce)'),
      on = () => setReduced(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    setAsset(undefined);
    setFailed(false);
    if (!p.asset || !['image', 'animated'].includes(p.mode)) return;
    let live = true;
    const urls: string[] = [];
    void stored<BackgroundRecord>('backgrounds', p.asset)
      .then((r) => {
        if (!live) return;
        if (!r || r.namespace !== accountKey()) {
          setFailed(true);
          return;
        }
        const src = URL.createObjectURL(r.blob),
          poster = URL.createObjectURL(r.poster);
        urls.push(src, poster);
        setAsset({ src, poster, animated: r.animated });
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [p.asset, p.mode]);
  const paused = p.paused || !visible || reduced;
  const src =
    p.mode === 'artwork'
      ? coverUrl(id, 1000)
      : asset
        ? asset.animated && (paused || p.mode === 'image')
          ? asset.poster
          : asset.src
        : undefined;
  return (
    <div className="player-background mobile-background" aria-hidden="true">
      {p.mode === 'solid' && (
        <div
          className="solid-background"
          style={{
            background: p.color,
            opacity: p.opacity / 100,
            filter: `brightness(${p.brightness}%) saturate(${p.saturation}%)`,
          }}
        />
      )}
      {src && !failed && (
        <img
          alt=""
          src={src}
          onError={() => setFailed(true)}
          style={{
            objectFit: p.fit === 'stretch' ? 'fill' : p.fit,
            objectPosition: p.position === 'custom' ? `${p.x}% ${p.y}%` : p.position,
            filter: `blur(${p.blur}px) brightness(${p.brightness}%) saturate(${p.saturation}%)`,
            opacity: p.opacity / 100,
          }}
        />
      )}
      <div
        className="background-dimmer"
        style={{ opacity: p.mode === 'default' ? 0 : p.dimming / 100 }}
      />
      {failed && (
        <span className="background-error">
          Background unavailable. Choose the file again in Settings.
        </span>
      )}
    </div>
  );
}
