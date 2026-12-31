# Test the three ACP agents

This branch is for volunteers with **one** of the following CLIs. Simulated tests check MultiCode's side of the protocol. Real provider compatibility, login and billing still need verification. Use a disposable project without secrets. Requests can cost money or consume your plan.

| Provider | Required on Windows PATH | Command launched by MultiCode |
| --- | --- | --- |
| [Antigravity](https://antigravity.google/docs/ide/extensions/acp/) | agy.exe | `agy acp` |
| [OpenCode](https://opencode.ai/docs/cli/acp) | opencode.exe | `opencode acp` |
| [Grok Build](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/15-agent-mode.md) | grok.exe | `grok agent stdio` |

Install a native executable using the provider's instructions. Shell wrappers alone, including npm .cmd shims, won't work in this preview. In a fresh PowerShell run `where.exe agy.exe` (substitute your executable). Launch the regular CLI once to sign in and choose a working model. For OpenCode you can use `opencode auth login`. Check the provider's approval settings before connecting. MultiCode does not force automatic approval. The CLI can still act independently under its own policies.

## Run without replacing your installed app

On Windows x64, install Git and Node.js 24. Quit MultiCode from the tray first. Use a new directory.

```powershell
git clone --branch feature/acp-preview --single-branch https://github.com/kokoman8/MultiCode.git MultiCode-preview
cd MultiCode-preview
npm.cmd ci
npm.cmd run preview:acp
```

The preview command uses a separate MultiCode settings folder in `%APPDATA%\MultiCode-ACP-Preview`. CLI credentials, CLI histories and project files still belong to your Windows user. No need to install Claude or Codex for this test.

1. Click **New**. Pick a disposable local folder. Click **ACP preview** at the top right. Verify the path, select your agent and click **Connect**. The session uses the displayed folder directly, ignoring worktree and environment selections.
2. Ask “Remember the word orchard. Reply with just OK.” Then ask “What word did I give you?” Check that context survived the second turn.
3. Put a short README in the folder. Ask the agent to read it. If prompted, deny access and check the response. Try again with **Allow once** if offered. MultiCode sends cancellation for a denial and never selects permanent approval.
4. Ask for a longer reply and click **Stop session**. Reconnect and verify that the chat starts empty. Closing the window also ends the session. Stopping cannot undo actions already taken.

This first preview supports text and tool status updates. It has no sidebar history, resume, attachments, model picker, usage tracking, handoffs or host filesystem/terminal callbacks for ACP agents. Agents that require those client capabilities may fail. CLI-side logs and history may persist.

[Report your results](https://github.com/kokoman8/MultiCode/issues/new) with the agent name, CLI version, Windows version, branch commit (`git rev-parse --short HEAD`), working steps and first failure. Include only sanitized errors. Please leave out tokens, email addresses, private paths, code and chat logs.

For a simulated check without a subscription, run `npm.cmd run build` then `node tests/e2e/run.mjs acp`.
