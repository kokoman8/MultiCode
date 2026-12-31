# Privacy in MultiCode

MultiCode is a Windows client. It has no MultiCode account, central chat server or built-in analytics service. The CLIs and other programs it starts have their own network access and policies. This page describes the stable source branch. Check the [changelog](CHANGELOG.md) for availability in packaged releases.

## What stays on this PC

- Open **Settings → App → Data folder** to find the active profile. It normally lives at `%APPDATA%\Switchboard`. This includes preferences, chat metadata, local transcripts, usage records, search data, media and Electron browser storage. Some settings files have a second backup copy.
- Claude Code stores its own project transcripts under `%USERPROFILE%\.claude\projects`. Codex and cswap also maintain their own data outside MultiCode. Importing Claude history reads local records. Sending a new message can make earlier context available to the selected provider.
- Saved environment variable values use Electron safeStorage on Windows. The programs you run can receive the decrypted values. Treat transcripts, settings, tool output, media and local project files as readable by other processes running as your Windows user.
- Preference backups are plain JSON. They include appearance, model identifiers, notification schedules and other UI preferences. They exclude chats, credentials, saved environments, editor and project paths, automatic switching, permission overrides and update consent. Inspect them before sharing.
- Uninstalling leaves the profile in place. Quit from the tray before managing local files. Removing a local copy does not remove a provider's records or other CLI histories.

## When information leaves the PC

| Action | Recipient and information |
| --- | --- |
| Claude chat | The installed Claude Code CLI receives your message, working directory, attachments and selected options. Relevant context, code and tool output can go to Anthropic or the configured service. See [Claude Code data usage](https://code.claude.com/docs/en/data-usage). |
| Codex chat | The installed Codex CLI receives the prompt, selected options and project context. Files, attachments and command results can reach OpenAI or the configured backend. See [OpenAI data controls](https://help.openai.com/en/articles/7730893-data-controls-faq). |
| Handoff | MultiCode sends the reviewed handoff to the destination CLI. That agent can also inspect the working folder and use its own session history. Check both the provider and active account first. |
| Startup and login | Opening the app can start CLI checks for accounts, available models and limits. Setup asks Claude for auth status and Codex for account state. The CLIs may contact their services. Sign-in uses their terminal and browser flows. |
| cswap | This optional third-party tool manages Claude credentials and can poll account usage. Switching changes the shared Claude login, including for other programs using it. |
| Update checks | Manual checks, or optional checks at launch and every 24 hours, request the latest public release from GitHub. Downloads contact GitHub and its asset hosts. These requests expose ordinary connection details such as IP address and user agent. The installed version is compared locally. No chats or project paths are included by the updater. |
| Other tools | GitHub CLI can query repositories and pull requests. SSH sends commands to the chosen host. Browser pages contact their own sites, address-bar searches use DuckDuckGo, and widgets may fetch libraries from public CDNs. MCP servers, plugins, hooks, remote control and project scripts can communicate independently. |

Provider telemetry, retention and training settings vary by account and CLI version. MultiCode cannot enforce provider-side deletion or guarantee that a tool stays offline. A permission prompt governs the requested action, not every network request a program might make.

## Reporting problems

Use a disposable project. Remove email addresses, tokens, private paths, organization names and source code from issues. Never upload an entire application profile or credential file.
