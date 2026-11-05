import { useEffect, useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import { BUILTIN_PRESETS, EQ_FREQUENCIES, type AudioPreferences } from '../../types/audio';
import { RubixShell } from './adapter';
import { useIOSPlayback } from './player';

export function NativeAudioControls() {
  const audio = useApp((s) => s.snapshot!.preferences.audio),
    actual = useIOSPlayback((s) => s.native?.audio);
  const [name, setName] = useState(''),
    [error, setError] = useState(''),
    [response, setResponse] = useState<{ db: number[]; frequencies: number[] } | null>(null);
  const save = (patch: Partial<AudioPreferences>) => {
    setError('');
    void useApp
      .getState()
      .updateAudio(patch)
      .catch((e) => setError(messageOf(e)));
  };
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void RubixShell.equalizerResponse()
        .then((value) => {
          if (!cancelled) setResponse(value.response);
        })
        .catch(() => {
          if (!cancelled) setResponse(null);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [actual, audio.eqEnabled, audio.gains, audio.preamp]);
  const presets = [...BUILTIN_PRESETS, ...audio.customPresets];
  const points = response?.db
    .map(
      (db, i) =>
        `${30 + (i / (response.db.length - 1)) * 570},${110 - ((Math.max(-24, Math.min(18, db)) + 24) / 42) * 100}`,
    )
    .join(' ');
  return (
    <section className="settings-section ios-native-audio" aria-label="Audio controls">
      <h2>Audio</h2>
      <div className="audio-control-heading">
        <h3>Speed &amp; Pitch</h3>
        <output>{audio.speed.toFixed(2)}×</output>
      </div>
      <label className="audio-range">
        <span>Playback speed</span>
        <input
          aria-label="Playback speed"
          type="range"
          min="0.5"
          max="1.5"
          step="0.05"
          value={audio.speed}
          onChange={(e) => save({ speed: Math.round(Number(e.target.value) * 20) / 20 })}
        />
      </label>
      <div className="settings-actions">
        {[0.8, 1, 1.25].map((speed) => (
          <button key={speed} className="button secondary" onClick={() => save({ speed })}>
            {speed.toFixed(2)}×
          </button>
        ))}
        <button
          className="button secondary"
          onClick={() => save({ speed: 1, preservePitch: false })}
        >
          Reset speed
        </button>
      </div>
      <label className="check-control">
        <input
          type="checkbox"
          aria-label="Preserve pitch"
          checked={audio.preservePitch}
          onChange={(e) => save({ preservePitch: e.target.checked })}
        />
        Preserve pitch
      </label>
      <p className="audio-note">
        {audio.preservePitch
          ? 'Speed changes keep the original pitch.'
          : 'Speed and pitch change together.'}{' '}
        Duration and seeking use the original track timeline.
      </p>
      <div className="audio-control-heading">
        <h3>10-band equalizer</h3>
        <button
          type="button"
          className={`toggle ${audio.eqEnabled ? 'checked' : ''}`}
          role="switch"
          aria-label="Equalizer enabled"
          aria-checked={audio.eqEnabled}
          onClick={() => save({ eqEnabled: !audio.eqEnabled })}
        >
          <span />
        </button>
      </div>
      <p className="audio-note">
        {audio.eqEnabled ? 'Processing enabled' : 'EQ bypassed · unity gain'}
      </p>
      <div className="response-curve">
        <p>
          Frequency response <span>Native EQ</span>
        </p>
        {points ? (
          <svg
            viewBox="0 0 620 130"
            role="img"
            aria-label="Actual native equalizer frequency response"
          >
            <line x1="30" x2="600" y1="53" y2="53" stroke="var(--rubix-border)" />
            <polyline points={points} fill="none" stroke="var(--rubix-accent)" strokeWidth="2" />
            <text x="30" y="128">
              20 Hz
            </text>
            <text x="560" y="128">
              20 kHz
            </text>
          </svg>
        ) : (
          <p className="audio-note">
            Frequency response unavailable until playback starts or if the native unit does not
            expose it.
          </p>
        )}
      </div>
      <label>
        Preset
        <select
          aria-label="Equalizer preset"
          value={audio.preset}
          onChange={(e) => {
            const p = presets.find((p) => p.id === e.target.value);
            if (p) save({ gains: [...p.gains], preamp: p.preamp, preset: p.id });
          }}
        >
          <option value="custom">Custom</option>
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <button
        className="button secondary"
        onClick={() => save({ gains: Array(10).fill(0), preamp: 0, preset: 'flat' })}
      >
        Reset to flat
      </button>
      <div className="eq-bands">
        {EQ_FREQUENCIES.map((frequency, index) => (
          <label className="eq-band" key={frequency}>
            <output>
              {audio.gains[index] > 0 ? '+' : ''}
              {audio.gains[index].toFixed(1)}
            </output>
            <input
              aria-label={`EQ ${frequency} Hz`}
              type="range"
              min="-12"
              max="12"
              step="0.5"
              value={audio.gains[index]}
              style={
                {
                  '--band-fill': `${((audio.gains[index] + 12) / 24) * 100}%`,
                } as React.CSSProperties
              }
              onChange={(e) => {
                const gains = [...audio.gains];
                gains[index] = Number(e.target.value);
                save({ gains, preset: 'custom' });
              }}
            />
            <span>{frequency >= 1000 ? `${frequency / 1000}k` : frequency}</span>
          </label>
        ))}
      </div>
      <label className="audio-range">
        <span>Preamp / headroom</span>
        <input
          aria-label="Preamp / headroom"
          type="range"
          min="-24"
          max="0"
          step="0.5"
          value={audio.preamp}
          onChange={(e) => save({ preamp: Number(e.target.value) })}
        />
        <output>{audio.preamp.toFixed(1)} dB</output>
      </label>
      <p className="audio-note">Reduce preamp when boosting frequencies. This is not a limiter.</p>
      <form
        className="save-preset"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || audio.customPresets.length >= 32) return;
          const id = crypto.randomUUID();
          save({
            preset: id,
            customPresets: [
              ...audio.customPresets,
              { id, name: name.trim(), gains: [...audio.gains], preamp: audio.preamp },
            ],
          });
          setName('');
        }}
      >
        <input
          aria-label="Custom preset name"
          placeholder="Preset name"
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="button secondary"
          disabled={!name.trim() || audio.customPresets.length >= 32}
        >
          Save preset
        </button>
      </form>
      {audio.customPresets.some((p) => p.id === audio.preset) && (
        <button
          className="button secondary"
          onClick={() =>
            save({
              customPresets: audio.customPresets.filter((p) => p.id !== audio.preset),
              preset: 'custom',
            })
          }
        >
          Delete saved preset
        </button>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
