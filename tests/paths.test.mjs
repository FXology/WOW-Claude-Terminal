// node tests/paths.test.mjs
import assert from 'node:assert/strict';
import { marked } from '../ui/vendor/marked.esm.js';
import { protectPaths } from '../ui/paths.js';

const md = (text) => marked.parse(protectPaths(text));

// The backslash before ".claude" and "_private" survives
assert.match(md('See D:\\Proj\\.claude\\worktrees\\x and D:\\a\\_private\\b.txt.'), /D:\\Proj\\\.claude\\worktrees\\x and D:\\a\\_private\\b\.txt/);
// Code is left alone: inside it backslashes were never escapes
assert.equal(protectPaths('`D:\\a\\.b`'), '`D:\\a\\.b`');
assert.equal(protectPaths('```\nD:\\a\\.b\n```'), '```\nD:\\a\\.b\n```');
// Text without paths is unchanged
assert.equal(protectPaths('just \\*not\\* a path'), 'just \\*not\\* a path');
console.log('paths: ok');
