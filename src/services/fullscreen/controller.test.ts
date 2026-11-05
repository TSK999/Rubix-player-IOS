import { expect, it } from 'vitest';
import { matchesFullscreenShortcut } from './controller';
it('matches only the configured fullscreen shortcut', () => {
  const event = { key: 'F11', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
  expect(matchesFullscreenShortcut(event, 'F11')).toBe(true);
  expect(
    matchesFullscreenShortcut(
      { ...event, key: 'f', ctrlKey: true, shiftKey: true },
      'Ctrl+Shift+F',
    ),
  ).toBe(true);
  expect(
    matchesFullscreenShortcut({ ...event, key: 'f', ctrlKey: true, shiftKey: true }, 'Ctrl+Alt+F'),
  ).toBe(false);
  expect(matchesFullscreenShortcut({ ...event, metaKey: true }, 'F11')).toBe(false);
});
