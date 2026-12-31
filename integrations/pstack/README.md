# pstack for Pi Roam and Pi CLI

One optional project prompt, not a plugin or an always-on skill. Requires Git
and Node 22.14+; no npm dependencies. Run from `integrations/pstack/`.

```sh
node pstack.mjs sync                    # network: public cursor/plugins, pinned commit
project=$(mktemp -d)
node pstack.mjs install "$project"       # explicit existing working folder only
node pstack.mjs check "$project"         # offline, including generated drift
node --test pstack.test.mjs             # canonical integration test requires sync
```

- **Human:** in that working folder, with project prompt templates enabled, send
  `/poteto-mode <goal>`. If you see literal slash text instead of the expanded
  instructions, the project template wasn't applied. Check the working folder,
  template switches and name collisions before proceeding.
- **PM:** only when explicitly selected, use
  `node pstack.mjs brief "$project" 'Verify the inventory migration'`. Send stdout
  as plain instructions to the new session's main agent with constraints and
  acceptance criteria. Confirm delivery separately. No slash expansion, new
  session, tool permission or assignment is implied by generating a brief.
- **Normal task:** send the ordinary goal. Neither the prompt nor its references
  load as agent instructions. The adapter scopes the method to one task. It is
  guidance, not a security boundary: enforce tool and worker restrictions in
  the host. Do not send the controller prompt to workers.

The only discovery file is `.pi/prompts/poteto-mode.md`. The generated
`.pi/pstack/` contains the adapter/playbook index, a worker-only brief, and
byte-identical upstream Markdown, images, example data and MIT license under
`upstream/`. No upstream scripts or plugin manifests are installed. This is
not a Claude Code install. Keep these two generated paths out of source control
for temporary projects. To uninstall, inspect and remove just those paths.
The installer refuses unmanaged or edited outputs; inspect and move them aside
before reinstalling. Do not run competing installs in one working folder.

## Maintain the pin

[Canonical pstack](https://github.com/cursor/plugins/tree/main/pstack) owns
the methodology. `upstream.json` pins both the commit and the Git tree ID of
`pstack/`. Sync retains exact Git objects in ignored `.cache/upstream.git`,
including the previous pin when present. Only sync, update and the explicit
`--upstream` check need the network.

1. `node pstack.mjs check --upstream` fails if the subtree or upstream harness
   generator differs from main. Plain `check` validates the local pin and
   references; add a project path to verify an install.
2. `node pstack.mjs update` (or `update FULL_COMMIT_SHA`) stages a candidate
   without changing the pin. Read the full Git diff it points to, including
   the generator and Claude mapping. Review autonomy, role/model defaults,
   new tools, paths and licensing. Inline link, playbook and host-term checks
   are heuristics, not an exhaustive Markdown parser or behavioral review.
3. Adjust the Pi adapter and checks if required. Stage again and use
   `node pstack.mjs promote FULL_COMMIT_SHA` only after review. Run tests,
   then `install` and `check` again for each chosen project.
4. `node pstack.mjs rollback` swaps the active and previous pin. Reinstall and
   check. A pin swap does not revert local adapter edits; keep them compatible
   with the previous version or restore the matching adapter too.
