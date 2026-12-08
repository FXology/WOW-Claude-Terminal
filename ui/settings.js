// The app's settings: their choices and defaults, kept in localStorage like the rest of what it remembers, and the
// dialog that changes them (⚙ in the chats panel, or Ctrl+,). Every change applies at once; app.js does the applying.

export const CHOICES = {
  zoom: [80, 90, 100, 110, 125, 150], // % of normal size
  motion: ['system', 'off'], // follow Windows' "Animation effects", or none
  enterKey: ['send', 'newline'], // what Enter does in the message box (Ctrl+Enter does the other)
  poll: [2, 4, 10, 30], // seconds between reads of the chat list
  frame: ['window', 'widget'], // a normal window, or the floating widget (no title bar, on top, see-through edges)
  avatar: [0, 32, 42, 56, 72], // px of the portraits beside the messages (WoW look); 0 hides them
  portrait: ['troll', 'shaman', 'hooded-orc', 'forsaken', 'blood-elf', 'alliance'], // yours, ui/wow/avatar-<name>.webp
};
// What each portrait shows, for its button's name.
export const PORTRAITS = { troll: 'Troll', shaman: 'Orc shaman', 'hooded-orc': 'Hooded orc', forsaken: 'Forsaken', 'blood-elf': 'Blood elf', alliance: 'Alliance knight' };
const DEFAULTS = { zoom: 100, frame: 'window', shadow: true, avatar: 42, portrait: 'troll', motion: 'system', enterKey: 'send', poll: 4, volume: 70, slash: true, extras: true, toasts: true };

function read() {
  try { return JSON.parse(localStorage.getItem('settings')) ?? {}; } catch { return {}; }
}

// Whatever is stored, only known values come out: a bad or old value falls back to its default.
export function clean(raw) {
  const s = { ...DEFAULTS };
  for (const [key, options] of Object.entries(CHOICES)) if (options.includes(raw?.[key])) s[key] = raw[key];
  if (Number.isFinite(raw?.volume)) s.volume = Math.round(Math.min(100, Math.max(0, raw.volume)));
  for (const key of ['slash', 'extras', 'toasts', 'shadow']) if (typeof raw?.[key] === 'boolean') s[key] = raw[key];
  return s;
}

export const settings = clean(read());

export function save() {
  try { localStorage.setItem('settings', JSON.stringify(settings)); } catch { /* not kept, still applies now */ }
}

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

/**
 * Opens the dialog. ctx: {
 *   skin, setSkin(skin), muted, setMuted(bool), sounds: { dir, count }, playTick(), apply(),
 *   openPath(path), openRepo(), resetLayout(), version
 * }
 */
export function openSettings(ctx) {
  document.querySelector('dialog.settings')?.remove();
  const dialog = el('dialog', 'settings');
  dialog.setAttribute('aria-label', 'Settings');
  const changed = () => { save(); ctx.apply(); };

  // One choice of several, as a row of buttons; the current one pressed.
  const seg = (options, current, label, pick) => {
    const box = el('div', 'seg');
    box.setAttribute('role', 'radiogroup');
    for (const [value, text] of options) {
      const b = el('button', '', text);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(value === current));
      b.setAttribute('aria-label', `${label}: ${text}`);
      b.onclick = () => {
        box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
        pick(value);
      };
      box.append(b);
    }
    return box;
  };
  // The portraits to pick yours from, as pictures (their names for screen readers and on hover).
  const portraits = () => {
    const box = seg(CHOICES.portrait.map((p) => [p, PORTRAITS[p]]), settings.portrait, 'Your avatar', (v) => { settings.portrait = v; changed(); });
    box.classList.add('portraits');
    box.querySelectorAll('button').forEach((b, i) => {
      b.style.backgroundImage = `url(wow/avatar-${CHOICES.portrait[i]}.webp)`;
      b.title = PORTRAITS[CHOICES.portrait[i]];
    });
    return box;
  };
  const toggle = (on, label, flip) => {
    const b = el('button', 'toggle');
    b.type = 'button';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', label);
    b.onclick = () => { const next = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(next)); flip(next); };
    return b;
  };
  const row = (label, control, note) => {
    const r = el('div', 'set-row');
    const text = el('div', 'set-label', label);
    if (note) text.append(el('div', 'set-note', note));
    r.append(text, control);
    return r;
  };
  const section = (title, ...rows) => {
    const s = el('section', 'set-section');
    s.append(el('h3', '', title), ...rows);
    return s;
  };

  const volume = el('input', 'volume');
  Object.assign(volume, { type: 'range', min: 0, max: 100, step: 5, value: settings.volume });
  volume.setAttribute('aria-label', 'Volume');
  const volumeText = el('span', 'volume-text', `${settings.volume}%`);
  volume.oninput = () => { settings.volume = Number(volume.value); volumeText.textContent = `${settings.volume}%`; save(); };
  volume.onchange = () => ctx.playTick();
  const volumeBox = el('div', 'volume-box');
  volumeBox.append(volume, volumeText);

  const folder = el('div', 'folder-box');
  const open = el('button', 'small', 'Open folder');
  open.type = 'button';
  open.onclick = () => ctx.openPath(ctx.sounds.dir);
  open.disabled = !ctx.sounds.dir;
  folder.append(el('span', 'folder-count', ctx.sounds.count ? `${ctx.sounds.count} sounds` : 'No sounds yet'), open);

  const reset = el('button', 'small danger', 'Reset…');
  reset.type = 'button';
  reset.onclick = () => {
    if (!reset.dataset.armed) { reset.dataset.armed = '1'; reset.textContent = 'Click again to reset'; return; }
    ctx.resetLayout();
    reset.textContent = 'Done';
    reset.disabled = true;
  };

  const repo = el('button', 'small', 'Project page');
  repo.type = 'button';
  repo.onclick = () => ctx.openRepo();
  const keys = el('dl', 'keys');
  const fillKeys = () => keys.replaceChildren(...[
    ['Enter', settings.enterKey === 'send' ? 'send (queued while Claude works)' : 'new line'],
    ['Ctrl+Enter', settings.enterKey === 'send' ? 'new line' : 'send (queued while Claude works)'],
    ['Shift+Enter, Ctrl+X Ctrl+S', 'send now (interrupt and carry on)'],
    ['Esc, Ctrl+C', 'stop Claude'],
    ['Shift+Tab', 'permission mode'],
    ['/', 'Claude\'s commands'],
    ['Ctrl+F', 'search chats'],
    ['Ctrl+,', 'settings'],
    ['F5', 'refresh the list'],
    ['Middle-click', 'a chat or project: open its folder'],
    ['Ctrl+wheel', 'zoom for now (Settings keeps one)'],
  ].flatMap(([k, what]) => [el('dt', '', k), el('dd', '', what)]));
  fillKeys();

  const head = el('header', 'set-head');
  const close = el('button', 'set-close', '✕');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close settings');
  close.onclick = () => dialog.close();
  head.append(el('h2', '', 'Settings'), close);

  const body = el('div', 'set-body');
  body.append(
    section('Appearance',
      row('Look', seg([['wow', '⚔ WoW'], ['default', 'Default']], ctx.skin, 'Look', (v) => ctx.setSkin(v))),
      row('Window', seg([['window', 'Normal'], ['widget', 'Floating widget']], settings.frame, 'Window', (v) => { settings.frame = v; changed(); }),
        'Floating: no title bar, on top of other windows, see-through around the frames; drag it by its frames. Each keeps its own size and place'),
      row('Widget shadow', toggle(settings.shadow, 'Widget shadow', (on) => { settings.shadow = on; changed(); }),
        'WoW look: a soft shadow under the floating widget\'s iron, to stand out from the desktop'),
      row('Zoom', seg(CHOICES.zoom.map((z) => [z, `${z}%`]), settings.zoom, 'Zoom', (v) => { settings.zoom = v; changed(); })),
      row('Avatar size', seg([[0, 'Off'], [32, 'S'], [42, 'M'], [56, 'L'], [72, 'XL']], settings.avatar, 'Avatar size', (v) => { settings.avatar = v; changed(); }),
        'The portraits beside the messages, WoW look'),
      row('Your avatar', portraits(), 'Horde, or the Alliance knight; Claude is the orc'),
      row('Animations', seg([['system', 'Like Windows'], ['off', 'Off']], settings.motion, 'Animations', (v) => { settings.motion = v; changed(); }),
        'Folding, the marks, the pickaxe')),
    section('Sounds',
      row('Game sounds', toggle(!ctx.muted, 'Game sounds', (on) => ctx.setMuted(!on)), 'WoW look only'),
      row('Volume', volumeBox),
      row('Sounds folder', folder, ctx.sounds.count ? ctx.sounds.dir : 'Put .wav files (and orc.cur) here, or install with -Sounds <folder> -Cursor')),
    section('Message box',
      row('Enter', seg([['send', 'Sends'], ['newline', 'New line']], settings.enterKey, 'Enter', (v) => { settings.enterKey = v; changed(); fillKeys(); }),
        'Ctrl+Enter does the other; Shift+Enter always sends now'),
      row('Slash suggestions', toggle(settings.slash, 'Slash suggestions', (on) => { settings.slash = on; changed(); }),
        'Typing / lists Claude\'s commands (types into its prompt to read them)'),
      row('Claude\'s extras', toggle(settings.extras, 'Claude\'s extras', (on) => { settings.extras = on; changed(); }),
        'Mods\' bands on the message box and Claude\'s status line under it; the working line always shows')),
    section('Chats list',
      row('Notifications', toggle(settings.toasts, 'Notifications', (on) => { settings.toasts = on; changed(); }),
        'A Windows notification when a chat needs you, finishes or fails while the app is in the background; a click opens it'),
      row('Refresh every', seg(CHOICES.poll.map((s) => [s, `${s} s`]), settings.poll, 'Refresh every', (v) => { settings.poll = v; changed(); })),
      row('Layout', reset, 'Order, folds, project colors and icons back to the start')),
    section('About',
      row(`WOW Claude Terminal ${ctx.version ?? ''}`.trim(), repo),
      keys),
  );
  dialog.append(head, body);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); }); // the backdrop
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
