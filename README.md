# Pi Roam × Rex

**Start in desktop Pi Roam.** A Roam session can build, test and review a whole project without Rex. Select the model you want there. Only request a Rex assignment when you want a particular external CLI, its tools or its account.

[Vision](VISION.md) · [Architecture and contract](ARCHITECTURE.md) · [Offline workshop](WORKSHOP.md)

## Work on a project

1. In Coding, open a project or create one. Any normal Roam working folder is fine for native work. For optional Studio access, point the project at a direct folder such as `~/personal/roam-projects/scratch` on **This device**, not its parent.
2. Open a chat and ask for the work. “Build a dashboard”, “have three agents investigate”, “review the diff” and “use a Claude model” all stay native. Use **Add a view → Board** to follow collaboration.
3. For an explicit handoff, say “Have Claude Code review the chart and give me its findings.” Check the folder and scoped brief in **Ask**. Choose **Launch Claude Code** or **Keep work in Roam**. No CLI starts before confirmation.
4. Watch **Board → #rex**. Answer human decisions in Inbox. Open the **Rex logo** to inspect the same terminal; permissions and login stay there. Follow the main agent's verification, not just the contractor's report.

The logo only appears for external work or a still-open terminal. With several, choose a card. **Add a view → Rex Workers** always has the session history and an owner-only **New external assignment** form. Manual launches bind the same folder and return cards **without** running a Roam model; you own review on that path.

### Find a project's work

Open **Feed → Project** or click a project tag like **#todo-app** on any scoped post. That filter follows the actual Roam project across renames. Two projects with the same name have separate entries in the picker. Search by name or #tag to find matches across projects. Click **#review** inside one project to narrow it further. Use **Open source chat** for details.

Name the **project**, not just the session. Two chats inside “Project” intentionally share **#project**. For separate histories, create separate projects. Selecting a project also scopes new posts from the Feed composer there. The all-projects composer is global.

Automatic posts start with new projects and work threads. After that, the main agent can flag a meaningful outcome with verification evidence (**#milestone**), a significant review issue with its impact (**#review**) or a blocker with a specific action for you (**#blocked**). Routine implementation, clean reviews and model errors stay out of Feed. Only the flagged first line is shared, without another model call. No transcript mirroring, backfill, task-by-task chatter or automatic acceptance. Treat the session title and that line as visible to anyone given project access. [Rules and limits](ARCHITECTURE.md#project-feed).

### Studio on this Mac

```sh
cd ~/personal/pi-roam-stuff
./lab status
./lab studio         # only if stopped and you want an external CLI
./lab inspect        # Studio's Rex sessions
./lab peek ID        # assignment ID or first 8 characters
./lab takeover ID    # same terminal, with an exclusive operator lease
```

Studio runs a private Rex server and bridge, **not another Pi**. `piStarted: false` is correct. The desktop app uses its configured providers. [CLI profiles](adapters/README.md) use the installed CLI accounts, never the Roam provider store. The service doesn't need `./lab link` or a tunnel. `./lab down` closes the bridge **and its Rex terminals**; it does not stop desktop Roam. Check for active work first.

Studio edits in place. There is no copy, merge or undo. Use trusted user-owned directories, no symlinks or group/world write access. Folder names start with an ASCII letter or digit and use letters, digits, spaces, underscores, dots or hyphens (79 characters max). This is a trusted single-owner setup, **not a sandbox**. CLIs can run commands, access the host and incur charges. Never put secrets in assignments. No arbitrary shell input from Roam.

On the Studio Mac, Rex → File → Add Remote Host accepts the absolute path to `.lab/studio/rex.sock`. This is already set up here. It adds no network listener. Other devices need their own connection to the same Rex host.

## Optional project workflows

- For a persistent PM, create a Bot in a private project, set the vision and owner rules, and grant the project's agents only the access needed to open and message work sessions. Confirm the audience. A bot can run even when you're away; review rest, scheduling and spending before connecting a paid model. [PM](playground/.pi/prompts/project-manager.md) and [work thread](playground/.pi/prompts/work-thread.md) templates show the roles. They are not injected globally.
- For one-task poteto-mode, run `node integrations/pstack/pstack.mjs install "$HOME/personal/roam-projects/scratch"` in this repo for that project. Use `/poteto-mode <goal>` there, not in every chat. [Pin, update and rollback](integrations/pstack/README.md).
- `./lab up` is an alternative **isolated Workshop**, never needed for desktop. Its second machine is a local Rex forwarding exercise. See [setup and exercises](WORKSHOP.md).

## Maintain

From a fresh clone, the execution service and its smoke tests require the separately maintained `../rex-stuff/src/rex-client.mjs` (not bundled). The [Workshop prerequisites](WORKSHOP.md) describe the Mac runtime and setup. Local Pi data, credentials, running terminals and generated plugin copies are not part of this repository.

Use the [Igor dev pin](integrations/igor/README.md) and [pstack pin](integrations/pstack/README.md). Run `./lab check` with both caches staged. It uses disposable homes, Roam test harnesses and real private Rex servers; no paid models. For deployment, use [the paired build and rollback procedure](ARCHITECTURE.md#installation-and-rollback), not a direct copy from the plugin sources.
