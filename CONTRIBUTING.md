# Help test MultiCode

Try a disposable project with a few files. Start with one CLI and no cswap. Check that you can open a folder, ask a read-only question and resume after quitting from the tray. Then try one of these workflows.

- Review a small edit in Changes and comment on a line.
- Preview a Claude-to-Codex handoff. Check what would be sent before confirming.
- Add an authorized second Claude login and verify the check mark after switching. Leave automatic switching off if accounts have different sharing rules.
- Try large fonts, keyboard navigation or a second monitor.

Open a GitHub issue with Windows version, MultiCode version, CLI versions, install method, steps, expected result and actual result. Include the first confusing instruction if setup failed. Use fictional paths and screenshots. Remove email addresses, tokens, private source, chat history and organization names. Report security issues privately to the maintainer.

## Development checks

Follow the [source setup](README.md#run-from-source), then run these from the repository root on Windows with Git installed.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:e2e
```

The Electron tests use temporary projects and stand-in providers. For account changes only, run `npm.cmd run build` then `node tests/e2e/run.mjs accounts gallery`. The gallery writes mock screenshots to `test-output/shots`. Inspect them before copying into `docs/images`. Keep local transcripts, credentials, installers and dependency folders out of commits.

For code changes, describe the user-visible result, add a focused regression test and list the checks you ran. For a new provider, start with an issue about login, permissions, session storage and context sharing.
