import { useState } from 'react';
import { LyricsPanel } from '../platforms/desktop/LyricsPanel';
import { ChevronDown, ListMusic } from 'lucide-react';
import { usePlayback, currentTrack } from '../stores/playback';
import { useApp } from '../stores/app';
import { Artwork, IconButton } from '../components/ui';
import {
  SeekControl,
  TrackFavorite,
  Transport,
  VolumeControl,
} from '../components/PlaybackControls';
import { Visualizer } from '../components/audio/Visualizer';
import { SpeedPitch, ReverbControls } from '../components/audio/EffectsControls';
import { setFullscreen } from '../services/fullscreen/controller';

export function NowPlaying() {
  const [lyrics, setLyrics] = useState(false);
  const track = usePlayback(currentTrack);
  const quality = usePlayback((state) => state.quality);
  if (!track) return null;
  const metadata: [string, string][] = [];
  if (track.suffix) metadata.push(['Codec', track.suffix.toUpperCase()]);
  if (track.bitRate) metadata.push(['Bitrate', `${track.bitRate} kbps`]);
  if (track.samplingRate) metadata.push(['Sample rate', `${track.samplingRate / 1000} kHz`]);
  if (track.bitDepth) metadata.push(['Bit depth', `${track.bitDepth} bit`]);
  if (track.channelCount) metadata.push(['Channels', String(track.channelCount)]);
  return (
    <section className="now-playing">
      <header>
        <IconButton label="Collapse player" onClick={() => useApp.setState({ expanded: false })}>
          <ChevronDown size={22} />
        </IconButton>
        <span className="eyebrow">Now Playing</span>
        <IconButton
          label="Show queue"
          onClick={() => useApp.setState((state) => ({ queueOpen: !state.queueOpen }))}
        >
          <ListMusic size={20} />
        </IconButton>
      </header>
      <div className="now-playing-content">
        <div className="now-playing-art" onDoubleClick={() => void setFullscreen(true)}>
          <Artwork id={track.coverArt} size={1200} eager />
        </div>
        <div className="now-playing-info">
          <p className="eyebrow">Now Playing</p>
          <div className="now-playing-title">
            <h1>{track.title}</h1>
            <TrackFavorite />
          </div>
          <p className="now-playing-artist">{track.artist || 'Unknown artist'}</p>
          <p className="secondary-text">{track.album}</p>
          <div className="expanded-controls">
            <SeekControl />
            <Transport large />
            <VolumeControl />
          </div>
          <button
            className="button secondary lyrics-toggle"
            aria-expanded={lyrics}
            onClick={() => setLyrics(!lyrics)}
          >
            Lyrics
          </button>
          {lyrics && <LyricsPanel key={track.id} />}
          <div className="technical-info">
            <SpeedPitch />
            <ReverbControls />
            <Visualizer />
            <p className="eyebrow">Source metadata</p>
            {metadata.length ? (
              <dl>
                {metadata.map(([name, value]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className="muted">Technical information is not available from this server.</p>
            )}
            <p className="technical-note">
              Reported by Navidrome.{' '}
              {quality === 'original'
                ? 'Original quality requested.'
                : `Streaming preference: MP3, up to ${quality} kbps.`}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
