import { lstat, mkdtemp } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const bridgeVars = ['SHEPHERDR_WORKER_SOCKET', 'SHEPHERDR_WORKER_TOKEN']
const timeoutSeconds = 3600

function prompt(profile, taskId, brief) {
  const tools = profile === 'agy'
    ? 'Use the terminal commands "$REX_WORKERS_CALLBACK" ask \'decision\', "$REX_WORKERS_CALLBACK" clarify \'context question\', "$REX_WORKERS_CALLBACK" progress \'milestone\' and "$REX_WORKERS_CALLBACK" report \'final outcome\'. Pass the text as one safely quoted argument.'
    : 'Use the ask, clarify, progress and report tools of the rex-workers MCP server with a text field.'
  return [
    'Rex Workers assignment ' + taskId + '. ' + tools,
    'You are a temporary contractor, not the controller. No delegation, Rexherd or project administration. Work only in this assignment. Send progress for material milestones only.',
    'Use ask for human decisions. Use clarify only for missing factual context from the assigning agent (never permissions or decisions). One question at a time; wait for the returned answer. Leave trust, sign-in and local approvals to the terminal operator.',
    'Report exactly once, only at the end: outcome, evidence, and remaining gaps. Never report a pending question as a result.',
    'If a tool fails, is cancelled or is unavailable, stop and tell the operator in this terminal. Do not retry blindly or claim delivery.',
    'Do not reveal environment values or credentials. Follow human interventions first.',
    '', brief,
  ].join('\n')
}

// A studio assignment keeps private scratch space but uses the installed
// CLI's own login. No Roam provider settings or credentials are transferred.
export async function prepare({ profile, executable, taskId, brief, cwd, home, env, callback, nativeHome }) {
  for (const path of [executable, cwd, home, callback, env?.SHEPHERDR_WORKER_SOCKET]) {
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0')) throw new Error('Expected absolute worker paths')
  }
  for (const value of [taskId, brief, env.SHEPHERDR_WORKER_TOKEN, env.PATH]) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('Missing or invalid worker inputs')
  }
  const stat = await lstat(home)
  if (nativeHome !== undefined && (!isAbsolute(nativeHome) ||
      env.ANTHROPIC_API_KEY || env.OPENAI_API_KEY)) throw new Error('Invalid native profile environment')
  if (env.HOME !== (nativeHome ?? home) || !stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077)) {
    throw new Error('Expected a private worker HOME')
  }

  const message = prompt(profile, taskId, brief)
  const server = { command: process.execPath, args: [local('./mcp.mjs'), callback] }
  const launch = (args, extra) => ({ command: executable, args, env: { ...env, ...extra } })

  switch (profile) {
    case 'claude': {
      // Only references, never the expanded capability, go into --mcp-config.
      const refs = Object.fromEntries(bridgeVars.map(key => [key, '${' + key + '}']))
      const config = { mcpServers: { "rex-workers": { ...server, env: refs } } }
      return launch([
        ...(nativeHome ? [] : ['--bare']), '--setting-sources', 'user', '--disable-slash-commands', '--no-chrome',
        '--mcp-config', JSON.stringify(config), '--strict-mcp-config', message,
      ], {
        ...(!nativeHome && { CLAUDE_CONFIG_DIR: await mkdtemp(join(home, 'claude-')) }),
        CLAUDE_CODE_TMPDIR: await mkdtemp(join(home, 'claude-tmp-')),
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        DISABLE_AUTOUPDATER: '1',
        MCP_TOOL_TIMEOUT: String(timeoutSeconds * 1000),
      })
    }
    case 'codex': {
      const fields = { ...server, env_vars: bridgeVars, tool_timeout_sec: timeoutSeconds }
      const table = Object.entries(fields).map(([k, v]) => k + '=' + JSON.stringify(v)).join(', ')
      return launch([
        '--no-daemon', ...(nativeHome ? [] : ['-c', 'cli_auth_credentials_store="file"', '-c', 'mcp_oauth_credentials_store="file"']),
        '-c', 'mcp_servers.rex-workers={' + table + '}', message,
      ], nativeHome ? {} : { CODEX_HOME: await mkdtemp(join(home, 'codex-')) })
    }
    case 'agy':
      return launch(['--no-server', '--prompt-interactive', message], { REX_WORKERS_CALLBACK: callback })
    default:
      throw new Error('Unknown worker profile')
  }
}
