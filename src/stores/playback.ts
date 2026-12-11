import { create } from 'zustand';
import type { QueueEntry } from '../services/playback/queue';
import type { Track } from '../types/music';
import type { Preferences } from '../types/app';

export interface PlaybackState {
  playbackSessionId?: string;
  lastCompletedSessionId?: string;
  listenedSeconds?: number;
  queue: QueueEntry[];
  index: number;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'stopped' | 'error';
  time: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';
  error: string | null;
  recent: Track[];
  quality: Preferences['streamQuality'];
}
export const usePlayback = create<PlaybackState>(() => ({
  queue: [],
  index: -1,
  status: 'idle',
  time: 0,
  duration: 0,
  volume: 0.75,
  shuffle: false,
  repeat: 'off',
  error: null,
  recent: [],
  quality: 'original',
}));
export const currentTrack = (state: PlaybackState) => state.queue[state.index]?.track;
