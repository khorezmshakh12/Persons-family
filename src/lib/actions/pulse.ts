'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { getAuthState } from '@/lib/auth/session';
import { sql } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { tashkentMonthKey } from '@/lib/time';

const score = z.number().int().min(1).max(5);
const schema = z.object({ q1: score, q2: score, q3: score, q4: score, comment: z.string().trim().max(1000).default('') });

/** One anonymous answer per person per month. The "answered" mark and the
 * answer go in one transaction, but in separate tables with nothing that
 * links them (no user id, no timestamp on the answer). Final once sent. */
export async function submitPulseAction(input: z.input<typeof schema>): Promise<{ error?: string }> {
  const { user, profile } = await getAuthState();
  if (!user || !profile) return { error: 'sessionExpired' };
  if (can(profile.role, 'company.overview')) return { error: 'forbidden' };
  const p = schema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const v = p.data;
  const month = tashkentMonthKey();
  try {
    const sent = await sql.begin(async (tx) => {
      const claimed = await tx`insert into pulse_done (month, user_id) values (${month}, ${user.id}) on conflict do nothing returning 1`;
      if (claimed.length === 0) return false;
      await tx`insert into pulse_responses (month, q1, q2, q3, q4, comment) values (${month}, ${v.q1}, ${v.q2}, ${v.q3}, ${v.q4}, ${v.comment})`;
      return true;
    });
    if (!sent) return { error: 'already' };
  } catch (error) {
    console.error('submitPulseAction failed', error instanceof Error ? error.message : error);
    return { error: 'saveFailed' };
  }
  revalidatePath('/[locale]/dashboard', 'page');
  return {};
}
