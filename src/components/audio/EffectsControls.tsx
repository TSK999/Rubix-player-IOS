import { player } from '../../services/playback/engine';
import { RotateCcw } from 'lucide-react';
import { useApp } from '../../stores/app';
import { defaultAudioPreferences } from '../../types/audio';
import { normalizeSpeed } from '../../services/playback/speed';
import { audioGraph } from '../../services/playback/audioGraph';
const defaults = defaultAudioPreferences();
const save = (patch: Parameters<ReturnType<typeof useApp.getState>['updateAudio']>[0]) =>
  void useApp
    .getState()
    .updateAudio(patch)
    .catch(() => {});
export function SpeedPitch() {
  const supported = player.speedSupported();
  const settings = useApp((s) => s.snapshot?.preferences.audio ?? defaults);
  return (
    <section className="effect-controls">
      <div className="audio-control-heading">
        <h3>Speed &amp; Pitch</h3>
        <output>{settings.speed.toFixed(2)}×</output>
      </div>
      <label className="audio-range">
        <span>Playback speed</span>
        <input
          disabled={!supported}
          aria-label="Playback speed"
          type="range"
          min={0.5}
          max={1.5}
          step={0.05}
          value={settings.speed}
          style={{ '--range-progress': `${(settings.speed - 0.5) * 100}%` } as React.CSSProperties}
          onChange={(e) =>
            useApp.getState().previewAudio({ speed: normalizeSpeed(Number(e.target.value)) })
          }
          onPointerUp={() => save({})}
          onKeyUp={() => save({})}
          onBlur={() => save({})}
        />
        <output>{settings.speed.toFixed(2)}×</output>
      </label>
      <div className="effect-presets">
        {[
          ['Slowed', 0.8],
          ['Normal', 1],
          ['Sped Up', 1.25],
        ].map(([label, value]) => (
          <button
            type="button"
            disabled={!supported}
            className={`button secondary ${settings.speed === value ? 'selected' : ''}`}
            key={label}
            onClick={() => save({ speed: Number(value) })}
          >
            {label} <small>{Number(value).toFixed(2)}×</small>
          </button>
        ))}
        <button type="button" className="button secondary" onClick={() => save({ speed: 1 })}>
          <RotateCcw size={14} />
          Reset
        </button>
      </div>
      <label className="audio-switch-row">
        <span>Preserve Pitch</span>
        {!supported && (
          <p className="inline-error">Speed and pitch control are unavailable in this browser.</p>
        )}
        <input
          disabled={!supported}
          aria-label="Preserve Pitch"
          type="checkbox"
          checked={settings.preservePitch}
          onChange={(e) => save({ preservePitch: e.target.checked })}
        />
      </label>
      <p className="audio-note">
        {settings.preservePitch
          ? 'Browser time stretching keeps pitch approximately constant.'
          : 'Pitch follows speed, like a record. Slower is lower; faster is higher.'}
      </p>
    </section>
  );
}
export function ReverbControls() {
  const settings = useApp((s) => s.snapshot?.preferences.audio ?? defaults);
  const ready = audioGraph.status === 'ready';
  return (
    <section className="effect-controls">
      <div className="audio-control-heading">
        <h3>Reverb</h3>
        <label className="check-control">
          <span>On</span>
          <input
            type="checkbox"
            aria-label="Reverb enabled"
            disabled={!ready}
            checked={settings.reverbEnabled}
            onChange={(e) => save({ reverbEnabled: e.target.checked })}
          />
        </label>
      </div>
      <div className="effect-presets">
        {[
          ['room', 'Small Room'],
          ['ambient', 'Ambient'],
        ].map(([id, label]) => (
          <button
            className={`button secondary ${settings.reverbPreset === id ? 'selected' : ''}`}
            type="button"
            key={id}
            disabled={!ready}
            onClick={() => save({ reverbPreset: id as 'room' | 'ambient' })}
          >
            {label}
          </button>
        ))}
        <button
          className="button secondary"
          type="button"
          onClick={() => save({ reverbEnabled: false, reverbMix: 25, reverbPreset: 'room' })}
        >
          <RotateCcw size={14} />
          Reset
        </button>
      </div>
      <label className="audio-range">
        <span>Wet / dry</span>
        <input
          aria-label="Reverb wet mix"
          disabled={!ready}
          type="range"
          min={0}
          max={100}
          step={1}
          value={settings.reverbMix}
          style={{ '--range-progress': `${settings.reverbMix}%` } as React.CSSProperties}
          onChange={(e) => useApp.getState().previewAudio({ reverbMix: Number(e.target.value) })}
          onPointerUp={() => save({})}
          onKeyUp={() => save({})}
          onBlur={() => save({})}
        />
        <output>{settings.reverbMix}% wet</output>
      </label>
      <p className="audio-note">
        Reverb reserves 3 dB of headroom and applies soft peak protection. Keep EQ preamp low when
        boosting bands. Bypass preserves EQ and speed.
      </p>
    </section>
  );
}
