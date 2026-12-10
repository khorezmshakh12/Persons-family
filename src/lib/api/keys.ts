import 'server-only';
import { sql } from '@/lib/db/client';
import { effectiveLevel, hashKey, isKeyShape } from '@/lib/api/core';

export { AI_LEVELS, effectiveLevel, isAiLevel, keyFromHeaders, newKey, rateLimited, type AiLevel } from '@/lib/api/core';

export type VerifiedKey = { keyId: string; userId: string; level: 'read' | 'edit' };

/**
 * Checks a presented key: well-formed, known, not revoked, its owner still
 * active, and their level not 'off'. Returns null otherwise — callers answer
 * every failure the same way so nothing is learned from the difference.
 */
export async function verifyKey(raw: string | null | undefined): Promise<VerifiedKey | null> {
  const key = (raw ?? '').trim();
  if (!isKeyShape(key)) return null;
  const [row] = await sql<{ id: string; user_id: string; role: string; extra: string[]; level: string | null }[]>`
    select k.id, k.user_id, p.role::text as role,
      array(select r.role::text from profile_roles r where r.user_id = p.id) as extra,
      a.level
    from api_keys k
    join profiles p on p.id = k.user_id and p.is_active
    left join ai_access a on a.user_id = k.user_id
    where k.key_hash = ${hashKey(key)} and k.revoked_at is null
  `;
  if (!row) return null;
  const level = effectiveLevel([row.role, ...row.extra], row.level);
  if (level === 'off') return null;
  // Best-effort; a failure here must not block the call.
  sql`update api_keys set last_used_at = now() where id = ${row.id} and (last_used_at is null or last_used_at < now() - interval '1 minute')`.catch(() => {});
  return { keyId: row.id, userId: row.user_id, level };
}

export async function audit(keyId: string, userId: string, tool: string, args: unknown, ok: boolean, error?: string) {
  // Keep the audit small: long text fields are cut.
  const trimmed = JSON.parse(JSON.stringify(args ?? {}, (_k, v) => (typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v)));
  await sql`
    insert into api_audit (key_id, user_id, tool, args, ok, error)
    values (${keyId}, ${userId}, ${tool}, ${sql.json(trimmed)}, ${ok}, ${error ?? null})
  `.catch((e) => console.error('[api] audit failed', e instanceof Error ? e.message : e));
}
