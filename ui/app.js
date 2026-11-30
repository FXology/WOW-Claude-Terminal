// The chat list, grouped by project, and the opened chats: each drawn as a chat from its transcript, with Claude's
// own terminal view (`claude attach <id>`) one click away for typing and answering questions.
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { Unicode11Addon } from './vendor/addon-unicode11.mjs';
import { WebglAddon } from './vendor/addon-webgl.mjs';
import { chatView } from './chatview.js';

const { invoke, Channel } = window.__TAURI__.core;

// Windows Terminal's default scheme (Campbell), so Claude looks as it does in PowerShell.
const TERMINAL_THEME = {
  background: '#0c0c0c', foreground: '#cccccc', cursor: '#ffffff', selectionBackground: '#3a5a8c',
  black: '#0c0c0c', red: '#c50f1f', green: '#13a10e', yellow: '#c19c00', blue: '#0037da', magenta: '#881798', cyan: '#3a96dd', white: '#cccccc',
  brightBlack: '#767676', brightRed: '#e74856', brightGreen: '#16c60c', brightYellow: '#f9f1a5', brightBlue: '#3b78ff',
  brightMagenta: '#b4009e', brightCyan: '#61d6d6', brightWhite: '#f2f2f2',
};
const ORDER = { blocked: 0, failed: 1, working: 2, running: 2, done: 3, stopped: 4 };
const LABEL = { blocked: 'needs input', failed: 'failed', working: 'working', running: 'working', done: 'done', stopped: 'stopped' };
const PALETTE = ['#e0a458', '#7fb5e8', '#8fd18f', '#d98fd9', '#e88383', '#7fd6cf', '#c9c97a', '#a59af0'];
const POLL_MS = 4000;

const $ = (id) => document.getElementById(id);
const views = new Map(); // chat id -> { box, chat, term: { key, term, fit, el, open } | null, mode: 'chat' | 'terminal' }
let chats = [];
let shownSig = '';
let current = null;
let inflight = null;
let draft = null; // { cwd, text } while a new-chat box is open
let seq = 0;

// Per-viewer conveniences only; the page works the same without them.
function stored(name, fallback) {
  try { return JSON.parse(localStorage.getItem(name)) ?? fallback; } catch { return fallback; }
}
function store(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* not saved, still works */ }
}
const colors = stored('projectColors', {});
const collapsed = new Set(stored('collapsed', []));

const folderKey = (cwd) => cwd.toLowerCase();
const folderName = (cwd) => cwd.split(/[\\/]/).filter(Boolean).pop() || cwd || '(no folder)';
const chatName = (c) => c.name || c.id;

function projectColor(cwd) {
  const key = folderKey(cwd);
  if (colors[key]) return colors[key];
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // chat names are user text: never innerHTML
  return node;
}

function say(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function summary() {
  const need = chats.filter((c) => c.state === 'blocked').length;
  const working = chats.filter((c) => c.state === 'working' || c.state === 'running').length;
  return [need && `${need} need${need === 1 ? 's' : ''} input`, working && `${working} working`, `${chats.length} chats`].filter(Boolean).join(' · ');
}

async function load() {
  try {
    chats = await invoke('list_chats');
    say(summary());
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
  const sig = JSON.stringify([chats, current, draft?.cwd, [...views].map(([id, v]) => id + v.mode + !!v.term?.open)]);
  if (!force && sig === shownSig) return;
  shownSig = sig;
  for (const [id, v] of views) v.chat.setState(chats.find((c) => c.id === id)?.state);

  const groups = new Map();
  for (const c of chats) {
    const key = folderKey(c.cwd);
    if (!groups.has(key)) groups.set(key, { cwd: c.cwd, chats: [] });
    groups.get(key).chats.push(c);
  }
  const sorted = [...groups].sort((a, b) => folderName(a[1].cwd).localeCompare(folderName(b[1].cwd)));
  $('projects').replaceChildren(...sorted.map(([key, g]) => project(key, g)));
  if (current) bar(chats.find((c) => c.id === current));
}

function project(key, group) {
  const section = el('section', 'project');
  section.style.setProperty('--project', projectColor(group.cwd));
  section.classList.toggle('collapsed', collapsed.has(key));

  const swatch = el('button', 'swatch');
  swatch.title = 'Change color';
  swatch.setAttribute('aria-label', `Change the color of ${folderName(group.cwd)}`);
  swatch.onclick = () => {
    colors[key] = PALETTE[(PALETTE.indexOf(projectColor(group.cwd)) + 1) % PALETTE.length];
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
  const add = el('button', 'add', '+');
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
  if (!collapsed.has(key)) {
    group.chats.sort((a, b) => (ORDER[a.state] ?? 5) - (ORDER[b.state] ?? 5));
    section.append(...group.chats.map(chatRow));
  }
  return section;
}

function chatRow(c) {
  const row = el('button', 'chat');
  row.dataset.state = c.state;
  row.classList.toggle('active', c.id === current);
  row.classList.toggle('open', views.has(c.id));
  row.title = `${chatName(c)}\n${LABEL[c.state] ?? c.state}\n${c.cwd}`;
  row.append(el('span', 'dot'), el('span', 'chat-name', chatName(c)));
  row.onclick = () => show(c);
  return row;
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
  let v = views.get(c.id);
  if (!v) {
    const box = el('div', 'view');
    $('terms').append(box);
    const chat = chatView(c, { notify: say, onTerminal: () => setMode('terminal') });
    box.append(chat.el);
    v = { box, chat, term: null, mode: 'chat' };
    views.set(c.id, v);
  }
  for (const [id, other] of views) other.box.hidden = id !== c.id;
  $('empty').hidden = true;
  setMode(v.mode);
}

// The chat view, or Claude's own terminal view of the same chat (attached the first time it's shown).
function setMode(mode) {
  const v = views.get(current);
  const c = chats.find((x) => x.id === current);
  if (!v) return;
  v.mode = mode;
  v.chat.el.hidden = mode !== 'chat';
  if (mode === 'terminal' && !v.term?.open && c) {
    v.term?.el.remove();
    v.term = attach(c, v.box);
  }
  if (v.term) v.term.el.hidden = mode !== 'terminal';
  if (mode === 'terminal' && v.term) requestAnimationFrame(() => { v.term.fit.fit(); v.term.term.focus(); });
  render(true);
}

function closeView() {
  const v = views.get(current);
  if (v) {
    v.chat.close();
    if (v.term?.open) invoke('pty_close', { key: v.term.key });
    v.box.remove();
    views.delete(current);
  }
  current = null;
  $('empty').hidden = false;
  $('chat-bar').hidden = true;
  render(true);
}

function attach(c, parent) {
  const box = el('div', 'term');
  parent.append(box);
  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, monospace',
    fontSize: 14,
    cursorBlink: true,
    scrollback: 10000,
    allowProposedApi: true, // the unicode11 widths
    theme: TERMINAL_THEME,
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
  const view = { key, term, fit, el: box, open: true };

  const out = new Channel();
  out.onmessage = (m) => {
    if (m.kind === 'data') return term.write(m.data);
    view.open = false;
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
    term.write(`\x1b[31m${e}\x1b[0m\r\n`);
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
new ResizeObserver(() => {
  const v = views.get(current);
  if (v?.mode === 'terminal') v.term?.fit.fit();
}).observe($('terms'));
$('refresh').onclick = () => refresh();
$('close-view').onclick = closeView;
$('mode-chat').onclick = () => setMode('chat');
$('mode-terminal').onclick = () => setMode('terminal');

const first = await invoke('startup_chat');
await refresh();
const startChatById = first && chats.find((c) => c.id === first);
if (startChatById) show(startChatById);
setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
