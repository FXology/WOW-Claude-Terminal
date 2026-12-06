// A chat drawn from its transcript: messages, tool calls with their results, images. Links open in the browser,
// paths open on click (folders in Explorer) and show in their folder on right-click. Local images, videos and audio
// that the text mentions get a preview that plays.
import { marked } from './vendor/marked.esm.js';
import DOMPurify from './vendor/purify.es.mjs';
import { WIN_PATH, protectPaths } from './paths.js';

const { invoke, convertFileSrc } = window.__TAURI__.core;

const TAIL_MS = 1500;
const MAX_PREVIEWS = 8;
const IMAGE_PATH = /\.(png|jpe?g|gif|webp|bmp)$/i;
const VIDEO_PATH = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_PATH = /\.(mp3|wav|ogg|m4a|flac)$/i;
const LINE_SUFFIX = /(:\d+)+$/; // src/main.rs:120:4
const isMedia = (path) => [IMAGE_PATH, VIDEO_PATH, AUDIO_PATH].some((re) => re.test(path.replace(LINE_SUFFIX, '')));

// A path as Claude writes it, made absolute against the chat's folder (the same rule as open_link in Rust).
function resolvePath(path, cwd) {
  const clean = path.trim().replace(LINE_SUFFIX, '');
  if (/^[A-Za-z]:[\\/]/.test(clean) || clean.startsWith('\\\\') || !cwd) return clean;
  return `${cwd.replace(/[\\/]+$/, '')}\\${clean.replace(/^\.[\\/]/, '')}`;
}

// Videos play (muted, looping, like a GIF) only while they're on screen.
const onScreen = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) e.target.play?.().catch(() => {});
    else e.target.pause?.();
  }
}, { threshold: 0.4 });
// Inline code that is a whole relative path: src/main.rs, ./art/frame.png, docs\a.md:12
const REL_PATH = /^(?:\.{1,2}[\\/])?(?:[\w.@-]+[\\/])+[\w.@-]+\.[A-Za-z0-9]{1,8}(?::\d+){0,2}$/;
const WIN_PATH_WHOLE = /^[A-Za-z]:[\\/][^"<>|*?`]*$/;
const TRAILING = /[.,;:!?)\]]+$/;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function code(text) {
  return el('pre', 'code', text ?? '');
}

function zoom(src) {
  const box = el('div', 'lightbox');
  const img = el('img');
  img.src = src;
  img.alt = '';
  box.append(img);
  box.onclick = () => box.remove();
  document.body.append(box);
}

function image(src) {
  const img = el('img', 'inline-image');
  img.src = src;
  img.alt = 'Image from the chat';
  img.onclick = () => zoom(img.src);
  return img;
}

function pathLink(path, label = path) {
  const a = el('a', 'path', label);
  a.dataset.path = path;
  a.href = '#';
  a.title = `${path}\nClick: open · Right-click: show in folder`;
  return a;
}

// A tool's file as `name.ext  parent\folder`: the name is what you scan for, the full path is on hover.
function fileLink(path) {
  const parts = String(path).split(/[\\/]/).filter(Boolean);
  const box = el('span', 'tool-file');
  box.append(pathLink(path, parts.pop() ?? path));
  if (parts.length) box.append(el('span', 'tool-dir', parts.slice(-2).join('\\')));
  return box;
}

const fileName = (path) => String(path).split(/[\\/]/).pop();

// Claude's mode line ("auto mode on"; "manual" when it shows none), named as the desktop app's mode button names it.
const MODES = { manual: 'Manual', 'auto mode on': 'Auto mode', 'accept edits on': 'Accept edits', 'plan mode on': 'Plan mode', 'bypass permissions on': 'Bypass permissions' };

/**
 * @param chat { id, sessionId, cwd, state }
 * @param hooks {
 *   notify(text, error),
 *   onTerminal(),                 show Claude's own terminal view
 *   send(pastes): Promise         paste each text into Claude's prompt, then press Enter
 *   keys(seqs): Promise           press keys in turn (Claude's Ctrl+X chords)
 *   suggest(text): Promise        Claude's slash-command suggestions for "/…" ([{ name, desc }]); '' erases (onList(list) is called as the list comes)
 *   click(at, times): Promise     a mouse click on Claude's screen at [column, row] (its own and mods' buttons)
 *   key(seq): Promise             press a key in Claude's view (Esc to stop)
 *   choose(menu, option): Promise pick an option of the menu on Claude's screen
 * }
 */
export function chatView(chat, hooks) {
  const root = el('div', 'chat-view');
  const scroller = el('div', 'chat-scroll');
  const older = el('button', 'older', 'Show earlier messages');
  const list = el('div', 'messages');
  older.hidden = true;
  scroller.append(older, list);
  // Claude's working line, kept last in the conversation (before anything queued), as the desktop app draws it.
  const working = el('div', 'working-line');
  working.hidden = true;

  // What Claude asks on its screen (a question, a permission): its options as buttons.
  const ask = el('div', 'ask');
  ask.hidden = true;

  // The message box. Pasted and dropped files wait as chips and go first, each as its own paste.
  const composer = el('form', 'composer');
  const chips = el('div', 'chips');
  const input = el('textarea', 'composer-input');
  input.rows = 1;
  input.setAttribute('aria-label', 'Message to Claude');
  const stop = el('button', 'stop', 'Stop');
  stop.type = 'button';
  stop.title = 'Stop what Claude is doing (Esc in its terminal)';
  const sendNow = el('button', 'send-now', 'Send now');
  sendNow.type = 'button';
  sendNow.title = 'Interrupt Claude and send this now; it carries on from your message (Shift+Enter, or Ctrl+X Ctrl+S)';
  const send = el('button', 'send', 'Send');
  send.type = 'submit';
  const row = el('div', 'composer-row');
  row.append(input, stop, send, sendNow);
  const hint = el('div', 'composer-hint');
  // Claude's permission mode, read off its screen, as a button under the box like the desktop app's (a click = Shift+Tab).
  const modeBtn = el('button', 'mode-btn');
  modeBtn.type = 'button';
  modeBtn.hidden = true;
  modeBtn.title = 'Permission mode: click (or Shift+Tab) for the next one';
  modeBtn.onclick = () => hooks.key?.('\x1b[Z')?.catch((e) => hooks.notify(String(e), true));
  const hintText = el('span', 'hint-keys');
  // Claude's status line (model, context…), at the right of the row as the desktop app shows the model and usage.
  const statusLine = el('span', 'status-line');
  statusLine.hidden = true;
  // The keys as key caps, each with what it does (it follows Settings → Enter); the rest is in the tooltip.
  const fillHint = () => {
    const newline = hooks.prefs?.().enterKey === 'newline';
    hintText.replaceChildren(...[[newline ? 'Ctrl+Enter' : 'Enter', 'send'], ['Shift+Enter', 'send now'], ['Shift+Tab', 'mode']].map(([k, what]) => {
      const item = el('span', 'hint-item');
      item.append(el('kbd', '', k), ` ${what}`);
      return item;
    }));
  };
  fillHint();
  // Hides or shows Claude's extras (mods' bands, status line); there only while Claude's screen has some.
  const extrasToggle = el('button', 'extras-toggle');
  extrasToggle.type = 'button';
  extrasToggle.hidden = true;
  extrasToggle.onclick = () => hooks.setPref?.('extras', !extrasOn());
  hint.append(modeBtn, hintText, statusLine, extrasToggle);
  hint.title = 'Claude Code shortcuts work here: Ctrl+X Ctrl+S send now, Ctrl+X Enter queue, Ctrl+C or Esc stop, Shift+Tab permission mode';
  composer.append(chips, row, hint);
  // Slash commands: "/…" in the box lists Claude's own suggestions right above it, floating over the bands (↑↓ pick,
  // Tab completes, Enter runs).
  const slash = el('div', 'slash');
  slash.setAttribute('role', 'listbox');
  slash.setAttribute('aria-label', 'Slash commands');
  slash.hidden = true;
  // The mods' rows Claude's console shows above its prompt (read off its screen by the app), as bands stacked on the
  // message box like the desktop app's: the caveman dial, ponytail's band, anyone's others. Their buttons click Claude's.
  const status = el('div', 'claude-status');
  status.hidden = true;
  const dock = el('div', 'dock');
  composer.append(slash);
  dock.append(ask, status, composer);
  root.append(scroller, dock);

  let files = []; // paths waiting to go with the next message
  let menu = null;
  let state = chat.state;

  const cards = new Map(); // tool call id -> { card, body, media }
  const pending = new Map(); // results whose tool call isn't on screen yet (it's on an earlier page)
  let start = 0;
  let end = 0;
  let timer = null;
  let busy = false;
  let closed = false;

  const open = (target, reveal) =>
    invoke('open_link', { target, cwd: chat.cwd, reveal }).catch((e) => hooks.notify(String(e), true));

  // A local image (zooms on click), video (plays muted and loops while on screen, with controls) or audio player.
  function preview(path) {
    const clean = path.replace(LINE_SUFFIX, '');
    let media;
    let node;
    if (VIDEO_PATH.test(clean)) {
      node = media = el('video', 'preview-video');
      media.muted = true; // muted, so it may play by itself
      Object.assign(media, { loop: true, controls: true, playsInline: true, preload: 'metadata' });
      onScreen.observe(media);
    } else if (AUDIO_PATH.test(clean)) {
      node = el('div', 'preview-audio');
      media = el('audio');
      Object.assign(media, { controls: true, preload: 'metadata' });
      node.append(el('span', 'preview-name', fileName(clean)), media);
    } else {
      node = media = el('img', 'preview-image');
      media.alt = fileName(clean);
      media.onclick = () => zoom(media.src);
    }
    media.src = convertFileSrc(resolvePath(path, chat.cwd));
    node.title = `${path}\nRight-click: show in folder`;
    media.onerror = () => node.remove(); // missing, or not a type this app may show
    node.oncontextmenu = (e) => { e.preventDefault(); open(path, true); };
    return node;
  }

  // Paths in plain text, inline code and links become clickable; local media they name get a preview below.
  function enrich(box) {
    const media = [];
    for (const img of [...box.querySelectorAll('img')]) {
      const src = img.getAttribute('src') ?? '';
      if (src.startsWith('data:image/')) continue;
      if (/^https?:/i.test(src)) img.replaceWith(Object.assign(el('a', '', img.alt || src), { href: src }));
      else { media.push(src); img.remove(); }
    }
    for (const a of box.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (!/^(https?:|#)/i.test(href) && isMedia(href)) media.push(href);
    }
    for (const c of box.querySelectorAll('code')) {
      if (c.closest('pre')) continue;
      const text = c.textContent.trim();
      if (WIN_PATH_WHOLE.test(text) || REL_PATH.test(text)) {
        c.classList.add('path');
        c.dataset.path = text;
        c.title = `${text}\nClick: open · Right-click: show in folder`;
        if (isMedia(text)) media.push(text);
      }
    }
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('a, code, pre') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    for (const node of texts) {
      const s = node.data;
      const frag = document.createDocumentFragment();
      let last = 0;
      for (const m of s.matchAll(WIN_PATH)) {
        const path = m[0].replace(TRAILING, '');
        if (path.length < 4 || m.index < last) continue;
        frag.append(s.slice(last, m.index), pathLink(path));
        last = m.index + path.length;
        if (isMedia(path)) media.push(path);
      }
      if (last === 0) continue;
      frag.append(s.slice(last));
      node.replaceWith(frag);
    }
    if (!media.length) return box;
    const wrap = el('div');
    const strip = el('div', 'previews');
    // Images first, then videos, then audio players: a tidy grid whatever order the text named them in.
    const rank = (p) => [IMAGE_PATH, VIDEO_PATH, AUDIO_PATH].findIndex((re) => re.test(p.replace(LINE_SUFFIX, '')));
    strip.append(...[...new Set(media)].sort((a, b) => rank(a) - rank(b)).slice(0, MAX_PREVIEWS).map(preview));
    wrap.append(box, strip);
    return wrap;
  }

  function markdown(text, breaks) {
    const box = el('div', 'md');
    box.innerHTML = DOMPurify.sanitize(marked.parse(protectPaths(text), { gfm: true, breaks }), {
      FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select'],
      FORBID_ATTR: ['style'],
    });
    return enrich(box);
  }

  // What the user typed, or what Claude Code recorded for a slash command or shell output.
  function userText(text) {
    const command = /<command-name>([^<]*)<\/command-name>/.exec(text);
    if (command) {
      const args = /<command-args>([^<]*)<\/command-args>/.exec(text)?.[1] ?? '';
      return el('div', 'command', `${command[1]} ${args}`.trim());
    }
    const output = /<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/.exec(text);
    if (output) return output[1].trim() ? el('pre', 'command-output', output[1].trim()) : el('span');
    if (/^<(task-notification|bash-input|bash-stdout|bash-stderr|local-command)/.test(text)) {
      return el('pre', 'command-output', text.replace(/<[^>]+>/g, '').trim());
    }
    if (/^\[Request interrupted/.test(text)) return el('div', 'notice', 'Stopped');
    // Claude Code wraps a long paste in <pasted_content id=…> tags: show the text, not the wrapper.
    return markdown(text.replace(/<\/?pasted_content[^>]*>\n?/g, '').trim(), true);
  }

  function diff(before, after) {
    const box = el('div', 'diff');
    for (const line of String(before ?? '').split('\n')) box.append(el('div', 'del', `- ${line}`));
    for (const line of String(after ?? '').split('\n')) box.append(el('div', 'add', `+ ${line}`));
    return box;
  }

  function todos(items) {
    const ul = el('ul', 'todos');
    for (const t of items ?? []) {
      const mark = t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐';
      ul.append(el('li', t.status, `${mark} ${t.content ?? t.activeForm ?? ''}`));
    }
    return ul;
  }

  function subtitle(b) {
    const i = b.input ?? {};
    const path = i.file_path ?? i.notebook_path;
    if (path) return fileLink(path);
    if (b.name === 'TaskUpdate') return el('span', 'tool-sub', `task ${i.taskId}: ${String(i.status ?? 'updated').replace('_', ' ')}`);
    const text = i.subject ?? i.description ?? i.command ?? i.pattern ?? i.url ?? i.query ?? i.skill ?? i.prompt
      ?? i.questions?.[0]?.question ?? i.name ?? '';
    return text ? el('span', 'tool-sub', String(text).split('\n')[0].slice(0, 240)) : null;
  }

  function toolBody(b) {
    const i = b.input ?? {};
    if (b.name === 'Edit') return diff(i.old_string, i.new_string);
    if (b.name === 'MultiEdit') {
      const box = el('div');
      box.append(...(i.edits ?? []).map((e) => diff(e.old_string, e.new_string)));
      return box;
    }
    if (b.name === 'Write') return code(i.content);
    if (b.name === 'Bash') return code(i.command);
    if (b.name === 'TodoWrite') return todos(i.todos);
    return code(JSON.stringify(i, null, 2));
  }

  function attachResult(entry, r) {
    entry.card.classList.add(r.error ? 'failed' : 'ok');
    if (r.text) entry.body.append(el('div', 'result-label', r.error ? 'Error' : 'Result'), code(r.text));
    entry.media.append(...(r.images ?? []).map(image)); // images stay visible with the card folded
  }

  function result(r) {
    const entry = cards.get(r.id);
    if (entry) attachResult(entry, r);
    else pending.set(r.id, r);
  }

  function toolCard(b) {
    const wrap = el('div', 'tool-wrap');
    const card = el('details', 'tool');
    const head = el('summary');
    head.append(el('span', 'tool-name', b.name));
    const sub = subtitle(b);
    if (sub) head.append(sub);
    const body = el('div', 'tool-body');
    body.append(toolBody(b));
    card.append(head, body);
    const media = el('div', 'tool-media');
    wrap.append(card, media);
    const entry = { card, body, media };
    cards.set(b.id, entry);
    if (pending.has(b.id)) {
      attachResult(entry, pending.get(b.id));
      pending.delete(b.id);
    }
    return wrap;
  }

  function blockNode(b, role) {
    if (b.type === 'text') return role === 'user' ? userText(b.text) : markdown(b.text, false);
    if (b.type === 'tool_use') return toolCard(b);
    if (b.type === 'compact') {
      // Claude Code's summary when it compacted the chat: a marker, the summary folded inside.
      const d = el('details', 'notice compacted');
      d.title = 'Claude Code summarized the conversation so far to free context; open to read the summary it continues from';
      d.append(el('summary', '', 'Conversation compacted'), markdown(b.text, false));
      return d;
    }
    if (b.type === 'image') return image(b.src);
    if (b.type === 'thinking') {
      const d = el('details', 'thinking');
      d.append(el('summary', '', 'Thinking'), el('div', 'thinking-text', b.text));
      return d;
    }
    return el('span');
  }

  // When each message was sent or written: a small time on yours and on Claude's text, and a line where the day changes.
  // shortcut: "Today"/"Yesterday" are worked out when drawn, so they go stale past midnight until the chat is reopened.
  // English like the rest of the app, whatever Windows' language (24-hour, day before month): no mixed-language dates.
  const clock = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  function dayName(d) {
    const ago = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
    if (ago === 0) return 'Today';
    if (ago === 1) return 'Yesterday';
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  }
  let lastDay = ''; // the day of the last message drawn: a message on another day starts with its line

  // A message sent while Claude worked is in the transcript as "queued"; now and then it's recorded again as a turn of
  // its own right after: shown once.
  let lastQueued = '';
  const said = (e) => e.blocks.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();

  function nodes(entries) {
    const out = [];
    for (const e of entries) {
      let shown = e.blocks.filter((b) => b.type !== 'tool_result');
      if (e.role === 'user' && said(e)) {
        if (e.queued) lastQueued = said(e);
        else if (said(e) === lastQueued) shown = [];
        if (!e.queued) lastQueued = '';
      }
      if (shown.length) {
        const when = e.time && !Number.isNaN(Date.parse(e.time)) ? new Date(e.time) : null;
        if (when && when.toDateString() !== lastDay) {
          lastDay = when.toDateString();
          out.push(el('div', 'day-line', dayName(when)));
        }
        const msg = el('div', `msg ${e.role}${e.queued ? ' queued' : ''}`);
        if (when) msg.title = `${when.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}${e.queued ? ' · sent while Claude worked: it got it mid-task' : ''}`;
        for (const b of shown) msg.append(blockNode(b, e.role));
        // A slash command, its output or "Stopped" is an event in the chat, not something you said.
        if (e.role === 'user' && [...msg.children].every((c) => c.matches('.notice, .command, .command-output, span:empty'))) {
          msg.className = 'msg event';
        } else if (when && (e.role === 'user' || shown.some((b) => b.type === 'text'))) {
          const stamp = el('div', 'msg-time', clock(when));
          if (e.queued) stamp.append(el('span', 'msg-mid', 'sent mid-task'));
          msg.append(stamp);
        }
        out.push(msg);
      }
      for (const b of e.blocks) if (b.type === 'tool_result') result(b);
    }
    return out;
  }

  // Follow the end unless the reader scrolled up; images that load later push the end down, so they follow too.
  // Only scrolling up leaves the end: a scroll event can land after images grew the list, which isn't the reader.
  let stick = true;
  let lastTop = 0;
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; };
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollTop < lastTop - 2) stick = atBottom();
    else if (atBottom()) stick = true;
    lastTop = scroller.scrollTop;
  });
  // The list grows (new messages, images) and the scroller shrinks (a question card, a taller message box).
  const keepEnd = new ResizeObserver(() => { if (stick) toBottom(); });
  keepEnd.observe(list);
  keepEnd.observe(scroller);

  // Which transcript is shown: the Rust side works out the chat's current one on every read, and says "reload" when
  // the chat has moved to another (a resume) — or when one appears for a chat that had none.
  let file = '';
  const ids = () => ({ chatId: chat.id, sessionId: chat.sessionId ?? '' });

  // Sent but not in the conversation yet: grey at the end, as Claude's console shows what it has queued, until the
  // transcript has it. Sent while Claude works, it's queued (Send now, with nothing typed, sends the queue at once).
  const outbox = []; // { text, node, at }
  const squash = (s) => s.replace(/\s+/g, ' ').trim();
  function addOutbox(text, queued) {
    const node = el('div', 'msg user pending');
    node.append(el('div', 'pending-text', text), el('div', 'pending-note', queued ? 'Queued until Claude finishes. Send now sends it at once.' : 'Sending…'), el('div', 'msg-time', clock(new Date())));
    outbox.push({ text: squash(text), node, at: Date.now() });
    list.append(node);
    if (stick) toBottom();
  }
  const dropOutbox = (p) => { p.node.remove(); outbox.splice(outbox.indexOf(p), 1); };
  // The conversation has some of them now: their grey copies go; the rest stay last.
  function settle(entries) {
    for (const e of entries) {
      if (e.role !== 'user') continue;
      const said = squash(e.blocks.filter((b) => b.type === 'text').map((b) => b.text).join(' '));
      for (const p of [...outbox]) if (p.text && said.includes(p.text.slice(0, 300))) dropOutbox(p);
    }
    list.append(working, ...outbox.map((p) => p.node)); // the working line, then the queue, stay last
  }

  async function first() {
    // A long chat can take a moment (and its images longer): say so, rather than show an empty view.
    list.replaceChildren(el('div', 'note', 'Loading the conversation…'));
    try {
      const page = await invoke('chat_history', { ...ids(), before: null });
      start = page.start;
      end = page.end;
      file = page.file;
      lastDay = '';
      list.replaceChildren(...nodes(page.entries));
      if (!page.entries.length && !outbox.length) list.append(el('div', 'note', 'No messages yet.'));
      settle(page.entries);
      older.hidden = start === 0;
      toBottom();
    } catch (e) {
      file = '';
      list.replaceChildren(el('div', 'note', String(e)));
    }
    timer = setInterval(follow, TAIL_MS);
  }

  async function follow() {
    if (busy || closed || root.offsetParent === null) return; // hidden: catch up when shown
    busy = true;
    try {
      const page = await invoke('chat_tail', { ...ids(), from: end, file });
      end = page.end;
      if (page.entries.length) {
        list.querySelector(':scope > .note')?.remove();
        list.append(...nodes(page.entries));
        settle(page.entries);
        if (stick) toBottom();
      }
    } catch (e) {
      if (String(e) === 'reload') { // another transcript now, or this one rewritten
        clearInterval(timer);
        cards.clear();
        pending.clear();
        await first();
      }
    } finally {
      busy = false;
    }
  }

  older.onclick = async () => {
    older.disabled = true;
    try {
      const page = await invoke('chat_history', { ...ids(), before: start });
      const height = scroller.scrollHeight;
      const keep = lastDay; // the earlier page is drawn on its own, then goes in front
      lastDay = '';
      const added = nodes(page.entries);
      lastDay = keep;
      // The day it ends on already has its line here, at the top: one line per day.
      const top = list.firstElementChild;
      if (top?.matches('.day-line') && top.textContent === added.findLast((n) => n.matches('.day-line'))?.textContent) top.remove();
      list.prepend(...added);
      start = page.start;
      older.hidden = start === 0;
      scroller.scrollTop += scroller.scrollHeight - height; // stay on the message you were reading
    } catch (e) {
      hooks.notify(String(e), true);
    } finally {
      older.disabled = false;
    }
  };

  // ---- Claude's status strip (readStatus in menu.js says what's on its screen) ----
  let statusSig = '';
  let lastStatus = null;
  const extrasOn = () => hooks.prefs?.().extras !== false;
  const click = (at, times = 1) => hooks.click?.(at, times).catch((e) => hooks.notify(String(e), true));
  // The strip is redrawn as often as Claude's screen changes (many times a second while it works), so a button can be
  // replaced between press and release and its click lost: these act on the press; Enter/Space still click them.
  const button = (cls, label, title, onClick) => {
    const b = el('button', cls, label);
    b.type = 'button';
    if (title) b.title = title;
    b.onpointerdown = (e) => { if (e.button === 0) { e.preventDefault(); onClick(); } };
    b.onclick = (e) => { if (e.detail === 0) onClick(); }; // the keyboard's click (a mouse's was handled on the press)
    return b;
  };
  const band = (cls, ...parts) => { const b = el('div', `band ${cls}`); b.append(...parts); return b; };
  // The caveman dial: − and + click its own; a segment steps there (one click per 10%).
  function dial(c) {
    const box = band('st-dial');
    const bar = el('span', 'st-bar');
    for (let i = 1; i <= 10; i++) {
      const seg = button(i * 10 <= (c.level ?? -1) ? 'st-seg on' : 'st-seg', '', `${i * 10}%`, () => {
        const steps = (i * 10 - (c.level ?? 0)) / 10;
        if (steps) click(steps > 0 ? c.more : c.less, Math.abs(steps));
      });
      seg.setAttribute('aria-label', `Caveman talk ${i * 10}%`);
      bar.append(seg);
    }
    box.append(el('span', 'st-name', 'Caveman'),
      button('st-btn st-step', '−', 'Talk longer (−10%)', () => click(c.less)), bar,
      el('span', 'st-value', c.level == null ? 'off' : `${c.level}% ${c.band}`),
      button('st-btn st-step', '+', 'Talk shorter (+10%)', () => click(c.more)));
    return box;
  }
  // ponytail's band: its level, the numbers, its buttons; opened, the four levels and the metrics as cards.
  function ponytail(p) {
    const box = band('st-ponytail', el('span', 'st-name', 'ponytail'));
    if (p.opened) {
      const levels = el('span', 'st-levels');
      for (const l of p.levels) levels.append(button(l.current ? 'st-btn st-level on' : 'st-btn st-level', l.label, `ponytail ${l.label}`, () => click(l.at)));
      box.append(levels);
    } else {
      box.append(button('st-btn st-level on', `● ${p.level}`, 'Change ponytail\'s level', () => click(p.levelAt)));
      for (const s of p.stats) box.append(el('span', 'st-stat', s));
    }
    for (const b of p.buttons) box.append(button('st-btn', b.label, b.label === 'Hide' ? 'Hide ponytail\'s band' : `ponytail: ${b.label}`, () => click(b.at)));
    if (p.opened && p.metrics.length) { // its numbers under their labels, as cards on a line of their own
      const cards = el('div', 'st-metrics');
      cards.append(...p.metrics.map((m) => {
        const card = el('span', 'st-card');
        card.append(el('span', 'st-card-label', m.label), el('b', 'st-card-value', m.value), el('span', 'st-card-sub', m.sub));
        return card;
      }));
      box.append(cards);
    }
    return box;
  }
  // Claude's task list as one checklist: done ones ticked and dimmed, the one in progress bright, the rest to do.
  function tasks(t) {
    const box = band('st-tasks');
    const head = el('div', 'st-tasks-head');
    const meter = el('span', 'st-meter');
    meter.style.setProperty('--p', t.total ? Math.round((t.done / t.total) * 100) : 0);
    head.append(el('span', 'st-name', 'Tasks'), meter, el('span', 'st-count', `${t.done} of ${t.total} done`));
    if (t.active) head.append(el('span', 'st-count-sub', `${t.active} in progress`));
    const list = el('ul', 'st-task-list');
    for (const it of t.items) {
      const li = el('li', `st-task ${it.state}`);
      li.append(el('span', 'st-task-mark', it.state === 'done' ? '✓' : it.state === 'active' ? '◉' : '○'), el('span', 'st-task-text', it.text));
      if (it.blocked) li.append(el('span', 'st-task-blocked', `waits on ${it.blocked}`));
      list.append(li);
    }
    if (t.more) list.append(el('li', 'st-task st-task-more', `and ${t.more} more`));
    box.append(head, list);
    return box;
  }
  // Each band has its own color down its left edge, so they tell apart at a glance: the known ones fixed, anyone else's
  // one of seven from its name (acc-0…6, colored per look in CSS), so a mod keeps its color.
  // Anyone's other mod: its row as phrases (words a single space apart; a wider gap or a "[ x ]" key starts the next),
  // each clickable at its middle on Claude's screen. The first reads as the mod's name; numbers stand out.
  function generic(row) {
    const isKey = (t) => /^\[.*\]$/.test(t.text);
    const phrases = [];
    for (const t of row) {
      const prev = phrases.at(-1);
      if (!prev || t.gap || isKey(t) || isKey(prev.at(-1))) phrases.push([t]);
      else prev.push(t);
    }
    // One phrase, nothing to press: a note (Claude's, or a mod's line of text), read as text, not as a mod's name.
    if (phrases.length === 1 && !isKey(phrases[0][0])) return band('st-note', phrases[0].map((w) => w.text).join(' '));
    const box = band('st-generic', ...phrases.map((ws, i) => {
      const key = ws.length === 1 && isKey(ws[0]);
      const b = button(`st-word${key ? ' key' : i === 0 ? ' st-lead' : ''}`, '', null, () => click([Math.round((ws[0].at[0] + ws.at(-1).at[0]) / 2), ws[0].at[1]]));
      ws.forEach((w, k) => {
        if (k) b.append(' ');
        b.append(!key && /\d/.test(w.text) ? el('span', 'num', w.text) : w.text);
      });
      return b;
    }));
    let h = 0;
    for (const ch of phrases[0]?.map((w) => w.text).join(' ') ?? '') h = (h * 31 + ch.codePointAt(0)) >>> 0;
    box.classList.add(`acc-${h % 7}`);
    return box;
  }
  // A status line item; one ending in a percentage ("ctx 18%") gets a small ring, like the desktop app's usage ring.
  function statusItem(text) {
    const chip = el('span', 'st-chip');
    chip.title = text;
    const pct = /(\d{1,3})%\s*$/.exec(text);
    if (pct) {
      const ring = el('span', Number(pct[1]) >= 80 ? 'st-ring high' : 'st-ring');
      ring.style.setProperty('--p', Math.min(100, Number(pct[1])));
      chip.append(ring);
    }
    chip.append(text);
    return chip;
  }
  // The working line: the verb shimmering, then its numbers between dots (time, tokens, "Thinking"); the whole of
  // Claude's line on hover. Esc stops it here too, and so does the Stop button.
  function showWorking(w) {
    working.hidden = !w;
    if (!w) return;
    const items = w.detail.split(/\s+·\s+/).filter(Boolean).map((t) => (/thinking/i.test(t) ? 'Thinking' : t.replace(/^[↓↑]\s*/, '')));
    const parts = [el('span', 'wl-mark', '✻'), el('span', 'wl-verb', w.verb)];
    for (const t of items) parts.push(el('span', 'wl-item', t));
    working.replaceChildren(...parts);
    working.title = `${w.verb}${w.detail ? ` (${w.detail})` : ''} · Esc or Stop interrupts`;
    if (stick) toBottom();
  }
  function showStatus(s) {
    const on = extrasOn();
    const sig = JSON.stringify([s, on]);
    if (sig === statusSig) return;
    statusSig = sig;
    lastStatus = s;
    showWorking(s?.working);
    // The extras: the mods' bands above the box and the status line under it, counted for the toggle and drawn while
    // it's on. Claude's tips aren't shown: the desktop app shows none either. Its task list isn't an extra: always on top.
    const always = s?.tasks ? [tasks(s.tasks)] : [];
    const bands = [s?.caveman && dial(s.caveman), s?.ponytail && ponytail(s.ponytail), ...(s?.rows ?? []).map(generic)].filter(Boolean);
    const line = s?.status ?? [];
    const extras = bands.length + (line.length ? 1 : 0);
    extrasToggle.hidden = !extras;
    extrasToggle.textContent = on ? 'Hide extras' : `Show extras (${extras})`;
    extrasToggle.title = on ? 'Hide the mods\' bands and the status line (also in Settings → Message box)' : 'Show the mods\' bands and Claude\'s status line';
    status.replaceChildren(...always, ...(on ? bands : []));
    status.hidden = !always.length && (!on || !bands.length);
    statusLine.replaceChildren(...(on ? line.map(statusItem) : []));
    statusLine.hidden = !on || !line.length;
  }

  // ---- The message box ----
  function placeholder() {
    const busy = state === 'working' || state === 'running';
    input.placeholder = menu ? 'Pick an answer above first'
      : state === 'blocked' ? 'Claude is waiting for your reply…'
      : busy ? 'Claude is working… type to queue a message'
      : state === 'done' ? 'Your turn: message Claude…'
      : 'Message Claude…';
    stop.hidden = sendNow.hidden = !(state === 'working' || state === 'running');
    send.title = stop.hidden ? '' : 'Send when Claude finishes what it is doing (queued)';
    input.disabled = send.disabled = sendNow.disabled = !!menu;
  }

  function grow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 220)}px`;
  }

  function addFiles(paths) {
    for (const path of paths) {
      if (files.includes(path)) continue;
      files.push(path);
      const chip = el('span', 'chip');
      chip.title = path;
      if (IMAGE_PATH.test(path)) {
        const img = el('img');
        img.alt = '';
        img.src = convertFileSrc(path);
        img.onerror = () => img.remove();
        chip.append(img);
      }
      const remove = el('button', 'chip-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove ${fileName(path)}`);
      remove.onclick = () => { files = files.filter((f) => f !== path); chip.remove(); };
      chip.append(el('span', 'chip-name', fileName(path)), remove);
      chips.append(chip);
    }
    input.focus();
  }

  // `now`: Claude's "send now" (Ctrl+X Ctrl+S): the draft and anything queued go at once, steering the running turn.
  async function submit(now = false) {
    const text = input.value.trim();
    if (menu) return;
    if (!text && !files.length) {
      if (!now) return;
      hooks.keys(['\x18', '\x13']).catch((e) => hooks.notify(String(e), true)); // send what's queued
      for (const p of outbox) p.node.querySelector('.pending-note').textContent = 'Sending now…';
      return;
    }
    const queued = !now && (state === 'working' || state === 'running');
    send.disabled = sendNow.disabled = true;
    clearTimeout(slashTimer);
    slashSeq++; // a list still coming is for text that's gone
    showPicks([]);
    mirrored = false; // sending erases it
    // Claude turns each file path into "[Image #1]"-style text: a space keeps the message apart from it.
    const pastes = [...files, files.length && text ? ` ${text}` : text].filter(Boolean);
    const sentFiles = files;
    // The box empties at once and the message shows grey, so the next one can be typed while this one goes (they go
    // one after another); a send can take a moment, as it waits for Claude to take it.
    if (now) for (const p of outbox) p.node.querySelector('.pending-note').textContent = 'Sending now…'; // the queue goes too
    if (text) addOutbox(text, queued);
    const mine = text ? outbox.at(-1) : null;
    input.value = '';
    files = [];
    chips.replaceChildren();
    grow();
    stick = true;
    try {
      await hooks.send(pastes, now);
    } catch (e) {
      hooks.notify(String(e), true);
      // Not sent: back in the box (unless something new is typed there) instead of lost.
      if (mine && outbox.includes(mine)) dropOutbox(mine);
      if (!input.value) { input.value = text; grow(); }
      if (!files.length) addFiles(sentFiles);
    } finally {
      placeholder();
      input.focus();
    }
  }

  composer.onsubmit = (e) => { e.preventDefault(); submit(); };

  let picks = [];
  let picked = 0;
  let slashTimer = 0;
  let slashSeq = 0;
  let mirrored = false; // Claude's prompt holds the "/…" typed for suggestions
  function showPicks(list) {
    picks = list;
    picked = Math.min(picked, Math.max(0, list.length - 1));
    slash.hidden = !list.length;
    slash.replaceChildren(...list.map((p, i) => {
      const b = el('button', i === picked ? 'slash-item picked' : 'slash-item');
      b.type = 'button';
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(i === picked));
      b.append(el('span', 'slash-name', p.name), el('span', 'slash-desc', p.desc));
      b.title = `${p.name}  ${p.desc}`;
      b.onpointerdown = (e) => e.preventDefault(); // the box keeps the focus
      b.onclick = () => { picked = i; usePick(true); };
      return b;
    }));
  }
  function updateSlash() {
    clearTimeout(slashTimer);
    const on = hooks.prefs?.().slash !== false; // Settings → Slash suggestions
    const text = on && /^\/\S*$/.test(input.value) ? input.value : '';
    if (!text) showPicks([]);
    if (!text && !mirrored) return;
    mirrored = !!text;
    slashTimer = setTimeout(() => {
      const seq = ++slashSeq;
      let first = true;
      hooks.suggest(text, (list) => {
        if (seq !== slashSeq) return; // for text that has changed since
        if (first) picked = 0;
        first = false;
        showPicks(list);
      });
    }, text ? 90 : 0);
  }
  function usePick(run) {
    const p = picks[picked];
    if (!p) return;
    input.value = run ? p.name : `${p.name} `; // Tab: the command, then its arguments if it takes any
    grow();
    showPicks([]);
    if (run) submit(); else updateSlash();
  }
  // Claude Code's own shortcuts, as in its terminal. Ctrl+X starts a chord (as Claude's does) unless text is selected,
  // where it cuts as usual; Ctrl+C interrupts only while Claude works (at an idle prompt, twice, Claude would exit).
  let chord = 0;
  const pass = (seqs) => hooks.keys(seqs).catch((err) => hooks.notify(String(err), true));
  const ctrlCode = (key) => (/^[a-z]$/i.test(key) ? String.fromCharCode(key.toLowerCase().charCodeAt(0) - 96) : null);
  input.addEventListener('keydown', (e) => {
    if (picks.length && !slash.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        picked = (picked + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length;
        return showPicks(picks);
      }
      if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); return usePick(false); }
      if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.isComposing) { e.preventDefault(); return usePick(true); }
      if (e.key === 'Escape') { e.preventDefault(); return showPicks([]); }
    }
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
    const selected = input.selectionStart !== input.selectionEnd;
    if (chord && Date.now() - chord < 3000 && (ctrl || e.key === 'Enter')) {
      chord = 0;
      e.preventDefault();
      if (e.key === 'Enter') return submit(); // Ctrl+X Enter: queue, what Enter does here
      if (e.key.toLowerCase() === 's') return submit(true); // Ctrl+X Ctrl+S: send now
      const code = ctrlCode(e.key);
      if (code && !'eg'.includes(e.key.toLowerCase())) pass(['\x18', code]); // Ctrl+X Ctrl+K, Ctrl+X Ctrl+B…; never the external editor
      return;
    }
    if (!['Control', 'Shift', 'Alt'].includes(e.key)) chord = 0;
    if (ctrl && e.key.toLowerCase() === 'x' && !selected) { e.preventDefault(); chord = Date.now(); return; }
    const enterSends = hooks.prefs?.().enterKey !== 'newline'; // Settings → Enter; Ctrl+Enter does the other
    const newLine = () => { input.setRangeText('\n', input.selectionStart, input.selectionEnd, 'end'); grow(); };
    if (ctrl && e.key === 'Enter') {
      e.preventDefault();
      return enterSends ? newLine() : submit();
    }
    if (e.shiftKey && !e.ctrlKey && !e.altKey && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); return submit(true); }
    if (ctrl && e.key.toLowerCase() === 'c' && !selected && (state === 'working' || state === 'running')) { e.preventDefault(); return pass(['\x03']); }
    if (e.shiftKey && e.key === 'Tab') { e.preventDefault(); return pass(['\x1b[Z']); }
    if (e.key === 'Escape' && (menu || state === 'working' || state === 'running')) { e.preventDefault(); return pass(['\x1b']); }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.isComposing) { e.preventDefault(); return enterSends ? submit() : newLine(); }
  });
  input.addEventListener('input', () => { grow(); updateSlash(); });
  input.addEventListener('paste', (e) => {
    const images = [...(e.clipboardData?.items ?? [])].filter((i) => i.type.startsWith('image/')).map((i) => i.getAsFile());
    if (!images.length) return; // text pastes as usual
    e.preventDefault();
    for (const file of images) {
      const reader = new FileReader();
      reader.onload = () => invoke('save_image', { dataUrl: reader.result }).then((path) => addFiles([path])).catch((err) => hooks.notify(String(err), true));
      reader.readAsDataURL(file);
    }
  });
  stop.onclick = () => hooks.key('\x1b').catch((e) => hooks.notify(String(e), true));
  sendNow.onclick = () => submit(true);

  function showMenu(next) {
    menu = next;
    ask.hidden = !menu;
    placeholder();
    if (!menu) return ask.replaceChildren();
    const buttons = el('div', 'ask-options');
    for (const option of menu.options) {
      const b = el('button', option.n === menu.selected ? 'ask-option selected' : 'ask-option', `${option.n}. ${option.label}`);
      if (option.detail) b.append(el('span', 'ask-detail', option.detail));
      b.type = 'button';
      b.onclick = async () => {
        buttons.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try { await hooks.choose(menu, option); } catch (e) { hooks.notify(String(e), true); }
      };
      buttons.append(b);
    }
    const other = el('button', 'ask-terminal', 'Answer in the terminal');
    other.type = 'button';
    other.onclick = () => hooks.onTerminal();
    ask.replaceChildren(el('div', 'ask-label', 'Claude asks'), el('div', 'ask-question', menu.question || 'Pick one:'), buttons, other);
  }

  root.addEventListener('click', (e) => {
    const link = e.target.closest('a, .path');
    if (!link) return;
    e.preventDefault(); // also keeps a path in a tool card's title from folding the card
    const target = link.dataset.path ?? link.getAttribute('href');
    if (target && target !== '#') open(target, false);
  });
  root.addEventListener('contextmenu', (e) => {
    const link = e.target.closest('.path');
    if (!link) return;
    e.preventDefault();
    open(link.dataset.path, true);
  });

  first();
  placeholder();
  return {
    el: root,
    refreshHint() { fillHint(); showStatus(lastStatus); }, // after a settings change
    setState(next) {
      state = next;
      root.dataset.state = next ?? ''; // a tool call spins only while the chat works
      placeholder();
      // Idle again and still not in the conversation after a while: Claude dropped or reworded it; stop showing it.
      if (next !== 'working' && next !== 'running') {
        setTimeout(() => { for (const p of [...outbox]) if (Date.now() - p.at > 20_000) dropOutbox(p); }, 20_000);
      }
    },
    setColor(hex) {
      root.toggleAttribute('data-color', !!hex);
      if (hex) root.style.setProperty('--chat', hex);
    },
    setMode(mode) {
      if (mode == null) return; // not on Claude's screen just now: keep the last one
      const key = mode.toLowerCase();
      modeBtn.textContent = MODES[key] ?? mode.replace(/\s+on$/i, '').replace(/^./, (c) => c.toUpperCase());
      modeBtn.hidden = !mode;
      modeBtn.classList.toggle('risky', /auto|bypass|dangerous/.test(key)); // warning-coloured, as the desktop app does
    },
    // While Claude's prompt holds the "/…" typed for suggestions, its screen shows its command list, not the mods'
    // bands: the bands stay as they were.
    setStatus(next) { if (!mirrored) showStatus(next); },
    setMenu(next) {
      if (JSON.stringify(next) !== JSON.stringify(menu)) showMenu(next);
    },
    addFiles,
    focus() { if (!input.disabled) input.focus(); },
    insert(text) { // at the cursor, as if typed (the Changes tab's clicked lines)
      input.focus();
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end');
      input.dispatchEvent(new Event('input'));
    },
    close() { closed = true; clearInterval(timer); },
  };
}
