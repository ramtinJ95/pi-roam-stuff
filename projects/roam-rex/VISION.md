# Vision: work lives in Pi Roam

A person should be able to build a whole application in Roam without knowing Rex exists. When they want a specific external coding environment, they should be able to step into its live terminal, intervene, and come back to the same work thread. That is a change of view, not a change of manager.

## One project, one place to make decisions

- **Project continuity:** a project bot can hold the vision, organize research, maintain documents, and open work threads. It can ask native explorers for research, documentation and administration. The human can also start a session directly.
- **Execution:** one work thread is one native Roam session. Its main agent is a capable implementer, not a dispatcher. It can do the work itself or coordinate native subagents for research, implementation and independent review.
- **Collaboration:** the session Board coordinates the effort. Notes are checkpoints, not the project's source of truth. Project Documents, browsable in Vault, hold durable decisions. Feed brings people, bots and high-level project milestones together. Project identity comes from Roam, not a chat title. When the owner opts in, the main agent follows the [Feed rules](instructions/AGENTS.md) to announce new projects, work threads, verified outcomes, significant review risks and decisions requiring the owner. Keep routine implementation, clean reviews, tool and subagent traffic on the Board or in chat. A Feed post is not a delivery receipt.
- **Human direction:** use Ask for decisions, Cards for interactive views, and Routines for deliberately scheduled work. Neither a methodology nor an agent creates permission to spend, publish, share, schedule or change scope.
- **Completion:** the native orchestrator checks the actual artifact against the brief, runs the relevant checks and reports evidence and gaps to the requester. The PM and human retain acceptance authority.

## Route by intent

| Intent | Where work happens |
| --- | --- |
| Build, debug, explore, fan out research, review, verify | Roam and its native subagents |
| Select Claude, GPT or another model | The Roam model picker |
| Request poteto-mode | The native orchestrator for this goal only |
| Explicitly request Claude Code, Codex CLI, or Antigravity | One scoped Rex assignment after confirmation |
| Work directly in a terminal, including Pi CLI | Rex independently, with Rexherd if desired |

**Pi CLI is not a Rex Workers profile.** Removing that route from Roam does not remove Pi from Rex. A new model or subscription is not by itself a reason to add another execution path.

## Example: a finance dashboard

The PM opens a native work session with a link to the vision in Vault. A native scout researches the data format. The main agent sets out the plan on the Board and implements the backend. The user specifically requested Claude Code for the frontend, so the agent sends only that scope, relevant references and required evidence. The owner approves it. The resulting updates are attributed to the CLI, not to the human.

The user answers a design decision in Ask and can inspect the live CLI from Roam. A native reviewer checks the returned changes, and the orchestrator runs an integration test. If the check fails, the work is still open, even if the CLI submitted a confident report. The orchestrator returns the verified result or blocker directly to the PM.

## What stays independent

Rex owns terminal persistence across client disconnects, machine connectivity, native prompts and human takeover. Rexherd owns external worker management for both terminal-first and Roam work. Roam is a client of its board, not a second launcher. A Roam assignment does not start a controller agent in Rex. The originating work session remains accountable for the result.

Use Roam built-ins, [external plugins](roam-dependencies.json) and small integrations we own. Keep external plugins unmodified and independently updatable. Extend them only through supported hooks. Reuse Board, Feed, Vault and the native harness. Don't build parallel versions, fork pstack by hand, or mirror an entire terminal transcript into chat.

## Direction, not permission

The model is **contractors first, optional promotion later**. Today's contractor has one assignment, not a persistent identity or Board, Feed, Vault or team privileges. A future collaborator would need explicit promotion, scoped identity, knowledge grants, expiry, revocation, and a clear completion destination. Repeated use is never implicit promotion.

Possible next steps are Rex-hosted development servers, verified remote workspace mappings, cross-device takeover, then longer-lived specialists and shared projects. Keep trust domains separate. No cross-tailnet routing. Do not trade away native work, explicit consent or reliable return delivery to get there.

Before changing the [architecture](ARCHITECTURE.md), ask: **Can Roam still finish ordinary work with Rex offline? Does the external path preserve one workspace, one accountable controller, one live terminal and one verifiable outcome?** If either answer is no, the design has drifted.
