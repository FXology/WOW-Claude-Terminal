# WOW Claude Terminal

A Windows app for Claude Code background chats: every chat in one window, grouped by project, each one shown as a
readable chat you can talk to, with Claude's own terminal view one click away. Two looks: a clean default one, and
the WoW look.

[![The video tutorial: click for it in HD with sound](docs/media/tutorial.gif)](https://cdn.jsdelivr.net/gh/FXology/WOW-Claude-Terminal@main/docs/media/tutorial.mp4)

*A two-minute tutorial, chapter by chapter. Click it for [the video in HD with sound](https://cdn.jsdelivr.net/gh/FXology/WOW-Claude-Terminal@main/docs/media/tutorial.mp4).
The chats in it are made up (see [Development](#development-and-tests)); the shorter clips further down have no
sound. Its game sounds are © Blizzard Entertainment, used under the
[Blizzard Video Policy](https://www.blizzard.com/en-us/legal/dd76b654-f2c4-4aaa-ba49-ca3122de2376/blizzard-video-policy).*

| The WoW look | The default look |
|---|---|
| ![The WoW look](docs/media/wow.png) | ![The default look](docs/media/default.png) |

## Quick start

1. **You need** Windows 10/11 with WebView2 (built into Windows 11), and [Claude Code](https://claude.com/claude-code)
   installed and signed in (`claude` works in a terminal).
2. **Download** `WOW-Claude-Terminal.zip` from [the latest release](https://github.com/FXology/WOW-Claude-Terminal/releases/latest),
   unzip it and double-click `install.cmd`. The exe isn't code-signed: if Windows SmartScreen warns, More info → Run
   anyway. (Or just run `wow-claude-terminal.exe` from the folder, without installing.)

   **Or build it** with [Rust](https://rustup.rs) (stable, MSVC), from the repo folder:

   ```
   cd src-tauri
   cargo build --release
   cd ..
   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
   ```

   It installs to `%LOCALAPPDATA%\Programs\WOW Claude Terminal`, with a Start menu and a desktop shortcut.
3. **Open WOW Claude Terminal.** It lists your Claude Code background chats (the ones `claude --bg "…"` or the
   agent view starts), grouped by their folder. No chats yet? **+ New chat**, pick a folder, say what the chat should
   do, Enter.
4. **Click a chat** to read it and talk to it. ⚔ WoW at the bottom switches the look; ⚙ (or Ctrl+,) opens Settings.
5. **Optional:** game sounds and the orc cursor for the WoW look (`install.ps1 -Sounds <folder> -Cursor`, see
   [Sounds](#sounds)), and the Claude
   usage widget opens its chats here (`wow-claude-terminal.exe --chat <id>` reuses the open window).

## A tour

### Your chats, by project

Projects are folders; click a project's name to fold it (in the WoW look it rolls up like a heavy sheet; folded, it
still shows its chats' marks). Right-click a project for its color and an icon (24, in four sets: shapes, arms,
elements, lore). Drag chats within a project, and projects by their header, into the order you like. Drag the panel's
edge to resize it. All of it is remembered.

![Folding projects and giving them icons](docs/media/folding.gif)

<sub>▶ [HD](docs/media/folding.mp4)</sub>

### By project, or by state

One click on **Projects / State** beside the search: by state, the chats sit in **Waiting for you**, **Working**,
**Active** (finished, ready for more) and **Closed**, and each keeps its project's color (an edge on the row and a tag
with the project's icon), so you still see where it belongs. Groups fold like projects; the choice is remembered.
Middle-click a chat or a project to open its folder.

![Switching between the project view and the state view](docs/media/views.gif)

<sub>▶ [HD](docs/media/views.mp4)</sub>

### Talking to Claude

Type in the box and press **Enter**. While Claude works, **Send** queues your message for when it's done (it shows
grey at the end of the chat, as Claude's console shows its queue, until Claude takes it); **Send now** (Shift+Enter)
interrupts and Claude carries on from your message, and with an empty box it sends everything queued at once;
**Stop** (Esc) just interrupts. When Claude
asks something, its options show as buttons above the box. Paste an image or drop files on the window and they go
with the message.

![A queued message in grey, then Send now](docs/media/sendnow.gif)

<sub>▶ [HD](docs/media/sendnow.mp4)</sub>

### Usage limits and context

The bottom of the chats panel shows your plan's limits, as the
[Claude usage widget](https://github.com/FXology/claude-warcraft-widget) does: 5-hour and weekly, each with how much is
used, a bar (green, orange past 60 %, red past 85 %) and when it resets, or, in orange, when it fills first at the pace
so far.

Each chat shows how full its context is: a faint meter along the foot of its row (grey, orange from 80 %, when Claude
will soon compact the conversation), and a labeled **Context** meter in the open chat's bar. Sleeping chats too: it's
the last number Claude Code reported.

Claude Code gives these numbers only to a status line, so they show once one saves them. `scripts/statusline.js` does
(the widget's does the same); set it up once in `~/.claude/settings.json`:

```json
"statusLine": { "type": "command", "command": "node C:/path/to/WOW-Claude-Terminal/scripts/statusline.js" }
```

Without it, the limits panel and the context meters stay hidden; everything else works.

### With the Claude usage widget, or without

Each works alone; together they act as one:

- **Chats open here from the widget.** The app registers `wow-claude-terminal://chat/<id>` links each time it runs (so
  a moved or portable copy keeps working); the widget finds them and opens its chats here. Its menu has **Open chats in
  WOW Claude Terminal**: ticked when the app is installed, greyed "(not installed)" when it isn't, and unticked chats
  open in a console window as before.
- **The same numbers:** both read the usage and context the status line saves (`%LOCALAPPDATA%\ClaudeUsageWidget\`).
- **The same look:** the same project colors (the ones you pick here are saved there too, and the widget uses them),
  state colors, and usage colors and thresholds, in both looks. `tests/colors.test.mjs` checks it against the widget's
  source.

### Claude's status, around the prompt

What Claude's console shows around its prompt is here too, placed the way the Claude desktop app's Code tab places it:
the working line last in the conversation (the verb shimmering, then the time, tokens and "Thinking"; the whole line on
hover), Claude's task list as one checklist on top (done ticked green, the one in progress bright, the rest to do), the
rows mods draw as bands stacked on the message box (each with its own colored edge), and under the box the permission mode as a button
(a click is Shift+Tab) with your status line on the right (a percentage gets a small ring). Claude's tips are left out,
as the desktop app leaves them out. Every button in the bands clicks Claude's own, the way a mouse click in its console
would, so mods work from here. Any mod's row shows (its words, each clickable, `[ x ]` buttons drawn as keys); two get a
richer look: the caveman dial (a slider: −, +, or click a segment) and ponytail's band (its level, cost, time and reuse,
and its metrics as cards when opened). **Hide extras** under the box (or Settings → Message box) keeps only the working
line.

| The WoW look | The default look, ponytail opened |
|---|---|
| ![The status strip in the WoW look](docs/media/status-wow.png) | ![The status strip in the default look](docs/media/status-default.png) |

<sub>"Pomodoro" here stands for anyone's mod: nothing in the app knows it, and its buttons still work.</sub>

### Slash commands

Type `/` and Claude's own suggestions appear above the box (its commands, your skills and plugins), as in its
terminal: ↑/↓ to pick, **Tab** to complete, **Enter** to run.

![Typing /col, completing /color and recoloring the chat](docs/media/slash.gif)

<sub>▶ [HD](docs/media/slash.mp4)</sub>

### What needs you

At the end of each chat row: **!** Claude needs you, **⛏** it's working, **?** it finished since you last looked
(opening the chat clears it; right-click → Mark as unread / read). Folded projects show them on their header.

![The marks, and a ? appearing when a chat finishes](docs/media/marks.gif)

<sub>▶ [HD](docs/media/marks.mp4)</sub>

With the app in the background, a chat that needs you, finishes or fails also brings a **Windows notification** (a
click on it opens that chat) and flashes the taskbar button. Settings → Notifications turns them off.

### What changed: the Changes tab

**Changes** next to Chat and Terminal shows what changed in the chat's folder since the last commit (`git diff HEAD`,
new files included), file by file. Click a line to put `path:line` in the message box and tell Claude about it; click a
file name to open it.

| The WoW look | The default look |
|---|---|
| ![The Changes tab in the WoW look](docs/media/changes-wow.png) | ![The Changes tab in the default look](docs/media/changes-default.png) |

### Search

**Ctrl+F**, then any words from a chat's name, project, folder or status ("needs input"). Enter opens the first match,
Esc clears it.

![Searching chats](docs/media/search.gif)

### Settings

**⚙** in the chats panel, or **Ctrl+,**. Everything applies at once and is remembered.

![The settings dialog](docs/media/settings.gif)

<sub>▶ [HD](docs/media/settings.mp4)</sub>

| Setting | What it does |
|---|---|
| Look | WoW or default; the window and taskbar icon follow it |
| Zoom | 80–150 % of normal size (Ctrl+wheel zooms for now; this one is kept) |
| Avatar size | The portraits beside the messages (WoW look): off, S, M, L, XL |
| Your avatar | Horde (troll, orc shaman, hooded orc, Forsaken, blood elf) or the Alliance knight; Claude is the orc |
| Animations | Like Windows (its *Animation effects*), or off: folding, the marks, the pickaxe |
| Game sounds, Volume | The WoW look's sounds on or off, and how loud |
| Sounds folder | Where the app looks for them, how many it found, and a button to open it |
| Enter | Sends (Ctrl+Enter: new line), or new line (Ctrl+Enter sends). Shift+Enter always sends now |
| Slash suggestions | On or off (to read them the app types the `/…` into Claude's prompt) |
| Claude's extras | Mods' bands and the status line, on or off (the working line always shows); also **Hide extras** under the box |
| Notifications | A Windows notification when a chat needs you, finishes or fails while the app is in the background |
| Refresh every | How often the chat list is read: 2, 4, 10 or 30 s (also while minimized, for the notifications) |
| Layout → Reset | Forgets the order, folds, project colors and icons |

### Keyboard

| Keys | In the message box |
|---|---|
| Enter | send (queued while Claude works); a new line if Settings says so |
| Ctrl+Enter | a new line; sends if Enter makes new lines |
| Shift+Enter, Ctrl+X Ctrl+S | send now: interrupt and carry on from your message |
| Ctrl+X Enter | queue |
| Esc, Ctrl+C | stop Claude (Ctrl+C only while it works) |
| Shift+Tab | cycle the permission mode (shown under the box) |
| `/` | Claude's commands: ↑/↓, Tab, Enter |

| Keys | Anywhere |
|---|---|
| Ctrl+F | search chats |
| Ctrl+, | settings |
| F5 | read the chat list now |
| Middle-click a chat or project | open its folder |
| Ctrl+wheel, Ctrl+= / Ctrl+- | zoom |

In the Terminal tab: Ctrl+C copies a selection (without one it goes to Claude), Ctrl+V pastes, right-click copies the
selection or pastes.

## Everything it does

- **A real chat view.** Each conversation read from Claude Code's transcript and updated live, each message with the
  time it was sent or written and a line where the day changes (messages sent while Claude worked marked "sent
  mid-task"): formatted text
  (headings, lists, tables, code, quotes), one quiet line per tool call (open it for the command, diff or result),
  images and screenshots. Local media Claude names get a preview that plays: images (PNG, JPG, GIF, WebP, BMP),
  videos (MP4, WebM, MOV) and audio (MP3, WAV, OGG, M4A, FLAC). Links open in the browser; paths open on click
  (folders in Explorer) and show in their folder on right-click. A program is never run from a click.
- **The Terminal tab** is `claude attach` in true color, as in Windows Terminal, for anything the chat view doesn't do.
- **Chat colors.** A chat's `/color` shows on its name, title and message box; set it from the right-click menu.
- **Middle-click** a chat or a project to open its folder in Explorer.
- **Right-click a chat** to rename it (its name turns into a text box, all selected: Enter renames it in Claude Code
  with its own `/rename`, Esc keeps it), open its folder, set its color, mark it unread or read, close it here, stop
  it, or remove it from the list (two clicks; the conversation is kept).
- **New chats.** **+ New chat** picks any folder; `+` on a project starts one there. (Claude only starts chats in
  folders you've trusted once in Claude Code.)
- **One window.** `wow-claude-terminal.exe --chat <id>` shows that chat in the window already open.
- **⚔ The WoW look**, styled after the [warcraftcn/ui](https://warcraftcn.com) kit: hinged iron boards for the panels
  and each project, chats on wooden planks, a gold-filigree title bar per project with its emblem in an iron socket,
  gilded tabs, Claude's questions in a quest panel, Warcraft III buttons, portraits (Claude's orc, yours from the Horde, picked and sized in Settings), the
  quest-giver "!" and "?", item-quality colors for status and class colors for projects. Message text stays in a plain
  font, to read.

### Sounds

In the WoW look the app plays game sounds the way the Claude usage widget does: the quest log when a chat opens, the
character sheet when a project unrolls or rolls up, menu sounds, your bags for Open folder, the peon for a new chat
and a removed one. None ship with the app (they're Blizzard's): it plays the `.wav` files in its `sounds` folder,
named like the widget's. `install.ps1 -Sounds <folder>` copies them in (for example from the widget's `sounds` folder);
Settings shows the folder and opens it. ♪ in the footer, or Settings, turns them off.

The widget's orc gauntlet cursor too: `install.ps1 -Cursor` fetches it (from warcraftcn/ui at a fixed commit, checked)
into the same folder, and the WoW look uses it everywhere but where you type.

## How it works

Claude Code has no API for background chats, so the app uses what Claude Code itself offers:

- the list from `claude agents --json --all` (and each chat's job file for its color and current conversation);
- each conversation from its transcript (`~/.claude/projects/<project>/<session>.jsonl`), read back from the end so
  even huge chats open at once;
- a hidden `claude attach <id>` per open chat: the message box pastes into it and presses Enter, Stop presses Esc,
  the question buttons and the slash list are read off its screen.

The transcript format and Claude's screens are internal to Claude Code and can change with an update: anything
unrecognised is skipped (the Terminal tab always works).

## Development and tests

The page in `ui/` is plain HTML, CSS and JavaScript built into the exe (no bundler); the Rust side is in `src-tauri/`.

```
cd src-tauri && cargo test && cd ..
node tests/menu.test.mjs
node tests/paths.test.mjs
node tests/changes.test.mjs
node tests/usage.test.mjs
node tests/colors.test.mjs   # the same colors as the usage widget (reads its source beside this repo)
```

**Icons.** `ui/icons/wow.svg` and `default.svg` are the two looks' icons; the window and taskbar show the current
look's. The exe's own icon (`src-tauri/icons/icon.ico`, the WoW one) is made from the SVG with
`node scripts/make-icon.mjs` (after `scripts\build-test.ps1`).

**A new user's first start.** `node tests/new-user.mjs` installs the app with `install.ps1` into a fresh folder (with
stand-in sounds), starts it on a computer set to Finnish against this computer's real Claude Code, and checks: every
background chat listed and a transcript read, everything in English (dates, times, limits), the sounds found and
playing, no errors; then, with no Claude Code on the PATH, that it says how to get it. It uses the UI-test build, so
your installed app and its settings are left alone, and opens only a chat that's already awake.

**UI stress tests.** `tests/ui-stress.mjs` drives a test build of the app through the Chrome DevTools Protocol, on a
stand-in backend (`tests/harness/fake-backend.js`: made-up chats and transcripts, and a pretend Claude terminal that
answers, lists slash commands and asks questions), with real mouse clicks and key presses. It checks every setting
in both looks, settings kept across a restart, damaged saved state, 300 chats with huge, unicode, right-to-left and
HTML names, a monster transcript, rapid toggling, the smallest window at 150 % zoom, and the message box's options:
nothing may throw, scroll sideways, stick out or get cut off.

```
powershell -ExecutionPolicy Bypass -File scripts\build-test.ps1   # its own app id: your settings stay untouched
node tests/ui-stress.mjs                                          # or: node tests/ui-stress.mjs smallest
```

**These recordings.** `node tests/record-media.mjs` replays each clip on the demo chats with a drawn pointer and
captions, and writes `docs/media` (needs ffmpeg). The tutorial is made on its own, with the game sounds the app plays
along the way mixed in where they play: `$env:WOW_SOUNDS = "<an installed copy>\sounds"; node tests/record-media.mjs tutorial`
(the sounds are only borrowed for the recording; they're never in the repository).

## Third-party

- In `ui/vendor`: [xterm.js](https://github.com/xtermjs/xterm.js) and its fit, unicode11 and webgl addons (MIT),
  [marked](https://github.com/markedjs/marked) (MIT) and [DOMPurify](https://github.com/cure53/DOMPurify) (Apache-2.0).
- In `ui/wow`: frames, buttons, tabs, panels, parchment, portrait frames and hero portraits from
  [warcraftcn/ui](https://github.com/TheOrcDev/warcraftcn-ui) (MIT; the avatars put its hero portraits in its
  portrait frames, made by `scripts/make-avatars.py`; the boards' frame, `card-frame.webp`, is its card made to repeat without a
  seam by `scripts/make-frame.py`, which also makes `wood.webp` from its textarea frame), and the [Cinzel](https://github.com/NDISCOVER/Cinzel) font (SIL Open Font License), each with its
  license file. The project icons, marks and pickaxe are drawn in this repo. No Blizzard assets ship with the app.

## License

[MIT](LICENSE) for this project's code; the third-party parts above keep their licenses.
