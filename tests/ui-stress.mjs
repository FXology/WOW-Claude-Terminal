// UI and settings stress tests: drives a test build of the app (scripts\build-test.ps1) on the fake backend and
// checks it still works and still fits after every setting in both looks, settings kept across a reload, corrupted
// saved state, extreme data (hundreds of chats, huge / unicode / HTML names), a monster transcript, rapid toggling,
// a narrow window at 150 % zoom, and the message box's options. Prints each check; exits 1 if any failed.
//   node tests\ui-stress.mjs
import { launch, sleep } from './harness/harness.mjs';

const results = [];
let app;
const only = process.argv[2]; // node tests/ui-stress.mjs smallest: only tests with that in their name
async function test(name, fn) {
  if (only && !name.includes(only)) return;
  const errorsBefore = app.errors.length;
  try {
    const problems = (await fn()) ?? [];
    const pageErrors = app.errors.slice(errorsBefore);
    const all = [...problems, ...pageErrors.map((e) => `page error: ${e}`)];
    results.push({ name, ok: !all.length, problems: all });
  } catch (e) {
    results.push({ name, ok: false, problems: [String(e.message ?? e).split('\n')[0], ...app.errors.slice(errorsBefore)] });
  }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${name}${r.ok ? '' : `\n      - ${r.problems.slice(0, 6).join('\n      - ')}`}`);
}

// Everything that should hold whatever the settings and data: nothing sideways-scrolls or sticks out, the dialog fits,
// no markup from a name got into the page.
const fits = () => app.run(`
  const bad = [];
  const vw = innerWidth, vh = innerHeight;
  if (document.documentElement.scrollWidth > vw + 1) bad.push('the page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + vw);
  const nav = document.getElementById('projects');
  if (nav.scrollWidth > nav.clientWidth + 1) bad.push('the chat list scrolls sideways: ' + nav.scrollWidth + ' > ' + nav.clientWidth);
  const side = document.getElementById('sidebar').getBoundingClientRect();
  for (const id of ['new-chat', 'refresh', 'settings-open', 'search', 'skin', 'sound']) {
    const n = document.getElementById(id);
    if (!n || n.hidden || !n.getBoundingClientRect().width) continue;
    const r = n.getBoundingClientRect();
    if (r.right > side.right + 1 || r.left < side.left - 1) bad.push('#' + id + ' sticks out of the chats panel');
  }
  const title = document.querySelector('#sidebar .title');
  if (title.scrollWidth > title.clientWidth + 1) bad.push('the "Chats" title is cut off: ' + title.clientWidth + 'px for ' + title.scrollWidth);
  const navBox = nav.getBoundingClientRect();
  for (const row of document.querySelectorAll('#projects .chat, #projects .project-head')) {
    if (row.getBoundingClientRect().right > navBox.right + 1) { bad.push('a row sticks out: ' + row.textContent.slice(0, 40)); break; }
  }
  const bar = document.getElementById('chat-bar');
  if (!bar.hidden && bar.scrollWidth > bar.clientWidth + 1) bad.push('the chat bar overflows: ' + bar.scrollWidth + ' > ' + bar.clientWidth);
  for (const b of document.querySelectorAll('#chat-bar button')) {
    const r = b.getBoundingClientRect(), box = bar.getBoundingClientRect();
    if (!bar.hidden && r.width && (r.right > box.right + 1)) bad.push('a chat bar button is cut off: ' + b.textContent);
  }
  const scroll = document.querySelector('.view:not([hidden]) .chat-scroll');
  if (scroll && scroll.scrollWidth > scroll.clientWidth + 1) bad.push('the conversation scrolls sideways: ' + scroll.scrollWidth + ' > ' + scroll.clientWidth);
  const changes = document.querySelector('.view:not([hidden]) .changes-view:not([hidden])');
  for (const part of changes ? changes.querySelectorAll('.changes-head, .changes-list, .changed > summary') : []) {
    const r = part.getBoundingClientRect();
    if (r.right > changes.getBoundingClientRect().right + 1 || part.scrollWidth > part.clientWidth + 1) { bad.push('the Changes tab is cut off: ' + part.className); break; }
  }
  const dlg = document.querySelector('dialog.settings[open]');
  if (dlg) {
    const r = dlg.getBoundingClientRect();
    if (r.right > vw + 1 || r.bottom > vh + 1 || r.left < -1 || r.top < -1) bad.push('the settings dialog is off screen');
    for (const row of dlg.querySelectorAll('.set-row')) if (row.scrollWidth > row.clientWidth + 1) { bad.push('a settings row overflows: ' + row.textContent.slice(0, 30)); break; }
  }
  if (document.querySelector('#projects img, #chat-bar img, .menu img') || window.__xss) bad.push('markup from a chat name got into the page');
  return bad;`);

const openSettings = async () => {
  if (!(await app.eval('!!document.querySelector("dialog.settings[open]")'))) {
    await app.click('document.getElementById("settings-open")');
    await sleep(300);
  }
};
const closeSettings = async () => { await app.key('Escape'); await sleep(250); };
const setLook = async (look) => {
  if ((await app.eval('document.documentElement.dataset.skin')) !== look) { await app.click('document.getElementById("skin")'); await sleep(250); }
};

app = await launch();
try {
  // ---- Every setting, both looks, through the dialog's own buttons ----
  for (const look of ['wow', 'default']) {
    await setLook(look);
    await test(`settings: every option applies and fits (${look})`, async () => {
      const bad = [];
      await openSettings();
      const labels = await app.eval(`[...document.querySelectorAll('dialog.settings [role=radio]')].map((b) => b.getAttribute('aria-label')).filter((l) => !l.startsWith('Look'))`);
      for (const label of labels) {
        await app.click(`document.querySelector('dialog.settings [aria-label="${label}"]')`);
        await sleep(label.startsWith('Zoom') ? 400 : 120);
        if (!(await app.eval(`document.querySelector('dialog.settings [aria-label="${label}"]')?.getAttribute('aria-checked') === 'true'`))) bad.push(`${label}: not shown as chosen`);
        if (label.startsWith('Zoom')) {
          const want = Number(label.match(/\d+/)[0]) / 100;
          const dpr = await app.eval('devicePixelRatio');
          if (Math.abs(dpr - want) > 0.02) bad.push(`${label}: the window is at ${dpr}`);
        }
        bad.push(...(await fits()).map((p) => `${label}: ${p}`));
      }
      for (const label of ['Game sounds', 'Slash suggestions']) {
        for (let i = 0; i < 2; i++) { await app.click(`document.querySelector('dialog.settings [aria-label="${label}"]')`); await sleep(100); }
      }
      await app.click(`document.querySelector('dialog.settings [aria-label="Avatar size: M"]')`);
      await app.click(`document.querySelector('dialog.settings [aria-label="Your avatar: Troll"]')`);
      await app.click(`document.querySelector('dialog.settings [aria-label="Window: Normal"]')`);
      await sleep(600);
      await app.click(`document.querySelector('dialog.settings [aria-label="Zoom: 100%"]')`);
      await sleep(300);
      await closeSettings();
      return bad;
    });
  }

  await test('settings: kept across a restart and applied', async () => {
    await openSettings();
    for (const label of ['Zoom: 125%', 'Animations: Off', 'Enter: New line', 'Refresh every: 10 s', 'Slash suggestions']) {
      await app.click(`document.querySelector('dialog.settings [aria-label="${label}"]')`);
      await sleep(150);
    }
    await app.eval(`(() => { const v = document.querySelector('dialog.settings .volume'); v.value = 30; v.dispatchEvent(new Event('input')); v.dispatchEvent(new Event('change')); })()`);
    await closeSettings();
    await app.reload();
    const got = await app.eval(`({ s: JSON.parse(localStorage.getItem('settings')), dpr: devicePixelRatio, motion: document.documentElement.dataset.motion })`);
    const bad = [];
    const want = { zoom: 125, motion: 'off', enterKey: 'newline', poll: 10, slash: false, volume: 30 };
    for (const [k, v] of Object.entries(want)) if (got.s?.[k] !== v) bad.push(`${k} came back as ${JSON.stringify(got.s?.[k])}, not ${v}`);
    if (Math.abs(got.dpr - 1.25) > 0.02) bad.push(`zoom not applied after restart: ${got.dpr}`);
    if (got.motion !== 'off') bad.push(`animations not off after restart: ${got.motion}`);
    await openSettings();
    const shown = await app.eval(`[...document.querySelectorAll('dialog.settings [aria-checked=true]')].map((b) => b.getAttribute('aria-label'))`);
    for (const label of ['Zoom: 125%', 'Animations: Off', 'Enter: New line', 'Refresh every: 10 s']) if (!shown.includes(label)) bad.push(`the dialog doesn't show ${label}`);
    if (shown.includes('Slash suggestions')) bad.push('the dialog shows slash suggestions on');
    await closeSettings();
    await app.eval(`localStorage.removeItem('settings')`);
    await app.reload();
    return bad;
  });

  // ---- Saved state from an older version, or damaged: the app must still start ----
  const junk = {
    settings: ['{"zoom":9999,"motion":"x","poll":-1,"volume":"loud","slash":"yes","enterKey":7}', 'not json', '[]'],
    order: ['"x"', '{"projects":5,"chats":"y"}', 'null', '[1,2]'],
    collapsed: ['{"a":1}', '"x"', '5'],
    projectColors: ['[1,2]', '"x"'],
    projectIcons: ['"x"', '[null]', '{"c:\\\\projects\\\\emberforge":"no-such-icon"}'],
    seen: ['[]', '5', '"x"'],
    markedUnread: ['{"x":1}', '7'],
    sidebarWidth: ['"wide"', '99999', '-50'],
    skin: ['42', '"purple"'],
    muted: ['"yes"'],
  };
  for (const [key, values] of Object.entries(junk)) {
    await test(`saved state: damaged "${key}" doesn't break the app`, async () => {
      const bad = [];
      for (const v of values) {
        await app.eval(`localStorage.clear(); localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(v)})`);
        await app.reload();
        const ok = await app.eval(`document.querySelectorAll('#projects .chat').length`);
        if (!ok) bad.push(`with ${key}=${v}: no chats listed`);
        bad.push(...(await fits()).map((p) => `with ${key}=${v}: ${p}`));
        await app.click(`document.querySelector('#projects .project-name')`);
        await sleep(900);
      }
      return bad;
    });
  }
  await app.eval('localStorage.clear()');
  await app.reload();

  // ---- Extreme data ----
  await test('extreme data: 300 chats, 40 projects, huge / unicode / HTML names fit in both looks', async () => {
    await app.run(`
      const names = ['', 'x', 'A'.repeat(300), '🐉🔥 Dragon fire ' + '🔥'.repeat(30), '日本語のチャット名前がとても長い場合のテスト'.repeat(3),
        'مرحبا بالعالم — RTL name', '<img src=x onerror="window.__xss=1">', '<b>bold</b> & "quotes"', 'tab\\tand\\nnewline',
        '%s %d {0} \${x}', 'Zalgo ẑ̷͎a̸̙͝l̵̢͝g̷͕̓ö̶͓', 'word '.repeat(80)];
      const states = ['done', 'working', 'blocked', 'failed', 'stopped', 'running', 'weird-state'];
      const colors = [null, 'red', 'purple', 'magenta', '</style>'];
      const roots = ['C:\\\\Projects\\\\' + 'VeryLongFolderName'.repeat(12), 'D:\\\\Проекты\\\\Игра', 'C:\\\\', '\\\\\\\\server\\\\share\\\\proj', '', 'C:\\\\Users\\\\demo'];
      const chats = [];
      const transcripts = {};
      for (let i = 0; i < 300; i++) {
        const cwd = i < 60 ? roots[i % roots.length] : 'C:\\\\Projects\\\\P' + (i % 34);
        const id = (0x10000000 + i).toString(16);
        chats.push({ id, name: names[i % names.length] + (i >= names.length ? ' #' + i : ''), state: states[i % states.length], cwd, color: colors[i % colors.length], doneAt: '' });
        transcripts[id] = [{ role: 'user', time: new Date().toISOString(), blocks: [{ type: 'text', text: names[i % names.length] || 'hi' }] }];
      }
      window.__fake.set({ chats, transcripts });`);
    await app.click('document.getElementById("refresh")');
    await sleep(1200);
    const bad = [];
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await sleep(300);
      const count = await app.eval(`document.querySelectorAll('#projects .chat').length`);
      if (count !== 300) bad.push(`${look}: ${count} rows, not 300`);
      bad.push(...(await fits()).map((p) => `${look}: ${p}`));
      for (const n of ['A'.repeat(40), '<img', '🐉']) {
        await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes(${JSON.stringify(n)}))`);
        await sleep(700);
        bad.push(...(await fits()).map((p) => `${look}, ${n.slice(0, 10)} open: ${p}`));
      }
    }
    return bad;
  });

  await test('extreme data: search with odd input', async () => {
    const bad = [];
    for (const q of ['(a+)+$', '[', '\\\\', '🐉', 'zzzzzz', '   ', 'A'.repeat(500), '<img']) {
      await app.click('document.getElementById("search")');
      await app.key('Ctrl+A');
      await app.key('Backspace');
      await app.type(q.slice(0, 60), 5);
      await sleep(200);
      bad.push(...(await fits()).map((p) => `search "${q.slice(0, 12)}": ${p}`));
    }
    await app.key('Escape');
    await sleep(200);
    const all = await app.eval(`document.querySelectorAll('#projects .chat').length`);
    if (all !== 300) bad.push(`after Esc ${all} rows, not 300`);
    return bad;
  });

  await test('extreme data: a monster transcript (200 KB message, 60-column table, long code line)', async () => {
    await app.run(`
      const id = '10000001';
      const t = window.__fake.data.transcripts[id] = [];
      const at = () => new Date().toISOString();
      for (let i = 0; i < 300; i++) t.push({ role: i % 2 ? 'assistant' : 'user', time: at(), blocks: [{ type: 'text', text: 'Message ' + i + ' ' + 'lorem ipsum '.repeat(i % 20) }] });
      t.push({ role: 'assistant', time: at(), blocks: [{ type: 'text', text: 'big '.repeat(50000) }] });
      t.push({ role: 'assistant', time: at(), blocks: [{ type: 'text', text: '| ' + Array.from({ length: 60 }, (_, i) => 'col' + i).join(' | ') + ' |\\n|' + '---|'.repeat(60) + '\\n| ' + Array.from({ length: 60 }, () => 'cell').join(' | ') + ' |' }] });
      t.push({ role: 'assistant', time: at(), blocks: [{ type: 'text', text: '\`\`\`\\n' + 'x'.repeat(3000) + '\\n\`\`\`' }] });
      t.push({ role: 'assistant', time: at(), blocks: [{ type: 'tool_use', id: 'big', name: 'Bash', input: { command: 'y'.repeat(4000), description: 'z'.repeat(400) } }] });`);
    const t0 = Date.now();
    await app.click(`document.querySelector('.chat[data-id="10000001"]')`);
    await sleep(1500);
    const bad = [];
    const n = await app.eval(`document.querySelectorAll('.view:not([hidden]) .msg').length`);
    if (n < 300) bad.push(`only ${n} messages shown`);
    if (Date.now() - t0 > 6000) bad.push(`took ${Date.now() - t0} ms to open`);
    bad.push(...(await fits()));
    return bad;
  });

  // ---- Rapid toggling ----
  await app.eval('localStorage.clear()');
  await app.reload();
  await test('rapid toggling: folds, looks, settings, menus', async () => {
    const bad = [];
    const name = `document.querySelectorAll('#projects .project-name')[1]`;
    for (let i = 0; i < 13; i++) { await app.click(name); await sleep(25); }
    await sleep(1600);
    const state = await app.eval(`(() => { const s = ${name}.closest('.project'); const key = s.dataset.key;
      const stored = JSON.parse(localStorage.getItem('collapsed') ?? '[]').includes(key);
      const box = s.querySelector('.chats');
      return { folded: s.classList.contains('collapsed'), stored, list: !!box, inline: box?.getAttribute('style') ?? '', h: box?.offsetHeight ?? 0 }; })()`);
    if (state.folded !== state.stored) bad.push(`fold shown ${state.folded} but saved ${state.stored}`);
    if (state.folded === state.list) bad.push(`fold state and list disagree: ${JSON.stringify(state)}`);
    if (state.list && state.h < 20) bad.push(`open project's list is ${state.h}px tall`);
    for (let i = 0; i < 20; i++) { await app.click('document.getElementById("skin")'); await sleep(15); }
    await sleep(300);
    const look = await app.eval(`[document.documentElement.dataset.skin, JSON.parse(localStorage.getItem('skin'))]`);
    if (look[0] !== look[1]) bad.push(`look shown ${look[0]}, saved ${look[1]}`);
    for (let i = 0; i < 8; i++) { await app.key('Ctrl+,'); await sleep(60); await app.key('Escape'); await sleep(60); }
    if (await app.eval(`document.querySelectorAll('dialog.settings').length > 1`)) bad.push('more than one settings dialog');
    for (let i = 0; i < 6; i++) { await app.click(`document.querySelector('#projects .chat')`, 'right'); await sleep(40); }
    if (await app.eval(`document.querySelectorAll('.menu').length > 1`)) bad.push('more than one menu open');
    await app.key('Escape');
    bad.push(...(await fits()));
    return bad;
  });

  // ---- A small window, zoomed in ----
  for (const zoom of [100, 150]) {
    await test(`smallest window (700×420) at ${zoom}% zoom, both looks, settings open`, async () => {
      const bad = [];
      await openSettings();
      await app.click(`document.querySelector('dialog.settings [aria-label="Zoom: ${zoom}%"]')`);
      await sleep(400);
      await closeSettings();
      // A 700×420 window; the app's own zoom makes that 700/zoom CSS px (467 at 150 %).
      await app.call('Emulation.setDeviceMetricsOverride', { width: 700, height: 420, deviceScaleFactor: 0, mobile: false });
      await sleep(400);
      for (const look of ['wow', 'default']) {
        await setLook(look);
        await app.click(`document.querySelector('#projects .chat')`);
        await sleep(700);
        bad.push(...(await fits()).map((p) => `${look}: ${p}`));
        await openSettings();
        bad.push(...(await fits()).map((p) => `${look}, settings: ${p}`));
        await closeSettings();
      }
      await app.call('Emulation.clearDeviceMetricsOverride');
      await openSettings();
      await app.click(`document.querySelector('dialog.settings [aria-label="Zoom: 100%"]')`);
      await sleep(300);
      await closeSettings();
      return bad;
    });
  }

  // ---- The message box's options ----
  await test('message box: Enter = new line, Ctrl+Enter sends; slash list off', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Save files'))`);
    await sleep(1500);
    await openSettings();
    await app.click(`document.querySelector('dialog.settings [aria-label="Enter: New line"]')`);
    await app.click(`document.querySelector('dialog.settings [aria-label="Slash suggestions"]')`);
    await sleep(150);
    await closeSettings();
    const box = `document.querySelector('.view:not([hidden]) .composer-input')`;
    await app.click(box);
    await app.type('first line');
    await app.key('Enter');
    await app.type('second line');
    await sleep(200);
    const v = await app.eval(`${box}.value`);
    if (v !== 'first line\nsecond line') bad.push(`Enter didn't make a new line: ${JSON.stringify(v)}`);
    const hint = await app.eval(`document.querySelector('.view:not([hidden]) .composer-hint').textContent`);
    if (!hint.includes('Ctrl+Enter send')) bad.push(`hint not updated: ${hint}`);
    await app.key('Ctrl+Enter');
    await sleep(2500);
    if (await app.eval(`${box}.value`)) bad.push('Ctrl+Enter did not send');
    const sent = await app.eval(`[...document.querySelectorAll('.view:not([hidden]) .msg.user')].some((m) => m.innerText.includes('second line'))`);
    if (!sent) bad.push('the message did not reach the chat');
    await app.type('/co');
    await sleep(1200);
    if (await app.eval(`!document.querySelector('.view:not([hidden]) .slash').hidden`)) bad.push('slash list shown while off');
    if (await app.eval(`window.wowPrompt()`)) bad.push(`typed into Claude's prompt while off: ${await app.eval('window.wowPrompt()')}`);
    await app.key('Ctrl+A');
    await app.key('Backspace');
    return bad;
  });

  await test('view switch: by state groups the chats right, keeps project colors, fits (both looks)', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await app.click('document.getElementById("view-state")');
      await sleep(300);
      const got = await app.eval(`[...document.querySelectorAll('#projects > .state-group')].map((s) => s.querySelector('.project-name').textContent + ':' + s.querySelectorAll('.chat').length)`);
      const want = ['Waiting for you:2', 'Working:2', 'Active:9'];
      if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${look}: groups ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      const untagged = await app.eval(`[...document.querySelectorAll('#projects .chat')].filter((r) => !r.querySelector('.chat-project') || !r.style.getPropertyValue('--project')).length`);
      if (untagged) bad.push(`${look}: ${untagged} rows without their project's tag or color`);
      bad.push(...(await fits()).map((p) => `${look}: ${p}`));
      await app.click(`document.querySelector('.state-working .project-name')`);
      await sleep(1300);
      if (!(await app.eval(`document.querySelector('.state-working').classList.contains('collapsed')`))) bad.push(`${look}: the Working group didn't fold`);
      await app.click(`document.querySelector('.state-working .project-name')`);
      await sleep(1300);
      await app.click('document.getElementById("view-project")');
      await sleep(300);
      if (await app.eval(`document.querySelectorAll('#projects > .state-group').length`)) bad.push(`${look}: still grouped by state after switching back`);
      const tagged = await app.eval(`document.querySelectorAll('#projects .chat-project, #projects .chat.by-state').length`);
      if (tagged) bad.push(`${look}: ${tagged} project tags in the project view`);
    }
    await app.click('document.getElementById("view-state")');
    await app.reload();
    if (!(await app.eval(`document.querySelectorAll('#projects > .state-group').length`))) bad.push('the state view was not remembered');
    await app.click('document.getElementById("view-project")');
    return bad;
  });

  await test('queued messages: shown grey while Claude works; Send now with an empty box sends them', async () => {
    const bad = [];
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Spell cooldown'))`);
    await sleep(1500);
    const box = `document.querySelector('.view:not([hidden]) .composer-input')`;
    await app.click(box);
    await app.type('Keep the cooldowns across logouts too');
    await app.key('Enter');
    await sleep(600);
    const grey = await app.eval(`[...document.querySelectorAll('.view:not([hidden]) .msg.pending')].map((m) => m.innerText)`);
    if (grey.length !== 1 || !grey[0].includes('Keep the cooldowns') || !grey[0].includes('Queued')) bad.push(`not shown queued: ${JSON.stringify(grey)}`);
    if (await app.eval(`[...document.querySelectorAll('.view:not([hidden]) .msg.user:not(.pending)')].some((m) => m.innerText.includes('Keep the cooldowns'))`)) bad.push('in the conversation before Claude took it');
    await app.click(`document.querySelector('.view:not([hidden]) .send-now')`);
    await sleep(500);
    const note = await app.eval(`document.querySelector('.view:not([hidden]) .msg.pending .pending-note')?.textContent`);
    if (note !== 'Sending now…') bad.push(`after Send now the note says ${JSON.stringify(note)}`);
    await sleep(3500);
    if (await app.eval(`document.querySelectorAll('.view:not([hidden]) .msg.pending').length`)) bad.push('the grey copy stayed after Claude took it');
    if (!(await app.eval(`[...document.querySelectorAll('.view:not([hidden]) .msg.user:not(.pending)')].some((m) => m.innerText.includes('Keep the cooldowns'))`))) bad.push('the queued message never reached the conversation');
    bad.push(...(await fits()));
    return bad;
  });

  await test('send now twice while Claude works: each arrives on its own (none glued, no grey copy left), with its time; days get a line', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Spell cooldown'))`);
    await sleep(1500);
    const V = `document.querySelector('.view:not([hidden])')`;
    await app.click(`${V}.querySelector('.composer-input')`);
    for (const text of ['First note mid-task', 'Second note mid-task']) {
      await app.type(text);
      await app.key('Shift+Enter');
      await sleep(300);
    }
    await sleep(4500);
    const mine = await app.eval(`[...${V}.querySelectorAll('.msg.user:not(.pending)')].map((m) => m.innerText.replace(/\\s+/g, ' '))`);
    for (const text of ['First note mid-task', 'Second note mid-task']) {
      const m = mine.filter((x) => x.includes(text));
      if (m.length !== 1) bad.push(`"${text}" shown ${m.length} times`);
      else if (!/\d{1,2}[:.]\d{2}\s*sent mid-task/.test(m[0])) bad.push(`"${text}" has no time / mid-task mark: ${m[0]}`);
    }
    if (mine.some((x) => /First note mid-task\s*Second/.test(x))) bad.push('the two messages were glued');
    if (await app.eval(`${V}.querySelectorAll('.msg.pending').length`)) bad.push('a grey copy stayed');
    const days = await app.eval(`[...${V}.querySelectorAll('.day-line')].map((d) => d.textContent)`);
    if (!days.length || days.some((d) => !d) || new Set(days).size !== days.length) bad.push(`day lines: ${JSON.stringify(days)}`);
    if (!(await app.eval(`[...${V}.querySelectorAll('.msg.assistant .msg-time')].length`))) bad.push("no time on Claude's messages");
    for (const look of ['wow', 'default']) { await setLook(look); await sleep(300); bad.push(...(await fits()).map((p) => `${look}: ${p}`)); }
    return bad;
  });

  await test("Claude's extras as the desktop app shows them: working line in the chat, mods' bands, status line and mode under the box; buttons work (both looks)", async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Spell cooldown'))`);
    await sleep(1800);
    const V = `document.querySelector('.view:not([hidden])')`;
    const S = `${V}.querySelector('.claude-status')`;
    const has = (sel) => app.eval(`!!${S}.querySelector(${JSON.stringify(sel)})`);
    const text = (sel) => app.eval(`${S}.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);
    // The working line: last in the conversation (before the queue), its numbers between dots, no tip anywhere.
    const wl = await app.eval(`(() => { const w = ${V}.querySelector('.messages > .working-line'); return w && !w.hidden ? [...w.children].map((c) => c.textContent).join('|') : null; })()`);
    if (!/^✻\|Befuddling…\|\d+s\|[\d.]+k tokens\|Thinking$/.test(wl ?? '')) bad.push(`working line: ${wl}`);
    if (await app.eval(`/Tip/.test(${V}.querySelector('.chat-view').textContent)`)) bad.push('a tip shows');
    if ((await app.eval(`${S}.querySelectorAll(':scope > .band:not(.st-tasks)').length`)) !== 3) bad.push(`bands: ${await app.eval(`${S}.children.length`)}`);
    // Claude's task list: one checklist on top, each task's state its own color.
    const tasks = await app.eval(`[...${S}.querySelectorAll(':scope > .st-tasks .st-task')].map((t) => t.className.split(' ')[1] + ':' + t.textContent)`);
    if (tasks.join('|') !== 'done:✓Find where cooldowns live|done:✓Move them onto the character|active:◉Build the spells crate|todo:○Test a zone changewaits on #3|st-task-more:and 2 more') bad.push(`tasks: ${JSON.stringify(tasks)}`);
    if ((await app.eval(`${S}.querySelector('.st-count')?.textContent + '|' + ${S}.querySelector('.st-count-sub')?.textContent`)) !== '2 of 6 done|1 in progress') bad.push('tasks count');
    if ((await app.eval(`${S}.firstElementChild.classList.contains('st-tasks')`)) !== true) bad.push('tasks not on top');
    if ((await text('.st-value')) !== '70% terse') bad.push(`dial: ${await text('.st-value')}`);
    if ((await app.eval(`${S}.querySelectorAll('.st-seg.on').length`)) !== 7) bad.push('dial bar not at 7 of 10');
    if (!(await text('.st-ponytail'))?.includes('$1.24')) bad.push(`ponytail: ${await text('.st-ponytail')}`);
    // The status line under the box, right; a percentage gets a ring.
    if ((await app.eval(`[...${V}.querySelectorAll('.composer-hint .st-chip')].map((c) => c.textContent).join('|')`)) !== 'Opus 5.5|ctx 18%') bad.push('status line items');
    if ((await app.eval(`${V}.querySelectorAll('.composer-hint .st-ring').length`)) !== 1) bad.push('no ring on ctx 18%');
    // The mode button: Claude's mode by the desktop app's name; a click is Shift+Tab, round to Manual.
    const mode = () => app.eval(`${V}.querySelector('.mode-btn').textContent`);
    if ((await mode()) !== 'Auto mode') bad.push(`mode: ${await mode()}`);
    if (!(await app.eval(`${V}.querySelector('.mode-btn').classList.contains('risky')`))) bad.push('auto mode not warning-coloured');
    const seen = [];
    for (let i = 0; i < 4; i++) { await app.click(`${V}.querySelector('.mode-btn')`); await sleep(700); seen.push(await mode()); }
    if (seen.join(',') !== 'Accept edits,Plan mode,Manual,Auto mode') bad.push(`mode clicks: ${seen.join(',')}`);
    const btn = (label) => `[...${S}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(label)})`;
    await app.click(btn('+'));
    await sleep(900);
    if ((await text('.st-value')) !== '80% caveman') bad.push(`after +: ${await text('.st-value')}`);
    await app.click(`${S}.querySelectorAll('.st-seg')[2]`); // 30%: five clicks on −
    await sleep(2200);
    if ((await text('.st-value')) !== '30% terse') bad.push(`after the 3rd segment: ${await text('.st-value')}`);
    await app.click(btn('Details'));
    await sleep(900);
    if (!(await has('.st-ponytail .st-card'))) bad.push('Details did not open the metrics in its band');
    if ((await text('.st-card-value')) !== '$1.24') bad.push(`metrics: ${await text('.st-card-value')}`);
    await app.click(btn('lite'));
    await sleep(900);
    if ((await text('.st-level.on')) !== 'lite') bad.push(`level after lite: ${await text('.st-level.on')}`);
    // Someone else's mod nobody special-cased: shown as its words, its button clickable.
    const generic = await app.eval(`[...${S}.querySelectorAll('.st-generic .st-word')].map((b) => b.textContent).join(' ')`);
    if (generic !== 'Pomodoro ⏱ 18:42 left [ pause ] [ skip ]') bad.push(`the unknown mod's row: ${JSON.stringify(generic)}`);
    await app.click(btn('[ pause ]'));
    await sleep(900);
    if (!(await app.eval(`!!${btn('[ resume ]')}`))) bad.push("the unknown mod's button didn't click through");
    for (const look of ['wow', 'default']) { await setLook(look); await sleep(300); bad.push(...(await fits()).map((p) => `${look}: ${p}`)); }
    await app.click(btn('Compact'));
    await sleep(900);
    if (await has('.st-card')) bad.push('Compact did not close the metrics');
    return bad;
  });

  await test("Hide extras: only the working line stays, remembered after a restart, Show brings them back", async () => {
    const bad = [];
    const V = `document.querySelector('.view:not([hidden])')`;
    const T = `${V}.querySelector('.extras-toggle')`;
    const shown = () => app.eval(`[${V}.querySelector('.working-line').hidden ? '' : 'working', ${V}.querySelectorAll('.claude-status > .band:not(.st-tasks)').length ? 'bands' : '', ${V}.querySelector('.status-line').hidden ? '' : 'line'].filter(Boolean).join(' ')`);
    const open = async () => {
      await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Spell cooldown'))`);
      await sleep(1800);
    };
    await app.eval('localStorage.clear()');
    await app.reload();
    await open();
    if ((await shown()) !== 'working bands line') bad.push(`at first: ${await shown()}`);
    if ((await app.eval(`${T}.textContent`)) !== 'Hide extras') bad.push(`toggle reads ${await app.eval(`${T}.textContent`)}`);
    await app.click(T);
    await sleep(400);
    if ((await shown()) !== 'working') bad.push(`hidden, still shows: ${await shown()}`);
    if ((await app.eval(`${T}.textContent`)) !== 'Show extras (4)') bad.push(`toggle reads ${await app.eval(`${T}.textContent`)}`);
    if ((await app.eval(`JSON.parse(localStorage.getItem('settings')).extras`)) !== false) bad.push('not saved');
    await app.reload();
    await open();
    if ((await shown()) !== 'working') bad.push(`after a restart: ${await shown()}`);
    await app.click(T);
    await sleep(400);
    if ((await shown()) !== 'working bands line') bad.push(`shown again: ${await shown()}`);
    return bad;
  });

  await test('toasts: a chat that needs you or finishes while the window is in the background; none in front or when off', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1200);
    const toasts = () => app.eval(`window.__fake.log.filter((l) => l[0] === 'toast').map((l) => l.slice(1).join('|'))`);
    const step = async (id, state) => { await app.eval(`window.__fake.setState(${JSON.stringify(id)}, ${JSON.stringify(state)})`); await sleep(4600); };
    await app.eval('document.hasFocus = () => false'); // the window in the background
    await step('29768855', 'blocked'); // Contact form spam: working → needs input
    await step('b2e1d1ce', 'done'); // Spell cooldown timers: working → done
    await step('c3d2e2bf', 'stopped'); // done → stopped: nothing to say
    const got = await toasts();
    if (got.join(' / ') !== 'Contact form spam|Stormwind-Site · needs your input|29768855 / Spell cooldown timers|EmberForge · finished|b2e1d1ce') bad.push(`in the background: ${JSON.stringify(got)}`);
    await app.eval('document.hasFocus = () => true');
    await step('29768855', 'working');
    await step('29768855', 'blocked');
    if ((await toasts()).length !== 2) bad.push('a toast with the window in front');
    await app.eval(`document.hasFocus = () => false; localStorage.setItem('settings', JSON.stringify({ toasts: false }))`);
    await app.reload();
    await sleep(1200);
    await app.eval('document.hasFocus = () => false');
    await step('29768855', 'working');
    await step('29768855', 'blocked');
    if ((await toasts()).length) bad.push('a toast with Notifications off'); // a fresh page: its log starts empty
    await app.eval('localStorage.clear()');
    return bad;
  });

  await test('Changes tab: files changed since the last commit, a click on a line mentions it; outside a repo says so (both looks)', async () => {
    const bad = [];
    await app.reload();
    await sleep(1200);
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Spell cooldown'))`);
    await sleep(1500);
    await app.click(`document.getElementById('mode-changes')`);
    await sleep(800);
    const V = `document.querySelector('.view:not([hidden]) .changes-view')`;
    const title = await app.eval(`${V}.querySelector('.changes-title').textContent`);
    if (title !== '3 files changed since the last commit+9−2') bad.push(`title: ${title}`);
    const files = await app.eval(`[...${V}.querySelectorAll('.changed')].map((f) => f.querySelector('.changed-status').textContent + ' ' + f.querySelector('.path').textContent).join(', ')`);
    if (files !== 'M src/cooldowns.rs, A tests/zone_change.rs, A art/frost_nova.png') bad.push(`files: ${files}`);
    for (const look of ['wow', 'default']) { await setLook(look); await sleep(300); bad.push(...(await fits()).map((p) => `${look}: ${p}`)); }
    await app.click(`[...${V}.querySelectorAll('.diff > .add')].find((d) => d.textContent.includes('c.start(FROST_NOVA'))`);
    await sleep(400);
    const box = await app.eval(`document.querySelector('.view:not([hidden]) .composer-input').value`);
    if (box !== 'tests/zone_change.rs:4 ') bad.push(`message box: ${JSON.stringify(box)}`);
    if ((await app.eval(`document.getElementById('mode-chat').getAttribute('aria-pressed')`)) !== 'true') bad.push('not back on the chat');
    await app.eval(`document.querySelector('.view:not([hidden]) .composer-input').value = ''`);
    await app.click(`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Weekend trip'))`);
    await sleep(1500);
    await app.click(`document.getElementById('mode-changes')`);
    await sleep(800);
    if ((await app.eval(`${V}.querySelector('.changes-title').textContent`)) !== 'Not a git repository') bad.push('Home is not a repo');
    await app.click(`document.getElementById('mode-chat')`);
    return bad;
  });

  await test('a project keeps its color when the look changes, its own or one picked in either look', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1200);
    const P = { default: ['#ff6a1a', '#3b82ff', '#2bd45b', '#e8d44d', '#ff3e8a', '#00c2b8', '#a46bff', '#c9a27a', '#ea4f3d', '#3fc7eb'],
      wow: ['#ff7c0a', '#2a8cff', '#aad372', '#fff468', '#f48cba', '#00ff98', '#b04dff', '#c69b6d', '#e8364f', '#3fc7eb'] };
    const color = (name) => app.eval(`[...document.querySelectorAll('#projects .project-name')].find((n) => n.textContent === ${JSON.stringify(name)}).closest('.project').style.getPropertyValue('--project')`);
    const slot = async (look, name) => P[look].indexOf(await color(name));
    await setLook('wow');
    const auto = await slot('wow', 'GoldLedger');
    await setLook('default');
    if (auto < 0 || (await slot('default', 'GoldLedger')) !== auto) bad.push(`GoldLedger's own color moved: slot ${auto} in WoW, ${await slot('default', 'GoldLedger')} in default`);
    // Picked in the default look (the 5th, pink), it's the WoW look's 5th too.
    await app.mouse(...(await app.at(`[...document.querySelectorAll('#projects .project-name')].find((n) => n.textContent === 'GoldLedger')`)), 'right');
    await sleep(400);
    await app.click(`document.querySelectorAll('.menu .menu-color')[4]`);
    await sleep(400);
    if ((await color('GoldLedger')) !== P.default[4]) bad.push(`picked: ${await color('GoldLedger')}`);
    await setLook('wow');
    if ((await color('GoldLedger')) !== P.wow[4]) bad.push(`picked in default, in WoW: ${await color('GoldLedger')}`);
    // An old per-look pick ("wow|<folder>", from the old pastel set) carries over, and wins over an old default one.
    const key = String.raw`c:\projects\goldledger`;
    await app.eval(`localStorage.setItem('projectColors', ${JSON.stringify(JSON.stringify({ [`wow|${key}`]: '#9395fc', [key]: '#e0a458' }))})`);
    await app.reload();
    await sleep(1200);
    if ((await color('GoldLedger')) !== P.wow[1]) bad.push(`old picks: ${await color('GoldLedger')} (want the WoW one, slot 1)`);
    await setLook('default');
    if ((await color('GoldLedger')) !== P.default[1]) bad.push(`old picks in default: ${await color('GoldLedger')}`);
    await app.eval('localStorage.clear()');
    return bad;
  });

  await test('usage limits at the bottom of the chats panel, as the widget shows them; none saved: hidden (both looks)', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1500);
    const rows = () => app.eval(`[...document.querySelectorAll('#usage:not([hidden]) .usage-row')].map((r) => [...r.children].filter((c) => !c.matches('.usage-bar')).map((c) => c.textContent).join('|') + '|' + r.className)`);
    const got = await rows();
    if (got.length !== 2) bad.push('rows: ' + JSON.stringify(got));
    else {
      if (!/^5h\|60%\|full ~((Mon|Tue|Wed|Thu|Fri|Sat|Sun) )?\d\d:\d\d\|usage-row mid$/.test(got[0])) // past midnight: its weekday bad.push('5-hour: ' + got[0]);
      if (!/^7d\|8%\|resets \S+ \d\d:\d\d\|usage-row low$/.test(got[1])) bad.push('weekly: ' + got[1]);
      if (!(await app.eval("!!document.querySelector('#usage .usage-when.warn')"))) bad.push('the forecast is not marked');
    }
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await sleep(300);
      bad.push(...(await fits()).map((p) => look + ': ' + p));
      const widths = await app.eval("[...document.querySelectorAll('#usage .usage-bar')].map((b) => Math.round(b.getBoundingClientRect().width))");
      if (new Set(widths).size !== 1) bad.push(look + ': the bars differ in length ' + widths.join(' / '));
    }
    await app.eval('window.__fake.noUsage = true');
    await app.key('F5');
    await sleep(1200);
    if ((await rows()).length) bad.push('shown with no usage saved');
    await app.eval('window.__fake.noUsage = false');
    return bad;
  });

  await test('rename a chat: right-click, its name all selected in a text box, Enter renames it in Claude Code, Esc keeps it; the open chat stays (both looks)', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1200);
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Water caustics'))"); // the chat on screen
    await sleep(1200);
    const row = (id) => "document.querySelector('#projects .chat[data-id=\"" + id + "\"]')";
    const menuItem = (label) => "[...document.querySelectorAll('.menu button')].find((b) => b.textContent === '" + label + "')";
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await sleep(300);
      await app.mouse(...(await app.at(row('c3d2e2bf'))), 'right'); // Save files load slowly
      await sleep(400);
      if (look === 'default') await sleep(4500); // the list read again while the menu is open: the menu's copy of the chat is old
      await app.click(menuItem('Rename…'));
      await sleep(300);
      const box = await app.eval("(() => { const b = document.activeElement; return b?.classList.contains('rename') ? [b.value, b.selectionStart, b.selectionEnd] : null; })()");
      if (!box) { bad.push(look + ': no text box focused'); continue; }
      if (box[1] !== 0 || box[2] !== box[0].length) bad.push(look + ': the name is not all selected ' + JSON.stringify(box));
      bad.push(...(await fits()).map((p) => look + ' (renaming): ' + p));
      if (look === 'wow') { // Esc keeps the name
        await app.key('Escape');
        await sleep(300);
        if ((await app.eval(row('c3d2e2bf') + ".querySelector('.chat-name').textContent")) !== box[0]) bad.push('Esc: the name changed');
        continue;
      }
      await app.type('Save loading, 9 s to 0.8 s');
      await app.key('Enter');
      await sleep(300);
      if ((await app.eval(row('c3d2e2bf') + ".querySelector('.chat-name').textContent")) !== 'Save loading, 9 s to 0.8 s') bad.push('not shown at once');
    }
    await sleep(3500); // Claude Code takes /rename; the list is read again
    const log = await app.eval("window.__fake.log.filter((l) => l[0] === 'rename').map((l) => l.slice(1).join('|'))");
    if (log.join(' / ') !== 'c3d2e2bf|Save loading, 9 s to 0.8 s') bad.push('renamed in Claude Code: ' + JSON.stringify(log));
    if ((await app.eval(row('c3d2e2bf') + ".querySelector('.chat-name').textContent")) !== 'Save loading, 9 s to 0.8 s') bad.push('the new name did not hold');
    if ((await app.eval("document.querySelector('#chat-bar .name').textContent")) !== 'Water caustics') bad.push('the open chat changed');
    return bad;
  });

  await test('rename the open chat on its bar: double-click its name (or the pen), all selected, Enter renames it in Claude Code and on the list, Esc keeps it (both looks)', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1200);
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Boss arena lighting'))");
    await sleep(1200);
    const id = await app.eval("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Boss arena lighting')).dataset.id");
    const focused = "(() => { const b = document.activeElement; return b?.classList.contains('rename') && b.closest('#chat-bar') ? [b.value, b.selectionStart, b.selectionEnd] : null; })()";
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await sleep(300);
      if (look === 'wow') { // the pen, then Esc keeps the name
        await app.click("document.getElementById('chat-rename')");
        await sleep(300);
        const box = await app.eval(focused);
        if (!box) { bad.push('wow: the pen gave no text box'); continue; }
        if (box[1] !== 0 || box[2] !== box[0].length) bad.push('wow: the name is not all selected ' + JSON.stringify(box));
        bad.push(...(await fits()).map((p) => 'wow (renaming): ' + p));
        await app.key('Escape');
        await sleep(300);
        if ((await app.eval("document.querySelector('#chat-bar .name')?.textContent")) !== box[0]) bad.push('Esc: the bar lost its name');
        continue;
      }
      await app.mouse(...(await app.at("document.querySelector('#chat-bar .name')")), 'left', 2); // double-click
      await sleep(300);
      if (!(await app.eval(focused))) { bad.push('default: double-click gave no text box'); continue; }
      await app.type('Boss arena, warm rim light');
      await app.key('Enter');
      await sleep(300);
      if ((await app.eval("document.querySelector('#chat-bar .name')?.textContent")) !== 'Boss arena, warm rim light') bad.push('the bar: not shown at once');
    }
    await sleep(3500); // Claude Code takes /rename; the list is read again
    const log = await app.eval("window.__fake.log.filter((l) => l[0] === 'rename').map((l) => l.slice(1).join('|'))");
    if (log.join(' / ') !== id + '|Boss arena, warm rim light') bad.push('renamed in Claude Code: ' + JSON.stringify(log));
    if ((await app.eval("document.querySelector('#projects .chat[data-id=\"" + id + "\"] .chat-name').textContent")) !== 'Boss arena, warm rim light') bad.push('the list: the new name did not hold');
    if ((await app.eval("document.querySelector('#chat-bar .name')?.textContent")) !== 'Boss arena, warm rim light') bad.push('the bar: the new name did not hold');
    return bad;
  });

  await test("context use: a quiet line under each chat (orange from 80 %), a labeled meter for the open one; none without numbers (both looks)", async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1500);
    const lines = await app.eval("[...document.querySelectorAll('#projects .chat')].map((r) => [r.dataset.id, r.querySelector('.ctx-line')?.className ?? null, r.title.includes('Context:')])");
    const by = Object.fromEntries(lines.map(([id, cls, tip]) => [id, { cls, tip }]));
    if (by['5c43bb28']?.cls !== null) bad.push('a chat without numbers has a line');
    if (by.b2e1d1ce?.cls !== 'ctx-line high') bad.push('86 % is not marked high: ' + by.b2e1d1ce?.cls);
    if (by.c3d2e2bf?.cls !== 'ctx-line') bad.push('12 % line: ' + by.c3d2e2bf?.cls);
    if (!by.c3d2e2bf?.tip) bad.push('the row tooltip does not say its context use');
    const meter = () => app.eval("(() => { const m = document.querySelector('#chat-bar .ctx-meter'); return m.hidden ? null : m.textContent + '|' + m.className; })()");
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Spell cooldown'))");
    await sleep(800);
    if ((await meter()) !== 'Context86%|ctx-meter high') bad.push('meter: ' + (await meter()));
    for (const look of ['wow', 'default']) { await setLook(look); await sleep(300); bad.push(...(await fits()).map((p) => look + ': ' + p)); }
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Weekend trip'))");
    await sleep(800);
    if ((await meter()) !== null) bad.push('a meter for a chat without numbers: ' + (await meter()));
    return bad;
  });

  await test('avatar size: the portraits beside the messages follow Settings, stay clear of the text, Off hides them', async () => {
    const bad = [];
    await setLook('wow');
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Spell cooldown'))");
    await sleep(800);
    // The portrait of your last message: its size, and whether it overlaps the message or leaves the chat.
    const portrait = () => app.eval(`(() => {
      const m = [...document.querySelectorAll('.view:not([hidden]) .msg.user')].at(-1); if (!m) return null;
      const a = getComputedStyle(m, '::after'); const r = m.getBoundingClientRect(); const box = m.closest('.messages').parentElement.getBoundingClientRect();
      const w = parseFloat(a.width) || 0; const left = r.right - parseFloat(a.right) - w;
      return { w, clear: w === 0 || left >= r.right, inside: left + w <= box.right };
    })()`);
    for (const [label, px] of [['S', 32], ['L', 56], ['XL', 72], ['Off', 0], ['M', 42]]) {
      await openSettings();
      await app.click(`document.querySelector('dialog.settings [aria-label="Avatar size: ${label}"]')`);
      await sleep(200);
      await closeSettings();
      const p = await portrait();
      if (!p) { bad.push('no message of yours to check'); break; }
      if (Math.round(p.w) !== px) bad.push(`${label}: ${p.w}px, not ${px}`);
      if (!p.clear) bad.push(`${label}: the portrait overlaps the message`);
      if (!p.inside) bad.push(`${label}: the portrait leaves the chat`);
      bad.push(...(await fits()).map((x) => `${label}: ${x}`));
    }
    // Yours: a Horde troll at first; a pick shows at once and stays after a restart.
    const mine = () => app.eval("getComputedStyle([...document.querySelectorAll('.view:not([hidden]) .msg.user')].at(-1), '::after').backgroundImage");
    if (!(await mine()).includes('avatar-troll.webp')) bad.push('yours is not the troll at first: ' + (await mine()));
    await openSettings();
    await app.click(`document.querySelector('dialog.settings [aria-label="Your avatar: Blood elf"]')`);
    await sleep(200);
    await closeSettings();
    if (!(await mine()).includes('avatar-blood-elf.webp')) bad.push('the pick does not show: ' + (await mine()));
    await app.reload();
    await sleep(1500);
    await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Spell cooldown'))");
    await sleep(800);
    if (!(await mine()).includes('avatar-blood-elf.webp')) bad.push('the pick is not kept: ' + (await mine()));
    await openSettings();
    const broken = await app.eval("Promise.all([...document.querySelectorAll('dialog.settings .portraits button')].map((b) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(null); i.onerror = () => ok(b.title); i.src = getComputedStyle(b).backgroundImage.slice(5, -2); }))).then((r) => r.filter(Boolean))");
    if (broken.length) bad.push('portraits that do not load: ' + broken.join(', '));
    await app.click(`document.querySelector('dialog.settings [aria-label="Your avatar: Troll"]')`);
    await closeSettings();
    return bad;
  });

  await test("slash list: right above the message box, floating over the bands (they don't move), both looks", async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1500);
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Spell cooldown'))");
      await sleep(1200);
      const box = (sel) => app.eval(`(() => { const r = document.querySelector('.view:not([hidden]) ${sel}')?.getBoundingClientRect(); return r && !document.querySelector('.view:not([hidden]) ${sel}').hidden ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null; })()`);
      const before = await box('.claude-status');
      await app.click("document.querySelector('.view:not([hidden]) .composer-input')");
      await app.type('/');
      await sleep(900);
      const list = await box('.slash');
      const input = await box('.composer');
      const after = await box('.claude-status');
      if (!list) { bad.push(`${look}: no slash list`); continue; }
      if (input.top - list.bottom < 0 || input.top - list.bottom > 12) bad.push(`${look}: the list ends ${Math.round(input.top - list.bottom)}px above the box`);
      if (Math.abs(list.left - input.left) > 2 || Math.abs(list.right - input.right) > 2) bad.push(`${look}: the list isn't as wide as the box`);
      if (before && after && Math.abs(before.top - after.top) > 1) bad.push(`${look}: the bands moved ${Math.round(after.top - before.top)}px`);
      const onTop = await app.eval(`(() => { const r = document.querySelector('.view:not([hidden]) .slash').getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return !!hit?.closest('.slash'); })()`);
      if (!onTop) bad.push(`${look}: something covers the list`);
      await app.key('Escape');
      await app.eval("(() => { const i = document.querySelector('.view:not([hidden]) .composer-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()");
      await sleep(300);
    }
    return bad;
  });

  await test('a compacted chat: one "Conversation compacted" line, the summary folded inside, not a message of yours (both looks)', async () => {
    const bad = [];
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Save files load'))");
      await sleep(1200);
      const r = await app.eval(`(() => {
        const v = document.querySelector('.view:not([hidden])');
        const d = v.querySelector('.compacted');
        return d && { inEvent: !!d.closest('.msg.event'), mine: [...v.querySelectorAll('.msg.user')].some((m) => m.textContent.includes('ran out of context')), open: d.open, label: d.querySelector('summary').textContent, h: d.getBoundingClientRect().height };
      })()`);
      if (!r) { bad.push(`${look}: no compacted marker`); continue; }
      if (!r.inEvent || r.mine) bad.push(`${look}: shown as a message of yours`);
      if (r.open || r.label !== 'Conversation compacted' || r.h > 40) bad.push(`${look}: not a folded one-line marker: ${JSON.stringify(r)}`);
      await app.click("document.querySelector('.view:not([hidden]) .compacted > summary')");
      await sleep(300);
      const opened = await app.eval("(() => { const d = document.querySelector('.view:not([hidden]) .compacted'); return d.open && d.querySelector('.md, .markdown, strong') !== null && d.textContent.includes('Primary request'); })()");
      if (!opened) bad.push(`${look}: opening it doesn't show the summary`);
      bad.push(...(await fits()).map((x) => `${look}: ${x}`));
      await app.click("document.querySelector('.view:not([hidden]) .compacted > summary')");
    }
    return bad;
  });

  await test("working or not, at a glance: the message box's edge sweeps while Claude works, orange when it waits, nothing when done; the state's dot pulses; the box says so (both looks)", async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1500);
    const look = () => app.eval(`(() => {
      const v = document.querySelector('.view:not([hidden])');
      const edge = getComputedStyle(v.querySelector('.composer'), '::before');
      return { edge: edge.content !== 'none' && edge.content !== 'normal', sweep: edge.animationName, color: edge.backgroundColor,
        pulse: getComputedStyle(document.querySelector('#chat-bar .pill'), '::before').animationName, text: v.querySelector('.composer-input').placeholder };
    })()`);
    for (const skin of ['wow', 'default']) {
      await setLook(skin);
      const open = async (name) => { await app.click(`[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('${name}'))`); await sleep(1000); return look(); };
      const working = await open('Spell cooldown');
      if (!working.edge || working.sweep !== 'composer-sweep') bad.push(`${skin}: working, no sweep: ${JSON.stringify(working)}`);
      if (working.pulse !== 'state-pulse') bad.push(`${skin}: working, the dot doesn't pulse`);
      if (!/working/i.test(working.text)) bad.push(`${skin}: working, the box says: ${working.text}`);
      const done = await open('Save files load');
      if (done.edge || done.pulse === 'state-pulse') bad.push(`${skin}: done, still looks busy: ${JSON.stringify(done)}`);
      if (!/your turn/i.test(done.text)) bad.push(`${skin}: done, the box says: ${done.text}`);
      const waits = await open('Inventory drag');
      if (!waits.edge || waits.sweep === 'composer-sweep') bad.push(`${skin}: waiting for you, no steady edge: ${JSON.stringify(waits)}`);
      bad.push(...(await fits()).map((x) => `${skin}: ${x}`));
    }
    return bad;
  });

  await test('floating widget: no title bar, on top, see-through around the frames, own buttons and grip; kept after a restart; Normal brings the window back as it was (both looks)', async () => {
    const bad = [];
    await app.eval('localStorage.clear()');
    await app.reload();
    await sleep(1500);
    const win = () => app.eval(`(async () => {
      const w = window.__TAURI__.window.getCurrentWindow();
      const [p, s] = [await w.outerPosition(), await w.outerSize()];
      const css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
      const shown = (id) => !document.getElementById(id).hidden && document.getElementById(id).getBoundingClientRect().width > 0;
      return { decorated: await w.isDecorated(), top: await w.isAlwaysOnTop(), x: p.x, y: p.y, w: s.width, h: s.height,
        frame: document.documentElement.dataset.frame, html: css('html', 'backgroundColor'), body: css('body', 'backgroundColor'),
        controls: shown('win-controls'), grip: shown('win-grip'), drag: document.querySelector('main').hasAttribute('data-tauri-drag-region') };
    })()`);
    const pick = async (label) => { await openSettings(); await app.click(`document.querySelector('dialog.settings [aria-label="Window: ${label}"]')`); await sleep(900); await closeSettings(); await sleep(300); };
    const normal = await win();
    if (!normal.decorated || normal.top || normal.controls || normal.drag) bad.push(`normal at first: ${JSON.stringify(normal)}`);
    for (const look of ['wow', 'default']) {
      await setLook(look);
      await pick('Floating widget');
      const w = await win();
      if (w.decorated) bad.push(`${look}: the widget has a title bar`);
      if (!w.top) bad.push(`${look}: the widget isn't on top`);
      if (!w.controls || !w.grip || !w.drag) bad.push(`${look}: buttons ${w.controls}, grip ${w.grip}, drag ${w.drag}`);
      if (w.html !== 'rgba(0, 0, 0, 0)') bad.push(`${look}: the window behind the page isn't see-through: ${w.html}`);
      if (look === 'wow' && w.body !== 'rgba(0, 0, 0, 0)') bad.push(`wow: the gaps around the frames aren't see-through: ${w.body}`);
      if (w.w >= normal.w && w.h >= normal.h) bad.push(`${look}: the widget is as big as the window (${w.w}×${w.h})`);
      // Its buttons clear of the chat bar's, and every part fits.
      await app.click("[...document.querySelectorAll('#projects .chat')].find((c) => c.textContent.includes('Spell cooldown'))");
      await sleep(800);
      const clash = await app.eval("(() => { const a = document.getElementById('win-controls').getBoundingClientRect(); return [...document.querySelectorAll('#chat-bar button:not([hidden])')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top; }).map((b) => b.textContent.trim()); })()");
      if (clash.length) bad.push(`${look}: the window's buttons cover ${clash.join(', ')}`);
      bad.push(...(await fits()).map((x) => `${look} widget: ${x}`));
      // Moved, then a restart: still the widget, where it was.
      await app.eval("window.__TAURI__.window.getCurrentWindow().setPosition(new window.__TAURI__.dpi.PhysicalPosition(120, 90))");
      await sleep(900);
      await app.reload();
      await sleep(1800);
      const again = await win();
      if (again.decorated || again.frame !== 'widget') bad.push(`${look}: after a restart: ${JSON.stringify(again)}`);
      await pick('Normal');
      const back = await win();
      if (!back.decorated || back.top || back.controls) bad.push(`${look}: back to normal: ${JSON.stringify(back)}`);
      if (Math.abs(back.w - normal.w) > 2 || Math.abs(back.h - normal.h) > 2 || Math.abs(back.x - normal.x) > 2 || Math.abs(back.y - normal.y) > 2) {
        bad.push(`${look}: the normal window didn't come back as it was: ${normal.x},${normal.y} ${normal.w}×${normal.h} → ${back.x},${back.y} ${back.w}×${back.h}`);
      }
      await pick('Floating widget');
      const where = await win();
      if (Math.abs(where.x - 120) > 2 || Math.abs(where.y - 90) > 2) bad.push(`${look}: the widget didn't open where it was left: ${where.x},${where.y}`);
      await pick('Normal');
    }
    return bad;
  });

  await test('the pickaxe mines: lifted slowly, smashed down fast, sparks at the hit that stay inside the icon (WoW)', async () => {
    const bad = [];
    await setLook('wow');
    await sleep(500);
    // Every frame of one swing (all its animations paused and stepped): where each spark is, its shadows included.
    const r = await app.eval(`(() => {
      const m = document.querySelector('#projects .need.work');
      if (!m) return { none: true };
      const anims = document.getAnimations().filter((a) => a.effect?.target === m || a.effect?.target?.parentElement === m);
      const names = [...new Set(anims.map((a) => a.animationName))];
      const box = m.getBoundingClientRect();
      const out = [], angle = [];
      let lit = 0, firstLit = null;
      const pick = m.querySelector('.pick');
      for (let t = 0; t <= 1200; t += 10) {
        anims.forEach((a) => { a.pause(); a.currentTime = t; });
        const p = new DOMMatrix(getComputedStyle(pick).transform === 'none' ? undefined : getComputedStyle(pick).transform);
        angle.push([t, Math.atan2(p.b, p.a) * 180 / Math.PI]);
        for (const pseudo of ['::before', '::after']) {
          const cs = getComputedStyle(m, pseudo);
          if (parseFloat(cs.opacity) < 0.05) continue;
          lit++;
          firstLit ??= t;
          const mt = new DOMMatrix(cs.transform === 'none' ? undefined : cs.transform);
          const size = parseFloat(cs.width), cx = parseFloat(cs.left) + size / 2, cy = parseFloat(cs.top) + size / 2;
          const dots = [[0, 0], ...[...cs.boxShadow.matchAll(/(-?[\\d.]+)px (-?[\\d.]+)px/g)].map((d) => [+d[1], +d[2]])];
          for (const [dx, dy] of dots) {
            const x = cx + mt.e + dx * mt.a, y = cy + mt.f + dy * mt.d, half = size * mt.a / 2;
            if (x - half < 0 || y - half < 0 || x + half > box.width || y + half > box.height) out.push(\`\${pseudo} at \${t} ms: \${x.toFixed(1)},\${y.toFixed(1)}\`);
          }
        }
      }
      anims.forEach((a) => a.play());
      // The top of the swing (most raised), and the hit after it (most lowered).
      const top = angle.reduce((a, b) => (b[1] < a[1] ? b : a));
      const hit = angle.filter(([t]) => t > top[0]).reduce((a, b) => (b[1] > a[1] ? b : a));
      const down = angle.filter(([t, a]) => t > top[0] && a > top[1] + 2)[0]?.[0] ?? top[0]; // when the smash starts
      return { names, out: out.slice(0, 4), lit, firstLit, top, hit, lift: top[0], smash: hit[0] - down, still: getComputedStyle(m).animationName };
    })()`);
    if (r.none) return ['no working chat with a pickaxe'];
    if (r.still !== 'none') bad.push(`the icon itself moves (${r.still}): only the pick should`);
    for (const n of ['pick-swing', 'spark-left', 'spark-right']) if (!r.names.includes(n)) bad.push(`no ${n}: ${r.names.join(', ')}`);
    if (!r.lit) bad.push('the sparks never show');
    if (r.lift < 450) bad.push(`the lift isn't slow: ${r.lift} ms up`);
    if (r.smash > 120) bad.push(`the smash isn't fast: ${r.smash} ms down`);
    if (r.firstLit === null || Math.abs(r.firstLit - r.hit[0]) > 30) bad.push(`the sparks don't fly at the hit: hit ${r.hit[0]} ms, sparks ${r.firstLit} ms`);
    bad.push(...r.out.map((o) => `a spark leaves the icon: ${o}`));
    return bad;
  });

  await test('one click: ⧉ in the chats panel\'s foot makes the floating widget, ⧉ among its own buttons brings the window back (both looks)', async () => {
    const bad = [];
    await app.eval("localStorage.clear()");
    await app.reload();
    await sleep(1800);
    const state = () => app.eval(`(async () => ({ frame: document.documentElement.dataset.frame, decorated: await window.__TAURI__.window.getCurrentWindow().isDecorated(),
      saved: JSON.parse(localStorage.getItem('settings') || '{}').frame ?? 'window', pressed: document.getElementById('frame-toggle').getAttribute('aria-pressed'),
      back: document.getElementById('win-normal').getBoundingClientRect().width > 0 }))()`);
    for (const skin of ['wow', 'default']) {
      await setLook(skin);
      await sleep(300);
      await app.click("document.getElementById('frame-toggle')");
      await sleep(1200);
      const on = await state();
      if (on.frame !== 'widget' || on.decorated || on.saved !== 'widget' || on.pressed !== 'true' || !on.back) bad.push(`${skin}: the foot's ⧉ didn't make the widget: ${JSON.stringify(on)}`);
      await app.click("document.getElementById('win-normal')");
      await sleep(1200);
      const off = await state();
      if (off.frame !== 'window' || !off.decorated || off.saved !== 'window' || off.pressed !== 'false' || off.back) bad.push(`${skin}: the widget's ⧉ didn't bring the window back: ${JSON.stringify(off)}`);
    }
    return bad;
  });

  await test('widget shadow: WoW, a soft shadow under the iron, inside the window, off in Settings; the default look a plain card, no border, no shadow', async () => {
    const bad = [];
    await app.eval("localStorage.clear(); localStorage.setItem('settings', JSON.stringify({ frame: 'widget' }))");
    await app.reload();
    await sleep(1800);
    const look = () => app.eval(`(() => {
      const skin = document.documentElement.dataset.skin;
      const card = document.querySelector(skin === 'wow' ? 'main' : 'body');
      const r = card.getBoundingClientRect(), c = document.getElementById('win-controls').getBoundingClientRect();
      const left = skin === 'wow' ? document.getElementById('sidebar').getBoundingClientRect().left : r.left;
      // WoW: the iron's own shadow (a drop-shadow on the frames' copy behind the boards); default: the card's.
      const shadow = skin === 'wow' ? getComputedStyle(document.body, '::after').filter : getComputedStyle(card).boxShadow;
      return { shadow: shadow === '' ? 'none' : shadow, border: getComputedStyle(document.body).borderTopWidth, gap: [left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round), controlsIn: c.top >= r.top && c.right <= r.right };
    })()`);
    await setLook('default');
    await sleep(300);
    const plain = await look();
    if (plain.shadow !== 'none' || plain.border !== '0px' || Math.max(...plain.gap) > 1 || !plain.controlsIn) bad.push(`default: not a plain card: ${JSON.stringify(plain)}`);
    for (const skin of ['wow']) {
      await setLook(skin);
      await sleep(300);
      const on = await look();
      if (on.shadow === 'none') bad.push(`${skin}: no shadow`);
      if (Math.min(...on.gap) < 8) bad.push(`${skin}: no room for the shadow: ${on.gap}`);
      if (!on.controlsIn) bad.push(`${skin}: the window's buttons are off the widget`);
      bad.push(...(await fits()).map((x) => `${skin} shadow: ${x}`));
      await openSettings();
      await app.click("document.querySelector('dialog.settings [aria-label=\"Widget shadow\"]')");
      await sleep(300);
      await closeSettings();
      const off = await look();
      if (off.shadow !== 'none' || Math.max(...off.gap) > 1) bad.push(`${skin}: shadow off: ${JSON.stringify(off)}`);
      await openSettings();
      await app.click("document.querySelector('dialog.settings [aria-label=\"Widget shadow\"]')");
      await sleep(300);
      await closeSettings();
    }
    return bad;
  });

  await test('widget: the arrow on the chat\'s left edge folds the chats panel away: the window keeps its size and place, the chat doesn\'t move or resize, the panel\'s part is clipped out; kept after a restart; back again (both looks)', async () => {
    const bad = [];
    await app.eval("localStorage.clear(); localStorage.setItem('settings', JSON.stringify({ frame: 'widget' })); localStorage.setItem('bounds:widget', JSON.stringify({ x: 160, y: 110, w: 1000, h: 640 }))");
    await app.reload();
    await sleep(1800);
    // The window, the chat on the screen (physical px), the panel, the arrow, the clip.
    const at = () => app.eval(`(async () => {
      const w = window.__TAURI__.window.getCurrentWindow();
      const [p, s] = [await w.outerPosition(), await w.innerSize()];
      const m = document.querySelector('main').getBoundingClientRect(), t = document.getElementById('chats-toggle').getBoundingClientRect();
      return { x: p.x, y: p.y, w: s.width, h: s.height, mainX: Math.round(p.x + m.left * devicePixelRatio), mainW: Math.round(m.width * devicePixelRatio), mainL: Math.round(m.left * devicePixelRatio),
        panel: getComputedStyle(document.getElementById('sidebar')).visibility, toggle: t.width > 0, onEdge: Math.abs(t.left - m.left) < 20 && Math.abs((t.top + t.bottom) / 2 - (m.top + m.bottom) / 2) < 30,
        label: document.getElementById('chats-toggle').getAttribute('aria-label'), clip: document.documentElement.dataset.clip ?? '' };
    })()`);
    for (const skin of ['wow', 'default']) {
      await setLook(skin);
      await sleep(500);
      const open = await at();
      if (!open.toggle || !open.onEdge) bad.push(`${skin}: no arrow in the middle of the chat's left edge: ${JSON.stringify(open)}`);
      if (open.clip) bad.push(`${skin}: clipped while open: ${open.clip}`);
      await app.click("document.getElementById('chats-toggle')");
      await sleep(700);
      const folded = await at();
      if (folded.panel !== 'hidden') bad.push(`${skin}: the chats panel still shows`);
      if (folded.x !== open.x || folded.y !== open.y || folded.w !== open.w || folded.h !== open.h) bad.push(`${skin}: the window moved or resized: ${JSON.stringify([open, folded])}`);
      if (folded.mainX !== open.mainX || folded.mainW !== open.mainW) bad.push(`${skin}: the chat moved or resized: ${open.mainX}+${open.mainW} → ${folded.mainX}+${folded.mainW}`);
      const left = Number(folded.clip.split(',')[0]);
      if (!folded.clip || left > folded.mainL || left < folded.mainL - 40) bad.push(`${skin}: the panel's part isn't clipped out at the chat's edge (${folded.mainL}): ${folded.clip}`);
      if (!folded.toggle || !/show/i.test(folded.label)) bad.push(`${skin}: no arrow to unfold it: ${JSON.stringify(folded)}`);
      bad.push(...(await fits()).map((x) => `${skin} folded: ${x}`));
      await app.reload();
      await sleep(1800);
      const again = await at();
      if (again.panel !== 'hidden' || !again.clip || again.w !== open.w || again.mainX !== open.mainX) bad.push(`${skin}: not kept after a restart: ${JSON.stringify(again)}`);
      await app.click("document.getElementById('chats-toggle')");
      await sleep(700);
      const back = await at();
      if (back.panel !== 'visible' || back.clip || back.w !== open.w || back.x !== open.x || back.mainX !== open.mainX) bad.push(`${skin}: not back as it was: ${JSON.stringify([open, back])}`);
    }
    // The normal window: no arrow, the panel always there, nothing clipped.
    await openSettings();
    await app.click("document.querySelector('dialog.settings [aria-label=\"Window: Normal\"]')");
    await sleep(900);
    await closeSettings();
    const normal = await at();
    if (normal.toggle || normal.panel !== 'visible' || normal.clip) bad.push(`normal window: ${JSON.stringify(normal)}`);
    return bad;
  });

  await test('middle-click on a chat or a project opens its folder', async () => {
    const bad = [];
    const opened = () => app.eval(`window.__fake.log.filter((l) => l[0] === 'open_link' && l[1]).map((l) => l[1])`);
    const before = (await opened()).length;
    for (const target of [`[...document.querySelectorAll('.chat')].find((c) => c.textContent.includes('Water caustics'))`, `document.querySelectorAll('#projects .project-head')[2]`]) {
      const p = await app.at(target);
      await app.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p[0], y: p[1] });
      await app.call('Input.dispatchMouseEvent', { type: 'mousePressed', x: p[0], y: p[1], button: 'middle', buttons: 4, clickCount: 1 });
      await app.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p[0], y: p[1], button: 'middle', buttons: 0, clickCount: 1 });
      await sleep(200);
    }
    const got = (await opened()).slice(before);
    if (got.length !== 2 || got[0] !== 'C:\\Projects\\MoonwellShaders') bad.push(`opened ${JSON.stringify(got)}`);
    if (await app.eval(`!!document.querySelector('dialog.settings[open], .menu')`)) bad.push('a menu opened as well');
    return bad;
  });

  await test('settings: Reset layout forgets order, folds, colors and icons', async () => {
    await app.eval(`localStorage.setItem('order', JSON.stringify({ projects: ['x'], chats: ['y'] })); localStorage.setItem('collapsed', '["x"]'); localStorage.setItem('projectIcons', '{"x":"skull"}'); localStorage.setItem('projectColors', '{"x":"#fff"}')`);
    await app.reload();
    await openSettings();
    await app.click(`document.querySelector('dialog.settings .danger')`);
    await app.click(`document.querySelector('dialog.settings .danger')`);
    await sleep(200);
    await closeSettings();
    const got = await app.eval(`['order', 'collapsed', 'projectIcons', 'projectColors'].map((k) => localStorage.getItem(k))`);
    const want = ['{"projects":[],"chats":[]}', '[]', '{}', '{}'];
    return got.map((g, i) => (g === want[i] ? null : `${['order', 'collapsed', 'projectIcons', 'projectColors'][i]} is ${g}`)).filter(Boolean);
  });
} finally {
  await app.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
