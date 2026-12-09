// node tests/menu.test.mjs
import assert from 'node:assert/strict';
import { readMenu, readMode, readSlash, readStatus } from '../ui/menu.js';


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
// The folder-trust question: options without numbers, the highlight on "No, exit", above "Enter to confirm"
const trust = [
  'Waking session fbfd0fa8…',
  '',
  '──────────────────────────────────────────',
  ' Accessing workspace:',
  '',
  ' C:\\Users\\aaida',
  '',
  ' Quick safety check: Is this a project you created or one you',
  ' trust?',
  '',
  ' Security guide',
  '',
  ' > No, exit',
  '   Yes, I trust this folder',
  '',
  ' Enter to confirm · Esc to cancel',
];
const tq = readMenu(trust);
assert.equal(tq.selected, 1);
assert.deepEqual(tq.options.map((o) => [o.n, o.label]), [[1, 'No, exit'], [2, 'Yes, I trust this folder']]);
assert.equal(tq.question, 'Accessing workspace:\nC:\\Users\\aaida\nQuick safety check: Is this a project you created or one you trust?\nSecurity guide');
// The prompt's own ❯ with text under it is no menu
assert.equal(readMenu(['────', '❯ fix the bug', '  next line', '────', '  ? for shortcuts']), null);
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

// Claude's status around the prompt, as on screen (ponytail's band compact, then opened; the caveman dial; working).
const sep = '─'.repeat(60);
const compactBand = [
  '● READY', '', '',
  '● full  $0.17  last $0.17  3s  12% reuse                       Review  Audit  Board  Details [-] ',
  '', sep, '❯ ', sep,
  '  Opus 5.5 · ctx 5% · 5h 22% · 7d 63%',
  '  ⏵⏵ auto mode on (shift+tab to cycle) · ← 8 agents',
];
const s1 = readStatus(compactBand);
assert.equal(s1.working, null);
assert.equal(s1.ponytail.level, 'full');
assert.deepEqual(s1.ponytail.levelAt, [4, 4]);
assert.deepEqual(s1.ponytail.stats, ['$0.17', 'last $0.17', '3s', '12% reuse']);
assert.deepEqual(s1.ponytail.buttons.map((b) => b.label), ['Review', 'Audit', 'Board', 'Details', 'Hide']);
const details = s1.ponytail.buttons.find((b) => b.label === 'Details');
assert.equal(compactBand[details.at[1] - 1].slice(details.at[0] - 4, details.at[0] + 3).trim(), 'Details', 'its cell is on the word');
assert.deepEqual(s1.status, ['Opus 5.5', 'ctx 5%', '5h 22%', '7d 63%']);

const opened = [
  'off lite [ full ] ultra                                    Copy Review Audit Board Compact [-]',
  '', sep, '',
  'cost                     tokens                   agent time',
  '$0.17                    51.2k                    3s',
  'last $0.17 · ⌀ $0.17     54 out · 1 turn          ⌀ 3s / turn',
  '', sep, '❯', sep, '  Opus 5.5 · ctx 5%',
];
const s2 = readStatus(opened);
assert.equal(s2.ponytail.opened, true);
assert.equal(s2.ponytail.level, 'full');
assert.deepEqual(s2.ponytail.levels.map((l) => l.label), ['off', 'lite', 'full', 'ultra']);
{ const i = opened[0].indexOf('full'), x = s2.ponytail.levels[2].at[0] - 1; assert.ok(x >= i && x < i + 4, 'the click lands inside "full"'); }
assert.deepEqual(s2.ponytail.buttons.map((b) => b.label), ['Copy', 'Review', 'Audit', 'Board', 'Compact', 'Hide']);
assert.deepEqual(s2.ponytail.metrics, [
  { label: 'cost', value: '$0.17', sub: 'last $0.17 · ⌀ $0.17' },
  { label: 'tokens', value: '51.2k', sub: '54 out · 1 turn' },
  { label: 'agent time', value: '3s', sub: '⌀ 3s / turn' },
]);

const working = [
  'Some answer text', '',
  '✱ Befuddling… (21s · ↓ 1.7k tokens · still thinking with xhigh effort)',
  '  └ Tip: Run claude --continue or claude --resume to resume a session',
  'Caveman [ − ] ▰▰▰▰▰▰▰▰▰▰ 100% neanderthal [ + ]',
  '● full  $177.64  last $0.33  13h 37m  0% reuse',
  sep, '❯ ', sep,
];
const s3 = readStatus(working);
assert.deepEqual(s3.working, { verb: 'Befuddling…', detail: '21s · ↓ 1.7k tokens · still thinking with xhigh effort' });
assert.equal(s3.tip, 'Run claude --continue or claude --resume to resume a session');
assert.deepEqual([s3.caveman.level, s3.caveman.band, s3.caveman.less[1]], [100, 'neanderthal', 5]);
assert.equal(working[4][s3.caveman.less[0] - 1], '−');
assert.equal(working[4][s3.caveman.more[0] - 1], '+');
assert.deepEqual(readStatus(['Caveman [ - ] off [ + ]', sep, '❯ ', sep]).caveman.level, null, 'the dial off');
assert.equal(readStatus(['✻ Worked for 3s · done 0:37', sep, '❯ ', sep]).working, null, 'a finished turn is not working');
assert.equal(readStatus(['no prompt here']), null);
console.log('status: ok');

// Anyone's mods: rows nobody special-cased come back as words with cells; the conversation above is left out.
const custom = [
  '● Here is my answer about the thing.', '',
  'Pomodoro  ⏱ 18:42 left   [ pause ]  [ skip ]',
  'GitHub: 3 PRs waiting    [ open ]',
  '', sep, '❯ ', sep, '  myline · branch main',
];
const s4 = readStatus(custom);
assert.equal(s4.rows.length, 2);
assert.deepEqual(s4.rows[0].map((t) => t.text), ['Pomodoro', '⏱', '18:42', 'left', '[ pause ]', '[ skip ]']);
const pause = s4.rows[0][4];
assert.equal(pause.gap, true);
assert.ok(custom[2].slice(pause.at[0] - 4, pause.at[0] + 4).includes('pause'), 'its cell is on the button');
assert.equal(pause.at[1], 3);
assert.ok(!s4.rows.flat().some((t) => t.text === 'Here'), "Claude's message is not a mod row");
assert.deepEqual(s4.status, ['myline', 'branch main']);
// The known ones aren't repeated as plain rows.
assert.equal(readStatus(working).rows.length, 0);
assert.equal(readStatus(opened).rows.length, 0);
assert.equal(readStatus(['● READY', '', '', '✻ Worked for 3s', '', sep, '❯ ', sep]).rows.length, 0, 'a finished turn is the conversation');
console.log('status rows: ok');

// The dial as it's drawn now ([ sub ] / [ add ]), and Claude's task list: one checklist, not a row per line.
const screen = [
  '● READY', '', '',
  '2/4 tasks done · 1 in progress',
  '✓ UGS setup: streams (dev imports engine_5.8, dev_binaries)',
  '✓ UGS setup: seed + verify engine in PetrolPals workspace',
  '■ UGS setup: project config (uproject, p4ignore, UGS ini, script,',
  '    paths, docs)',
  '□ UGS setup: build engine+project, test, publish first binaries zip',
  'Caveman [ sub ] ▰▰▰▰▰▰▱▱▱▱ 60% terse [ add ]',
  '', sep, '❯ ', sep,
];
const s5 = readStatus(screen);
assert.deepEqual([s5.caveman.level, s5.caveman.band], [60, 'terse']);
assert.equal(screen[9][s5.caveman.less[0] - 1], 'u', 'sub is clicked in its middle');
assert.equal(screen[9][s5.caveman.more[0] - 1], 'd', 'add too');
assert.deepEqual([s5.tasks.done, s5.tasks.total, s5.tasks.active], [2, 4, 1]);
assert.deepEqual(s5.tasks.items.map((t) => t.state), ['done', 'done', 'active', 'todo']);
assert.equal(s5.tasks.items[2].text, 'UGS setup: project config (uproject, p4ignore, UGS ini, script, paths, docs)', 'a long task goes on underneath');
assert.equal(s5.rows.length, 0, 'none of it left as plain rows');
console.log('tasks and the new dial: ok');

const sep2 = '─'.repeat(60);
const typing = readStatus([
  'Caveman [ sub ] ▰▰▰▰▰▰▰▰▱▱ 80% caveman [ add ]',
  '  /clear                Start a new session with empty context',
  '  /remember-and-clear   Save everything worth keeping from the current',
  '  /claude-api           Build and debug apps that use the Claude API',
  sep2, '❯ /clea', sep2,
]);
assert.equal(typing.caveman.level, 80);
assert.deepEqual(typing.rows.map((r) => JSON.stringify(r)), [], "Claude's slash list isn't a mod's band");
console.log("slash list on Claude's screen: ok");

// A long answer of Claude's right above the mods: its lines go on indented under its "● ", and none is a mod's row.
const answer = readStatus([
  '● Mapping is good. Some notes:', '  - Pad: LT/RT = left/right roll, L3/R3 = boost', '  - KB+M: Q/E = track', '', "  What I'd change:", '  - Pad, keep the core', '',
  'Caveman [ sub ] ▰▰▰▰▰▰▰▰▱▱ 80% caveman [ add ]',
  '● full  $0.00  13h 44m',
  '', sep, '❯ ', sep,
]);
assert.equal(answer.caveman.level, 80);
assert.equal(answer.ponytail.level, 'full');
assert.deepEqual(answer.rows.map((r) => r.map((t) => t.text).join(' ')), [], "Claude's answer isn't a mod's row");
console.log("an answer above the mods: ok");

// Claude's task list as Claude Code draws it. While it works: under the working line, no head, the first after "⎿ "
// and a no-break space, the rest indented; those not shown counted.
{
  const nb = '\u00a0';
  const s = readStatus([
    '✻ Befuddling… (2m 3s · ↓ 4.1k tokens)',
    `  ⎿ ${nb}◻ GAS pipeline sample: GA base + sample ability + notify + cue`,
    '     ◻ Test level + environment',
    '     ◼ Ability bar UI (GAS driven)',
    '     ◻ Mixamo cast anims -> retarget to Manny',
    '     … +3 tasks (1 open, 2 done)',
    '',
    'Caveman [ sub ] ▰▰▰▰▰▰▰▰▱▱ 80% caveman [ add ]',
    '● full  $0.00  0s  0% reuse                 Review  Audit  Board  Details [-]',
    sep, '❯ ', sep,
  ]);
  assert.equal(s.working.verb, 'Befuddling…');
  assert.deepEqual(s.tasks.items.map((i) => [i.state, i.text]), [
    ['todo', 'GAS pipeline sample: GA base + sample ability + notify + cue'], ['todo', 'Test level + environment'],
    ['active', 'Ability bar UI (GAS driven)'], ['todo', 'Mixamo cast anims -> retarget to Manny'],
  ]);
  assert.deepEqual([s.tasks.done, s.tasks.total, s.tasks.active, s.tasks.more], [2, 7, 1, 3]);
  assert.equal(s.rows.length, 0, 'no task is a mod row');
  assert.equal(s.caveman.level, 80);
  assert.equal(s.ponytail.level, 'full');
}
// On its own (Claude idle): its head, a blocked one, one kind left over.
{
  const s = readStatus([
    '', '  1/5 tasks done · 1 in progress',
    '  ✔ Find where cooldowns live',
    '  ◼ Move them onto the character',
    '  ◻ Test a zone change › blocked by #2',
    '  … +2 tasks (open)',
    '', sep, '❯ ', sep,
  ]);
  assert.deepEqual([s.tasks.done, s.tasks.total, s.tasks.active, s.tasks.more], [1, 5, 1, 2]);
  assert.deepEqual(s.tasks.items.at(-1), { state: 'todo', text: 'Test a zone change', blocked: '#2' });
  assert.equal(s.rows.length, 0);
}
// The older to-do list: ☐ to do, ☒ done.
{
  const s = readStatus(['✻ Herding… (esc to interrupt · ctrl+t to hide todos)', '  ⎿  ☒ Read the config', '     ☐ Write the test', '', sep, '❯ ', sep]);
  assert.deepEqual(s.tasks.items.map((i) => i.state), ['done', 'todo']);
  assert.deepEqual([s.tasks.done, s.tasks.total], [1, 2]);
}
console.log("Claude's task list, working and idle: ok");
