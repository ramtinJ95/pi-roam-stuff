# Native Roam, external execution

[Vision](VISION.md) defines the product boundary. [README](README.md) is the runbook. This is the contract for changing either side.

## Who owns what

```mermaid
flowchart TB
  Human[Human in Roam] --> PM[Igor Bot: project manager]
  PM <--> |Brief and verified outcome| Main[Native session: main agent]
  Human --> Main
  PM <--> Vault[Project Documents in Vault]
  PM <--> Feed[Project Feed]
  Main <--> |Plan and evidence| Board[Session Comms Board]
  Main <--> |Research, code and review| Native[Native subagents]
  Native <--> Board
  Main --> |Explicit external assignment| Plugin[Rex Workers: Roam plugin]
  Plugin --> |Attributed updates| Board
  Plugin <--> |Human decisions| Ask[Ask and Inbox]
  Plugin <--> |Scoped RPC and events| Service[Local execution service]
  Service <--> CLI[External CLI in a Rex terminal]
  Human --> |Open existing terminal| CLI
  Plugin --> |Report, not acceptance| Main
```

- A project is a place to keep vision, documents and access rules. The optional PM is an Igor Bot with its own conversation. It can use native explorers for research and administration. Making a work session and sending its first brief are **two operations**. Retain the session ID and check both before retrying.
- A work thread is a native Roam session. Its main agent can implement directly; native subagents handle scoped work. One session has one Comms Board. A Board thread is a piece of work, not another controller. Notes are checkpoints. A PM receives a direct result, not a notification inferred from Board or Feed. Project Feed is a record of milestones, not the command channel. Explicit mentions can wake agents.
- Use Igor's Ask for decisions, Cards for interactive views, Vault over Roam Documents for durable knowledge and Routines for authorized schedules. No cloned stores. [Pstack](integrations/pstack/README.md) is pinned and translated on demand. Only the main agent runs poteto-mode, never implicitly in a child.
- Rex owns the PTY, session and connectivity. [Rex Workers](plugins/rex-workers/) is a narrow Roam client of [the execution service](bridge/). It imports only the Rex API client from the neighboring repository. **Rexherd** and Pi CLI remain independent terminal-first workflows. Neither is a Roam execution profile.

## Project Feed

[Activity](integrations/igor/activity/) extends Igor’s staged Feed. No second feed, database or inference loop. Each scoped post carries its real workspace ID. A clickable name tag and the project picker use that ID, not text, folder, model or session name. Search and global tag lookup also match current project names; name matches can be ambiguous, so use the picker for an exact filter. Ordinary topic tags narrow the selected project. The Coding sidebar keeps the built-in rows for Feed, Vault and Routines; Feed adds only a real notification dot.

- A live Roam project selection sees new project IDs. First main-agent requests start work threads. The server ignores start IDs minted before it loaded (Roam 1.12 makes UUIDv7s); no imports on reload, rename or restore. Feed request IDs deduplicate by project, session start or generating task.
- Only a normal final answer from the main agent can announce a project outcome. Its first line must pair **Milestone:** with **Verified:** (a meaningful outcome and a passing check), **Significant finding:** with **Impact:** (a confirmed review risk and consequences), or **Owner needed:** with **Action:** (blocked work requiring the owner). These become **#milestone**, **#review** and **#blocked** respectively. A missing or empty field, overlong summary (>360 characters), or removal of the required detail by redaction suppresses the post. Routine implementation, review completion and run errors are not triggers. The agent judges significance and supplies evidence. The integration checks the format, not the truth of the report; no automatic acceptance.
- The server checks the actual direct parent, single-person Pi, session and Feed settings. Private **sessions**, bot homes, root chats and subagents do not auto-publish work. A private **project** can still have project-visible work sessions. Automatic updates carry no live mentions or link previews. The session name and one-line summary are project data, not secret-safe storage. Existing posts stay in their original audience. Disable the Feed post switch to suppress new automatic updates.
- The agent Feed tool defaults new posts, quotes and scheduled posts to its Coding project, otherwise global. Replies inherit the original scope. Explicit global posts are still possible. The UI scopes new posts when a project is selected. Use Board and direct delivery for operational records: the observer is best effort, not a durable outbox. An outage, reload or crash can miss an event.

## Admission and placement

Desktop Pi Roam 1.12.0 loads a server, worker and web facet. Server admission requires a single-person Pi, current session rights and either an owner page with Send or that session's worker with Configure. Returns recheck both. The composer is contextual; ordinary native work never requires a live bridge, a CLI account or an eligible Studio folder.

Only main agents see the external tools. The worker's routing policy keeps ordinary tasks native. There is also a hard launch gate: the delegate tool calls Igor Ask for the resolved machine, exact folder, CLI and formatted brief. Only the matching affirmative selection without a qualification proceeds. A missing Ask tool, dismissal or refusal does not authorize anything. The owner form takes an explicit selection and confirmation instead. No fallback harness.

The server resolves the actual conversation through the session worker, including its effective location, local **This device** identity and current Work grant. It filters discovery and repeats resolution at launch. Studio maps only an exact authorized direct child of `~/personal/roam-projects`. A basename, similar remote path, nested folder, symlink or unrelated project is not enough. The service validates the registered path and rechecks placement on claim. No tool-supplied project, scope, arbitrary cwd, argv or environment. The private Workshop's fixed scripted demo is a separate exception, not a live mapping. Live remote placement is deliberately unavailable until an explicit mapping exists.

Studio workers edit the actual files. Do not assign overlapping writes. A contractor gets a scoped prompt, not Roam's conversation, credentials, Board access or an independent delegation grant. This limits what the bridge forwards, **not** what a same-user process can read. Local shell access, installed harness settings and credential stores remain trusted. Protocol checks aren't OS isolation. No work/home bridging.

## Contract

The Roam server alone opens the private service socket. One newline-delimited JSON request per connection: `{id, method, params}` → `{id, result}` or `{id, error:{code,message}}`. Subscriptions start with the authoritative snapshot then stream changed task revisions. Browser subscriptions are session-scoped. The server alone consumes the all-session stream for returns. The low-level service is trusted; never expose or reuse its socket across Pi instances.

| Operation | Boundary |
| --- | --- |
| discover | Return matching machine, harness profiles, workspace and capabilities. An executable is not proof of login. |
| delegate | Goal, constraints, acceptance, context/references, expected artifacts, verification; machine, profile and optional name. The host adds project/place, session scope, conversation, workspace and retry key. The service assigns an ID and Rex location. |
| inspect | `list` for this session; `inspect` maps to the service's `get` by task ID. Never derive identity from a terminal label. |
| reply | Match an open assignment and question ID. Only a factual clarification can be answered by its originating agent. Human decisions use Inbox or the owner pane. |
| cancel | Explicitly close the assigned block. No rollback of file changes. Remote cancellation and answers pause during an operator lease. |
| open | Owner click only. Resolve the real session ID and open that exact terminal, not a new process or a pasted command. |

The tool namespace is `rex_workers__tools`. A durable tool invocation hashes its session, task and call identity into the request key; the owner form uses a UUID. The service rejects changed payloads under the same key. A new model call is a new intent: reconcile before retrying. Profiles are Claude Code and Codex CLI (stdio MCP), and Antigravity (provisional terminal callback). See [adapters](adapters/README.md).

## Events and acceptance

| Observation | Action in Roam |
| --- | --- |
| starting → working | The Rex launcher claimed its assigned block. This is not proof of authentication. |
| progress | Explicit milestones update the pane and #rex, without an inference turn. |
| question | `ask` creates a durable Igor Inbox request when enabled. A nonempty response goes only to the same open question. The live pane is the fallback. `clarify` routes factual questions to the assigning conversation; manual assignments have no model parent. |
| attention | Native blocked/error hints surface in the UI when the terminal emits them. Not all CLIs signal prompts. Sign-in, trust and permissions stay in Rex. |
| completed | Explicit `report` only. UI says **Reported**. A tool assignment wakes the original conversation; manual dispatch writes a passive card. The terminal may still be open. |
| failed / cancelled | Exit without report or explicit cancellation, respectively. Neither is success. |
| disconnected | Unknown outcome. Restore the stream and reconcile by ID. Do not start a replacement or infer completion. |

[Comms staging](integrations/igor/board.mjs) adds a small optional sink to a **copy** of the pinned worker. Its public pane writer is people-only. The sink uses the actual Board engine with an external attribution, checks the Board switch, and refreshes the normal view. A durable per-assignment record maps revisions to a #rex thread and outstanding Ask task. No automated post pretends to be a person; no report closes a thread. Closing a duplicate question, operator takeover or cancellation invalidates stale replies. On reconnect, intermediate progress may be lost, but a recovered outcome must not duplicate a report, model turn or Board entry.

The orchestrator reviews the actual diff or artifact against the original criteria, asks native reviewers where appropriate, runs the checks and reports verified scope, blockers and gaps directly. That is a work-session responsibility, **not** an automatic acceptance flag or proof that a model followed instructions. The PM and user decide whether to accept. Manual dispatch leaves that job with the owner.

## Installation and rollback

1. Prepare [Igor](integrations/igor/README.md) and [pstack](integrations/pstack/README.md). Run `./lab check`. The app runtime supplies Node; no global installation required.
2. Run `./lab stage-desktop` to build a fresh tree. It includes the pinned Comms copy plus the Board sink, the project Feed and sidebar overlay, and the server-only Studio endpoint. Review the diff against `~/.config/pi/server/default/plugins`. Do not edit the verified upstream stage. If Igor changes the integration point, review the overlay and drive a real Board post before upgrading.
3. Save existing managed copies outside the plugin root and replace only intended folders. Deploy **agent-comms and rex-workers together** for a contract change; deploy **feed, routines and vault** for the project Feed/sidebar overlay. With the matching desktop runtime run `pi-roam apply --pi default` and `pi-roam plugin list --pi default`. Keep unrelated plugins, accounts and provider settings untouched. Restore saved directories and apply again to roll back.
4. Plugin reload and service upgrades are separate. Check `./lab inspect` before stopping anything. For compatible service-only updates, `./lab reconnect studio` reconnects to the existing Rex server. A full `./lab down` ends **all** its terminals. Keep prior bridge source for a coordinated rollback. Don't restore an old snapshot over newer work.

## Walkthrough

- **Live desktop:** with Studio stopped and no socket, a native Roam agent using Claude Sonnet wrote and tested a module. Independent checks confirmed the total and empty case. With Studio running, a manual Claude Code review used the exact same folder and returned a structured report. The Board attribution was Claude Code; the thread remained open. The app opened the same session via card and composer, including after reconnect. Closing the terminal removed the shortcut.
- **Isolated Workshop, scripted inference:** real Bot → new session + initial message → native scout → Board → forwarded Rex assignment → Ask → report → fresh native reviewer → direct PM delivery. Disconnecting the tunnel while blocked showed unknown state and recovered the same assignment. In a separate run, Roam was paused, the terminal answered, and the artifact was moved aside after the report. The reviewer rejected it and told the PM not to accept. Replay after restart produced one report in chat and one on the Board.
- **Boundaries:** an isolated executable exercised launch refusal, confirmation, cancellation and pending Ask withdrawal. No authenticated Codex CLI or Antigravity walkthrough, real second host, physical phone, or paid unattended PM loop. The [Workshop](WORKSHOP.md) and [transport](transport/README.md) describe their test boundaries.
