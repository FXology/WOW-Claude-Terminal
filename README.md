# WOW Claude Terminal

A Windows app for Claude Code background chats: every chat in one window, grouped by project, each one shown as a
readable chat you can talk to, with Claude's own terminal view one click away. Two looks: a clean default one, and
the WoW look.

## What it does

- **Chats by project.** The sidebar lists your background chats (`claude --bg`, the agent view) under their project
  folder. Each project has its own color: click its emblem to cycle it, or right-click the header for any color and an icon (24 in four sets: shapes, arms, elements, lore). Click its name to fold it. Drag chats (within
  their project) and projects (by their header) into the order you like; it's remembered, and new ones come first.
  Drag the panel's edge to make it wider or narrower (double-click the edge to reset; it's remembered).
- **Search.** The box above the chats filters as you type: any words from a chat's name, project, folder or status
  ("needs input"). Ctrl+F jumps to it, Enter opens the first match, Esc clears it.
- **Status at a glance.** Orange, with a "!" at the end of the row (a glowing quest-giver "!" in the WoW look): needs
  you. A "?" (gold in the WoW look): finished since you last looked; opening the chat clears it, and right-click marks
  a chat unread or read. Spinner, and a swinging pickaxe at the row's end: working. A faint ring: finished. A folded project shows its chats' marks on its header. Ctrl+wheel or Ctrl+= / Ctrl+- zooms the window.
- **A real chat view.** Click a chat: its conversation, read from Claude Code's transcript and updated live. Formatted
  text (headings, lists, tables, code, quotes), one quiet line per tool call (open it for the command, diff or result),
  images and screenshots. Local media Claude names get a preview that plays: images (PNG, JPG, GIF, WebP, BMP; GIFs
  animate), videos (MP4, WebM, MOV: muted and looping while on screen, with controls) and audio (MP3, WAV, OGG, M4A,
  FLAC). Links open in the browser; paths open on click (folders in Explorer) and show in their folder on right-click.
  A program is never run from a click: it's shown in Explorer instead.
- **Talk to it.** The message box sends to the chat: Enter sends, Shift+Enter sends now, Ctrl+Enter makes a new line. Paste an image or drop
  files on the window and they go with the message. While Claude works, **Send** queues the message for when it
  finishes, **Send now** interrupts and Claude carries on from your message, and **Stop** just interrupts.
- **Slash commands like in Claude:** type `/` and Claude's own suggestions (its commands, your skills and plugins) show above
  the box as you type; ↑/↓ pick, Tab completes, Enter runs. (The app types the `/…` into Claude's prompt to read its list.)
- **Claude's shortcuts work in the message box:** Ctrl+X Ctrl+S (or Shift+Enter) sends now (steers the running turn),
  Ctrl+X Enter queues, Ctrl+C (while Claude works) and Esc stop, Shift+Tab cycles the permission mode (shown under
  the box); other Ctrl+X chords go to Claude.
- **Chat colors.** Each chat's `/color` shows on its name, its title and its message box; set it from the right-click
  menu (the app types `/color` into the chat, so Claude's terminal agrees).
- **Questions and permissions as buttons.** When Claude asks something (a question, "Do you want to proceed?"), the
  options show above the message box with their descriptions; click one. Anything else: **Answer in the terminal**.
- **Terminal, when you want it.** The Terminal tab is `claude attach` in true color, as in Windows Terminal.
- **New chats.** **+ New chat** picks any folder; `+` on a project starts one there. Type what the chat should do,
  Enter: it starts and opens. (Claude only starts chats in folders you've trusted once in Claude Code.)
- **Right-click a chat** to open its folder, set its color, mark it unread or read, close it here, stop it, or remove it from the
  list (two clicks; the conversation is kept).
- **One window.** `wow-claude-terminal.exe --chat <id>` shows that chat in the window already open, so the Claude
  usage widget opens its chats here.
- **Clipboard like PowerShell** in the Terminal tab: Ctrl+C copies a selection (without one it goes to Claude),
  Ctrl+V pastes, right-click copies the selection or pastes.
- **Game sounds (WoW look), as the Claude usage widget plays them:** the quest log when a chat opens, the character
  sheet when a project unrolls or rolls up and a chat closes, menu open/close, the options tick for a pick, your
  bags for Open folder, the peon for a new chat ("I can do that.") and a removed one. None ship with the app (they're
  Blizzard's): it plays the `.wav` files in its `sounds` folder, named like the widget's, which
  `install.ps1 -Sounds <folder>` copies in (e.g. the widget's `sounds`). ♪ in the footer turns them off.
- **⚔ WoW look.** The switch at the bottom of the sidebar, styled after the [warcraftcn/ui](https://warcraftcn.com)
  kit: the chats panel and the chat area on hinged iron-framed boards, each chat on its own plank, gilded tabs for Chat/Terminal, Claude's
  questions in a gilded quest panel, iron-framed message box and menus, Warcraft III buttons, portraits (Claude's orc,
  your human) beside the messages, and parchment scrolls for notices. Gold Cinzel titles, WoW's item-quality colors
  for status (legendary orange: needs you, rare blue: working, uncommon green: done), class colors for projects, and a
  matching terminal. Message text stays in a plain font, to read. It's remembered, and each look keeps its own project
  colors.

## How it works

Claude Code has no API for background chats, so the app uses what Claude Code itself offers:

- the list from `claude agents --json --all`;
- each conversation from its transcript (`~/.claude/projects/<project>/<session>.jsonl`), read back from the end so
  even huge chats open at once;
- a hidden `claude attach <id>` per open chat: the message box pastes into it and presses Enter, Stop presses Esc,
  and the question buttons read the menu off its screen and move to your choice with the arrow keys.

The transcript format and Claude's menus are internal to Claude Code and can change with an update: anything
unrecognised is skipped (the Terminal tab always works).

## Install

Needs [Rust](https://rustup.rs) (stable, MSVC) and WebView2 (part of Windows 11).

```
cd src-tauri
cargo build --release
cargo test
cd ..
node tests/menu.test.mjs
node tests/paths.test.mjs
powershell -ExecutionPolicy Bypass -File scripts\install.ps1
```

The install puts the app in `%LOCALAPPDATA%\Programs\WOW Claude Terminal` with a Start menu and a desktop shortcut.
Add `-Sounds <folder>` to copy game sounds (`.wav`, named like the Claude usage widget's) into its `sounds` folder.
The page in `ui/` is built into the exe: no Node, no bundler (Node only runs the menu test).

## Third-party

- In `ui/vendor`: [xterm.js](https://github.com/xtermjs/xterm.js) and its fit, unicode11 and webgl addons (MIT),
  [marked](https://github.com/markedjs/marked) (MIT) and [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0).
- In `ui/wow`: frames, buttons, tabs, panels, parchment, portrait frames and hero portraits from
  [warcraftcn/ui](https://github.com/TheOrcDev/warcraftcn-ui) (MIT; the two avatars combine its hero portraits with its
  portrait frames), and the [Cinzel](https://github.com/NDISCOVER/Cinzel) font (SIL Open Font License), each with its
  license file. No Blizzard assets ship with the app.
