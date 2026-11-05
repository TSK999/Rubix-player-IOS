# Desktop library, metadata and lyrics

Windows desktop release: **0.4.0**. The desktop package/installer version is advanced so it upgrades existing 0.3.0 installations. The shared frontend package, iOS app and PWA remain at their existing 0.3.0 version.

The Windows desktop client keeps a logical catalog alongside the authenticated Navidrome client. iOS and the PWA retain their own existing library adapters and UI. No music file, tag, server database or read-only music mount is modified.

## Grouping and identity

A logical album maps to one or more original Navidrome album IDs. Every real song ID and its artist credit remains intact; queues and playlists continue using those song IDs. Favorites on a logical album apply to all mapped source albums. Existing raw album links and previous logical links resolve through the saved alias map.

Explicit MusicBrainz **release** IDs take precedence. A generic OpenSubsonic `musicBrainzId` is not assumed to identify a release: the provider must verify the entity and track list. Release-group IDs never override conflicting release identities or editions. The conservative fallback is normalized full album title, album artist, year and explicit edition fields. Feature credits can supply a primary artist when album artist tags are absent. Ambiguous compilations, unknown years and insufficient artist evidence remain separate. Version words in titles are retained. Distinct source song IDs are preserved even if their titles are identical; duplicate occurrences of the same song ID are deduplicated.

Settings → **Library & Metadata** → **Review Album Matches** supports explicit merge, split into source albums, and undo (20 operations). Overrides, source mappings and aliases are persisted atomically per server/account. Refreshing the library retains overrides and independently verified release identities. A server/account switch cannot return another account's index.

The initial index requests album pages, artists, and album details, with at most four album requests in flight. A background scan survives the startup RPC's deadline; indexing progress remains visible and a failed scan leaves the previous index available. Large libraries can take time to index. Artist counts, album counts, search, favorites and detail navigation use the same logical catalog. Recently/frequently played ordering comes from Navidrome, not inferred popularity.

## Public providers and configuration

- **MusicBrainz**: official JSON API, artist identity/aliases/genres/country/type/relationships, releases and recording lists. Exact IDs first; text matches must be unique and compatible with artist, full title, year and track list. Low confidence results are not silently assigned. At least 1.1 seconds separates MusicBrainz requests. The user agent identifies Rubix and its project URL.
- **TheAudioDB**: artist biographies and available photos/backgrounds by verified MusicBrainz artist ID. Its documented public free v1 key `123` is used by default, with a minimum 2.1-second interval. You can save your own key in Settings.
- **Fanart.tv**: optional artist backgrounds, banners and logos. Configure a project API key in Settings. A personal key alone is not a project key.
- **Wikidata/Wikipedia**: optional English biography fallback, following a MusicBrainz Wikidata relation and its English Wikipedia sitelink. Plain-text extracts display Wikipedia/CC BY-SA attribution. No HTML scraping.
- **LRCLIB**: exact title, artist, album and actual duration first; structured search fallback. Full version words and compatible duration (within two seconds) are required. Remixes/live/slowed/instrumental titles are not collapsed to the base song. No API key is needed. The implementation consumes line-level timestamps; it never invents word timing.

Provider keys are saved in separate OS credential-store entries, never in preferences, browser storage, the frontend bundle or diagnostic logs. For managed deployments, `RUBIX_THEAUDIODB_KEY` and `RUBIX_FANART_KEY` environment variables are supported. Remove a saved key in Settings to use the public/default or environment configuration. No Navidrome credentials are sent to public providers. Turning off automatic enrichment prevents new automatic lookups; explicit refresh actions still work.

## Persistence and limits

Under Tauri's application data directory:

- `library/<account-hash>/catalog.json`: account-scoped offline library and grouping state, atomically replaced, up to 128 MiB per catalog, at most four saved account indexes and 256 MiB total (older inactive indexes are evicted first).
- `library-settings.json`: automatic lookup preference and per-recording offsets (up to 20,000 offsets).
- `enrichment/metadata`, `enrichment/lyrics`, `enrichment/artwork`: bounded enrichment cache, 512 MiB total and at most 5,000 entries. Old entries are evicted first. JSON responses are limited to 4 MiB and downloaded images to 8 MiB. Images are decoded with allocation/dimension limits, resized locally and served through a narrowly scoped Tauri asset protocol.

Default response lifetimes are 30 days for MusicBrainz, 14 days for artist content, seven days for lyrics, and one hour for a missing provider record. Valid cached synchronized lyrics are preferred immediately; explicit refresh can replace them with a better synchronized result. Network failure retains available stale data. Provider operations have bounded concurrency, in-flight request deduplication, finite request timeouts and backoff. `429`/`503` responses honor numeric Retry-After; long cooldowns return a recoverable status instead of freezing the UI. API keys and authenticated URLs are not cache keys or attribution URLs.

Clearing a cache requires confirmation and preserves the offline index, grouping overrides and timing offsets. Rebuilding grouping requires Navidrome connectivity. Canceling a batch stops scheduling further entries; an already-running request is bounded by its timeout.

Offline browsing retains previously indexed albums, artists, songs and favorites, plus cached enrichment/lyrics. Playback still needs the existing playable media source; this change does not add offline audio downloads to Windows. Reconnect from Settings to resume streaming and server mutations.

## Lyrics controls

Open **Now Playing → Lyrics**, or **Fullscreen → Lyrics**. The existing playback store's source time is authoritative. No independent timer advances the highlighted line. Clicking a line seeks through the existing player. Positive offsets delay display and add the same offset to seek targets. Offsets are saved per recording signature, never by filename alone. Wheel/touch/keyboard scrolling pauses automatic scrolling for six seconds; **Resume auto-scroll** restores it immediately. Reduced-motion preferences disable smooth scrolling. Minimized windows avoid lyric scroll work and catch up to actual source time when restored.

Missing lyrics, instrumental recordings, plain lyrics and provider errors have distinct truthful states. Empty timestamped lines represent gaps; duplicate/unsorted timestamps, global LRC offsets and Unicode text are handled without re-encoding any audio or writing `.lrc` files.

## Validation and build

Use `scripts/windows/Build-Startup.ps1` on Windows. Desktop Playwright tests start a production Vite preview on port 1420 so they exercise the same bundled assets as Tauri; close any development server on that port first. The previously failing image-fallback startup case runs first, followed by the entire suite with unchanged assertions and timeouts. It runs the frontend/TypeScript tests, Rust core tests, Tauri check and all desktop Playwright tests before producing the EXE and NSIS/MSI installers. `target/release/build-outputs.json` records exact paths, lengths and SHA-256 hashes. Provider tests use fixtures/injected transports; CI never requires production credentials or live metadata providers.

Production checks still requiring the user's machine: verify the actual Navidrome library's tags and grouping, provider credentials/content availability, native WebView2 window appearance, output device behavior, and a signed installation if code signing is configured. Provider coverage varies; missing or ambiguous information stays missing or needs review.
