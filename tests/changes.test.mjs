// node tests/changes.test.mjs
import assert from 'node:assert/strict';
import { parseDiff } from '../ui/changes.js';

const files = parseDiff([
  'diff --git a/src/a.rs b/src/a.rs', 'index 1..2 100644', '--- a/src/a.rs', '+++ b/src/a.rs',
  '@@ -10,3 +10,3 @@ fn x() {', ' keep', '-old', '+new', ' keep2', String.raw`\ No newline at end of file`,
  'diff --git a/old.txt b/new.txt', 'similarity index 90%', 'rename from old.txt', 'rename to new.txt',
  'diff --git a/img.png b/img.png', 'new file mode 100644', '--- /dev/null', '+++ b/img.png', 'Binary file',
  'diff --git a/gone.txt b/gone.txt', 'deleted file mode 100644', '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
].join('\r\n'));

assert.deepEqual(files.map((f) => [f.path, f.status, f.add, f.del]), [
  ['src/a.rs', 'modified', 1, 1], ['new.txt', 'renamed', 0, 0], ['img.png', 'added', 0, 0], ['gone.txt', 'deleted', 0, 1],
]);
// Line numbers: kept and added lines count in the new file, removed ones in the old; the "\ No newline" marker is dropped
assert.deepEqual(files[0].lines.map((l) => [l.kind, l.line]), [['hunk', 10], ['ctx', 10], ['del', 11], ['add', 11], ['ctx', 12]]);
assert.equal(files[1].from, 'old.txt');
assert.deepEqual(files[2].lines, [{ kind: 'note', text: 'Binary file' }]);
assert.deepEqual(parseDiff(''), []);
console.log('changes: ok');
