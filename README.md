# WOW Claude Terminal

A Windows app for Claude Code background chats: every chat in one window, grouped by project, each one shown as a
readable chat, with Claude's own terminal view one click away.

Early version: the default look. The WoW skin comes next, as a switch.

## What it does

- **Chats by project.** The sidebar lists your background chats (`claude --bg`, the agent view) under their project
  folder. Each project has its own color: click its square to change it, click its name to fold it.
- **Status at a glance.** Orange: needs you. Spinner: working. A faint ring: finished.
- **A real chat view.** Click a chat: its conversation, read from Claude Code's transcript and updated live. Formatted
  text, one quiet line per tool call (open it for the command, diff or result), images and screenshots, and previews of
  local images Claude mentions (GIFs play). Links open in the browser; paths open on click (folders in Explorer) and
  show in their folder on right-click. A program is never run from a click: it's shown in Explorer instead.
- **Terminal, when you need it.** The Terminal tab is `claude attach` in true color, as in Windows Terminal: type
  there, and answer questions and permissions. When a chat waits for you, a bar says so and opens it.
- **New chat.** `+` on a project, type what the chat should do, Enter: it starts in that folder and opens.
- **Close view** ends the view only; the chat keeps running. Detaching inside Claude (Ctrl+Z) does the same.
- **Clipboard like PowerShell.** Ctrl+C copies a selection (without one it goes to Claude), Ctrl+V pastes, right-click
  copies the selection or pastes.
- `wow-claude-terminal.exe --chat <id>` starts with that chat open.

## Build

Needs [Rust](https://rustup.rs) (stable, MSVC) and WebView2 (part of Windows 11).

```
cd src-tauri
cargo build --release
cargo test
```

The app is `src-tauri/target/release/wow-claude-terminal.exe`. The page in `ui/` is built into it: no Node, no bundler.

The chat view reads Claude Code's transcript files (`~/.claude/projects`), whose format is internal and can change
with a Claude Code update: anything it doesn't recognise is skipped rather than breaking the view.

## Next

- Typing in the chat view (a message box, pasted images), questions and permissions as buttons
- The WoW skin, as a switch
- A new chat in a folder that has no chat yet
- The Claude usage widget opening its chats here

## Third-party

In `ui/vendor`: [xterm.js](https://github.com/xtermjs/xterm.js) and its fit, unicode11 and webgl addons (MIT),
[marked](https://github.com/markedjs/marked) (MIT) and [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0).
