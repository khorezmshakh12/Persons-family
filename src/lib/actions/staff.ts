'use server';

import { isProtectedRole, ROLES } from '@/lib/permissions';
import { z } from 'zod';
import { randomBytes, randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { requireAdmin, requireStaffManager, authErrorCode } from '@/lib/auth/require-admin';
import type { Profile } from '@/lib/auth/session';
import { sql } from '@/lib/db/client';
import { createIdentityUser, setUserPassword, deleteIdentityUser, updateIdentityUserEmail, setUserClaims } from '@/lib/gcp/adminAuth';
import { revokeUserSessions } from '@/lib/gcp/session';
import { bumpNavBadgeSignal } from '@/lib/gcp/firestoreAdmin';
import { createSignedWriteUrl } from '@/lib/gcp/storage';
import { normalizePhone, phoneToSyntheticEmail } from '@/lib/auth/phone';
import { AVATAR_ALLOWED_TYPES } from '@/lib/avatar-constants';
import { logSystemAction } from '@/lib/audit-log';
import { sendTelegramMessage } from '@/lib/telegram';
import { INTERNSHIP_LEVELS, type InternshipLevel } from '@/lib/internship-level';
import { TEACHER_LEVELS, type TeacherLevel } from '@/lib/teacher-level';
import { fieldErrorCodes, type FieldErrors } from '@/lib/form-errors';
import { removeStaffAccount } from '@/lib/staff-removal';

export type StaffActionState =
  | {
      error?: string;
      fieldErrors?: FieldErrors;
      tempPassword?: string;
      userId?: string;
      /** deleteStaffAction: the account had history, so it was deactivated
       * instead of deleted (see removeStaffAccount). */
      archived?: boolean;
    }
  | undefined;

// Managing a protected account (PROTECTED_ROLES in lib/permissions.ts) —
// editing, deactivating, resetting its password, or promoting someone into
// one — is reserved to the CEO alone.

function assignRoleError(role: string): 'cannotAssignCeo' | 'cannotAssignAdmin' {
  return role === 'ceo' ? 'cannotAssignCeo' : 'cannotAssignAdmin';
}

function manageRoleError(role: string): 'cannotManageCeo' | 'cannotManageAdmin' {
  return role === 'ceo' ? 'cannotManageCeo' : 'cannotManageAdmin';
}

const staffSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().min(1),
  dateOfBirth: z.string().min(1),
  role: z.enum(ROLES),
});

// Telegram ID is required at creation time (not on later edits — an
// existing staff member's own /telegram-setup self-link takes precedence)
// so notifications reach them from day one instead of needing someone to
// remember a separate manual-linking step after the fact.
const telegramIdField = z.coerce.number().int().positive();

function generateTempPassword() {
  return randomBytes(9).toString('base64url');
}

export type UploadUrlResult = { path?: string; url?: string; error?: string };

/**
 * Issues a signed upload URL so the admin's browser can PUT the avatar
 * straight to Cloud Storage — never through this Next.js server — avoiding
 * both Next's default 1MB Server Action body limit and any serverless
 * function payload limit. Authorization runs right here, at signed-URL
 * creation time.
 */
export async function requestAvatarUploadUrlAction(
  targetUserId: string,
  fileName: string,
  fileType: string,
): Promise<UploadUrlResult> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const ext = AVATAR_ALLOWED_TYPES[fileType];
  if (!ext) return { error: 'invalidAvatarType' };

  // The target may not have a profile row yet (mid-creation flow) — only
  // enforce the ceo-protection check when there's an existing row to check.
  const [target] = await sql<{ role: string }[]>`select role from profiles where id = ${targetUserId}`;
  if (
    target &&
    targetUserId !== actingProfile.id &&
    isProtectedRole(target.role) &&
    actingProfile.role !== 'ceo'
  ) {
    return { error: manageRoleError(target.role) };
  }

  const path = `${targetUserId}/avatar.${ext}`;
  const url = await createSignedWriteUrl('avatars', path, fileType);
  return { path, url };
}

/** Shared account-creation core for createStaffAction — authorization
 * happens entirely in the caller before this runs. */
async function createStaffRow(
  actingProfile: Pick<Profile, 'id'>,
  data: z.infer<typeof staffSchema> & { telegramId: number },
): Promise<StaffActionState> {
  const phone = normalizePhone(data.phone);
  if (!phone) return { error: 'invalidPhone', fieldErrors: { phone: 'invalidPhone' } };

  const tempPassword = generateTempPassword();

  let createdUid: string;
  try {
    // profiles.id is a uuid column (carried over from the old Supabase
    // auth.users.id, which was always a real UUID) — Identity Platform's
    // own auto-generated uid is a 28-char non-UUID string, so leaving this
    // unset made every new-staff insert below fail with "invalid input
    // syntax for type uuid" and roll back the just-created auth user. A
    // caller-supplied UUID satisfies both: it's what the profiles insert
    // needs, and Identity Platform accepts any string up to 128 chars as
    // a uid.
    const user = await createIdentityUser({
      uid: randomUUID(),
      email: phoneToSyntheticEmail(phone),
      password: tempPassword,
      role: data.role,
      mustChangePassword: true,
    });
    createdUid = user.uid;
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return { error: message.includes('already exists') ? 'phoneTaken' : 'createFailed' };
  }

  try {
    await sql`
      insert into profiles (id, phone, first_name, last_name, date_of_birth, role, telegram_id, created_by)
      values (${createdUid}, ${phone}, ${data.firstName}, ${data.lastName}, ${data.dateOfBirth}, ${data.role}, ${data.telegramId}, ${actingProfile.id})
    `;
  } catch {
    await deleteIdentityUser(createdUid);
    return { error: 'createFailed' };
  }

  // Mirrors the welcome message telegram-bot-handlers.ts sends when someone
  // self-links via /start — the Telegram ID is now collected up front
  // instead of that deep-link flow, so this is the only place left that
  // would ever say "you're connected" to a newly created account. A
  // delivery failure (bad id, bot blocked) must never fail account
  // creation itself, same reasoning as every other Telegram send in this
  // app — the account is already created either way.
  try {
    await sendTelegramMessage(
      data.telegramId,
      `✅ Xush kelibsiz, ${data.firstName}! Telegram hisobingiz Persons Education platformasiga ulandi. Endi muhim bildirishnomalarni shu yerda olasiz.`,
    );
  } catch (error) {
    console.error('Telegram welcome message failed:', error instanceof Error ? error.message : error);
  }

  logSystemAction('staff.create', `Created staff member ${data.firstName} ${data.lastName} (${data.role})`);

  revalidatePath('/[locale]/staff', 'page');
  return { tempPassword, userId: createdUid };
}

export async function createStaffAction(
  _prevState: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const parsed = staffSchema.extend({ telegramId: telegramIdField }).safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'invalidInput', fieldErrors: fieldErrorCodes(parsed.error) };
  if (isProtectedRole(parsed.data.role) && actingProfile.role !== 'ceo') {
    return { error: assignRoleError(parsed.data.role) };
  }

  return createStaffRow(actingProfile, parsed.data);
}

/** Attaches an avatar already uploaded (via requestAvatarUploadUrlAction) to a staff profile. */
export async function attachAvatarAction(
  targetUserId: string,
  avatarPath: string,
): Promise<{ error?: string }> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  // Same shape requestAvatarUploadUrlAction mints (`<targetUserId>/avatar.<ext>`)
  // — never let a client-supplied path point this profile at some other
  // object in the bucket (e.g. another person's avatar).
  if (!z.string().uuid().safeParse(targetUserId).success) return { error: 'invalidInput' };
  if (!avatarPath.startsWith(`${targetUserId}/`)) return { error: 'forbidden' };

  // requestAvatarUploadUrlAction already gated the upload itself on this
  // same check — re-checked here since this action, called separately, is
  // otherwise an unguarded path to overwrite a protected account's avatar.
  const [target] = await sql<{ role: string }[]>`select role from profiles where id = ${targetUserId}`;
  if (
    target &&
    targetUserId !== actingProfile.id &&
    isProtectedRole(target.role) &&
    actingProfile.role !== 'ceo'
  ) {
    return { error: manageRoleError(target.role) };
  }

  // Avatars are served through the app's own signed-read proxy rather than
  // a public bucket URL — bucket objects here are private (no public ACLs),
  // so what's stored is just the object path; a fresh signed read URL is
  // minted wherever it's displayed.
  try {
    await sql`update profiles set avatar_url = ${avatarPath} where id = ${targetUserId}`;
  } catch (error) {
    console.error('attachAvatarAction failed', error instanceof Error ? error.message : error);
    return { error: 'updateFailed' };
  }

  revalidatePath('/[locale]/staff', 'page');
  return {};
}

const updateSchema = staffSchema.extend({
  id: z.string().uuid(),
  avatarPath: z.string().optional().or(z.literal('')),
  // Only meaningful (and only ever submitted by the form) when role is
  // 'internship' — set directly by whichever admin is editing, unlike
  // teacher_level which only ever changes through the Self-Development
  // review flow.
  internshipLevel: z.enum(INTERNSHIP_LEVELS as [string, ...string[]]).optional(),
  // Left blank (or not submitted at all) means "don't touch it" — an empty
  // string would otherwise coerce to 0 and silently wipe the stored salary,
  // so it's normalized to undefined before the number check and written
  // through a coalesce below.
  monthlySalary: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    z.coerce.number().min(0).optional(),
  ),
  // Same "blank leaves it untouched" shape as monthlySalary above. Creation
  // requires this (see telegramIdField's own comment: notifications must
  // reach someone from day one), but an existing staff member's own
  // /telegram-setup self-link was the only way to *change* it — this is
  // the admin-side override for when that's not an option (e.g. the
  // person's Telegram account itself got compromised/replaced and someone
  // else has to re-point it to their new account's id).
  telegramId: z.preprocess(
    (v) => (v === '' || v === null ? undefined : v),
    telegramIdField.optional(),
  ),
  // The A/A+/A++.../C level (see lib/teacher-level.ts's 9-rung scale) used
  // to only ever be set through the Self-Development monthly review, which
  // — like teacher_level's own naming — only ever ran for teachers. The
  // CEO now grades any role directly from here; 'keep' (the Select's
  // default) means "don't touch it", same shape as monthlySalary/
  // telegramId above.
  level: z.enum([...TEACHER_LEVELS, 'keep'] as unknown as [string, ...string[]]).optional(),
});

export async function updateStaffAction(
  _prevState: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const parsed = updateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'invalidInput', fieldErrors: fieldErrorCodes(parsed.error) };

  const [target] = await sql<{ role: string; phone: string; must_change_password: boolean }[]>`
    select role, phone, must_change_password from profiles where id = ${parsed.data.id}
  `;
  if (!target) return { error: 'notFound' };
  const isSelf = parsed.data.id === actingProfile.id;
  if (!isSelf && isProtectedRole(target.role) && actingProfile.role !== 'ceo') {
    return { error: manageRoleError(target.role) };
  }
  // Only a genuine role *change* into ceo/admin_manager is blocked — an
  // admin_manager editing their own profile still resubmits their current
  // (unchanged) role through this same form field.
  if (
    parsed.data.role !== target.role &&
    isProtectedRole(parsed.data.role) &&
    actingProfile.role !== 'ceo'
  ) {
    return { error: assignRoleError(parsed.data.role) };
  }

  const phone = normalizePhone(parsed.data.phone);
  if (!phone) return { error: 'invalidPhone', fieldErrors: { phone: 'invalidPhone' } };

  // Login is keyed by a synthetic email derived from phone (see
  // lib/auth/phone.ts) — the Identity Platform account must be kept in
  // sync whenever the phone actually changes, or the employee ends up
  // locked out under both the old and new number. Done before the SQL
  // update below so a conflict (someone else already has this number)
  // fails loudly instead of leaving the profile row pointing at a phone
  // that can't log in.
  if (phone !== target.phone) {
    try {
      await updateIdentityUserEmail(parsed.data.id, phoneToSyntheticEmail(phone));
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      return message.includes('already exists')
        ? { error: 'phoneTaken', fieldErrors: { phone: 'invalidPhone' } }
        : { error: 'updateFailed' };
    }
  }

  const internshipLevel =
    parsed.data.role === 'internship' && parsed.data.internshipLevel
      ? (parsed.data.internshipLevel as InternshipLevel)
      : null;

  // Pay is CEO-only. requireStaffManager() also lets IT Developer in for the
  // rest of the form, so `monthlySalary` from anyone but the CEO is dropped
  // here regardless of what the client submitted (the field also isn't
  // rendered for them — see EditStaffDialog). null => the coalesce below
  // leaves the stored salary untouched.
  const monthlySalary =
    actingProfile.role === 'ceo' ? (parsed.data.monthlySalary ?? null) : null;

  // Same CEO-only gate as pay: grading is a review judgment, not a routine
  // profile edit, so IT Developer (the other requireStaffManager role)
  // never has this field rendered (see EditStaffDialog) and it's dropped
  // here too regardless of what the client submits. 'keep' (the Select's
  // own default) and "not CEO" both resolve to null, which the coalesce
  // below leaves untouched.
  const level =
    actingProfile.role === 'ceo' && parsed.data.level && parsed.data.level !== 'keep'
      ? (parsed.data.level as TeacherLevel)
      : null;

  // monthly_salary/teacher_level don't touch role / must_change_password,
  // so no setUserClaims + revokeUserSessions is needed for them (the role
  // branch below still handles those for a real role change).
  try {
    await sql`
      update profiles set
        first_name = ${parsed.data.firstName},
        last_name = ${parsed.data.lastName},
        phone = ${phone},
        date_of_birth = ${parsed.data.dateOfBirth},
        role = ${parsed.data.role},
        avatar_url = coalesce(${parsed.data.avatarPath || null}, avatar_url),
        internship_level = coalesce(${internshipLevel}, internship_level),
        monthly_salary = coalesce(${monthlySalary}, monthly_salary),
        telegram_id = coalesce(${parsed.data.telegramId ?? null}, telegram_id),
        teacher_level = coalesce(${level}, teacher_level),
        level_updated_at = case when ${level}::text is not null then now() else level_updated_at end
      where id = ${parsed.data.id}
    `;
  } catch {
    return { error: 'updateFailed' };
  }

  // The Identity Platform custom claim carries the role too (proxy.ts reads
  // it, and setPasswordAction rewrites the whole claim object from it). A
  // role edit that doesn't push the claim leaves it stale until the user's
  // next full login — so re-stamp it and revoke live sessions so the change
  // takes effect now. Best-effort: the DB row is already the source of
  // truth, a claim hiccup must not fail the edit.
  logSystemAction(
    'staff.update',
    `Updated ${parsed.data.id}${parsed.data.role !== target.role ? ` role ${target.role} → ${parsed.data.role}` : ''}`,
  );

  if (parsed.data.role !== target.role) {
    try {
      await setUserClaims(parsed.data.id, {
        role: parsed.data.role,
        mustChangePassword: target.must_change_password,
      });
      await revokeUserSessions(parsed.data.id);
    } catch (error) {
      console.error('updateStaffAction: claim re-sync failed', error instanceof Error ? error.message : error);
    }
  }

  revalidatePath('/[locale]/staff', 'page');
  return {};
}

const idSchema = z.object({ id: z.string().uuid() });

export async function toggleStaffActiveAction(
  _prevState: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'invalidInput' };
  if (parsed.data.id === actingProfile.id) return { error: 'cannotDeactivateSelf' };

  const [target] = await sql<{ role: string; is_active: boolean }[]>`
    select role, is_active from profiles where id = ${parsed.data.id}
  `;
  if (!target) return { error: 'notFound' };
  if (isProtectedRole(target.role) && actingProfile.role !== 'ceo') {
    return { error: manageRoleError(target.role) };
  }

  // Reactivating clears frozen_reason too — a star-balance auto-freeze
  // (see freezeIfBalanceCritical in lib/stars-write.ts) is exactly this
  // same is_active flip, and this is the CEO's deliberate "reinstate the
  // contract" action the login message points people at. Left stale it's
  // harmless (nothing reads it while is_active is true), but a later
  // manual deactivation should read as a manual one, not a leftover
  // stars reason from a freeze this already overrode.
  try {
    if (target.is_active) {
      await sql`update profiles set is_active = false where id = ${parsed.data.id}`;
    } else {
      await sql`update profiles set is_active = true, frozen_reason = null where id = ${parsed.data.id}`;
    }
  } catch (error) {
    console.error('toggleStaffActiveAction failed', error instanceof Error ? error.message : error);
    return { error: 'updateFailed' };
  }

  // A deactivation also revokes live sessions, so reactivating later does
  // not silently bring an old (possibly shared or stolen) cookie back to
  // life. Best-effort: is_active = false already locks them out.
  if (target.is_active) {
    try {
      await revokeUserSessions(parsed.data.id);
    } catch (error) {
      console.error('toggleStaffActiveAction: revoke failed', error instanceof Error ? error.message : error);
    }
    await bumpNavBadgeSignal(parsed.data.id).catch(() => {});
  }

  logSystemAction(
    target.is_active ? 'staff.deactivate' : 'staff.activate',
    `${target.is_active ? 'Deactivated' : 'Reactivated'} staff member ${parsed.data.id}`,
  );

  revalidatePath('/[locale]/staff', 'page');
  return {};
}

/** Permanent deletion, CEO-only (self-delete blocked too). Deletes the
 * Identity Platform account and the profiles row as two explicit steps —
 * unlike Supabase's auth.users cascade, Cloud SQL has no FK back to
 * Identity Platform, so nothing here is atomic across the two systems. If
 * the profile delete below fails after the identity delete above succeeds,
 * the account is unrecoverable-by-login but its row lingers; that failure
 * mode is judged acceptable (CEO-only, rare, and the row itself is harmless
 * with no matching login) rather than adding compensating-transaction
 * complexity for a permanent-delete action. Target's name/role is captured
 * before the delete for the audit log, since the row won't exist to query
 * afterward. */
export async function deleteStaffAction(
  _prevState: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireAdmin());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'invalidInput' };
  if (parsed.data.id === actingProfile.id) return { error: 'cannotDeleteSelf' };

  const [target] = await sql<{ first_name: string; last_name: string; role: string }[]>`
    select first_name, last_name, role from profiles where id = ${parsed.data.id}
  `;
  if (!target) return { error: 'notFound' };
  if (isProtectedRole(target.role) && actingProfile.role !== 'ceo') {
    return { error: manageRoleError(target.role) };
  }

  let archived: boolean;
  try {
    ({ archived } = await removeStaffAccount(parsed.data.id));
  } catch (error) {
    console.error('deleteStaffAction failed', error instanceof Error ? error.message : error);
    return { error: 'deleteFailed' };
  }

  logSystemAction(
    archived ? 'staff.deactivate' : 'staff.delete',
    `${archived ? 'Deactivated (has history, not deletable)' : 'Deleted'} staff member ${target.first_name} ${target.last_name} (${target.role})`,
  );

  revalidatePath('/[locale]/staff', 'page');
  return { archived };
}

export async function resetStaffPasswordAction(
  _prevState: StaffActionState,
  formData: FormData,
): Promise<StaffActionState> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }

  const parsed = idSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: 'invalidInput' };

  const [target] = await sql<{ role: string }[]>`select role from profiles where id = ${parsed.data.id}`;
  if (!target) return { error: 'notFound' };
  if (
    parsed.data.id !== actingProfile.id &&
    isProtectedRole(target.role) &&
    actingProfile.role !== 'ceo'
  ) {
    return { error: manageRoleError(target.role) };
  }

  const tempPassword = generateTempPassword();
  try {
    await setUserPassword(parsed.data.id, tempPassword);
  } catch {
    return { error: 'updateFailed' };
  }

  await sql`update profiles set must_change_password = true where id = ${parsed.data.id}`;
  // Revoking alone isn't enough: it forces a fresh login, but a fresh
  // login's session cookie is minted from an ID token that carries
  // whatever custom claims were *last set* on the account — which, without
  // this call, would still be the stale mustChangePassword:false from
  // their previous successful password change. The claim and the DB
  // column must always be updated together (see setPasswordAction), or
  // proxy.ts's fast-path check and the page's own live-DB check disagree
  // and produce the same /dashboard <-> /set-password redirect loop.
  await setUserClaims(parsed.data.id, { role: target.role, mustChangePassword: true });
  // Also revoke any already-live session for the target — otherwise an
  // existing (pre-reset) cookie keeps working right up until it would
  // naturally expire, up to 14 days, letting them skip the password change
  // this reset was meant to force.
  await revokeUserSessions(parsed.data.id);
  logSystemAction('staff.password_reset', `Reset password of ${parsed.data.id}`);

  revalidatePath('/[locale]/staff', 'page');
  return { tempPassword };
}

const bulkSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200), active: z.boolean() });

/** Staff console bulk freeze / reactivate. Same rules as the single toggle:
 * never yourself, protected accounts only by the CEO; skipped rows are
 * counted, not silently dropped. */
export async function bulkSetStaffActiveAction(
  ids: string[],
  active: boolean,
): Promise<{ error?: string; changed?: number; skipped?: number }> {
  let actingProfile;
  try {
    ({ profile: actingProfile } = await requireStaffManager());
  } catch (error) {
    return { error: authErrorCode(error) };
  }
  const parsed = bulkSchema.safeParse({ ids, active });
  if (!parsed.success) return { error: 'invalidInput' };

  const rows = await sql<{ id: string; role: string; is_active: boolean }[]>`
    select id, role, is_active from profiles where id in ${sql(parsed.data.ids)}
  `;
  const allowed = rows.filter(
    (r) =>
      r.id !== actingProfile.id &&
      r.is_active !== parsed.data.active &&
      !(isProtectedRole(r.role) && actingProfile.role !== 'ceo'),
  );
  if (allowed.length) {
    const targetIds = allowed.map((r) => r.id);
    try {
      if (parsed.data.active) {
        await sql`update profiles set is_active = true, frozen_reason = null where id in ${sql(targetIds)}`;
      } else {
        await sql`update profiles set is_active = false where id in ${sql(targetIds)}`;
        await Promise.allSettled(targetIds.map((id) => revokeUserSessions(id)));
      }
    } catch (error) {
      console.error('bulkSetStaffActiveAction failed', error instanceof Error ? error.message : error);
      return { error: 'updateFailed' };
    }
    for (const id of targetIds) {
      logSystemAction(parsed.data.active ? 'staff.activate' : 'staff.deactivate', `${parsed.data.active ? 'Reactivated' : 'Deactivated'} staff member ${id} (bulk)`);
    }
  }

  revalidatePath('/[locale]/staff', 'page');
  return { changed: allowed.length, skipped: parsed.data.ids.length - allowed.length };
}
