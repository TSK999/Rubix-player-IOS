import { useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import { native } from '../../services/navidrome/api';
import { player } from '../../services/playback/engine';
import { defaultAudioPreferences } from '../../types/audio';
import { defaultExperience } from '../../types/experience';
import type { Preferences } from '../../types/app';
export function AdvancedSettings() {
  const prefs = useApp((s) => s.snapshot!.preferences),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function apply(preferences: Preferences) {
    await useApp.getState().updatePreferences(preferences);
    player.setVolume(preferences.volume);
    player.prepareNext();
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section">
      <h2>Settings files</h2>
      <div className="settings-actions">
        <button
          className="button secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const doc = await native<{ preferences: Preferences } | null>('import_json', {
                kind: 'preferences',
              });
              if (doc) {
                await apply(doc.preferences);
                useApp
                  .getState()
                  .notify(
                    'Preferences imported. Server configuration and credentials were preserved.',
                  );
              }
            })
          }
        >
          Import settings JSON
        </button>
        <button
          className="button secondary"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              if (
                await native<boolean>('export_json', {
                  kind: 'preferences',
                  data: { schema: 'rubix.preferences.v1', preferences: prefs },
                })
              )
                useApp.getState().notify('Preferences exported.');
            })
          }
        >
          Export settings JSON
        </button>
        <button
          className="button danger"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await apply({
                volume: 0.75,
                streamQuality: 'original',
                compact: false,
                interfaceScale: 1,
                minimizeToTray: false,
                sidebarCollapsed: false,
                preloadNext: true,
                audio: defaultAudioPreferences(),
                experience: defaultExperience(),
              });
              useApp
                .getState()
                .notify('Preferences reset. Server configuration and credentials were preserved.');
            })
          }
        >
          Reset preferences
        </button>
      </div>
      <p className="audio-note">
        Settings files exclude Navidrome server configuration and stored credentials. Background
        files stay on this device; references imported on another PC may need to be selected again.
        Windows autostart remains managed separately.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
