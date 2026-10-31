// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { cleanPreferences, readPreferences, webDefaults } from './preferences';
it('isolates browser preferences and preserves actual speed, EQ, reverb and background settings', () => {
  const p = webDefaults();
  p.audio.speed = 0.8;
  p.audio.preservePitch = false;
  p.audio.reverbMix = 42;
  p.audio.reverbPreset = 'ambient';
  p.audio.eqEnabled = true;
  p.audio.gains[2] = 6;
  p.experience.fullscreen.layout.background.mode = 'artwork';
  localStorage.setItem('desktop.settings', 'unchanged');
  localStorage.setItem('rubix.web.preferences:account', JSON.stringify(p));
  expect(readPreferences('account')).toEqual(p);
  expect(readPreferences('other')).toEqual(webDefaults());
  expect(localStorage.getItem('desktop.settings')).toBe('unchanged');
  expect(JSON.stringify(readPreferences('account'))).not.toMatch(/password|csrf|token/);
});
it('rejects imported CSS and clamps malformed processing values', () => {
  const p = webDefaults();
  const clean = cleanPreferences({
    ...p,
    volume: Infinity,
    audio: {
      ...p.audio,
      speed: 8,
      gains: [30, NaN],
      reverbMix: -10,
      customColor: 'url(javascript:bad)',
      palette: ['red'],
      customPresets: [{ id: 'bad', gains: [] }],
    },
    experience: {
      ...p.experience,
      appearance: {
        activeTheme: 'malicious',
        themes: [{ id: 'bad', name: 'Bad', colors: { background: 'url(bad)' } }],
      },
    },
  });
  expect(clean.volume).toBe(0.75);
  expect(clean.audio.speed).toBe(1.5);
  expect(clean.audio.gains).toHaveLength(10);
  expect(clean.audio.gains[0]).toBe(12);
  expect(clean.audio.gains[1]).toBe(0);
  expect(clean.audio.reverbMix).toBe(0);
  expect(clean.audio.customPresets).toHaveLength(0);
  expect(clean.experience.appearance.themes).toHaveLength(0);
});
