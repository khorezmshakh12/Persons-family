import type { ReactNode } from 'react';
import { RoleSwitcher } from './role-switcher';
import { canAssignRoles } from '@/lib/permissions';
import { canAssignTasks } from '@/lib/task-roles';
import { getTranslations } from 'next-intl/server';
import packageJson from '../../../package.json';
import { LanguageSwitcher } from '@/components/language-switcher';
import { BackgroundProvider } from '@/components/theme/background-context';
import { BottomTabBar } from './bottom-tab-bar';
import { MobileNav } from './mobile-nav';
import { BrandMark, SidebarPanel, type SidebarGoal } from './sidebar-panel';
import { Link } from '@/i18n/navigation';
import { Breadcrumbs, SearchTrigger, StarPill } from './topbar';
import { ProfileProvider } from './profile-context';
import { NavBadgesProvider } from './nav-badges-context';
import {
  NotificationBell,
  type FeedItem,
  type UnseenTaskItem,
  type UnseenWarningItem,
  type UnseenLessonPlanAlertItem,
} from './notification-bell';
import { CommandPalette } from '@/components/command-palette/command-palette';
import { BgVideo } from '@/components/motion/bg-video';
import { Snow } from '@/components/motion/snow';
import { Agenix } from '@/components/agenix/agenix';
import { agenixLevel } from '@/lib/agenix/server';
import { navItemsForRole } from '@/lib/nav';
import { PresenceProvider } from '@/components/presence/presence-context';
import { PageTransition } from './page-transition';
import { AnnouncementBanner } from '@/components/announcements/announcement-banner';
import { VersionWatcher } from './version-watcher';
import { TashkentClock } from './tashkent-clock';
import { ThemeToggle } from '@/components/motion/theme-toggle';
import { sql } from '@/lib/db/client';
import { getStarBalance } from '@/lib/stars';
import { resolveAvatarUrl } from '@/lib/gcp/avatarUrl';
import type { Profile } from '@/lib/auth/session';
import type { NavItem } from '@/lib/nav';

export async function AppShell({
  profile,
  userId,
  initialFeed,
  initialUnseenTasks,
  initialUnseenWarnings,
  initialUnseenLessonPlanAlerts,
  newNavKeys,
  materialsLinked = false,
  coreViews = [],
  motion = false,
  children,
}: {
  profile: Profile;
  userId: string;
  initialFeed: FeedItem[];
  initialUnseenTasks: UnseenTaskItem[];
  initialUnseenWarnings: UnseenWarningItem[];
  initialUnseenLessonPlanAlerts: UnseenLessonPlanAlertItem[];
  newNavKeys: NavItem['key'][];
  /** Whether this employee's phone number matches an active Materials
   * account — see src/lib/sso/checkMaterialsLink.ts. */
  materialsLinked?: boolean;
  /** Core v2 pages this person may open (sidebar visibility). */
  coreViews?: string[];
  /** MOTION_ROLES only: shows the midnight toggle (see components/motion). */
  motion?: boolean;
  children: ReactNode;
}) {
  const tStaff = await getTranslations('staff');
  const tNav = await getTranslations('nav');
  const tAct = await getTranslations('nav.act');
  // ⌘K "Pages": exactly the sections this person's sidebar shows.
  const palettePages = navItemsForRole(profile.role, { materialsLinked, coreViews })
    .filter((i) => !i.external)
    .map((i) => ({ href: i.href, label: tNav(i.key) }));
  // ⌘K "Amallar" (v8-A): the everyday actions this person can take.
  const has = (href: string) => palettePages.some((p) => p.href === href);
  const paletteActions = [
    has('/issues') && { href: '/issues?new=1', label: tAct('issue') },
    canAssignTasks(profile.role) && has('/tasks') && { href: '/tasks?new=1', label: tAct('task') },
    has('/accounting') && { href: '/accounting?tab=ma_cash', label: tAct('cash') },
    has('/self-development') && { href: '/self-development', label: tAct('growth') },
    { href: '/settings?s=notifications', label: tAct('notif') },
  ].filter((x): x is { href: string; label: string } => Boolean(x));
  // The Roadmap section was removed (owner, 2026-09-26), and with it the
  // sidebar goal card that linked to it.
  const canSeeGoals = false;
  const [[announcement], initialAvatarUrl, starBalance, goalRows, aiLevel] = await Promise.all([
    sql<{ message: string }[]>`
      select message from platform_announcements order by created_at desc limit 1
    `,
    resolveAvatarUrl(profile.avatar_url),
    getStarBalance(userId),
    canSeeGoals
      ? sql<{ title: string; progress_percentage: number }[]>`
          select title, progress_percentage from roadmap_goals
          where timeframe = 'quarterly' and status = 'pending'
          order by created_at desc limit 1
        `
      : Promise.resolve([]),
    // Agenix (the corner AI) is hidden for people the CEO switched AI off for.
    agenixLevel(profile).catch(() => 'off' as const),
  ]);
  const goal: SidebarGoal | null = goalRows[0]
    ? { title: goalRows[0].title, progress: Math.round(Number(goalRows[0].progress_percentage) || 0) }
    : null;
  const panelProps = {
    role: profile.role,
    roleLabel: tStaff(`roles.${profile.role}`),
    materialsLinked,
    coreViews,
    starBalance,
    goal,
    userId,
    version: packageJson.version,
  };

  return (
    <BackgroundProvider>
      <AnnouncementBanner initialMessage={announcement?.message ?? null} />
      <VersionWatcher />
      <ProfileProvider
        initialFirstName={profile.first_name}
        initialLastName={profile.last_name}
        initialAvatarUrl={initialAvatarUrl}
      >
        <PresenceProvider userId={userId}>
          <NavBadgesProvider userId={userId} initialKeys={newNavKeys}>
            <CommandPalette pages={palettePages} actions={paletteActions} />
            <div className="relative flex min-h-screen bg-au-bg">
              {/* Moving themed background behind the whole app, under a scrim. */}
              <BgVideo variant="site" />
              {/* Winter only: falling snow above the page, below dialogs. */}
              <Snow />
              <aside className="sticky top-0 z-[1] hidden h-screen w-[244px] shrink-0 flex-col border-r border-au-line bg-au-sidebar px-3.5 py-5 min-[960px]:flex">
                <SidebarPanel {...panelProps} />
              </aside>

              <div className="relative z-[1] flex min-w-0 flex-1 flex-col">
                <header className="app-header sticky top-0 z-40 flex h-[62px] items-center gap-2 bg-au-bg px-4 sm:gap-3 sm:px-7 min-[960px]:h-[76px]">
                  {/* Browser below 960px: the hamburger drawer. Telegram Mini
                      App / installed app (<html data-app>): the brand mark,
                      with sections in BottomTabBar. */}
                  <div className="web-only min-[960px]:hidden">
                    <MobileNav {...panelProps} />
                  </div>
                  <Link href="/dashboard" aria-label="Persons" className="app-only min-[960px]:hidden">
                    <BrandMark className="size-[38px]" />
                  </Link>
                  <Breadcrumbs />
                  <div className="flex-1" />
                  <SearchTrigger />
                  {motion && <ThemeToggle />}
                  <NotificationBell
                    userId={userId}
                    initialFeed={initialFeed}
                    initialUnseenTasks={initialUnseenTasks}
                    initialUnseenWarnings={initialUnseenWarnings}
                    initialUnseenLessonPlanAlerts={initialUnseenLessonPlanAlerts}
                  />
                  <StarPill balance={starBalance} />
                  <RoleSwitcher roles={profile.roles ?? [profile.role]} active={profile.role} canManage={canAssignRoles(profile.roles)} />
                  <LanguageSwitcher compact className="hidden sm:flex" />
                </header>

                <main className="app-main min-h-0 min-w-0 flex-1">
                  <PageTransition>{children}</PageTransition>
                </main>

                <footer className="web-only flex h-9 shrink-0 items-center justify-end px-4 text-xs text-au-muted sm:px-7">
                  <TashkentClock />
                </footer>
              </div>
            </div>
            <BottomTabBar
              role={profile.role}
              roleLabel={panelProps.roleLabel}
              materialsLinked={materialsLinked}
              coreViews={coreViews}
              starBalance={starBalance}
              userId={userId}
              version={packageJson.version}
            />
            {aiLevel !== 'off' && <Agenix />}
          </NavBadgesProvider>
        </PresenceProvider>
      </ProfileProvider>
    </BackgroundProvider>
  );
}
