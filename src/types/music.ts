export interface Artist {
  id: string;
  name: string;
  albumCount?: number;
  coverArt?: string;
  starred?: string;
  album?: Album[];
}

export interface Album {
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  coverArt?: string;
  songCount?: number;
  duration?: number;
  year?: number;
  genre?: string;
  created?: string;
  starred?: string;
  playCount?: number;
  song?: Track[];
}

export interface Track {
  id: string;
  title: string;
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
  duration?: number;
  track?: number;
  discNumber?: number;
  suffix?: string;
  contentType?: string;
  bitRate?: number;
  samplingRate?: number;
  bitDepth?: number;
  channelCount?: number;
  starred?: string;
  year?: number;
  albumArtist?: string;
  albumArtists?: { id?: string; name: string }[];
  genre?: string;
  genres?: { name: string }[];
  path?: string;
}

export interface Playlist {
  id: string;
  name: string;
  owner?: string;
  songCount?: number;
  duration?: number;
  coverArt?: string;
  entry?: Track[];
}

export interface SearchResults {
  artist: Artist[];
  album: Album[];
  song: Track[];
}
export type AlbumSort =
  'newest' | 'alphabeticalByName' | 'alphabeticalByArtist' | 'byYear' | 'frequent' | 'recent';
