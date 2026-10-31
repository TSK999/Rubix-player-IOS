import { BUILTIN_THEMES, type Theme, type ThemeColors } from '../../types/experience';
import type { Preferences } from '../../types/app';

export const COLOR_KEYS: (keyof ThemeColors)[] = [
  'background',
  'sidebar',
  'surface',
  'border',
  'accent',
  'hover',
  'text',
  'textMuted',
  'progress',
  'visualizer',
];
export const CSS_NAMES: Record<keyof ThemeColors, string> = {
  background: 'bg',
  sidebar: 'sidebar',
  surface: 'surface',
  border: 'border',
  accent: 'accent',
  hover: 'hover',
  text: 'text',
  textMuted: 'text-muted',
  progress: 'progress',
  visualizer: 'visualizer',
};
export const colorValid = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
function luminance(color: string) {
  const c = [1, 3, 5]
    .map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
}
export function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function validateTheme(value: unknown): Theme {
  if (!value || typeof value !== 'object') throw Error('Invalid theme.');
  const t = value as Theme;
  if (
    typeof t.id !== 'string' ||
    !/^[-a-z0-9]{1,80}$/i.test(t.id) ||
    typeof t.name !== 'string' ||
    !t.name.trim() ||
    t.name.length > 40 ||
    !t.colors ||
    typeof t.colors !== 'object' ||
    Object.keys(t.colors).length !== COLOR_KEYS.length ||
    COLOR_KEYS.some((k) => !colorValid(t.colors[k]))
  )
    throw Error('Themes require a name and six-digit hexadecimal colors.');
  const c = t.colors;
  if (
    [c.background, c.sidebar, c.surface, c.hover].some(
      (bg) => contrast(c.text, bg) < 4.5 || contrast(c.textMuted, bg) < 4.5,
    ) ||
    [c.accent, c.progress, c.visualizer].some((color) => contrast(color, c.background) < 3)
  )
    throw Error('Increase contrast: text needs 4.5:1 and accents need 3:1 against the background.');
  return {
    id: t.id,
    name: t.name.trim(),
    colors: Object.fromEntries(COLOR_KEYS.map((k) => [k, t.colors[k]])) as unknown as ThemeColors,
  };
}
export function resolveTheme(preferences?: Pick<Preferences, 'experience'> | null): Theme {
  const appearance = preferences?.experience?.appearance;
  const preset = BUILTIN_THEMES.find((t) => t.id === appearance?.activeTheme);
  if (preset) return preset;
  try {
    const theme = appearance?.themes?.find((t) => t.id === appearance.activeTheme);
    if (theme) return validateTheme(theme);
  } catch {
    /* Invalid saved/imported colors use the application's default theme. */
  }
  return BUILTIN_THEMES[0];
}
export interface LaunchTheme {
  theme: Theme;
  background: string;
  text: string;
  textMuted: string;
}
export function resolveLaunchTheme(
  preferences?: Pick<Preferences, 'experience'> | null,
): LaunchTheme {
  const theme = resolveTheme(preferences);
  const wallpaper = preferences?.experience?.fullscreen?.layout?.background;
  const background =
    wallpaper &&
    ['solid', 'image', 'animated'].includes(wallpaper.mode) &&
    colorValid(wallpaper.color)
      ? wallpaper.color
      : theme.colors.background;
  const fallback =
    contrast('#191919', background) >= contrast('#F2F0EC', background) ? '#191919' : '#F2F0EC';
  return {
    theme,
    background,
    text: contrast(theme.colors.text, background) >= 4.5 ? theme.colors.text : fallback,
    textMuted:
      contrast(theme.colors.textMuted, background) >= 4.5 ? theme.colors.textMuted : fallback,
  };
}
