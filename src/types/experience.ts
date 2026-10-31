import presets from '../services/theme/presets.json' with { type: 'json' };
export interface ThemeColors {
  background: string;
  sidebar: string;
  surface: string;
  border: string;
  accent: string;
  hover: string;
  text: string;
  textMuted: string;
  progress: string;
  visualizer: string;
}
export interface Theme {
  id: string;
  name: string;
  colors: ThemeColors;
}
export const BUILTIN_THEMES: Theme[] = presets;
export type BackgroundMode = 'default' | 'artwork' | 'solid' | 'image' | 'animated';
export interface BackgroundPreferences {
  mode: BackgroundMode;
  asset: string | null;
  color: string;
  fit: 'cover' | 'contain' | 'stretch';
  position: 'center' | 'top' | 'bottom' | 'custom';
  x: number;
  y: number;
  blur: number;
  brightness: number;
  dimming: number;
  saturation: number;
  opacity: number;
  paused: boolean;
}
export interface ControlVisibility {
  volume: boolean;
  queue: boolean;
  speed: boolean;
  equalizer: boolean;
  reverb: boolean;
  visualizer: boolean;
  audioInfo: boolean;
}
export interface FullscreenLayout {
  kind: 'minimal' | 'artwork' | 'spectrum' | 'animated';
  background: BackgroundPreferences;
  artworkSize: number;
  artworkRadius: number;
  artworkPosition: 'left' | 'center' | 'right';
  textAlign: 'left' | 'center' | 'right';
  visualizerPosition: 'above' | 'below';
  visualizerHeight: number;
  controls: ControlVisibility;
}
export interface VisualizerPreset {
  visualizerEnabled: boolean;
  visualizerMode: 'spectrum' | 'waveform' | 'minimal';
  sensitivity: number;
  attack: number;
  decay: number;
  peaks: boolean;
  colorMode: 'artwork' | 'amber' | 'theme' | 'custom' | 'multicolor';
  customColor: string;
  palette: string[];
  useThemeColor: boolean;
}
export interface FullscreenPreset {
  id: string;
  name: string;
  layout: FullscreenLayout;
  visualizer: VisualizerPreset;
}
export interface DiscordPreferences {
  enabled: boolean;
  applicationId: string;
  iconAsset: string;
}
export interface ExperiencePreferences {
  appearance: { activeTheme: string; themes: Theme[] };
  fullscreen: {
    layout: FullscreenLayout;
    shortcut: 'F11' | 'Ctrl+Shift+F' | 'Ctrl+Alt+F';
    autoHide: boolean;
    hideAfter: number;
    activePreset: string;
    presets: FullscreenPreset[];
  };
  discord: DiscordPreferences;
}
export function defaultLayout(kind: FullscreenLayout['kind'] = 'artwork'): FullscreenLayout {
  return {
    kind,
    background: {
      mode: kind === 'animated' ? 'animated' : 'default',
      asset: null,
      color: '#191919',
      fit: 'cover',
      position: 'center',
      x: 50,
      y: 50,
      blur: 0,
      brightness: 70,
      dimming: 45,
      saturation: 100,
      opacity: 100,
      paused: false,
    },
    artworkSize: kind === 'spectrum' ? 220 : 420,
    artworkRadius: 6,
    artworkPosition: kind === 'minimal' ? 'center' : 'left',
    textAlign: kind === 'minimal' ? 'center' : 'left',
    visualizerPosition: 'below',
    visualizerHeight: kind === 'spectrum' ? 320 : 130,
    controls: {
      volume: true,
      queue: true,
      speed: true,
      equalizer: true,
      reverb: true,
      visualizer: kind !== 'minimal',
      audioInfo: kind === 'spectrum',
    },
  };
}
export function defaultExperience(): ExperiencePreferences {
  return {
    appearance: { activeTheme: 'amber', themes: [] },
    fullscreen: {
      layout: defaultLayout(),
      shortcut: 'F11',
      autoHide: false,
      hideAfter: 5,
      activePreset: 'artwork',
      presets: [],
    },
    discord: { enabled: false, applicationId: '', iconAsset: '' },
  };
}
export const EXPERIENCE_DEFAULTS = defaultExperience();
