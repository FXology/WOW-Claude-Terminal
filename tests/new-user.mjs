// As someone who has just downloaded the app: a clean install (scripts\install.ps1 into a fresh folder, with sounds),
// started on a computer set to another language, on this computer's real Claude Code; then once more with no Claude
// Code at all. Uses the UI-test build (its own settings and window), so the installed app and its settings are left
// alone, and it only opens a chat that's already awake (nothing gets woken).
//   powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1
//   node tests/new-user.mjs
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { launch, sleep, REPO, TEST_EXE } from './harness/harness.mjs';

// The game sounds never ship (they're Blizzard's): silent stand-ins, named as the app looks for them.
const SOUNDS = ['QuestLogOpen', 'PeonWhat1', 'PeonWhat3', 'CardHide', 'CardShow', 'MenuOpen', 'MenuClose', 'OptionTick', 'BackpackOpen', 'PeonYes4', 'PeonYes1', 'PeonDeath'];
function silentWav() { // 0.1 s, 8 kHz, 8-bit mono
  const data = Buffer.alloc(800, 128);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(8000, 24);
  h.writeUInt32LE(8000, 28); h.writeUInt16LE(1, 32); h.writeUInt16LE(8, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const results = [];
async function check(name, fn) {
  let bad;
  try { bad = await fn(); } catch (e) { bad = [`threw: ${e.message}`]; }
  results.push([name, bad]);
  console.log(`${bad.length ? 'FAIL' : 'PASS'}  ${name}`);
  for (const b of bad) console.log(`      - ${b}`);
}
const stopAll = () => { // a test copy left running would take the launch over (one window per app)
  try { execFileSync('powershell', ['-NoProfile', '-Command', "Get-Process wow-claude-terminal -ErrorAction SilentlyContinue | Where-Object { $_.Path -notlike '*Programs\\WOW Claude Terminal*' } | Stop-Process -Force"]); } catch { /* none */ }
};

const tmp = mkdtempSync(join(tmpdir(), 'wow-new-user-'));
const appDir = join(tmp, 'app');
const exe = join(appDir, 'wow-claude-terminal.exe');
let app;
try {
  // ---- The install, as the README says, with sounds ----
  await check('install.ps1 installs a copy that runs, and copies the sounds (only the .wav)', async () => {
    const bad = [];
    const src = join(tmp, 'my-sounds');
    mkdirSync(src);
    for (const n of SOUNDS) writeFileSync(join(src, `${n}.wav`), silentWav());
    writeFileSync(join(src, 'readme.txt'), 'not a sound');
    const out = execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(REPO, 'scripts', 'install.ps1'), '-Dir', appDir, '-Exe', TEST_EXE, '-Sounds', src], { encoding: 'utf8' });
    if (!existsSync(exe)) bad.push('no exe installed');
    if (!out.includes(`Copied ${SOUNDS.length} sounds`)) bad.push(`install said: ${out.trim()}`);
    const copied = readdirSync(join(appDir, 'sounds'));
    if (copied.length !== SOUNDS.length || copied.some((f) => !f.endsWith('.wav'))) bad.push(`sounds folder: ${copied.join(', ')}`);
    // The orc cursor, as `install.ps1 -Cursor` leaves it (a Windows cursor stands in: the real one is Blizzard's and downloaded).
    copyFileSync('C:/Windows/Cursors/aero_arrow.cur', join(appDir, 'sounds', 'orc.cur'));
    return bad;
  });

  // ---- First start: a computer in Finnish, the real Claude Code ----
  stopAll();
  app = await launch({ exe, port: 9371, fake: false, browserArgs: '--lang=fi' });
  await app.eval('localStorage.clear()'); // a first start: nothing remembered
  await app.reload();
  await sleep(1500);
  const cli = JSON.parse(execFileSync('claude', ['agents', '--json', '--all'], { encoding: 'utf8', windowsHide: true })).filter((a) => a.kind === 'background');

  await check('it talks to Claude Code: every background chat listed, a transcript reads', async () => {
    const bad = [];
    for (let i = 0; i < 30 && (await app.eval("document.getElementById('status').textContent")).startsWith('Loading'); i++) await sleep(500);
    const status = await app.eval("document.getElementById('status').textContent");
    const shown = await app.eval("document.querySelectorAll('#projects .chat').length");
    if (shown !== cli.length) bad.push(`${shown} chats shown, claude agents lists ${cli.length} (status: ${status})`);
    let read = false;
    for (const c of cli.slice(0, 8)) {
      const page = await app.eval(`window.__TAURI__.core.invoke('chat_history', { chatId: ${JSON.stringify(c.id)}, sessionId: ${JSON.stringify(c.sessionId ?? '')}, before: null }).then((p) => p.entries.length, () => 0)`);
      if (page > 0) { read = true; break; }
    }
    if (cli.length && !read) bad.push('no transcript could be read');
    return bad;
  });

  await check('a computer in another language: the app still all in English (dates, times, limits)', async () => {
    const bad = [];
    const lang = await app.eval('navigator.language');
    if (!lang.startsWith('fi')) bad.push(`the language switch didn't take (navigator.language is ${lang}): nothing proven`);
    const EN_DAY = /^(Today|Yesterday|(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)( \d{4})?)$/;
    // Only a chat that's already awake is opened: opening one attaches to it, which would wake a sleeping one.
    const awake = cli.find((c) => c.pid && c.state !== 'working');
    if (awake) {
      await app.click(`[...document.querySelectorAll('#projects .chat')].find((r) => r.dataset.id === ${JSON.stringify(awake.id)})`);
      await sleep(3500);
      const days = await app.eval("[...document.querySelectorAll('.view:not([hidden]) .day-line')].map((d) => d.textContent)");
      const times = await app.eval("[...document.querySelectorAll('.view:not([hidden]) .msg-time')].map((t) => t.firstChild?.textContent ?? '')");
      if (!days.length) bad.push('no day line in the opened chat');
      for (const d of days) if (!EN_DAY.test(d)) bad.push(`day line: ${d}`);
      for (const t of times.slice(0, 20)) if (!/^\d\d:\d\d$/.test(t)) { bad.push(`time: ${t}`); break; }
      await app.click("document.getElementById('close-view')");
      await sleep(500);
    } else console.log('      (no chat awake to open: dates in a chat not checked)');
    const when = await app.eval("[...document.querySelectorAll('#usage .usage-when')].map((w) => w.textContent)");
    for (const w of when) if (!/^(reset|(full ~|resets )((Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\d\d:\d\d)$/.test(w)) bad.push(`usage limit: ${w}`);
    return bad;
  });

  await check('sounds and the orc cursor: found where install put them, and used in the WoW look', async () => {
    const bad = [];
    await app.click("document.getElementById('settings-open')");
    await sleep(500);
    const found = await app.eval("document.querySelector('dialog.settings .folder-count')?.textContent");
    if (found !== `${SOUNDS.length} sounds`) bad.push(`settings says: ${found}`);
    await app.key('Escape');
    await sleep(300);
    if ((await app.eval('document.documentElement.dataset.skin')) !== 'wow') await app.click("document.getElementById('skin')");
    await sleep(400);
    // The orc cursor: everywhere in the WoW look, loaded; an I-beam in the message box.
    const cursor = await app.eval("getComputedStyle(document.body).cursor");
    if (!cursor.includes('orc.cur')) bad.push(`the cursor: ${cursor}`);
    const loads = await app.eval(`new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = getComputedStyle(document.body).cursor.split('"')[1] ?? ''; })`);
    if (!loads) bad.push("the cursor file doesn't load");
    const typing = await app.eval("getComputedStyle(document.querySelector('.composer-input') ?? document.querySelector('#search')).cursor");
    if (typing !== 'text') bad.push(`where you type: ${typing}`);
    // What plays (the real playback: a stand-in is silent): each play() has to start.
    await app.eval(`(() => {
      window.__played = []; window.__playErr = null;
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () { const p = play.call(this); window.__played.push(decodeURIComponent(this.src).split(/[\\\\/]/).pop()); p.catch((e) => { window.__playErr = String(e); }); return p; };
    })()`);
    await app.click("document.querySelector('#projects .project-name')"); // folding a project: the card hiding
    await sleep(1200);
    const played = await app.eval('window.__played');
    if (!played.includes('CardHide.wav')) bad.push(`played: ${JSON.stringify(played)}`);
    const err = await app.eval('window.__playErr');
    if (err) bad.push(`a sound didn't play: ${err}`);
    await app.click("document.querySelector('#projects .project-name')");
    await sleep(800);
    return bad;
  });

  await check('no errors in the page', async () => app.errors.map((e) => `page: ${e}`));
  await app.close();
  app = null;

  // ---- Someone without Claude Code ----
  stopAll();
  const path = (process.env.PATH ?? '').split(delimiter).filter((d) => d && !['claude.exe', 'claude.cmd', 'claude'].some((n) => existsSync(join(d, n)))).join(delimiter);
  app = await launch({ exe, port: 9372, fake: false, env: { PATH: path, Path: path } });
  await sleep(2500);
  await check('no Claude Code: it says so, and how to get it', async () => {
    const status = await app.eval("document.getElementById('status').textContent");
    return status.includes("Claude Code isn't installed") && status.includes('code.claude.com') ? [] : [`status: ${status}`];
  });
} finally {
  await app?.close();
  stopAll();
  await sleep(500);
  rmSync(tmp, { recursive: true, force: true });
}

const failed = results.filter(([, bad]) => bad.length).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
