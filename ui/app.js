// The chat list, grouped by project, and the opened chats: each drawn as a chat from its transcript, with Claude's
// own terminal view (`claude attach <id>`) one click away for typing and answering questions.
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { Unicode11Addon } from './vendor/addon-unicode11.mjs';
import { WebglAddon } from './vendor/addon-webgl.mjs';
import { chatView } from './chatview.js';
import { readMenu, readMode } from './menu.js';

const { invoke, Channel } = window.__TAURI__.core;

// Per skin: the terminal's colors and the project colors.
const TERMINAL_THEMES = {
  // Windows Terminal's default scheme (Campbell), so Claude looks as it does in PowerShell.
  default: {
    background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', selectionBackground: '#3a5a8c',
    black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00', blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
    brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5', brightBlue: '#3b78ff',
    brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
  },
  // Dark wood, parchment text, WoW's gold and item-quality colors.
  wow: {
    background: '#110c08', foreground: '#f2e6c8', cursor: '#ffd100', selectionBackground: '#5a4426',
    black: '#110c08', red: '#e8412f', green: '#3fc43f', yellow: '#ffd100', blue: '#3d9bff', magenta: '#a335ee', cyan: '#3fc7eb', white: '#dcc89e',
    brightBlack: '#7a6a52', brightRed: '#ff6a52', brightGreen: '#7cff6a', brightYellow: '#ffe066', brightBlue: '#6cb8ff',
    brightMagenta: '#c77dff', brightCyan: '#7ee8ff', brightWhite: '#ffffff',
  },
};
const PALETTES = {
  default: ['#e0a458', '#7fb5e8', '#8fd18f', '#d98fd9', '#e88383', '#7fd6cf', '#c9c97a', '#a59af0'],
  // WoW class colors, the dark ones lifted to read on wood (Warlock, Death Knight: Lc ≥ 50 on #2b1f14).
  wow: ['#c69b6d', '#f48cba', '#aad372', '#fff468', '#3fc7eb', '#9395fc', '#00ff98', '#ff7c0a', '#c77dff', '#ff7077'],
};
const ORDER = { blocked: 0, failed: 1, working: 2, running: 2, done: 3, stopped: 4 };
const LABEL = { blocked: 'needs input', failed: 'failed', working: 'working', running: 'working', done: 'done', stopped: 'stopped' };
const POLL_MS = 4000;

const $ = (id) => document.getElementById(id);
const views = new Map(); // chat id -> { box, chat, term: { key, term, fit, el, open } | null, mode: 'chat' | 'terminal' }
let chats = [];
let shownSig = '';
let current = null;
let inflight = null;
let draft = null; // { cwd, text } while a new-chat box is open
let seq = 0;
let query = ''; // the search box: words every shown chat must match
let drag = null; // { item, y, moved } while a chat or project is held to reorder

// Per-viewer conveniences only; the page works the same without them.
function stored(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; }
}
function store(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* not saved, still works */ }
}
const colors = stored('projectColors', {});
const collapsed = new Set(stored('collapsed', []));
// Unread: a chat that finished after you last looked gets a "?" (a quest to turn in). `seen`: per chat, the finish
// (doneAt) you last saw; null until the first list, which counts as all seen. `marked`: "Mark as unread".
let seen = stored('seen', null);
const marked = new Set(stored('markedUnread', []));
const unread = (c) => marked.has(c.id) || (!!c.doneAt && c.doneAt !== seen?.[c.id] && c.id !== current);
function markSeen(c) {
  marked.delete(c.id);
  if (c.doneAt) seen[c.id] = c.doneAt;
  store('seen', seen);
  store('markedUnread', [...marked]);
}
// The order you dragged chats and projects into; not yet placed by hand (-1) goes first, in the usual order.
const order = stored('order', { projects: [], chats: [] });
const rank = (list, key) => list.indexOf(key);
let skin = document.documentElement.dataset.skin === 'wow' ? 'wow' : 'default'; // set by skin.js before the first paint

const folderKey = (cwd) => cwd.toLowerCase();
// C:\Users\<name> reads as "Home", not as the user's name.
const folderName = (cwd) =>
  (/^[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]?$/i.test(cwd) ? 'Home' : cwd.split(/[\\/]/).filter(Boolean).pop()) || cwd || '(no folder)';
const chatName = (c) => c.name || c.id;
// A project's chosen color belongs to the skin it was chosen in (the default skin's keys predate skins).
const colorKey = (cwd) => (skin === 'default' ? '' : `${skin}|`) + folderKey(cwd);
const palette = () => PALETTES[skin];

function projectColor(cwd) {
  if (colors[colorKey(cwd)]) return colors[colorKey(cwd)];
  let h = 0;
  for (const ch of folderKey(cwd)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette()[h % palette().length];
}

function applySkin(next) {
  skin = next;
  store('skin', skin);
  document.documentElement.dataset.skin = skin;
  $('skin').setAttribute('aria-pressed', String(skin === 'wow'));
  for (const v of views.values()) if (v.term) v.term.term.options.theme = TERMINAL_THEMES[skin];
  render(true);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // chat names are user text: never innerHTML
  return node;
}

function say(text, error = false, full = text) {
  $('status').textContent = text;
  $('status').title = full;
  $('status').classList.toggle('error', error);
}

// One short line for the footer (what needs you, what works); the total is in its tooltip.
function summary() {
  const need = chats.filter((c) => c.state === 'blocked').length;
  const working = chats.filter((c) => c.state === 'working' || c.state === 'running').length;
  const short = [need && `${need} need you`, working && `${working} working`].filter(Boolean).join(' · ');
  return short ? [short, `${short} · ${chats.length} chats`] : [`${chats.length} chats`, `${chats.length} chats`];
}

async function load() {
  try {
    chats = await invoke('list_chats');
    if (!seen) { seen = {}; chats.forEach(markSeen); } // first run: nothing is "new"
    const open = chats.find((c) => c.id === current);
    if (open?.doneAt && seen[open.id] !== open.doneAt && !marked.has(open.id)) markSeen(open); // finished while you watched
    say(summary()[0], false, summary()[1]);
    render();
  } catch (e) {
    say(String(e), true);
  }
}

// One CLI run at a time: a slow `claude agents` must not pile up.
function refresh() {
  inflight ??= load().finally(() => { inflight = null; });
  return inflight;
}

function render(force = false) {
  if (drag?.moved) return; // mid-drag: the rows stay put; the drop redraws
  const sig = JSON.stringify([chats, current, draft?.cwd, query, [...marked], [...views].map(([id, v]) => id + v.mode + !!v.term?.open)]);
  if (!force && sig === shownSig) return;
  shownSig = sig;
  for (const [id, v] of views) {
    const c = chats.find((x) => x.id === id);
    v.chat.setState(c?.state);
    v.chat.setColor(CHAT_COLORS[c?.color] ?? '');
  }

  const groups = new Map();
  for (const c of chats.filter(matches)) {
    const key = folderKey(c.cwd);
    if (!groups.has(key)) groups.set(key, { cwd: c.cwd, chats: [] });
    groups.get(key).chats.push(c);
  }
  // A new chat in a folder with no chat yet gets its project while its first prompt is typed.
  if (draft && !groups.has(folderKey(draft.cwd))) groups.set(folderKey(draft.cwd), { cwd: draft.cwd, chats: [] });
  const sorted = [...groups].sort((a, b) => rank(order.projects, a[0]) - rank(order.projects, b[0]) || folderName(a[1].cwd).localeCompare(folderName(b[1].cwd)));
  $('projects').replaceChildren(...sorted.map(([key, g]) => project(key, g)));
  if (query && !groups.size) $('projects').append(el('div', 'no-match', `No chats match "${query}"`));
  if (current) bar(chats.find((c) => c.id === current));
}

// Every word of the search is somewhere in the chat's name, project, folder or status.
function matches(c) {
  if (!query) return true;
  const hay = `${chatName(c)} ${folderName(c.cwd)} ${c.cwd} ${LABEL[c.state] ?? c.state} ${c.color ?? ''}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

function project(key, group) {
  const section = el('section', 'project');
  section.dataset.key = key;
  section.style.setProperty('--project', projectColor(group.cwd));
  section.classList.toggle('collapsed', collapsed.has(key));

  const swatch = el('button', 'swatch');
  swatch.title = 'Change color';
  swatch.setAttribute('aria-label', `Change the color of ${folderName(group.cwd)}`);
  swatch.onclick = () => {
    colors[colorKey(group.cwd)] = palette()[(palette().indexOf(projectColor(group.cwd)) + 1) % palette().length];
    store('projectColors', colors);
    render(true);
  };
  const name = el('button', 'project-name', folderName(group.cwd));
  name.title = `${group.cwd}\nClick to fold`;
  name.onclick = () => {
    collapsed.has(key) ? collapsed.delete(key) : collapsed.add(key);
    store('collapsed', [...collapsed]);
    render(true);
  };
  const add = el('button', 'project-add', '+');
  add.title = `New chat in ${group.cwd}`;
  add.setAttribute('aria-label', add.title);
  add.onclick = () => {
    draft = { cwd: group.cwd, text: '' };
    collapsed.delete(key);
    render(true);
  };
  const head = el('div', 'project-head');
  head.append(swatch, name, el('span', 'count', String(group.chats.length)), add);
  section.append(head);

  if (draft && folderKey(draft.cwd) === key) section.append(newChatBox());
  if (!collapsed.has(key) || query) { // a search shows its matches in folded projects too
    group.chats.sort((a, b) => rank(order.chats, a.id) - rank(order.chats, b.id) || (ORDER[a.state] ?? 5) - (ORDER[b.state] ?? 5));
    section.append(...group.chats.map(chatRow));
  }
  return section;
}

// Claude Code's /color names, as light tints that read on dark backgrounds (contrast ≥ 7:1 on #16171a).
const CHAT_COLORS = {
  red: '#f87171', orange: '#fb923c', yellow: '#facc15', green: '#4ade80',
  cyan: '#22d3ee', blue: '#60a5fa', purple: '#c084fc', pink: '#f472b6',
};

function chatRow(c) {
  const row = el('button', 'chat');
  row.dataset.id = c.id;
  row.dataset.state = c.state;
  if (CHAT_COLORS[c.color]) {
    row.dataset.color = c.color;
    row.style.setProperty('--chat', CHAT_COLORS[c.color]);
  }
  row.classList.toggle('active', c.id === current);
  row.classList.toggle('open', views.has(c.id));
  row.title = `${chatName(c)}\n${LABEL[c.state] ?? c.state}\n${c.cwd}`;
  row.append(el('span', 'dot'), el('span', 'chat-name', chatName(c)));
  // Claude waits for you: a "!" at the row's end, like a quest giver's; finished and not seen yet: a "?".
  const mark = c.state === 'blocked' ? '!' : unread(c) ? '?' : '';
  if (mark) {
    const need = el('span', mark === '!' ? 'need' : 'need unread', mark);
    need.setAttribute('aria-hidden', 'true'); // the row's title says it
    row.append(need);
    if (mark === '?') row.title += '\nfinished, not read yet';
  }
  row.onclick = () => show(c);
  row.oncontextmenu = (e) => { e.preventDefault(); chatMenu(c, e.clientX, e.clientY); };
  return row;
}

// Right-click on a chat: its folder, stop it, remove it from the list (the conversation is kept either way).
function chatMenu(c, x, y) {
  document.querySelector('.menu')?.remove();
  const menu = el('div', 'menu');
  menu.setAttribute('role', 'menu');
  const outside = (e) => { if (!menu.contains(e.target)) close(); };
  const close = () => { menu.remove(); removeEventListener('pointerdown', outside, true); };
  const item = (label, action, danger) => {
    const b = el('button', danger ? 'menu-item danger' : 'menu-item', label);
    b.setAttribute('role', 'menuitem');
    b.onclick = action;
    menu.append(b);
    return b;
  };
  item('Open folder',() => { close(); invoke('open_link', { target: c.cwd, cwd: '', reveal: false }).catch((e) => say(String(e), true)); });
  // The chat's color is Claude's own (/color): set it there, so Claude's terminal and this app agree.
  const swatches = el('div', 'menu-colors');
  swatches.setAttribute('role', 'group');
  swatches.setAttribute('aria-label', 'Chat color');
  for (const [name, hex] of Object.entries(CHAT_COLORS)) {
    const s = el('button', name === c.color ? 'menu-color current' : 'menu-color');
    s.style.setProperty('--chat', hex);
    s.title = s.ariaLabel = `Color: ${name}`;
    s.onclick = () => { close(); setChatColor(c, name).catch((e) => say(String(e), true)); };
    swatches.append(s);
  }
  menu.append(swatches);
  const act = async (action, doing) => {
    close();
    say(`${doing} ${chatName(c)}…`);
    try {
      await invoke('chat_action', { id: c.id, action });
      if (action === 'remove') closeView(c.id);
      await inflight;
      await refresh();
    } catch (e) {
      say(String(e), true);
    }
  };
  if (unread(c)) item('Mark as read', () => { close(); markSeen(c); render(true); });
  else item('Mark as unread', () => { close(); marked.add(c.id); store('markedUnread', [...marked]); render(true); });
  if (c.state === 'working' || c.state === 'running' || c.state === 'blocked') item('Stop chat', () => act('stop', 'Stopping'));
  const remove = item('Remove from list…', () => {
    if (remove.dataset.armed) return act('remove', 'Removing');
    remove.dataset.armed = '1';
    remove.textContent = 'Click again to remove';
  }, true);
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  menu.querySelector('button').focus();
  setTimeout(() => addEventListener('pointerdown', outside, true));
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
}

// Types /color <name> into the chat (opening it if it isn't): Claude records it, the list picks it up.
async function setChatColor(c, name) {
  if (!views.has(c.id)) show(c);
  const t = views.get(c.id).term;
  await t.ready;
  await clearPrompt(t, views.get(c.id));
  await write(t, `/color ${name}`); // typed, not pasted: a pasted line is text, not a command
  await sleep(200);
  await write(t, '\r');
  say(`${chatName(c)}: ${name}`);
  setTimeout(() => refresh(), 1500);
}

async function newChatAnywhere() {
  const cwd = await invoke('pick_folder');
  if (!cwd) return;
  draft = { cwd, text: '' };
  collapsed.delete(folderKey(cwd));
  render(true);
}

function newChatBox() {
  const input = el('input', 'new-chat');
  input.placeholder = 'What should the new chat do? (Enter)';
  input.setAttribute('aria-label', `New chat in ${draft.cwd}`);
  input.value = draft.text;
  input.oninput = () => { draft.text = input.value; };
  input.onkeydown = (e) => {
    if (e.key === 'Escape') { draft = null; render(true); }
    if (e.key === 'Enter' && input.value.trim()) {
      const { cwd, text } = draft;
      draft = null;
      render(true);
      startChat(cwd, text);
    }
  };
  queueMicrotask(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); });
  return input;
}

async function startChat(cwd, prompt) {
  const before = new Set(chats.map((c) => c.id));
  say(`Starting a chat in ${folderName(cwd)}…`);
  try {
    await invoke('new_chat', { cwd, prompt });
  } catch (e) {
    return say(String(e), true);
  }
  await inflight; // a list read before the chat existed doesn't count
  await refresh();
  const fresh = chats.find((c) => !before.has(c.id) && folderKey(c.cwd) === folderKey(cwd));
  if (fresh) show(fresh);
}

function bar(c) {
  $('chat-bar').hidden = !c;
  if (!c) return;
  $('chat-bar').dataset.state = c.state;
  $('chat-bar').style.setProperty('--project', projectColor(c.cwd));
  if (CHAT_COLORS[c.color]) $('chat-bar').style.setProperty('--chat', CHAT_COLORS[c.color]);
  else $('chat-bar').style.removeProperty('--chat');
  $('chat-bar').toggleAttribute('data-color', !!CHAT_COLORS[c.color]);
  $('chat-bar').querySelector('.name').textContent = chatName(c);
  $('chat-bar').querySelector('.pill').textContent = LABEL[c.state] ?? c.state;
  $('chat-bar').querySelector('.folder').textContent = c.cwd;
  $('chat-bar').querySelector('.folder').title = c.cwd;
  const mode = views.get(c.id)?.mode;
  $('mode-chat').setAttribute('aria-pressed', String(mode === 'chat'));
  $('mode-terminal').setAttribute('aria-pressed', String(mode === 'terminal'));
}

function show(c) {
  current = c.id;
  if (seen) markSeen(c);
  let v = views.get(c.id);
  if (!v) {
    const box = el('div', 'view');
    $('terms').append(box);
    v = { id: c.id, box, chat: null, term: null, mode: 'chat' };
    v.chat = chatView(c, {
      notify: say,
      onTerminal: () => setMode('terminal'),
      send: (pastes, now) => sendTo(v, pastes, now),
      key: (seq) => keys(v, [seq]),
      keys: (seqs) => keys(v, seqs),
      choose: (menu, option) => choose(v, menu, option),
    });
    box.append(v.chat.el);
    views.set(c.id, v);
    // Attached from the start, out of sight: the message box and the answer buttons type into it.
    v.term = attach(c, v);
  }
  for (const [id, other] of views) other.box.hidden = id !== c.id;
  $('empty').hidden = true;
  setMode(v.mode);
}

// The chat view, or Claude's own terminal view of the same chat.
function setMode(mode) {
  const v = views.get(current);
  if (!v) return;
  v.mode = mode;
  v.chat.el.hidden = mode !== 'chat';
  if (mode === 'terminal' && !v.term?.open) reattach(v);
  v.term?.el.classList.toggle('offscreen', mode !== 'terminal');
  if (mode === 'terminal') requestAnimationFrame(() => { v.term.fit.fit(); v.term.term.focus(); });
  else requestAnimationFrame(() => v.chat.focus());
  render(true);
}

function reattach(v) {
  const c = chats.find((x) => x.id === v.id);
  if (!c) throw new Error('This chat is no longer in the list.');
  v.term?.el.remove();
  v.term = attach(c, v);
  return v.term;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function write(t, data) {
  await invoke('pty_write', { key: t.key, data });
}

// Each text goes in as one bracketed paste (its new lines stay new lines), then Enter sends the message — or, `now`,
// Claude's send-now chord (Ctrl+X Ctrl+S), which steers the running turn instead of queueing.
async function sendTo(v, pastes, now = false) {
  const t = v.term?.open ? v.term : reattach(v);
  await t.ready;
  await clearPrompt(t, v);
  for (const text of pastes) {
    await write(t, `\x1b[200~${text.replace(/\r?\n/g, '\r')}\x1b[201~`);
    await sleep(150);
  }
  if (!now) return write(t, '\r');
  await write(t, '\x18');
  await sleep(60);
  await write(t, '\x13');
}

// Claude puts an interrupted message back in its prompt, and the Terminal tab can leave text there: anything the
// message box sends would be glued to it. Ctrl+C clears a non-empty prompt in Claude Code ("cancel current input")
// when it's idle; while it works Ctrl+C would interrupt, so then the text is left (the message queues after it).
async function clearPrompt(t, v) {
  if (!typedPrompt(t.term)) return;
  const state = chats.find((c) => c.id === v.id)?.state;
  if (state === 'working' || state === 'running') return;
  await write(t, '\x03');
  await sleep(250);
}

// What's typed in Claude's prompt line ("❯ …"). Claude also writes a dimmed suggestion of the next prompt there, and
// that isn't input: dim or gray characters don't count. A menu's "❯ 1. …" isn't the prompt.
function typedPrompt(term) {
  const buf = term.buffer.active;
  for (let y = term.rows - 1; y >= 0; y--) {
    const line = buf.getLine(buf.viewportY + y);
    const text = line?.translateToString(true) ?? '';
    if (!/^\s*❯/.test(text)) continue;
    if (/^\s*❯\s?\d{1,2}\.\s/.test(text)) return '';
    let typed = '';
    for (let x = text.indexOf('❯') + 1; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell?.getChars() || cell.isDim() || grayCell(cell)) continue;
      typed += cell.getChars();
    }
    return typed.trim();
  }
  return '';
}

function grayCell(cell) {
  if (cell.isFgPalette()) return cell.getFgColor() === 8; // bright black
  if (!cell.isFgRGB()) return false;
  const c = cell.getFgColor();
  const [r, g, b] = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  return Math.max(r, g, b) - Math.min(r, g, b) < 16 && r < 200;
}

// Diagnostics: the open chat's hidden terminal screen as text, and what counts as typed in its prompt (read-only).
window.wowScreen = () => { const t = views.get(current)?.term?.term; return t ? screenLines(t) : []; };
window.wowPrompt = () => { const t = views.get(current)?.term?.term; return t ? typedPrompt(t) : ''; };

async function keys(v, seqs) {
  const t = v.term?.open ? v.term : reattach(v);
  await t.ready;
  for (const seq of seqs) {
    await write(t, seq);
    await sleep(60);
  }
}

// Move the highlight to the option with arrow keys, then Enter: what a person would press.
function choose(v, menu, option) {
  const steps = option.n - menu.selected;
  const arrow = steps > 0 ? '\x1b[B' : '\x1b[A';
  return keys(v, [...Array(Math.abs(steps)).fill(arrow), '\r']);
}

function screenLines(term) {
  const buf = term.buffer.active;
  const lines = [];
  for (let y = 0; y < term.rows; y++) lines.push(buf.getLine(buf.viewportY + y)?.translateToString(true) ?? '');
  return lines;
}

function closeView(id = current) {
  const v = views.get(id);
  if (v) {
    v.chat.close();
    if (v.term?.open) invoke('pty_close', { key: v.term.key });
    v.box.remove();
    views.delete(id);
  }
  if (id === current) {
    current = null;
    $('empty').hidden = false;
    $('chat-bar').hidden = true;
  }
  render(true);
}

function attach(c, v) {
  const box = el('div', v.mode === 'terminal' ? 'term' : 'term offscreen');
  v.box.append(box);
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    fontSize: 14,
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true, // the unicode11 widths
    theme: TERMINAL_THEMES[skin],
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.open(box);
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => gl.dispose());
    term.loadAddon(gl);
  } catch { /* no WebGL: the default renderer draws */ }
  fit.fit();

  const key = `${c.id}-${++seq}`;
  // Ready to type into once Claude has drawn its screen: a short quiet after its first output (it may never go quiet
  // while working, so at most 3 s).
  let ready;
  const view = { key, term, fit, el: box, open: true, ready: new Promise((r) => { ready = r; }) };
  let quiet = null;
  let scan = null;
  let firstData = true;

  const out = new Channel();
  out.onmessage = (m) => {
    if (m.kind === 'data') {
      if (firstData) { firstData = false; setTimeout(ready, 3000); }
      clearTimeout(quiet);
      quiet = setTimeout(ready, 600);
      return term.write(m.data, () => {
        clearTimeout(scan);
        scan = setTimeout(() => {
          const lines = screenLines(term);
          v.chat.setMenu(readMenu(lines));
          v.chat.setMode(readMode(lines));
        }, 200);
      });
    }
    view.open = false;
    ready();
    v.chat.setMenu(null);
    term.write('\r\n\x1b[2m[detached — click Terminal to open it again]\x1b[0m\r\n');
    render(true);
  };
  term.onData((data) => { if (view.open) invoke('pty_write', { key, data }).catch(() => {}); });
  term.onResize(({ cols, rows }) => invoke('pty_resize', { key, cols, rows }).catch(() => {}));
  term.attachCustomKeyEventHandler((e) => clipboardKeys(term, e));
  // Right-click copies the selection, or pastes: as in PowerShell's window.
  box.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (term.hasSelection()) copy(term);
    else navigator.clipboard.readText().then((text) => term.paste(text)).catch(() => {});
  });

  invoke('pty_open', { key, chatId: c.id, cwd: c.cwd, cols: term.cols, rows: term.rows, out }).catch((e) => {
    view.open = false;
    ready();
    term.write(`\x1b[31m${e}\x1b[0m\r\n`);
    say(String(e), true);
    render(true);
  });
  return view;
}

function copy(term) {
  navigator.clipboard.writeText(term.getSelection()).catch(() => {});
  term.clearSelection();
}

// Ctrl+C copies when text is selected (else it reaches Claude); Ctrl+V pastes through the browser's paste.
function clipboardKeys(term, e) {
  if (e.type !== 'keydown' || !e.ctrlKey || e.shiftKey || e.altKey) return true;
  if (e.key === 'c' && term.hasSelection()) { copy(term); return false; }
  return e.key !== 'v';
}

addEventListener('keydown', (e) => {
  // A page reload would drop every open view: F5 / Ctrl+R refresh the list instead.
  if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) { e.preventDefault(); refresh(); }
}, true);
document.addEventListener('contextmenu', (e) => e.preventDefault());
// The hidden terminal keeps the window's size too: Claude draws its menus for the size it's told.
new ResizeObserver(() => views.get(current)?.term?.fit.fit()).observe($('terms'));
$('refresh').onclick = () => refresh();
$('skin').setAttribute('aria-pressed', String(skin === 'wow'));
$('skin').onclick = () => applySkin(skin === 'wow' ? 'default' : 'wow');
$('new-chat').onclick = () => newChatAnywhere().catch((e) => say(String(e), true));
$('close-view').onclick = () => closeView();
$('mode-chat').onclick = () => setMode('chat');
$('mode-terminal').onclick = () => setMode('terminal');

// Drag to reorder: a chat within its project, a project by its header; remembered. Pointer events, not HTML
// drag-and-drop, which Tauri's file drop takes over on Windows. Off while searching (only part of the list shows).
let swallowClick = false;
$('projects').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || query) return;
  const item = e.target.closest('.chat') ?? e.target.closest('.project-head')?.parentElement;
  if (item) drag = { item, y: e.clientY, moved: false };
});
addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved) {
    if (Math.abs(e.clientY - drag.y) < 6) return; // a click, not a drag
    drag.moved = true;
    drag.item.classList.add('dragging');
    document.body.classList.add('reordering');
  }
  const nav = $('projects');
  const box = nav.getBoundingClientRect();
  if (e.clientY < box.top + 28) nav.scrollTop -= 14;
  else if (e.clientY > box.bottom - 28) nav.scrollTop += 14;
  const kind = drag.item.matches('.chat') ? '.chat' : '.project';
  const others = [...drag.item.parentElement.children].filter((x) => x !== drag.item && x.matches(kind));
  const before = others.find((x) => { const r = x.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  if (before) { if (drag.item.nextElementSibling !== before) before.before(drag.item); }
  else if (others.length && others.at(-1).nextElementSibling !== drag.item) others.at(-1).after(drag.item);
});
const drop = () => {
  if (!drag) return;
  const { item, moved } = drag;
  drag = null;
  if (!moved) return;
  item.classList.remove('dragging');
  document.body.classList.remove('reordering');
  if (item.matches('.chat')) {
    const ids = [...item.parentElement.querySelectorAll(':scope > .chat')].map((x) => x.dataset.id);
    order.chats = [...order.chats.filter((id) => !ids.includes(id)), ...ids];
  } else {
    order.projects = [...$('projects').querySelectorAll(':scope > .project')].map((x) => x.dataset.key);
  }
  store('order', order);
  swallowClick = true; // the drop isn't a click on what was dragged
  setTimeout(() => { swallowClick = false; });
  render(true);
};
addEventListener('pointerup', drop);
addEventListener('pointercancel', drop);
$('projects').addEventListener('click', (e) => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); } }, true);

// Search: filters as you type; Enter opens the first match, Esc clears; Ctrl+F from anywhere comes here.
$('search').addEventListener('input', () => { query = $('search').value.trim(); render(true); });
$('search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('search').value = ''; query = ''; render(true); $('search').blur(); }
  if (e.key === 'Enter') {
    const firstMatch = $('projects').querySelector('.chat');
    if (firstMatch) firstMatch.click();
  }
});
addEventListener('keydown', (e) => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select(); }
}, true);

// The chats panel's edge: drag to resize (kept between 200 px and 60% of the window), double-click for the skin's
// default width, or arrow keys when it has focus. The width is remembered; skin.js applies it before the first paint.
{
  const handle = $('sidebar-resize');
  const root = document.documentElement;
  const setWidth = (px) => {
    const width = Math.round(Math.min(Math.max(px, 200), innerWidth * 0.6));
    root.style.setProperty('--sidebar-w', `${width}px`);
    return width;
  };
  const width = () => $('sidebar').getBoundingClientRect().width;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    root.classList.add('resizing');
    const offset = e.clientX - width();
    const move = (ev) => setWidth(ev.clientX - offset);
    const up = () => {
      root.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      store('sidebarWidth', Math.round(width()));
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up, { once: true });
    handle.addEventListener('pointercancel', up, { once: true });
  });
  handle.addEventListener('dblclick', () => {
    root.style.removeProperty('--sidebar-w');
    store('sidebarWidth', null);
  });
  handle.addEventListener('keydown', (e) => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[e.key];
    if (!step) return;
    e.preventDefault();
    store('sidebarWidth', setWidth(width() + step));
  });
}

// Files dropped on the window go with the next message of the open chat.
window.__TAURI__.event.listen('tauri://drag-drop', (e) => {
  const v = views.get(current);
  if (!v) return say('Open a chat first, then drop files on it.');
  if (v.mode !== 'chat') setMode('chat');
  v.chat.addFiles(e.payload?.paths ?? []);
});
// A second launch (`--chat <id>`, e.g. from the usage widget) opens its chat in this window.
window.__TAURI__.event.listen('open-chat', async (e) => {
  let c = chats.find((x) => x.id === e.payload);
  if (!c) {
    await inflight;
    await refresh();
    c = chats.find((x) => x.id === e.payload);
  }
  if (c) show(c);
});

const first = await invoke('startup_chat');
await refresh();
const startChatById = first && chats.find((c) => c.id === first);
if (startChatById) show(startChatById);
setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
