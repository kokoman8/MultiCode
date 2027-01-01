# MultiCode

**One Windows workspace for Claude Code and OpenAI Codex.** Ask about a project, review the patch beside the conversation, run a test in the terminal and hand the next step to another model. Bring your own CLI login. No MultiCode account required.

[Get started](#get-started) · [Set up account switching](docs/accounts.md) · [Help test MultiCode](CONTRIBUTING.md) · [Roadmap](#roadmap)

![MultiCode showing a weather station display fix, simulator results and the Git diff side by side](docs/images/workspace.png)

*Real MultiCode windows with fictional chats, accounts, usage and simulator results.*

## Why I built it

I wanted the coding experience I liked in Claude Desktop without having to run Claude Desktop. I wanted to keep my project folders, conversations and tools together even when I changed providers. You can use Codex alone. For Claude, MultiCode still runs the Claude Code CLI.

Another reason was the discovery of **Umber Finch**, a device inspection test in Claude Desktop that critics called spyware. [Axios reported](https://www.axios.com/2026/12/29/anthropic-backlash-claude-secret-tracking-tool) that Anthropic described it as a test to detect account farms and resellers. I wanted a desktop interface that adds no analytics of its own to the CLI workflow.

**Privacy has limits.** MultiCode has no built-in analytics service. The CLIs still contact their providers and may collect telemetry. [Reporting on the investigation](https://www.tomshardware.com/tech-industry/artificial-intelligence/anthropic-disables-hidden-claude-desktop-device-inspection-test-following-spyware-accusations-umber-finch-component-could-tally-keypresses-check-open-ports-and-scan-hardware-to-detect-misuse) also mentions similar tooling in Claude Code. MultiCode cannot guarantee what a CLI collects. Review [Claude Code data usage](https://code.claude.com/docs/en/data-usage) and your provider settings before sharing sensitive work.

Chat history and settings can contain local paths, code and messages. Tools, browser previews, plugins, remote sessions and account helpers can make their own network requests. Only open projects you trust and check the proposed context before changing providers.

[Privacy](PRIVACY.md) > [Changelog](CHANGELOG.md) > [Building and signing](docs/releases.md)

## Setup, updates and preferences

On 0.1.1 or earlier, install the [latest version](https://github.com/kokoman8/MultiCode/releases/latest) manually to enable update checks. This Windows build is unsigned.

- **Settings > Setup** checks installed CLIs and logins. The guide opens automatically with a new profile.
- **Settings > App > Check for updates** looks for a newer stable Windows release. Turn on automatic checks for a notification at startup or during daily checks. Choose **Download and install**, finish active work, then confirm. Reopen MultiCode from Start after installation.
- **Settings > App > Back up** saves portable preferences to JSON. On the other PC choose **Restore** and review the list before confirming. Sign in separately and configure paths and tool permissions on that PC.

## Get started

Use **64-bit Windows on Intel or AMD**. Choose one provider or install both. Each needs its own eligible account.

1. **Set up a CLI** in Windows PowerShell with the steps below. Skip this if it already works in the expected location.
2. **Install MultiCode.** When a release is available, download `MultiCode-Setup-<version>.exe` from this repository’s **Releases** section, run it and open MultiCode from Start. It installs for your Windows user. If there is no release yet, use the [source instructions](#run-from-source).
3. Click **New**, choose a trusted folder under the message box and select your provider and model. Keep permissions on **Manual** for the first run. Try “Explain how this project starts. Please don’t change any files.”
4. If you installed tools while MultiCode was open, quit from the tray and reopen it so it picks up the new PATH.

### Claude

Follow the [native Windows setup](https://code.claude.com/docs/en/setup). Install [Git for Windows](https://git-scm.com/download/win) for Git features and Bash. Open a fresh PowerShell window after installing Claude.

```powershell
claude auth login
claude auth status
Test-Path "$HOME\.local\bin\claude.exe"
```

The last command should print `True`. MultiCode looks there directly. A WSL-only or npm installation elsewhere won’t satisfy that check. You can also start login from **Claude Code login → Sign in to Claude Code** in the bottom left. Wait for the command to appear, press Enter and finish in the browser.

### Codex

With [Node.js](https://nodejs.org/) installed, follow the [Codex CLI guide](https://developers.openai.com/codex/cli/) or run these commands in PowerShell.

```powershell
npm.cmd install -g @openai/codex
codex.cmd login
```

Finish in the browser. Under **Settings → ChatGPT**, click **Check again**. If detection fails, run `where.exe codex` and check that the npm folder is on your Windows PATH.

## Quote a reply

Select text and click **Quote**. Type beside the selection and press Enter to attach your reply to the draft. Shift+Enter adds a line. Click a card to edit it or use its cross to remove it. Send when ready.

## What changes compared with Claude Desktop?

| Workflow | MultiCode |
| --- | --- |
| Models | Pick Claude or Codex in the composer. Review a handoff before sending context between providers. |
| Accounts | Use the current Claude CLI login or manage several with cswap. Codex uses its own login. |
| Conversations | Search, group, star, archive, resume and fork chats. Import existing Claude sessions. Queue messages or interrupt a turn. |
| Code review | Inspect Git diffs, comment on individual lines, edit files and work on separate branches in Git worktrees. GitHub pull request features use an authenticated GitHub CLI. |
| Tools | Keep a terminal, browser preview, side chat and background tasks beside the conversation. Pop panes into separate windows. |
| Context | Manage instructions, memory, skills, plugins and MCP servers. Choose folders, environments and permission modes. |
| Connections | Work locally or configure WSL and SSH with the CLI installed on the target. |
| Usage | Check available plan windows, reset times and token estimates. Customize appearance and shortcuts. |
| Scope | This is an independent coding client. General Claude Desktop chat, billing, account privacy controls and phone approvals remain outside the app. |

See the [detailed feature checklist](PARITY.md) for individual behaviors and limitations. Features vary by provider.

## Several Claude accounts

Already have access to more than one account and unsure whether to commit to a more expensive plan? Compare usage and switch between authorized logins from the bottom left. **Automatic switching is off by default.** When enabled, it favors available weekly allowance that resets soonest. It can switch before the default 90% threshold.

<img src="docs/images/accounts.png" width="372" alt="Three fictional Claude profiles with five-hour and weekly usage, manual selection and the automatic switch toggle">

[Install cswap, add accounts and understand priorities](docs/accounts.md). Each account keeps its own limits. Use accounts in line with provider terms and organizational policies.

## Run from source

Install Git and **Node.js 24 x64** with npm. Clone the repository or extract the source ZIP. Open PowerShell in the folder containing `package.json`.

```powershell
npm.cmd ci
npm.cmd run dev
```

To build your own installer, stop the dev process and run `npm.cmd run dist`. Look in `release\`. The first build needs internet access for dependencies, Electron and packaging tools. CLI executables and credentials are separate.

## Roadmap

- Google Antigravity CLI support
- Open-source coding CLIs, starting with OpenCode
- Grok CLI support
- macOS support, starting with Apple silicon

## Help test MultiCode

I’m looking for people to try a fresh install, bring a real project through a few everyday tasks and tell me where things get confusing. Reports from different Windows setups are especially helpful. [See the testing guide](CONTRIBUTING.md) for reproducible examples and ways to contribute without sharing private data.

MultiCode is an independent community project with no affiliation to Anthropic, OpenAI or Google.

## License

Copyright (c) 2026 kokoman8. MultiCode source is licensed under the [GNU General Public License version 3 only](LICENSE), without warranty. Third-party dependencies and external CLIs retain their own terms, including the [Claude Agent SDK](https://code.claude.com/docs/en/legal-and-compliance).
