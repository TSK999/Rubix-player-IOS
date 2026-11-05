import { useEffect, useRef, useState } from 'react';
import { usePlayback, currentTrack } from '../../stores/playback';
import { useApp, coverUrl } from '../../stores/app';
import { audioGraph } from '../../services/playback/audioGraph';
import { envelope, logBins, spectrumLevel } from '../../services/playback/analysis';
import { artworkPalette } from '../../services/artwork/palette';
import { cssColor, fromHex, mix, paletteColor, type RGB } from '../../services/artwork/colors';
import { defaultAudioPreferences, type AudioPreferences } from '../../types/audio';
import { currentTheme } from '../../services/theme/themes';
const defaults = defaultAudioPreferences();

export function Visualizer({ minimal = false }: { minimal?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const settings = useApp((state) => state.snapshot?.preferences.audio ?? defaults);
  const server = useApp((state) => state.snapshot?.server);
  const revision = useApp((state) => state.artworkRevision);
  useApp((state) => state.snapshot?.preferences.experience?.appearance);
  const preview = useApp((state) => state.themePreview),
    windowVisible = useApp((state) => state.windowVisible);
  const theme = preview ?? currentTheme(),
    fallback = theme.colors.accent;
  const background = useRef(theme.colors.background);
  background.current = theme.colors.background;
  const artwork = usePlayback((state) => currentTrack(state)?.coverArt);
  const trackKey = usePlayback((state) => state.queue[state.index]?.key);
  const playing = usePlayback((state) => state.status === 'playing');
  const [palette, setPalette] = useState<RGB[]>([fromHex(fallback)]);
  const colors = useRef({
    previous: [fromHex(fallback)] as RGB[],
    target: [fromHex(fallback)] as RGB[],
    started: 0,
  });
  const current = useRef<AudioPreferences>(settings);
  current.current = settings;
  useEffect(() => {
    let cancelled = false;
    if (settings.colorMode === 'amber' || settings.colorMode === 'theme') {
      setPalette([fromHex(fallback)]);
      return;
    }
    if (settings.colorMode === 'custom') {
      setPalette([
        fromHex(settings.useThemeColor ? theme.colors.visualizer : settings.customColor),
      ]);
      return;
    }
    if (settings.colorMode === 'multicolor') {
      setPalette(settings.palette.map(fromHex));
      return;
    }
    const url = coverUrl(artwork, 300);
    if (!url || !settings.visualizerEnabled) {
      setPalette([fromHex(fallback)]);
      return;
    }
    void artworkPalette(`${server?.url}:${server?.username}:${artwork}`, url).then((result) => {
      if (!cancelled) setPalette(result.length ? result : [fromHex(fallback)]);
    });
    return () => {
      cancelled = true;
    };
  }, [
    artwork,
    server,
    revision,
    settings.colorMode,
    settings.customColor,
    settings.visualizerEnabled,
    settings.useThemeColor,
    settings.palette,
    fallback,
    theme.colors.visualizer,
  ]);
  useEffect(() => {
    const now = performance.now(),
      old = colors.current;
    const t = Math.min(1, (now - old.started) / 500);
    colors.current = {
      previous: Array.from({ length: 5 }, (_, i) =>
        mix(paletteColor(old.previous, i / 4), paletteColor(old.target, i / 4), t),
      ),
      target: palette,
      started: now,
    };
  }, [palette]);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;
    let frame = 0,
      width = 0,
      height = 0,
      visible = true,
      last = 0;
    let bins: ReturnType<typeof logBins> = [],
      sampleRate = 0;
    const count = minimal ? 48 : 64;
    const levels = new Float32Array(count),
      peaks = new Float32Array(count),
      held = new Float32Array(count);
    function resize() {
      const box = canvas!.getBoundingClientRect(),
        ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = box.width;
      height = box.height;
      canvas!.width = Math.max(1, Math.round(width * ratio));
      canvas!.height = Math.max(1, Math.round(height * ratio));
      context!.setTransform(ratio, 0, 0, ratio, 0, 0);
      clear();
    }
    function clear() {
      context!.fillStyle = background.current;
      context!.fillRect(0, 0, width, height);
    }
    function tick(now: number) {
      frame = 0;
      if (
        !playing ||
        !visible ||
        !windowVisible ||
        document.hidden ||
        !current.current.visualizerEnabled
      ) {
        clear();
        return;
      }
      if (now - last < 1000 / 30) {
        frame = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(100, last ? now - last : 33);
      last = now;
      const sample = audioGraph.sample(now);
      clear();
      if (sample) {
        const settings = current.current,
          mode = minimal ? 'minimal' : settings.visualizerMode;
        const transition = colors.current,
          t = Math.min(1, Math.max(0, (now - transition.started) / 500));
        const ease = t * t * (3 - 2 * t);
        const color = (position: number) =>
          cssColor(
            mix(
              paletteColor(transition.previous, position),
              paletteColor(transition.target, position),
              ease,
            ),
          );
        if (mode === 'waveform') {
          const points = Math.min(512, Math.max(64, Math.round(width))),
            samples = sample.waveform;
          context!.lineWidth = 1.5;
          for (let group = 0; group < 4; group++) {
            context!.beginPath();
            context!.strokeStyle = color(group / 3);
            const start = Math.floor((group * points) / 4),
              end = Math.ceil(((group + 1) * points) / 4);
            for (let i = start; i <= end; i++) {
              const value = Math.max(
                -1,
                Math.min(
                  1,
                  samples[Math.min(samples.length - 1, Math.floor((i / points) * samples.length))] *
                    settings.sensitivity,
                ),
              );
              const x = (i / points) * width,
                y = height / 2 - value * height * 0.44;
              if (i === start) context!.moveTo(x, y);
              else context!.lineTo(x, y);
            }
            context!.stroke();
          }
        } else {
          if (sampleRate !== sample.sampleRate) {
            bins = logBins(count, sample.sampleRate, sample.fftSize);
            sampleRate = sample.sampleRate;
          }
          const gap = minimal ? 1 : 2,
            step = width / count,
            barWidth = Math.max(1, step - gap);
          for (let i = 0; i < count; i++) {
            const target = spectrumLevel(
              sample.frequency,
              bins[i][0],
              bins[i][1],
              settings.sensitivity,
            );
            levels[i] = envelope(levels[i], target, dt, settings.attack, settings.decay);
            const barHeight = levels[i] * (height - 5);
            context!.fillStyle = color(i / (count - 1));
            if (barHeight > 0.25)
              context!.fillRect(i * step, height - barHeight, barWidth, barHeight);
            if (settings.peaks && !minimal) {
              if (levels[i] >= peaks[i]) {
                peaks[i] = levels[i];
                held[i] = 300;
              } else if (held[i] > 0) held[i] -= dt;
              else peaks[i] = Math.max(levels[i], peaks[i] - dt / 1300);
              if (peaks[i] > 0.01)
                context!.fillRect(i * step, height - peaks[i] * (height - 5) - 3, barWidth, 1);
            }
          }
        }
      }
      frame = requestAnimationFrame(tick);
    }
    function run() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      if (playing && visible && windowVisible && !document.hidden && settings.visualizerEnabled)
        frame = requestAnimationFrame(tick);
      else clear();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const visibility = new IntersectionObserver((entries) => {
      visible = entries[0]?.isIntersecting ?? true;
      run();
    });
    visibility.observe(canvas);
    document.addEventListener('visibilitychange', run);
    resize();
    run();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      visibility.disconnect();
      document.removeEventListener('visibilitychange', run);
      clear();
    };
  }, [
    playing,
    minimal,
    trackKey,
    windowVisible,
    settings.visualizerEnabled,
    settings.visualizerMode,
  ]);
  if (!settings.visualizerEnabled) return null;
  return (
    <canvas
      ref={ref}
      className={`audio-visualizer ${minimal ? 'minimal-visualizer' : ''}`}
      aria-label={
        minimal ? 'Minimal audio spectrum' : `${settings.visualizerMode} audio visualizer`
      }
      role="img"
    />
  );
}
