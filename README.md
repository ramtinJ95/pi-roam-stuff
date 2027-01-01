# Pi Roam plugins

This monorepo holds independently built plugins and workflows for Pi Roam. Pick the plugin you need and start with its README. **There is no root build, shared dependency install, or automatic deployment.**

## Plugin directory

| Plugin | Use it to… | Where to start |
| --- | --- | --- |
| [Learn](projects/learn/README.md) · `ramtin.learn` | Switch from Work to a separate tutor, trace code, practice a concept, or study selected Vault notes. | Click the graduation cap in chat. [Build and test](projects/learn/README.md#build-and-test) |
| [Whiteboard](projects/whiteboard/README.md) · `ramtin.whiteboard` | Sketch a flow in Excalidraw, share a persistent canvas, and ask an authorized agent to read or edit it. | Click the drawing icon beside the composer. [Build and install](projects/whiteboard/README.md#build-and-install) |
| [Rex Workers](projects/roam-rex/plugins/rex-workers/README.md) · `rex-workers` | Hand a specific task to an approved external CLI through Rexherd and receive questions and reports in Roam. | Open **Add a view → Rex Workers**. [Setup and rollback](projects/roam-rex/ARCHITECTURE.md#installation-and-rollback) |

**[Roam × Rex](projects/roam-rex/README.md)** is the parent project for Rex Workers. It also contains [project manager and work thread prompts](projects/roam-rex/prompts/), [Feed posting rules](projects/roam-rex/instructions/AGENTS.md), and the opt-in [pstack adapter](projects/roam-rex/integrations/pstack/README.md). These are workflows, not additional plugins. [Vision](projects/roam-rex/VISION.md) · [Architecture](projects/roam-rex/ARCHITECTURE.md)

## How we use Roam

- **Start with a native Work session.** Roam agents can build, test, and review without Rex. Choosing a model does not launch a CLI. Use Rex Workers only for an explicit external assignment, confirm the working folder, and verify the result. The CLI edits files in place.
- **Draw when a picture helps.** Sketch a design in Whiteboard and mention the board in chat. Sharing controls who can read or change it; knowing the board ID does not grant access.
- **Keep useful explanations.** Ask a Work agent to save a Roam document tagged `#study-later`. With Vault installed, open **Learn → Learn from Vault → Study later** in another session of the project. Review the excerpts before sending them to the tutor. Learn also works without Vault.

Vault and Feed are external plugins. Install them separately if you want those integrations. The [desktop dependency list](projects/roam-rex/roam-dependencies.json) describes one setup, not requirements for every project.

## Repository conventions

- **One project per directory** under `projects/<name>/`. A standalone plugin can live at the project root. A project with related tools can group plugins under `plugins/<plugin-name>/`, as Roam × Rex does.
- **One README per plugin**, next to its `plugin.json`. Document what it does, how to use it, prerequisites, permissions, build and test commands, and installation or rollback. For a multi-tool project, use its project README to explain how the pieces fit together. Add a link to each plugin in the directory above.
- **Keep changes local.** Dependencies, lockfiles, tests, build scripts, instructions, and design notes belong to the owning project. Use supported extension points rather than patching another plugin or the running Pi. See [AGENTS.md](AGENTS.md) for the working rules.

## Working in parallel

Use a separate branch and Git worktree for each active effort so concurrent sessions do not share edits or staging. From the main checkout, for a new project:

```sh
name=my-plugin
dir="../pi-roam-$name"
git worktree add --no-checkout -b "feat/$name" "$dir" main
git -C "$dir" sparse-checkout set --cone --skip-checks "projects/$name"
git -C "$dir" checkout
mkdir -p "$dir/projects/$name"
```

For an existing project, use its directory name and a fresh branch name. Open the worktree in Roam and run commands from the directory specified in the plugin README. Sparse checkout hides sibling sources, not their history.

Test on a **private Pi** first. Worktrees isolate files, not a running Pi. Stage only owned paths, review the diff, and merge verified changes into `main`. Installing on a shared Pi is a separate, explicitly authorized step. Keep any folder linked as a plugin source in place when cleaning up worktrees.
