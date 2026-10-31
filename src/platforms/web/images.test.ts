import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { inspectImage } from './images';
it('recognizes actual existing PNG/JPEG/GIF data and detects animated frames', () => {
  expect(inspectImage(readFileSync('src-tauri/icons/128x128.png'))).toMatchObject({
    width: 128,
    height: 128,
    mime: 'image/png',
    animated: false,
  });
  expect(inspectImage(readFileSync('tests/fixtures/image.jpg')).mime).toBe('image/jpeg');
  expect(inspectImage(readFileSync('tests/fixtures/animated.gif'))).toMatchObject({
    mime: 'image/gif',
    animated: true,
  });
});
it('rejects SVG, spoofed image files and excessive decoded dimensions before browser decode', () => {
  expect(() => inspectImage(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toThrow();
  const png = readFileSync('src-tauri/icons/128x128.png');
  png.writeUInt32BE(20000, 16);
  expect(() => inspectImage(png)).toThrow(/too large/);
});
