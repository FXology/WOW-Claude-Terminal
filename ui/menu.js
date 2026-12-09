// A menu on Claude's screen (a question, a permission): options numbered 1, 2, 3… with one marked ❯, and the
// lines just above them as the question. Null when the screen shows no menu.
// shortcut: read off the screen text, since Claude Code has no API for its dialogs; a redesign of its menus can hide
// the buttons (the Terminal tab still works). Switch if Claude Code exposes pending questions.
const unbox = (line) => line.replace(/[│┃╭╮╰╯]/g, ' ');

// The permission mode Claude shows under its prompt ("⏵⏵ auto mode on (shift+tab to cycle)"), or '' when it shows
// none (the default mode). Read from the bottom up: that line is the last of the screen.
export function readMode(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /([A-Za-z][A-Za-z ]*? on)\s*\(shift\+tab to cycle\)/i.exec(lines[i]);
    if (m) return m[1].trim();
  }
  return '';
}

// The slash-command suggestions Claude lists above its prompt while "/…" is typed there: "  ❯ /name   description"
// (its highlighted one) or "    /name   description", a long description wrapping onto deeply indented lines.
// [{ name, desc }], nearest the prompt last as on screen; [] when there are none.
export function readSlash(lines) {
  const prompt = lines.findLastIndex((l) => /^❯\s\//.test(l)); // \s: Claude puts a no-break space after its ❯
  if (prompt < 0) return [];
  const item = /^ {2}(?:❯\s| {2})(\/\S+)\s{2,}(\S.*?)\s*$/;
  const more = /^ {20,}\S/;
  let end = prompt - 1;
  while (end >= 0 && end > prompt - 6 && !item.test(lines[end]) && !more.test(lines[end])) end--;
  let start = end;
  while (start > 0 && (item.test(lines[start - 1]) || more.test(lines[start - 1]))) start--;
  const out = [];
  for (let i = start; i <= end && i >= 0; i++) {
    const m = item.exec(lines[i]);
    if (m) out.push({ name: m[1], desc: m[2] });
    else if (out.length && more.test(lines[i])) out.at(-1).desc += ` ${lines[i].trim()}`;
  }
  return out;
}

// What Claude shows around its prompt besides the prompt: the working line ("✻ Befuddling… (21s · ↓ 1.7k tokens …)"),
// a tip, mods' rows above it, and the status line under it. Any mod's row comes back as words with their cells
// (rows), so anyone's setup shows and its buttons can be clicked; two get a richer reading: the caveman dial and
// ponytail's band (compact or opened). Cells are [column, row] counted from 1, for a mouse click there.
// shortcut: read off the screen like the menus; what it can't place is still in the Terminal tab.
const SPIN = /^\s*[✻✶✳✢·*✽✱⏺]\s+([A-Z][\w'-]*…)\s*(?:\((.*)\))?\s*$/;
const TIP = /^\s*[└⎿]\s+Tip:\s*(.+?)\s*$/;
// Claude's task list, as Claude Code draws it: ✔ done, ◼ in progress, ◻ open (√ ■ □ where the font lacks them; ☐ ☒ the
// older to-do list); the first under the working line after a "⎿"; "… +3 tasks (1 open, 2 done)" for those not shown.
const TASK = /^\s*(?:⎿\s*)?([✓✔☑☒√■◼▪□◻☐])\s+(.+?)\s*$/;
const MORE = /^\s*(?:⎿\s*)?(?:…|\.\.\.)\s*\+(\d+)\s+(?:more\s+)?(tasks?|pending|open|done|completed|in progress)\b\s*(?:\((.*)\))?\s*$/i;
const HEAD = /^\s*(\d+)\/(\d+)\s+tasks?\s+done\b(?:\s*·\s*(\d+)\s+in progress)?/i;
const isTask = (line) => TASK.test(line) || MORE.test(line) || HEAD.test(line);
const words = (line, y) => [...line.matchAll(/\S+(?: \S+)*/g)].map((m) => ({ text: m[0], at: [m.index + 1, y + 1], w: m[0].length }));
const center = (t) => [t.at[0] + Math.floor(t.w / 2), t.at[1]];
// A row as words ("[ x ]" kept whole, as buttons are drawn), each with the cell to click it and whether a gap leads it.
const rowOf = (line, y) => [...line.matchAll(/\[[^\]]{0,16}\]|\S+/g)].map((m, i, all) => ({
  text: m[0],
  at: [m.index + 1 + Math.floor(m[0].length / 2), y + 1],
  gap: i > 0 && m.index - (all[i - 1].index + all[i - 1][0].length) >= 2,
}));

export function readStatus(lines) {
  const p = lines.findLastIndex((l) => /^❯/.test(l));
  if (p < 1) return null;
  // The region around the prompt: up from the prompt box's top edge until the conversation (a message of Claude's,
  // what you said, a tool's output, a finished turn's line), two blank lines in a row, or the working line, its top.
  const above = [];
  let blanks = 0;
  for (let y = p - 2; y >= 0 && y >= p - 30; y--) {
    const line = lines[y];
    if (!line.trim()) { if (++blanks >= 2) break; continue; }
    blanks = 0;
    if (!TIP.test(line) && !isTask(line)) {
      if (/^\s*(❯|⎿|└)/.test(line)) break;
      // Claude's message goes on under its "● " indented two spaces: the conversation (its slash list, "  /clear …", isn't)
      if (/^ {2}[^\s└⎿/]/.test(line)) break;
      if (/^\s*[●⏺]\s/.test(line) && !/^\s*●\s+(off|lite|full|ultra)\b/.test(line) && !/\S {3,}\S/.test(line)) break;
      if (/^\s*[✻✶✳✢·*✽✱]\s/.test(line) && !SPIN.test(line)) break;
    }
    above.push([y, line]);
    if (SPIN.test(line)) break;
  }
  const used = new Set();
  const out = { working: null, tip: null, tasks: null, caveman: null, ponytail: null, rows: [], status: [] };
  for (const [y, line] of above) {
    const m = SPIN.exec(line);
    if (m && !out.working) { out.working = { verb: m[1], detail: (m[2] ?? '').trim() }; used.add(y); }
    const tip = TIP.exec(line);
    if (tip && !out.tip) { out.tip = tip[1]; used.add(y); }
  }
  // Claude's task list, from its top: "2/4 tasks done · 1 in progress" when it's shown on its own (none while Claude
  // works), a line per task, a long one going on indented underneath, then "… +3 tasks (1 open, 2 done)". The counts
  // come from the head, or else from the lines and the "+3".
  for (const [y, line] of [...above].reverse()) {
    const head = HEAD.exec(line);
    if (out.tasks || (!head && !TASK.test(line))) continue;
    const items = [];
    let more = null;
    for (let ty = head ? y + 1 : y; ty < p - 1; ty++) {
      const task = TASK.exec(lines[ty]), rest = MORE.exec(lines[ty]);
      if (task) {
        const blocked = /\s+›\s+blocked by\s+(.+)$/.exec(task[2]);
        items.push({ state: /[✓✔☑☒√]/.test(task[1]) ? 'done' : /[■◼▪]/.test(task[1]) ? 'active' : 'todo', text: blocked ? task[2].slice(0, blocked.index) : task[2], blocked: blocked?.[1] ?? null });
      } else if (rest) {
        // "(1 in progress, 2 open)", or one kind alone: "(open)"; the older list's "+3 pending" says it on the line.
        const kinds = rest[3] ?? rest[2];
        const n = (kind) => Number(new RegExp(`(\\d+)\\s+${kind}`).exec(kinds)?.[1] ?? (new RegExp(`^\\s*${kind}\\s*$`).test(kinds) ? rest[1] : 0));
        more = { count: Number(rest[1]), active: n('in progress'), open: n('open') + n('pending'), done: n('done') + n('completed') };
        used.add(ty);
        break;
      } else if (items.length && /^\s{3,}\S/.test(lines[ty]) && !/^\s*(Caveman\b|●)/.test(lines[ty])) items.at(-1).text += ` ${lines[ty].trim()}`;
      else break;
      used.add(ty);
    }
    if (!items.length && !head) continue;
    used.add(y);
    const count = (state) => items.filter((t) => t.state === state).length;
    out.tasks = head
      ? { done: Number(head[1]), total: Number(head[2]), active: Number(head[3] ?? 0), items, more: more?.count ?? 0 }
      : { done: count('done') + (more?.done ?? 0), total: items.length + (more?.count ?? 0), active: count('active') + (more?.active ?? 0), items, more: more?.count ?? 0 };
  }
  // The caveman dial: "Caveman [ - ] ▰▰▰▱▱ 30% brief [ + ]", or as it's drawn now, with [ sub ] and [ add ].
  const middle = (m, y) => [m.index + 1 + Math.floor(m[0].length / 2), y + 1];
  for (const [y, line] of above) {
    const less = /\[\s*(?:[−-]|sub)\s*\]/.exec(line);
    const more = /\[\s*(?:\+|add)\s*\]/.exec(line);
    if (/^\s*Caveman\b/.test(line) && less && more && more.index > less.index && !out.caveman) {
      const pct = /(\d{1,3})%\s+(\S+)/.exec(line.slice(less.index, more.index));
      out.caveman = { level: pct ? Number(pct[1]) : null, band: pct ? pct[2] : 'off', less: middle(less, y), more: middle(more, y) };
      used.add(y);
    }
  }
  // ponytail's band: "● full  $0.17  last $0.17  3s … Review  Audit  Board  Details [-]", or opened: a row of levels and
  // buttons, then cost / tokens / agent time (/ reuse) under their labels.
  const BUTTON = /^(?:Copy|Review|Audit|Board|Details|Compact|\[-\])$/;
  for (const [y, line] of above) {
    if (out.ponytail) break;
    const compact = /^\s*●\s+(off|lite|full|ultra)\b/.exec(line);
    const opened = /^\s*(?:\[ )?off(?: \])?\s+(?:\[ )?lite\b.*\bultra\b/.test(line);
    if (!compact && !opened) continue;
    // Runs of single-spaced words split into buttons only when every word is one ("Details [-]"); "last $0.17" stays.
    const parts = words(line, y).flatMap((t) => {
      const each = [...t.text.matchAll(/\S+/g)].map((m) => ({ text: m[0], at: [t.at[0] + m.index, t.at[1]], w: m[0].length }));
      return each.every((s) => BUTTON.test(s.text)) ? each : [t];
    });
    const buttons = parts.filter((t) => BUTTON.test(t.text)).map((t) => ({ label: t.text === '[-]' ? 'Hide' : t.text, at: center(t) }));
    used.add(y);
    if (compact) {
      const level = parts.find((t) => t.text.startsWith('●'));
      out.ponytail = { level: compact[1], levelAt: level && center(level), stats: parts.filter((t) => t !== level && !BUTTON.test(t.text)).map((t) => t.text), buttons, opened: false };
    } else {
      const levels = [...line.matchAll(/(\[ )?\b(off|lite|full|ultra)\b( \])?/g)]
        .filter((m) => m.index < (parts.find((t) => BUTTON.test(t.text))?.at[0] ?? Infinity))
        .map((m) => ({ label: m[2], current: !!m[1], at: [m.index + (m[1] ? 2 : 0) + 1 + Math.floor(m[2].length / 2), y + 1] }));
      // Metrics: a row of labels, the values under them, then their details; columns where the labels start.
      const head = above.find(([hy, l]) => hy > y && /\bcost\b/.test(l) && /\btokens\b/.test(l));
      const metrics = [];
      if (head) {
        const cols = words(head[1], head[0]);
        const at = (row) => cols.map((c, i) => (row ?? '').slice(c.at[0] - 1, cols[i + 1] ? cols[i + 1].at[0] - 1 : undefined).trim());
        const values = at(lines[head[0] + 1]);
        const subs = at(lines[head[0] + 2]);
        cols.forEach((c, i) => metrics.push({ label: c.text, value: values[i], sub: subs[i] }));
        for (const k of [0, 1, 2]) used.add(head[0] + k);
      }
      out.ponytail = { level: levels.find((l) => l.current)?.label ?? '', levels, buttons, metrics, opened: true };
    }
  }
  // Every other row there (anyone's mods), top to bottom; rules drawn inside a band are left out, and so is Claude's own
  // list of slash commands ("/clear   Start a new session…"), shown while "/…" is in its prompt.
  out.rows = above.filter(([y, l]) => !used.has(y) && !/^[\s─━═—-]+$/.test(l) && !/^\s*\/[\w:.-]+(\s{2,}\S|\s*$)/.test(l)).reverse().map(([y, l]) => rowOf(l, y));
  // The status line under the prompt box (not the mode line, Claude's own).
  for (let y = p + 2; y < lines.length; y++) {
    const l = lines[y].trim();
    if (!l || /shift\+tab to cycle|\? for shortcuts/.test(l)) continue;
    out.status.push(...l.split(/\s+·\s+/));
  }
  return out;
}

export function readMenu(lines) {
  const options = [];
  lines.forEach((line, i) => {
    const text = unbox(line);
    const m = /^\s*(❯|›)?\s*(\d{1,2})\.\s+(\S.*?)\s*$/.exec(text);
    if (m) options.push({ i, n: Number(m[2]), label: m[3], marked: !!m[1], col: text.indexOf(m[3]) });
  });
  // The last run numbered 1, 2, 3… (lines between options, like descriptions, are fine)
  let run = [];
  for (const o of options) {
    if (o.n === 1) run = [o];
    else if (run.length && o.n === run.at(-1).n + 1) run.push(o);
  }
  const marked = run.find((o) => o.marked);
  if (run.length < 2 || !marked) return readPlain(lines); // a numbered list in Claude's text has no ❯
  const question = [];
  for (let i = run[0].i - 1; i >= 0 && question.length < 8; i--) {
    const text = lines[i].replace(/[│┃╭╮╰╯]/g, ' ').trim();
    if (text && /^[─━═\-\s]+$/.test(text)) break; // the dialog's top edge
    if (!text) {
      if (question.length) break;
      continue;
    }
    question.unshift(text);
  }
  // An option's description: the lines right under it, indented to its text (two at most).
  const detail = (o, k) => {
    const out = [];
    for (let i = o.i + 1; i < (run[k + 1]?.i ?? lines.length) && out.length < 2; i++) {
      const text = unbox(lines[i]);
      const indent = text.search(/\S/);
      if (indent < 0 || indent < o.col - 1 || /^[─━═\-\s]+$/.test(text)) break;
      out.push(text.trim());
    }
    return out.join(' ');
  };
  return {
    question: question.join('\n'),
    selected: marked.n,
    options: run.map((o, k) => ({ n: o.n, label: o.label, detail: detail(o, k) })),
  };
}

// Options without numbers, as the folder-trust question shows them ("❯ No, exit" over "  Yes, I trust this folder"):
// only right above its "Enter to confirm" line, so the prompt's own ❯ is never taken for one. They get numbers here,
// in screen order, which is what choose() counts arrow presses by. The question: everything up to the dialog's top edge.
function readPlain(lines) {
  const foot = lines.findLastIndex((l) => /Enter to (confirm|select)/.test(l));
  let end = foot - 1;
  while (end >= 0 && !lines[end].trim()) end--;
  const options = [];
  for (let i = end; i >= 0 && lines[i].trim(); i--) {
    const text = unbox(lines[i]);
    const m = /^\s*([❯›>])?\s*(\S.*?)\s*$/.exec(text);
    options.unshift({ i, label: m[2], marked: !!m[1], col: text.indexOf(m[2]) });
  }
  const marked = options.findIndex((o) => o.marked);
  if (foot < 0 || options.length < 2 || marked < 0 || options.filter((o) => o.marked).length > 1
    || options.some((o) => o.col !== options[0].col)) return null;
  const paragraphs = [[]];
  for (let i = options[0].i - 1; i >= 0; i--) {
    const text = unbox(lines[i]).trim();
    if (/^[─━═\-]+$/.test(text)) break; // the dialog's top edge
    if (text) paragraphs[0].unshift(text);
    else if (paragraphs[0].length) paragraphs.unshift([]);
  }
  return {
    question: paragraphs.filter((p) => p.length).map((p) => p.join(' ')).join('\n'),
    selected: marked + 1,
    options: options.map((o, k) => ({ n: k + 1, label: o.label, detail: '' })),
  };
}
