# Windows library synchronization (0.4.1)

Refresh now waits for a fresh Navidrome enumeration, album details, reconciliation and atomic catalog save. The completion message means the new index has committed; cached data alone cannot satisfy an explicit refresh. Cached libraries remain usable during background synchronization and after an error. Each launch checks the server once, even when a recent index is available.

The desktop catalog enumerates `getAlbumList2` with `type=newest`, `size=500` and the actual received offset. A short page is not treated as the end: enumeration continues until an empty page. Nonadvancing pages, invalid containers and oversized lists produce an observable failure while preserving the previous catalog. Recently Added retains the server ordering, including for logical albums with several source IDs. Search uses live `search3` when connected and the cached catalog when offline. Songs retain the original server IDs. Names, accents, release versions and absent artwork do not cause distinct songs to be discarded.

Concurrent matching refresh requests share one operation. An explicit request made during an older automatic scan waits for it and then obtains fresh data. A monotonic persisted revision invalidates albums, tracks, search, grouping and dependent views after commit, including two synchronizations within one second. Frontend queries from the previous index are cancelled before refetching. Account checks prevent a result from updating another account. Synchronization does not recreate playback sources or change queue state.

Clear library cache removes only the disposable Subsonic response and cover-art directories. Readers and writers share a gate; responses from an invalidated generation cannot refill the old cache. Bounded retries handle transient external locks. Persistent filesystem failures report the cache category, path and operating-system error. Settings, themes, favorites, playlists, grouping overrides, lyrics offsets and playback history are retained. The previous catalog remains a recovery snapshot until fresh data has committed. A normal Refresh can still operate when optional disk caching is unavailable.

Artwork keys include account, actual cover-art ID and size. A persisted artwork revision is sent through the local proxy and checked in the cache metadata. A changed embedded image under the same ID is fetched again after synchronization. Refresh does not rotate the media capability, interrupt streams or edit music files. Missing cover art continues to use the existing UI fallback.

Development builds log only selected endpoint names, status codes, counts, numeric offsets, cache outcomes, synchronization revisions and local filesystem errors. They do not log request URLs, credentials, authentication tokens or user-supplied query values. Packaged release builds disable these diagnostics.

## Live verification on the affected Windows machine

The automated fixtures include `kompa pasión`, `Kompa (Rarin Version)`, distinct song IDs, missing art, separate pink/blue images, replacement embedded artwork, server failures and locked-cache recovery. They do not establish what is currently on a user's server.

1. Install the 0.4.1 Windows build and connect to the existing Navidrome URL.
2. Press Refresh library; wait for synchronization to complete.
3. Confirm Recently Added and Search show both Frozy releases, with pink artwork on `kompa pasión` when that is the server's embedded cover.
4. Play the track, seek, refresh again and confirm queue/playback remain intact.
5. Clear library cache in Library & Metadata, confirm completion, then reopen the album.
6. Restart Rubix and confirm the imported album and settings remain visible.

No merge, deletion, tag edit or Navidrome rescan is performed by this fix.
