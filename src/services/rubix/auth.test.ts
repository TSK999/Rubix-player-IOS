// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
const h = vi.hoisted(() => ({
  callback: null as ((event: string, session: unknown) => void) | null,
  unsubscribe: vi.fn(),
}));
vi.mock('./client', () => ({
  rubixClient: () => ({
    auth: {
      onAuthStateChange: (callback: typeof h.callback) => {
        h.callback = callback;
        return { data: { subscription: { unsubscribe: h.unsubscribe } } };
      },
      getSession: () => new Promise(() => {}),
      startAutoRefresh: vi.fn(),
      stopAutoRefresh: vi.fn(),
    },
  }),
}));
import { useRubixAccount, startAccountSession } from './auth';
it('clears profiles on account switching, preserves only the offline recording identity, and clears it on signout', () => {
  const a = '11111111-1111-4111-8111-111111111111',
    b = '22222222-2222-4222-8222-222222222222';
  localStorage.setItem('rubix.player.offline-owner', a);
  const stop = startAccountSession();
  expect(useRubixAccount.getState().recordingUserId).toBe(a);
  h.callback!('SIGNED_IN', { user: { id: a } });
  useRubixAccount.setState({
    profile: { user_id: a, username: 'account_a', display_name: 'A', avatar_url: null },
  });
  h.callback!('SIGNED_IN', { user: { id: b } });
  expect(useRubixAccount.getState().profile).toBeNull();
  expect(useRubixAccount.getState().recordingUserId).toBe(b);
  h.callback!('INITIAL_SESSION', null);
  expect(useRubixAccount.getState().session).toBeNull();
  expect(useRubixAccount.getState().recordingUserId).toBe(b);
  h.callback!('SIGNED_OUT', null);
  expect(useRubixAccount.getState().recordingUserId).toBeNull();
  expect(localStorage.getItem('rubix.player.offline-owner')).toBeNull();
  stop();
});
