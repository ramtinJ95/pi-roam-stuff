# Rex Workers

Single-owner Pi Roam 1.12. From `projects/roam-rex/`, use `./manage stage rex-workers` with the regular local Rex server running and `rex-stuff` next to the repository configured. Deploy the staged folder to the default Pi, not the raw source. See [installation and rollback](../../ARCHITECTURE.md#installation-and-rollback).

The server facet owns a private IPC client of Rexherd. One confirmed request creates a Rex session and an interactive worker tab; there is no controller terminal or additional model. Rexherd owns profiles, CLI startup, worker identity, question sequences and structured reports. Roam stores request receipts, authorizes access and routes results. There is no standalone service or fallback endpoint.

Agent launches require [Ask](../../roam-dependencies.json). The manual pane does not. Comms stays native: link the assignment ID on the Board when useful.

## Using it

Native Roam agents do the work by default. Choose **Add a view → Rex Workers → New external assignment** only to use a specific external CLI. The only target is this conversation’s current working folder on **This device**. No project registration is required. If it moved, choose the new location in Roam. Reopen the assignment form and confirm the exact path. Rexherd uses the installed CLI profile and edits in place. A manual launch requires the confirmation box; manual reports do not start a Roam model. The external CLI can still incur charges.

The composer shortcut appears only for external activity or a still-open terminal. One active terminal wins; with several, choose a card. On a local Mac the owner-only show action resolves the task in its session, validates its Rex ID and opens the existing session with Launch Services. No agent tool, client-supplied URL, shell or synthetic input. Other devices need the host in their own Rex client.

In code mode inspect `api("rex_workers__tools")`. Top-level tools: discover, delegate, list, inspect, reply and cancel. A tool launch opens an Ask confirmation for that exact workspace and brief. One durable invocation has one request ID. Asking the model to try again is a **new** assignment. A reported result or factual clarification returns to the dispatch conversation and can start a model turn. Human decisions use Inbox. The live pane also accepts an answer; historical cards do not. Don't answer twice.

See [the architecture](../../ARCHITECTURE.md) for admission, permissions, replay and receipt storage. Dedicated trusted single-owner Pi only. This is not a process sandbox.

From `projects/roam-rex/`, `./manage check rex-workers` exercises the plugin and native board on private servers. No real CLI account or model is used. Check each harness separately before relying on it.
