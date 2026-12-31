# Rex Workers

Single-owner Pi Roam 1.12. The desktop copy from `./lab stage-desktop` has an explicit
Studio socket in its server-only endpoint.ts. For the unmodified source, use an absolute
`REX_WORKERS_SOCKET` on its **server**, pointing at a trusted service dedicated to
that Pi. Do not reuse the socket across Pi instances. No default endpoint.

## Using it

Native Roam agents do the work by default. Choose **Add a view → Rex Workers → New external assignment** only to use a specific external CLI. No other folder is offered. Studio uses the installed CLI profile and edits in place. A manual launch requires the confirmation box; manual reports do not start a model. The isolated Workshop offers scripted inspections instead.

The composer shortcut appears only for external activity or a still-open terminal. One active terminal wins; with several, choose a card. On a local Mac the owner-only show action resolves the task in its session, validates its Rex ID and opens the existing session with Launch Services. No agent tool, client-supplied URL, shell or synthetic input. Other devices need the host in their own Rex client. Workshop terminals use the operator CLI.

In code mode inspect `api("rex_workers__tools")`. Top-level tools: discover, delegate, list, inspect, reply and cancel. A tool launch opens an Igor Ask confirmation for that exact workspace and brief. One durable invocation has one request ID. Asking the model to try again is a **new** assignment. A reported result or factual clarification returns to the dispatch conversation and can start a model turn. Human decisions use Inbox. The live pane also accepts an answer; historical cards do not. Don't answer twice.

See [the architecture](../../ARCHITECTURE.md) for admission, Board staging, permissions, replay and the wire protocol. Dedicated trusted single-owner Pi only. This is not a process sandbox.

## Verification

With the Pi Roam 1.12.0 peer available in `node_modules`, run `npm test` under
Node 26.15.1 in an isolated HOME. The native test server uses a temporary Unix
socket and a scripted test provider. It exercises all six code-mode calls,
scope and sharing restrictions, the live pane's RPC, reconnect and durable
transcript replay after a Pi restart. No live Rex service, browser or model
credentials are used.
