// The Changes tab: what changed in the chat's folder since the last commit (git), file by file. A click on a line puts
// "path:line" in the message box, to point Claude at it.

const MAX_LINES = 600; // per file; the rest is one "more lines" note

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

// A unified diff (git's) as files: [{ path, status, add, del, lines: [{ kind: hunk|add|del|ctx|note, text, line }] }].
// line: the line's number in the new file (an added or kept line), or in the old one (a removed line).
export function parseDiff(text) {
  const files = [];
  let f = null;
  let oldNo = 0;
  let newNo = 0;
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) {
      f = { path: head[2], status: 'modified', add: 0, del: 0, lines: [] };
      files.push(f);
      continue;
    }
    if (!f) continue;
    if (!f.lines.length) { // the file's header lines
      if (/^new file/.test(line)) { f.status = 'added'; continue; }
      if (/^deleted file/.test(line)) { f.status = 'deleted'; continue; }
      if (/^rename from /.test(line)) { f.status = 'renamed'; f.from = line.slice(12); continue; }
      if (/^(index |old mode|new mode|similarity|rename to|--- |\+\+\+ )/.test(line)) continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      f.lines.push({ kind: 'hunk', text: line, line: newNo });
    } else if (line.startsWith('+')) {
      f.add++;
      f.lines.push({ kind: 'add', text: line, line: newNo++ });
    } else if (line.startsWith('-')) {
      f.del++;
      f.lines.push({ kind: 'del', text: line, line: oldNo++ });
    } else if (line.startsWith(' ')) {
      f.lines.push({ kind: 'ctx', text: line, line: newNo++ });
      oldNo++;
    } else if (line && !line.startsWith('\\')) {
      f.lines.push({ kind: 'note', text: line }); // "Binary files differ", "Too big to show"
    }
  }
  return files;
}

/**
 * @param chat { cwd }
 * @param hooks { refer(text): put text in the message box, open(path): open a file }
 */
export function changesView(chat, hooks) {
  const { invoke } = window.__TAURI__.core;
  const root = el('div', 'changes-view');
  const head = el('div', 'changes-head');
  const title = el('span', 'changes-title');
  const again = el('button', 'small', 'Refresh');
  again.type = 'button';
  again.onclick = () => refresh();
  head.append(title, again);
  const list = el('div', 'changes-list');
  root.append(head, list);

  function fileBox(f, top, open) {
    const box = el('details', `changed ${f.status}`);
    box.open = open;
    const sum = el('summary');
    const name = el('a', 'path', f.path);
    name.href = '#';
    name.title = `${f.from ? `${f.from} → ` : ''}${f.path}\nClick: open`;
    name.onclick = (e) => { e.preventDefault(); hooks.open(`${top}/${f.path}`); };
    sum.append(el('span', 'changed-status', f.status[0].toUpperCase()), name, el('span', 'changed-add', `+${f.add}`), el('span', 'changed-del', `−${f.del}`));
    const diff = el('div', 'diff');
    for (const l of f.lines.slice(0, MAX_LINES)) {
      const row = el('div', l.kind, l.text);
      if (l.line) {
        row.title = `${f.path}:${l.line}: click to mention it to Claude`;
        row.onclick = () => hooks.refer(`${f.path}:${l.line} `);
      }
      diff.append(row);
    }
    if (f.lines.length > MAX_LINES) diff.append(el('div', 'note', `${f.lines.length - MAX_LINES} more lines`));
    box.append(sum, diff);
    return box;
  }

  async function refresh() {
    title.textContent = 'Reading changes…';
    again.disabled = true;
    try {
      const c = await invoke('git_changes', { cwd: chat.cwd });
      if (!c.repo) {
        title.textContent = 'Not a git repository';
        list.replaceChildren(el('div', 'note', `${chat.cwd} isn't in a git repository, so there's nothing to compare with.`));
        return;
      }
      const files = parseDiff(c.diff);
      const add = files.reduce((n, f) => n + f.add, 0);
      const del = files.reduce((n, f) => n + f.del, 0);
      title.replaceChildren(files.length ? `${files.length} file${files.length > 1 ? 's' : ''} changed since the last commit` : 'No changes since the last commit');
      if (files.length) title.append(el('span', 'changed-add', `+${add}`), el('span', 'changed-del', `−${del}`));
      list.replaceChildren(...files.map((f, i) => fileBox(f, c.root, i < 12)));
      if (c.cut) list.append(el('div', 'note', 'Cut short: too much to show here. Your editor or git has the rest.'));
    } catch (e) {
      title.textContent = 'Couldn\'t read the changes';
      list.replaceChildren(el('div', 'note', String(e)));
    } finally {
      again.disabled = false;
    }
  }

  return { el: root, refresh };
}
