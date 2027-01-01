# Pi Roam × Rex

**Start in desktop Pi Roam.** A Roam session can build, test and review a whole project without Rex. Select the model you want there. Only request a Rex assignment when you want a particular external CLI, its tools or its account.

[All projects](../../README.md) · [Vision](VISION.md) · [Architecture and contract](ARCHITECTURE.md)

Run the commands below from `projects/roam-rex/` in the main checkout. Nothing here is required to build another Roam plugin.

## What we maintain

[Rex Workers](plugins/rex-workers/) is our only Roam plugin. It sends approved assignments to interactive external CLIs and returns questions and reports. It needs Rex with Rexherd, and Ask for agent-initiated launches. For project updates we use Igor’s Feed unchanged, with [Markdown instructions](instructions/AGENTS.md).

For a new machine, use [roam-dependencies.json](roam-dependencies.json) as the external plugin checklist (folder → plugin ID). This lists the full desktop setup, not the minimum for Rex Workers. Install dependencies separately through Pi Roam. Tested with Roam 1.12.0 and the external suite’s dev revision `0136fe5541e35f371a37b9d162ac503aa5e224b0`. Keep dependencies pristine. Use their registered extension points, not edited copies. Desktop staging produces only Rex Workers.

## Work on a project

If Feed, Routines and Vault appear twice in Coding, use **⌘K → Hide things**. This per-device setting hides the tree’s content rows, leaving the shortcuts, projects and chats. **⌘K → Show content** restores the default.

1. In Coding, open a project or create one. Any normal Roam working folder is fine for native work. For Rexherd, use the conversation’s location picker to select the exact working folder on **This device**. Nested folders and Git worktrees work without registration. If a folder moved, change the conversation’s location before retrying; changing a project default or running `cd` in a shell won’t retarget this chat.
2. Open a chat and ask for the work. “Build a dashboard”, “have three agents investigate”, “review the diff” and “use a Claude model” all stay native. Use **Add a view → Board** to follow collaboration.
3. For an explicit handoff, say “Have Claude Code review the chart and give me its findings.” Check the folder and scoped brief in **Ask**. Choose **Launch Claude Code** or **Keep work in Roam**. No CLI starts before confirmation.
4. Watch **Rex Workers**. Answer human decisions in Inbox. Open the **Rex logo** to inspect the same terminal; permissions and login stay there. Follow the main agent's verification, not just the contractor's report.

The logo only appears for external work or a still-open terminal. With several, choose a card. **Add a view → Rex Workers** always has the session history and an owner-only **New external assignment** form. Manual launches bind the same folder and return cards **without** running a Roam model; you own review on that path.

### Project updates in Feed

Use Igor’s **Feed**. To opt in for a task, tell the main agent: “Post verified milestones and blockers for this work to the project Feed.” For a standing preference, put that request in the project’s **Settings → Instructions**. Keep the session visible to the project. Without authorization, the agent should report directly and skip posting.

The [rules](instructions/AGENTS.md) describe what qualifies and require project scope. For example: “#milestone #todo-app Offline edits now survive a restart. Verified: all three persistence tests passed.” Tags help search; they don’t restrict the audience. Feed can default to global, so check the audience when posting manually.

These are instructions, not automation. Creating a project or writing a heading in chat does not publish anything. Use the Board for detailed progress and direct messages for decisions. [Setup and limits](ARCHITECTURE.md#feed).

### Rexherd on this Mac

Open the regular Rex app with Rexherd installed. Roam uses the installed Rexherd client and the same CLI accounts and hooks as terminal-first work. Each approved assignment gets one labeled Rex session with a worker tab. Use **Open in Rex** for that terminal. Other devices need their own connection to the same Rex host.

The client is local to the Pi server. Roam never types into the terminal. Rexherd owns launch, mail, replies and cancellation. If a CLI needs trust, sign-in or permission, handle it directly in Rex. Opening a terminal does not lock the conversation. Answer a question once; if the session disconnects, inspect it before trying again.

Rexherd edits in place. There is no copy, merge or undo. Use trusted user-owned directories, no symlinks or group/world write access. Select a specific working folder, not Home or `/`. This is a trusted single-owner setup, **not a sandbox**. CLIs can run commands, access the host and incur charges. Never put secrets in assignments. No arbitrary shell input from Roam.

## Optional project workflows

One PM per long-lived project is our convention, not a feature that creates a bot automatically. For a one-off experiment, start with a normal session. See Igor’s guides to [bots and jobs](https://igorwarzocha.github.io/howaboua-agent-stuff/bots.html), [swarms and boards](https://igorwarzocha.github.io/howaboua-agent-stuff/teamwork.html), [Feed](https://igorwarzocha.github.io/howaboua-agent-stuff/feed.html) and [Vault](https://igorwarzocha.github.io/howaboua-agent-stuff/vault.html).

- For a persistent PM, create a Bot in a private project, set the vision and owner rules, and grant the project's agents only the access needed to open and message work sessions. Confirm the audience. A bot can run even when you're away; review rest, scheduling and spending before connecting a paid model. [PM](prompts/project-manager.md) and [work thread](prompts/work-thread.md) templates show the roles. Copy the templates you want into the project’s `.pi/prompts/`. They are not injected globally.
- For one-task poteto-mode, run `node integrations/pstack/pstack.mjs install /absolute/path/to/worktree` for that project. Use `/poteto-mode <goal>` there, not in every chat. [Pin, update and rollback](integrations/pstack/README.md).

## Maintain

For Rex Workers, keep a trusted `rex-stuff` checkout alongside this repo (`../../../rex-stuff`) and follow its setup instructions for the Rex plugin and each desired CLI. The scripts use the Node runtime in `/Applications/Pi Roam.app/Contents/Resources/runtime`; set `PI_ROAM_RUNTIME` for another runtime location.

```sh
./manage check rex-workers     # isolated Roam + Rexherd; no paid calls
./manage check                 # Rex Workers plus pstack after syncing it
./manage stage                 # private Rex Workers build; does not install
```

Keep the output private: Rex Workers includes machine-specific paths. See [installation and rollback](ARCHITECTURE.md#installation-and-rollback) and [pstack sync](integrations/pstack/README.md).
