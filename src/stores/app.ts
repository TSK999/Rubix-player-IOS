import { create } from 'zustand';
import type { Preferences, Route, Snapshot } from '../types/app';
import { connection, queryClient } from '../services/navidrome/api';
import { defaultAudioPreferences, type AudioPreferences } from '../types/audio';
import { clearPalettes } from '../services/artwork/palette';
import { defaultExperience, type ExperiencePreferences, type Theme } from '../types/experience';
import { mediaAdapter } from '../platforms/media';

interface AppStore {
  snapshot: Snapshot | null;
  booting: boolean;
  startupError: string | null;
  route: Route;
  history: Route[];
  queueOpen: boolean;
  expanded: boolean;
  audioPanel: boolean;
  audioTab: 'equalizer' | 'visualizer' | 'info' | 'speed' | 'reverb';
  artworkRevision: number;
  toast: { id: number; message: string } | null;
  applySnapshot: (snapshot: Snapshot, booting?: boolean) => void;
  navigate: (route: Route) => void;
  back: () => void;
  notify: (message: string) => void;
  updatePreferences: (patch: Partial<Preferences>) => Promise<void>;
  updateAudio: (patch: Partial<AudioPreferences>) => Promise<void>;
  previewAudio: (patch: Partial<AudioPreferences>) => void;
  fullscreen: boolean;
  windowVisible: boolean;
  themePreview: Theme | null;
  settingsCategory: 'appearance' | 'player' | 'audio' | 'integrations' | 'advanced';
  updateExperience: (patch: Partial<ExperiencePreferences>) => Promise<void>;
  previewExperience: (patch: Partial<ExperiencePreferences>) => void;
}

function normalizeAudio(audio: Partial<AudioPreferences>) {
  const next = { ...defaultAudioPreferences(), ...audio };
  if (next.colorMode === 'amber') next.colorMode = 'theme';
  return next;
}
let preferenceWrite = Promise.resolve();
export const useApp = create<AppStore>((set, get) => ({
  snapshot: null,
  booting: true,
  startupError: null,
  route: { page: 'home' },
  history: [],
  queueOpen: false,
  expanded: false,
  audioPanel: false,
  fullscreen: false,
  windowVisible: true,
  themePreview: null,
  settingsCategory: 'appearance',
  audioTab: 'equalizer',
  artworkRevision: 0,
  toast: null,
  applySnapshot: (snapshot, booting = false) =>
    set({
      snapshot: {
        ...snapshot,
        preferences: {
          ...snapshot.preferences,
          audio: normalizeAudio(snapshot.preferences.audio),
          experience: { ...defaultExperience(), ...snapshot.preferences.experience },
        },
      },
      booting,
      startupError: null,
      ...(snapshot.connected && snapshot.restoreError
        ? { toast: { id: Date.now(), message: snapshot.restoreError } }
        : {}),
    }),
  navigate: (route) =>
    set((state) => ({
      route,
      history: [...state.history.slice(-30), state.route],
      expanded: false,
    })),
  back: () =>
    set((state) => ({
      route: state.history.at(-1) ?? { page: 'home' },
      history: state.history.slice(0, -1),
    })),
  notify: (message) => set({ toast: { id: Date.now(), message } }),
  updatePreferences: async (patch) => {
    const snapshot = get().snapshot;
    if (!snapshot) return;
    const preferences = { ...snapshot.preferences, ...patch };
    if (patch.audio) preferences.audio = normalizeAudio(patch.audio);
    set({ snapshot: { ...snapshot, preferences } });
    // Serial writes preserve the latest slider/appearance state even when IPC completes out of order.
    const write = preferenceWrite
      .catch(() => {})
      .then(() => connection.savePreferences(preferences));
    preferenceWrite = write;
    try {
      await write;
    } catch (error) {
      get().notify(messageOf(error));
      throw error;
    }
  },
  updateAudio: (patch) => {
    const snapshot = get().snapshot;
    if (!snapshot) return Promise.resolve();
    return get().updatePreferences({
      audio: { ...defaultAudioPreferences(), ...snapshot.preferences.audio, ...patch },
    });
  },
  updateExperience: (patch) => {
    const snapshot = get().snapshot;
    if (!snapshot) return Promise.resolve();
    return get().updatePreferences({
      experience: { ...defaultExperience(), ...snapshot.preferences.experience, ...patch },
    });
  },
  previewExperience: (patch) =>
    set((state) =>
      state.snapshot
        ? {
            snapshot: {
              ...state.snapshot,
              preferences: {
                ...state.snapshot.preferences,
                experience: {
                  ...defaultExperience(),
                  ...state.snapshot.preferences.experience,
                  ...patch,
                },
              },
            },
          }
        : {},
    ),
  previewAudio: (patch) =>
    set((state) =>
      state.snapshot
        ? {
            snapshot: {
              ...state.snapshot,
              preferences: {
                ...state.snapshot.preferences,
                audio: {
                  ...defaultAudioPreferences(),
                  ...state.snapshot.preferences.audio,
                  ...patch,
                },
              },
            },
          }
        : {},
    ),
}));

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Operation failed. Try again.';
}

export async function refreshLibrary() {
  await connection.clearCache();
  clearPalettes();
  useApp.setState((state) => ({ artworkRevision: state.artworkRevision + 1 }));
  await queryClient.invalidateQueries();
}

export function coverUrl(id: string | undefined, size = 600): string | undefined {
  const local = id ? mediaAdapter.cover?.(id) : undefined;
  if (local) return local;
  const base = useApp.getState().snapshot?.mediaBaseUrl;
  return id && base
    ? `${base}/cover/${encodeURIComponent(id)}?size=${size}&revision=${useApp.getState().artworkRevision}`
    : undefined;
}
