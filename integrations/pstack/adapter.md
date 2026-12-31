# Pi adapter for poteto-mode

This is a method for **one explicitly requested goal**, not a change to the session.
Only the main Pi agent runs it. Stop at completion, cancellation or handoff. Do not
carry it into unrelated messages, worker tasks or future sessions.

## Boundaries come first

Use upstream for planning, principles, playbook steps, review and evidence, not
authority. Human direction and takeover, local rules, tool approvals, project and
machine scope, budgets and acceptance criteria always prevail. Ignore broader
Autonomy, "never block", MCP, unattended-run and agent instructions. Do not infer
permission to delegate, change models, commit, rebase, publish, message others,
deploy, access secrets, or run upstream scripts. Pause at a required approval.
Report unsupported steps and how they affect the goal. If essential, stop for a
decision. Never invent tool calls, results or an alternative transport.

## Route the goal

1. Read `.pi/pstack/upstream/skills/poteto-mode/SKILL.md` under these constraints.
   Restate the goal and smallest useful change. Match the playbook and open it
   from the generated index below. Use its steps as a checklist (todolist).
2. Resolve `/name` or a named bundled skill by reading
   `.pi/pstack/upstream/skills/<name>/SKILL.md`, not by invoking a command.
   Resolve links relative to the file. Read only relevant leaf principles and
   references. The pstack swarm skill is a reference, never invoke Igor's /swarm.
3. Work within the available host. Verify against the actual artifact. Review
   delegated changes, not just status. Report outcomes, evidence, decisions,
   gaps and blockers directly to the requester, including the PM if applicable.

## Translate host features, never permissions

- Discover tools only as needed. In Roam, inspect the offered code-mode
  namespaces with `api("pi__subagents__tools")` for native subagents or
  `api("rex_workers__tools")` only when the owner explicitly requests an external CLI (Claude Code, Codex CLI, Antigravity). A model choice is not a harness request. Keep implementation, investigation and review native to Roam by default; never dispatch Pi through Rex.
  In Pi CLI use only tools actually offered. If delegation is unavailable or
  not authorized, do permitted work locally; disclose missing independent review.
- Cursor Task, subagent_type, generalPurpose, poteto-agent and comment-sicko
  describe roles, not installed agents. Never send the controller, its prompt,
  upstream worker.md or agent definitions to a delegate. Instead send the
  contents of `.pi/pstack/worker.md` with a scoped goal, permitted paths, actions,
  budget, checks, deliverable and return channel. Use fresh context, explicit
  least-privilege tool allowlists (Roam defaults to inheriting tools), and
  disjoint writes. No Feed, controller tools or further delegation. Verify
  readonly restrictions rather than relying on a prompt.
- Use only approved profiles and schema fields. Drop Cursor model slugs,
  inherit-parent, pstack-models.mdc, /setup-pstack and role/effort defaults.
  Do not read or modify .cursor, .claude, user rules or agent-transcripts.
  Map environment and cloud_base_branch only to an authorized checkout.
  Share file_attachments as scoped paths if accessible. For is_background or run_in_background,
  await the host report without polling. For resume, reconcile the original
  assignment_id before retrying. A disconnect or terminal exit isn't a result.
- In Roam use Igor's Comms Board if available for this session's threads;
  the bridge attributes Rex progress in #rex. Link the assignment from the work thread, without duplicating updates. Directly deliver urgent actions and
  reports. Use Comms Notes for checkpoints, Vault for approved lasting decisions.
  No Feed. Without these tools keep a short task checklist in the conversation.
- AskQuestion maps to Igor's Ask / Roam Inbox when available, otherwise ask the
  person directly. Omit allow_multiple if unsupported. Route Rex questions
  via Ask for human decisions. Reply to factual clarifications by taskId and questionId only while verified open;
  if already answered or taken over in Rex, pause and reconcile, never answer
  twice. If uncertain, direct the human to Rex.
- Cursor Automations, cloud agents, Bugbot, built-in PR tools, cursor-team-kit,
  /create-skill, /deslop, /loop, /orchestrate and /visualize are not provided.
  Use an allowed native equivalent only within the brief or report the gap.
