// A stand-in backend for demos and UI tests. Injected into the app's page before its scripts run (CDP
// Page.addScriptToEvaluateOnNewDocument, see harness.mjs), it answers the page's calls to the Rust side with made-up
// chats and transcripts, and plays Claude's terminal for them: a prompt, the slash-command list, a permission
// question, the mode line, replies after a short "working" spell. So screenshots, videos and tests never show anyone's
// real chats, and need no Claude. Calls it doesn't fake (sounds, zoom, the app's version) go to the real backend.
// window.__fake: { data, set(data), finish(id, text), setState(id, state), log }.
(() => {
  const tauri = window.__TAURI__;
  if (!tauri?.core?.invoke || window.__fake) return;
  const real = tauri.core.invoke;

  // ---- Demo data: fictional projects and conversations ----
  let clock = Date.parse('2026-11-30T09:12:00Z');
  const at = () => new Date((clock += 41_000)).toISOString();
  let ids = 0;
  const toolId = () => `toolu_${(++ids).toString(36)}`;
  const you = (text) => ({ role: 'user', time: at(), blocks: [{ type: 'text', text }] });
  const said = (...blocks) => ({ role: 'assistant', time: at(), blocks: blocks.map((b) => (typeof b === 'string' ? { type: 'text', text: b } : b)) });
  // A tool call and its result: the call in Claude's message, the result in the next (user-side) entry.
  const tool = (name, input, result, error = false) => {
    const id = toolId();
    return [said({ type: 'tool_use', id, name, input }), { role: 'user', time: at(), blocks: [{ type: 'tool_result', id, text: result, images: [], error }] }];
  };
  const thinking = (text) => ({ type: 'thinking', text });

  function demo() {
    const P = { forge: 'C:\\Projects\\EmberForge', ledger: 'C:\\Projects\\GoldLedger', site: 'C:\\Projects\\Stormwind-Site',
      shaders: 'C:\\Projects\\MoonwellShaders', home: 'C:\\Users\\demo', notes: 'D:\\Notes\\DruidNotes' };
    const chats = [
      { id: 'a1f0c0de', name: 'Inventory drag and drop', state: 'blocked', cwd: P.forge, color: 'orange',
        question: { title: 'Bash command', command: 'cargo test -p inventory', why: 'Run the inventory tests',
          ask: 'Do you want to proceed?', options: ['Yes', "Yes, and don't ask again for cargo test commands", 'No, and tell Claude what to do differently (esc)'] } },
      { id: 'b2e1d1ce', name: 'Spell cooldown timers', state: 'working', cwd: P.forge },
      { id: 'c3d2e2bf', name: 'Save files load slowly', state: 'done', cwd: P.forge },
      { id: 'd4c3f3a0', name: 'Boss arena lighting', state: 'done', cwd: P.forge, color: 'purple' },
      { id: 'e5b4a491', name: 'Monthly report export', state: 'done', cwd: P.ledger },
      { id: 'f6a5b582', name: 'Rounding in the totals', state: 'blocked', cwd: P.ledger,
        question: { title: 'Which fix do you want?', ask: 'How should totals round?',
          options: ['Banker\'s rounding (round half to even)', 'Round half up, like the old spreadsheet', 'Keep cents exact, round only on display'] } },
      { id: '07968673', name: 'Dark mode', state: 'done', cwd: P.ledger, color: 'cyan' },
      { id: '18879764', name: 'Landing page copy', state: 'done', cwd: P.site },
      { id: '29768855', name: 'Contact form spam', state: 'working', cwd: P.site, color: 'green' },
      { id: '3a659946', name: 'Water caustics', state: 'done', cwd: P.shaders, color: 'blue' },
      { id: '4b54aa37', name: 'Shader cache warmup', state: 'done', cwd: P.shaders },
      { id: '5c43bb28', name: 'Weekend trip packing list', state: 'done', cwd: P.home },
      { id: '6d32cc19', name: 'Summarize the meeting notes', state: 'done', cwd: P.notes },
    ];
    const transcripts = {
      a1f0c0de: [
        you('Dragging an item stack onto a full slot deletes it. Fix it so the stacks swap, and add a test.'),
        said(thinking('The drop handler probably overwrites the target slot. Check `Inventory::drop_on`.'), "I'll look at how drops are handled first."),
        ...tool('Grep', { pattern: 'fn drop_on', path: 'crates/inventory/src' }, 'crates/inventory/src/slots.rs:88:    pub fn drop_on(&mut self, from: SlotId, to: SlotId) {'),
        ...tool('Read', { file_path: 'C:\\Projects\\EmberForge\\crates\\inventory\\src\\slots.rs' }, '    pub fn drop_on(&mut self, from: SlotId, to: SlotId) {\n        let moved = self.take(from);\n        self.slots[to] = moved; // the stack already there is lost\n    }'),
        said('Found it: `drop_on` writes the moved stack over whatever was in the target slot. Swapping instead:'),
        ...tool('Edit', { file_path: 'C:\\Projects\\EmberForge\\crates\\inventory\\src\\slots.rs',
          old_string: '        let moved = self.take(from);\n        self.slots[to] = moved;',
          new_string: '        let moved = self.take(from);\n        let there = std::mem::replace(&mut self.slots[to], moved);\n        self.slots[from] = there; // the stacks swap' }, 'The file was updated.'),
        ...tool('Write', { file_path: 'C:\\Projects\\EmberForge\\crates\\inventory\\tests\\swap.rs', content: '#[test]\nfn dropping_on_a_full_slot_swaps() { /* … */ }' }, 'File created.'),
        said('The fix and a test are in. To check them I need to run the inventory tests.'),
      ],
      b2e1d1ce: [
        you('The cooldown on Frost Nova sometimes resets when you zone. Track cooldowns per character, not per zone.'),
        said("Looking at where cooldowns live."),
        ...tool('Grep', { pattern: 'cooldowns', path: 'crates/spells' }, 'crates/spells/src/zone.rs:14: cooldowns: HashMap<SpellId, Instant>,'),
        said(thinking('They are stored on the zone. Move them to the character state and migrate the save format.'), 'They live on the zone, so a zone change drops them. Moving them onto the character…'),
        ...tool('Bash', { command: 'cargo build -p spells', description: 'Build the spells crate' }, '   Compiling spells v0.4.2\n    Finished dev [unoptimized] target(s) in 6.81s'),
      ],
      c3d2e2bf: [
        // Claude Code compacted this chat once: its summary, stored as a message of yours.
        { role: 'user', time: at(), blocks: [{ type: 'compact', text: 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.\n\nSummary:\n1. **Primary request:** make loading saves fast.\n2. **Found so far:** saves are 210 MB of pretty-printed JSON.' }] },
        you('Loading a save takes 9 seconds. Find out why.'),
        ...tool('Bash', { command: 'cargo run --release --bin profile-load -- saves/big.sav', description: 'Profile loading a large save' }, 'parse_json      6.92 s\nrebuild_world   1.71 s\nother           0.41 s'),
        said('Almost all of it is JSON parsing (6.9 s of 9). The save is 210 MB of pretty-printed JSON.\n\n**Fix:** saves are now written as compact binary (bincode), with a one-time converter for old saves:\n\n| | before | after |\n|---|---|---|\n| size | 210 MB | 31 MB |\n| load | 9.0 s | 0.8 s |\n\nOld saves still load; they convert on first save.'),
      ],
      d4c3f3a0: [you('Make the boss arena darker, with the lava as the main light.'), said('Done: the ambient light is down to 15 %, the lava pools carry three warm point lights with a slow flicker, and the braziers are off until phase 2.')],
      e5b4a491: [you('Add a "monthly report" export to CSV and PDF.'), said('Added **Reports → Export month…** with CSV and PDF. The PDF uses the same layout as the on-screen report; both include the category totals.')],
      f6a5b582: [
        you('Totals are off by a cent sometimes compared to the bank statement.'),
        said(thinking('Floating point plus inconsistent rounding. Ask which rounding the user wants.'), 'Amounts are stored as floats and rounded in three different places, so a cent can drift. I can fix it a few ways:'),
      ],
      '07968673': [you('Dark mode, please. Follow the system setting.'), said('Dark mode is in and follows Windows by default; **Settings → Look** can force light or dark. Charts use the same palette in both.')],
      18879764: [you('Rewrite the landing page intro: shorter, and say who it is for.'), said('New intro (52 words, was 140):\n\n> Plan your guild raids in one place. Sign-ups, roles and loot rules, shared with everyone, ready on raid night.')],
      29768855: [you('The contact form gets 200 spam messages a day. Stop it without a captcha.'), said('Adding a hidden honeypot field and a minimum fill time; checking the logs for what the bots send…'), ...tool('Bash', { command: 'grep -c "POST /contact" logs/access.log', description: 'Count contact form posts' }, '6214')],
      '3a659946': [you('Water needs caustics on the sea floor.'), said('Added projected caustics: a tiling caustics texture animated in two directions, masked by depth so it fades past 8 m. Cost: 0.2 ms on the target GPU.')],
      '4b54aa37': [you('First launch stutters while shaders compile. Warm the cache.'), said('Shaders now compile during the loading screen from a list recorded in playtests; the first-minute stutter is gone (worst frame 210 ms → 18 ms).')],
      '5c43bb28': [you('Packing list for a weekend in the mountains, two people, it might rain.'), said('**Wear:** boots, wool socks, rain jacket\n**Bag:** fleece, spare socks, hat, gloves, headlamp\n**Shared:** first aid, map, snacks, 2 L water each, power bank')],
      '6d32cc19': [you('Summarize these meeting notes in five bullets.'), said('- Release moves to the 14th\n- Two bugs block it: save corruption, login timeout\n- Art freeze is Friday\n- Playtest next Tuesday, 12 people\n- Budget review moves to January')],
    };
    for (const c of chats) c.doneAt = c.state === 'done' ? at() : '';
    return { chats, transcripts };
  }

  // Claude Code's slash commands (a sample, with its own wording) and two skills, for the suggestion list.
  const COMMANDS = [
    ['/add-dir', 'Add a new working directory'], ['/agents', 'Manage agent configurations'], ['/clear', 'Clear conversation history and free up context'],
    ['/color', 'Set the prompt bar color for this session'], ['/compact', 'Free up context by summarizing the conversation so far'],
    ['/config', 'Open settings'], ['/context', 'Show what fills the context'], ['/copy', 'Copy the last response to clipboard'],
    ['/cost', 'Show the total cost and duration of the current session'], ['/doctor', 'Diagnose and verify your installation'],
    ['/export', 'Export the current conversation to a file or clipboard'], ['/help', 'Show help and available commands'],
    ['/init', 'Initialize a new CLAUDE.md file with codebase documentation'], ['/mcp', 'Manage MCP servers'],
    ['/memory', 'Edit Claude memory files'], ['/model', 'Set the AI model for Claude Code'], ['/permissions', 'Manage allow & deny tool permission rules'],
    ['/resume', 'Resume a conversation'], ['/review', 'Review a pull request'], ['/rewind', 'Restore the code and/or conversation to a previous point'],
    ['/status', 'Show version, model, account and connectivity'], ['/usage', 'Show plan usage limits'],
    ['/simplify', 'Review the changed code for reuse and simplification'], ['/security-review', 'Complete a security review of the pending changes'],
  ];
  const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'pink'];
  const MODES = ['auto mode on', 'accept edits on', 'plan mode on', ''];

  const fake = (window.__fake = { data: demo(), log: [] });
  const terms = new Map(); // pty key → the chat's fake terminal
  const chatOf = (id) => fake.data.chats.find((c) => c.id === id);
  const transcript = (id) => (fake.data.transcripts[id] ??= []);

  // ---- The fake terminal: what Claude draws, and what it does with the keys the app sends ----
  function screen(t) {
    const c = chatOf(t.chatId);
    const w = Math.max(40, t.cols);
    const rule = '─'.repeat(w);
    const lines = [];
    const last = [...transcript(t.chatId)].reverse().find((e) => e.role === 'assistant' && e.blocks.some((b) => b.type === 'text'));
    if (last) lines.push(`● ${last.blocks.find((b) => b.type === 'text').text.split('\n')[0].slice(0, w - 4)}`, '');
    if (c?.state === 'blocked' && c.question) {
      const q = c.question;
      lines.push(rule, ` ${q.title}`, '');
      if (q.command) lines.push(`   ${q.command}`, `   ${q.why}`, '');
      lines.push(` ${q.ask}`);
      q.options.forEach((o, i) => lines.push(`${i + 1 === t.pick ? ' ❯ ' : '   '}${i + 1}. ${o}`));
      lines.push('');
    } else {
      if (c?.state === 'working') {
        const secs = Math.max(1, Math.round((Date.now() - (c.since ?? Date.now())) / 1000));
        lines.push(`✻ Befuddling… (${secs}s · ↓ ${(0.4 + secs * 0.07).toFixed(1)}k tokens · thinking with high effort)`, '  ⎿  Tip: Use /theme to change the color theme');
      }
      // Claude's task list while it works, then the mods' rows above the prompt, as the real ones draw them: the caveman
      // dial (its newer look, [ sub ] and [ add ]), someone's pomodoro, ponytail's band.
      // (As Claude Code draws it while working: under the working line after a "⎿" and a no-break space, no head, those
      // not shown counted.)
      if (c?.state === 'working') lines.push('  ⎿  ✔ Find where cooldowns live', '     ✔ Move them onto the character', '     ◼ Build the spells crate', '     ◻ Test a zone change › blocked by #3', '     … +2 tasks (open)');
      lines.push(`Caveman [ sub ] ${t.dial === null ? 'off' : `${'▰'.repeat(t.dial / 10)}${'▱'.repeat(10 - t.dial / 10)} ${t.dial}% ${t.dial >= 100 ? 'neanderthal' : t.dial > 70 ? 'caveman' : 'terse'}`} [ add ]`);
      lines.push(`Pomodoro  ⏱ 18:42 left   [ ${t.paused ? 'resume' : 'pause'} ]  [ skip ]`);
      const right = (left, rest) => left + ' '.repeat(Math.max(2, w - left.length - rest.length - 1)) + rest;
      if (!t.ponyOpen) lines.push(right(`● ${t.pony}  $1.24  last $0.31  4m 12s  12% reuse`, 'Review  Audit  Board  Details [-]'));
      else {
        lines.push(right(['off', 'lite', 'full', 'ultra'].map((l) => (l === t.pony ? `[ ${l} ]` : l)).join(' '), 'Copy Review Audit Board Compact [-]'),
          '', '─'.repeat(w - 4), '', 'cost'.padEnd(25) + 'tokens'.padEnd(25) + 'agent time',
          '$1.24'.padEnd(25) + '84.1k'.padEnd(25) + '4m 12s', 'last $0.31 · ⌀ $0.25'.padEnd(25) + '2.9k out · 5 turns'.padEnd(25) + '⌀ 50s / turn', '');
      }
      if (t.prompt.startsWith('/') && !/\s/.test(t.prompt)) {
        const q = t.prompt.slice(1).toLowerCase();
        const fits = (name) => { let i = 0; for (const ch of name.slice(1)) if (ch === q[i]) i++; return i === q.length; };
        const found = COMMANDS.filter(([n]) => n.startsWith(t.prompt)).concat(COMMANDS.filter(([n]) => !n.startsWith(t.prompt) && fits(n))).slice(0, 5);
        found.forEach(([n, d], i) => lines.push(`  ${i === 0 ? '❯ ' : '  '}${n.padEnd(28)}${d}`));
      }
      lines.push(rule, `❯\u00a0${t.prompt}`, rule);
    }
    lines.push('  Opus 5.5 · ctx 18%', MODES[t.mode] ? `  ⏵⏵ ${MODES[t.mode]} (shift+tab to cycle)` : '  ? for shortcuts');
    t.lines = lines; // where things are, for mouse clicks
    return lines;
  }
  // A mouse click at [column, row] (from 1): what's under it on the last screen, as the mods' buttons answer.
  function clickAt(t, x, y) {
    const line = t.lines?.[y - 1] ?? '';
    const on = (text) => { const i = line.indexOf(text); return i >= 0 && x - 1 >= i && x - 1 < i + text.length; };
    if (line.startsWith('Caveman')) {
      if (on('[ sub ]')) t.dial = t.dial === null || t.dial === 0 ? null : t.dial - 10;
      if (on('[ add ]')) t.dial = Math.min(100, (t.dial ?? 0) + 10);
    } else if (line.startsWith('Pomodoro')) {
      if (on('[ pause ]') || on('[ resume ]')) t.paused = !t.paused;
    } else if (on('Details')) t.ponyOpen = true;
    else if (on('Compact')) t.ponyOpen = false;
    else if (on(`● ${t.pony}`)) t.ponyOpen = true; // the level opens the four levels
    else for (const l of ['off', 'lite', 'full', 'ultra']) if (t.ponyOpen && on(l)) t.pony = l;
    fake.log.push(['click', x, y, line.slice(0, 20)]);
  }
  const draw = (t) => t.out.onmessage?.({ kind: 'data', data: `\x1b[2J\x1b[H${screen(t).join('\r\n')}` });
  const drawChat = (id) => { for (const t of terms.values()) if (t.chatId === id) draw(t); };

  // Claude works on a message for a moment, then answers it.
  function work(id, prompt) {
    const c = chatOf(id);
    if (!c) return;
    clearTimeout(c.timer);
    c.state = 'working';
    c.since = Date.now();
    drawChat(id);
    c.timer = setTimeout(() => {
      const reply = prompt.length > 70 ? `${prompt.slice(0, 67)}…` : prompt;
      transcript(id).push(
        ...tool('Read', { file_path: `${c.cwd}\\src\\main.rs` }, 'fn main() {\n    app::run();\n}'),
        said(`Done: “${reply}”.\n\n- Changed the two places that needed it\n- Added a test for it\n- Everything builds and the tests pass`),
      );
      c.state = 'done';
      c.doneAt = new Date().toISOString();
      drawChat(id);
      if (c.queued) { const next = c.queued; c.queued = ''; transcript(id).push(you(next)); work(id, next); }
    }, 2600);
  }
  function submit(t, now) {
    const c = chatOf(t.chatId);
    const text = t.prompt.trim();
    t.prompt = '';
    if (c && !text && now && c.queued) { // send now with nothing typed: the queue goes at once, the work stops
      const q = c.queued;
      c.queued = '';
      transcript(c.id).push(you(q));
      return work(c.id, q);
    }
    if (!c || !text) return draw(t);
    if (text.startsWith('/')) {
      const [cmd, ...rest] = text.split(/\s+/);
      if (cmd === '/color' && COLORS.includes(rest[0])) c.color = rest[0];
      if (cmd === '/rename' && rest.length) { c.name = rest.join(' '); fake.log.push(['rename', c.id, c.name]); }
      transcript(c.id).push({ role: 'user', time: at(), blocks: [{ type: 'text', text: `<command-name>${cmd}</command-name>\n<command-message>${cmd.slice(1)}</command-message>\n<command-args>${rest.join(' ')}</command-args>` }] });
      return draw(t);
    }
    if (c.state === 'working' && !now) { c.queued = text; return draw(t); } // queued until Claude finishes
    // Sent now while it works: Claude takes it mid-turn, and its transcript has it only as a queued_command attachment.
    transcript(c.id).push(c.state === 'working' ? { ...you(text), queued: true } : you(text));
    work(c.id, text);
  }
  function interrupt(t) {
    const c = chatOf(t.chatId);
    if (c?.state !== 'working') return;
    clearTimeout(c.timer);
    transcript(c.id).push(you('[Request interrupted by user]'));
    c.state = 'done';
    c.doneAt = new Date().toISOString();
    drawChat(c.id);
  }
  function answer(t) {
    const c = chatOf(t.chatId);
    const picked = c.question.options[t.pick - 1];
    c.question = null;
    if (picked.startsWith('No')) { c.state = 'done'; return drawChat(c.id); }
    work(c.id, picked.startsWith('Yes') ? 'Run the tests' : picked);
  }
  function type(t, data) {
    const c = chatOf(t.chatId);
    const asking = c?.state === 'blocked' && c.question;
    let rest = data;
    while (rest) {
      const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest); // SGR mouse: act on the press
      if (mouse) { if (mouse[4] === 'M' && mouse[1] === '0') clickAt(t, Number(mouse[2]), Number(mouse[3])); rest = rest.slice(mouse[0].length); continue; } // a left press; moves (35) don't click
      const paste = /^\x1b\[200~([\s\S]*?)\x1b\[201~/.exec(rest);
      if (paste) { t.prompt += paste[1].replace(/\r/g, '\n'); rest = rest.slice(paste[0].length); continue; }
      const seq = ['\x1b[A', '\x1b[B', '\x1b[Z', '\x18\x13', '\x1b[I', '\x1b[O'].find((s) => rest.startsWith(s)) ?? rest[0];
      rest = rest.slice(seq.length);
      if (seq === '\x1b[I' || seq === '\x1b[O') continue; // focus reports
      if (asking && (seq === '\x1b[A' || seq === '\x1b[B')) t.pick = Math.min(c.question.options.length, Math.max(1, t.pick + (seq === '\x1b[B' ? 1 : -1)));
      else if (asking && seq === '\r') answer(t);
      else if (asking && seq === '\x1b') { c.question = null; c.state = 'done'; }
      else if (seq === '\x1b[Z') t.mode = (t.mode + 1) % MODES.length;
      else if (seq === '\x18\x13' || (seq === '\x13' && t.chord)) submit(t, true); // the chord, whole or in two writes
      else if (seq === '\r') submit(t, false);
      else if (seq === '\x7f') t.prompt = t.prompt.slice(0, -1);
      else if (seq === '\x03') { if (c?.state === 'working') interrupt(t); else t.prompt = ''; }
      else if (seq === '\x1b') interrupt(t);
      else if (seq === '\x18' || seq === '\x13') { /* half a chord */ }
      else if (seq >= ' ') t.prompt += seq;
      t.chord = seq === '\x18'; // Ctrl+X starts a chord; the next key ends it
    }
    draw(t);
  }

  // ---- The calls the app makes ----
  const pageOf = (id, from = 0) => {
    const all = transcript(id);
    return { entries: all.slice(from), start: 0, end: all.length, file: `demo:${id}` };
  };
  // How full each demo chat's context is (one near full, one without a status line's numbers).
  const CONTEXT = { a1f0c0de: 34, b2e1d1ce: 86, c3d2e2bf: 12, d4c3f3a0: 58, e5b4a491: 21, f6a5b582: 47, '07968673': 9, 18879764: 15, 29768855: 63, '3a659946': 27, '4b54aa37': 40, '6d32cc19': 18 };
  const handlers = {
    list_chats: () => fake.data.chats.map((c) => ({
      id: c.id, name: c.name, state: c.state, cwd: c.cwd, sessionId: `${c.id}-session`, color: c.color ?? null,
      doneAt: c.state === 'done' ? c.doneAt ?? '' : '',
      context: CONTEXT[c.id] ?? null,
    })),
    chat_history: ({ chatId }) => {
      if (!chatOf(chatId)) throw 'No transcript for this chat on this computer.';
      return pageOf(chatId);
    },
    chat_tail: ({ chatId, from }) => pageOf(chatId, from),
    startup_chat: () => null,
    pty_open: ({ key, chatId, cols, rows, out }) => {
      const t = { key, chatId, cols, rows, out, prompt: '', pick: 1, mode: 0, dial: 70, pony: 'full', ponyOpen: false };
      terms.set(key, t);
      setTimeout(() => draw(t), 120);
    },
    pty_write: ({ key, data }) => { const t = terms.get(key); if (t) type(t, data); },
    pty_resize: ({ key, cols, rows }) => { const t = terms.get(key); if (t) { t.cols = cols; t.rows = rows; draw(t); } },
    pty_close: ({ key }) => { terms.delete(key); },
    chat_action: ({ id, action }) => {
      const c = chatOf(id);
      if (!c) throw 'No such chat';
      if (action === 'stop') { clearTimeout(c.timer); c.state = 'stopped'; c.question = null; }
      if (action === 'remove') {
        if (c.state === 'working' || c.state === 'blocked') throw 'Stop it first: it is still running.';
        fake.data.chats = fake.data.chats.filter((x) => x !== c);
      }
    },
    new_chat: ({ cwd, prompt }) => {
      const id = Math.random().toString(16).slice(2, 10);
      fake.data.chats.push({ id, name: prompt.split('\n')[0].slice(0, 60), state: 'working', cwd, doneAt: '' });
      fake.data.transcripts[id] = [you(prompt)];
      work(id, prompt);
    },
    pick_folder: () => 'C:\\Projects\\NewIdea',
    open_link: (args) => { fake.log.push(['open_link', args.target]); },
    save_image: () => 'C:\\Users\\demo\\AppData\\Local\\Temp\\pasted.png',
    // The plan's limits as the usage widget's status line saves them: 5-hour at 60 % two hours in (full before it resets),
    // weekly at 8 %. Unless a test says there are none.
    usage: () => (fake.noUsage ? null : { updated_at: Math.floor(Date.now() / 1000) - 60, rate_limits: {
      five_hour: { used_percentage: 60, resets_at: Math.floor(Date.now() / 1000) + 3 * 3600 },
      seven_day: { used_percentage: 8, resets_at: Math.floor(Date.now() / 1000) + 3 * 86400 } } }),
    // The project colors shared with the usage widget: kept in the log, not written.
    share_colors: ({ colors }) => { fake.log.push(['share_colors', Object.keys(colors).length]); },
    // A toast: kept in the log, not shown.
    'plugin:notification|notify': ({ options }) => { fake.log.push(['toast', options.title, options.body, options.extra?.chat]); },
    // The Changes tab: a demo diff (a changed file, a new one, a binary one); outside a repo for the Home project.
    git_changes: ({ cwd }) => (/\\Users\\demo$/.test(cwd) ? { repo: false, root: '', diff: '', cut: false } : {
      repo: true, root: cwd.replace(/\\/g, '/'), cut: false, diff: [
        'diff --git a/src/cooldowns.rs b/src/cooldowns.rs', 'index 3f2a1c0..9b8e7d4 100644', '--- a/src/cooldowns.rs', '+++ b/src/cooldowns.rs',
        '@@ -12,7 +12,8 @@ pub struct Cooldowns {', ' impl Cooldowns {', '-    pub fn reset_on_zone(&mut self, zone: ZoneId) {', '-        self.by_zone.remove(&zone);',
        '+    /// Cooldowns belong to the character: a zone change keeps them.', '+    pub fn on_zone_change(&mut self, _zone: ZoneId) {', '+        // nothing to drop',
        '     }', ' ', '     pub fn start(&mut self, spell: SpellId, now: Instant) {',
        'diff --git a/tests/zone_change.rs b/tests/zone_change.rs', 'new file mode 100644', '--- /dev/null', '+++ b/tests/zone_change.rs', '@@ -0,0 +1,6 @@',
        '+#[test]', '+fn frost_nova_survives_a_zone_change() {', '+    let mut c = Cooldowns::default();', '+    c.start(FROST_NOVA, t(0));', '+    c.on_zone_change(ZoneId(2));', '+    assert!(c.is_cooling(FROST_NOVA, t(5)));',
        'diff --git a/art/frost_nova.png b/art/frost_nova.png', 'new file mode 100644', '--- /dev/null', '+++ b/art/frost_nova.png', 'Binary file', '',
      ].join('\n'),
    }),
  };
  const invoke = async (cmd, args = {}, options) => {
    if (!handlers[cmd]) return real(cmd, args, options);
    fake.log.push([cmd]);
    return handlers[cmd](args);
  };
  // Tauri's invoke can't be replaced in place (read-only, frozen), but window.__TAURI__ can: a copy with this invoke in
  // its core, everything else (Channel, events, the webview…) the real thing. The app reads it when it loads, after this.
  const copy = (o) => Object.fromEntries(Object.getOwnPropertyNames(o).map((k) => [k, o[k]]));
  window.__TAURI__ = { ...copy(tauri), core: { ...copy(tauri.core), invoke } };

  // For tests and recordings: swap the data, finish or change a chat.
  fake.set = (data) => { for (const c of fake.data.chats) clearTimeout(c.timer); fake.data = data; };
  fake.finish = (id, text = 'All done.') => {
    const c = chatOf(id);
    clearTimeout(c.timer);
    transcript(id).push(said(text));
    c.state = 'done';
    c.doneAt = new Date().toISOString();
    drawChat(id);
  };
  fake.setState = (id, state) => { chatOf(id).state = state; drawChat(id); };
})();
