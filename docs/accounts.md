# Claude accounts and cswap

For a single Claude login, follow the [normal setup](../README.md#claude) and stop there. Codex has a separate login. MultiCode uses [claude-swap](https://github.com/realiti4/claude-swap) for Claude account switching and plan usage. This third-party program can store and replace your Claude login. Review its documentation before trusting it with credentials.

## Set up on Windows

1. Sign in with `claude auth login` and check `claude auth status`. Use the same Windows user that runs MultiCode.
2. Install [uv for Windows](https://docs.astral.sh/uv/getting-started/installation/) if needed. Open a new PowerShell window and run the following.

```powershell
uv tool install claude-swap
uv tool update-shell
```

3. Reopen PowerShell. MultiCode looks for the executable in the default uv tools directory. Check it before adding any accounts.

```powershell
Test-Path "$HOME\.local\bin\cswap.exe"
cswap --version
```

   The first result should be `True`. If it is false, compare `uv tool dir --bin` with that folder. A custom tools directory or WSL install can work in a terminal while remaining invisible to MultiCode. The commands here were checked against cswap 1.9.0.

4. Register your current login once, then add another authorized login in the browser.

```powershell
cswap add
cswap login
cswap list
```

5. Quit MultiCode from the tray and reopen it. Click the bottom-left account and **Refresh**. Check the active mark against `cswap status`. To add more accounts later, click **Add Claude account**, wait for the command, press Enter, finish browser sign-in and close the terminal dialog. Check the email in the browser before approving.

## Pick an account

Click a row to switch. **This changes the shared Claude Code login.** Open chats use the new account from their next message. This can affect CLI sessions outside MultiCode too. Finish active work first and check which account may receive the project's context. Keep work and personal data within their permitted boundaries.

If a login expires, use **Log in again** or run `cswap login 2` for account 2. Use the actual number from `cswap list`. To pause automatic selection for that account use `cswap disable 2`, then `cswap enable 2` to restore it.

## What gets priority?

With at least two accounts, turn on **Switch automatically** in the account menu if you want it. The default is off. MultiCode starts this command with the selected percentage.

```text
cswap auto --json --threshold 90 --strategy consume-first
```

- **Soonest weekly reset wins** among eligible accounts. If Field Lab resets tonight and Personal resets Friday, cswap can move to Field Lab now, even when Personal has more unused capacity. When Field Lab's five-hour window refreshes, it can become the preferred choice again.
- **90% used** is the default point to switch away. Five-hour and weekly windows matter. Change the percentage in the menu. A per-account threshold in cswap can override it. The threshold is a preference, not a hard cap. If all accounts are above it, cswap may still pick one. Provider limits still apply.
- **Manual priority tiers do not affect this mode.** Only cswap's separate `priority-consume-first` strategy uses `cswap priority`. MultiCode requests `consume-first`. If another automatic switcher is already running, its settings govern switching. Avoid running two.

See [cswap's selection rules](https://github.com/realiti4/claude-swap/blob/main/docs/auto-switch.md) for exceptions and polling behavior. For missing usage, check `cswap list` locally and refresh. Never paste the raw output, credentials or account files into a public issue.
