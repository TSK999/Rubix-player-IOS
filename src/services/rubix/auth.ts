import { create } from 'zustand';
import type { Session } from '@supabase/supabase-js';
import { UUID } from './protocol';
import { rubixClient } from './client';
import { RUBIX_ACCOUNTS_API_URL, RUBIX_ANON_KEY } from './config';
export interface RubixProfile {
  user_id: string;
  username: string;
  display_name: string | null;
  avatar_url: string | null;
}
export const useRubixAccount = create<{
  session: Session | null;
  profile: RubixProfile | null;
  status: 'starting' | 'signed-out' | 'signed-in' | 'error';
  error: string | null;
  recovery: boolean;
  recordingUserId: string | null;
}>(() => ({
  session: null,
  profile: null,
  status: 'starting',
  error: null,
  recovery: false,
  recordingUserId: null,
}));
let generation = 0;
export async function refreshProfile() {
  const id = useRubixAccount.getState().session?.user.id,
    stamp = generation;
  if (!id) return;
  const { data, error } = await rubixClient()
    .from('profiles')
    .select('user_id,username,display_name,avatar_url')
    .eq('user_id', id)
    .single();
  if (stamp !== generation) return;
  if (error)
    throw Error('Your Rubix profile could not load. Retry when the account service is available.');
  useRubixAccount.setState({ profile: data });
}
export function startAccountSession() {
  let disposed = false;
  try {
    const hint = localStorage.getItem('rubix.player.offline-owner');
    if (hint && UUID.test(hint)) useRubixAccount.setState({ recordingUserId: hint });
  } catch {
    /* Non-secret offline identity hint is optional. */
  }
  const accept = (session: Session | null, recovery = false, signedOut = false) => {
    if (disposed) return;
    const previous = useRubixAccount.getState();
    const changed = session?.user.id !== previous.session?.user.id;
    if (changed) generation++;
    const recordingUserId = session?.user.id ?? (signedOut ? null : previous.recordingUserId);
    try {
      if (recordingUserId) localStorage.setItem('rubix.player.offline-owner', recordingUserId);
      else localStorage.removeItem('rubix.player.offline-owner');
    } catch {
      /* No credentials are ever written here. */
    }
    useRubixAccount.setState({
      session,
      recordingUserId,
      status: session ? 'signed-in' : 'signed-out',
      error: null,
      profile: changed || !session ? null : previous.profile,
      recovery: !!session && (recovery || (!changed && previous.recovery)),
    });
    // Never await Supabase calls from inside onAuthStateChange's internal auth lock.
    if (session)
      queueMicrotask(() => {
        if (!disposed) void refreshProfile().catch(() => {});
      });
  };
  try {
    const client = rubixClient();
    // Exact web callback only. Native OAuth remains disabled until scheme handlers and
    // backend allow-list entries have been verified on the corresponding devices.
    if (import.meta.env.VITE_PLATFORM === 'web' && import.meta.env.VITE_RUBIX_AUTH_REDIRECT_URL) {
      const allowed = new URL(import.meta.env.VITE_RUBIX_AUTH_REDIRECT_URL);
      if (location.origin === allowed.origin && location.pathname === allowed.pathname) {
        const code = new URL(location.href).searchParams.get('code');
        if (code)
          void client.auth.exchangeCodeForSession(code).then(({ error }) => {
            history.replaceState(null, '', location.pathname);
            if (error && !disposed)
              useRubixAccount.setState({
                error: 'Recovery link is invalid or expired. Request a new link.',
              });
          });
      }
    }

    const { data } = client.auth.onAuthStateChange((event, session) =>
      accept(session, event === 'PASSWORD_RECOVERY', event === 'SIGNED_OUT'),
    );
    void client.auth
      .getSession()
      .then(({ data, error }) => {
        if (error) throw error;
        if (!disposed) accept(data.session);
      })
      .catch(() => {
        if (!disposed)
          useRubixAccount.setState({
            status: 'error',
            error: 'Rubix account session unavailable. Local music remains available.',
          });
      });
    const visible = () =>
      document.hidden ? client.auth.stopAutoRefresh() : client.auth.startAutoRefresh();
    document.addEventListener('visibilitychange', visible);
    return () => {
      disposed = true;
      data.subscription.unsubscribe();
      document.removeEventListener('visibilitychange', visible);
    };
  } catch {
    useRubixAccount.setState({
      status: 'error',
      error: 'Secure account storage is unavailable. Restart or update this app.',
    });
    return () => {
      disposed = true;
    };
  }
}
async function accounts(path: 'signin' | 'signup', body: Record<string, string>) {
  let response: Response;
  try {
    response = await fetch(`${RUBIX_ACCOUNTS_API_URL}/${path}`, {
      method: 'POST',
      headers: { apikey: RUBIX_ANON_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
      redirect: 'error',
    });
  } catch {
    throw Error('Rubix account service is unreachable. Check your internet connection.');
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw Error(
      response.status === 401
        ? 'Rubix sign-in failed. Check your email and password.'
        : 'Rubix account request failed. Check your details and retry.',
    );
  if (result.session) {
    // Only the SDK owns refresh after this one-time Accounts API session import.
    const { error } = await rubixClient().auth.setSession(result.session);
    if (error) throw Error('Rubix session could not be saved securely.');
  }
  return result;
}
export const signInRubix = (email: string, password: string) =>
  accounts('signin', { email: email.trim(), password });
export function signUpRubix(email: string, password: string, username: string) {
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username))
    throw Error('Username must be 3–20 letters, numbers or underscores.');
  return accounts('signup', { email: email.trim(), password, username, display_name: username });
}
export async function signOutRubix(scope: 'local' | 'global' = 'local') {
  // The SDK has an actual session and calls GoTrue logout. Do not rely on the broken
  // deployed Accounts signout endpoint while its deployment package is pending.
  const { error } = await rubixClient().auth.signOut({ scope });
  if (error)
    throw Error(
      'Server signout failed. Reconnect and retry; your session has not been reported as revoked.',
    );
}
export async function requestPasswordRecovery(email: string) {
  const redirect = import.meta.env.VITE_RUBIX_AUTH_REDIRECT_URL;
  if (!redirect)
    throw Error(
      'Password recovery redirect is not configured for this build. Use Rubix Launcher account recovery.',
    );
  const { error } = await rubixClient().auth.resetPasswordForEmail(email, { redirectTo: redirect });
  if (error) throw Error('Password recovery could not be requested. Retry later.');
}
export async function updateRubixProfile(updates: {
  username: string;
  display_name: string;
  avatar_url: string | null;
}) {
  const id = useRubixAccount.getState().session?.user.id;
  if (!id) throw Error('Sign in to your Rubix account.');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(updates.username)) throw Error('Invalid username.');
  if (updates.display_name.length > 100) throw Error('Display name is too long.');
  if (updates.avatar_url && !/^https:\/\//.test(updates.avatar_url))
    throw Error('Profile picture must use HTTPS.');
  const { error } = await rubixClient().from('profiles').update(updates).eq('user_id', id);
  if (error) throw Error('Profile could not be updated. The username may already be taken.');
  await refreshProfile();
}
