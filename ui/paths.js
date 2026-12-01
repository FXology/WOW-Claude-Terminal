// Windows paths in chat text.

// C:\folder\file.txt or C:/folder/file (a path with spaces is caught only inside `code`)
export const WIN_PATH = /\b[A-Za-z]:[\\/][^\s"'<>|*?`]*/g;

// Markdown reads a backslash before punctuation as an escape (C:\x\.claude becomes C:\x.claude): outside code, the
// backslashes of a Windows path are doubled so they all survive.
export function protectPaths(text) {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(WIN_PATH, (path) => path.replace(/\\/g, '\\\\'))))
    .join('');
}
