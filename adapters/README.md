# Interactive worker adapters

These are launch plans, not proof of an authenticated session. The execution service
must opt in, select an authorized executable and clean checkout, and spawn the
result of `prepare` with that cwd, inherited **TTY** stdio and `shell: false`.
Never launch through a shell, pipe the prompt into stdin, or send keystrokes.

## Studio: use the installed CLIs

`./lab studio` runs only the bridge for desktop Roam and enables only
live profiles on this Mac. Each worker starts a fresh interactive CLI in Rex
using the operator's normal HOME in the selected shared project. The launcher
looks in ~/.local/bin, /opt/homebrew/bin and /usr/local/bin. It does not import
shell startup scripts, copy credentials, set API keys or resume existing sessions.
The CLI can read its own settings, refresh credentials and write history. Check
account and billing there: a configured API provider is not necessarily a subscription.

- Claude Code uses normal auth (not bare), user settings and explicit MCP.
- Codex keeps the native credential store and starts without attaching to a daemon.
- Antigravity uses the embedded server and terminal callback. Callback environment
  propagation and the installed account still need a live test.

The bridge publishes matching profiles to the owner and top-level Roam agents; tool-initiated live launches require a positive Ask decision. Launch
only trusted tasks, review native permission prompts and check outcomes on disk.
The following trial-only flags and private HOME rules do **not** apply to Studio.

## Workshop: choose an isolated profile

The default `./lab up` exposes only a scripted file inspection. Pi runs in Roam, never as a Rex profile.

For a real account, stop the lab. In a private shell supply **only** the
desired absolute executable (`LAB_CLAUDE_BIN`, `LAB_CODEX_BIN` or
`LAB_AGY_BIN`) and its trial-only environment variable below. Do not put keys
on the command line or in the repo. For agy, only on an isolated account,
set `LAB_AGY_ISOLATED_ACCOUNT=yes` instead of a key. Then:

1. `./lab up --live-workers` (or `./lab station peer-studio --live-workers` on
   an execution station). Check `./lab status`. The flag enables those profiles
   **for agents too** until shutdown. Only the matching local checkout is offered for live dispatch. Remote live dispatch needs a trusted mapping first.
2. In a session open **+ → Rex Workers → New external assignment**. Select the live
   profile, give it a limited brief and confirm. No Roam account for a model
   is needed for this path. Use `./lab takeover ID` on the execution host
   for terminal prompts. Never type secrets through that command.
3. Use `./lab down`, unset those environment variables, then `./lab up` to
   return to demo-only mode. Ending a report does not necessarily exit a CLI.

| Profile | Native interface | Trial authentication and limits |
| --- | --- | --- |
| `claude` | Claude Code 2.1.358: interactive prompt, `--bare`, strict explicit stdio MCP. | `LAB_CLAUDE_API_KEY` → `ANTHROPIC_API_KEY`. Bare mode skips Keychain, OAuth and user hooks. No Stop hook: an ordinary turn end is **not** a report. |
| `codex` | Codex 0.160.0: interactive prompt, `--no-daemon`, per-invocation stdio MCP and file credential stores. | `LAB_CODEX_API_KEY` → `OPENAI_API_KEY`. The TUI may still require dedicated login. No daemon attach or permission bypass. |
| `agy` | Provisional: `--no-server --prompt-interactive`; the agent must run `"$REX_WORKERS_CALLBACK" ask '…'` or `"$REX_WORKERS_CALLBACK" report '…'` in its terminal tool. | No key mapping. **Keep off on a normal account**: embedded server mode does not establish OS credential isolation. Requires a clean account/VM, trial-only login, command approval and callback env propagation. |

Claude has separate
`CLAUDE_CONFIG_DIR` and `CLAUDE_CODE_TMPDIR` under the assignment HOME.
The service owns the key mappings. Never load ambient credentials. Use only a
fresh private user-owned HOME (0700, not a symlink), a sanitized env including
PATH with Node, and a trusted callback executable. Claude and Codex each
get a fresh profile directory inside that HOME. Remove the trial tree only
after the worker exits. HOME and tool selection are **not a security sandbox**:
host policies, OS services and native tools can still access local resources.
Use a dedicated account/VM if isolation is uncertain. Stop at any unexpected
login, trust or permission barrier; a human must handle it in Rex. Don't relax
permissions, import an existing profile or silently switch to another harness.

## Delivery semantics

- A single positional prompt carries the brief, including newlines or leading
  dashes. Briefs, questions and reports can appear in process arguments or
  history: **do not put secrets in them**. Worker capability and provider values
  are environment-only. Don't log the returned environment.
- The Claude/Codex MCP server exposes `ask` (human decision), `clarify` (factual context from the orchestrator), `progress` (milestone) and `report` (final evidence). Each takes `{ "text": "…" }`. The
  callback gets the action and text as separate arguments plus the scoped
  `SHEPHERDR_WORKER_SOCKET` and `SHEPHERDR_WORKER_TOKEN` in its environment.
  The service owns question IDs, stale-answer rejection and report deduplication.
- Ask and clarify block for the answer. Manual launches route both to the owner. Report requires exit 0 and `ok`; the orchestrator
  must still verify the outcome. A text response in the TUI, idle state, exit,
  tool timeout or lost connection never triggers completion. Delivery requires
  an explicit agent tool call; if absent, inspect the worker in Rex.
- MCP requests a one-hour tool timeout; clients may impose shorter limits.
  Cancellation stops waiting locally, **not** a guaranteed rollback of a
  submitted question/report. Reconcile service state before doing anything else.

## Tests

`node --test adapters/index.test.mjs` runs only fake executables and callbacks
in temporary homes. It checks prompt and argv framing, interactive flags,
the agy command form, and stdio MCP including stale failure
and cancellation. It does **not** test real authentication, TUI behavior, MCP
client configuration loading or whether a model follows the instructions.
