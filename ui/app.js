// The chat list, grouped by project, and the opened chats: each drawn as a chat from its transcript, with Claude's
// own terminal view (`claude attach <id>`) one click away for typing and answering questions.
import { Terminal } from './vendor/xterm.mjs';
import { FitAddon } from './vendor/addon-fit.mjs';
import { Unicode11Addon } from './vendor/addon-unicode11.mjs';
import { WebglAddon } from './vendor/addon-webgl.mjs';
import { chatView } from './chatview.js';
import { changesView } from './changes.js';
import { WINDOWS, describe as describeLimit } from './usage.js';
import { readMenu, readMode, readSlash, readStatus } from './menu.js';
import { settings, openSettings, save as saveSettings } from './settings.js';

const { invoke, Channel, convertFileSrc } = window.__TAURI__.core;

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
  // The same order in both looks (orange, blue, green, yellow, pink, teal, violet, khaki, red, cyan), so a project keeps its
  // color when the look changes; each look its own shades. Here signal colors, uneven on purpose, not a pastel rainbow.
  default: ['#ff6a1a', '#3b82ff', '#2bd45b', '#e8d44d', '#ff3e8a', '#00c2b8', '#a46bff', '#c9a27a', '#ea4f3d', '#3fc7eb'],
  // WoW: class colors (Druid, Shaman lifted to read on wood, Hunter, Rogue, Paladin, Monk, epic, Warrior, Death Knight
  // lifted, Mage).
  wow: ['#ff7c0a', '#2a8cff', '#aad372', '#fff468', '#f48cba', '#00ff98', '#b04dff', '#c69b6d', '#e8364f', '#3fc7eb'],
};
const ORDER = { blocked: 0, failed: 1, working: 2, running: 2, done: 3, stopped: 4 };
const LABEL = { blocked: 'needs input', failed: 'failed', working: 'working', running: 'working', done: 'done', stopped: 'stopped' };

const $ = (id) => document.getElementById(id);
const views = new Map(); // chat id -> { box, chat, term: { key, term, fit, el, open } | null, mode: 'chat' | 'terminal' }
let chats = [];
let shownSig = '';
let current = null;
let inflight = null;
let draft = null; // { cwd, text } while a new-chat box is open
let seq = 0;
let query = ''; // the search box: words every shown chat must match
let listView = stored('listView', 'project') === 'state' ? 'state' : 'project'; // grouped by project, or by state (the switch above the list)
let drag = null; // { item, y, moved } while a chat or project is held to reorder
let rolling = null; // a project's chats rolling up or down (toggleFold)

// Per-viewer conveniences only; the page works the same without them. A saved value of the wrong shape (an older
// version's, or damaged) counts as none: lists hold strings, maps are plain objects, flags are booleans.
function stored(name, fallback) {
  let v;
  try { v = JSON.parse(localStorage.getItem(name)); } catch { return fallback; }
  const plain = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (Array.isArray(fallback)) return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : fallback;
  if (typeof fallback === 'boolean') return typeof v === 'boolean' ? v : fallback;
  if (fallback === null || plain(fallback)) return plain(v) ? v : fallback;
  return v ?? fallback;
}
function store(name, value) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* not saved, still works */ }
}
const colors = stored('projectColors', {});
// Kept here, and shared with the Claude usage widget, which reads them: a project has the same color in both.
function saveColors() {
  store('projectColors', colors);
  invoke('share_colors', { colors }).catch(() => {});
}
// Colors picked from older palettes move to today's, and a project's color is no longer kept per look (it was, under
// "wow|<folder>"): one pick for both looks, the WoW one winning.
const OLD_DEFAULT = ['#e0a458', '#7fb5e8', '#8fd18f', '#d98fd9', '#e88383', '#7fd6cf', '#c9c97a', '#a59af0'];
const OLD_WOW = { '#c69b6d': 7, '#f48cba': 4, '#aad372': 2, '#fff468': 3, '#3fc7eb': 9, '#9395fc': 1, '#00ff98': 5, '#ff7c0a': 0, '#c77dff': 6, '#ff7077': 8 };
for (const [k, hex] of Object.entries(colors).sort(([x], [y]) => x.startsWith('wow|') - y.startsWith('wow|'))) { // the WoW picks last: they win
  const wow = k.startsWith('wow|');
  const next = wow ? (hex in OLD_WOW ? PALETTES.wow[OLD_WOW[hex]] : hex) : OLD_DEFAULT.includes(hex) ? PALETTES.default[OLD_DEFAULT.indexOf(hex)] : hex;
  if (wow) { delete colors[k]; colors[k.slice(4)] = next; } else if (!(k in colors) || colors[k] !== next) colors[k] = next;
}
invoke('share_colors', { colors }).catch(() => {});
const collapsed = new Set(stored('collapsed', []));
// Project icons: 16×16 silhouettes drawn here, used as a mask so they take the project's color. Same in both looks.
const svg = (d, rule = 'nonzero') =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'><path fill-rule='${rule}' d='${d}'/></svg>`)}")`;
const ICON_SETS = {
  Shapes: {
    circle: svg('M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2Z'),
    square: svg('M2.5 2.5h11v11h-11Z'),
    triangle: svg('M8 1.5 15 14H1Z'),
    star: svg('M8 1l2.1 4.5 4.9.6-3.6 3.4.9 4.9L8 12l-4.3 2.4.9-4.9L1 6.1l4.9-.6Z'),
    heart: svg('M8 14.5S1.5 10.4 1.5 5.6A3.3 3.3 0 0 1 8 4.2a3.3 3.3 0 0 1 6.5 1.4c0 4.8-6.5 8.9-6.5 8.9Z'),
  },
  Arms: {
    sword: svg('M8 .5 9.5 2.5V10h-3V2.5ZM3.5 10h9v1.6h-9ZM7.1 11.6h1.8v2.2H7.1ZM8 13.4a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z'),
    shield: svg('M8 1 14 3v4.5c0 3.7-2.6 6.3-6 7.5-3.4-1.2-6-3.8-6-7.5V3Z'),
    axe: svg('M7.1 1h1.8v14H7.1ZM8.9 2.2c3.4.2 5.2 2.4 5.2 5.3-1.9 0-3.6-.6-5.2-1.7ZM7.1 2.2C3.7 2.4 1.9 4.6 1.9 7.5c1.9 0 3.6-.6 5.2-1.7Z'),
    hammer: svg('M2 2h10l2 2.2-2 2.3H2ZM6.1 6.5h2.2V15H6.1Z'),
    potion: svg('M6 1h4v1.2H9.3v3.3l4 6.2a2.2 2.2 0 0 1-1.9 3.3H4.6a2.2 2.2 0 0 1-1.9-3.3l4-6.2V2.2H6Z'),
    book: svg('M2 2.5c2-.7 4-.5 6 1 2-1.5 4-1.7 6-1V13c-2-.7-4-.5-6 1-2-1.5-4-1.7-6-1ZM7.6 4.2h.8v9h-.8Z', 'evenodd'),
  },
  Elements: {
    flame: svg('M8 15c-3 0-5-2-5-4.8C3 7 6 5.5 6 2.5c2.5 1.5 3 3.5 2.6 5.1.9-.6 1.5-1.6 1.7-2.6 1.7 1.3 2.7 3.2 2.7 5.2C13 13 11 15 8 15Z'),
    drop: svg('M8 1.5S3 7.2 3 10.2a5 5 0 0 0 10 0C13 7.2 8 1.5 8 1.5Z'),
    bolt: svg('M9.5 1 3 9h4.2L6.5 15 13 7H8.8Z'),
    frost: svg('M7.2 1h1.6v14H7.2ZM3.81 2.34 5.19 1.54l7 12.12-1.38.8ZM5.19 14.46l-1.38-.8 7-12.12 1.38.8Z'),
    leaf: svg('M14 2C6 2 2 6 2.5 13.5 9 14 14 10 14 2ZM3.6 12.9 11 5.5l.6.6-7.4 7.4Z', 'evenodd'),
    moon: svg('M10.5 1.5a6.5 6.5 0 1 0 4 9.5 5.2 5.2 0 0 1-4-9.5Z'),
  },
  Lore: {
    skull: svg('M8 1.5C4.4 1.5 2 3.9 2 7c0 2 1 3.3 2.3 4v3h7.4v-3c1.3-.7 2.3-2 2.3-4 0-3.1-2.4-5.5-6-5.5ZM5.8 6.2a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8ZM10.2 6.2a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8ZM6.6 11.6h.8V14h-.8ZM8.6 11.6h.8V14h-.8Z', 'evenodd'),
    crown: svg('M1.5 4.5 5 8l3-5.5L11 8l3.5-3.5-1.5 8H3ZM3 13.3h10V15H3Z'),
    gem: svg('M4 2h8l3 4-7 9-7-9Z'),
    eye: svg('M8 3.5C4 3.5 1.5 8 1.5 8S4 12.5 8 12.5 14.5 8 14.5 8 12 3.5 8 3.5ZM8 5.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8ZM8 7a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z', 'evenodd'),
    key: svg('M4.5 4a4 4 0 1 0 3.7 5.5H10V11h1.5V9.5H13v2h1.5v-5H8.2A4 4 0 0 0 4.5 4ZM4.5 6.3a1.7 1.7 0 1 0 0 3.4 1.7 1.7 0 0 0 0-3.4Z', 'evenodd'),
    tower: svg('M2 15V4h2.4v2h2V4h3.2v2h2V4H14v11H9.5v-3a1.5 1.5 0 0 0-3 0v3Z'),
  },
};
const ICONS = Object.assign({}, ...Object.values(ICON_SETS));
// A chat's mark at the end of its row: "!" needs you, "?" finished unread, "work" a pickaxe swinging while Claude works.
// The pickaxe in two parts, so the WoW look can give the head iron and the handle wood.
const PICKAXE = { handle: svg('M1.23 14.03 9.63 5.63l1.13 1.13-8.4 8.4Z'), head: svg('M1.5 3.5Q15 .5 12.5 14.5 12 3.5 1.5 3.5Z') };
function mark(kind) {
  const m = el('span', kind === 'work' ? 'need work' : kind === '?' ? 'need unread' : 'need', kind === 'work' ? '' : kind);
  for (const [part, icon] of kind === 'work' ? Object.entries(PICKAXE) : []) {
    const p = el('span', `pick ${part}`);
    p.style.setProperty('--icon', icon);
    m.append(p);
  }
  m.setAttribute('aria-hidden', 'true'); // the row's title says it
  return m;
}
const icons = stored('projectIcons', {}); // folder key → icon name; none: the look's own square or gem
function glyph(name) {
  const g = el('span', 'glyph');
  if (ICONS[name]) g.style.setProperty('--icon', ICONS[name]);
  return g;
}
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
for (const k of ['projects', 'chats']) order[k] = Array.isArray(order[k]) ? order[k].filter((x) => typeof x === 'string') : [];
const rank = (list, key) => list.indexOf(key);
let skin = document.documentElement.dataset.skin === 'wow' ? 'wow' : 'default'; // set by skin.js before the first paint
if (skin !== 'wow') windowIcon(skin); // the exe's icon is the WoW one

// Game sounds in the WoW look, as the Claude usage widget plays them: WoW interface sounds where they fit, a Warcraft III
// orc line where one is missing ([own, stand-ins]). None ship with the app (they're Blizzard's): it plays the .wav files
// in its sounds folder (install.ps1 -Sounds copies them in). Needs-you and failed alerts are left to the widget, which
// already plays them for the same chats.
const SOUNDS = {
  openChat: [['QuestLogOpen'], ['PeonWhat1', 'PeonWhat3']], // the quest log / "Yes?", "What you want?"
  closeChat: [['CardHide']],
  unfold: [['CardShow']], // a project's chats unrolling: the character sheet opening
  fold: [['CardHide']],
  menuOpen: [['MenuOpen']],
  menuClose: [['MenuClose']],
  tick: [['OptionTick']], // an options checkbox: picking a menu item
  openFolder: [['BackpackOpen'], ['PeonYes4']], // your bags / "Okie dokie."
  newChat: [['PeonYes1']], // "I can do that."
  removed: [['PeonDeath']],
};
let soundFiles = {}; // name → path, from the app's sounds folder
let soundsDir = '';
let muted = stored('muted', false);
invoke('sounds').then((found) => {
  soundFiles = found.files;
  soundsDir = found.dir;
  // The orc gauntlet, as the widget has it (WoW look; only when it's been fetched: it's Blizzard's).
  if (found.cursor) {
    document.documentElement.style.setProperty('--cursor', `url("${convertFileSrc(found.cursor)}")`);
    document.documentElement.dataset.cursor = '';
  }
  $('sound').hidden = !Object.keys(found.files).length; // no sounds: no switch
}).catch(() => {});
function setMuted(next) {
  muted = next;
  store('muted', muted);
  $('sound').setAttribute('aria-pressed', String(!muted));
  play('tick');
}
$('sound').setAttribute('aria-pressed', String(!muted));
$('sound').onclick = () => setMuted(!muted);
const players = new Map();
let lastLine = -10_000;
function play(event) {
  if (skin !== 'wow' || muted) return;
  const have = (names = []) => names.filter((n) => soundFiles[n]);
  const [own, standIns] = SOUNDS[event];
  const names = have(own).length ? have(own) : have(standIns);
  if (!names.length) return;
  const name = names[Math.floor(Math.random() * names.length)];
  const spoken = /^(Peon|Grunt)/.test(name); // spoken lines one at a time, like the game; clicks at once
  if (spoken && performance.now() - lastLine < 1500) return;
  if (spoken) lastLine = performance.now();
  if (!players.has(name)) players.set(name, new Audio(convertFileSrc(soundFiles[name])));
  const audio = players.get(name);
  audio.volume = settings.volume / 100;
  audio.currentTime = 0;
  audio.play().catch(() => {});
}

const folderKey = (cwd) => cwd.toLowerCase();
// C:\Users\<name> reads as "Home", not as the user's name.
const folderName = (cwd) =>
  (/^[A-Za-z]:[\\/]Users[\\/][^\\/]+[\\/]?$/i.test(cwd) ? 'Home' : cwd.split(/[\\/]/).filter(Boolean).pop()) || cwd || '(no folder)';
const chatName = (c) => c.name || c.id;
// A project's chosen color belongs to the skin it was chosen in (the default skin's keys predate skins).
const colorKey = (cwd) => folderKey(cwd); // one color for both looks (see projectColor)
const palette = () => PALETTES[skin];

function projectColor(cwd) {
  const picked = colors[colorKey(cwd)];
  if (picked) {
    // Picked in either look: the same place in this look's palette (a color from neither stays as it is).
    for (const p of Object.values(PALETTES)) if (p.includes(picked)) return palette()[p.indexOf(picked)];
    return picked;
  }
  let h = 0;
  for (const ch of folderKey(cwd)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette()[h % palette().length];
}

// The window's icon (title bar and taskbar button) follows the look: the look's SVG drawn at 64 px, handed over as pixels.
// The exe's own icon (Explorer, the Start menu, notifications) stays the WoW one: it's fixed when the app is built.
async function windowIcon(look) {
  try {
    const img = new Image();
    img.src = `icons/${look}.svg`;
    await img.decode();
    const g = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }).getContext('2d');
    g.drawImage(img, 0, 0, 64, 64);
    const rgba = new Uint8Array(g.getImageData(0, 0, 64, 64).data.buffer);
    await window.__TAURI__.window.getCurrentWindow().setIcon(await window.__TAURI__.image.Image.new(rgba, 64, 64)); // title bar
    await invoke('set_taskbar_icon', { rgba: [...rgba], size: 64 }); // taskbar button
  } catch { /* the exe's icon stays */ }
}

function applySkin(next) {
  skin = next;
  store('skin', skin);
  document.documentElement.dataset.skin = skin;
  if (document.documentElement.dataset.clip) requestAnimationFrame(() => clipChats()); // the look's own frame edge and corners
  windowIcon(skin);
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

// A chat that starts waiting for you, finishes or fails while the window is in the background: a Windows toast (a
// click on it opens the chat) and the taskbar button flashes. Only changes seen between two reads, never at start.
const RUNNING = new Set(['working', 'running']);
function toast(before) {
  if (!settings.toasts || document.hasFocus()) return;
  let any = false;
  for (const c of chats) {
    const was = before.get(c.id);
    if (!was || was === c.state) continue;
    const why = c.state === 'blocked' ? 'needs your input' : RUNNING.has(was) && c.state === 'done' ? 'finished'
      : RUNNING.has(was) && c.state === 'failed' ? 'failed' : '';
    if (!why) continue;
    any = true;
    invoke('plugin:notification|notify', { options: { title: chatName(c), body: `${folderName(c.cwd)} · ${why}`, extra: { chat: c.id } } })
      .catch((e) => say(`Couldn't show a notification: ${e}`, true));
  }
  if (any) window.__TAURI__.window?.getCurrentWindow().requestUserAttention(2).catch(() => {}); // 2: informational
}

// The plan's usage limits (5-hour, weekly) at the bottom of the chats panel, as the usage widget shows them: the
// percentage, a bar, and when it resets, or when it fills first at this pace. None saved by a status line: hidden.
async function loadUsage() {
  const u = await invoke('usage').catch(() => null);
  const box = $('usage');
  const rows = WINDOWS.map(([key, label, short, span]) => [short, describeLimit(u?.rate_limits?.[key], label, span)]).filter(([, d]) => d).map(([short, d]) => {
    const row = el('div', `usage-row ${d.level}`); // one line: 5h ▬▬▬▭ 73% full ~17:54
    row.title = d.title;
    const bar = el('div', 'usage-bar');
    const fill = el('span');
    fill.style.width = `${d.used}%`;
    bar.append(fill);
    row.append(el('span', 'usage-label', short), bar, el('span', 'usage-pct', d.pct), el('span', d.warn ? 'usage-when warn' : 'usage-when', d.when));
    return row;
  });
  box.hidden = !rows.length;
  box.replaceChildren(...rows);
}

async function load() {
  loadUsage();
  try {
    const before = new Map(chats.map((c) => [c.id, c.state]));
    chats = await invoke('list_chats');
    applyRenames();
    toast(before);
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
  if (drag?.moved || rolling || renaming) return; // mid-drag, mid-roll or mid-rename: the rows stay put; the end redraws
  const sig = JSON.stringify([chats, current, draft?.cwd, query, listView, [...marked], [...views].map(([id, v]) => id + v.mode + !!v.term?.open)]);
  if (!force && sig === shownSig) return;
  shownSig = sig;
  for (const [id, v] of views) {
    const c = chats.find((x) => x.id === id);
    v.chat.setState(c?.state);
    v.chat.setColor(CHAT_COLORS[c?.color] ?? '');
  }

  if (listView === 'state') {
    const shown = chats.filter(matches);
    // A new chat being typed keeps its folder's section on top while it has no chat yet.
    const typing = draft ? [project(folderKey(draft.cwd), { cwd: draft.cwd, chats: [] })] : [];
    $('projects').replaceChildren(...typing, ...stateGroups(shown));
    if (query && !shown.length) $('projects').append(el('div', 'no-match', `No chats match "${query}"`));
    if (current) bar(chats.find((c) => c.id === current));
    return;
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

// By state: who waits for you, what's working, what's ready for more, what's closed. Each chat keeps its project's
// color (an edge and a tag with its icon), and within a group they stay together by project, in the projects' order.
const STATE_GROUPS = [
  ['waiting', 'Waiting for you', (c) => c.state === 'blocked', '!'],
  ['working', 'Working', (c) => c.state === 'working' || c.state === 'running', 'work'],
  ['active', 'Active', (c) => c.state === 'done', ''],
  ['closed', 'Closed', () => true, ''], // stopped, failed, anything else
];
function stateGroups(list) {
  const placed = new Set();
  return STATE_GROUPS.map(([id, label, has, sign]) => {
    const members = list.filter((c) => !placed.has(c) && has(c));
    members.forEach((c) => placed.add(c));
    return members.length ? stateSection(id, label, sign, members) : null;
  }).filter(Boolean);
}
function stateSection(id, label, sign, members) {
  const key = `state:${id}`;
  const section = el('section', `project state-group state-${id}`);
  section.dataset.key = key;
  section.classList.toggle('collapsed', collapsed.has(key));
  const fold = el('span', 'fold', '▸');
  fold.setAttribute('aria-hidden', 'true');
  fold.onclick = () => toggleFold(key);
  const badge = el('span', 'swatch state-badge');
  badge.append(sign ? mark(sign) : el('span', 'glyph'));
  const name = el('button', 'project-name', label);
  name.title = 'Click to fold';
  name.onclick = () => toggleFold(key);
  const head = el('div', 'project-head');
  head.append(fold, badge, name, el('span', 'count', String(members.length)));
  section.append(head);
  if (!collapsed.has(key) || query) {
    members.sort((a, b) => rank(order.projects, folderKey(a.cwd)) - rank(order.projects, folderKey(b.cwd))
      || folderName(a.cwd).localeCompare(folderName(b.cwd)) || rank(order.chats, a.id) - rank(order.chats, b.id));
    const list = el('div', 'chats');
    list.append(...members.map((c) => chatRow(c, true)));
    section.append(list);
  }
  return section;
}

// Every word of the search is somewhere in the chat's name, project, folder or status.
function matches(c) {
  if (!query) return true;
  const hay = `${chatName(c)} ${folderName(c.cwd)} ${c.cwd} ${LABEL[c.state] ?? c.state} ${c.color ?? ''}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

// Folding a project, animated by look. WoW: its chats roll up / unroll like a heavy sheet, one smooth glide, slow to
// start and slow to land, never reversing (a rebound read as jitter). Default: the classic disclosure, quick, the chats
// fading in as it opens and out as it shuts. Both turn the ▸ with it.
function toggleFold(key) {
  if (rolling) return;
  const section = () => [...document.querySelectorAll('#projects > .project')].find((s) => s.dataset.key === key);
  const still = settings.motion === 'off' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const classic = skin !== 'wow';
  const fold = () => { collapsed.add(key); store('collapsed', [...collapsed]); render(true); };
  const turn = (from, to, ms) => section()?.querySelector('.fold')?.animate(
    [{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }], { duration: ms, easing: 'ease-out', fill: 'forwards' });
  play(collapsed.has(key) ? 'unfold' : 'fold');
  if (collapsed.has(key)) {
    collapsed.delete(key);
    store('collapsed', [...collapsed]);
    render(true);
    const box = section()?.querySelector(':scope > .chats');
    if (!box || still) return;
    const h = box.offsetHeight;
    const ms = classic ? Math.min(300, 160 + h * 0.2) : Math.min(1000, 420 + h * 0.65);
    turn(0, 90, Math.min(ms, 250));
    roll(box, classic
      ? [{ height: '0px', opacity: 0, easing: 'cubic-bezier(.2, 0, 0, 1)' }, { height: `${h}px`, opacity: 1 }]
      : [{ height: '0px', easing: 'cubic-bezier(.45, 0, .25, 1)' }, { height: `${h}px` }], ms).then(() => render());
  } else {
    const box = section()?.querySelector(':scope > .chats');
    if (!box || still) return fold();
    const h = box.offsetHeight;
    const ms = classic ? Math.min(240, 130 + h * 0.15) : Math.min(850, 360 + h * 0.55);
    turn(90, 0, Math.min(ms, 250));
    roll(box, classic
      ? [{ height: `${h}px`, opacity: 1, easing: 'cubic-bezier(.4, 0, .2, 1)' }, { height: '0px', opacity: 0 }] // eases into the folded state: no dead stop
      : [{ height: `${h}px`, easing: 'cubic-bezier(.55, 0, .45, 1)' }, { height: '0px' }], ms, 'forwards').then(fold);
  }
}

// fill 'forwards' only when folding: the list stays shut until it's redrawn folded.
function roll(box, frames, ms, fill = 'none') {
  box.classList.add('rolling');
  rolling = box.animate(frames, { duration: ms, fill });
  return rolling.finished.catch(() => {}).then(() => { rolling = null; box.classList.remove('rolling'); });
}

function project(key, group) {
  const section = el('section', 'project');
  section.dataset.key = key;
  section.style.setProperty('--project', projectColor(group.cwd));
  section.classList.toggle('collapsed', collapsed.has(key));

  const swatch = el('button', 'swatch');
  swatch.classList.toggle('icon', !!ICONS[icons[key]]);
  swatch.append(glyph(icons[key]));
  swatch.title = 'Change color (right-click: color and icon)';
  swatch.setAttribute('aria-label', `Change the color of ${folderName(group.cwd)}`);
  swatch.onclick = () => {
    colors[colorKey(group.cwd)] = palette()[(palette().indexOf(projectColor(group.cwd)) + 1) % palette().length];
    saveColors();
    render(true);
  };
  const name = el('button', 'project-name', folderName(group.cwd));
  name.title = `${group.cwd}\nClick to fold`;
  name.onclick = () => toggleFold(key);
  const add = el('button', 'project-add', '+');
  add.title = `New chat in ${group.cwd}`;
  add.setAttribute('aria-label', add.title);
  add.onclick = () => {
    draft = { cwd: group.cwd, text: '' };
    collapsed.delete(key);
    render(true);
  };
  const head = el('div', 'project-head');
  head.oncontextmenu = (e) => { e.preventDefault(); projectMenu(key, group.cwd, e.clientX, e.clientY); };
  middleOpens(head, group.cwd);
  const fold = el('span', 'fold', '▸'); // a fixed column, turned down when open; the name is the button
  fold.setAttribute('aria-hidden', 'true');
  fold.onclick = name.onclick;
  // Folded: its chats' marks show on the header instead, in two fixed slots so every header lines up:
  // "!" one needs you (else "?" one finished unread), then a pickaxe if one works.
  const marks = [];
  if (collapsed.has(key) && !query) {
    const working = (c) => c.state === 'working' || c.state === 'running';
    const slots = el('span', 'marks');
    const attention = group.chats.some((c) => c.state === 'blocked') ? '!' : group.chats.some((c) => !working(c) && unread(c)) ? '?' : '';
    if (attention) slots.append(mark(attention));
    if (group.chats.some(working)) slots.append(mark('work'));
    marks.push(slots);
  }
  head.append(fold, swatch, name, ...marks, el('span', 'count', String(group.chats.length)), add);
  section.append(head);

  if (draft && folderKey(draft.cwd) === key) section.append(newChatBox());
  if (!collapsed.has(key) || query) { // a search shows its matches in folded projects too
    group.chats.sort((a, b) => rank(order.chats, a.id) - rank(order.chats, b.id) || (ORDER[a.state] ?? 5) - (ORDER[b.state] ?? 5));
    const list = el('div', 'chats'); // what folding rolls up
    list.append(...group.chats.map((c) => chatRow(c)));
    section.append(list);
  }
  return section;
}

// Claude Code's /color names, as light tints that read on dark backgrounds (contrast ≥ 7:1 on #16171a).
const CHAT_COLORS = {
  red: '#ff3b3b', orange: '#ff7a00', yellow: '#ffd400', green: '#2bd45b',
  cyan: '#00c8e0', blue: '#3b82ff', purple: '#a46bff', pink: '#ff3e9a',
};

// byState: in the state view, where the row carries its project's color and a tag naming it.
function chatRow(c, byState = false) {
  const row = el('button', 'chat');
  row.dataset.id = c.id;
  row.dataset.state = c.state;
  if (CHAT_COLORS[c.color]) {
    row.dataset.color = c.color;
    row.style.setProperty('--chat', CHAT_COLORS[c.color]);
  }
  row.classList.toggle('active', c.id === current);
  row.classList.toggle('open', views.has(c.id));
  row.title = `${chatName(c)}\n${LABEL[c.state] ?? c.state}\n${c.cwd}${c.context != null ? `\nContext: ${Math.round(c.context)}% used` : ''}`;
  row.append(el('span', 'dot'), el('span', 'chat-name', chatName(c)));
  // How full its context is: a hairline along the row's foot, grey, orange from 80 % (Claude compacts soon).
  if (c.context != null) {
    const ctx = el('span', c.context >= 80 ? 'ctx-line high' : 'ctx-line');
    ctx.style.setProperty('--ctx', `${Math.min(100, c.context)}%`);
    row.append(ctx);
  }
  if (byState) {
    row.classList.add('by-state');
    row.style.setProperty('--project', projectColor(c.cwd));
    const tag = el('span', 'chat-project');
    tag.classList.toggle('icon', !!ICONS[icons[folderKey(c.cwd)]]);
    tag.append(glyph(icons[folderKey(c.cwd)]), el('span', 'chat-project-name', folderName(c.cwd)));
    row.append(tag);
  }
  // Claude waits for you: a "!" at the row's end, like a quest giver's; finished and not seen yet: a "?"; working: a pickaxe.
  const kind = c.state === 'blocked' ? '!' : c.state === 'working' || c.state === 'running' ? 'work' : unread(c) ? '?' : '';
  if (kind) row.append(mark(kind));
  if (kind === '?') row.title += '\nfinished, not read yet';
  row.onclick = () => { if (c.id !== current) play('openChat'); show(c); };
  row.oncontextmenu = (e) => { e.preventDefault(); chatMenu(c, e.clientX, e.clientY); };
  middleOpens(row, c.cwd);
  return row;
}

// Middle-click on a chat or a project header: its folder in Explorer, as Open folder in their right-click menus.
function middleOpens(node, cwd) {
  node.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // not the page's autoscroll
  node.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    play('openFolder');
    invoke('open_link', { target: cwd, cwd: '', reveal: false }).catch((err) => say(String(err), true));
  });
}

// A right-click menu at (x, y); fill(menu, item, close) puts in what it offers.
function popup(x, y, fill) {
  document.querySelector('.menu')?.remove();
  const menu = el('div', 'menu');
  menu.setAttribute('role', 'menu');
  const outside = (e) => { if (!menu.contains(e.target)) { play('menuClose'); close(); } };
  const close = () => { menu.remove(); removeEventListener('pointerdown', outside, true); };
  const item = (label, action, danger, sound = 'tick') => {
    const b = el('button', danger ? 'menu-item danger' : 'menu-item', label);
    b.setAttribute('role', 'menuitem');
    b.onclick = (e) => { play(sound); action(e); };
    menu.append(b);
    return b;
  };
  fill(menu, item, close);
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  menu.querySelector('button').focus();
  play('menuOpen');
  setTimeout(() => addEventListener('pointerdown', outside, true));
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') { play('menuClose'); close(); } });
}

// Right-click on a project: open its folder, its color (from this look's palette) and its icon.
function projectMenu(key, cwd, x, y) {
  popup(x, y, (menu, item, close) => {
    item('Open folder', () => { close(); invoke('open_link', { target: cwd, cwd: '', reveal: false }).catch((e) => say(String(e), true)); }, false, 'openFolder');
    const swatches = el('div', 'menu-colors');
    swatches.setAttribute('role', 'group');
    swatches.setAttribute('aria-label', 'Project color');
    for (const hex of palette()) {
      const s = el('button', hex === projectColor(cwd) ? 'menu-color current' : 'menu-color');
      s.style.setProperty('--chat', hex);
      s.title = s.ariaLabel = `Color ${hex}`;
      s.onclick = () => { play('tick'); close(); colors[colorKey(cwd)] = hex; saveColors(); render(true); };
      swatches.append(s);
    }
    const grid = el('div', 'menu-icons');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', 'Project icon');
    grid.style.setProperty('--project', projectColor(cwd));
    for (const [set, list] of Object.entries(ICON_SETS)) {
      for (const name of set === 'Shapes' ? ['default', ...Object.keys(list)] : Object.keys(list)) {
        const b = el('button', (icons[key] ?? 'default') === name ? 'menu-icon current' : 'menu-icon');
        b.classList.toggle('icon', name in ICONS);
        b.title = b.ariaLabel = `${set}: ${name}`;
        b.append(glyph(name));
        b.onclick = () => {
          play('tick');
          close();
          if (name in ICONS) icons[key] = name; else delete icons[key];
          store('projectIcons', icons);
          render(true);
        };
        grid.append(b);
      }
    }
    menu.append(el('div', 'menu-label', 'Color'), swatches, el('div', 'menu-label', 'Icon'), grid);
  });
}

// Right-click on a chat: its folder, stop it, remove it from the list (the conversation is kept either way).
function chatMenu(c, x, y) {
  popup(x, y, (menu, item, close) => {
  item('Rename…', () => { close(); startRename(c); });
  item('Open folder', () => { close(); invoke('open_link', { target: c.cwd, cwd: '', reveal: false }).catch((e) => say(String(e), true)); }, false, 'openFolder');
  // The chat's color is Claude's own (/color): set it there, so Claude's terminal and this app agree.
  const swatches = el('div', 'menu-colors');
  swatches.setAttribute('role', 'group');
  swatches.setAttribute('aria-label', 'Chat color');
  for (const [name, hex] of Object.entries(CHAT_COLORS)) {
    const s = el('button', name === c.color ? 'menu-color current' : 'menu-color');
    s.style.setProperty('--chat', hex);
    s.title = s.ariaLabel = `Color: ${name}`;
    s.onclick = () => { play('tick'); close(); setChatColor(c, name).catch((e) => say(String(e), true)); };
    swatches.append(s);
  }
  menu.append(swatches);
  const act = async (action, doing) => {
    close();
    say(`${doing} ${chatName(c)}…`);
    try {
      await invoke('chat_action', { id: c.id, action });
      if (action === 'remove') { closeView(c.id); play('removed'); }
      await inflight;
      await refresh();
    } catch (e) {
      say(String(e), true);
    }
  };
  if (unread(c)) item('Mark as read', () => { close(); markSeen(c); render(true); });
  else item('Mark as unread', () => { close(); marked.add(c.id); store('markedUnread', [...marked]); render(true); });
  // Open here: close its view (and hidden terminal), as "Close view" does; the chat itself keeps going.
  if (views.has(c.id)) item('Close chat', () => { close(); closeView(c.id); }, false, 'closeChat');
  if (c.state === 'working' || c.state === 'running' || c.state === 'blocked') item('Stop chat', () => act('stop', 'Stopping'));
  const remove = item('Remove from list…', () => {
    if (remove.dataset.armed) return act('remove', 'Removing');
    remove.dataset.armed = '1';
    remove.textContent = 'Click again to remove';
  }, true);
  });
}

// Types /color <name> into the chat (opening it if it isn't): Claude records it, the list picks it up.
// One of Claude Code's own commands typed into a chat (/color, /rename), in turn with the messages going in.
function slashCommand(c, line) {
  const v = viewFor(c);
  v.sending = (v.sending ?? Promise.resolve()).catch(() => {}).then(async () => {
    const t = v.term?.open ? v.term : reattach(v);
    await t.ready;
    await clearPrompt(t, v);
    await write(t, line); // typed, not pasted: a pasted line is text, not a command
    await sleep(200);
    await write(t, '\r');
  });
  return v.sending;
}

async function setChatColor(c, name) {
  await slashCommand(c, `/color ${name}`);
  say(`${chatName(c)}: ${name}`);
  setTimeout(() => refresh(), 1500);
}

// Renaming a chat, in the list or on the open chat's bar: its name becomes a text box, all of it selected; Enter (or
// clicking away) renames it in Claude Code (its own /rename), Esc keeps the name. The new name shows at once and holds
// until Claude Code reports it.
let renaming = null; // the chat being renamed: the list isn't redrawn under its text box
const renamed = new Map(); // chat id -> { name, at }
// The new names on the list as read, until Claude Code reports them (or a minute passes: then what it reports).
function applyRenames() {
  for (const c of chats) {
    const r = renamed.get(c.id);
    if (!r) continue;
    if (c.name === r.name || Date.now() - r.at > 60_000) renamed.delete(c.id);
    else c.name = r.name;
  }
}
function startRename(c, name = document.querySelector(`#projects .chat[data-id="${c.id}"] .chat-name`)) {
  if (!name?.isConnected) return;
  renaming = c.id;
  const box = el('input', 'rename');
  Object.assign(box, { value: chatName(c), maxLength: 120, spellcheck: false });
  box.setAttribute('aria-label', `New name for ${chatName(c)}`);
  name.replaceWith(box);
  box.focus();
  box.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    renaming = null;
    const next = box.value.replace(/\s+/g, ' ').trim();
    if (save && next && next !== chatName(c)) {
      renamed.set(c.id, { name: next, at: Date.now() });
      applyRenames(); // on the list as it is now (the menu's copy of the chat may be from an older read)
      play('tick');
      slashCommand(c, `/rename ${next}`).then(() => { say(`Renamed: ${next}`); setTimeout(() => refresh(), 1500); }, (e) => say(String(e), true));
    }
    box.replaceWith(name); // the bar keeps its own name; the list's row is drawn anew
    name.textContent = chatName(chats.find((x) => x.id === c.id) ?? c);
    render(true);
  };
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the list's own keys (search, arrows) stay out of it
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  box.addEventListener('blur', () => finish(true));
  for (const type of ['click', 'pointerdown', 'dblclick', 'auxclick']) box.addEventListener(type, (e) => e.stopPropagation()); // not opening or dragging the chat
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
  play('newChat');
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
  const name = $('chat-bar').querySelector('.name');
  if (name) name.textContent = chatName(c); // none while it's being renamed there
  $('chat-bar').querySelector('.pill').textContent = LABEL[c.state] ?? c.state;
  $('chat-bar').querySelector('.folder').textContent = c.cwd;
  $('chat-bar').querySelector('.folder').title = c.cwd;
  // Its context use, labeled: how much of Claude's context window the conversation takes.
  const meter = $('chat-bar').querySelector('.ctx-meter');
  meter.hidden = c.context == null;
  if (c.context != null) {
    meter.classList.toggle('high', c.context >= 80);
    meter.querySelector('.ctx-fill').style.width = `${Math.min(100, c.context)}%`;
    meter.querySelector('.ctx-pct').textContent = `${Math.round(c.context)}%`;
    meter.title = `Context: ${Math.round(c.context)}% of Claude's context window used by this chat. Near full, Claude compacts the conversation (summarizes the start).`;
  }
  const mode = views.get(c.id)?.mode;
  $('mode-chat').setAttribute('aria-pressed', String(mode === 'chat'));
  $('mode-terminal').setAttribute('aria-pressed', String(mode === 'terminal'));
  $('mode-changes').setAttribute('aria-pressed', String(mode === 'changes'));
}

// A chat's view (its chat and its hidden terminal), made the first time it's needed, shown or not: a rename or a color
// typed into a chat in the background doesn't switch to it.
function viewFor(c) {
  let v = views.get(c.id);
  if (!v) {
    const box = el('div', 'view');
    box.hidden = c.id !== current;
    $('terms').append(box);
    v = { id: c.id, box, chat: null, term: null, mode: 'chat' };
    v.chat = chatView(c, {
      notify: say,
      onTerminal: () => setMode('terminal'),
      send: (pastes, now) => sendTo(v, pastes, now),
      key: (seq) => keys(v, [seq]),
      keys: (seqs) => keys(v, seqs),
      prefs: () => settings,
      setPref: (key, value) => { settings[key] = value; saveSettings(); applySettings(); },
      suggest: (text, onList) => suggestFor(v, text, onList),
      click: (at, times) => clickAt(v, at, times),
      choose: (menu, option) => choose(v, menu, option),
    });
    box.append(v.chat.el);
    views.set(c.id, v);
    // Attached from the start, out of sight: the message box and the answer buttons type into it.
    v.term = attach(c, v);
  }
  return v;
}

function show(c) {
  current = c.id;
  if (seen) markSeen(c);
  const v = viewFor(c);
  for (const [id, other] of views) other.box.hidden = id !== c.id;
  $('empty').hidden = true;
  setMode(v.mode);
}

// The chat view, Claude's own terminal view of the same chat, or what changed in its folder (git).
function setMode(mode) {
  const v = views.get(current);
  if (!v) return;
  v.mode = mode;
  v.chat.el.hidden = mode !== 'chat';
  if (mode === 'changes' && !v.changes) {
    const c = chats.find((x) => x.id === v.id);
    v.changes = changesView(c, {
      refer: (text) => { setMode('chat'); v.chat.insert(text); }, // a clicked line, to point Claude at it
      open: (path) => invoke('open_link', { target: path, cwd: c.cwd, reveal: false }).catch((e) => say(String(e), true)),
    });
    v.box.append(v.changes.el);
  }
  if (v.changes) v.changes.el.hidden = mode !== 'changes';
  if (mode === 'changes') v.changes.refresh();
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
// Slash suggestions as Claude lists them: while the message box holds "/…", the same is typed into Claude's own
// prompt (v.mirror, kept in step by backspacing only what changed) and its list is read back off the screen.
// Typing is one at a time (v.mirroring), so fast typing can't interleave; anything sent first erases the mirror.
// The list is read three times (Claude fills it in over about a second), each only if the prompt still holds this text.
function suggestFor(v, text, onList) {
  const typed = v.mirroring = (v.mirroring ?? Promise.resolve()).then(async () => {
    const t = v.term?.open ? v.term : reattach(v);
    await t.ready;
    const prev = v.mirror ?? '';
    if (!prev && text) await clearPrompt(t, v);
    let same = 0;
    while (same < prev.length && same < text.length && prev[same] === text[same]) same++;
    if (prev.length > same || text.length > same) await write(t, '\x7f'.repeat(prev.length - same) + text.slice(same));
    v.mirror = text;
  }).catch(() => {});
  if (text) {
    typed.then(async () => {
      for (const ms of [150, 300, 700]) {
        await sleep(ms);
        if (v.mirror !== text) return;
        onList(readSlash(screenLines(v.term.term)));
      }
    });
  }
  return typed;
}

// Messages go into a chat's terminal one at a time: each waits for Claude to take the one before (keys from two sends
// interleaving would glue them or lose one).
function sendTo(v, pastes, now = false) {
  v.sending = (v.sending ?? Promise.resolve()).catch(() => {}).then(() => sendOne(v, pastes, now));
  return v.sending;
}

async function sendOne(v, pastes, now) {
  const t = v.term?.open ? v.term : reattach(v);
  await t.ready;
  await v.mirroring;
  if (v.mirror) { // the "/…" typed for suggestions: gone before the message goes
    await write(t, '\x7f'.repeat(v.mirror.length));
    v.mirror = '';
    await sleep(80);
  }
  await clearPrompt(t, v);
  for (const text of pastes) {
    await write(t, `\x1b[200~${text.replace(/\r?\n/g, '\r')}\x1b[201~`);
    await sleep(150);
  }
  // Busy, Claude can take a while to show a paste; a send pressed before it lands goes out empty and leaves the text in
  // its box, where the next message gets glued on. So: wait for the text, press, and press once more if it stays.
  const until = async (ok, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (ok()) return true; return ok(); };
  await until(() => typedPrompt(t.term), 2000);
  for (let i = 0; i < 2; i++) {
    if (now) {
      await write(t, '\x18');
      await sleep(60);
      await write(t, '\x13');
    } else {
      await write(t, '\r');
    }
    if (await until(() => !typedPrompt(t.term), 2500)) return;
  }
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
Object.defineProperty(window, '__wowTerm', { get: () => views.get(current)?.term?.term }); // tests: the open chat's hidden terminal
window.wowKeys = (seqs) => { const v = views.get(current); return v ? keys(v, seqs) : null; }; // tests: raw keys to it

async function keys(v, seqs) {
  const t = v.term?.open ? v.term : reattach(v);
  await t.ready;
  for (const seq of seqs) {
    await write(t, seq);
    await sleep(60);
  }
}

// A click on Claude's screen at [column, row] (from 1), as a mouse in its console sends it: "focused" first (Claude
// asks for focus reports and ignores the mouse until it has taken one in, as a terminal sends when clicked into: a
// moment, so it goes 300 ms ahead), the pointer moving there, then a press and a release (SGR mouse reports, which its
// buttons and mods' buttons answer). times: that many, a beat apart.
async function clickAt(v, [x, y], times = 1) {
  await keys(v, ['\x1b[I']);
  await sleep(300);
  for (let i = 0; i < times; i++) {
    await keys(v, [`\x1b[<35;${x};${y}M`, `\x1b[<0;${x};${y}M`, `\x1b[<0;${x};${y}m`]);
    await sleep(140);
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
          // No mode line but "? for shortcuts": the default mode; neither (a dialog, a busy screen): unknown, keep the last.
          v.chat.setMode(readMode(lines) || (lines.some((l) => /\?\s+for shortcuts/.test(l)) ? 'manual' : null));
          v.chat.setStatus(readStatus(lines));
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
  if (e.ctrlKey && e.key === ',') { e.preventDefault(); showSettings(); }
}, true);
document.addEventListener('contextmenu', (e) => e.preventDefault());
// The hidden terminal keeps the window's size too: Claude draws its menus for the size it's told.
new ResizeObserver(() => views.get(current)?.term?.fit.fit()).observe($('terms'));
$('refresh').onclick = () => refresh();

// Settings (⚙ or Ctrl+,), applied at start and on every change.
const REPO = 'https://github.com/FXology/WOW-Claude-Terminal';
let poller = 0;
function applySettings() {
  document.documentElement.toggleAttribute('data-shadow', settings.shadow);
  applyFrame(settings.frame);
  document.documentElement.dataset.motion = settings.motion;
  document.documentElement.style.setProperty('--avatar', `${settings.avatar}px`);
  document.documentElement.style.setProperty('--avatar-you', `url(wow/avatar-${settings.portrait}.webp)`);
  window.__TAURI__.webview?.getCurrentWebview().setZoom(settings.zoom / 100).catch(() => {});
  clearInterval(poller);
  poller = setInterval(() => { if (!document.hidden || settings.toasts) refresh(); }, settings.poll * 1000);
  for (const v of views.values()) v.chat.refreshHint();
}
// The window as a floating widget (Settings → Window): no title bar, on top of other windows, see-through around the
// frames, dragged by them, sized from its corner. Each frame keeps its own size and place (the normal window's comes
// back as it was), saved as they change. Started in the normal one, the window opens as it always has.
const WIDGET = { width: 900, height: 620, min: [600, 380] };
let frame = null; // the frame the window is in now
let saveBoundsTimer = 0;
async function saveBounds(w, which) {
  try {
    const max = which === 'window' && await w.isMaximized();
    const [p, s] = [await w.outerPosition(), await w.innerSize()]; // setSize sets the inner size, setPosition the outer
    store(`bounds:${which}`, max ? { ...stored(`bounds:${which}`, {}), max } : { x: p.x, y: p.y, w: s.width, h: s.height });
  } catch { /* not kept: it opens where it would have */ }
}
async function applyFrame(next) {
  const widget = next === 'widget';
  document.documentElement.dataset.frame = next;
  $('win-controls').hidden = $('win-grip').hidden = !widget;
  $('frame-toggle').setAttribute('aria-pressed', widget);
  // Dragged by the frames, the bars and the gaps between (only where nothing else is: buttons still click).
  for (const node of [document.body, $('sidebar'), document.querySelector('main'), document.querySelector('#sidebar > header'), $('chat-bar')]) {
    node.toggleAttribute('data-tauri-drag-region', widget);
  }
  const win = window.__TAURI__.window;
  const w = win?.getCurrentWindow();
  if (!w || next === frame) { frame = next; return; }
  // Started in the normal frame: as it opened, unless the page was reloaded with the widget's frame still on.
  if (frame === null && !widget && await w.isDecorated().catch(() => true)) { frame = next; return; }
  const was = frame;
  frame = next;
  const dpi = window.__TAURI__.dpi ?? win;
  try {
    if (was) await saveBounds(w, was);
    if (widget && await w.isMaximized()) await w.unmaximize();
    await w.setDecorations(!widget);
    await w.setShadow(!widget);
    await w.setAlwaysOnTop(widget);
    await w.setMinSize(new dpi.LogicalSize(...(widget ? WIDGET.min : [700, 400])));
    const b = stored(`bounds:${next}`, null);
    if (b?.w) {
      await w.setSize(new dpi.PhysicalSize(b.w, b.h));
      await w.setPosition(new dpi.PhysicalPosition(b.x, b.y));
    } else {
      await w.setSize(new dpi.LogicalSize(...(widget ? [WIDGET.width, WIDGET.height] : [1400, 900]))); // as tauri.conf.json opens it
      await w.center();
    }
    if (b?.max) await w.maximize();
    // Folded the old way (the window made narrower by the panel's width): given that width back, once.
    const shift = stored('chatsShift', 0);
    if (shift) {
      localStorage.removeItem('chatsShift');
      if (widget && chatsCollapsed) {
        const [p, s] = [await w.outerPosition(), await w.innerSize()];
        await w.setPosition(new dpi.PhysicalPosition(p.x - shift, p.y));
        await w.setSize(new dpi.PhysicalSize(s.width + shift, s.height));
      }
    }
  } catch (e) { say(`The window couldn't change: ${e}`, true); }
  clipChats();
}
// The widget's chats panel folded away (the arrow on the chat's left edge), for when one chat is all you need. The
// window keeps its size and place: the panel's part of it is clipped out (see-through, clicks go through), so the chat
// never moves, resizes or flickers.
let chatsCollapsed = stored('chatsCollapsed', false);
function showChatsToggle() {
  const t = $('chats-toggle');
  t.textContent = chatsCollapsed ? '›' : '‹';
  t.title = chatsCollapsed ? 'Show the chats panel' : 'Hide the chats panel: just this chat';
  t.setAttribute('aria-label', chatsCollapsed ? 'Show the chats panel' : 'Hide the chats panel');
  t.setAttribute('aria-expanded', String(!chatsCollapsed));
}
// The window shown from the chat's frame (and its shadow) rightwards while the panel is folded in the widget; whole
// otherwise. Again when the window or the page changes size (zoom too) or the look changes.
async function clipChats() {
  const root = document.documentElement;
  const on = root.dataset.frame === 'widget' && root.dataset.chats === 'collapsed';
  const invoke = window.__TAURI__.core?.invoke;
  if (!invoke) return;
  const m = document.querySelector('main').getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(root).getPropertyValue('--inset')) || 0;
  const left = Math.max(0, Math.floor((Math.min(m.left - inset, $('chats-toggle').getBoundingClientRect().left)) * devicePixelRatio));
  const radius = root.dataset.skin === 'wow' ? 0 : Math.round(10 * devicePixelRatio); // the plain card's corners
  try {
    const box = await invoke('clip_window', { left: on ? left : null, height: Math.round(innerHeight * devicePixelRatio), radius });
    if (box) root.dataset.clip = box.join(','); else delete root.dataset.clip;
  } catch (e) { say(`The window couldn't fold: ${e}`, true); }
}
addEventListener('resize', () => { if (document.documentElement.dataset.clip) clipChats(); });
async function toggleChats() {
  const root = document.documentElement;
  chatsCollapsed = !chatsCollapsed;
  if (chatsCollapsed) {
    root.dataset.chats = 'collapsed'; // the panel hidden in its place: nothing else moves
    await clipChats();
  } else {
    delete root.dataset.chats;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))); // drawn before it's shown
    await clipChats();
  }
  store('chatsCollapsed', chatsCollapsed);
  showChatsToggle();
  play('tick');
}
showChatsToggle();
$('chats-toggle').onclick = toggleChats;
// The open chat renamed on its bar: double-click its name, or the pen that shows on hovering the bar.
{
  const rename = () => { const c = chats.find((x) => x.id === current); if (c) startRename(c, $('chat-bar').querySelector('.name')); };
  $('chat-bar').querySelector('.name').addEventListener('dblclick', rename);
  $('chat-rename').onclick = rename;
}
{
  const w = window.__TAURI__.window?.getCurrentWindow();
  $('win-min').onclick = () => w?.minimize();
  $('frame-toggle').onclick = $('win-normal').onclick = () => {
    settings.frame = settings.frame === 'widget' ? 'window' : 'widget';
    saveSettings();
    applySettings();
    play('tick');
  };
  $('win-close').onclick = () => w?.close();
  $('win-grip').onpointerdown = (e) => { if (e.button === 0) { e.preventDefault(); w?.startResizeDragging('SouthEast'); } };
  // The widget's place and size, kept as they change (a restart opens it there).
  const later = () => { if (frame !== 'widget') return; clearTimeout(saveBoundsTimer); saveBoundsTimer = setTimeout(() => saveBounds(w, 'widget'), 400); };
  w?.onMoved(later);
  w?.onResized(later);
}

async function showSettings() {
  const version = await window.__TAURI__.app?.getVersion().catch(() => '');
  play('menuOpen');
  const dialog = openSettings({
    skin, setSkin: applySkin, muted, setMuted, playTick: () => play('tick'),
    sounds: { dir: soundsDir, count: Object.keys(soundFiles).length },
    apply: applySettings,
    openPath: (path) => invoke('open_link', { target: path, cwd: '', reveal: false }).catch((e) => say(String(e), true)),
    openRepo: () => invoke('open_link', { target: REPO, cwd: '', reveal: false }).catch((e) => say(String(e), true)),
    resetLayout,
    version: version ? `v${version}` : '',
  });
  dialog.addEventListener('close', () => play('menuClose'));
}
// Settings → Layout: the list as it first was: order, folds, project colors and icons forgotten.
function resetLayout() {
  order.projects = [];
  order.chats = [];
  store('order', order);
  collapsed.clear();
  store('collapsed', []);
  for (const k of Object.keys(colors)) delete colors[k];
  saveColors();
  for (const k of Object.keys(icons)) delete icons[k];
  store('projectIcons', icons);
  render(true);
}
$('settings-open').onclick = () => showSettings();
$('skin').setAttribute('aria-pressed', String(skin === 'wow'));
$('skin').onclick = () => applySkin(skin === 'wow' ? 'default' : 'wow');
$('new-chat').onclick = () => newChatAnywhere().catch((e) => say(String(e), true));
$('close-view').onclick = () => { play('closeChat'); closeView(); };
$('mode-chat').onclick = () => setMode('chat');
$('mode-terminal').onclick = () => setMode('terminal');
$('mode-changes').onclick = () => setMode('changes');

// Drag to reorder: a chat within its project, a project by its header; remembered. Pointer events, not HTML
// drag-and-drop, which Tauri's file drop takes over on Windows. Off while searching (only part of the list shows).
let swallowClick = false;
$('projects').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || query || listView === 'state') return; // by state the order comes from the projects'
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

// The view switch above the list: by project, or by state. One click; remembered.
function setListView(next) {
  listView = next;
  store('listView', next);
  $('view-project').setAttribute('aria-checked', String(next === 'project'));
  $('view-state').setAttribute('aria-checked', String(next === 'state'));
  render(true);
}
$('view-project').onclick = () => { if (listView !== 'project') { play('tick'); setListView('project'); } };
$('view-state').onclick = () => { if (listView !== 'state') { play('tick'); setListView('state'); } };
$('view-project').setAttribute('aria-checked', String(listView === 'project'));
$('view-state').setAttribute('aria-checked', String(listView === 'state'));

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
  if (!c) return;
  show(c);
  // Its link here ended (the chat fell asleep, or was restarted): attaching again wakes it, e.g. to reach it by phone.
  const v = views.get(c.id);
  if (v && !v.term?.open) reattach(v);
});

const first = await invoke('startup_chat');
await refresh();
const startChatById = first && chats.find((c) => c.id === first);
if (startChatById) show(startChatById);
applySettings(); // zoom, motion, and the list read every settings.poll seconds
