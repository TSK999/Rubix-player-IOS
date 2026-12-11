// Pure handler separated for automated tests. No session/token logging.
export interface SignoutDependencies {
  verify: (token: string) => Promise<{ user: { id: string } | null; error: unknown }>;
  revoke: (token: string, scope: 'local' | 'global') => Promise<{ error: unknown }>;
  headers: Record<string, string>;
}
export async function handleSignout(request: Request, dependencies: SignoutDependencies): Promise<Response> {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { ...dependencies.headers, 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
  const match = /^Bearer\s+([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '');
  if (!match) return json({ error: 'missing bearer token' }, 401);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.length > 1024) return json({ error: 'request too large' }, 413);
    if (text.trim()) {
      const value = JSON.parse(text);
      if (!value || Array.isArray(value) || typeof value !== 'object') return json({ error: 'invalid JSON body' }, 400);
      body = value;
    }
  } catch { return json({ error: 'invalid JSON body' }, 400); }
  // Legacy Launcher requests have no body. Ordinary signout always revokes this session only.
  const scope = body.scope ?? 'local';
  if (scope !== 'local' && scope !== 'global') return json({ error: 'scope must be local or global' }, 400);
  try {
    const checked = await dependencies.verify(match[1]);
    if (checked.error || !checked.user) return json({ error: 'invalid token' }, 401);
    const { error } = await dependencies.revoke(match[1], scope);
    if (error) return json({ error: 'session revocation failed' }, 502);
    return json({ ok: true, scope });
  } catch { return json({ error: 'account service unavailable' }, 503); }
}
