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
  if (run.length < 2 || !marked) return null; // a numbered list in Claude's text has no ❯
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
