'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { ACTIVE_ROLE_COOKIE, getAuthState } from '@/lib/auth/session';
import { sql } from '@/lib/db/client';
import { logSystemAction } from '@/lib/audit-log';
import { ROLES, canAssignRoles, canGrantRole } from '@/lib/permissions';
import { setUserClaims } from '@/lib/gcp/adminAuth';
import { revokeUserSessions } from '@/lib/gcp/session';

export type RoleActionState = { error?: string } | undefined;

/** Switch the position you're working in (header switcher). */
export async function setActiveRoleAction(role: string): Promise<RoleActionState> {
  const { profile } = await getAuthState();
  if (!profile) return { error: 'sessionExpired' };
  if (!profile.roles?.includes(role as never)) return { error: 'forbidden' };
  const jar = await cookies();
  if (role === profile.primary_role) jar.delete(ACTIVE_ROLE_COOKIE);
  else jar.set(ACTIVE_ROLE_COOKIE, role, { httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 60 * 60 * 24 * 365 });
  revalidatePath('/', 'layout');
  return {};
}

const grantSchema = z.object({ userId: z.string().uuid(), role: z.enum(ROLES) });

async function targetRoles(userId: string): Promise<{ primary: string; held: string[]; mustChangePassword: boolean } | null> {
  // Extras oldest first: when the primary position is taken away, the
  // oldest extra one becomes the primary (e.g. head teacher → teacher).
  const [row] = await sql<{ role: string; extra: string[]; must_change_password: boolean }[]>`
    select p.role::text as role, p.must_change_password,
           array(select r.role::text from profile_roles r where r.user_id = p.id and r.role <> p.role order by r.granted_at, r.role) as extra
    from profiles p where p.id = ${userId}
  `;
  return row ? { primary: row.role, held: [row.role, ...row.extra], mustChangePassword: row.must_change_password } : null;
}

/** Give someone (yourself included) an extra position. CEO / COO only. */
export async function grantRoleAction(userId: string, role: string): Promise<RoleActionState> {
  const { user, profile } = await getAuthState();
  if (!user || !profile) return { error: 'sessionExpired' };
  if (!canAssignRoles(profile.roles)) return { error: 'forbidden' };
  const parsed = grantSchema.safeParse({ userId, role });
  if (!parsed.success) return { error: 'invalidInput' };
  try {
    const target = await targetRoles(parsed.data.userId);
    if (!target) return { error: 'notFound' };
    if (!canGrantRole(profile.roles, parsed.data.role, target.held)) return { error: 'forbidden' };
    if (target.held.includes(parsed.data.role)) return {};
    await sql`
      insert into profile_roles (user_id, role, granted_by)
      values (${parsed.data.userId}, ${parsed.data.role}, ${user.id})
      on conflict do nothing
    `;
    logSystemAction('role_granted', `${parsed.data.role} → ${parsed.data.userId}`);
  } catch (error) {
    console.error('grantRoleAction', error);
    return { error: 'saveFailed' };
  }
  revalidatePath('/', 'layout');
  return {};
}

/** Take a position away. Taking the primary one promotes the oldest extra one. */
export async function revokeRoleAction(userId: string, role: string): Promise<RoleActionState> {
  const { user, profile } = await getAuthState();
  if (!user || !profile) return { error: 'sessionExpired' };
  if (!canAssignRoles(profile.roles)) return { error: 'forbidden' };
  const parsed = grantSchema.safeParse({ userId, role });
  if (!parsed.success) return { error: 'invalidInput' };
  try {
    const target = await targetRoles(parsed.data.userId);
    if (!target) return { error: 'notFound' };
    if (!canGrantRole(profile.roles, parsed.data.role, target.held)) return { error: 'forbidden' };
    // Never leave yourself without the right to manage positions.
    if (parsed.data.userId === user.id && !canAssignRoles(target.held.filter((r) => r !== parsed.data.role))) {
      return { error: 'lastGranter' };
    }
    if (parsed.data.role !== target.primary) {
      await sql`delete from profile_roles where user_id = ${parsed.data.userId} and role = ${parsed.data.role}`;
      logSystemAction('role_revoked', `${parsed.data.role} ✕ ${parsed.data.userId}`);
    } else {
      // Owner 2026-12-12 («head teacherlikni olib qo'yish ishlamayapti»): the
      // primary position can go too, as long as another one is held — the
      // oldest extra position becomes the primary.
      const next = target.held.find((r) => r !== target.primary);
      if (!next) return { error: 'onlyRole' };
      if (!canGrantRole(profile.roles, next, target.held)) return { error: 'forbidden' };
      const moved = await sql.begin(async (tx) => {
        const res = await tx`update profiles set role = ${next} where id = ${parsed.data.userId} and role = ${target.primary}`;
        if (res.count === 0) return false;
        await tx`delete from profile_roles where user_id = ${parsed.data.userId} and role in (${next}, ${target.primary})`;
        return true;
      });
      if (!moved) return { error: 'saveFailed' };
      logSystemAction('role_revoked', `${target.primary} ✕ ${parsed.data.userId} (primary → ${next})`);
      // The login claim carries the role too: re-stamp it and end live
      // sessions so the change applies now (same as a role edit in Xodimlar).
      // Best-effort — the profile row is already the source of truth.
      try {
        await setUserClaims(parsed.data.userId, { role: next, mustChangePassword: target.mustChangePassword });
        await revokeUserSessions(parsed.data.userId);
      } catch (error) {
        console.error('revokeRoleAction: claim re-sync failed', error instanceof Error ? error.message : error);
      }
    }
  } catch (error) {
    console.error('revokeRoleAction', error instanceof Error ? error.message : error);
    return { error: 'saveFailed' };
  }
  revalidatePath('/', 'layout');
  return {};
}
