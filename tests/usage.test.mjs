// node tests/usage.test.mjs
import assert from 'node:assert/strict';
import { describe, fullAt, until } from '../ui/usage.js';

const H = 3600e3;
const now = Date.parse('2026-12-04T10:00:00');
// 2 h into a 5 h window at 30 %/h (60 % used): full in 80 min, before the reset.
assert.equal(Math.round((fullAt(60, now + 3 * H, 5 * H, now) - now) / 60e3), 80);
assert.equal(fullAt(50, now + 2.5 * H, 5 * H, now), null, 'lasts to the reset');
assert.equal(fullAt(10, now + 4.9 * H, 5 * H, now), null, 'too early in the window to tell');
assert.equal(fullAt(100, now + H, 5 * H, now), null, 'already full');

const busy = describe({ used_percentage: 60, resets_at: (now + 3 * H) / 1000 }, '5-hour', 5 * H, now);
assert.deepEqual([busy.pct, busy.level, busy.warn, busy.when], ['60%', 'mid', true, 'full ~11:20']);
const calm = describe({ used_percentage: 8, resets_at: (now + 3 * 24 * H) / 1000 }, 'Weekly', 7 * 24 * H, now);
assert.deepEqual([calm.pct, calm.level, calm.warn], ['8%', 'low', false]);
assert.match(calm.when, /^resets \S+ 10:00$/, 'another day: its weekday');
const past = describe({ used_percentage: 90, resets_at: (now - 60e3) / 1000 }, '5-hour', 5 * H, now);
assert.deepEqual([past.pct, past.when, past.level], ['0%', 'reset', 'low'], 'a passed reset reads 0 % until new numbers');
assert.equal(describe(undefined, '5-hour', 5 * H, now), null);
assert.equal(describe({ used_percentage: 'x', resets_at: 1 }, '5-hour', 5 * H, now), null, 'bad data: nothing');
assert.equal(until(now + 26 * H + 5 * 60e3, now), '1d 2h');
assert.equal(until(now + 130 * 60e3, now), '2h 10m');
console.log('usage: ok');
