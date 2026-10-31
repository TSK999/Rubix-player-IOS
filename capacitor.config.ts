import type { CapacitorConfig } from '@capacitor/cli';

// Runtime server addresses belong in native Settings, never server.url here.
const appId = process.env.RUBIX_IOS_APP_ID ?? 'com.rubix.player';
if (!/^[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9-]*){2,}$/.test(appId))
  throw Error('RUBIX_IOS_APP_ID must be a reverse-DNS bundle identifier.');
const config: CapacitorConfig = {
  appId,
  appName: 'Rubix Player',
  webDir: 'dist-ios',
  loggingBehavior: 'none',
  server: { hostname: 'rubix.local', iosScheme: 'capacitor' },
  ios: {
    path: 'ios',
    contentInset: 'never',
    backgroundColor: '#191919',
    preferredContentMode: 'mobile',
    webContentsDebuggingEnabled: false,
  },
};
export default config;
