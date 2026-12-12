/**
 * The role model (lib/permissions.ts) against the owner-approved matrix,
 * plus the places that must enforce it: nav, page guards, Server Action
 * gates, task assignment and Core's per-viewer data redaction. Pure — no DB.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CAP_ROLES,
  MANAGES,
  PROTECTED_ROLES,
  ROLES,
  SECTION_ROLES,
  can,
  canFor,
  canSee,
  canSeeFor,
  ACCESS_KEYS,
  SECTION_FUNCTIONS,
  isCeoOnlyAccessKey,
  roleDefault,
  type Role,
  type SectionKey,
} from '../src/lib/permissions';
import { navItemsForRole } from '../src/lib/nav';
import { allowedTaskAssigneeRoles } from '../src/lib/task-roles';
import { coreViewsFor, defaultBosses, redactForViewer } from '../src/lib/core-access';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

// Sections every role opens (personal workspace).
const EVERYONE: SectionKey[] = [
  // Inbox (approvals) removed for everyone — owner, 2026-10-05.
  'dashboard', 'tasks', 'issues', 'companyNews', 'selfDevelopment', 'taskTracker',
  'finance', 'profile', 'settings', 'materials', 'hr', 'kpi',
  // Persons Market opened to everyone (owner, 2026-11-20).
  'market',
];

// The owner-facing matrix: department sections per role, on top of EVERYONE.
const EXPECTED: Record<Role, SectionKey[]> = {
  // Owner, 2026-09-30: monthly report removed; Strategy = CEO, COO, PM; Accounting = CEO only;
  // Platform settings = CEO, COO. Reports (Hisobotlar) reopened for CEO + COO
  // as a native page (owner, 2026-10-09). Attendance (Davomat) = CEO, COO,
  // Admin Manager (owner, 2026-10-14).
  ceo: ['sales', 'staff', 'lessonPlans', 'strategy', 'accounting', 'operations', 'platform', 'telegramSetup', 'report', 'attendance'],
  coo: ['sales', 'staff', 'strategy', 'operations', 'platform', 'telegramSetup', 'report', 'attendance'],
  commercial_director: ['sales', 'operations'],
  academic_director: ['lessonPlans', 'operations'],
  financist: ['sales'],
  operations_manager: ['operations'],
  admin_manager: ['staff', 'operations', 'attendance'],
  office_manager: ['operations'],
  hr_manager: ['attendance'],
  sales_manager: ['sales', 'operations'],
  event_manager: ['operations'],
  project_manager: ['strategy', 'operations'],
  it_developer: ['staff', 'operations', 'telegramSetup'],
  head_teacher: ['lessonPlans'],
  teacher: ['lessonPlans'],
  assistant: ['lessonPlans'],
  mmd: ['sales'],
  internship: [],
};

const ALL_SECTIONS = Object.keys(SECTION_ROLES) as SectionKey[];

test('section matrix matches the approved table for every role', () => {
  for (const role of ROLES) {
    const expected = new Set([...EVERYONE, ...EXPECTED[role]]);
    for (const s of ALL_SECTIONS) {
      assert.equal(canSee(role, s), expected.has(s), `${role} → ${s}`);
    }
  }
});

test('the sidebar shows exactly the sections a role may open', () => {
  // Core-backed entries also need the page in coreViews; give them all so
  // only SECTION_ROLES decides here (coreViews derives from the same table).
  const coreViews = ['inbox', 'sales', 'hr', 'report', 'settings'];
  for (const role of ROLES) {
    const keys = navItemsForRole(role, { materialsLinked: true, coreViews }).map((i) => i.key).sort();
    // Telegram is a Platform tab (v8-B): listed on its own only for roles
    // that can't open Platform. The Sales page was removed (2026-10-23);
    // its section key still gates lead access, but has no nav entry.
    const expected = ALL_SECTIONS.filter((s) => s !== 'sales' && canSee(role, s) && !(s === 'telegramSetup' && canSee(role, 'platform'))).sort();
    assert.deepEqual(keys, expected, role);
  }
});

test('HR (with Roadmap · Mind map inside) is listed even when Core hides HR', () => {
  for (const role of ROLES) {
    const keys = navItemsForRole(role, { materialsLinked: true, coreViews: [] }).map((i) => i.key);
    assert.ok(keys.includes('hr'), role);
    assert.ok(!keys.includes('roadmap' as never), role);
  }
});

test('working as CEO ignores per-person closes set for another position', () => {
  const closed = { section_overrides: { finance: false, strategy: false, accounting: false } };
  for (const s of ['finance', 'strategy', 'accounting'] as SectionKey[]) {
    assert.equal(canSeeFor({ role: 'ceo', ...closed }, s), canSee('ceo', s), s);
    assert.equal(canSeeFor({ role: 'it_developer', ...closed }, s), false, s);
  }
  assert.equal(canFor({ role: 'ceo', ...closed }, 'strategy.edit'), can('ceo', 'strategy.edit'));
});

test('section access v2: function overrides (owner, 2026-11-13)', () => {
  // A function key override opens / closes the capability itself.
  assert.equal(canFor({ role: 'hr_manager', section_overrides: { 'selfDev.viewAll': true } }, 'selfDev.viewAll'), true);
  assert.equal(canFor({ role: 'hr_manager' }, 'selfDev.viewAll'), false);
  assert.equal(canFor({ role: 'coo', section_overrides: { 'checklist.manage': false } }, 'checklist.manage'), false);
  // A function override wins over its section's override.
  assert.equal(canFor({ role: 'teacher', section_overrides: { strategy: true, 'strategy.edit': false } }, 'strategy.edit'), false);
  // Rating moves pay — only the CEO may hand it out.
  assert.equal(isCeoOnlyAccessKey('selfDev.review'), true);
  assert.equal(isCeoOnlyAccessKey('selfDev.viewAll'), false);
  assert.equal(isCeoOnlyAccessKey('finance'), true);
  // Every function key is storable and resolves a default.
  for (const fs of Object.values(SECTION_FUNCTIONS))
    for (const f of fs!) {
      assert.ok(ACCESS_KEYS.includes(f.key), f.key);
      assert.equal(typeof roleDefault('hr_manager', f.key), 'boolean');
    }
  assert.equal(roleDefault('hr_manager', 'attendance'), true);
  assert.equal(roleDefault('hr_manager', 'selfDev.viewAll'), false);
  // Checklist monitoring + feedback: CEO/COO + HR by default (owner, 2026-11-23), others via Section access.
  for (const cap of ['checklist.monitor', 'checklist.feedback'] as const) {
    assert.deepEqual([...CAP_ROLES[cap]], ['ceo', 'coo', 'hr_manager'], cap);
    assert.equal(canFor({ role: 'hr_manager', section_overrides: { [cap]: false } }, cap), false, cap);
    assert.equal(canFor({ role: 'office_manager', section_overrides: { [cap]: true } }, cap), true, cap);
    assert.ok(SECTION_FUNCTIONS.taskTracker!.some((f) => f.key === cap), cap);
  }
});

test('unknown / stale roles fail closed', () => {
  for (const s of ALL_SECTIONS) assert.equal(canSee('smm_mobilgrof', s), false);
  assert.equal(can(undefined, 'finance.viewAll'), false);
  assert.equal(can('', 'staff.manage'), false);
});

test("pay: only the CEO reads everyone's and changes it (owner, 2026-09-30)", () => {
  assert.deepEqual([...CAP_ROLES['finance.viewAll']], ['ceo']);
  assert.deepEqual([...CAP_ROLES['finance.manage']], ['ceo']);
  // Strategy › Moliya / Tahlil (company books, no per-person pay): CEO + COO (owner, 2026-10-04).
  assert.deepEqual([...CAP_ROLES['strategy.finance']], ['ceo', 'coo']);
});

test('every leadership / pay-level role is protected (only the CEO grants it)', () => {
  const powerful = new Set<string>([
    ...CAP_ROLES['finance.viewAll'],
    ...CAP_ROLES['company.overview'],
    ...CAP_ROLES['academic.manage'],
    ...CAP_ROLES['warnings.manage'],
  ]);
  for (const r of powerful) {
    if (r === 'it_developer') continue;
    assert.ok(PROTECTED_ROLES.includes(r as Role), `${r} must be in PROTECTED_ROLES`);
  }
  assert.deepEqual([...CAP_ROLES['staff.manageProtected']], ['ceo']);
});

test('org chart: nobody manages the CEO or themselves; leads only reach down', () => {
  for (const role of ROLES) {
    assert.ok(!MANAGES[role].includes('ceo'), role);
    assert.ok(!MANAGES[role].includes(role), role);
    assert.deepEqual(allowedTaskAssigneeRoles(role), MANAGES[role]);
  }
  assert.deepEqual(allowedTaskAssigneeRoles('commercial_director').sort(), ['event_manager', 'mmd', 'sales_manager']);
  assert.deepEqual(allowedTaskAssigneeRoles('head_teacher').sort(), ['assistant', 'internship', 'teacher']);
  assert.deepEqual(allowedTaskAssigneeRoles('teacher'), []);
  // A lead may never hand work to someone above them.
  assert.ok(!MANAGES.head_teacher.includes('academic_director'));
  assert.ok(!MANAGES.sales_manager.length);
});

test('default Core boss is the most specific manager present', () => {
  const rows = [
    { id: 'ceo', role: 'ceo', is_active: true },
    { id: 'coo', role: 'coo', is_active: true },
    { id: 'ad', role: 'academic_director', is_active: true },
    { id: 'ht', role: 'head_teacher', is_active: true },
    { id: 't1', role: 'teacher', is_active: true },
    { id: 'sm', role: 'sales_manager', is_active: true },
    { id: 'fin', role: 'financist', is_active: true },
  ];
  const b = defaultBosses(rows, 'ceo');
  assert.equal(b.t1, 'ht');
  assert.equal(b.ht, 'ad');
  assert.equal(b.ad, 'coo');
  assert.equal(b.sm, 'coo'); // no Commercial Director yet → COO
  assert.equal(b.coo, 'ceo');
  assert.equal(b.fin, 'coo');
});

// --- Core data boundary, per role ---------------------------------------

function fixture() {
  const staff = { me: { sal: 5_000_000 }, mate: { sal: 6_000_000 }, other: { sal: 9_000_000 } };
  const st: Record<string, unknown> = {
    leads: [{ at: 1, st: 'won', ch: 'ig' }],
    spend: { '2026-09': { ig: 1 } },
    tgt: {},
    bonus: { me: 1, mate: 2, other: 3 },
    kpi: { me: {}, mate: {}, other: {} },
    acl: { other: ['home'] },
    leave: [],
  };
  return { staff, st };
}

test('Core redaction: what each role actually receives', () => {
  for (const role of ROLES) {
    const { staff, st } = fixture();
    redactForViewer(role, 'me', new Set(['me', 'mate']), staff, st);
    const seesPay = can(role, 'finance.viewAll');
    assert.equal(staff.me.sal, 5_000_000, `${role} keeps own pay`);
    assert.equal(staff.other.sal > 0, seesPay, `${role} other pay`);
    const seesLeads = canSee(role, 'sales') || canSee(role, 'report');
    assert.equal('leads' in st, seesLeads, `${role} leads`);
    assert.equal('spend' in st, seesLeads, `${role} spend`);
    const wide = can(role, 'company.overview') || seesPay;
    assert.equal('other' in (st.bonus as object), wide, `${role} other's bonus`);
    assert.ok('mate' in (st.bonus as object), `${role} team bonus`);
    assert.equal('acl' in st, canSee(role, 'platform'), `${role} acl`);
    assert.ok('leave' in st, `${role} shared HR log`);
  }
});

// --- Enforcement points ----------------------------------------------------

test('every restricted page guards with the matrix', () => {
  const app = 'src/app/[locale]/(app)/';
  const guards: [string, RegExp][] = [
    // canSeeFor = the role matrix plus Platform-settings per-person overrides.
    [`${app}staff/layout.tsx`, /canSeeFor\(profile, 'staff'\)/],
    [`${app}telegram-setup/layout.tsx`, /canSeeFor\(profile, 'telegramSetup'\)/],
    [`${app}lesson-plans/layout.tsx`, /canSeeFor\(profile, 'lessonPlans'\)/],
    [`${app}strategy/page.tsx`, /canSeeFor\(profile, 'strategy'\)/],
    [`${app}accounting/page.tsx`, /canSeeFor\(profile, 'accounting'\)/],
    [`${app}operations/page.tsx`, /canSeeFor\(profile, 'operations'\)/],
    [`${app}market/page.tsx`, /canSeeFor\(profile, 'market'\)/],
    ['src/components/core/core-section.tsx', /coreViews\(profile!?\)\)\.includes\(view\)/],
    ['src/app/api/core/app/route.ts', /coreViews\(profile\)\)\.includes\(view\)/],
    [`${app}task-tracker/page.tsx`, /canSeeFor\(profile, 'taskTracker'\)/],
  ];
  for (const [file, re] of guards) assert.match(read(file), re, file);
});

test('workspace Server Actions gate on their own capability', () => {
  const gates: [string, string][] = [
    ['strategy.ts', "requireCap('strategy.edit')"],
    // Finance inputs default to strategy.finance (CEO, COO); node links stay on strategy.edit.
    ['strategy-finance.ts', "cap: 'strategy.edit' | 'strategy.finance' = 'strategy.finance'"],
    ['operations.ts', "requireCap('operations.edit')"],
    ['accounting.ts', "cap: 'accounting.edit' | 'strategy.finance' = 'accounting.edit'"],
    ['finance.ts', "requireCap('finance.manage')"],
    ['contracts.ts', "requireCap('contracts.manage')"],
    ['market.ts', "requireCap('market.manage')"],
    ['issues.ts', "requireCap('issues.manage')"],
    ['warnings.ts', "requireCap('warnings.manage')"],
    ['kpi.ts', "requireCap('kpi.manage')"],
    ['stars.ts', "requireCap('stars.grant')"],
    ['company-news.ts', "requireCap('news.publish')"],
  ];
  for (const [file, gate] of gates) {
    const src = read(`src/lib/actions/${file}`);
    assert.ok(src.includes(gate), `${file} must call ${gate}`);
    assert.ok(!src.includes('requireStrategyEditor('), `${file} still uses the old Strategy-only gate`);
  }
});

test('no page or action still hard-codes the CEO for a delegated capability', () => {
  const files = [
    ...readdirSync(join(root, 'src/lib/actions')).map((f) => `src/lib/actions/${f}`),
  ].filter((f) => f.endsWith('.ts'));
  // Actions that legitimately stay CEO-only (managing CEO/Admin accounts).
  const ceoOnly = new Set(['src/lib/actions/admin-management.ts', 'src/lib/actions/staff.ts']);
  for (const f of files) {
    if (ceoOnly.has(f)) continue;
    const src = read(f);
    assert.ok(!/requireAdmin\(\)/.test(src), `${f}: requireAdmin() — use requireCap()`);
    // (`row.role === 'ceo'` labels a comment author — display, not a gate.)
    assert.ok(!/(profile\??|me|viewer)\.role (===|!==) 'ceo'/.test(src), `${f}: role === 'ceo' — use can()`);
  }
});

// --- Roles exist everywhere they must -------------------------------------

// staff_role predates this repo's migrations (original Supabase schema).
const BASE_ENUM = ['ceo', 'admin_manager', 'teacher', 'head_teacher', 'assistant', 'internship', 'it_developer'];

test('every role exists in the DB enum migrations', () => {
  const dir = join(root, 'supabase/migrations');
  const sqlText = readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
  for (const role of ROLES) {
    const added = new RegExp(`add value if not exists '${role}'`).test(sqlText);
    assert.ok(added || BASE_ENUM.includes(role), `staff_role enum is missing '${role}'`);
  }
});

test('every role has a label in uz / en / ru', () => {
  for (const lang of ['uz', 'en', 'ru']) {
    const roles = JSON.parse(read(`messages/${lang}.json`)).staff.roles as Record<string, string>;
    for (const role of ROLES) assert.ok(roles[role]?.trim(), `${lang}: staff.roles.${role}`);
  }
});

// --- HR is open to everyone (2026-12-12) -----------------------------------
// A stale per-person list from the removed Core v2 editor (core_state.acl)
// cut HR down to Roadmap/Ta'til for some staff, e.g. the Office Manager,
// with no way to see or undo it. HR visibility now comes only from
// SECTION_ROLES + Platform › Section access.

test('HR (full hub) is open to every role with no overrides', () => {
  for (const role of ROLES) {
    assert.ok(coreViewsFor({ role }).includes('hr'), `${role}: HR hidden`);
    assert.ok(coreViewsFor({ role, section_overrides: {} }).includes('hr'), `${role}: HR hidden with empty overrides`);
  }
});

test('HR follows Platform › Section access only (role or person override)', () => {
  assert.ok(!coreViewsFor({ role: 'office_manager', section_overrides: { hr: false } }).includes('hr'));
  assert.ok(coreViewsFor({ role: 'office_manager', section_overrides: { hr: true } }).includes('hr'));
  // A closed unrelated section must not take HR with it.
  assert.ok(coreViewsFor({ role: 'office_manager', section_overrides: { operations: false, finance: false } }).includes('hr'));
  // The CEO is never narrowed.
  assert.ok(coreViewsFor({ role: 'ceo', section_overrides: { hr: false } }).includes('hr'));
});

test('coreViews never reads the legacy Core per-person ACL', () => {
  for (const f of ['src/lib/core-state.ts', 'src/lib/core-access.ts']) {
    const src = read(f);
    assert.ok(!/\.acl\)?\??\.?\[/.test(src) && !/shared\.acl/.test(src), `${f}: reads core_state.acl again`);
  }
  assert.ok(/coreViews\(profile\)\)\.includes\('hr'\)/.test(read('src/app/[locale]/(app)/hr/page.tsx')), 'HR page must gate on coreViews');
});
