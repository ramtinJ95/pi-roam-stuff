# Igor’s Pi Roam plugins (isolated trial)

Source: [howaboua-agent-stuff, dev at 0136fe5](https://github.com/IgorWarzocha/howaboua-agent-stuff/tree/0136fe5541e35f371a37b9d162ac503aa5e224b0/roam). `upstream.json` pins the commit, reviewed build scripts, Bun archive and packaged tree. Not `main` or the published plugin packages: the latter miss changes such as Feed mentions for Bots and the Cards attachment renderer.

Since `6e689d6`, Feed shows the source when composing a reply and resolves reposts to the original thread within the same workspace. The other staged changes concern Codex Fast mode and layout. No build script or dependency lock changes.

## Prepare or check

On Apple Silicon with Pi Roam 1.12.0 (bundled Node 26.15.1), run from this directory:

```sh
node='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node'
env -i PATH=/usr/bin:/bin "$node" sync.mjs stage
env -i PATH=/usr/bin:/bin "$node" sync.mjs check
env -i PATH=/usr/bin:/bin "$node" sync.mjs update
```

- `stage` fetches the pinned public commit when absent, prepares and checks the packages, then publishes `staged/` by rename. If it already exists, this checks it without replacing it. The last 12 lines are absolute plugin directories. `staged/` and `.cache/` are local and ignored.
- `check` is offline. It verifies the complete package tree against the pin, discovers the 12 plugins, checks manifest requirements against the bundled built-ins, validates Vault’s WASM and builds all 36 server/worker/web facets with the bundled Chord API and Roam host packages. It runs only the files-only CLI `plugin check <folder> --json` (1.12.0 rejects `--dir` for that verb) under a disposable HOME and network denial. No plugin evaluation, service, npm install into a Pi, sign-in or model call. Passing builds do not prove live permissions, UI or wake behavior.
- `update` compares `refs/heads/dev`. Exit 0 means current. Exit 2 means a new commit was fetched for review in `.cache/source.git`; neither pin nor staged files are changed. Other failures are errors.

Expected checker warnings: the upstream package allow-lists omit the monorepo-only tsconfigs; Feed and Vault have no 0.0.0 changelog heading; the nested-agents-md and openai-responses names normalize hyphens to underscores in tools. Do not copy the checkout’s tsconfigs: they extend a file outside the package.

## Roam × Rex builds

The pin and `staged/` remain pristine. `./lab stage-desktop` and the Workshop builder use [board.mjs](board.mjs) on the **copied** Comms worker. This contributes the optional, attributed Rex Board writer. Never install bare Comms over that pair when updating; [rebuild and verify together](../../ARCHITECTURE.md#installation-and-rollback). Check the pinned Board engine and Ask `questions` request contract on every upstream refresh.

## What to copy

Use **individual directories**, preserving all generated files (`shared/`, the Vault `oxide/` directory, and any `node_modules/`). Prefer a recursive filesystem copy into a **fresh, stopped, private trial** plugins root over a symlink so updates cannot affect a running Pi. Do not use a Git-aware copy or point discovery at all of `staged/`. The script never writes to a Pi. No Igor MCP replacement is staged.

| Under `staged/` | Manifest | Trial considerations |
| --- | --- | --- |
| `bots` | `howaboua.bots` | New Bot starts a conversation. The preconfigured PM uses a local script with away work and curiosity off. Even then, quiet-time rest can start a turn after 105 minutes. |
| `feed` | `howaboua.feed` | Seeds a root Feed and flushes due posts on startup and every 15 seconds. Agent posts and quotes default global; use project scope deliberately. Mentions can wake agents. Pause bot auto-replies (off by default); don’t schedule posts. |
| `vault` | `howaboua.vault` | Indexes readable Roam Documents across spaces. Use only disposable data; a project isn’t a separate instance. |
| `agent-comms` | `howaboua.comms` | Notes, history, rollover and Board are on by default. Subagents can read one another’s notes/history. Ordinary Board posts don’t wake agents. Don’t invoke `/swarm` here. |
| `ask` | `howaboua.ask` | Inbox replies can continue a turn. A subagent question may also be answered by its parent; first answer wins. |
| `cards` | `howaboua.cards` | Includes bundled parser, schema, renderer and licenses. Answer buttons can send a new message. |

**Also enabled by `./lab up`**, with disposable HOME and projects only. No routine jobs or Guardian model rules are configured by the launcher.

| Directory | Manifest | Reason |
| --- | --- | --- |
| `routines` | `howaboua.routines` | Scheduled scripts can act unattended with the agent’s tools. |
| `guardian` | `howaboua.guardian` | Rules may delegate to a model. Installation alone isn’t a deny policy. |
| `better-skills-tool` | `howaboua.skills` | Can discover home and project skills from other harnesses. |
| `subdir-agents` | `howaboua.nested-agents-md` | Injects nested project instructions on file access. |

**Also loaded by the launcher.** The owner must add a provider account separately. For the offline guide exception see [Workshop](../../WORKSHOP.md).

| Directory | Manifest | Reason |
| --- | --- | --- |
| `codex-provider` | `howaboua.openai-responses` | Can use a native Roam account or separate OAuth/API credentials, refresh tokens and query quota. |
| `codex-conversion` | `howaboua.pcc` | Broad tool, shell, notebook and persistent-mode changes; defaults to all models. |

Keep HOME, XDG paths, project files and Pi data disposable. Use an environment allow-list, no existing providers, credentials, agents or sign-ins. Do not restore an existing Pi. Avoid actions that enqueue work. Even the core set has timers; for a policy forbidding timers altogether omit Bots and Feed. Optional Skills and Codex provider declare `chord.external` packages; Roam can require install/restart on changes even though their runtime modules are included. Don’t approve installs in this trial.

In the Feed composer, Chord can log `unbound_long` for `howaboua.live-voice.draft-dictation` after five seconds. The optional dictation provider isn't installed; the text composer still works. The project-scoped post and reply preview were checked in the browser. Do not enable a voice provider just to silence this diagnostic.

## Local project Feed and sidebar

The table above describes pristine upstream. On copies only, `lab.mjs` applies [the overlay](activity/stage.mjs) after pin verification. [Project Feed](../../ARCHITECTURE.md#project-feed) documents changed defaults, scope, triggers and privacy. The patch also removes redundant header shortcuts in Routines and Vault. Keep the three managed copies together. No upstream or cached file is edited.

For upgrades, inspect `activity/roam.patch` against the new pin. Staging uses zero fuzz and stops on a failed hunk. Run `./lab check`, then use a disposable Workshop to check two same-named projects, rename, a scoped human post, a main-agent result, a subagent, a non-project chat, a restart and an empty notification indicator. Confirm no automatic global post, mention wake or split project history before replacing desktop copies.

## Rebuild and review

Git uses a private bare cache with global config and credential helpers disabled. Only regular files from selected source trees are extracted. Shared files are generated with upstream’s `scripts/sync-shared.mjs` and workspace-specific filters. Cards and Codex transport require real builds: use the pinned temporary Bun 1.5.0, not 1.3.14 (the latter left a terminal-only `@earendil-works/pi-ai` import and failed worker bundling). `dependencies.mjs` projects the needed packages from upstream’s `bun.lock`. Frozen installs run in separate temporary folders with lifecycle scripts disabled, including OpenUI’s postinstall. Only runtime dependencies ship; the Cards build tree is discarded. Build scripts and static checks run under macOS `sandbox-exec` with network disabled and writes restricted to scratch. Fetching Git, Bun and the locked npm packages needs public network access on a fresh build.

1. Review the candidate against the old pin, particularly build scripts, the lock, permissions, startup hooks and generated assets. Example from this directory: `git --git-dir=.cache/source.git diff --no-ext-diff OLD NEW -- bun.lock scripts roam shared pi/extensions/codex-wire` (use the two full hashes).
2. Keep the old pin and output together. Work in a fresh copy of the integration scripts and pin without `staged/`. Update `commit` and, only after review, any changed SHA-256 entries in `reviewedScripts`. Re-check Bun and lock assumptions on upstream changes.
3. `stage` rejects unexpected output and reports the actual digest before publishing. The digest covers the commit plus sorted relative paths and file content hashes. After source review, set `stagedSha256` to the new digest in the candidate copy, rerun `stage` and `check`, then test selected copies separately. Never bless a drifted live directory. Roll back by restoring the prior pin and its matching staged folders, or building that pin afresh.
