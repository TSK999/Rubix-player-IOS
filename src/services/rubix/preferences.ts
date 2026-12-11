import { useApp } from '../../stores/app';
import { useRubixAccount } from './auth';
import { rubixClient } from './client';
import { validAudio } from './protocol';
import type { EqPreset } from '../../types/audio';
import type { Json } from './database.types';
/** Only portable DSP settings are synced; output IDs, paths, backgrounds and volume stay local. */
export function portableAudio() {
  const a = useApp.getState().snapshot?.preferences.audio;
  return a
    ? {
        speed: a.speed,
        preservePitch: a.preservePitch,
        eqEnabled: a.eqEnabled,
        gains: a.gains,
        preamp: a.preamp,
        preset: a.preset,
        reverbEnabled: a.reverbEnabled,
        reverbMix: a.reverbMix,
        reverbPreset: a.reverbPreset,
      }
    : null;
}
function portablePreferences() {
  const audio = portableAudio();
  return audio
    ? { audio, customPresets: useApp.getState().snapshot?.preferences.audio.customPresets ?? [] }
    : null;
}
function validPresets(value: unknown): value is EqPreset[] {
  return (
    Array.isArray(value) &&
    value.length <= 32 &&
    value.every(
      (p) =>
        p &&
        typeof p.id === 'string' &&
        /^[a-zA-Z0-9_-]{1,80}$/.test(p.id) &&
        typeof p.name === 'string' &&
        p.name.length <= 100 &&
        Array.isArray(p.gains) &&
        p.gains.length === 10 &&
        p.gains.every(
          (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 12,
        ) &&
        Number.isFinite(p.preamp) &&
        p.preamp >= -24 &&
        p.preamp <= 0,
    )
  );
}
export function startPreferenceSync() {
  let user: string | undefined,
    revision = 0,
    applying = false,
    busy = false,
    dirty = false,
    preserveLocalOnPull = false,
    stopped = false,
    last = '';
  async function pull() {
    if (!user || busy || stopped || !useApp.getState().snapshot) return;
    busy = true;
    const stamp = user;
    try {
      const { data, error } = await rubixClient()
        .from('player_preferences')
        .select('*')
        .eq('user_id', stamp)
        .maybeSingle();
      if (error || stamp !== user || stopped) return;
      if (data && data.revision > revision) {
        if (dirty || preserveLocalOnPull) {
          useApp
            .getState()
            .notify(
              'Audio preferences changed on another device. Local settings are retained; change them again to sync.',
            );
          dirty = false;
          preserveLocalOnPull = false;
          revision = data.revision;
          return;
        }
        const value = data.preferences;
        if (
          value &&
          typeof value === 'object' &&
          !Array.isArray(value) &&
          validAudio(value.audio) &&
          validPresets(value.customPresets)
        ) {
          applying = true;
          await useApp
            .getState()
            .updateAudio({ ...value.audio, customPresets: value.customPresets });
          last = JSON.stringify(portablePreferences());
          revision = data.revision;
        }
      }
    } catch {
      /* Playback and device preferences stay usable offline. */
    } finally {
      applying = false;
      busy = false;
    }
  }
  async function push() {
    if (!dirty || busy || !user || stopped) return;
    const value = portablePreferences();
    if (!value) return;
    busy = true;
    const stamp = user,
      expected = revision;
    try {
      const { data, error } = await rubixClient().rpc('player_save_preferences', {
        expected_revision: expected,
        value: value as unknown as Json,
      });
      if (stamp !== user || stopped) return;
      if (error) {
        if (error.code === '40001') {
          dirty = false;
          preserveLocalOnPull = true;
          useApp
            .getState()
            .notify(
              'Cloud audio settings changed. Local settings are retained; change them again to sync.',
            );
          revision = 0;
        }
        return;
      }
      revision = data;
      // An edit made while the RPC was in flight still needs its own CAS write.
      dirty = JSON.stringify(portablePreferences()) !== JSON.stringify(value);
    } finally {
      busy = false;
    }
  }
  const account = () => {
    const next = useRubixAccount.getState().session?.user.id;
    if (next !== user) {
      user = next;
      revision = 0;
      dirty = false;
      preserveLocalOnPull = false;
      last = JSON.stringify(portablePreferences());
      void pull();
    }
  };
  const offAccount = useRubixAccount.subscribe(account),
    offApp = useApp.subscribe(() => {
      const next = JSON.stringify(portablePreferences());
      if (!applying && next !== last) {
        last = next;
        if (user) dirty = true;
      }
    });
  account();
  const timer = setInterval(() => {
    if (dirty) void push().catch(() => {});
    else void pull();
  }, 30000);
  return () => {
    stopped = true;
    offAccount();
    offApp();
    clearInterval(timer);
  };
}
