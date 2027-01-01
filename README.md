# Pi Roam projects

Each plugin or related set of plugins lives in its own directory under `projects/`. Keep its design, instructions, dependencies, tests and build commands there. There is no shared build or automatic install.

- [Roam × Rex](projects/roam-rex/) — native Roam work sessions, optional project managers, Rex Workers and the opt-in pstack adapter. [Architecture](projects/roam-rex/ARCHITECTURE.md) · [Vision](projects/roam-rex/VISION.md)

## Parallel work

Use a separate branch and Git worktree for each active effort. A folder separates sources; a worktree also separates edits and staging. From the main checkout, for a new project:

```sh
name=my-plugin
dir="../pi-roam-$name"
git worktree add --no-checkout -b "feat/$name" "$dir" main
git -C "$dir" sparse-checkout set --cone --skip-checks "projects/$name"
git -C "$dir" checkout
mkdir -p "$dir/projects/$name"
```

Open that worktree in Roam. Run project commands from `projects/<name>/`. Sparse checkout hides sibling sources, not their history. To work on an existing project, use its directory name and a fresh branch name.

Worktrees don't isolate a running Pi. Test plugins on a private Pi first. Coordinate changes to the shared desktop, its settings and this index separately.
