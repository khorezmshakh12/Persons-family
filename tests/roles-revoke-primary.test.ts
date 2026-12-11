import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Owner 2026-12-12: «head teacherlikni olib qo'yish ishlamayapti» — the
// «Lavozimlar» page had no way to take a PRIMARY position away.
const action = readFileSync(new URL('../src/lib/actions/profile-roles.ts', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../src/components/roles/roles-manager.tsx', import.meta.url), 'utf8');

test('revoking the primary position promotes the next one instead of refusing', () => {
  assert.ok(!action.includes("=== target.primary) return { error: 'primaryRole' }"), 'primary revoke is not refused outright');
  assert.ok(action.includes("if (!next) return { error: 'onlyRole' }"), 'the only position can never be removed');
  assert.ok(/update profiles set role = \$\{next\} where id = .* and role = \$\{target\.primary\}/.test(action), 'guarded on the current primary');
  assert.ok(action.includes('if (res.count === 0) return false'), 'a concurrent change bails out');
  assert.ok(action.includes('setUserClaims(') && action.includes('revokeUserSessions('), 'login claim re-stamped, sessions ended');
  // revokeUserSessions must run after the transaction, never inside it (AGENTS.md deadlock rule).
  assert.ok(action.indexOf('revokeUserSessions(parsed') > action.indexOf('if (!moved)'), 'sessions revoked after commit');
});

test('the primary chip has a remove button, behind a confirm, only when another position is held', () => {
  assert.ok(ui.includes('held.length > 1') && ui.includes("revokeRoleAction(p.id, p.primary_role)"), 'primary chip removable');
  assert.ok(ui.includes("window.confirm(t('confirmPrimary'"), 'asks before changing the primary position');
  for (const lang of ['uz', 'en', 'ru']) {
    const m = JSON.parse(readFileSync(new URL(`../messages/${lang}.json`, import.meta.url), 'utf8')).rolesPage;
    for (const k of ['confirmPrimary', 'primaryRemoved']) assert.ok(m[k]?.includes('{next}'), `${lang} rolesPage.${k}`);
    assert.ok(m.errors.onlyRole, `${lang} rolesPage.errors.onlyRole`);
  }
});
