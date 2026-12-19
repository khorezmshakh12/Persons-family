import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test('uz locale preserves the exact verbatim "Grow or Die" principle text', () => {
  const uz = JSON.parse(read('messages/uz.json'));
  const g = uz.dashboard?.growOrDie;
  assert.ok(g && typeof g === 'object', 'dashboard.growOrDie must exist in uz.json');
  assert.equal(g.trigger, 'Grow or Die');
  assert.equal(g.title, '“Grow or Die”');
  assert.equal(g.subtitle, '“O‘sing yoki yo‘q bo‘ling!”');
  assert.equal(g.p1, 'Bu — kompaniyalarimiz faoliyatidagi asosiy tamoyil.');
  assert.equal(
    g.p2,
    'Biz shunga qat’iy ishonamiz: har qanday inson, har qanday kompaniya va har qanday tirik mavjudot yo o‘sadi, yo so‘nadi.',
  );
  assert.equal(
    g.p3,
    '“Mavjud holatni saqlab qolish” degan tushuncha esa shunchaki quruq safsatadan boshqa narsa emas.',
  );
  assert.equal(g.p4, 'Chunki o‘sishdan to‘xtash — ortga ketishning boshlanishidir.');
});

test('uz, ru, and en all share identical dashboard.growOrDie keys and keep "Grow or Die"', () => {
  const locales = ['uz', 'ru', 'en'].map((loc) => ({
    loc,
    obj: JSON.parse(read(`messages/${loc}.json`)).dashboard?.growOrDie as Record<string, string>,
  }));
  const expectedKeys = Object.keys(locales[0].obj).sort();
  for (const { loc, obj } of locales) {
    assert.deepEqual(Object.keys(obj).sort(), expectedKeys, `${loc}: keys mismatch`);
    assert.equal(obj.trigger, 'Grow or Die', `${loc}: trigger must show "Grow or Die"`);
    assert.match(obj.title, /Grow or Die/, `${loc}: title must retain "Grow or Die"`);
  }
});

test('GrowOrDiePrinciple is mounted on Dashboard and obeys Aurora & a11y guardrails', () => {
  const dashboardSrc = read('src/app/[locale]/(app)/dashboard/page.tsx');
  assert.match(dashboardSrc, /GrowOrDiePrinciple/);

  const compSrc = read('src/components/dashboard/grow-or-die-principle.tsx');
  assert.match(compSrc, /role="dialog"/);
  assert.match(compSrc, /aria-modal="true"/);
  assert.match(compSrc, /createPortal/);
  assert.match(compSrc, /useReducedMotion/);
  assert.match(compSrc, /bg-au-hero/);

  // Persons Aurora guardrails: no glassmorphism blur, no hardcoded hex colors.
  assert.doesNotMatch(compSrc, /backdrop-blur/);
  assert.doesNotMatch(compSrc, /bg-white\/10/);
  assert.doesNotMatch(compSrc, /border-white\//);
  assert.doesNotMatch(compSrc, /#[0-9a-fA-F]{3,8}\b/);
});
