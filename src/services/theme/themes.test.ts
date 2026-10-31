import { expect, it } from 'vitest';
import { BUILTIN_THEMES } from '../../types/experience';
import { contrast, validateTheme } from './themes';
it('validates every built-in theme and enforces readable custom text', () => {
  for (const theme of BUILTIN_THEMES) expect(validateTheme(theme)).toEqual(theme);
  const bad = structuredClone(BUILTIN_THEMES[0]);
  bad.colors.text = bad.colors.background;
  expect(() => validateTheme(bad)).toThrow('contrast');
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
});
it('accepts only data colors and rejects imported CSS or script content', () => {
  const bad = structuredClone(BUILTIN_THEMES[0]);
  bad.colors.accent = 'url(https://invalid.example)';
  expect(() => validateTheme(bad)).toThrow();
  expect(() =>
    validateTheme({ id: '../escape', name: 'Bad', colors: BUILTIN_THEMES[0].colors }),
  ).toThrow();
});
