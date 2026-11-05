export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
export interface EqPreset {
  id: string;
  name: string;
  gains: number[];
  preamp: number;
}
export interface AudioPreferences {
  speed: number;
  preservePitch: boolean;
  reverbEnabled: boolean;
  reverbMix: number;
  reverbPreset: 'room' | 'ambient';
  eqEnabled: boolean;
  gains: number[];
  preamp: number;
  preset: string;
  customPresets: EqPreset[];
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
export const BUILTIN_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Flat', gains: Array(10).fill(0), preamp: 0 },
  { id: 'bass', name: 'Bass Boost', gains: [6, 5, 3, 1, 0, 0, 0, 0, 0, 0], preamp: -8 },
  { id: 'vocal', name: 'Vocal', gains: [-3, -2, -1, 0, 2, 3, 3, 1, 0, -1], preamp: -6 },
  { id: 'treble', name: 'Treble Boost', gains: [0, 0, 0, 0, 0, 0, 1, 3, 5, 5], preamp: -8 },
  { id: 'warm', name: 'Warm', gains: [3, 3, 2, 1, 0, 0, -1, -2, -2, -3], preamp: -6 },
];
export function defaultAudioPreferences(): AudioPreferences {
  return {
    speed: 1,
    preservePitch: false,
    reverbEnabled: false,
    reverbMix: 25,
    reverbPreset: 'room',
    eqEnabled: false,
    gains: Array(10).fill(0),
    preamp: 0,
    preset: 'flat',
    customPresets: [],
    visualizerEnabled: true,
    visualizerMode: 'spectrum',
    sensitivity: 1,
    attack: 35,
    decay: 240,
    peaks: false,
    colorMode: 'artwork',
    customColor: '#F0A63C',
    palette: ['#F0A63C', '#83B9B2', '#B798C3'],
    useThemeColor: false,
  };
}
export interface DeliveryInfo {
  trackId: string;
  requestQuality: string;
  contentType: string;
  codec?: string;
  sampleRate?: number;
  bitDepth?: number;
  channels?: number;
  frameBitrate?: number;
  duration?: number;
}
