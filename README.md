# WOW Claude Terminal

A Windows terminal for Claude Code background chats: every chat in one window, grouped by project, each one shown
exactly as Claude draws it in PowerShell.

First iteration: the default look. The WoW skin comes next, as a switch.

## What it does

- **Chats by project.** The sidebar lists your background chats (`claude --bg`, the agent view) under their project
  folder. Each project has its own color: click its square to change it, click its name to fold it.
- **Status at a glance.** Orange glow: needs input. Spinner: working. Green: done.
- **Claude's own view.** Click a chat and it opens on the right through `claude attach`, in true color like Windows
  Terminal. Switching chats keeps the others attached.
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

## Next

- The WoW skin, as a switch
- A new chat in a folder that has no chat yet
- The Claude usage widget opening its chats here

## Third-party

[xterm.js](https://github.com/xtermjs/xterm.js) and its fit, unicode11 and webgl addons (MIT), in `ui/vendor`.
