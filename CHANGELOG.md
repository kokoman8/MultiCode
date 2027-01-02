# MultiCode changelog

## 0.1.4

[Windows release](https://github.com/kokoman8/MultiCode/releases/tag/v0.1.4) (unsigned)

- Click a chat photo to zoom to twice its displayed size around the clicked area. Click again to fit it to the window.
- See the model on Claude subagent cards and in the detail pane when the CLI reports it.
- Keep the newest messages in view when returning to a long chat as message heights settle.

## 0.1.3

[Windows release](https://github.com/kokoman8/MultiCode/releases/tag/v0.1.3) (unsigned)

- Keep ChatGPT visible after a usage refresh timeout, label cached limits and retry automatically.
- Fix Claude resume failures after rewinding or forking a conversation containing Codex messages.
- Recover saved Codex rewind points using the preceding Claude message. If the rewind predates Claude, start with fresh context without automatically forwarding Codex history.

## 0.1.2

[Windows release](https://github.com/kokoman8/MultiCode/releases/tag/v0.1.2) (unsigned)

- Refresh live messages and working indicators when an unfocused chat resumes after idle cleanup.
- License MultiCode under GPL-3.0-only.
- Reply beside selected text and attach multiple editable quote cards to a draft.

- Open Setup on first launch, detect Claude Code, Codex and cswap, and check provider logins.
- Check for Windows releases on demand or opt into automatic checks. Download the installer inside MultiCode and confirm before quitting.
- Back up portable preferences and review which fields will change before restoring.
- Add Windows build and test automation, a signing requirement for release tags, privacy notes and issue forms.

## 0.1.1 · 31 December 2026

[Windows release](https://github.com/kokoman8/MultiCode/releases/tag/v0.1.1)

- Keep Claude chats active during tracked background tasks. Include waiting time in the final duration and defer completion notifications.

## 0.1.0 · 31 December 2026

[First public release](https://github.com/kokoman8/MultiCode/releases/tag/v0.1.0)

- Windows x64 workspace with Claude Code, Codex, context handoffs, local Git review, terminal and browser panes, and optional cswap account switching.
