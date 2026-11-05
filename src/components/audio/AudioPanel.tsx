import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Save, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useApp, messageOf } from '../../stores/app';
import { audioGraph } from '../../services/playback/audioGraph';
import { player } from '../../services/playback/engine';
import {
  BUILTIN_PRESETS,
  EQ_FREQUENCIES,
  defaultAudioPreferences,
  type AudioPreferences,
} from '../../types/audio';
import { IconButton } from '../ui';
import { Visualizer } from './Visualizer';
import { AudioInfo } from './AudioInfo';
import { SpeedPitch, ReverbControls } from './EffectsControls';
const defaults = defaultAudioPreferences();
export function updateAudio(patch: Partial<AudioPreferences>) {
  void useApp
    .getState()
    .updateAudio(patch)
    .catch(() => {});
}
export function AudioToggle({
  label,
  checked,
  change,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={`toggle ${checked ? 'checked' : ''}`}
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => change(!checked)}
    >
      <span />
    </button>
  );
}
function AudioRange({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  field,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format: string;
  field: 'sensitivity' | 'attack' | 'decay' | 'preamp';
}) {
  return (
    <label className="audio-range">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        aria-label={label}
        value={value}
        style={
          { '--range-progress': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties
        }
        onChange={(event) =>
          useApp.getState().previewAudio({ [field]: Number(event.target.value) })
        }
        onPointerUp={() => updateAudio({})}
        onKeyUp={() => updateAudio({})}
        onBlur={() => updateAudio({})}
      />
      <output>{format}</output>
    </label>
  );
}
function ResponseCurve() {
  const settings = useApp((state) => state.snapshot?.preferences.audio ?? defaults);
  const [points, setPoints] = useState('');
  useEffect(() => {
    let frame = 0,
      start = 0;
    const draw = (time: number) => {
      if (!start) start = time;
      const response = audioGraph.response();
      if (response)
        setPoints(
          [...response.db]
            .map(
              (db, index) =>
                `${((index / (response.db.length - 1)) * 604 + 30).toFixed(1)},${(130 - ((Math.max(-24, Math.min(18, db)) + 24) / 42) * 120).toFixed(1)}`,
            )
            .join(' '),
        );
      if (time - start < 120) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [settings.gains, settings.preamp, settings.eqEnabled]);
  return (
    <div className="response-curve">
      <p>
        Frequency response <span>Filters + preamp</span>
      </p>
      <svg viewBox="0 0 640 154" role="img" aria-label="Actual equalizer frequency response">
        <g className="response-grid">
          {[-12, 0, 12].map((db) => (
            <g key={db}>
              <line
                x1="30"
                x2="634"
                y1={130 - ((db + 24) / 42) * 120}
                y2={130 - ((db + 24) / 42) * 120}
              />
              <text x="2" y={134 - ((db + 24) / 42) * 120}>
                {db > 0 ? '+' : ''}
                {db}
              </text>
            </g>
          ))}
        </g>
        <polyline points={points} fill="none" stroke="var(--rubix-accent)" strokeWidth="1.7" />
        {['20 Hz', '100', '1k', '10k', '20k'].map((text, i) => (
          <text key={text} x={[30, 171, 371, 572, 614][i]} y="151">
            {text}
          </text>
        ))}
      </svg>
      {!points && <small className="muted">Frequency response unavailable.</small>}
    </div>
  );
}
export function Equalizer() {
  const settings = useApp((state) => state.snapshot?.preferences.audio ?? defaults);
  const [name, setName] = useState('');
  const ready = audioGraph.status === 'ready';
  const presets = [...BUILTIN_PRESETS, ...settings.customPresets];
  return (
    <div className="equalizer">
      <div className="audio-control-heading">
        <div>
          <h3>10-band equalizer</h3>
          <p>{settings.eqEnabled ? 'Processing enabled' : 'EQ bypassed · unity gain'}</p>
        </div>
        <AudioToggle
          label="Equalizer enabled"
          checked={settings.eqEnabled}
          disabled={!ready}
          change={(eqEnabled) => updateAudio({ eqEnabled })}
        />
      </div>
      <ResponseCurve />
      <div className="eq-preset-row">
        <label>
          Preset
          <select
            aria-label="Equalizer preset"
            value={settings.preset}
            disabled={!ready}
            onChange={(event) => {
              const preset = presets.find((p) => p.id === event.target.value);
              if (preset)
                updateAudio({ gains: [...preset.gains], preamp: preset.preamp, preset: preset.id });
            }}
          >
            <option value="custom">Custom</option>
            <optgroup label="Built-in">
              {BUILTIN_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </optgroup>
            {settings.customPresets.length > 0 && (
              <optgroup label="Saved">
                {settings.customPresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </label>
        <button
          className="button secondary"
          disabled={!ready}
          onClick={() => updateAudio({ gains: Array(10).fill(0), preamp: 0, preset: 'flat' })}
        >
          <RotateCcw size={14} />
          Reset to flat
        </button>
      </div>
      <div className="eq-bands">
        {EQ_FREQUENCIES.map((frequency, index) => (
          <label className="eq-band" key={frequency}>
            <output>
              {settings.gains[index] > 0 ? '+' : ''}
              {settings.gains[index].toFixed(1)}
            </output>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={settings.gains[index]}
              disabled={!ready}
              aria-label={`EQ ${frequency} Hz`}
              style={
                {
                  '--band-fill': `${((settings.gains[index] + 12) / 24) * 100}%`,
                } as React.CSSProperties
              }
              onChange={(event) => {
                const gains = [...settings.gains];
                gains[index] = Number(event.target.value);
                useApp.getState().previewAudio({ gains, preset: 'custom' });
              }}
              onPointerUp={() => updateAudio({})}
              onKeyUp={() => updateAudio({})}
              onBlur={() => updateAudio({})}
            />
            <span>{frequency >= 1000 ? `${frequency / 1000}k` : frequency}</span>
          </label>
        ))}
      </div>
      <div className="preamp-control">
        <AudioRange
          label="Preamp / headroom"
          field="preamp"
          value={settings.preamp}
          min={-24}
          max={0}
          step={0.5}
          format={`${settings.preamp.toFixed(1)} dB`}
        />
        <button
          className="button secondary"
          disabled={!ready || !settings.eqEnabled}
          onClick={() => {
            const response = audioGraph.response();
            if (response) {
              const peak = Math.max(...response.db) - settings.preamp;
              updateAudio({ preamp: Math.max(-24, Math.min(0, peak > 0 ? -peak - 1 : 0)) });
            }
          }}
        >
          Auto headroom
        </button>
      </div>
      <p className="audio-note">
        Reduce preamp when boosting bands. Auto headroom uses the combined filter response with 1 dB
        margin; it is not a limiter.
      </p>
      <form
        className="save-preset"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim() || settings.customPresets.length >= 32) return;
          const id = crypto.randomUUID();
          updateAudio({
            preset: id,
            customPresets: [
              ...settings.customPresets,
              { id, name: name.trim(), gains: [...settings.gains], preamp: settings.preamp },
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
          disabled={!name.trim() || settings.customPresets.length >= 32}
        >
          <Save size={14} />
          Save preset
        </button>
        {settings.customPresets.some((p) => p.id === settings.preset) && (
          <IconButton
            label="Delete saved preset"
            onClick={() =>
              updateAudio({
                customPresets: settings.customPresets.filter((p) => p.id !== settings.preset),
                preset: 'custom',
              })
            }
          >
            <Trash2 size={16} />
          </IconButton>
        )}
      </form>
    </div>
  );
}
export function VisualizerControls({ showCanvas = true }: { showCanvas?: boolean }) {
  const settings = useApp((state) => state.snapshot?.preferences.audio ?? defaults);
  return (
    <div className="visualizer-controls">
      <div className="audio-control-heading">
        <div>
          <h3>Visualizer</h3>
          <p>Frequency and waveform data from playback</p>
        </div>
        <AudioToggle
          label="Visualizer enabled"
          checked={settings.visualizerEnabled}
          change={(visualizerEnabled) => updateAudio({ visualizerEnabled })}
        />
      </div>
      {showCanvas && (
        <div className="visualizer-preview">
          {settings.visualizerEnabled ? <Visualizer /> : <p>Visualizer off</p>}
        </div>
      )}
      <div className="audio-options">
        <label>
          Mode
          <select
            aria-label="Visualizer mode"
            value={settings.visualizerMode}
            onChange={(e) =>
              updateAudio({ visualizerMode: e.target.value as AudioPreferences['visualizerMode'] })
            }
          >
            <option value="spectrum">Spectrum</option>
            <option value="waveform">Waveform</option>
            <option value="minimal">Minimal</option>
          </select>
        </label>
        <label>
          Color
          <select
            aria-label="Visualizer color mode"
            value={settings.colorMode}
            onChange={(e) =>
              updateAudio({ colorMode: e.target.value as AudioPreferences['colorMode'] })
            }
          >
            <option value="artwork">Artwork</option>
            <option value="theme">Theme Accent</option>
            <option value="multicolor">Multicolor</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        {settings.colorMode === 'custom' && (
          <label className="check-control">
            <input
              type="checkbox"
              aria-label="Use theme visualizer color"
              checked={settings.useThemeColor}
              onChange={(e) => updateAudio({ useThemeColor: e.target.checked })}
            />
            Use theme color
          </label>
        )}
        {settings.colorMode === 'multicolor' && (
          <div className="palette-inputs">
            {settings.palette.map((color, index) => (
              <input
                key={index}
                type="color"
                aria-label={`Palette color ${index + 1}`}
                value={color}
                onChange={(e) => {
                  const palette = [...settings.palette];
                  palette[index] = e.target.value;
                  useApp.getState().previewAudio({ palette });
                }}
                onPointerUp={() => updateAudio({})}
                onBlur={() => updateAudio({})}
              />
            ))}
            <button
              type="button"
              className="button secondary"
              disabled={settings.palette.length >= 5}
              onClick={() => updateAudio({ palette: [...settings.palette, settings.customColor] })}
            >
              Add color
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={settings.palette.length <= 3}
              onClick={() => updateAudio({ palette: settings.palette.slice(0, -1) })}
            >
              Remove color
            </button>
          </div>
        )}
        {settings.colorMode === 'custom' && !settings.useThemeColor && (
          <label>
            Custom color
            <input
              aria-label="Visualizer custom color"
              type="color"
              value={settings.customColor}
              onChange={(e) => updateAudio({ customColor: e.target.value })}
            />
          </label>
        )}
      </div>
      <AudioRange
        label="Sensitivity"
        field="sensitivity"
        value={settings.sensitivity}
        min={0.25}
        max={3}
        step={0.05}
        format={`${settings.sensitivity.toFixed(2)}×`}
      />
      <AudioRange
        label="Attack"
        field="attack"
        value={settings.attack}
        min={5}
        max={200}
        step={5}
        format={`${settings.attack} ms`}
      />
      <AudioRange
        label="Decay"
        field="decay"
        value={settings.decay}
        min={50}
        max={1000}
        step={10}
        format={`${settings.decay} ms`}
      />
      <div className="audio-switch-row">
        <span>Peak indicators</span>
        <AudioToggle
          label="Peak indicators"
          checked={settings.peaks}
          change={(peaks) => updateAudio({ peaks })}
        />
      </div>
      <p className="audio-note">
        Artwork colors are extracted from the current cover. Missing or unreadable artwork uses the
        current theme accent. Colors transition over 500 ms; heights and waveform samples always
        come from the audio.
      </p>
    </div>
  );
}
export function AudioPanel() {
  const tab = useApp((state) => state.audioTab),
    first = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string>();
  const [, setPrepared] = useState(false);
  useEffect(() => {
    try {
      player.enableAudioProcessing();
      if (audioGraph.status === 'unavailable')
        setError(
          audioGraph.message ??
            'Web Audio is unavailable in this runtime. Playback uses the media element; EQ and analysis are unavailable.',
        );
    } catch (e) {
      setError(messageOf(e));
    }
    setPrepared(true);
    first.current?.focus();
  }, []);
  return (
    <section
      className="audio-panel"
      role="dialog"
      aria-modal="false"
      aria-labelledby="audio-panel-title"
    >
      <header>
        <div>
          <SlidersHorizontal size={18} />
          <h2 id="audio-panel-title">Audio</h2>
        </div>
        <IconButton
          label="Close audio panel"
          onClick={() => useApp.setState({ audioPanel: false })}
        >
          <X size={18} />
        </IconButton>
      </header>
      <div
        className="audio-tabs"
        role="tablist"
        aria-label="Audio controls"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const tabs = ['speed', 'equalizer', 'reverb', 'visualizer', 'info'] as const;
          const index =
            (tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
          useApp.setState({ audioTab: tabs[index] });
          document.getElementById(`audio-tab-${tabs[index]}`)?.focus();
        }}
      >
        {(['speed', 'equalizer', 'reverb', 'visualizer', 'info'] as const).map((key, index) => (
          <button
            ref={index === 0 ? first : undefined}
            key={key}
            id={`audio-tab-${key}`}
            role="tab"
            aria-selected={key === tab}
            aria-controls="audio-tab-content"
            tabIndex={key === tab ? 0 : -1}
            onClick={() => useApp.setState({ audioTab: key })}
          >
            {
              {
                speed: 'Speed & Pitch',
                equalizer: 'Equalizer',
                reverb: 'Reverb',
                visualizer: 'Visualizer',
                info: 'Audio Info',
              }[key]
            }
          </button>
        ))}
      </div>
      <div
        id="audio-tab-content"
        role="tabpanel"
        aria-labelledby={`audio-tab-${tab}`}
        className="audio-panel-content"
      >
        {error && <p className="inline-error">{error}</p>}
        {tab === 'speed' ? (
          <SpeedPitch />
        ) : tab === 'reverb' ? (
          <ReverbControls />
        ) : tab === 'equalizer' ? (
          <Equalizer />
        ) : tab === 'visualizer' ? (
          <VisualizerControls />
        ) : (
          <AudioInfo />
        )}
      </div>
    </section>
  );
}
