import 'server-only';
import { audit, keyFromHeaders, rateLimited, verifyKey, type VerifiedKey } from '@/lib/api/keys';
import { runAsApiPrincipal } from '@/lib/api/principal';
import { runTool } from '@/lib/api/tools';
import { ToolError } from '@/lib/api/core';

export type CallResult = { ok: true; data: unknown } | { ok: false; error: string; status: number };

/** Verifies the request's key once; null = answer 401 (same reply for every failure). */
export async function authenticate(req: Request): Promise<VerifiedKey | null> {
  try {
    return await verifyKey(keyFromHeaders(req.headers));
  } catch (e) {
    console.error('[api] key check failed', e instanceof Error ? e.message : e);
    return null;
  }
}

/** Runs one tool as the key owner, rate-limited and audited. */
export async function callTool(key: VerifiedKey, tool: string, args: Record<string, unknown>): Promise<CallResult> {
  if (rateLimited(key.keyId)) return { ok: false, error: 'rate limit: 120 calls a minute', status: 429 };
  try {
    const data = await runAsApiPrincipal(
      { uid: key.userId, keyId: key.keyId, level: key.level, issuedAt: Math.floor(Date.now() / 1000) },
      () => runTool(key.level, tool, args),
    );
    await audit(key.keyId, key.userId, tool, args, true);
    return { ok: true, data: data ?? { ok: true } };
  } catch (e) {
    const known = e instanceof ToolError;
    const msg = known ? e.message : 'internal error';
    if (!known) console.error('[api] tool failed', tool, e instanceof Error ? e.message : e);
    await audit(key.keyId, key.userId, tool, args, false, known ? msg : e instanceof Error ? e.message.slice(0, 300) : 'error');
    return { ok: false, error: msg, status: known ? (msg.startsWith('forbidden') ? 403 : 400) : 500 };
  }
}
