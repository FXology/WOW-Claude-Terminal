// A chat drawn from its transcript: messages, tool calls with their results, images. Links open in the browser,
// paths open on click (folders in Explorer) and show in their folder on right-click.
import { marked } from './vendor/marked.esm.js';
import DOMPurify from './vendor/purify.es.mjs';

const { invoke } = window.__TAURI__.core;

const TAIL_MS = 1500;
const MAX_PREVIEWS = 4;
const IMAGE_PATH = /\.(png|jpe?g|gif|webp|bmp)$/i;
// C:\folder\file.txt or C:/folder/file (a path with spaces is caught only inside `code`)
const WIN_PATH = /\b[A-Za-z]:[\\/][^\s"'<>|*?`]*/g;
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

/**
 * @param chat { id, sessionId, cwd, state }
 * @param hooks {
 *   notify(text, error),
 *   onTerminal(),                 show Claude's own terminal view
 *   send(pastes): Promise         paste each text into Claude's prompt, then press Enter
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
  const send = el('button', 'send', 'Send');
  send.type = 'submit';
  const row = el('div', 'composer-row');
  row.append(input, stop, send);
  const hint = el('div', 'composer-hint', 'Enter to send · Shift+Enter for a new line · paste or drop images and files');
  composer.append(chips, row, hint);
  const dock = el('div', 'dock');
  dock.append(ask, composer);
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

  function preview(path) {
    const img = el('img', 'preview');
    img.alt = path;
    img.title = `${path}\nClick: zoom · Right-click: show in folder`;
    img.onclick = () => zoom(img.src);
    img.oncontextmenu = (e) => { e.preventDefault(); open(path, true); };
    invoke('read_image', { path, cwd: chat.cwd }).then((src) => { img.src = src; }).catch(() => img.remove());
    return img;
  }

  // Paths in plain text and in inline code become links; local images in the text get a preview below it.
  function enrich(box) {
    const images = [];
    for (const img of [...box.querySelectorAll('img')]) {
      const src = img.getAttribute('src') ?? '';
      if (src.startsWith('data:image/')) continue;
      if (/^https?:/i.test(src)) img.replaceWith(Object.assign(el('a', '', img.alt || src), { href: src }));
      else { images.push(src); img.remove(); }
    }
    for (const c of box.querySelectorAll('code')) {
      if (c.closest('pre')) continue;
      const text = c.textContent.trim();
      if (WIN_PATH_WHOLE.test(text) || REL_PATH.test(text)) {
        c.classList.add('path');
        c.dataset.path = text;
        c.title = `${text}\nClick: open · Right-click: show in folder`;
        if (IMAGE_PATH.test(text.replace(/(:\d+)+$/, ''))) images.push(text);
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
        if (IMAGE_PATH.test(path)) images.push(path);
      }
      if (last === 0) continue;
      frag.append(s.slice(last));
      node.replaceWith(frag);
    }
    if (!images.length) return box;
    const wrap = el('div');
    const strip = el('div', 'previews');
    strip.append(...[...new Set(images)].slice(0, MAX_PREVIEWS).map(preview));
    wrap.append(box, strip);
    return wrap;
  }

  function markdown(text, breaks) {
    const box = el('div', 'md');
    box.innerHTML = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks }), {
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
    return markdown(text, true);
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
    const text = i.description ?? i.command ?? i.pattern ?? i.url ?? i.query ?? i.skill ?? i.prompt ?? i.questions?.[0]?.question ?? '';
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
    if (b.type === 'image') return image(b.src);
    if (b.type === 'thinking') {
      const d = el('details', 'thinking');
      d.append(el('summary', '', 'Thinking'), el('div', 'thinking-text', b.text));
      return d;
    }
    return el('span');
  }

  function nodes(entries) {
    const out = [];
    for (const e of entries) {
      const shown = e.blocks.filter((b) => b.type !== 'tool_result');
      if (shown.length) {
        const msg = el('div', `msg ${e.role}`);
        if (e.time) msg.title = new Date(e.time).toLocaleString();
        for (const b of shown) msg.append(blockNode(b, e.role));
        // A slash command, its output or "Stopped" is an event in the chat, not something you said.
        if (e.role === 'user' && [...msg.children].every((c) => c.matches('.notice, .command, .command-output, span:empty'))) {
          msg.className = 'msg event';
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

  async function first() {
    if (!chat.sessionId) {
      list.replaceChildren(el('div', 'note', 'This chat has no conversation yet.'));
      return;
    }
    try {
      const page = await invoke('chat_history', { sessionId: chat.sessionId, before: null });
      start = page.start;
      end = page.end;
      list.replaceChildren(...nodes(page.entries));
      if (!page.entries.length) list.append(el('div', 'note', 'No messages yet.'));
      older.hidden = start === 0;
      toBottom();
    } catch (e) {
      list.replaceChildren(el('div', 'note', String(e)));
    }
    timer = setInterval(follow, TAIL_MS);
  }

  async function follow() {
    if (busy || closed || root.offsetParent === null) return; // hidden: catch up when shown
    busy = true;
    try {
      const page = await invoke('chat_tail', { sessionId: chat.sessionId, from: end });
      end = page.end;
      if (page.entries.length) {
        list.querySelector(':scope > .note')?.remove();
        list.append(...nodes(page.entries));
        if (stick) toBottom();
      }
    } catch (e) {
      if (String(e) === 'reload') { // the transcript was rewritten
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
      const page = await invoke('chat_history', { sessionId: chat.sessionId, before: start });
      const height = scroller.scrollHeight;
      list.prepend(...nodes(page.entries));
      start = page.start;
      older.hidden = start === 0;
      scroller.scrollTop += scroller.scrollHeight - height; // stay on the message you were reading
    } catch (e) {
      hooks.notify(String(e), true);
    } finally {
      older.disabled = false;
    }
  };
  // ---- The message box ----
  function placeholder() {
    input.placeholder = menu ? 'Pick an answer above first' : state === 'blocked' ? 'Claude is waiting for your reply…' : 'Message Claude…';
    stop.hidden = !(state === 'working' || state === 'running');
    input.disabled = send.disabled = !!menu;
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
        invoke('read_image', { path, cwd: chat.cwd }).then((src) => { img.src = src; }).catch(() => img.remove());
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

  async function submit() {
    const text = input.value.trim();
    if ((!text && !files.length) || menu) return;
    send.disabled = true;
    try {
      // Claude turns each file path into "[Image #1]"-style text: a space keeps the message apart from it.
      await hooks.send([...files, files.length && text ? ` ${text}` : text].filter(Boolean));
      input.value = '';
      files = [];
      chips.replaceChildren();
      grow();
      stick = true;
    } catch (e) {
      hooks.notify(String(e), true);
    } finally {
      placeholder();
      input.focus();
    }
  }

  composer.onsubmit = (e) => { e.preventDefault(); submit(); };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  input.addEventListener('input', grow);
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
    setState(next) {
      state = next;
      root.dataset.state = next ?? ''; // a tool call spins only while the chat works
      placeholder();
    },
    setMenu(next) {
      if (JSON.stringify(next) !== JSON.stringify(menu)) showMenu(next);
    },
    addFiles,
    focus() { if (!input.disabled) input.focus(); },
    close() { closed = true; clearInterval(timer); },
  };
}
