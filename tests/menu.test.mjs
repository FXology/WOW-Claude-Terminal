// node tests/menu.test.mjs
import assert from 'node:assert/strict';
import { readMenu, readMode, readSlash } from '../ui/menu.js';


assert.equal(readMode(['❯ ', '  Opus 5.5 · ctx 61%', '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 4 agents']), 'auto mode on');
assert.equal(readMode(['  ⏸ plan mode on (shift+tab to cycle)']), 'plan mode on');
assert.equal(readMode(['❯ ', '  ? for shortcuts']), '');

const permission = [
  '● Bash(rm -rf build)',
  '',
  '────────────────────────────────────────',
  ' Bash command',
  '',
  '   rm -rf build',
  '   Delete the build folder',
  '',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  '   2. Yes, and don\'t ask again for rm commands in D:\\Proj',
  '   3. No, and tell Claude what to do differently (esc)',
  '',
];
const m = readMenu(permission);
assert.equal(m.selected, 1);
assert.deepEqual(m.options.map((o) => o.n), [1, 2, 3]);
assert.equal(m.options[2].label, 'No, and tell Claude what to do differently (esc)');
assert.equal(m.options[0].detail, '');
assert.equal(m.question, 'Do you want to proceed?');

// A question with descriptions under the options, the highlight on the second one, inside a box
const question = [
  '╭──────────────────────────────╮',
  '│ Which color do you prefer?   │',
  '│                              │',
  '│   1. Red                     │',
  '│      Warm and loud           │',
  '│ ❯ 2. Blue                    │',
  '│      Calm                    │',
  '╰──────────────────────────────╯',
];
const q = readMenu(question);
assert.equal(q.selected, 2);
assert.deepEqual(q.options, [{ n: 1, label: 'Red', detail: 'Warm and loud' }, { n: 2, label: 'Blue', detail: 'Calm' }]);
assert.equal(q.question, 'Which color do you prefer?');

// A footer hint under the last option isn't its description
const withFooter = ['Pick a target', '❯ 1. Development', '     Fast, with debug info', '  2. Shipping', '', 'Enter to select · Esc to cancel'];
assert.deepEqual(readMenu(withFooter).options.map((o) => o.detail), ['Fast, with debug info', '']);

// Claude's own numbered list and the prompt are not a menu
assert.equal(readMenu(['1. We built it', '2. It passed', '', '❯ ', '']), null);
assert.equal(readMenu(['❯ 1. only one option']), null);
console.log('menu: ok');

// Claude's slash suggestions, as on its screen with "/col" typed (a skill's description wraps).
const slash = [
  '  furniture with mortise-and-tenon joints, dovetails, and veneers.',
  '  ❯ /color                                                Set the prompt bar color for this session',
  '    /dataviz                                              Chart and dashboard design guidance',
  '    /theme-factory                                        Toolkit for styling artifacts with a theme. These artifacts can be slides,    ',
  '                                                          docs, reportings, HTML landing pages, etc.  ',
  '● full  $0.93  last $0.34  3m 28s                                                     Review  Audit  Board  Details [-] ',
  '──────────────────────────────────────────',
  '❯ /col', // as on screen: a no-break space after the ❯
  '──────────────────────────────────────────',
  '  Opus 5.5 · ctx 8% · 5h 37% · 7d 41%',
];
assert.deepEqual(readSlash(slash), [
  { name: '/color', desc: 'Set the prompt bar color for this session' },
  { name: '/dataviz', desc: 'Chart and dashboard design guidance' },
  { name: '/theme-factory', desc: 'Toolkit for styling artifacts with a theme. These artifacts can be slides, docs, reportings, HTML landing pages, etc.' },
]);
assert.deepEqual(readSlash(['❯ /zzz', '  ? for shortcuts']), [], 'no suggestions');
assert.deepEqual(readSlash(['❯ hello', '    /color   not a prompt with a slash']), [], 'only while a / is typed');
console.log('slash: ok');
