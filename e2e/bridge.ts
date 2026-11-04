import { type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Preferences } from '../src/types/app';
import { webDefaults } from '../src/platforms/web/preferences';
import { resolveLaunchTheme } from '../src/services/theme/resolve';

// Test fixtures are injected at the IPC boundary. Production contains no demo mode or mock library.
export async function installBridge(
  page: Page,
  connected = true,
  startupPreferences?: Preferences,
) {
  const preferences = startupPreferences ?? { ...webDefaults(), volume: 0.5, preloadNext: true };
  const appearance = startupPreferences ? resolveLaunchTheme(preferences) : null;
  const tracks = [
    {
      id: 'flac-1',
      title: 'Test Tone FLAC',
      artist: 'Test Artist',
      artistId: 'artist-1',
      album: 'Test Album',
      albumId: 'album-1',
      coverArt: 'cover-1',
      duration: 12,
      track: 1,
      suffix: 'flac',
      samplingRate: 48000,
      bitDepth: 16,
      channelCount: 2,
    },
    {
      id: 'mp3-2',
      title: 'Test Tone MP3',
      artist: 'Test Artist',
      artistId: 'artist-1',
      album: 'Test Album',
      albumId: 'album-1',
      coverArt: 'cover-1',
      duration: 12,
      track: 2,
      suffix: 'mp3',
      bitRate: 128,
      samplingRate: 44100,
      channelCount: 2,
    },
  ];
  const albums = Array.from({ length: 6 }, (_, i) => ({
    id: `album-${i + 1}`,
    name: i ? `Test Album ${i + 1}` : 'Test Album',
    artist: 'Test Artist',
    artistId: 'artist-1',
    coverArt: `cover-${i + 1}`,
    year: 2020 + i,
    songCount: 2,
    duration: 24,
  }));
  await page.addInitScript(
    ({ connected, tracks, albums, preferences, appearance }) => {
      const w = window as unknown as Record<string, any>;
      w.__serverHasFrozy = localStorage.getItem('test.frozySynced') === 'true';
      let importedVisible = w.__serverHasFrozy;
      let syncRevision = importedVisible ? 2 : 1;
      const frozyAlbums = [
        {
          id: 'frozy-pink',
          name: 'kompa pasión',
          artist: 'Frozy',
          coverArt: 'frozy-pink',
          year: 2024,
          songCount: 1,
          duration: 12,
        },
        {
          id: 'frozy-blue',
          name: 'Kompa (Rarin Version)',
          artist: 'Frozy',
          coverArt: 'frozy-blue',
          year: 2024,
          songCount: 1,
          duration: 12,
        },
      ];
      const frozyTracks = frozyAlbums.map((a) => ({
        ...tracks[1],
        id: `song-${a.id}`,
        title: 'kompa pasión',
        artist: 'Frozy',
        album: a.name,
        albumId: a.id,
        coverArt: a.coverArt,
      }));
      const visibleAlbums = () => (importedVisible ? [...frozyAlbums, ...albums] : albums);
      w.isTauri = true;
      w.__testCalls = [];
      w.__testAudio = [];
      w.__testContexts = [];
      w.__testSources = [];
      w.__testFilters = [];
      const OriginalContext = window.AudioContext;
      w.AudioContext = class extends OriginalContext {
        constructor(options?: AudioContextOptions) {
          super(options);
          w.__testContexts.push(this);
        }
        createMediaElementSource(element: HTMLMediaElement) {
          const source = super.createMediaElementSource(element);
          w.__testSources.push(source);
          return source;
        }
        createBiquadFilter() {
          const node = super.createBiquadFilter();
          w.__testFilters.push(node);
          return node;
        }
        createAnalyser() {
          const node = super.createAnalyser();
          w.__testAnalyser = node;
          return node;
        }
      };
      const OriginalAudio = window.Audio;
      w.Audio = function (src?: string) {
        const audio = new OriginalAudio(src);
        w.__testAudio.push(audio);
        return audio;
      };
      let counter = 0;
      const callbacks: Record<number, (...args: any[]) => void> = {};
      let playlist = {
        id: 'playlist-1',
        name: 'Test Playlist',
        owner: 'tester',
        songCount: 2,
        duration: 24,
        entry: tracks,
      };
      const playlists = [playlist];
      const snapshot = {
        connected,
        server: connected ? { url: 'http://localhost:4533/', username: 'tester' } : null,
        preferences,
        version: '0.3.0',
        mediaBaseUrl: 'http://127.0.0.1:1420/__media',
        restoreError: null,
      };
      const persisted = localStorage.getItem('rubix.test.preferences');
      if (persisted) snapshot.preferences = JSON.parse(persisted);
      if (appearance) {
        w.__RUBIX_STARTUP__ = {
          preferences: snapshot.preferences,
          appearance,
          hasSavedServer: connected,
        };
        w.__startupPaints = [];
        const sample = () => {
          if (document.getElementById('startup-screen')) {
            w.__startupPaints.push(getComputedStyle(document.documentElement).backgroundColor);
            if (w.__startupPaints.length < 20) requestAnimationFrame(sample);
          }
        };
        document.addEventListener('DOMContentLoaded', () => requestAnimationFrame(sample), {
          once: true,
        });
      }
      w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
      w.__TAURI_INTERNALS__ = {
        convertFileSrc: (path: string) => new URL(path, 'http://127.0.0.1:1420').toString(),
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        transformCallback: (callback: (...args: any[]) => void) => {
          callbacks[++counter] = callback;
          return counter;
        },
        unregisterCallback: (id: number) => {
          delete callbacks[id];
        },
        invoke: async (command: string, args: Record<string, any> = {}) => {
          // Do not record connect arguments: even test diagnostics should avoid passwords.
          w.__testCalls.push({
            command,
            ...(command === 'api_call' ? { endpoint: args.endpoint, params: args.params } : {}),
          });
          if (command === 'bootstrap' || command === 'reconnect_server')
            return structuredClone(snapshot);
          if (command === 'connect_server') {
            if (args.password !== 'test-password')
              throw 'Authentication failed. Check your username and password in Settings.';
            snapshot.connected = true;
            snapshot.server = { url: args.url, username: args.username };
            return structuredClone(snapshot);
          }
          if (command === 'save_preferences') {
            snapshot.preferences = structuredClone(args.preferences);
            w.__savedPreferences = snapshot.preferences;
            localStorage.setItem('rubix.test.preferences', JSON.stringify(snapshot.preferences));
            return;
          }
          if (command === 'disconnect_server') {
            snapshot.connected = false;
            snapshot.server = null;
            return;
          }
          if (command === 'library_sync') {
            if (w.__syncFailure) throw w.__syncFailure;
            if (w.__holdSync)
              await new Promise<void>((resolve) => {
                w.__releaseSync = resolve;
              });
            importedVisible = !!w.__serverHasFrozy;
            localStorage.setItem('test.frozySynced', String(importedVisible));
            syncRevision++;
            return {
              fresh: true,
              syncRevision,
              albums: visibleAlbums().length,
              sourceAlbums: visibleAlbums().length,
              tracks: importedVisible ? 4 : 2,
              completedAt: 1700000000,
            };
          }
          if (command === 'library_status')
            return {
              cachedAvailable: !!snapshot.server,
              albumCount: visibleAlbums().length,
              syncRevision,
              sourceAlbumCount: 6,
              trackCount: 2,
              refreshedAt: 1700000000,
              reviewCount: 0,
              canUndo: false,
              automatic: localStorage.getItem('test.automatic') !== 'false',
              scan: { running: false, operation: '', completed: 0, total: 0 },
              job: { running: false, operation: '', completed: 0, total: 0 },
              cache: { bytes: 1024, files: 1, limit: 536870912 },
              keys: { audiodb: false, fanart: false },
            };
          if (command === 'library_metadata')
            return args.kind === 'artist'
              ? {
                  state: 'matched',
                  musicBrainzId: '37a5ae2a-995a-4c07-a080-8bb1947cf641',
                  biography: 'A fictional biography authored for the Rubix automated test fixture.',
                  musicBrainz: {
                    type: 'Group',
                    country: 'GB',
                    genres: [{ name: 'Test genre' }],
                    aliases: [],
                    relations: [],
                  },
                  sources: [
                    {
                      provider: 'MusicBrainz',
                      url: 'https://musicbrainz.org',
                      fetchedAt: 1700000000,
                    },
                  ],
                }
              : { state: 'unavailable', sources: [] };
          if (command === 'lyrics_get')
            return {
              recordingKey: '0123456789abcdef0123456789abcdef',
              state: 'synchronized',
              lines: [
                { time: 0, text: 'First original test line' },
                { time: 4, text: 'Second original test line' },
                { time: 8, text: 'Third original test line' },
              ],
              plain: '',
              cacheState: 'cached',
              offset: Number(localStorage.getItem('test.lyricOffset') || 0),
              source: { provider: 'LRCLIB', url: 'https://lrclib.net', fetchedAt: 1700000000 },
            };
          if (command === 'library_configure') {
            if (args.offset !== undefined)
              localStorage.setItem('test.lyricOffset', String(args.offset));
            if (args.automatic !== undefined)
              localStorage.setItem('test.automatic', String(args.automatic));
            return;
          }
          if (command === 'library_manage') {
            w.__libraryManagement = args;
            return;
          }
          if (command === 'library_review')
            return {
              matches: [],
              albums: albums.map((a) => ({ ...a, sourceAlbumIds: [a.id] })),
              canUndo: false,
            };
          if (command === 'library_provider_key') return;
          if (command === 'clear_cache') return;
          if (command === 'update_presence') return;
          if (command === 'discord_status') return { state: 'off', detail: 'Off' };
          if (command === 'window_fullscreen') {
            w.__testFullscreen = args.enabled;
            return args.enabled;
          }
          if (command === 'import_background' || command === 'background_info')
            return {
              id: '0123456789abcdef0123456789abcdef.gif',
              path: '/__background/animated.gif',
              posterPath: '/__background/poster.png',
              animated: true,
              width: 16,
              height: 16,
              frames: 2,
            };
          if (command === 'export_json') {
            w.__testExportedJSON = structuredClone(args.data);
            return true;
          }
          if (command === 'import_json') return null;
          if (command === 'delivery_info')
            return args.id === 'flac-1'
              ? {
                  trackId: args.id,
                  requestQuality: args.quality,
                  contentType: 'audio/flac',
                  codec: 'FLAC',
                  sampleRate: 48000,
                  bitDepth: 16,
                  channels: 2,
                  duration: 12,
                }
              : {
                  trackId: args.id,
                  requestQuality: args.quality,
                  contentType: 'audio/mpeg',
                  codec: 'MP3',
                  sampleRate: 44100,
                  frameBitrate: 128,
                  channels: 2,
                };
          if (command === 'export_metadata') {
            w.__exportedMetadata = structuredClone(args.payload);
            return true;
          }
          if (command === 'plugin:window|is_maximized' || command === 'plugin:autostart|is_enabled')
            return false;
          if (command.startsWith('plugin:')) return ++counter;
          if (command !== 'api_call') throw 'Unexpected test command';
          const p = Object.fromEntries(args.params);
          switch (args.endpoint) {
            case 'ping':
              return { status: 'ok' };
            case 'getAlbumList2':
              return {
                albumList2: {
                  album: visibleAlbums().slice(
                    Number(p.offset) || 0,
                    (Number(p.offset) || 0) + (Number(p.size) || 500),
                  ),
                },
              };
            case 'getAlbum':
              return {
                album: {
                  ...visibleAlbums().find((a: any) => a.id === p.id),
                  song: p.id.startsWith('frozy-')
                    ? frozyTracks.filter((t) => t.albumId === p.id)
                    : tracks,
                },
              };
            case 'getSong':
              return { song: tracks.find((t: any) => t.id === p.id) ?? tracks[0] };
            case 'getArtists':
              return {
                artists: {
                  index: [
                    {
                      artist: [
                        { id: 'artist-1', name: 'Test Artist', albumCount: 6, coverArt: 'cover-1' },
                      ],
                    },
                  ],
                },
              };
            case 'getArtist':
              return {
                artist: {
                  id: 'artist-1',
                  name: 'Test Artist',
                  album: albums.map((a, i) => ({ ...a, song: i === 0 ? tracks : [] })),
                },
              };
            case 'getStarred2':
              return {
                starred2: { album: albums.slice(0, 2), song: tracks.slice(0, 1), artist: [] },
              };
            case 'search3':
              if (w.__serverHasFrozy && /frozy|kompa|pasión/i.test(p.query))
                return {
                  searchResult3: {
                    album: frozyAlbums,
                    song: frozyTracks,
                    artist: [{ id: 'frozy', name: 'Frozy' }],
                  },
                };
              return {
                searchResult3: p.query
                  ? {
                      album: albums.slice(0, 1),
                      song: tracks,
                      artist: [{ id: 'artist-1', name: 'Test Artist' }],
                    }
                  : {
                      song: Number(p.songOffset)
                        ? []
                        : Array.from({ length: 500 }, (_, i) => ({
                            ...tracks[i % 2],
                            id: `track-${i}`,
                            title: `Track ${String(i + 1).padStart(4, '0')}`,
                          })),
                    },
              };
            case 'getPlaylists':
              return { playlists: { playlist: playlists.map(({ entry: _entry, ...p }) => p) } };
            case 'getPlaylist':
              return { playlist: structuredClone(playlist) };
            case 'createPlaylist': {
              const item = {
                id: `playlist-${playlists.length + 1}`,
                name: p.name,
                owner: 'tester',
                songCount: 0,
                duration: 0,
                entry: [],
              };
              playlists.push(item);
              return { playlist: item };
            }
            case 'updatePlaylist': {
              if (p.name) playlist.name = p.name;
              const remove = args.params
                .filter(([key]: string[]) => key === 'songIndexToRemove')
                .map(([, value]: string[]) => Number(value));
              playlist = {
                ...playlist,
                entry: playlist.entry.filter((_: any, index: number) => !remove.includes(index)),
              };
              playlist.songCount = playlist.entry.length;
              return {};
            }
            case 'star':
            case 'unstar':
            case 'scrobble':
              return {};
            default:
              throw `Unhandled test endpoint ${args.endpoint}`;
          }
        },
      };
    },
    { connected, tracks, albums, preferences, appearance },
  );

  const covers = await Promise.all(
    [1, 2, 3, 4, 5, 6].map((i) =>
      readFile(fileURLToPath(new URL(`./fixtures/cover-${i}.png`, import.meta.url))),
    ),
  );
  await page.route('**/__media/cover/**', async (route) => {
    const i = Number(new URL(route.request().url()).pathname.match(/\d+$/)?.[0] ?? 1);
    await route.fulfill({
      contentType: 'image/png',
      body: covers[(i - 1) % covers.length],
    });
  });
  const gif = await readFile(
    fileURLToPath(new URL('../tests/fixtures/animated.gif', import.meta.url)),
  );
  await page.route('**/__background/**', async (route) => {
    await route.fulfill({ contentType: 'image/gif', body: gif });
  });
  const mp3 = await readFile(fileURLToPath(new URL('./fixtures/tone.mp3', import.meta.url)));
  const flac = await readFile(fileURLToPath(new URL('./fixtures/tone.flac', import.meta.url)));
  await page.route('**/__media/stream/**', async (route) => {
    const isFlac = route.request().url().includes('flac');
    const data = isFlac ? flac : mp3;
    const range = route
      .request()
      .headers()
      .range?.match(/bytes=(\d+)-(\d*)/);
    const start = range ? Number(range[1]) : 0,
      end = range?.[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
    await route.fulfill({
      status: range ? 206 : 200,
      contentType: isFlac ? 'audio/flac' : 'audio/mpeg',
      headers: {
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${data.length}` } : {}),
      },
      body: data.subarray(start, end + 1),
    });
  });
}
