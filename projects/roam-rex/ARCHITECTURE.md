# Native Roam, external execution

[Vision](VISION.md) defines the product boundary. [README](README.md) is the runbook. This is the contract for changing either side.

## Who owns what

```mermaid
flowchart TB
  Human[Human in Roam] --> PM[Bot: project manager]
  PM <--> |Brief and verified outcome| Main[Native session: main agent]
  Human --> Main
  PM <--> Vault[Project Documents in Vault]
  Main --> |Authorized project updates| Feed[Igor’s Feed]
  Main <--> |Plan and evidence| Board[Session Comms Board]
  Main <--> |Research, code and review| Native[Native subagents]
  Native <--> Board
  Main --> |Explicit external assignment| Plugin[Rex Workers: Roam plugin]
  Plugin <--> |Human decisions| Ask[Ask and Inbox]
  Plugin <--> |Scoped requests and mail| Service[Rexherd session board]
  Service <--> CLI[External CLI in a Rex terminal]
  Human --> |Open existing terminal| CLI
  Plugin --> |Report, not acceptance| Main
```

- A project is a place to keep vision, documents and access rules. The optional PM is a bot with its own conversation. It can use native explorers for research and administration. Making a work session and sending its first brief are **two operations**. Retain the session ID and check both before retrying.
- A work thread is a native Roam session. Its main agent can implement directly; native subagents handle scoped work. One session has one Comms Board. A Board thread is a piece of work, not another controller. Notes are checkpoints. A PM receives a direct result, not a notification inferred from Board or Feed. Feed is a record of milestones, not the command channel. Explicit mentions can wake agents.
- Use Ask for decisions, Cards for interactive views, Vault over Roam Documents for durable knowledge and Routines for authorized schedules. No cloned stores. [Pstack](integrations/pstack/README.md) is pinned and translated on demand. Only the main agent runs poteto-mode, never implicitly in a child.
- Rex owns the PTY, session and connectivity. [Rex Workers](plugins/rex-workers/) is a Roam client of Rexherd, not a second CLI manager. Native Pi CLI remains available directly in Rex but is not a Roam worker profile.

## Feed

Igor’s `howaboua.feed` owns the timeline, composer, posts and access checks. The main agent uses the existing Feed tool directly. It resolves project scope from the chat’s parent, not a name or hashtag. Omitting `scope` on a new post defaults to global. Mentions can wake agents. The [posting rules](instructions/AGENTS.md) are guidance, not an access control or a guarantee of delivery. There is no custom picker, event listener, chat parser or backfill.

For this setup, copy the rules into `~/.config/pi/AGENTS.md` on the Roam server. Merge with existing instructions rather than overwriting them; `AGENTS.override.md` takes precedence. Remove just this section to roll back. Roam reads this file across sessions when **AGENTS.md files → Home folder on this Pi’s machine** is enabled. The rules only apply to project updates and do not opt any project in. Check the effective file list in place settings; a nearer override can disable it. Editing the repo copy alone does not change the installed file.

## Admission and placement

Desktop Pi Roam 1.12.0 loads a server, worker and web facet. Server admission requires a single-person Pi, current session rights and either an owner page with Send or that session's worker with Configure. Returns recheck both. The composer is contextual; ordinary native work never requires Rex, a CLI account or an eligible project folder.

Only main agents see the external tools. The worker's routing policy keeps ordinary tasks native. There is also a hard launch gate: the delegate tool calls Ask for the resolved machine, exact folder, CLI and formatted brief. Only the matching affirmative selection without a qualification proceeds. A missing Ask tool, dismissal or refusal does not authorize anything. The owner form takes an explicit selection and confirmation instead. No fallback harness.

The server resolves the actual conversation through the session worker, including its effective location, local **This device** identity and current Work grant. Discovery checks only that conversation’s folder. No project registry, directory scan, or required parent path. At launch the server resolves the location again and requires the exact path shown for approval. The Rexherd client rechecks that it is an accessible, owner-controlled directory before spawning. A stale folder fails instead of falling back to a parent, another checkout or a similarly named project. No tool-supplied project, scope, arbitrary cwd, argv or environment. Live remote placement is deliberately unavailable until an explicit mapping exists.

Rexherd workers edit the actual files. Do not assign overlapping writes. A contractor gets a scoped prompt, not Roam's conversation, credentials, Board access or an independent delegation grant. This limits what Roam forwards, **not** what a same-user process can read. Local shell access, installed harness settings and credential stores remain trusted. Protocol checks aren't OS isolation. No work/home bridging.

## Contract

Desktop Roam owns a private Node child over IPC, not a separately installed service. It imports the adjacent Rexherd client unmodified, including its dynamic user-profile loader (not bundled into Roam). Only the server knows the executable paths, local Unix endpoint and expected host ID. There is no focus lookup, autostart, network route or secondary Rex configuration. Host ID detects a mismatch; it does not authenticate another user.

Each approved request maps to one dedicated Rex session and one virtual controller on its version-2 board. The controller is an address for mail, not another agent or a terminal. `Herd.run` starts one `general` worker in a tab. Roam can only operate on that owned block and assignment sequence. Rexherd holds the authoritative question and result. The client follows scoped events, rechecks pending mail on reconnect, persists a result before acknowledging it, and never types into a PTY.

Private receipts in `~/Library/Application Support/rex-workers/default/` bind each request to the original session, conversation, place, brief, board, task sequence and latest display state. Protect these files as project data. A receipt is reserved before launch. A crash during launch is **not** permission to retry; inspect Rex. Stopping Roam disconnects the client, not the workers. Recovery across a Rex server restart is different: Rexherd can interrupt tasks and its mail persistence is optional. No silent relaunch.

| Operation | Boundary |
| --- | --- |
| discover | Return matching machine, harness profiles, workspace and capabilities. An executable is not proof of login. |
| delegate | Goal, constraints, acceptance, context/references, expected artifacts, verification; machine, profile and optional name. The host adds project/place, session scope, conversation, workspace and retry key. The receipt stores the ID and Rex location. |
| inspect | `list` for this session; `inspect` maps to the client's `get` by task ID. Never derive identity from a terminal label. |
| reply | Match an open assignment and question ID. Only a factual clarification can be answered by its originating agent. Human decisions use Inbox or the owner pane. |
| cancel | Explicitly close the assigned block. No rollback of file changes. Opening a terminal doesn't pause replies. |
| open | Owner click only. Resolve the real session ID and open that exact terminal, not a new process or a pasted command. |

The tool namespace is `rex_workers__tools`. A durable tool invocation hashes its session, task and call identity into the request key; the owner form uses a UUID. The client rejects changed payloads under the same key. A new model call is a new intent: reconcile before retrying. Rexherd supplies the Claude Code mod and the Codex and Antigravity hooks and tools. These must be installed and trusted separately. Codex and Antigravity can need a turn or an inbox read to receive replies.

## Events and acceptance

| Observation | Action in Roam |
| --- | --- |
| starting → working | Rexherd tracked a worker block. This is not proof of authentication. |
| activity | Rex status hints update the pane without an inference turn. |
| question | `ask` creates a durable Inbox request when enabled. A nonempty response goes only to the same open question. The live pane is the fallback. `Context: ` at the start of an ordinary Rexherd question routes factual questions to the assigning conversation; manual assignments have no model parent. |
| attention | Native blocked/error hints surface in the UI when the terminal emits them. Not all CLIs signal prompts. Sign-in, trust and permissions stay in Rex. |
| completed | A Rexherd `report`, including one submitted by a native harness hook. UI says **Reported**. A tool assignment wakes the original conversation; manual dispatch writes a passive card. The terminal may still be open. |
| failed / cancelled | Exit without report or explicit cancellation, respectively. Neither is success. |
| disconnected | Unknown outcome. Restore the stream and reconcile by ID. Do not start a replacement or infer completion. |

Use Rex Workers for external updates and the Board for native coordination. A per-assignment record tracks revisions and outstanding Ask tasks. No automated post pretends to be a person; no report closes a thread. Settling a question or cancelling an assignment invalidates stale replies. On reconnect, intermediate progress may be lost, but a recovered outcome must not duplicate a report or trigger another model turn.

The orchestrator reviews the actual diff or artifact against the original criteria, asks native reviewers where appropriate, runs the checks and reports verified scope, blockers and gaps directly. That is a work-session responsibility, **not** an automatic acceptance flag or proof that a model followed instructions. The PM and user decide whether to accept. Manual dispatch leaves that job with the owner.

## Installation and rollback

Run commands from `projects/roam-rex/` in the main checkout.

1. Install the necessary [external plugins](roam-dependencies.json) independently. This repo does not build, patch or update them. For Rex Workers, set up the `rex-stuff` checkout next to this repository (`../../../rex-stuff`), start regular Rex with Rexherd and verify each CLI integration.
2. Run `./manage check rex-workers`. To include the optional pstack integration, [sync pstack](integrations/pstack/README.md) first, then run `./manage check`. Tests use disposable directories and no paid model.
3. Run `./manage stage`. The printed private directory contains only Rex Workers, without tests. Rex Workers pins the default Pi's local Rex host and installed executable paths. Don't distribute that generated copy to another Mac.
4. Check for active assignments before replacing anything. Compare the chosen folder with its installed copy in `~/.config/pi/server/default/plugins`. Move the old folder outside the plugin root for rollback, then copy the new folder into place. Never replace the entire root or overlay a directory containing removed files.
5. Run `pi-roam apply --pi default` and `pi-roam plugin list --pi default` with the matching desktop runtime. To roll back, restore the previous plugin folder and apply again. Preserve receipts and project files. Remove the private staging directory once verified.

The adjacent Rexherd checkout is a live code dependency. Review upgrades and test the pair before switching. Restage if the Rex host, executable locations or Pi installation moves.

## What the checks prove

The Rex Workers suite connects an isolated Roam server to a private Rex server using the production IPC path and native Rexherd board. The worker is an interactive test process, not an authenticated CLI. Tests cover permissions, missing approval, delivery, recovery, cancellation and scoped replies.

Before relying on a new CLI, start with one approved read-only assignment in an eligible project. Check the real folder, the terminal in Rex, the returned report and the evidence yourself. A binary on disk is not proof of working sign-in, trusted hooks or correct delivery.
