# MultiCode parity list

One row per feature, menu, pane, shortcut and state of the Code tab.

- **Mark**: Must, Should, Later, Out.
- **Status**: `todo`, `built` (works, not yet used in the running app), `tested` (used in the running app or covered by an automated run of it, which uses stand-ins for Claude Code, Codex, cswap and gh), `partial` (works with the limit named in the row), `no` (not working, reason in the row).
- **Tests**: `unit` = Vitest, `e2e` = Playwright drives the real Electron app with a stand-in CLI that speaks the same protocol, `live` = the real CLI and accounts, `look` = compared by eye with the reference images.

Sources: the desktop docs and the pages they link, 15 reference images (dark theme only), the structure of 175 old transcripts (kinds and counts only, no content), the installed CLI's own start-up report, and Codex's generated protocol. Ghidra is not installed and has not been used.

## 1. Engine

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| E1 | Runs the installed `claude.exe`, not a bundled copy | Must | Claude Agent SDK pointed at `~/.local/bin/claude.exe`; the SDK's own binary is replaced by an empty stub | live | tested: real conversations in the build of 31 December |
| E2 | Uses the CLI's own login, no token handling | Must | No code path opens credential files; no sign-in screen | code search in tests | tested |
| E3 | Inherited `ANTHROPIC_*` / `CLAUDE_CODE_*` variables removed | Must | Clean environment builder | unit | tested |
| E4 | Normal user, project and local settings, rules, hooks, skills, plugins, agents, MCP, CLAUDE.md | Must | CLI defaults kept; nothing overridden | live | tested: with the real CLI, CLAUDE.md, a project hook and a project skill were used; user skills, commands and agents are listed. A server from the MCP configuration was not called in a real conversation |
| E5 | Several sessions at once, one process each, crashes isolated | Must | One engine object and child process per session | e2e kills one | tested |
| E6 | Provider-neutral engine layer | Must | `Engine` interface; Claude and Codex both emit the same timeline events | unit, e2e | tested |
| E7 | Idle processes closed and resumed on the next message | Must | Idle timer, `resume` with the same session ID | e2e | tested |
| E8 | Account switch inside a chat | Must | Next message re-reads the login; `--allow-account-switch` always on for resumed chats; restart between turns if refused | **proved 30 Dec 2026** with two accounts in one chat | tested |
| E9 | Local MCP server gives Claude the app's own tools | Must | In-process server `switchboard` | e2e, live | tested |
| E10 | Error states: CLI missing, crash, API retry, overloaded, limit reached | Must | Notice in the chat with the reason and a retry | e2e | tested |

## 2. Sidebar and sessions

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| S1 | New session button and screen | Must | Filled pill in the nav list, Ctrl+N | e2e | tested |
| S2 | Search over titles and message text | Must | SQLite full-text index built in a worker, updated by byte offset | unit, e2e | tested |
| S3 | Past CLI sessions grouped by project | Must | Read from `~/.claude/projects` | live | tested |
| S4 | Rename (menu and click on the title) | Must | Writes the CLI's own title record, so the CLI shows it too | e2e | tested |
| S5 | Fork | Must | CLI fork; original untouched | live | tested |
| S6 | Archive, unarchive, archived view | Must | Flag in MultiCode's own catalogue | e2e | tested |
| S7 | Delete with confirmation | Must | Moves the transcript to the Recycle Bin, or only hides the chat; warns when the Claude app has the same chat | e2e | tested |
| S8 | Pin | Must | Pinned group on top | e2e | tested |
| S9 | Custom groups: create, rename, delete, drag into, collapse | Must | Catalogue | e2e | tested |
| S10 | Group by, sort by, filter (state, project, age) | Must | Menu on the list heading | e2e | tested |
| S11 | Live state: running, waiting for approval, finished unread, error | Must | Own marks, on purpose not like the original: turning arcs, amber bubble, green check, red octagon; state from the engine | e2e | tested |
| S12 | Sessions started from another one nest under it | Must | Parent ID, indented rows with a chevron | e2e | tested |
| S13 | Row menu: open in, pin, rename, group, fork, copy ID, mark unread, archive, delete | Must | Context menu and `⋯` on hover | e2e | tested |
| S14 | Several sessions in parallel | Must | See E5 | e2e, live | tested |
| S15 | Split view with Alt-click; unfocused side dimmed; Ctrl+Alt+W leaves it | Must | Two session views in one window | e2e | tested |
| S16 | Open in a new window with Ctrl-click | Must | Second window on the same main process | e2e | tested |
| S17 | Windows notification when a background session finishes or needs me; click opens it | Must | Electron notification | e2e checks the call | tested |
| S18 | Collapse and resize the sidebar, remembered | Must | Title-bar button, drag edge | e2e | tested |
| S18a | Shift-click range in All chats | Must | Track the selected chat by ID across sorts and filters. Clear resets the range. | unit, e2e | tested |
| S19 | Empty, loading and no-result states | Must | Own texts | e2e | partial: no-result, empty archive and slow opening tested; not every list |
| S20 | Back and forward through viewed sessions | Must | Title-bar arrows, history per window | e2e | tested |
| S21 | Clean up: worktrees that are left over | Should | List in settings with size and state | e2e | tested |

## 3. Starting a session

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| N1 | Centred greeting and message box | Must | As in the images, own wording | look | tested |
| N2 | Folder menu: recent folders, open a folder, start from scratch, saved environments | Must | Menu under the box | e2e | tested |
| N3 | Start from scratch (no project folder) | Must | A folder per chat under a location I can set; kept when the chat is deleted unless I say otherwise | e2e | tested |
| N4 | Extra folders, before and during a session | Must | `--add-dir`; `+` menu Add folder; remove from session details | e2e | tested |
| N5 | Model, effort and permission mode before the first message; mode remembered per folder, Plan only for that session | Must | Pickers fed by the CLI | e2e | tested |
| N6 | Worktree switch with branch choice | Must | "Runs on" menu; own `git worktree` calls following the CLI's rules (`.claude/worktrees/`, base ref, fetch at most 5 s) | unit on a temp repo, e2e | tested |
| N7 | Branch prefix and worktree location | Must | Settings | unit | tested |
| N8 | `.worktreeinclude` | Must | Copies only files that match and are ignored by Git | unit | tested |
| N9 | Warning before a worktree with uncommitted changes is removed | Must | Check on archive and delete; Keep, Discard, Cancel | unit, e2e | tested |
| N10 | Saved local environments: folders, variables, defaults; Alt+1–9 and Alt+0 | Must | Dialog, stored in MultiCode's data; variable values encrypted with Windows' data protection | e2e | tested |
| N11 | List of sessions waiting for me under the box | Must | From live states | e2e, look | tested |
| N12 | Folder missing or not trusted | Must | Confirm resolved project and extra folders before starting a chat or resuming an engine. Approvals last until quit. | unit, e2e | partial: folder logic tested, native dialog pending visual verification |

## 4. Chat

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| C1 | Streaming markdown | Must | Partial messages; safe HTML only | e2e, live | tested |
| C2 | Highlighted code blocks with copy | Must | highlight.js | e2e | tested |
| C3 | Tool calls folded into one summary line, open per call | Must | Consecutive calls grouped; own rendering per tool | e2e, look | tested |
| C4 | Inline diffs for edits and new files | Must | From the CLI's structured patch | unit, e2e | tested |
| C5 | Task list (TodoWrite, TaskCreate/TaskUpdate, imported plan lists) | Must | Card in the chat and Tasks pane | e2e | tested |
| C6 | View modes Normal, Focus, Thinking, Verbose; Ctrl+O | Must | Per session, default in settings; Thinking only offered once there is any | e2e | tested |
| C7 | Approval card: Allow once, Always allow, Deny, and what to do instead | Must | CLI's own suggestions become the "always" choices with their scope | e2e, live | tested |
| C8 | Question card: single, multiple, other, several questions, previews | Must | Answers returned to the tool | e2e, live | tested |
| C9 | Plan card: approve (auto, accept edits, manual) or revise | Must | Approve also sets the mode | e2e | tested |
| C10 | Subagent progress, own pane, stop | Must | Forwarded subagent messages | e2e, live | tested |
| C11 | Background commands and tasks, own pane, stop | Must | CLI task events, `stopTask` | e2e | tested |
| C12 | Clickable paths and links, right-click menu | Must | Attach as context, Open in, Show in Explorer, Copy (absolute, relative, name) | e2e | tested |
| C13 | Link choice: Browser pane or default browser; Ctrl-click always external | Must | Asked once, setting | e2e | tested |
| C14 | Suggested follow-up task cards: start session, options, start all, do it here | Must | Tool `suggest_task` | e2e, live | tested |
| C15 | Next-step card: short recap, one question, one or two buttons; Ctrl+Enter takes the first | Must | Tool `suggest_next`; a click fills or sends | e2e, look | tested |
| C16 | Greyed suggested prompt | Must | CLI prompt suggestions | e2e, live | tested |
| C17 | Compaction marker | Must | Divider with before and after size | e2e | tested |
| C18 | Working state: spinner line with time and tokens, stop | Must | Own mark; "Finished in" stays after the turn | e2e, look | tested |
| C19 | API error, retry countdown, limit reached | Must | Notice | e2e | tested |
| C20 | Messages sent while Claude works, shown as queued | Must | Streaming input; "Queued" until read, Send now or Ctrl+Enter interrupts | e2e, live | tested |
| C21 | Hover actions: copy, fork from here, rewind files to here | Must | CLI fork and file checkpoints | e2e | tested |
| C22 | Jump to bottom, load earlier messages | Must | Paging from the end of the transcript | unit, live on a 2 GB file | tested: 700 messages in the automated run, and a made-up chat of 2 GB opened in half a second |
| C23 | Provider or account change marked in the chat | Must | Divider | e2e | tested |
| C24 | Code review card with Walk through, Fix this one, Apply fixes | Should | From the review tool's findings | e2e | tested |
| C25 | Share or export a chat | Should | Export as Markdown or text; publishing to claude.ai is Out | e2e | tested |
| C26 | Quote marked text | Must | Button at the selection and in the right-click menu; `>` lines in the message box | e2e | tested |

### Visual kinds found in old chats

Counts are over 175 transcripts. Each is tested with an invented example.

| ID | Kind | Seen | Mark | How built | Status |
|---|---|---|---|---|---|
| V1 | Image in a tool result (screenshots, renders) | 16,968 | Must | Inline thumbnail, click to enlarge; loaded only when visible | tested |
| V2 | Image I attached | 624 | Must | Thumbnail above my message | tested |
| V3 | Document I attached | 10 | Must | File chip | tested |
| V4 | File card (file sent to me) with caption, rendered or attached | 1,879 | Must | Card with preview, open, show in Explorer | tested |
| V5 | Task list card | 2,642 | Must | See C5 | tested |
| V6 | Next-step box | 359 | Must | See C15 | tested |
| V7 | Question with buttons and its answer | 210 | Must | See C8; answered state in history | tested |
| V8 | Plan | 28 | Must | See C9; answered state in history | tested |
| V9 | Table | 1,052 | Must | Bordered, scrolls sideways | tested |
| V10 | File link, session link, terminal link | 673+ | Must | See C12; session links open the chat | tested |
| V11 | Artifact link | 74 | Must | Card; opens outside | tested |
| V12 | Interactive widget and inline diagram (SVG or HTML) | 5 | Must | Sandboxed frame from its own scheme, no access to the app | tested |
| V13 | Edit and write diffs | 14,900 | Must | See C4 | tested |
| V14 | Shell command with output | 53,000+ | Must | Command, output, exit state, long output cut with a way to see all | tested |
| V15 | Search results, web pages read | many | Must | Link list | tested |
| V16 | Subagent card | 114 | Must | See C10 | tested |
| V17 | Chapter marks | 83 | Must | Divider with title | tested |
| V18 | Browser actions with screenshots | many | Must | Compact rows plus image | tested |
| V19 | Session cards (another session's message, report or start) | many | Must | Card with a link to that chat | tested |
| V20 | Mermaid diagram in a code block | 0 | Should | Drawn inline, source on request | tested |
| V21 | Command output (`/context`, `/usage` …) | many | Must | Monospace card | tested |

## 5. Message box

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| B1 | Enter sends, Shift+Enter adds a line, box grows | Must | | e2e | tested |
| B2 | Stop button and Esc | Must | CLI interrupt; Esc only when no menu is open | e2e, live | tested |
| B3 | Send a correction while Claude works | Must | See C20 | live | tested |
| B4 | `@` files, folders and subagents with autocomplete | Must | File list from Git or a folder walk, fuzzy match | unit, e2e | tested |
| B5 | `/` menu: built-ins, skills, plugin commands, search, descriptions | Must | List comes from the CLI for that folder, plus native ones | e2e | tested |
| B6 | Terminal-only commands get a native screen or a clear message | Must | Table in section 6 | unit covers every documented command | tested |
| B7 | Attach, paste, drag images, PDFs and other files | Must | Images and PDFs inline, others by path | e2e | tested |
| B8 | `+` menu: files, folder, skills, plugins, permission mode | Must | | e2e, look | tested |
| B9 | Greyed suggestion, Tab or Right arrow | Must | See C16 | e2e | tested |
| B10 | Model picker with numbers, More models, "requires credits" note | Must | CLI's model list | e2e, look | tested |
| B11 | Effort picker with explanations and Ultracode switch | Must | CLI's levels per model | e2e | tested |
| B12 | Permission mode picker; Bypass only if enabled in settings; Auto greyed out when the model lacks it | Must | In the row and in the `+` menu | e2e | tested |
| B13 | Context meter and breakdown, compact button, auto-compact size | Must | CLI context report | e2e, live, look | tested |
| B14 | Drafts kept per session | Must | Window storage | e2e | tested |
| B15 | Earlier prompts with Up arrow in an empty box | Should | From the chat | e2e | tested |
| B16 | Provider picker next to the model picker | Must | See section 13 | e2e | tested |

## 6. Slash commands

The CLI reports 72 commands for a folder. Everything in that list is sent to it. These are handled by MultiCode:

| ID | Command | Mark | What happens | Status |
|---|---|---|---|---|
| L1 | `/resume`, `/continue` | Must | Session picker with search and preview | tested |
| L2 | `/clear`, `/new`, `/reset` | Must | New chat in the same folder; the old one stays | tested |
| L3 | `/config`, `/settings`, `/theme`, `/keybindings`, `/statusline`, `/privacy-settings` | Must | Settings page, or a message where the terminal is meant | tested |
| L4 | `/permissions`, `/allowed-tools` | Must | Rules screen by scope: view, add, delete | tested |
| L5 | `/hooks` | Must | List of hooks by scope | tested |
| L6 | `/memory` | Must | Memory screen | tested |
| L7 | `/mcp` without arguments | Must | MCP screen | tested |
| L8 | `/plugin`, `/skills`, `/agents` | Must | Plugins screen, matching tab | tested |
| L9 | `/diff`, `/tasks`, `/bashes`, `/plan open` | Must | The matching pane | tested |
| L10 | `/btw`, `/side` | Must | Side chat | tested |
| L11 | `/fork`, `/branch`, `/rewind`, `/checkpoint` | Must | Fork; picker to rewind files, chat or both | tested |
| L12 | `/add-dir`, `/cd` | Must | Folder picker; `/cd` offers a new chat in that folder | tested |
| L13 | `/rename`, `/copy`, `/export`, `/stop`, `/exit` | Must | Native | tested |
| L14 | `/model`, `/effort`, `/plan`, `/output-style` | Must | Picker without arguments, set directly with one | tested |
| L15 | `/usage`, `/cost`, `/stats`, `/status` | Must | `/usage`: usage window; `/cost`, `/stats`: tokens and cost of the chat; status page with versions, folder, model, account | tested |
| L16 | `/help`, `/shortcuts` | Must | List of commands and shortcuts | tested |
| L17 | `/login`, `/logout`, `/setup-token` | Must | Message: the CLI's login is used, with the `cswap` or terminal command | tested |
| L18 | `/ide`, `/terminal-setup`, `/tui`, `/vim`, `/chrome`, `/desktop`, `/teleport` and other terminal-only ones | Must | Message that says why, with a button to open this chat in a terminal | tested |

## 7. Panes

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| P1 | Drag to rearrange, resize, tabs, Ctrl+\ closes, layout remembered per session | Must | Own dock layout (splits and tabs) | unit, e2e | tested |
| P2 | Panel button and list of panes with shortcuts | Must | Title bar | e2e, look | tested |
| P3 | Changes: files with counts, diff, base choice | Must | `git diff`; without Git, the edits of this session | unit, e2e | tested |
| P4 | Changes: comment on lines, Enter adds, Ctrl+Enter sends all | Must | Comments become one message | e2e | tested |
| P5 | Terminal: real shell in the session folder, tabs | Must | ConPTY through node-pty, xterm | e2e | tested |
| P6 | Files: tree, viewer, editor, save, auto-save, changed-on-disk warning, view-only config files | Must | CodeMirror | e2e | tested |
| P7 | Browser: tabs, address bar, back, forward, reload, separate profile | Must | Native view in its own partition, no preload | e2e | tested |
| P8 | Browser: dev servers from `.claude/launch.json` with every documented field | Must | Own parser and runner, port rules, logs | unit, e2e | tested |
| P9 | Browser: approval per site (once, this session up to 24 h, always), revoke in settings | Must | Checked before each tool acts | unit, e2e | tested |
| P10 | Browser: Claude can screenshot, read, find, click, type, fill, scroll, read console and network | Must | MCP tools over the debugger protocol | e2e, live | tested |
| P11 | Browser: select an element (Ctrl+Shift+S) and attach it | Must | Picker overlay, screenshot and selector to the message box | e2e | tested |
| P12 | Browser `⋯` menu: keep cookies, clear data, open links here, auto-verify | Must | | e2e | tested |
| P13 | Plan pane | Must | Last plan, live | e2e | tested |
| P14 | Tasks pane: task list and background work, open, stop | Must | | e2e | tested |
| P15 | Subagent pane | Must | See C10 | e2e | tested |
| P16 | Session details: environment, folders, changes, PR, context, instructions, memory, outputs, MCP state | Must | Right-hand rail, hides when narrow | e2e, look | tested |
| P17 | Side chat that reads the main chat without adding to it | Should | Throw-away fork, plan-style read-only tools | e2e, live | tested |
| P18 | Minimise a pane to a floating window in a corner; drag, resize, expand | Should | | e2e | tested |
| P19 | Pop a pane out to its own window and dock it back | Should | | e2e | tested |
| P20 | Preview HTML, PDF and video files from replies | Should | Browser pane, file scheme limited to the session folder | e2e | tested: HTML, PDF and WebM. MP4 was not tried |
| P21 | iOS Simulator pane | Out | macOS only | | |

## 8. Shortcuts

Checked against the documented Windows keys.

| ID | Keys | Action | Mark | Status |
|---|---|---|---|---|
| K1 | Ctrl+N | New session | Must | tested |
| K2 | Ctrl+W | Close session | Must | tested |
| K3 | Ctrl+Tab, Ctrl+Shift+Tab | Switch session | Must | tested |
| K4 | Ctrl+Shift+] and [ | Next, previous session | Must | tested |
| K5 | Esc | Stop | Must | tested |
| K6 | Ctrl+Shift+D | Changes pane | Must | tested |
| K7 | Ctrl+Shift+B | Browser pane | Must | tested |
| K8 | Ctrl+Shift+F | Files pane | Must | tested |
| K9 | Ctrl+` | Terminal pane | Must | tested |
| K10 | Ctrl+; | Side chat | Must | tested |
| K11 | Ctrl+O | View mode | Must | tested |
| K12 | Ctrl+Shift+M | Permission mode menu | Must | tested |
| K13 | Ctrl+Shift+I | Model menu | Must | tested |
| K14 | Ctrl+Shift+E | Effort menu | Must | tested |
| K15 | Ctrl+Shift+S | Select an element in the Browser | Must | tested |
| K16 | Ctrl+\ | Close focused pane | Must | tested |
| K17 | Ctrl+Alt+W | Take the focused session out of split view | Must | tested |
| K18 | Alt+1–9, Alt+0 | Environment on the new-session screen, new environment | Must | tested |
| K19 | 1–9 | Item in an open menu | Must | tested |
| K20 | Ctrl+/ | List of shortcuts | Must | tested |
| K21 | Ctrl+K | Search and jump | Must | tested |
| K22 | Ctrl+, | Settings | Must | tested |
| K23 | Ctrl+Enter | Send all comments; first button of the next-step card; while Claude works: send now. Alt+Enter: new line | Must | tested |

## 9. Look and window

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| W1 | Spacing, proportions, type and colours of the original, dark | Must | Measured from the images | look | tested |
| W2 | Light theme | Must | **No reference image yet**: derived from the dark one | look, needs images | partial: works and looks right, but there is no light picture of the original to compare with |
| W3 | Follows Windows, or fixed light or dark | Must | Setting | e2e | tested |
| W4 | Size, position and maximised state remembered; off-screen positions corrected | Must | | unit, e2e | tested |
| W5 | Close to the tray, tray menu, quit | Must | Setting to turn off | e2e | tested: closing, and the menu items Open, New chat and an account. The icon itself in the Windows tray was not clicked by hand |
| W6 | Own title bar with Windows' own buttons | Must | Window-controls overlay | look | tested |
| W7 | Animations, reduced motion | Must | Setting and Windows' preference | e2e | tested: movement is there, and stops with the setting or when Windows asks for less |
| W8 | One running copy; second start brings the window up | Must | | e2e | tested |
| W9 | Own icon, no Claude or Anthropic logo | Must | Drawn by a script in the project | look | tested |
| W10 | Installs, Start-menu entry, uninstalls | Must | NSIS per user | installed on this PC | tested |

## 10. Memory

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| M1 | Claude reads and writes user and project CLAUDE.md and auto memory | Must | CLI does it; nothing in the way | live: remembered in one chat, used in a new one | tested: the real CLI saved a memory in one chat and knew it in a new one, and used the project instructions |
| M2 | Shows which memory a session loaded | Must | CLI's context report plus the documented load order | e2e, live | tested |
| M3 | View, edit, delete entries, index kept in step | Must | Memory screen; delete goes to the Recycle Bin | unit, e2e | tested |
| M4 | CLAUDE.md, CLAUDE.local.md, `.claude/CLAUDE.md`, rules, AGENTS.md, imports | Must | Listed by scope, editable | unit, e2e | tested |
| M5 | Auto memory on or off | Must | Same key the CLI uses | e2e | tested |
| M6 | Draft instructions for a folder | Should | Runs `/init` in a chat | e2e | tested |
| M7 | "Saved" and "Recalled" memory lines in the chat | Must | From file tools that touch the memory folder | e2e | tested |

## 11. Import from Claude

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| I1 | Finds what is already shared (transcripts, memory, CLAUDE.md) and says so | Must | No copies made of shared data | live | tested |
| I2 | Titles, folders, archived state, model, effort, mode, stars, parent chats, PRs | Must | Read from the original's session records | unit, live | tested: on made-up records; the real records were read with parent chats and pull requests found, counts only. The pull request chips after a real import were not looked at |
| I3 | Groups, group order and pins | Must | Read from the original's browser storage with my own read-only reader; only the needed names are decoded | unit, live | tested |
| I4 | Preview, choose per chat, group or project | Must | Import screen | e2e | tested |
| I5 | Running it again adds nothing twice | Must | Keyed by the CLI session ID | unit, e2e | tested |
| I6 | Never writes to the original's data | Must | Files opened for reading only; checksums compared in the test | unit, live | tested |
| I7 | Chat open in the original: wait or fork | Must | CLI's list of running sessions | e2e, live | tested |
| I8 | Chats without a folder: files copied to a folder I choose, chat continues there | Must | Copy of the files and of the transcript with the new folder | unit, e2e | tested |
| I9 | List of what could not be transferred and why | Must | Result page, can be saved | e2e | tested |
| I10 | Second Claude Desktop profile made by `cswap desktop` | Should | Also searched | live | tested |

## 12. Accounts and usage

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| A1 | Account menu bottom left: active account, 5-hour and 7-day use and resets of each | Must | `cswap list --json` | e2e with a fake cswap, live | tested |
| A2 | Click switches | Must | `cswap switch <n> --json`, then refresh | e2e, live | tested |
| A3 | Switch automatically, threshold, notice on each switch, stops on quit, never two copies | Must | `cswap auto --json --threshold <pct> --strategy consume-first` | e2e with a fake cswap | tested: switching with a stand-in cswap. The real cswap accepts this strategy in a dry run; no real automatic switch was made |
| A4 | Open chats continue on the new account | Must | See E8 | live | tested |
| A5 | Messages: cswap missing, login expired with the command, every account at its limit | Must | | e2e | tested |
| A6 | `claude.disableAccountDialog` | Must | Not needed: the test passed without it. Left unchanged | live | tested |
| U1 | Usage window: both limits, percent, reset and countdown, per account | Must | | e2e, look | tested |
| U2 | "Now" marker for even use, moving between refreshes | Must | Formula in the brief; cswap's 7-day value when present | unit at start, middle, end | tested |
| U3 | Ahead or under pace in points; when it runs out if before the reset | Must | | unit | tested |
| U4 | Reset passing, stale data with age, missing values shown as nothing | Must | | unit, e2e | tested |
| U5 | Per-model weekly limits and other reported limits | Must | Any limit with a percent and a reset | unit | tested |
| U6 | Codex limits | Must | From Codex's own report | live | tested: the real Codex reports both windows |
| U7 | Live values from the running chat | Must | The CLI's limit events update the active account at once | unit, live | tested: values of the active account came from a real chat |
| U8 | Usage ring in the sidebar foot and quick popover | Must | | look | tested |

Added at my wish, not in the original:

| ID | What | How | Status |
|---|---|---|---|
| T1 | Tokens and cost per chat and model: in, out, combined, cost | Chat menu, session details, context window, `/cost`. Tokens are counted from the transcript, agents included. Cost is what the CLI recorded; answers without a record are priced from the published list | tested |
| T2 | The same over all chats | Settings, Usage. Copied chats count once | tested |
| T3 | ChatGPT tokens per model | From Codex's running totals, since this version; it reports no cost | tested |
| T4 | All accounts together, with an estimate for the month | Settings, Usage, "All together". Weekly limits times the weeks of the month; days without a reading count at the average | tested |

## 13. ChatGPT through Codex

Checked on 30 Dec 2026: the plan is ChatGPT Plus with 0 % of the 5-hour and 0 % of the 7-day limit used. OpenAI's app-server page allows local apps to use Codex's own login; commercial and hosted services may not.

| ID | Feature or state | Mark | How built | Test | Status |
|---|---|---|---|---|---|
| X1 | Runs the installed `codex app-server` | Must | JSON-RPC over standard input and output, one process per chat | live | tested: a real turn with the installed Codex |
| X2 | Codex's own login only | Must | Account type and plan are read, tokens never | code search in tests | tested |
| X3 | Provider picker, manual only | Must | Next to the model picker | e2e | tested |
| X4 | Models and effort levels as Codex reports them | Must | `model/list` | live | tested: the real list of nine models |
| X5 | Streaming text, reasoning, commands, file changes, plan, web search, MCP calls | Must | Mapped to the same timeline | e2e with a fake, live | tested |
| X6 | Approvals and permission modes | Must | Manual, Accept edits, Plan, Auto, Bypass mapped to Codex's approval policy and sandbox | unit, live | tested |
| X7 | Hand-over: summary, recent messages, changed files, shown and editable before sending | Must | Built locally without a model call | unit, e2e | tested |
| X8 | Change marked in the chat; one history shown across both | Must | Segments in MultiCode's catalogue | e2e | tested |
| X9 | Never moves a chat on its own | Must | No code path without a click; at the limit only a message | unit, e2e | tested |
| X10 | Remaining use in the account menu and usage window | Must | `account/rateLimits/read` | live | tested: real values read |
| X11 | Unavailable features named | Must | Side chat, Ultracode, code review card, app tools and widgets, `/` commands of Claude are marked | e2e | tested |
| X12 | Send a correction while it works, stop | Must | `turn/steer`, `turn/interrupt` | live | tested |

## 14. More Should items

| ID | Feature | How built | Test | Status |
|---|---|---|---|---|
| H1 | PR status: checks, title, state | `gh pr view --json` | e2e with a fake gh | tested |
| H2 | Auto-fix failing checks and new review comments | Sends a message to the chat when something new fails; off by default, per PR | e2e with a fake gh | tested |
| H3 | Merge when ready, only when turned on for that PR | `gh pr merge --auto --squash` | e2e with a fake gh | tested |
| H4 | Archive when the PR merges or closes | Setting | e2e | tested |
| H5 | Plugin browser: install, enable, disable, uninstall, by scope; marketplaces | `claude plugin … --json` | e2e, live list | tested |
| H6 | MCP servers: state, tools, reconnect, enable, disable, add, remove, by scope | CLI control calls and `claude mcp` | e2e, live | tested |
| H7 | Claude lists, reads, messages, renames and archives other MultiCode sessions | MCP tools with approval as documented | e2e, live | tested |
| H8 | Settings for everything above | Settings window | e2e, look | tested |
| H9 | Create a pull request | Button in the Changes pane; Claude commits, pushes and runs `gh pr create` | e2e | tested |
| H10 | Break reminders and quiet hours | Settings page seen in the images; mutes notifications | unit, e2e | tested |

## 15. Settings pages seen in the images

| ID | Page | Mark | Status |
|---|---|---|---|
| G1 | Accounts and usage | Must | tested |
| G2 | Appearance: theme, fonts, width, zoom, motion, contrast, scroll on send, single-key shortcuts | Must | tested |
| G3 | Notifications | Must | tested |
| G4 | Instructions and memory | Must | tested |
| G5 | Code: branch prefix, worktree location, default view, code font and theme, suggestions, bypass switch, auto-archive, link target | Must | tested |
| G6 | Environments | Must | tested |
| G7 | Plugins, skills, MCP servers | Should | tested |
| G8 | Browser: approved sites, clear data | Must | tested |
| G9 | Import from Claude | Must | tested |
| G10 | ChatGPT | Must | tested |
| G11 | Wellbeing: break reminders, quiet hours | Should | tested |
| G12 | App: start with Windows, tray, data folder, versions | Must | tested |
| G13 | Billing, privacy, API keys, sign-in methods | Out | |

## 16. Later

| ID | Feature | Mark | Implementation | Test | Status |
|---|---|---|---|---|---|
| R1 | SSH | Later | Environment menu or /ssh, OpenSSH terminal running Claude or Codex on a host | unit | partial: in the app up to the refused connection; no real host tried |
| R2 | WSL | Later | Environment menu or /wsl, default or named distribution, Claude or Codex terminal | unit | partial: not installed on this PC, which the app says; never starts the installer |
| R3 | Remote Control | Later | Environment menu or /rc, explicit confirmation before starting claude remote-control for a project | unit | partial: the real CLI starts and asks for trust; not connected from another device |
| R4 | Voice | Later | /voice and composer menu, local Windows dictation with draft review, local read-aloud on replies | unit | partial: recognition checked with a sound file, microphone opens, reading aloud works. English only: Windows has no Czech recogniser here. Not tried with a person speaking |
| R5 | Computer use | Later | Opt-in accessible Windows controls under Settings > Browser. Single-use approval for each read, activation or field replacement. | unit | tested with a real classic window: read, type, press, password stays hidden |

## 17. Out

Regular Claude chat, connectors, scheduled tasks, cloud sessions, enterprise admin settings, iOS Simulator, publishing artifacts, sharing chats to claude.ai, the app's "What's new" pages, the virtual pet. MCP servers from the CLI configuration still work.

## 18. Learned about the original

In my own words, from its docs, data structure and behaviour.

- It keeps one small JSON record per chat, in folders by account and organisation, next to the transcript that the CLI writes. The record holds the title, folder, model, effort, mode, archived and starred flags, links to the parent chat and to pull requests. Groups, pins and list order live in browser storage. Transcripts and auto memory are shared with the CLI.
- Deleting a chat without a folder also deletes its scratch folder.
- A chat started from another one is shown under it.
- Its sidebar mixes three states: a spinner while running, an orange dot when it waits for me, a blue dot when it finished unread.
- A suggested prompt is never sent by Enter alone; it has to be accepted first.
- Permission mode is remembered per folder, except Plan.
- With a worktree, project settings, hooks and skills come from the main checkout, while CLAUDE.md and rules come from the worktree.
- The CLI keeps a small file per running process with the chat it has open, which is how another app can tell that a chat is in use.

## 19. What still differs from the original

- Not there on purpose: the Chat side with its switch, Your library, What's new, approving from the phone, billing, privacy and API keys (sections 16 and 17).
- Added: the permission mode and the provider stand in the row under the message box; accounts, ChatGPT and the import have their own places.
- "Effort" says Default until one is chosen, where the original always names a level.
- What Focus shows is my reading of its name: my messages and the last answer of each turn. The pictures only show that it exists.
- The names of settings are my own words, and a few pages are divided differently.
- The light theme is derived from the dark one, because there is no light picture.
- The marks for running, waiting, finished and failed are my own design.
