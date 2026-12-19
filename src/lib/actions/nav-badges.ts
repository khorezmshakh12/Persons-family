'use server';

import { getAuthState } from '@/lib/auth/session';
import { computeNavBadgeKeys } from '@/lib/nav-badges';
import type { NavItem } from '@/lib/nav';

export type NavBadgesKickoutReason = 'starFrozen' | 'suspended' | 'session';

export type NavBadgesResult = {
  keys: NavItem['key'][];
  kickoutReason: NavBadgesKickoutReason | null;
};

export async function getNavBadgesAction(): Promise<NavBadgesResult> {
  // getAuthState, not the raw cookie check: enforces is_active + revocation.
  const { user, suspended, frozenReason } = await getAuthState();
  if (!user) {
    return {
      keys: [],
      kickoutReason: suspended
        ? frozenReason === 'star_balance'
          ? 'starFrozen'
          : 'suspended'
        : 'session',
    };
  }
  return { keys: await computeNavBadgeKeys(user.uid), kickoutReason: null };
}
