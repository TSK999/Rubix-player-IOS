import { useQuery } from '@tanstack/react-query';
import { usePlayback, currentTrack } from '../../stores/playback';
import { library } from '../../services/navidrome/api';
import { audioGraph } from '../../services/playback/audioGraph';
import { useApp } from '../../stores/app';
import { formatTime } from '../ui';

export function AudioInfo() {
  const track = usePlayback(currentTrack),
    quality = usePlayback((state) => state.quality);
  const preferences = useApp((state) => state.snapshot?.preferences.audio);
  const duration = usePlayback((state) => state.duration);
  const details = useQuery({
    queryKey: ['song', track?.id],
    queryFn: () => library.song(track!.id),
    enabled: !!track,
  });
  const delivery = useQuery({
    queryKey: ['delivery', track?.id, quality],
    queryFn: () => library.deliveryInfo(track!.id, quality),
    enabled: !!track,
    refetchInterval: (query) => (query.state.data ? false : 1500),
    retry: false,
  });
  if (!track) return <p className="audio-empty">No track selected.</p>;
  const source = { ...track, ...details.data },
    delivered = delivery.data;
  const sourceCodec = (
    { mp3: 'MP3', flac: 'FLAC', opus: 'Opus', aac: 'AAC' } as Record<string, string>
  )[source.suffix?.toLowerCase() ?? ''];
  const sourceRows: [string, string][] = [
    ['Format', source.suffix?.toUpperCase() ?? source.contentType ?? 'Not reported'],
    ['Codec', sourceCodec ?? 'Not reported'],
    ['Bitrate', source.bitRate ? `${source.bitRate} kbps` : 'Not reported'],
    ['Sample rate', source.samplingRate ? `${source.samplingRate / 1000} kHz` : 'Not reported'],
    ['Bit depth', source.bitDepth ? `${source.bitDepth} bit` : 'Not reported'],
    ['Channels', source.channelCount ? String(source.channelCount) : 'Not reported'],
    ['Duration', source.duration ? formatTime(source.duration) : 'Not reported'],
  ];
  const deliveryRows: [string, string][] = [
    ['Codec', delivered?.codec ?? 'Not detected'],
    ['Response type', delivered?.contentType ?? 'Waiting for stream'],
    ['Frame bitrate', delivered?.frameBitrate ? `${delivered.frameBitrate} kbps` : 'Not detected'],
    ['Sample rate', delivered?.sampleRate ? `${delivered.sampleRate / 1000} kHz` : 'Not detected'],
    ['Bit depth', delivered?.bitDepth ? `${delivered.bitDepth} bit` : 'Not detected'],
    ['Channels', delivered?.channels ? String(delivered.channels) : 'Not detected'],
    [
      'Duration',
      delivered?.duration
        ? formatTime(delivered.duration)
        : duration
          ? `${formatTime(duration)} · media element`
          : 'Not detected',
    ],
  ];
  const graph = audioGraph.diagnostics();
  return (
    <div className="audio-info">
      <div className="audio-info-columns">
        {[
          ['Source file', sourceRows],
          ['Delivered stream', deliveryRows],
        ].map(([title, rows]) => (
          <section key={String(title)}>
            <h3>{String(title)}</h3>
            <dl>
              {(rows as [string, string][]).map(([name, value]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      <p className="audio-note">
        Source values are reported by Navidrome. Delivered values are read from received audio
        headers; missing values are not estimated. MP3 frame bitrate may vary during playback.
      </p>
      <div className="audio-signal-summary">
        <span>Request: {quality === 'original' ? 'Original' : `MP3 · up to ${quality} kbps`}</span>
        <span>
          Speed: {(preferences?.speed ?? 1).toFixed(2)}× ·{' '}
          {preferences?.preservePitch ? 'Pitch preserved' : 'Pitch follows speed'}
        </span>
        <span>Reverb: {preferences?.reverbEnabled ? 'On' : 'Bypassed'}</span>
        <span>EQ: {preferences?.eqEnabled ? 'On' : 'Bypassed'}</span>
        {graph.sampleRate && <span>AudioContext: {graph.sampleRate / 1000} kHz</span>}
      </div>
      <p className="audio-note">
        Windows uses the system output device and may resample audio. Web Audio processing is not
        bit-perfect output.
      </p>
      {details.isError && (
        <p className="audio-note">Additional source metadata could not be loaded.</p>
      )}
      {delivery.isError && (
        <p className="audio-note">Delivered stream information is unavailable.</p>
      )}
    </div>
  );
}
