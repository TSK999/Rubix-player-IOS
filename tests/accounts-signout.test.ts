import { it, expect, vi } from 'vitest';
import {
  handleSignout,
  type SignoutDependencies,
} from '../backend-deployment/functions/rubix-accounts/signout';
function dependencies(): SignoutDependencies {
  return {
    headers: { 'Access-Control-Allow-Origin': '*' },
    verify: vi.fn(async () => ({ user: { id: 'user' }, error: null })),
    revoke: vi.fn(async () => ({ error: null })),
  };
}
it('validates the access token and revokes only the supplied session for a legacy bodyless signout', async () => {
  const deps = dependencies(),
    response = await handleSignout(
      new Request('https://accounts/signout', {
        method: 'POST',
        headers: { Authorization: 'Bearer token' },
      }),
      deps,
    );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, scope: 'local' });
  expect(deps.verify).toHaveBeenCalledWith('token');
  expect(deps.revoke).toHaveBeenCalledWith('token', 'local');
});
it('supports explicit global signout and rejects invalid scope', async () => {
  const deps = dependencies();
  await handleSignout(
    new Request('https://accounts/signout', {
      method: 'POST',
      headers: { Authorization: 'Bearer token' },
      body: '{"scope":"global"}',
    }),
    deps,
  );
  expect(deps.revoke).toHaveBeenCalledWith('token', 'global');
  expect(
    (
      await handleSignout(
        new Request('https://accounts/signout', {
          method: 'POST',
          headers: { Authorization: 'Bearer token' },
          body: '{"scope":"others"}',
        }),
        deps,
      )
    ).status,
  ).toBe(400);
});
it('rejects invalid tokens and never returns success when revocation fails', async () => {
  const deps = dependencies();
  vi.mocked(deps.verify).mockResolvedValueOnce({ user: null, error: Error('bad') });
  expect(
    (
      await handleSignout(
        new Request('https://accounts/signout', {
          method: 'POST',
          headers: { Authorization: 'Bearer invalid' },
        }),
        deps,
      )
    ).status,
  ).toBe(401);
  expect(deps.revoke).not.toHaveBeenCalled();
  vi.mocked(deps.revoke).mockResolvedValueOnce({ error: Error('upstream') });
  expect(
    (
      await handleSignout(
        new Request('https://accounts/signout', {
          method: 'POST',
          headers: { Authorization: 'Bearer valid' },
        }),
        deps,
      )
    ).status,
  ).toBe(502);
});
it('rejects malformed or oversized bodies without performing account operations', async () => {
  const deps = dependencies();
  for (const body of ['{', 'null', 'x'.repeat(1025)]) {
    const response = await handleSignout(
      new Request('https://accounts/signout', {
        method: 'POST',
        headers: { Authorization: 'Bearer token' },
        body,
      }),
      deps,
    );
    expect([400, 413]).toContain(response.status);
  }
  expect(deps.verify).not.toHaveBeenCalled();
});
