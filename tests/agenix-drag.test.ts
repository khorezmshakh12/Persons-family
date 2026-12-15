import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CORNERS,
  DEFAULT_CORNER,
  isCorner,
  isDrag,
  nearestCorner,
  neighbourCorner,
} from '../src/components/agenix/agenix-corner';

test('a drop snaps to the corner of its quadrant (360px phone and 1440px desktop)', () => {
  assert.equal(nearestCorner(10, 10, 360, 640), 'tl');
  assert.equal(nearestCorner(350, 10, 360, 640), 'tr');
  assert.equal(nearestCorner(10, 630, 360, 640), 'bl');
  assert.equal(nearestCorner(350, 630, 360, 640), 'br');
  assert.equal(nearestCorner(700, 200, 1440, 900), 'tl');
  assert.equal(nearestCorner(1000, 700, 1440, 900), 'br');
  // Exactly on the middle line goes to the right/bottom (the default side).
  assert.equal(nearestCorner(180, 320, 360, 640), 'br');
  // Garbage in: the default corner, never undefined.
  assert.equal(nearestCorner(Number.NaN, Number.NaN, 360, 640), DEFAULT_CORNER);
  for (const c of CORNERS) assert.ok(isCorner(c));
  assert.ok(!isCorner('center'));
  assert.ok(!isCorner(null));
});

test('a press under 6px is a tap; 6px or more is a drag', () => {
  assert.ok(!isDrag(0, 0));
  assert.ok(!isDrag(3, 4.9));
  assert.ok(isDrag(6, 0));
  assert.ok(isDrag(-4, -5));
});

test('Alt+Arrow moves to the neighbouring corner and stops at the edge', () => {
  assert.equal(neighbourCorner('br', 'ArrowUp'), 'tr');
  assert.equal(neighbourCorner('br', 'ArrowLeft'), 'bl');
  assert.equal(neighbourCorner('tl', 'ArrowDown'), 'bl');
  assert.equal(neighbourCorner('tl', 'ArrowRight'), 'tr');
  assert.equal(neighbourCorner('tr', 'ArrowUp'), 'tr');
  assert.equal(neighbourCorner('bl', 'ArrowLeft'), 'bl');
  assert.equal(neighbourCorner('br', 'Enter'), 'br');
});

test('agenix.tsx: captured pointer drag, click suppressed after a drag, CSS corners', () => {
  const src = readFileSync('src/components/agenix/agenix.tsx', 'utf8');
  assert.match(src, /setPointerCapture\(/, 'drag uses pointer capture');
  assert.match(src, /onPointerCancel=/, 'a cancelled pointer ends the drag too');
  assert.match(src, /dragEndAt\.current = performance\.now\(\)/, 'drag end is stamped');
  assert.match(src, /performance\.now\(\) - dragEndAt\.current < CLICK_GUARD_MS\) return/, 'toggle ignores the click that ends a drag');
  assert.match(src, /requestAnimationFrame\(/, 'drag paints in rAF');
  assert.match(src, /data-corner=\{corner\}/, 'resting position comes from CSS per corner');
  assert.match(src, /useSyncExternalStore\(subscribeCorner, readCorner, serverCorner\)/, 'stored corner without hydration mismatch');
  assert.match(src, /aria-describedby=\{hintId\}/);
  assert.ok(!/window\.addEventListener\(\s*'keydown'[^)]*Arrow/.test(src), 'no global Alt+Arrow handler');
  const css = readFileSync('src/app/globals.css', 'utf8');
  for (const c of CORNERS) assert.ok(css.includes(`.agenix-dock[data-corner='${c}']`), `dock rule for ${c}`);
  assert.match(css, /\.agenix-fab \{[^}]*touch-action: none/, 'touch-action none on the button only');
  assert.match(css, /html\[data-app\] \{\s*--agenix-bottom: calc\(var\(--app-tabbar-h\)/, 'bottom corners clear the app tab bar');
});

test('the drag hint exists in every language', () => {
  for (const l of ['uz', 'en', 'ru']) {
    const m = JSON.parse(readFileSync(`messages/${l}.json`, 'utf8')) as { agenix: Record<string, unknown> };
    assert.equal(typeof m.agenix.dragHint, 'string', l);
  }
});
