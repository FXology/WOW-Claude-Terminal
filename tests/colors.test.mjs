// node tests/colors.test.mjs [path\to\ClaudeUsageWidget\Program.cs]
// The app and the Claude usage widget draw the same things the same way: project palettes, state colors, and the usage
// limits' colors, thresholds and bar shading, in both looks. Reads both sources (the widget's from the argument,
// WIDGET_SRC, or a ClaudeUsageWidget folder beside this repo); without the widget, checks this app's own side only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(join(repo, f), 'utf8');
const hexes = (text) => [...text.matchAll(/#[0-9a-fA-F]{6}\b/g)].map((m) => m[0].toLowerCase());
const one = (text, re, what) => { const m = re.exec(text); assert.ok(m, `not found: ${what}`); return m[1]; };

// ---- This app ----
const app = read('ui/app.js');
const palettes = { default: hexes(one(app, /\n\s*default: \[([^\]]+)\]/, 'PALETTES.default')), wow: hexes(one(app, /\n\s*wow: \[([^\]]+)\]/, 'PALETTES.wow')) };
const style = read('ui/style.css');
const wowCss = read('ui/skin-wow.css');
const token = (css, name) => one(css, new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`), `--${name}`).toLowerCase();
const states = { default: ['needs', 'failed', 'done', 'working'].map((n) => token(style, n)), wow: ['needs', 'failed', 'done', 'working'].map((n) => token(wowCss, n)) };
// WoW bars: each level's gradient, [top, color at 45 %, bottom].
const wowBar = (sel) => hexes(one(wowCss, new RegExp(`\\[data-skin=wow\\] ${sel} \\{[^}]*linear-gradient\\(([^)]+)\\)`), `WoW bar ${sel}`));
const bars = [wowBar('\\.usage-bar > span'), wowBar('\\.usage-row\\.mid \\.usage-bar > span'), wowBar('\\.usage-row\\.high \\.usage-bar > span')];
// The default look's bars are the state colors: done, needs, failed.
assert.match(style, /\.usage-bar > span \{[^}]*background: var\(--done\)/);
assert.match(style, /\.usage-row\.mid \.usage-bar > span \{ background: var\(--needs\)/);
assert.match(style, /\.usage-row\.high \.usage-bar > span \{ background: var\(--failed\)/);
const levels = { default: [states.default[2], states.default[0], states.default[1]], wow: bars.map((b) => b[1]) };
const usage = read('ui/usage.js');
const thresholds = one(usage, /level: (used >= \d+ \? 'high' : used >= \d+ \? 'mid' : 'low')/, 'usage levels').match(/\d+/g).map(Number).reverse(); // [60, 85]

// The WoW bar's shading is the widget's: its color x1.7 on top, x0.4 below (each channel cut to a whole number, max 255).
const shade = (hex, k) => `#${hex.slice(1).match(/../g).map((h) => Math.min(255, Math.trunc(parseInt(h, 16) * k)).toString(16).padStart(2, '0')).join('')}`;
for (const [top, mid, bottom] of bars) assert.deepEqual([top, bottom], [shade(mid, 1.7), shade(mid, 0.4)], `WoW bar shading of ${mid}`);
assert.equal(palettes.default.length, palettes.wow.length, 'both looks have a color for each place');
console.log('colors (this app): ok');

// ---- The widget ----
function widgetSource() {
  if (process.argv[2] || process.env.WIDGET_SRC) return resolve(process.argv[2] ?? process.env.WIDGET_SRC);
  try { // beside the repo this checkout belongs to (a worktree's is its main one)
    const common = execFileSync('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { encoding: 'utf8' }).trim();
    return join(dirname(dirname(common)), 'ClaudeUsageWidget', 'Program.cs');
  } catch { return ''; }
}
const src = widgetSource();
if (!src || !existsSync(src)) {
  console.log(`colors (widget): skipped, no ClaudeUsageWidget source found${src ? ` at ${src}` : ''}`);
  process.exit(0);
}
const w = readFileSync(src, 'utf8');
const list = (name) => hexes(one(w, new RegExp(`${name} = \\[([^\\]]+)\\]`), `widget ${name}`));
assert.deepEqual(list('WarcraftProjectColors'), palettes.wow, 'project colors, WoW / Warcraft look');
assert.deepEqual(list('PlainProjectColors'), palettes.default, 'project colors, default / plain look');
assert.deepEqual(list('WarcraftStates'), states.wow, 'state colors (needs, failed, done, working), WoW');
assert.deepEqual(list('PlainStates'), states.default, 'state colors, default');
assert.deepEqual(list('WarcraftLevels'), levels.wow, 'usage levels (under, from, past), WoW');
assert.deepEqual(list('PlainLevels'), levels.default, 'usage levels, default');
assert.deepEqual(one(w, /Level\(double used\) => [^\n]*\[(used < \d+ \? 0 : used < \d+ \? 1 : 2)\]/, 'widget thresholds').match(/(?<=used < )\d+/g).map(Number), thresholds, 'usage thresholds');
assert.match(w, /Shade\(c, 1\.7f\), c, Theme\.Shade\(c, 0\.4f\)|Theme\.Shade\(c, 1\.7f\), c, Theme\.Shade\(c, 0\.4f\)/, "the widget's bar shading (x1.7, the color, x0.4)");
assert.match(w, /Positions = \[0f, 0\.45f, 1f\]/, "the widget's bar shading stops (0, 45 %, 100 %)");
console.log(`colors (widget ${src}): ok`);
