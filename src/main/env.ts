// Environment for the programs MultiCode starts.
// When the app itself was started from inside a Claude session, that session's
// variables would redirect or reconfigure the CLI, so they are removed.

const INHERITED =
  /^(ANTHROPIC_|CLAUDE_CODE_|CLAUDE_AGENT_SDK_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$|MCP_(CONNECTION|SERVER)_|ELECTRON_RUN_AS_NODE$|SWITCHBOARD_)/i

export function cleanEnv(extra: Record<string, string> = {}, source: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && !INHERITED.test(name)) env[name] = value
  }
  return { ...env, ...extra }
}

/** Variables a saved environment may not set, because they would move the CLI to another login or server. */
export const isProtected = (name: string): boolean =>
  /^(ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)|CLAUDE_CODE_OAUTH_TOKEN|CLAUDE_CONFIG_DIR)$/i.test(name)
