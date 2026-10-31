import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'rubix-offline-shell',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html
            .replace(/<!-- desktop-startup:start -->[\s\S]*?<!-- desktop-startup:end -->/g, '')
            .replace(
              'width=device-width, initial-scale=1.0',
              'width=device-width, initial-scale=1.0, viewport-fit=cover',
            )
            .replace(
              '</head>',
              `<link rel="manifest" href="/manifest.webmanifest"/><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"/><meta name="theme-color" content="#191919"/><meta name="apple-mobile-web-app-capable" content="yes"/><meta name="apple-mobile-web-app-status-bar-style" content="black-translucent"/><meta name="apple-mobile-web-app-title" content="Rubix"/></head>`,
            );
        },
      },
      async closeBundle() {
        const root = resolve('dist-web');
        await rm(resolve(root, 'startup-theme.js'), { force: true });
        async function files(dir: string, prefix = ''): Promise<string[]> {
          return (
            await Promise.all(
              (await readdir(dir, { withFileTypes: true })).map((x) =>
                x.isDirectory()
                  ? files(resolve(dir, x.name), prefix + x.name + '/')
                  : Promise.resolve([prefix + x.name]),
              ),
            )
          ).flat();
        }
        const assets = (await files(root))
          .filter((x) => !['sw.js'].includes(x) && !x.endsWith('.map'))
          .map((x) => '/' + x);
        const build = createHash('sha256')
          .update(assets.join('\n'))
          .update(await readFile(resolve(root, 'index.html')))
          .digest('hex')
          .slice(0, 16);
        const sw = (await readFile('public/sw.js', 'utf8'))
          .replace('__BUILD__', build)
          .replace('__ASSETS__', JSON.stringify(assets));
        await writeFile(resolve(root, 'sw.js'), sw);
      },
    },
  ],
  define: { 'import.meta.env.VITE_PLATFORM': JSON.stringify('web') },
  build: { outDir: 'dist-web', target: 'es2022', sourcemap: false },
});
