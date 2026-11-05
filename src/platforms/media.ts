import type { Track } from '../types/music';
import type { Preferences } from '../types/app';
/** Optional platform media routing. The desktop uses its original Rust loopback bridge. */
export const mediaAdapter: {
  track?: (track: Track) => string | undefined;
  cover?: (id: string) => string | undefined;
  quality?: (track: Track) => Preferences['streamQuality'] | undefined;
  processing?: boolean;
  loadCover?: (id: string, size: number) => Promise<string>;
} = {};
