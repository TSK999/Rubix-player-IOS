import type { Preferences, Snapshot } from '../../types/app';
import { cleanPreferences, readPreferences, webDefaults } from './preferences';
import { validateTheme } from '../../services/theme/themes';

interface Session {
  authenticated: boolean;
  username?: string;
  namespace?: string;
  csrf?: string;
}
let session: Session = { authenticated: false };
export const accountKey = () => session.namespace ?? '';
export const offlineSession = () => session.authenticated && !session.csrf;
export async function webFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    redirect: 'error',
    headers: {
      ...(options.method === 'POST'
        ? {
            'Content-Type': 'application/json',
            'X-Rubix-Client': '1',
            'X-Rubix-CSRF': session.csrf ?? '',
          }
        : {}),
      ...options.headers,
    },
  });
  const data = await response
    .json()
    .catch(() => ({ error: 'The web server returned an invalid response.' }));
  if (!response.ok)
    throw Error(typeof data.error === 'string' ? data.error : 'The request failed.');
  return data;
}
function snapshot(): Snapshot {
  return {
    connected: session.authenticated,
    server: session.authenticated ? { url: 'Rubix Web', username: session.username! } : null,
    preferences: session.namespace ? readPreferences(session.namespace) : webDefaults(),
    mediaBaseUrl: '/api',
    version: '0.3.0',
    restoreError: offlineSession()
      ? 'Offline library. Reconnect to Tailscale and sign in to browse Navidrome.'
      : null,
  };
}
function remember() {
  if (session.namespace && session.username)
    localStorage.setItem(
      'rubix.web.offline-account',
      JSON.stringify({ namespace: session.namespace, username: session.username }),
    );
}
export async function webCommand<T>(
  command: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  let result: unknown;
  switch (command) {
    case 'bootstrap':
      try {
        session = await webFetch<Session>('/api/auth/session');
      } catch {
        try {
          const saved = JSON.parse(localStorage.getItem('rubix.web.offline-account') ?? 'null');
          if (saved && /^[a-f0-9]{64}$/.test(saved.namespace) && typeof saved.username === 'string')
            session = { authenticated: true, ...saved };
        } catch {
          /* No account cache. */
        }
      }
      if (localStorage.getItem('rubix.web.pending-logout')) {
        if (session.csrf)
          try {
            await webFetch('/api/auth/logout', { method: 'POST', body: '{}' });
            localStorage.removeItem('rubix.web.pending-logout');
          } catch {
            /* Retry server revocation on the next online launch. */
          }
        else if (!session.authenticated) localStorage.removeItem('rubix.web.pending-logout');
        session = { authenticated: false };
        localStorage.removeItem('rubix.web.offline-account');
      }
      remember();
      result = snapshot();
      break;
    case 'connect_server':
      session = await webFetch<Session>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: args.username, password: args.password }),
      });
      localStorage.removeItem('rubix.web.pending-logout');
      remember();
      result = snapshot();
      break;
    case 'reconnect_server':
      session = await webFetch<Session>('/api/auth/session');
      if (!session.authenticated) throw Error('Sign in again.');
      result = snapshot();
      break;
    case 'disconnect_server':
      localStorage.setItem('rubix.web.pending-logout', '1');
      if (session.csrf)
        try {
          await webFetch('/api/auth/logout', { method: 'POST', body: '{}' });
          localStorage.removeItem('rubix.web.pending-logout');
        } catch {
          /* Local sign-out still succeeds; revoke when the server returns. */
        }
      session = { authenticated: false };
      localStorage.removeItem('rubix.web.offline-account');
      result = undefined;
      break;
    case 'save_preferences':
      if (!session.namespace) throw Error('Sign in before saving settings.');
      localStorage.setItem(
        `rubix.web.preferences:${session.namespace}`,
        JSON.stringify(cleanPreferences(args.preferences as Preferences)),
      );
      result = undefined;
      break;
    case 'api_call': {
      if (offlineSession()) throw Error('Offline. Reconnect to Tailscale to browse the server.');
      const endpoint = String(args.endpoint),
        params = args.params as [string, string][];
      const mutation = ['star', 'unstar', 'createPlaylist', 'updatePlaylist', 'scrobble'].includes(
        endpoint,
      );
      result = await webFetch(
        `/api/navidrome/${encodeURIComponent(endpoint)}${mutation ? '' : '?' + new URLSearchParams(params)}`,
        mutation ? { method: 'POST', body: JSON.stringify({ params }) } : {},
      );
      break;
    }
    case 'clear_cache':
      result = undefined;
      break;
    case 'delivery_info': {
      const { useDownloads } = await import('./downloads');
      const item = useDownloads
        .getState()
        .items.find((x) => x.track.id === args.id && x.quality === args.quality);
      result = item
        ? { trackId: item.track.id, requestQuality: item.quality, contentType: item.mime }
        : offlineSession()
          ? null
          : await webFetch(
              `/api/delivery-info/${encodeURIComponent(String(args.id))}?quality=${encodeURIComponent(String(args.quality))}`,
            );
      break;
    }
    case 'import_json': {
      if (args.kind !== 'theme') throw Error('Only theme import is available on mobile.');
      const file = await selectFile('application/json,.json');
      if (!file) {
        result = null;
        break;
      }
      if (file.size > 64 * 1024) throw Error('Theme file is too large.');
      const data = JSON.parse(await file.text());
      if (data.schema !== 'rubix.theme.v1') throw Error('Invalid theme format.');
      result = { theme: { ...validateTheme(data.theme), id: crypto.randomUUID() } };
      break;
    }
    case 'export_json': {
      if (args.kind !== 'theme') throw Error('Only theme export is available on mobile.');
      const value = args.data as { theme: unknown };
      const theme = validateTheme(value.theme);
      const url = URL.createObjectURL(
        new Blob([JSON.stringify({ schema: 'rubix.theme.v1', theme }, null, 2)], {
          type: 'application/json',
        }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Rubix-Theme.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      result = true;
      break;
    }
    default:
      throw Error('This operation is available in the Windows desktop application.');
  }
  return result as T;
}
export function selectFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}
