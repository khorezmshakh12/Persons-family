import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { monthName } from '@/lib/month-names';
import { getAuthState } from '@/lib/auth/session';
import { canSeeFor, canFor, isLeadershipRole, ROLES } from '@/lib/permissions';
import { loadChecklist } from '@/lib/checklist-data';
import { dayOffInfo } from '@/lib/work-calendar';
import { awayOn } from '@/lib/leave-days';
import { loadTeamChecklistStats } from '@/lib/checklist-stats';
import { loadDayFeedback, loadMyFeedback } from '@/lib/checklist-feedback';
import { loadProgressBoard } from '@/lib/progress-board-data';
import { isTeacherRole, teacherHasLessonOn } from '@/lib/teacher-schedule';
import { tashkentDayKey } from '@/lib/time';
import { ChecklistPage } from '@/components/checklist/checklist-page';
import { ProgressBoard } from '@/components/checklist/progress-board';
import { TeamChecklistTable } from '@/components/checklist/team-checklist-table';
import { MyFeedback } from '@/components/checklist/my-feedback';
import { ChecklistTabs, type ChecklistTab } from '@/components/checklist/checklist-tabs';

export const dynamic = 'force-dynamic';

export default async function TaskTrackerPage({
  searchParams,
}: {
  searchParams: Promise<{ role?: string; manage?: string; tab?: string; date?: string }>;
}) {
  const { profile } = await getAuthState();
  if (!profile || !canSeeFor(profile, 'taskTracker')) notFound();

  const canManage = canFor(profile, 'checklist.manage');
  const sp = await searchParams;
  // Tablar: CEO/COO'ga Jamoa statistikasi va Boshqarish ham ko'rinadi.
  // Eski ?manage=1 havolalari Boshqarish tabiga tushadi.
  // Kuzatish (Jamoa) va shablonlar (Boshqarish) — alohida funksiyalar (Section access).
  const canMonitor = canFor(profile, 'checklist.monitor');
  const canFeedback = canMonitor && canFor(profile, 'checklist.feedback');
  const tabs: ChecklistTab[] = [
    'mine',
    ...(canMonitor ? (['team'] as const) : []),
    ...(canManage ? (['manage'] as const) : []),
    'progress',
  ];
  const asked = (sp.tab ?? (sp.manage === '1' ? 'manage' : 'mine')) as ChecklistTab;
  const tab: ChecklistTab = tabs.includes(asked) ? asked : 'mine';
  const managing = tab === 'manage';
  // Boshqa rol faqat Boshqarish tabida tanlanadi; "Mening checklistim" doim o'z roli.
  const requested = managing && sp.role && (ROLES as readonly string[]).includes(sp.role) ? sp.role : null;
  const effectiveRole = requested ?? profile.role;
  // Jamoa tabi: istalgan o'tgan sana (?date=YYYY-MM-DD), kelajak emas.
  const today = tashkentDayKey();
  const teamDay = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date <= today ? sp.date : today;

  // Ustozlar uchun: bugun dars bo'lmasa kunlik checklist talab qilinmaydi.
  const gateTeacher = !managing && isTeacherRole(effectiveRole);
  // Faqat ochiq tab ma'lumoti yuklanadi.
  const [data, tRoles, lessonToday, board, allTeamRows, dayFeedback, myFeedback, offNote, teamOffNote, myAway] = await Promise.all([
    tab === 'mine' || managing ? loadChecklist(profile.id, effectiveRole) : Promise.resolve(null),
    getTranslations('staff.roles'),
    gateTeacher && tab === 'mine' ? teacherHasLessonOn(profile.id, tashkentDayKey(), effectiveRole) : Promise.resolve(true),
    tab === 'progress' ? loadProgressBoard(profile.id, profile.role) : Promise.resolve(null),
    tab === 'team' ? loadTeamChecklistStats(teamDay) : Promise.resolve([]),
    tab === 'team' ? loadDayFeedback(teamDay) : Promise.resolve([]),
    tab === 'mine' ? loadMyFeedback(profile.id) : Promise.resolve([]),
    tab === 'mine' ? dayOffInfo(today) : Promise.resolve(null),
    tab === 'team' ? dayOffInfo(teamDay) : Promise.resolve(null),
    tab === 'mine' ? awayOn(profile.id, today) : Promise.resolve(null),
  ]);

  // CEO/COO bo'lmagan kuzatuvchi (masalan HR) CEO va COO checklistini ko'rmaydi.
  const leaderIds = new Set(allTeamRows.filter((r) => isLeadershipRole(r.role)).map((r) => r.userId));
  const teamRows = isLeadershipRole(profile.role) ? allTeamRows : allTeamRows.filter((r) => !leaderIds.has(r.userId));

  // Dam olish kuni (yakshanba yoki CEO belgilagan sana) yoki ustozda dars yo'q:
  // kunlik checklist talab qilinmaydi.
  const dayOff = !managing && offNote !== null;
  // Tasdiqlangan ta'til / kasallik / ruxsat: hech narsa talab qilinmaydi.
  const away = !managing && myAway ? { kind: myAway.kind, from: myAway.from, to: myAway.to } : null;
  const dailyLocked = dayOff || !!away || (gateTeacher && !lessonToday);
  const finalData = data && dailyLocked ? { ...data, daily: [] } : data;

  const roleLabelOf = (r: string) => ((ROLES as readonly string[]).includes(r) ? tRoles(r) : r);
  const roles = canManage ? ROLES.map((r) => ({ value: r, label: roleLabelOf(r) })) : [];
  const roleLabels = Object.fromEntries(ROLES.map((r) => [r, roleLabelOf(r)]));
  const [year, month, day] = teamDay.split('-').map(Number);
  const loc = await getLocale();
  const periodLabel = loc === 'uz' ? `${day}-${MONTHS_UZ[month - 1]}, ${year}` : `${day} ${monthName(loc, month)} ${year}`;

  const checklist = finalData && (
    <ChecklistPage
      data={finalData}
      role={effectiveRole}
      roleLabel={roleLabelOf(effectiveRole)}
      canManage={canManage}
      managing={managing}
      roles={roles}
      dailyLocked={dailyLocked}
      offDay={dayOff ? offNote : null}
      away={away}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 pt-1 pb-8 sm:px-7">
      <ChecklistTabs
        value={tab}
        tabs={tabs}
        panels={{
          mine:
            tab === 'mine' ? (
              <div className="flex flex-col gap-4">
                <MyFeedback items={myFeedback} userId={profile.id} today={today} canNote={canFor(profile, 'checklist.feedback')} />
                {checklist}
              </div>
            ) : null,
          manage: managing ? checklist : null,
          team:
            tab === 'team' ? (
              <TeamChecklistTable
                rows={teamRows}
                roleLabels={roleLabels}
                periodLabel={periodLabel}
                day={teamDay}
                today={today}
                feedback={dayFeedback.filter((f) => teamRows.some((r) => r.userId === f.userId))}
                canFeedback={canFeedback}
                viewerId={profile.id}
                offDay={teamOffNote}
              />
            ) : null,
          progress: board && <ProgressBoard data={board} roleLabel={roleLabelOf(profile.role)} />,
        }}
      />
    </div>
  );
}

const MONTHS_UZ = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
