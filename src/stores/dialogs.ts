import { create } from 'zustand';
import type { Track } from '../types/music';
export const useDialogs = create<{
  playlistTracks: Track[] | null;
  openPlaylist: (tracks?: Track[]) => void;
  close: () => void;
  metadataTrack: Track | null;
  openMetadata: (track: Track) => void;
  closeMetadata: () => void;
}>((set) => ({
  playlistTracks: null,
  openPlaylist: (tracks = []) => set({ playlistTracks: tracks }),
  close: () => set({ playlistTracks: null }),
  metadataTrack: null,
  openMetadata: (track) => set({ metadataTrack: track }),
  closeMetadata: () => set({ metadataTrack: null }),
}));
