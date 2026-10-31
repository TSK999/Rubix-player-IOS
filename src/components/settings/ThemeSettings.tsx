import { useEffect, useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import { native } from '../../services/navidrome/api';
import { applyTheme, currentTheme, validateTheme, COLOR_KEYS } from '../../services/theme/themes';
import { BUILTIN_THEMES, EXPERIENCE_DEFAULTS, type Theme } from '../../types/experience';
export function ThemeSettings() {
  const prefs = useApp(
      (s) => s.snapshot?.preferences.experience?.appearance ?? EXPERIENCE_DEFAULTS.appearance,
    ),
    all = [...BUILTIN_THEMES, ...prefs.themes],
    active = all.find((t) => t.id === prefs.activeTheme) ?? BUILTIN_THEMES[0];
  const [draft, setDraft] = useState<Theme | null>(null),
    [error, setError] = useState('');
  useEffect(() => () => applyTheme(currentTheme()), []);
  async function saveTheme(theme: Theme) {
    try {
      const clean = validateTheme(theme);
      const exists = prefs.themes.some((t) => t.id === clean.id);
      if (!exists && prefs.themes.length >= 32) throw Error('Up to 32 custom themes can be saved.');
      await useApp.getState().updateExperience({
        appearance: {
          activeTheme: clean.id,
          themes: [...prefs.themes.filter((t) => t.id !== clean.id), clean],
        },
      });
      setDraft(null);
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }
  function edit(theme: Theme, copy = false) {
    setError('');
    setDraft({
      id: copy || BUILTIN_THEMES.some((t) => t.id === theme.id) ? crypto.randomUUID() : theme.id,
      name: copy ? `${theme.name} copy`.slice(0, 40) : theme.name,
      colors: { ...theme.colors },
    });
  }
  function change(next: Theme) {
    setDraft(next);
    try {
      applyTheme(validateTheme(next), true);
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <section className="settings-section">
      <h2>Themes</h2>
      <div className="settings-actions">
        <label className="inline-field">
          Active theme
          <select
            aria-label="Active theme"
            value={prefs.activeTheme}
            onChange={(e) => {
              setDraft(null);
              void useApp
                .getState()
                .updateExperience({ appearance: { ...prefs, activeTheme: e.target.value } })
                .catch(() => {});
            }}
          >
            {all.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <button
          className="button secondary"
          onClick={() => edit({ ...active, name: 'Custom theme' }, true)}
        >
          Create theme
        </button>
        <button className="button secondary" onClick={() => edit(active)}>
          Edit colors
        </button>
        <button
          className="button secondary"
          onClick={() =>
            void saveTheme({
              ...active,
              id: crypto.randomUUID(),
              name: `${active.name} copy`.slice(0, 40),
            })
          }
        >
          Duplicate
        </button>
        {!BUILTIN_THEMES.some((t) => t.id === active.id) && (
          <>
            <button className="button secondary" onClick={() => edit(active)}>
              Rename
            </button>
            <button
              className="button danger"
              onClick={() => {
                setDraft(null);
                void useApp
                  .getState()
                  .updateExperience({
                    appearance: {
                      activeTheme: 'amber',
                      themes: prefs.themes.filter((t) => t.id !== active.id),
                    },
                  })
                  .catch(() => {});
              }}
            >
              Delete theme
            </button>
          </>
        )}
      </div>
      <div className="settings-actions">
        <button
          className="button secondary"
          onClick={() =>
            void native<{ theme: Theme } | null>('import_json', { kind: 'theme' })
              .then((d) => {
                if (d) void saveTheme(d.theme);
              })
              .catch((e) => setError(messageOf(e)))
          }
        >
          Import JSON
        </button>
        <button
          className="button secondary"
          onClick={() =>
            void native<boolean>('export_json', {
              kind: 'theme',
              data: { schema: 'rubix.theme.v1', theme: active },
            })
              .then((saved) => {
                if (saved) useApp.getState().notify('Theme exported.');
              })
              .catch((e) => setError(messageOf(e)))
          }
        >
          Export JSON
        </button>
        <button
          className="button secondary"
          onClick={() => {
            setDraft(null);
            void useApp
              .getState()
              .updateExperience({ appearance: { ...prefs, activeTheme: 'amber' } })
              .catch(() => {});
          }}
        >
          Reset to Rubix Amber
        </button>
      </div>
      {draft && (
        <form
          className="theme-editor"
          onSubmit={(e) => {
            e.preventDefault();
            void saveTheme(draft);
          }}
        >
          <label>
            Theme name
            <input
              aria-label="Theme name"
              maxLength={40}
              value={draft.name}
              onChange={(e) => change({ ...draft, name: e.target.value })}
            />
          </label>
          <div className="theme-colors">
            {COLOR_KEYS.map((key) => (
              <label key={key}>
                {
                  {
                    background: 'Main background',
                    sidebar: 'Sidebar',
                    surface: 'Surfaces',
                    border: 'Borders',
                    accent: 'Accent',
                    hover: 'Hover',
                    text: 'Primary text',
                    textMuted: 'Secondary text',
                    progress: 'Playback progress',
                    visualizer: 'Visualizer color',
                  }[key]
                }
                <input
                  type="color"
                  aria-label={`Theme ${key}`}
                  value={draft.colors[key]}
                  onChange={(e) =>
                    change({ ...draft, colors: { ...draft.colors, [key]: e.target.value } })
                  }
                />
                <output>{draft.colors[key]}</output>
              </label>
            ))}
          </div>
          <p className="audio-note">
            Colors preview immediately when contrast is valid. The visualizer color is available in
            Visualizer → Custom → Use theme color.
          </p>
          <div className="settings-actions">
            <button className="button" type="submit">
              Save theme
            </button>
            <button
              type="button"
              className="button secondary"
              onClick={() => {
                setDraft(null);
                setError('');
                applyTheme(currentTheme());
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
