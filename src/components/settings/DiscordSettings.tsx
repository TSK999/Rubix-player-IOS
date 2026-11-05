import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useApp, messageOf } from '../../stores/app';
import { native } from '../../services/navidrome/api';
import { EXPERIENCE_DEFAULTS } from '../../types/experience';
export function DiscordSettings() {
  const settings = useApp(
    (s) => s.snapshot?.preferences.experience?.discord ?? EXPERIENCE_DEFAULTS.discord,
  );
  const [id, setId] = useState(settings.applicationId),
    [icon, setIcon] = useState(settings.iconAsset),
    [error, setError] = useState('');
  useEffect(() => {
    setId(settings.applicationId);
    setIcon(settings.iconAsset);
  }, [settings.applicationId, settings.iconAsset]);
  const status = useQuery({
    queryKey: ['discord-status'],
    queryFn: () => native<{ state: string; detail: string }>('discord_status'),
    refetchInterval: settings.enabled ? 2500 : false,
    retry: false,
  });
  async function save(enabled = settings.enabled) {
    setError('');
    if (
      (id && !/^\d{17,20}$/.test(id)) ||
      (enabled && !id) ||
      !/^[A-Za-z0-9_-]{0,128}$/.test(icon)
    ) {
      setError('Enter a Discord application ID and a valid uploaded asset key.');
      return;
    }
    try {
      await useApp
        .getState()
        .updateExperience({ discord: { enabled, applicationId: id, iconAsset: icon } });
      void status.refetch();
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <section className="settings-section">
      <h2>Discord Rich Presence</h2>
      <div className="setting-row">
        <div>
          <strong>Share playback with Discord</strong>
          <p>Track title, artist, album, playback status, and timing only.</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Discord Rich Presence"
          aria-checked={settings.enabled}
          className={`toggle ${settings.enabled ? 'checked' : ''}`}
          onClick={() =>
            settings.enabled
              ? void useApp
                  .getState()
                  .updateExperience({ discord: { ...settings, enabled: false } })
                  .catch(() => {})
              : void save(true)
          }
        >
          <span />
        </button>
      </div>
      <p className="integration-status" role="status">
        {settings.enabled ? (status.data?.detail ?? 'Checking Discord desktop…') : 'Off'}
      </p>
      <div className="settings-fields">
        <label>
          Application ID
          <input
            aria-label="Discord application ID"
            inputMode="numeric"
            maxLength={20}
            value={id}
            onChange={(e) => setId(e.target.value)}
            onBlur={() => void save()}
          />
        </label>
        <label>
          Icon asset key <small>Optional</small>
          <input
            aria-label="Discord icon asset key"
            maxLength={128}
            value={icon}
            onChange={(e) => setIcon(e.target.value)}
            onBlur={() => void save()}
          />
        </label>
      </div>
      <p className="audio-note">
        Use a Discord Developer Portal application named Rubix Player and upload the Rubix icon
        there. No bot token or account password is needed. With no asset key, Discord uses the
        application icon. Private album artwork, Navidrome addresses, credentials, tokens, and file
        paths are never sent.
      </p>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {status.isError && settings.enabled && (
        <p className="inline-error">Discord status is unavailable. Music playback is unaffected.</p>
      )}
    </section>
  );
}
