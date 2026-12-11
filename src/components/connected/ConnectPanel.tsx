import { useEffect, useState } from 'react';
import {
  useConnect,
  selectPlaybackTarget,
  sendRemote,
  transferToDevice,
} from '../../services/rubix/connect';
import { useRubixAccount } from '../../services/rubix/auth';
import { interpolatePosition } from '../../services/rubix/protocol';
import { BUILTIN_PRESETS } from '../../types/audio';
import { useApp, messageOf } from '../../stores/app';
import { useConnectedUI } from './ConnectedControls';
import { formatTime } from '../ui';
export function ConnectPanel() {
  const state = useConnect(),
    signedIn = useRubixAccount((s) => !!s.session),
    target = state.devices.find((d) => d.deviceId === state.target),
    playback = state.target ? state.states[state.target] : undefined;
  const [time, setTime] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    const tick = () => setTime(playback ? interpolatePosition(playback) : 0);
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [playback]);
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="connected-account">
      <p className="audio-note">
        {state.status === 'online'
          ? 'Connected to your private Rubix account channel.'
          : (state.error ?? 'Sign in to discover your online devices.')}
      </p>
      {!signedIn && (
        <button className="button" onClick={() => useConnectedUI.setState({ panel: 'account' })}>
          Sign in to Rubix
        </button>
      )}
      <button
        className={`connected-device ${!state.target ? 'selected' : ''}`}
        onClick={() => selectPlaybackTarget(null)}
      >
        <span>
          This device<small>Local playback controls</small>
        </span>
      </button>
      {state.devices.map((device) => (
        <div className="connected-device" key={device.deviceId}>
          <button
            onClick={() => selectPlaybackTarget(device.deviceId)}
            aria-pressed={device.deviceId === state.target}
          >
            <span>
              {device.name}
              <small>
                {device.platform} ·{' '}
                {device.deviceId === state.target ? 'Controlling this device' : 'Online'}
              </small>
            </span>
          </button>
          <button
            className="button secondary"
            disabled={busy || state.pending > 0 || !device.capabilities.includes('handoff')}
            onClick={() => void run(() => transferToDevice(device.deviceId))}
          >
            Transfer here
          </button>
        </div>
      ))}
      {!state.devices.length && signedIn && (
        <p className="audio-note">
          Open Rubix Player and sign in on another device. Sleeping and powered-off devices stay
          offline.
        </p>
      )}
      {target && (
        <section className="settings-section">
          <h3>Controlling {target.name}</h3>
          {playback ? (
            <>
              <strong>{playback.track?.title ?? 'No track selected'}</strong>
              <p>{playback.track?.artist}</p>
              <p className="audio-note">
                {playback.status} · {formatTime(time)} / {formatTime(playback.duration)} · Revision{' '}
                {playback.revision}
                {state.pending ? ' · Waiting for device acknowledgement…' : ''}
              </p>
              <div className="connected-row">
                {(['previous', 'pause', 'play', 'next'] as const).map((type) => (
                  <button
                    className="button secondary"
                    key={type}
                    disabled={busy || state.pending > 0}
                    onClick={() => void run(() => sendRemote(type))}
                  >
                    {type[0].toUpperCase() + type.slice(1)}
                  </button>
                ))}
              </div>
              {target.capabilities.includes('seek') && (
                <label>
                  Seek
                  <input
                    type="range"
                    min={0}
                    max={playback.duration || 1}
                    value={Math.min(time, playback.duration || 1)}
                    onChange={(e) => setTime(Number(e.target.value))}
                    onPointerUp={() => void run(() => sendRemote('seek', { position: time }))}
                    onKeyUp={() => void run(() => sendRemote('seek', { position: time }))}
                  />
                </label>
              )}
              {target.capabilities.includes('volume') && (
                <label>
                  Volume
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    defaultValue={playback.volume}
                    key={`${target.deviceId}:volume`}
                    onPointerUp={(e) =>
                      void run(() =>
                        sendRemote('volume', { volume: Number(e.currentTarget.value) }),
                      )
                    }
                    onKeyUp={(e) =>
                      void run(() =>
                        sendRemote('volume', { volume: Number(e.currentTarget.value) }),
                      )
                    }
                  />
                </label>
              )}
              <div className="connected-row">
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(() => sendRemote('shuffle', { shuffle: !playback.shuffle }))
                  }
                >
                  Shuffle {playback.shuffle ? 'on' : 'off'}
                </button>
                <button
                  className="button secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      sendRemote('repeat', {
                        repeat:
                          playback.repeat === 'off'
                            ? 'all'
                            : playback.repeat === 'all'
                              ? 'one'
                              : 'off',
                      }),
                    )
                  }
                >
                  Repeat {playback.repeat}
                </button>
              </div>
              {target.capabilities.includes('speed') && (
                <label>
                  Speed
                  <select
                    value={playback.audio.speed}
                    disabled={busy}
                    onChange={(e) =>
                      void run(() =>
                        sendRemote('speed', {
                          speed: Number(e.target.value),
                          preservePitch: playback.audio.preservePitch,
                        }),
                      )
                    }
                  >
                    {[0.5, 0.75, 1, 1.25, 1.5].map((speed) => (
                      <option key={speed} value={speed}>
                        {speed}×
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {target.capabilities.includes('eq') && (
                <label>
                  Equalizer
                  <select
                    value={playback.audio.preset}
                    disabled={busy}
                    onChange={(e) => {
                      const preset = BUILTIN_PRESETS.find((p) => p.id === e.target.value);
                      if (preset)
                        void run(() =>
                          sendRemote('effects', {
                            audio: {
                              ...playback.audio,
                              eqEnabled: preset.id !== 'flat',
                              preset: preset.id,
                              gains: preset.gains,
                              preamp: preset.preamp,
                            },
                          }),
                        );
                    }}
                  >
                    {BUILTIN_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <details>
                <summary>Queue · {playback.queue.length} tracks</summary>
                {playback.queue.map((track, index) => (
                  <div className="connected-device" key={`${track.id}:${index}`}>
                    <span>
                      {index === playback.index ? '▶ ' : ''}
                      {track.title}
                    </span>
                    <button
                      className="button secondary"
                      disabled={index === playback.index || busy}
                      onClick={() =>
                        void run(() =>
                          sendRemote('queue', {
                            serverId: playback.serverId,
                            index: Math.max(0, playback.index - (index < playback.index ? 1 : 0)),
                            tracks: playback.queue.filter((_, i) => i !== index),
                          }),
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </details>
            </>
          ) : (
            <p className="audio-note">Waiting for authoritative playback state…</p>
          )}
        </section>
      )}
      {(error || state.error) && (
        <p className="inline-error" role="alert">
          {error || state.error}
        </p>
      )}
      <button
        className="button secondary"
        onClick={() => {
          useConnectedUI.setState({ panel: 'account' });
          useApp
            .getState()
            .notify('Link the same music server on each device before transferring.');
        }}
      >
        Account and device settings
      </button>
    </div>
  );
}
