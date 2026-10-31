import type { Preferences } from '../types/app';
import { defaultAudioPreferences } from '../types/audio';
import { defaultExperience } from '../types/experience';
import { validateTheme, colorValid } from '../services/theme/resolve';

export function webDefaults(): Preferences {
  const experience = defaultExperience();
  return {
    volume: 0.75,
    streamQuality: 'original',
    compact: false,
    interfaceScale: 1,
    minimizeToTray: false,
    sidebarCollapsed: false,
    preloadNext: false,
    audio: defaultAudioPreferences(),
    experience,
  };
}
const bounded = (v: unknown, lo: number, hi: number, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
/** Shared ordinary-preference schema; platform storage and credentials stay separate. */
export function cleanPreferences(value: unknown): Preferences {
  const d = webDefaults();
  if (!value || typeof value !== 'object') return d;
  const p = value as Preferences,
    a = p.audio ?? d.audio,
    e = p.experience ?? d.experience;
  const themes = Array.isArray(e.appearance?.themes)
    ? e.appearance.themes.slice(0, 32).flatMap((t) => {
        try {
          return [validateTheme(t)];
        } catch {
          return [];
        }
      })
    : d.experience.appearance.themes;
  const appearance = {
    activeTheme:
      typeof e.appearance?.activeTheme === 'string'
        ? e.appearance.activeTheme
        : d.experience.appearance.activeTheme,
    themes,
  };
  const baseBackground = d.experience.fullscreen.layout.background,
    b = e.fullscreen?.layout?.background ?? baseBackground;
  const background = {
    ...baseBackground,
    mode: ['default', 'artwork', 'solid', 'image', 'animated'].includes(b.mode)
      ? b.mode
      : 'default',
    asset: typeof b.asset === 'string' && /^[a-z0-9-]{1,80}$/i.test(b.asset) ? b.asset : null,
    color: colorValid(b.color) ? b.color : baseBackground.color,
    fit: ['cover', 'contain', 'stretch'].includes(b.fit) ? b.fit : 'cover',
    position: ['center', 'top', 'bottom', 'custom'].includes(b.position) ? b.position : 'center',
    x: bounded(b.x, 0, 100, 50),
    y: bounded(b.y, 0, 100, 50),
    blur: bounded(b.blur, 0, 40, 0),
    brightness: bounded(b.brightness, 0, 200, 70),
    dimming: bounded(b.dimming, 0, 100, 45),
    saturation: bounded(b.saturation, 0, 200, 100),
    opacity: bounded(b.opacity, 0, 100, 100),
    paused: b.paused === true,
  } as typeof baseBackground;
  return {
    ...d,
    volume: bounded(p.volume, 0, 1, 0.75),
    streamQuality: ['original', '320', '192', '128'].includes(p.streamQuality)
      ? p.streamQuality
      : 'original',
    preloadNext: p.preloadNext === true,
    audio: {
      ...d.audio,
      ...Object.fromEntries(
        [
          'eqEnabled',
          'visualizerEnabled',
          'peaks',
          'preservePitch',
          'reverbEnabled',
          'useThemeColor',
        ].map((k) => [
          k,
          typeof a[k as keyof typeof a] === 'boolean'
            ? a[k as keyof typeof a]
            : d.audio[k as keyof typeof a],
        ]),
      ),
      speed: Math.round(bounded(a.speed, 0.5, 1.5, 1) * 20) / 20,
      gains: Array.from({ length: 10 }, (_, i) => bounded(a.gains?.[i], -12, 12, 0)),
      preamp: bounded(a.preamp, -24, 0, 0),
      reverbMix: bounded(a.reverbMix, 0, 100, 25),
      reverbPreset: a.reverbPreset === 'ambient' ? 'ambient' : 'room',
      sensitivity: bounded(a.sensitivity, 0.25, 3, 1),
      attack: bounded(a.attack, 5, 200, 40),
      decay: bounded(a.decay, 50, 1000, 300),
      visualizerMode: ['spectrum', 'waveform', 'minimal'].includes(a.visualizerMode)
        ? a.visualizerMode
        : 'spectrum',
      colorMode: ['artwork', 'theme', 'custom', 'multicolor'].includes(a.colorMode)
        ? a.colorMode
        : 'artwork',
      customColor: colorValid(a.customColor) ? a.customColor : d.audio.customColor,
      palette:
        Array.isArray(a.palette) && a.palette.length >= 3
          ? a.palette.filter(colorValid).slice(0, 5)
          : d.audio.palette,
      customPresets: Array.isArray(a.customPresets)
        ? a.customPresets
            .filter(
              (x) =>
                x &&
                typeof x.id === 'string' &&
                typeof x.name === 'string' &&
                Array.isArray(x.gains) &&
                x.gains.length === 10 &&
                x.gains.every(
                  (n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 12,
                ) &&
                Number.isFinite(x.preamp) &&
                x.preamp >= -24 &&
                x.preamp <= 0,
            )
            .slice(0, 32)
            .map((x) => ({
              id: x.id.slice(0, 80),
              name: x.name.slice(0, 40),
              gains: [...x.gains],
              preamp: x.preamp,
            }))
        : [],
      preset: typeof a.preset === 'string' ? a.preset : 'flat',
    },
    experience: {
      ...d.experience,
      appearance,
      fullscreen: {
        ...d.experience.fullscreen,
        layout: { ...d.experience.fullscreen.layout, background },
      },
    },
  };
}
