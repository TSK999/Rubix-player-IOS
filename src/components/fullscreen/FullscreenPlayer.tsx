import { LyricsPanel } from '../../platforms/desktop/LyricsPanel';
import { useEffect, useRef, useState } from 'react';
import { Minimize2, ListMusic, SlidersHorizontal, Settings2 } from 'lucide-react';
import { useApp } from '../../stores/app';
import { usePlayback, currentTrack } from '../../stores/playback';
import { EXPERIENCE_DEFAULTS } from '../../types/experience';
import { setFullscreen } from '../../services/fullscreen/controller';
import { Artwork, IconButton } from '../ui';
import { Transport, SeekControl, VolumeControl } from '../PlaybackControls';
import { Visualizer } from '../audio/Visualizer';
import { Queue } from '../Queue';
import { BackgroundView } from './BackgroundView';
export function FullscreenPlayer() {
  const fullscreen = useApp(
      (s) => s.snapshot?.preferences.experience?.fullscreen ?? EXPERIENCE_DEFAULTS.fullscreen,
    ),
    audio = useApp((s) => s.snapshot?.preferences.audio),
    queue = useApp((s) => s.queueOpen),
    panel = useApp((s) => s.audioPanel);
  const track = usePlayback(currentTrack),
    layout = fullscreen.layout,
    controls = layout.controls;
  const [hidden, setHidden] = useState(false);
  const [lyrics, setLyrics] = useState(false);
  const root = useRef<HTMLElement>(null),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    dragging = useRef(false);
  const lock = useRef({ queue, panel });
  lock.current = { queue: queue || lyrics, panel };
  useEffect(() => {
    function schedule() {
      clearTimeout(timer.current);
      setHidden(false);
      if (!fullscreen.autoHide) return;
      const check = () => {
        const focused = document.activeElement;
        const active =
          dragging.current ||
          lock.current.queue ||
          lock.current.panel ||
          document.querySelector('[aria-modal="true"],[role="menu"]') ||
          focused?.matches('input,select,textarea,[contenteditable="true"],:focus-visible');
        if (active) {
          timer.current = setTimeout(check, 1000);
          return;
        }
        setHidden(true);
      };
      timer.current = setTimeout(check, fullscreen.hideAfter * 1000);
    }
    const element = root.current;
    const down = () => {
        dragging.current = true;
        schedule();
      },
      up = () => {
        dragging.current = false;
        schedule();
      };
    element?.addEventListener('pointermove', schedule);
    element?.addEventListener('pointerdown', down);
    element?.addEventListener('keydown', schedule);
    element?.addEventListener('focusin', schedule);
    window.addEventListener('pointerup', up);
    schedule();
    return () => {
      clearTimeout(timer.current);
      element?.removeEventListener('pointermove', schedule);
      element?.removeEventListener('pointerdown', down);
      element?.removeEventListener('keydown', schedule);
      element?.removeEventListener('focusin', schedule);
      window.removeEventListener('pointerup', up);
    };
  }, [fullscreen.autoHide, fullscreen.hideAfter]);
  const open = (audioTab: 'speed' | 'equalizer' | 'reverb' | 'info' | 'visualizer') => {
    setHidden(false);
    useApp.setState({ audioTab, audioPanel: true, queueOpen: false });
  };
  return (
    <section
      ref={root}
      className={`immersive-player layout-${layout.kind} artwork-${layout.artworkPosition} ${hidden && !queue && !panel ? 'controls-hidden' : ''}`}
      aria-label="Fullscreen Now Playing"
      style={
        {
          '--art-size': `${layout.artworkSize}px`,
          '--art-radius': `${layout.artworkRadius}px`,
          '--vis-height': `${layout.visualizerHeight}px`,
          '--player-text-align': layout.textAlign,
        } as React.CSSProperties
      }
    >
      <BackgroundView preferences={layout.background} />
      <header className="immersive-header secondary-controls">
        <span className="eyebrow">Now Playing</span>
        <div>
          <IconButton
            label="Fullscreen settings"
            onClick={() => {
              void setFullscreen(false).then((actual) => {
                if (actual !== false) return;
                useApp.getState().navigate({ page: 'settings' });
                useApp.setState({ settingsCategory: 'player' });
              });
            }}
          >
            <Settings2 size={18} />
          </IconButton>
          <IconButton label="Exit fullscreen" onClick={() => void setFullscreen(false)}>
            <Minimize2 size={20} />
          </IconButton>
        </div>
      </header>
      <main className="immersive-content">
        <div
          hidden={lyrics}
          className="immersive-art"
          onDoubleClick={() => void setFullscreen(false)}
        >
          <Artwork id={track?.coverArt} size={1200} eager />
        </div>
        <div className="immersive-info">
          <h1>{track?.title ?? 'No track selected'}</h1>
          {track?.artist && <p className="immersive-artist">{track.artist}</p>}
          {track?.album && <p className="secondary-text">{track.album}</p>}
          {controls.visualizer && layout.visualizerPosition === 'above' && (
            <div className="immersive-spectrum">
              <Visualizer />
            </div>
          )}
          <div className="immersive-transport">
            <SeekControl />
            <Transport large />
            {controls.volume && (
              <div className="secondary-controls">
                <VolumeControl />
              </div>
            )}
          </div>
          {lyrics && <LyricsPanel key={track?.id} />}
          <div className="immersive-tools secondary-controls">
            <button
              className="button secondary"
              aria-expanded={lyrics}
              onClick={() => {
                setHidden(false);
                setLyrics(!lyrics);
              }}
            >
              Lyrics
            </button>
            {controls.queue && (
              <button
                className="button secondary"
                onClick={() => useApp.setState({ queueOpen: !queue, audioPanel: false })}
              >
                <ListMusic size={15} />
                Queue
              </button>
            )}
            {controls.speed && (
              <button className="button secondary" onClick={() => open('speed')}>
                Speed &amp; Pitch <small>{(audio?.speed ?? 1).toFixed(2)}×</small>
              </button>
            )}
            {controls.equalizer && (
              <button className="button secondary" onClick={() => open('equalizer')}>
                <SlidersHorizontal size={14} />
                Equalizer
              </button>
            )}
            {controls.reverb && (
              <button className="button secondary" onClick={() => open('reverb')}>
                Reverb
              </button>
            )}
            <button className="button secondary" onClick={() => open('info')}>
              Audio Info
            </button>
          </div>
          {controls.audioInfo && (
            <p className="fullscreen-format secondary-controls">
              {[
                track?.suffix?.toUpperCase(),
                track?.samplingRate ? `${track.samplingRate / 1000} kHz` : null,
                track?.bitDepth ? `${track.bitDepth} bit` : null,
                track?.bitRate ? `${track.bitRate} kbps` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Source format not reported'}
            </p>
          )}
          {controls.visualizer && layout.visualizerPosition === 'below' && (
            <div className="immersive-spectrum">
              <Visualizer />
            </div>
          )}
        </div>
      </main>
      {queue && <Queue />}
    </section>
  );
}
