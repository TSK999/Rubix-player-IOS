import { useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import {
  EXPERIENCE_DEFAULTS,
  defaultLayout,
  type FullscreenLayout,
  type BackgroundPreferences,
  type VisualizerPreset,
} from '../../types/experience';
import { defaultAudioPreferences } from '../../types/audio';
import { native } from '../../services/navidrome/api';
import { BackgroundView } from '../fullscreen/BackgroundView';
export function patchLayout(patch: Partial<FullscreenLayout>, persist = true) {
  const state = useApp.getState(),
    settings = state.snapshot?.preferences.experience?.fullscreen ?? EXPERIENCE_DEFAULTS.fullscreen;
  const fullscreen = {
    ...settings,
    activePreset: 'custom',
    layout: { ...settings.layout, ...patch },
  };
  if (persist) void state.updateExperience({ fullscreen }).catch(() => {});
  else state.previewExperience({ fullscreen });
}
function commit() {
  void useApp
    .getState()
    .updateExperience({})
    .catch(() => {});
}
const visKeys = [
  'visualizerEnabled',
  'visualizerMode',
  'sensitivity',
  'attack',
  'decay',
  'peaks',
  'colorMode',
  'customColor',
  'palette',
  'useThemeColor',
] as const;
export function visualizerSnapshot(): VisualizerPreset {
  const audio = useApp.getState().snapshot?.preferences.audio ?? defaultAudioPreferences();
  return Object.fromEntries(visKeys.map((key) => [key, audio[key]])) as unknown as VisualizerPreset;
}
export function BackgroundSettings() {
  const settings = useApp(
      (s) =>
        s.snapshot?.preferences.experience?.fullscreen.layout.background ??
        EXPERIENCE_DEFAULTS.fullscreen.layout.background,
    ),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const change = (patch: Partial<BackgroundPreferences>, persist = true) =>
    patchLayout(
      {
        background: {
          ...(useApp.getState().snapshot?.preferences.experience?.fullscreen.layout.background ??
            settings),
          ...patch,
        },
      },
      persist,
    );
  async function importImage() {
    setError('');
    setBusy(true);
    try {
      const asset = await native<{ id: string; animated: boolean } | null>('import_background');
      if (asset)
        change({ asset: asset.id, mode: asset.animated ? 'animated' : 'image', paused: false });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section">
      <h2>Fullscreen backgrounds</h2>
      <div className="settings-fields">
        <label>
          Background mode
          <select
            aria-label="Background mode"
            value={settings.mode}
            onChange={(e) => change({ mode: e.target.value as BackgroundPreferences['mode'] })}
          >
            <option value="default">Default</option>
            <option value="artwork">Album Artwork</option>
            <option value="solid">Solid Color</option>
            <option value="image">Custom Image</option>
            <option value="animated">Animated Background</option>
          </select>
        </label>
        {settings.mode === 'solid' && (
          <label>
            Background color
            <input
              type="color"
              aria-label="Background color"
              value={settings.color}
              onChange={(e) => change({ color: e.target.value }, false)}
              onBlur={commit}
              onPointerUp={commit}
            />
          </label>
        )}
      </div>
      {['image', 'animated'].includes(settings.mode) && (
        <div className="settings-actions">
          <button className="button secondary" disabled={busy} onClick={() => void importImage()}>
            {busy ? 'Importing…' : 'Import PNG / JPG / GIF'}
          </button>
          {settings.mode === 'animated' && (
            <label className="check-control">
              <input
                type="checkbox"
                aria-label="Pause animated background"
                checked={settings.paused}
                onChange={(e) => change({ paused: e.target.checked })}
              />
              Pause animation
            </label>
          )}
        </div>
      )}
      <BackgroundView preferences={settings} preview />
      <div className="settings-fields">
        <label>
          Fit
          <select
            aria-label="Background fit"
            value={settings.fit}
            onChange={(e) => change({ fit: e.target.value as BackgroundPreferences['fit'] })}
          >
            {['cover', 'contain', 'stretch'].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Position
          <select
            aria-label="Background position"
            value={settings.position}
            onChange={(e) =>
              change({ position: e.target.value as BackgroundPreferences['position'] })
            }
          >
            {['center', 'top', 'bottom', 'custom'].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {(
        [
          ...(settings.position === 'custom'
            ? [
                ['x', 'Horizontal position', 0, 100, '%'],
                ['y', 'Vertical position', 0, 100, '%'],
              ]
            : []),
          ['blur', 'Blur', 0, 40, 'px'],
          ['brightness', 'Brightness', 20, 100, '%'],
          ['dimming', 'Dimming', 0, 90, '%'],
          ['saturation', 'Saturation', 0, 150, '%'],
          ['opacity', 'Opacity', 0, 100, '%'],
        ] as [keyof BackgroundPreferences, string, number, number, string][]
      ).map(([key, label, min, max, unit]) => (
        <label className="audio-range" key={key}>
          <span>{label}</span>
          <input
            aria-label={`Background ${label.toLowerCase()}`}
            type="range"
            min={min}
            max={max}
            value={Number(settings[key])}
            style={
              {
                '--range-progress': `${((Number(settings[key]) - min) / (max - min)) * 100}%`,
              } as React.CSSProperties
            }
            onChange={(e) => change({ [key]: Number(e.target.value) }, false)}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <output>
            {settings[key]}
            {unit}
          </output>
        </label>
      ))}
      <p className="audio-note">
        Imported images are copied into application storage. GIF animation runs outside React,
        pauses when hidden, and respects reduced motion. Limit: 20 MB, 4096 pixels, and bounded
        decoded GIF frames.
      </p>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
    </section>
  );
}
export function PlayerSettings() {
  const settings = useApp(
      (s) => s.snapshot?.preferences.experience?.fullscreen ?? EXPERIENCE_DEFAULTS.fullscreen,
    ),
    layout = settings.layout,
    [name, setName] = useState('');
  const update = (patch: Partial<typeof settings>) =>
    void useApp
      .getState()
      .updateExperience({
        fullscreen: {
          ...(useApp.getState().snapshot?.preferences.experience?.fullscreen ?? settings),
          ...patch,
        },
      })
      .catch(() => {});
  function select(id: string) {
    const saved = settings.presets.find((p) => p.id === id);
    if (saved) {
      update({ activePreset: id, layout: structuredClone(saved.layout) });
      void useApp
        .getState()
        .updateAudio(saved.visualizer)
        .catch(() => {});
    } else if (['minimal', 'artwork', 'spectrum', 'animated'].includes(id))
      update({ activePreset: id, layout: defaultLayout(id as FullscreenLayout['kind']) });
  }
  return (
    <section className="settings-section">
      <h2>Fullscreen player</h2>
      <div className="settings-fields">
        <label>
          Layout preset
          <select
            aria-label="Fullscreen layout preset"
            value={settings.activePreset}
            onChange={(e) => select(e.target.value)}
          >
            <option value="custom">Custom</option>
            {['minimal', 'artwork', 'spectrum', 'animated'].map((id) => (
              <option key={id} value={id}>
                {id[0].toUpperCase() + id.slice(1)}
              </option>
            ))}
            {settings.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Fullscreen shortcut
          <select
            aria-label="Fullscreen shortcut"
            value={settings.shortcut}
            onChange={(e) => update({ shortcut: e.target.value as typeof settings.shortcut })}
          >
            {['F11', 'Ctrl+Shift+F', 'Ctrl+Alt+F'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <label className="audio-switch-row">
        <span>Auto-hide secondary controls</span>
        <input
          type="checkbox"
          aria-label="Auto-hide fullscreen controls"
          checked={settings.autoHide}
          onChange={(e) => update({ autoHide: e.target.checked })}
        />
      </label>
      <label className="audio-range">
        <span>Hide after</span>
        <input
          aria-label="Fullscreen hide delay"
          type="range"
          min={2}
          max={30}
          value={settings.hideAfter}
          onChange={(e) => update({ hideAfter: Number(e.target.value) })}
        />
        <output>{settings.hideAfter} s</output>
      </label>
      <div className="settings-fields">
        {(
          [
            ['artworkPosition', 'Artwork position', ['left', 'center', 'right']],
            ['textAlign', 'Text alignment', ['left', 'center', 'right']],
            ['visualizerPosition', 'Visualizer position', ['above', 'below']],
          ] as const
        ).map(([key, label, values]) => (
          <label key={key}>
            {label}
            <select
              aria-label={label}
              value={layout[key]}
              onChange={(e) => patchLayout({ [key]: e.target.value })}
            >
              {values.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {(
        [
          ['artworkSize', 'Artwork size', 160, 720],
          ['artworkRadius', 'Artwork corner radius', 0, 60],
          ['visualizerHeight', 'Visualizer height', 60, 480],
        ] as const
      ).map(([key, label, min, max]) => (
        <label className="audio-range" key={key}>
          <span>{label}</span>
          <input
            aria-label={label}
            type="range"
            min={min}
            max={max}
            value={layout[key]}
            onChange={(e) => patchLayout({ [key]: Number(e.target.value) }, false)}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
          <output>{layout[key]} px</output>
        </label>
      ))}
      <div className="visibility-options">
        {Object.entries(layout.controls).map(([key, checked]) => (
          <label className="check-control" key={key}>
            <input
              type="checkbox"
              aria-label={`Show fullscreen ${key}`}
              checked={checked}
              onChange={(e) =>
                patchLayout({ controls: { ...layout.controls, [key]: e.target.checked } })
              }
            />
            {
              {
                volume: 'Volume',
                queue: 'Queue',
                speed: 'Speed & Pitch',
                equalizer: 'Equalizer',
                reverb: 'Reverb',
                visualizer: 'Visualizer',
                audioInfo: 'Source format',
              }[key as keyof typeof layout.controls]
            }
          </label>
        ))}
      </div>
      <form
        className="save-preset"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim() || settings.presets.length >= 32) return;
          const id = crypto.randomUUID();
          update({
            activePreset: id,
            presets: [
              ...settings.presets,
              {
                id,
                name: name.trim(),
                layout: structuredClone(layout),
                visualizer: visualizerSnapshot(),
              },
            ],
          });
          setName('');
        }}
      >
        <input
          aria-label="Fullscreen preset name"
          value={name}
          maxLength={40}
          placeholder="Preset name"
          onChange={(e) => setName(e.target.value)}
        />
        <button
          className="button secondary"
          disabled={!name.trim() || settings.presets.length >= 32}
        >
          Save preset
        </button>
        {settings.presets.some((p) => p.id === settings.activePreset) && (
          <button
            type="button"
            className="button danger"
            onClick={() =>
              update({
                activePreset: 'custom',
                presets: settings.presets.filter((p) => p.id !== settings.activePreset),
              })
            }
          >
            Delete preset
          </button>
        )}
      </form>
      <p className="audio-note">
        Saved presets include background, artwork, control visibility, and visualizer settings. EQ,
        reverb, and speed keep their current values.
      </p>
    </section>
  );
}
