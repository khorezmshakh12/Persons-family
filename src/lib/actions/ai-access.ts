'use server';

import { z } from 'zod';
import { sql } from '@/lib/db/client';
import { getAuthState } from '@/lib/auth/session';
import { AI_LEVELS, effectiveLevel, newKey, type AiLevel } from '@/lib/api/core';

/** Settings › AI va API. Every person manages their own keys; only the CEO
 * sets levels, sees everyone's keys and the AI audit log. */

export type ApiKeyRow = { id: string; name: string; prefix: string; created_at: string; last_used_at: string | null };
export type AiStaffRow = { id: string; name: string; role: string; level: AiLevel; keys: number; lastUsed: string | null };
export type AiAuditRow = { at: string; who: string; tool: string; ok: boolean; error: string | null; source: string };
export type AiAccessData = {
  level: AiLevel;
  keys: ApiKeyRow[];
  isCeo: boolean;
  staff: AiStaffRow[];
  audit: AiAuditRow[];
};

async function me({ user, profile }: Awaited<ReturnType<typeof getAuthState>>) {
  if (!user || !profile) return null;
  const held = profile.roles ?? [profile.role];
  const [row] = await sql<{ level: string | null }[]>`select level from ai_access where user_id = ${profile.id}`.catch(() => []);
  return { id: profile.id, isCeo: held.includes('ceo'), level: effectiveLevel(held, row?.level) };
}

export async function getAiAccessAction(): Promise<AiAccessData | { error: string }> {
  const m = await me(await getAuthState());
  if (!m) return { error: 'sessionExpired' };
  try {
    const keys = await sql<ApiKeyRow[]>`
      select id, name, prefix, created_at::text, last_used_at::text from api_keys
      where user_id = ${m.id} and revoked_at is null order by created_at desc`;
    if (!m.isCeo) return { level: m.level, keys, isCeo: false, staff: [], audit: [] };
    const [staff, audit] = await Promise.all([
      sql<{ id: string; first_name: string; last_name: string; role: string; extra: string[]; level: string | null; keys: number; last_used: string | null }[]>`
        select p.id, p.first_name, p.last_name, p.role::text as role,
          array(select r.role::text from profile_roles r where r.user_id = p.id) as extra,
          a.level,
          (select count(*)::int from api_keys k where k.user_id = p.id and k.revoked_at is null) as keys,
          (select max(k.last_used_at)::text from api_keys k where k.user_id = p.id) as last_used
        from profiles p left join ai_access a on a.user_id = p.id
        where p.is_active order by p.first_name, p.last_name`,
      sql<{ at: string; first_name: string | null; last_name: string | null; tool: string; ok: boolean; error: string | null; source: string }[]>`
        select x.at::text, p.first_name, p.last_name, x.tool, x.ok, x.error, x.source
        from (select * from api_audit order by at desc limit 60) x
        left join profiles p on p.id = x.user_id order by x.at desc`,
    ]);
    return {
      level: m.level,
      keys,
      isCeo: true,
      staff: staff.map((s) => ({
        id: s.id,
        name: `${s.first_name} ${s.last_name}`.trim(),
        role: s.role,
        level: effectiveLevel([s.role, ...s.extra], s.level),
        keys: s.keys,
        lastUsed: s.last_used,
      })),
      audit: audit.map((a) => ({ at: a.at, who: `${a.first_name ?? ''} ${a.last_name ?? ''}`.trim() || '—', tool: a.tool, ok: a.ok, error: a.error, source: a.source })),
    };
  } catch (e) {
    console.error('[ai-access] load failed', e instanceof Error ? e.message : e);
    return { error: 'loadFailed' };
  }
}

const nameSchema = z.string().trim().min(1).max(60);

/** Makes a key for the signed-in person. The key is returned ONCE. */
export async function createApiKeyAction(name: string): Promise<{ key?: string; error?: string }> {
  const m = await me(await getAuthState());
  if (!m) return { error: 'sessionExpired' };
  if (m.level === 'off') return { error: 'aiOff' };
  const n = nameSchema.safeParse(name);
  if (!n.success) return { error: 'invalidInput' };
  try {
    const [{ count }] = await sql<{ count: number }[]>`select count(*)::int from api_keys where user_id = ${m.id} and revoked_at is null`;
    if (count >= 5) return { error: 'tooMany' };
    const k = newKey();
    await sql`insert into api_keys (user_id, name, prefix, key_hash) values (${m.id}, ${n.data}, ${k.prefix}, ${k.hash})`;
    return { key: k.key };
  } catch (e) {
    console.error('[ai-access] create failed', e instanceof Error ? e.message : e);
    return { error: 'saveFailed' };
  }
}

/** A person revokes their own key; the CEO may revoke anyone's. */
export async function revokeApiKeyAction(id: string): Promise<{ error?: string }> {
  const m = await me(await getAuthState());
  if (!m) return { error: 'sessionExpired' };
  if (!z.string().uuid().safeParse(id).success) return { error: 'invalidInput' };
  try {
    const res = await sql`
      update api_keys set revoked_at = now(), revoked_by = ${m.id}
      where id = ${id} and revoked_at is null and (user_id = ${m.id} or ${m.isCeo})`;
    if (res.count === 0) return { error: 'notFound' };
    return {};
  } catch (e) {
    console.error('[ai-access] revoke failed', e instanceof Error ? e.message : e);
    return { error: 'saveFailed' };
  }
}

/** CEO only: off / read / edit for one person. Turning someone off also
 * revokes their keys, so nothing keeps working in the background. */
export async function setAiLevelAction(userId: string, level: string): Promise<{ error?: string }> {
  const m = await me(await getAuthState());
  if (!m) return { error: 'sessionExpired' };
  if (!m.isCeo) return { error: 'forbidden' };
  if (!z.string().uuid().safeParse(userId).success || !(AI_LEVELS as readonly string[]).includes(level)) return { error: 'invalidInput' };
  try {
    await sql.begin(async (tx) => {
      await tx`
        insert into ai_access (user_id, level, updated_by) values (${userId}, ${level}, ${m.id})
        on conflict (user_id) do update set level = excluded.level, updated_by = excluded.updated_by, updated_at = now()`;
      if (level === 'off') await tx`update api_keys set revoked_at = now(), revoked_by = ${m.id} where user_id = ${userId} and revoked_at is null`;
    });
    return {};
  } catch (e) {
    console.error('[ai-access] level failed', e instanceof Error ? e.message : e);
    return { error: 'saveFailed' };
  }
}
