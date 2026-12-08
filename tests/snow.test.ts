import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSnowMode, isSnowMonth, isSnowSeason, SNOW_MODES, SNOW_SCALE } from '../src/lib/snow';

test('snow falls only in December, January and February', () => {
  const winter = [12, 1, 2];
  for (let m = 1; m <= 12; m++) assert.equal(isSnowMonth(m), winter.includes(m), `month ${m}`);
});

test('snow season follows Tashkent time, not UTC', () => {
  // 30 Nov 2026 20:00 UTC is already 1 Dec 01:00 in Tashkent.
  assert.equal(isSnowSeason(new Date('2026-11-30T20:00:00Z')), true);
  // 28 Feb 2027 20:00 UTC is already 1 Mar 01:00 in Tashkent.
  assert.equal(isSnowSeason(new Date('2027-02-28T20:00:00Z')), false);
  assert.equal(isSnowSeason(new Date('2026-07-15T06:00:00Z')), false);
});

test('every snow size has a scale, and they grow small → large', () => {
  for (const m of SNOW_MODES) if (m !== 'off') assert.ok(SNOW_SCALE[m] > 0);
  assert.ok(SNOW_SCALE.small < SNOW_SCALE.medium && SNOW_SCALE.medium < SNOW_SCALE.large);
  assert.equal(isSnowMode('medium'), true);
  assert.equal(isSnowMode('huge'), false);
  assert.equal(isSnowMode(null), false);
});
