import { Capacitor, registerPlugin } from '@capacitor/core';
import { cleanPreferences, webDefaults } from '../preferences';
import { resolveLaunchTheme, validateTheme } from '../../services/theme/resolve';
import type { Preferences } from '../../types/app';
import type { IOSState, RubixShellBridge } from './contracts';

export const RubixShell = registerPlugin<RubixShellBridge>('RubixShell');
export function validateIOSEndpoint(value: string): string {
  if (!value.trim()) return '';
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw Error('Use your Tailscale HTTPS address on port 8443.');
  }
  if (
    url.protocol !== 'https:' ||
    !/^[a-z0-9.-]+\.ts\.net$/i.test(url.hostname) ||
    url.port !== '8443' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/'].includes(url.pathname)
  )
    throw Error(
      'Use the existing https://<machine>.<tailnet>.ts.net:8443 origin. Loopback addresses refer to this iPhone.',
    );
  return url.origin;
}
export function createIOSAdapter(
  bridge: RubixShellBridge,
  isIOS = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'ios',
) {
  const requireIOS = () => {
    if (!isIOS()) throw Error('Open this build in the Rubix Player iPhone app.');
  };
  async function read(): Promise<IOSState> {
    requireIOS();
    const value = await bridge.bootstrap();
    if (
      value.schemaVersion !== 2 ||
      value.capabilities?.milestone !== 2 ||
      !value.capabilities.networking ||
      !value.capabilities.nativePlayback ||
      !value.info?.bundleIdentifier
    )
      throw Error('The native bridge is incompatible. Install the matching Rubix Player build.');
    const preferences = cleanPreferences(value.preferences ?? webDefaults());
    return {
      endpoint: validateIOSEndpoint(value.endpoint),
      info: value.info,
      recoveredPreferences: value.recoveredPreferences,
      snapshot: {
        preferences,
        connected: false,
        server: null,
        mediaBaseUrl: '',
        version: value.info.version,
        restoreError: null,
      },
    };
  }
  async function save(preferences: Preferences) {
    requireIOS();
    const normalized = cleanPreferences(preferences);
    await bridge.savePreferences({
      preferences: normalized,
      appearance: resolveLaunchTheme(normalized),
    });
  }
  async function resultSnapshot(result: import('./contracts').IOSSessionResult) {
    const state = await read();
    return {
      ...state.snapshot,
      connected: result.session.status === 'authenticated',
      server: result.session.username
        ? { url: state.endpoint, username: result.session.username }
        : null,
      restoreError: result.session.message ?? null,
    };
  }
  async function command<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    requireIOS();
    switch (name) {
      case 'bootstrap':
        return (await read()).snapshot as T;
      case 'connect_server': {
        const endpoint = validateIOSEndpoint(String(args.url ?? ''));
        await bridge.saveEndpoint({ endpoint });
        return (await resultSnapshot(
          await bridge.login({
            username: String(args.username ?? ''),
            password: String(args.password ?? ''),
          }),
        )) as T;
      }
      case 'reconnect_server':
        return (await resultSnapshot(await bridge.restoreSession())) as T;
      case 'disconnect_server':
        await bridge.logout();
        return undefined as T;
      case 'api_call': {
        if (
          typeof args.endpoint !== 'string' ||
          !Array.isArray(args.params) ||
          !args.params.every(
            (pair) =>
              Array.isArray(pair) && pair.length === 2 && pair.every((v) => typeof v === 'string'),
          )
        )
          throw Error('Invalid library request.');
        return JSON.parse(
          (await bridge.metadata({ endpoint: args.endpoint, params: args.params as string[][] }))
            .json,
        ) as T;
      }
      case 'delivery_info':
        return null as T;
      case 'save_preferences':
        await save(args.preferences as Preferences);
        return undefined as T;
      case 'import_json': {
        if (args.kind !== 'theme') throw Error('Only theme import is available here.');
        const { data } = await bridge.importDocument();
        if (data === null) return null as T;
        const input = data as { schema?: string; theme?: unknown };
        if (input.schema !== 'rubix.theme.v1') throw Error('Invalid theme format.');
        return { theme: { ...validateTheme(input.theme), id: crypto.randomUUID() } } as T;
      }
      case 'export_json': {
        if (args.kind !== 'theme') throw Error('Only theme export is available here.');
        const theme = validateTheme((args.data as { theme: unknown }).theme);
        return (
          await bridge.exportDocument({
            name: 'Rubix-Theme.json',
            data: { schema: 'rubix.theme.v1', theme },
          })
        ).saved as T;
      }
      default:
        throw Error('This desktop or file-editing operation is unavailable on iOS.');
    }
  }
  return {
    read,
    save,
    restore: () => {
      requireIOS();
      return bridge.restoreSession();
    },
    session: () => {
      requireIOS();
      return bridge.sessionState();
    },
    login: (username: string, password: string) => {
      requireIOS();
      return bridge.login({ username, password });
    },
    logout: () => {
      requireIOS();
      return bridge.logout();
    },
    async artwork(id: string, size: number) {
      requireIOS();
      const { path } = await bridge.artwork({ id, size });
      if (!path.startsWith('file:///')) throw Error('Invalid native artwork file.');
      return Capacitor.convertFileSrc(path);
    },
    command,
    async saveEndpoint(value: string) {
      requireIOS();
      const endpoint = validateIOSEndpoint(value);
      await bridge.saveEndpoint({ endpoint });
      return endpoint;
    },
    async importSettings() {
      requireIOS();
      const { data } = await bridge.importDocument();
      if (data === null) return null;
      const input = data as { schema?: string; preferences?: unknown };
      if (
        input?.schema !== 'rubix.settings.v1' ||
        !input.preferences ||
        typeof input.preferences !== 'object' ||
        Array.isArray(input.preferences)
      )
        throw Error('Invalid settings file.');
      const preferences = cleanPreferences(input.preferences);
      await save(preferences);
      return preferences;
    },
    async exportSettings(preferences: Preferences) {
      requireIOS();
      return bridge.exportDocument({
        name: 'Rubix-Settings.json',
        data: { schema: 'rubix.settings.v1', preferences: cleanPreferences(preferences) },
      });
    },
  };
}
export const iosAdapter = createIOSAdapter(RubixShell);
export const iosCommand = iosAdapter.command;
