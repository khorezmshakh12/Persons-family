/**
 * Every literal translation namespace the code asks for must be an object in
 * every locale. 2026-12-11: `att.dept` was a string («Department») while the
 * HR, attendance and staff pages read `att.dept.top` etc. — 4 000+
 * MISSING_MESSAGE errors in a week and raw keys on screen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

test('translation namespaces resolve to objects in uz, en and ru', () => {
  const used = new Set<string>();
  for (const f of files('src')) {
    const s = readFileSync(f, 'utf8');
    for (const m of s.matchAll(/(?:useTranslations|getTranslations)\(\s*'([A-Za-z0-9_.]+)'\s*\)/g)) used.add(m[1]!);
  }
  assert.ok(used.size > 20, 'scanner finds namespaces');
  const bad: string[] = [];
  for (const loc of ['uz', 'en', 'ru']) {
    const msgs = JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8'));
    for (const ns of used) {
      const v = ns.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), msgs);
      if (!v || typeof v !== 'object') bad.push(`${loc}:${ns}`);
    }
  }
  assert.deepEqual(bad, [], 'namespaces missing or not objects');
});
