import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  // Copy only the native target's initial theme script. Web PWA/cache files
  // never enter this build, rather than relying on deleting them afterward.
  publicDir: false,
  resolve: {
    alias: [
      {
        find: /^.*services\/playback\/engine(?:\.ts)?$/,
        replacement: fileURLToPath(new URL('./src/platforms/ios/player.ts', import.meta.url)),
      },
      {
        find: /^.*mobile\/MobileTracks(?:\.tsx)?$/,
        replacement: fileURLToPath(
          new URL('./src/platforms/ios/NativeTracks.tsx', import.meta.url),
        ),
      },
    ],
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'rubix-bundled-ios-shell',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html
            .replace('<html lang="en">', '<html lang="en" data-platform="ios">')
            .replace('</head>', '<link rel="stylesheet" href="/src/platforms/ios/ios.css"/></head>')
            .replace(
              'width=device-width, initial-scale=1.0',
              'width=device-width, initial-scale=1.0, viewport-fit=cover',
            )
            .replace(
              '</head>',
              `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://ogkuwbdziljwbgspwoqp.supabase.co wss://ogkuwbdziljwbgspwoqp.supabase.co; media-src 'none'; object-src 'none'; base-uri 'self'; frame-src 'none'"/></head>`,
            );
        },
      },
      async generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'startup-theme.js',
          source: await readFile('public/startup-theme.js', 'utf8'),
        });
      },
    },
  ],
  define: { 'import.meta.env.VITE_PLATFORM': JSON.stringify('ios') },
  build: { outDir: 'dist-ios', target: 'es2022', sourcemap: false },
});
