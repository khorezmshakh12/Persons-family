/**
 * Single source of truth for who may see and do what (owner's role model,
 * 2026-09-27). Pure data — safe to import from Server Components, Server
 * Actions, client components and tests alike.
 *
 * Three layers:
 *  - ROLES / ROLE_DEPT      — the closed role set and each role's department;
 *  - SECTION_ROLES          — which sidebar sections (pages) a role can open;
 *  - CAP_ROLES              — finer "may do X" capabilities inside a page;
 *  - MANAGES                — whose work a role leads (task assignment, team
 *                             data), i.e. the org chart below each manager.
 *
 * Every page guard, nav entry and Server Action gate reads these tables, so
 * changing a role's reach is a one-line edit here (tests/permissions.test.ts
 * pins the intended matrix).
 */

export const ROLES = [
  'ceo',
  'coo',
  'commercial_director',
  'academic_director',
  'financist',
  'operations_manager',
  'admin_manager',
  'office_manager',
  'hr_manager',
  'sales_manager',
  'event_manager',
  'project_manager',
  'it_developer',
  'head_teacher',
  'teacher',
  'assistant',
  'mmd',
  'internship',
] as const;

export type Role = (typeof ROLES)[number];

export type Department = 'top' | 'com' | 'acad' | 'ops' | 'fin' | 'hr';

export const ROLE_DEPT: Record<Role, Department> = {
  ceo: 'top',
  coo: 'top',
  commercial_director: 'com',
  sales_manager: 'com',
  event_manager: 'com',
  mmd: 'com',
  academic_director: 'acad',
  head_teacher: 'acad',
  teacher: 'acad',
  assistant: 'acad',
  internship: 'acad',
  financist: 'fin',
  operations_manager: 'ops',
  admin_manager: 'hr',
  office_manager: 'ops',
  hr_manager: 'hr',
  project_manager: 'ops',
  it_developer: 'ops',
};

const ALL: readonly Role[] = ROLES;
const LEADERSHIP: Role[] = ['ceo', 'coo'];

/** Roles each role leads — may assign/review their tasks and see team data.
 * Not transitive on purpose: the table lists the full reach explicitly. */
export const MANAGES: Record<Role, Role[]> = {
  ceo: ROLES.filter((r) => r !== 'ceo'),
  coo: ROLES.filter((r) => r !== 'ceo' && r !== 'coo'),
  commercial_director: ['sales_manager', 'event_manager', 'mmd'],
  academic_director: ['head_teacher', 'teacher', 'assistant', 'internship'],
  head_teacher: ['teacher', 'assistant', 'internship'],
  operations_manager: ['admin_manager', 'it_developer', 'project_manager'],
  project_manager: ['it_developer'],
  admin_manager: [],
  office_manager: [],
  hr_manager: [],
  financist: [],
  sales_manager: [],
  event_manager: [],
  it_developer: [],
  teacher: [],
  assistant: [],
  mmd: [],
  internship: [],
};

export type SectionKey =
  | 'dashboard'
  | 'coreInbox'
  | 'sales'
  | 'hr'
  | 'report'
  | 'platform'
  | 'staff'
  | 'issues'
  | 'lessonPlans'
  | 'tasks'
  | 'companyNews'
  | 'selfDevelopment'
  | 'taskTracker'
  | 'finance'
  | 'market'
  | 'strategy'
  | 'accounting'
  | 'operations'
  | 'attendance'
  | 'telegramSetup'
  | 'profile'
  | 'settings'
  | 'materials'
  | 'kpi';

export const SECTION_ROLES: Record<SectionKey, readonly Role[]> = {
  // Everyone — personal workspace.
  dashboard: ALL,
  // Inbox (approvals) removed for everyone (owner, 2026-10-05).
  coreInbox: [],
  tasks: ALL,
  issues: ALL,
  companyNews: ALL,
  selfDevelopment: ALL,
  taskTracker: ALL, // personal weekly task/habit sheet — each person sees only their own
  finance: ALL, // everyone sees their own pay; the all-staff table is a capability
  // Persons Market — open to everyone (owner, 2026-11-20); curation stays
  // 'market.manage' + market editors.
  market: ALL,
  profile: ALL,
  settings: ALL,
  materials: ALL,
  kpi: ALL, // My KPI — everyone files a monthly plan; the CEO reviews (kpi.review)
  hr: ALL, // own leave / vacation requests; other people's pay is redacted
  // Department sections.
  sales: [...LEADERSHIP, 'commercial_director', 'sales_manager', 'mmd', 'financist'],
  // Team reports (Hisobotlar) — leadership; re-opened 2026-10-09 as a
  // native page (sections v5), replacing the old Core monthly report.
  report: ['ceo', 'coo'],
  staff: [...LEADERSHIP, 'admin_manager', 'it_developer'],
  lessonPlans: ['ceo', 'academic_director', 'head_teacher', 'teacher', 'assistant'],
  // For now CEO, COO and PM only (owner, 2026-09-30).
  strategy: [...LEADERSHIP, 'project_manager'],
  // Financial figures are CEO-only (owner, 2026-09-30) — even the COO.
  accounting: ['ceo'],
  operations: [
    ...LEADERSHIP,
    'operations_manager',
    'admin_manager',
    // Office Manager — full Operation HQ incl. O'quvchilar (owner, 2026-10-22).
    'office_manager',
    'commercial_director',
    'sales_manager',
    'academic_director',
    'event_manager',
    'project_manager',
    'it_developer',
  ],
  platform: LEADERSHIP,
  // Xodimlar davomati — only these three mark attendance (owner, 2026-10-14).
  // HR (Humans Research Management) ham davomat yuritadi (owner, 2026-11-12).
  attendance: ['ceo', 'coo', 'admin_manager', 'hr_manager'],
  telegramSetup: ['ceo', 'coo', 'it_developer'],
};

export type Capability =
  | 'company.overview' // dashboard company-wide KPIs, all tasks/activity
  | 'staff.manage' // add/edit/freeze non-protected staff
  | 'staff.manageProtected' // CEO/COO/Admin-manager accounts, admin management
  | 'finance.viewAll' // everyone's salary, payroll
  | 'finance.manage' // salary entries, bonuses, deductions
  | 'stars.grant' // manual star awards / deductions
  | 'warnings.manage' // warnings, bonuses, punishments on profiles
  | 'contracts.manage'
  | 'kpi.manage'
  | 'selfDev.review' // rate monthly self-development reports
  | 'selfDev.viewAll' // read everyone's self-development reports (CEO/COO's excluded)
  | 'issues.manage' // the full issues board
  | 'news.publish' // company news + platform announcements
  | 'market.manage' // Persons Market catalogue + order decisions
  | 'academic.viewAll' // every group, lesson plan and calendar lesson
  | 'academic.manage' // groups & course lessons CRUD
  | 'core.sales.edit' // Core leads / spend / targets
  | 'strategy.edit'
  | 'kpi.review' // approve / grade My KPI plans (salary impact)
  | 'strategy.finance' // Strategy › Moliya / Tahlil / budget (company books, no per-person pay)
  | 'accounting.edit'
  | 'operations.edit'
  | 'operations.balanceFix' // Operation HQ › remove a wrong minus from a student's balance
  | 'operations.chargeCancelOld' // Operation HQ › cancel a charge older than 60 days
  | 'operations.stats' // Operation HQ › Statistika: student and lead figures
  | 'operations.statsMoney' // Operation HQ › Statistika: money figures (collected, methods, debt sum)
  | 'checklist.manage'
  | 'checklist.monitor' // Jamoa tabi: har bir xodimning bandlari (CEO/COO'nikidan tashqari)
  | 'checklist.feedback' // checklistga kunlik / bandga izoh, xodimga xabar boradi
  | 'hr.manage' // HR hub: barcha xodimlar profili, tuzilma, onboarding (oylik/moliya emas)
  | 'growth.review' // HR › Roadmap: topshirilgan roadmap'lar, bosqich tasdig'i
  | 'growth.viewAll' // HR › Roadmap: har bir xodimnikini ko'rish (tasdiqsiz)
  | 'leave.review' // HR › Ta'til: so'rovlarni tasdiqlash / rad etish, jamoa ta'tillari
  | 'hr.hiring' // HR › Ishga olish: vakansiyalar va nomzodlar soni
  | 'profiles.viewAll' // boshqa xodimlar profilini ko'rish, moliyasiz (faqat o'qish)
  | 'tasks.monitor' // HR › Tahlil task foizi, profildagi barcha tasklar va ularga izoh (CEO/COO'nikidan tashqari)
  | 'warnings.issue' // HR ogohlantirish beradi (jarima/bonussiz), CEO'ga xabar boradi
  | 'people.oneOnOne' // HR profil › 1:1: suhbatlar, keyingi suhbat, yopiq qaydlar
  | 'pulse.results' // HR › So'rovnoma: anonim oylik so'rovnoma natijalari
  | 'stars.hrGrant'; // HR yulduz qo'shadi / ayiradi — o'ziga va CEO/COO'ga emas, sabab majburiy

export const CAP_ROLES: Record<Capability, readonly Role[]> = {
  // Company-wide statistics: CEO only; everyone else (COO too) sees own.
  'company.overview': ['ceo'],
  'staff.manage': [...LEADERSHIP, 'admin_manager', 'it_developer'],
  'staff.manageProtected': ['ceo'],
  'finance.viewAll': ['ceo'],
  'finance.manage': ['ceo'],
  'stars.grant': LEADERSHIP,
  'warnings.manage': [...LEADERSHIP, 'admin_manager'],
  'contracts.manage': [...LEADERSHIP, 'admin_manager'],
  'kpi.manage': LEADERSHIP,
  // Everyone but the CEO submits a self-development report; reviewing
  // stays with the CEO.
  'selfDev.review': ['ceo'],
  // Hammaning hisobotini faqat o'qish — rol/xodimga Section access orqali
  // beriladi (HR, owner 2026-11-13).
  'selfDev.viewAll': ['ceo'],
  'issues.manage': [...LEADERSHIP, 'operations_manager', 'it_developer'],
  // HR ham Jamoa hayotiga xabar / tadbir joylaydi (owner, 2026-12-01).
  'news.publish': [...LEADERSHIP, 'admin_manager', 'event_manager', 'commercial_director', 'hr_manager'],
  'market.manage': [...LEADERSHIP, 'admin_manager'],
  'academic.viewAll': [...LEADERSHIP, 'academic_director', 'head_teacher'],
  'academic.manage': ['ceo', 'academic_director'],
  'core.sales.edit': [...LEADERSHIP, 'commercial_director', 'sales_manager', 'mmd', 'financist'],
  'strategy.edit': SECTION_ROLES.strategy,
  // Owner, 2026-10-04: the COO sees and edits the strategy finance views too.
  'strategy.finance': ['ceo', 'coo'],
  // My KPI grades move salary — the CEO decides (owner, 2026-10-04).
  'kpi.review': ['ceo'],
  'accounting.edit': ['ceo'],
  'operations.edit': SECTION_ROLES.operations,
  // Balansni tuzatish — CEO, COO, Office Manager (owner, 2026-10-31);
  // Sales manager ham, Office Manager kabi (owner, 2026-12-11).
  'operations.balanceFix': ['ceo', 'coo', 'office_manager', 'sales_manager'],
  // Yechimni bekor qilish: 60 kundan eskisini faqat CEO (owner, 2026-11-20).
  'operations.chargeCancelOld': ['ceo'],
  // Statistika (owner, 2026-11-19): student and lead figures for Operation HQ
  // staff (Sales manager too since 2026-12-11); money figures CEO only —
  // Section access opens either per role or person.
  'operations.stats': SECTION_ROLES.operations,
  'operations.statsMoney': ['ceo'],
  // Checklist shablonlarini (rol x cadence) boshqarish — CEO va COO.
  'checklist.manage': ['ceo', 'coo'],
  // Kuzatish va feedback — CEO, COO; HR'ga Section access orqali (owner, 2026-11-13).
  // HR ham — CEO/COO'nikidan tashqari (owner, 2026-11-23).
  'checklist.monitor': ['ceo', 'coo', 'hr_manager'],
  'checklist.feedback': ['ceo', 'coo', 'hr_manager'],
  // HR hub boshqaruvi — staff.manage egalari + HR (owner, 2026-11-12).
  'hr.manage': [...LEADERSHIP, 'admin_manager', 'it_developer', 'hr_manager'],
  // Xodim roadmap bosqichini faqat CEO tasdiqlaydi (owner, 2026-11-12).
  'growth.review': ['ceo'],
  // Barcha xodim roadmap/mind map'ini ko'rish — CEO va HR (owner, 2026-11-16).
  'growth.viewAll': ['ceo', 'hr_manager'],
  // Ta'til va ishga olish Core'dan ko'chdi (owner, 2026-11-21) — Core'dagi
  // kabi CEO + HR; COO rahbariyat sifatida.
  'leave.review': ['ceo', 'coo', 'hr_manager'],
  'hr.hiring': ['ceo', 'coo', 'hr_manager'],
  // HR boshqa xodimlar profilini ko'radi — oylik, B-nuqta, bonus/jarima
  // summalarisiz, faqat o'qish; CEO/COO profillari yashirin (owner, 2026-11-23).
  'profiles.viewAll': ['ceo', 'hr_manager'],
  // HR barcha xodim tasklari: foiz jadvali, profil › Ish tabida ro'yxat va
  // izoh; CEO/COO'niki yashirin (owner, 2026-11-23).
  'tasks.monitor': ['ceo', 'hr_manager'],
  // HR yulduz qo'shadi / ayiradi (owner, 2026-11-23). CEO/COO stars.grant bilan.
  'stars.hrGrant': ['hr_manager'],
  // HR ogohlantirish beradi — moliyaga aralashmaydi, CEO'ga xabar boradi;
  // CEO/COO'ga emas (owner, 2026-12-01).
  'warnings.issue': ['hr_manager'],
  // HR 1:1 suhbat va yopiq qaydlar yuritadi, CEO/COO'nikidan tashqari (owner, 2026-12-01).
  'people.oneOnOne': ['hr_manager'],
  // Anonim so'rovnoma natijalari (owner, 2026-12-01).
  'pulse.results': ['ceo', 'coo', 'hr_manager'],
};

/** Accepts any string so a stale DB value (an old enum label) just fails closed. */
export function canSee(role: string | null | undefined, section: SectionKey): boolean {
  return !!role && (SECTION_ROLES[section] as readonly string[]).includes(role);
}

export function can(role: string | null | undefined, cap: Capability): boolean {
  return !!role && (CAP_ROLES[cap] as readonly string[]).includes(role);
}

/** Roles this role may assign tasks to (empty = may not assign at all). */
export function managedRoles(role: string | null | undefined): Role[] {
  return role && role in MANAGES ? MANAGES[role as Role] : [];
}

export function isKnownRole(role: string): role is Role {
  return (ROLES as readonly string[]).includes(role);
}

/** Roles only the CEO may grant, or manage the accounts of (edit, freeze,
 * reset password). Each of them carries leadership- or pay-level access,
 * so a staff manager (Admin Manager, IT Developer, COO) must not be able to
 * promote someone into one — e.g. into Financist to read everyone's pay. */
export const PROTECTED_ROLES: readonly Role[] = [
  'ceo',
  'coo',
  'commercial_director',
  'academic_director',
  'financist',
  'admin_manager',
];

export function isProtectedRole(role: string): boolean {
  return (PROTECTED_ROLES as readonly string[]).includes(role);
}

/** Who may grant / revoke extra positions (profile_roles) — decided on the
 * positions a person HOLDS, not the one they're currently working in, so a
 * CEO browsing as a teacher can still manage roles. Only a CEO touches the
 * CEO position itself (or the accounts of people holding it). */
export const ROLE_GRANTERS: readonly Role[] = ['ceo', 'coo'];

export function canAssignRoles(held: readonly string[] | null | undefined): boolean {
  return !!held && held.some((r) => (ROLE_GRANTERS as readonly string[]).includes(r));
}

export function canGrantRole(held: readonly string[] | null | undefined, role: string, targetHeld: readonly string[]): boolean {
  if (!canAssignRoles(held) || !isKnownRole(role)) return false;
  const actorIsCeo = !!held?.includes('ceo');
  if (role === 'ceo' || targetHeld.includes('ceo')) return actorIsCeo;
  return true;
}

/** Section access for a specific person: a Platform-settings override
 * (section_access) wins over the role matrix. Use this in page guards. */
export function canSeeFor(
  p: { role: string | null | undefined; section_overrides?: Record<string, boolean> | null } | null | undefined,
  section: SectionKey,
): boolean {
  if (!p) return false;
  // Working as CEO (primary or switched-to position) means every CEO
  // section — a per-person close set for another position must not follow.
  if (p.role === 'ceo') return canSee(p.role, section);
  const o = p.section_overrides?.[section];
  return typeof o === 'boolean' ? o : canSee(p.role, section);
}

/** Capabilities that are simply "may work in this section" — they follow a
 * per-person section override too. */
export const CAP_SECTION: Partial<Record<Capability, SectionKey>> = {
  'strategy.edit': 'strategy',
  'operations.edit': 'operations',
};

/**
 * Operation HQ money lines (payments, kassa, a student's charges). Everyone
 * who works in Operation HQ — the Sales manager too, with the same full
 * student and lead rights as the Office Manager (owner, 2026-12-11; it was
 * fee-and-debt only since 2026-10-31). Company revenue figures stay
 * 'operations.statsMoney' (CEO).
 */
export function canSeeOpsMoney(p: { role: string | null | undefined; section_overrides?: Record<string, boolean> | null } | null | undefined): boolean {
  return canSeeFor(p, 'operations');
}

export function canFor(
  p: { role: string | null | undefined; section_overrides?: Record<string, boolean> | null } | null | undefined,
  cap: Capability,
): boolean {
  if (!p) return false;
  if (p.role === 'ceo') return can(p.role, cap);
  // Funksiya darajasidagi override (Section access › funksiyalar) avval.
  const own = p.section_overrides?.[cap];
  if (typeof own === 'boolean') return own;
  const sec = CAP_SECTION[cap];
  const o = sec ? p.section_overrides?.[sec] : undefined;
  return typeof o === 'boolean' ? o : can(p.role, cap);
}

/** Sections the Platform settings page lets CEO / COO open or close per
 * person. Personal basics (dashboard, profile, settings) and Platform itself
 * are not switchable (no lock-outs); financial ones only by the CEO. */
export const OVERRIDABLE_SECTIONS: SectionKey[] = [
  'tasks', 'issues', 'companyNews', 'selfDevelopment', 'taskTracker', 'finance', 'hr', 'sales',
  'staff', 'lessonPlans', 'strategy', 'accounting', 'operations', 'market', 'telegramSetup', 'materials',
];
export const CEO_ONLY_OVERRIDES: SectionKey[] = ['accounting', 'finance', 'telegramSetup'];

/** Functions inside a section that Section access can open / close per role
 * or per person (owner, 2026-11-13). A key is a Capability (checked with
 * canFor) or a section-like key (checked with canSeeFor, e.g. attendance). */
export type AccessFunction = { key: Capability | SectionKey; ceoOnly?: boolean };
export const SECTION_FUNCTIONS: Partial<Record<SectionKey, AccessFunction[]>> = {
  selfDevelopment: [{ key: 'selfDev.viewAll' }, { key: 'selfDev.review', ceoOnly: true }],
  taskTracker: [{ key: 'checklist.monitor' }, { key: 'checklist.feedback' }, { key: 'checklist.manage' }],
  hr: [{ key: 'attendance' }, { key: 'growth.viewAll' }, { key: 'growth.review', ceoOnly: true }, { key: 'leave.review' }, { key: 'hr.hiring' }, { key: 'profiles.viewAll' }, { key: 'tasks.monitor' }, { key: 'stars.hrGrant', ceoOnly: true }, { key: 'warnings.issue', ceoOnly: true }, { key: 'people.oneOnOne' }, { key: 'pulse.results' }],
  operations: [{ key: 'operations.stats' }, { key: 'operations.statsMoney', ceoOnly: true }],
};
export const FUNCTION_KEYS: string[] = Object.values(SECTION_FUNCTIONS).flatMap((fs) => fs!.map((f) => f.key));
const CEO_ONLY_FUNCTIONS: string[] = Object.values(SECTION_FUNCTIONS).flatMap((fs) => fs!.filter((f) => f.ceoOnly).map((f) => f.key));

/** Every key Section access may store, and whether only the CEO may set it. */
export const ACCESS_KEYS: string[] = [...OVERRIDABLE_SECTIONS, ...FUNCTION_KEYS];
export function isCeoOnlyAccessKey(key: string): boolean {
  return (CEO_ONLY_OVERRIDES as string[]).includes(key) || CEO_ONLY_FUNCTIONS.includes(key);
}

/** CEO / COO — their own records (checklist, self-dev) stay hidden from
 * other monitors such as HR (owner, 2026-11-13). */
export function isLeadershipRole(role: string | null | undefined): boolean {
  return !!role && (LEADERSHIP as readonly string[]).includes(role);
}

/** The code default (no override) of an access key for one role. */
export function roleDefault(role: string, key: string): boolean {
  return key in CAP_ROLES ? can(role, key as Capability) : canSee(role, key as SectionKey);
}
