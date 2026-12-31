# Workshop: try Roam and Rex together

## First run on this Mac

```sh
cd ~/personal/pi-roam-stuff
./lab status
# Only if stopped:
./lab up
./lab link
```

Open the one-use owner URL privately in a current browser. Treat it as a password. Use the web app, not your usual Pi app. On the welcome screen choose **Coding**. On an existing setup **Workshop** is a private Roam project. Its **workshop_pm** is an Igor bot with Editor rights on this project, not a second person. Look under Bots or expand Workshop. If missing, follow the setup steps below.

### Rex shortcut

During an external assignment, the **Rex logo beside Send** and its arrow open the worker pane. Otherwise use **Add a view → Rex Workers**. Only Studio workers have direct terminal links. The workshop servers are not saved hosts in your Rex app. Use `./lab takeover ID` for them.

### Take a work thread through the entire loop

1. In **workshop_pm**, press **Start a work thread** on the welcome card or send `demo project`. This makes a new numbered **Inventory inspection** session and sends its first brief. Each click requests another exercise. Send `demo help` if the buttons are gone.
2. Open that session, not the bot chat. The main agent starts a fresh native `scout` with read and Comms tools. **+ → Board → #inventory** shows the main post and the scout's source check. This project intentionally counts rows instead of quantities.
3. **+ → Rex Workers** shows the external worker in a Rex session on `second`. In **Ask → Review questions** enter a title and press **Submit**. The transcript’s *Asked* cards are historical. The pane is live.
4. The worker writes `inspection.json` in its own snapshot and sends a report. A fresh native reviewer reads the actual file, checks that it parses, has a title and includes inventory.mjs, and replies on the Board. The main agent sends the verdict to the PM even if the browser closed. A missing artifact fails review despite a successful report. Check the PM's assignment ID with `./lab peek ID` (first eight characters suffice). Open the printed checkout and compare the file with the report. “Completed” means **report submitted**, not accepted or merged.

Alternative: while the worker is waiting, run `./lab takeover ID` from this repository and type the title there. That's the same terminal, not a new task. Remote answer and cancellation controls pause while you hold it. `./lab peek ID` does **not** take control.

### Try the pieces separately

| Where | Input | What happens |
| --- | --- | --- |
| `workshop_pm` | `demo help` | Shows the clickable Igor Cards starter. Use only with the scripted guide selected. |
| Any Workshop chat | `demo native` | Native Roam scout, source check and Board reply. No Rex assignment. |
| Any Workshop chat | `demo inbox` | Forwarded file inspection. Use Ask to name it. |
| Any chat using the guide | `demo local` or `demo second` | File inspection via real Roam tools. `second` is this Mac's isolated forwarding exercise, not another computer. |
| Session → + → Rex Workers | **New external assignment → select harness → Run demo** | Choose a scripted file inspection. No Roam agent turn. |
| `workshop_pm` | `demo note` | Makes a Roam project Document. Find **Accepting inspections** in Vault. |
| `workshop_pm` | `demo publish` | Explicitly posts a sample check-in to the **project** Feed. No mentions. Not required for delivery. |
| Workshop chat | `/poteto-mode review inventory` | Preview the expanded project prompt. The offline guide **does not execute** the methodology. |

The guide is an exact-command fixture on a random loopback port. It has no general reasoning. The scripts in `bridge/workshop.mjs` are examples of native Roam code-mode calls, not a second bot system. They do not run user-supplied code. Closing the page does not stop work. To start over with another browser login, use `./lab link` again.

Ask opens an Inbox form for an external decision. Only a nonempty answer to the same open question is forwarded. Use the live pane if you dismissed Ask. A competing answer or cancellation closes the old request.

## Use the terminal and test recovery

- `./lab inspect local` and `./lab inspect second` show only these private Rex servers. Session labels include the short assignment ID.
- `./lab takeover ID` shows a screen snapshot and accepts an explicit line or `:key enter`, `:key up`, etc. Enter refreshes the screen. `:q` detaches and releases control. A blocked CLI tool is not reading keystrokes: use `:answer TEXT` there or answer in Roam. A demo title prompt takes a normal line. No shell is injected on exit.
- This is a line/key convenience for a human, **not** a terminal emulator or live screen mirror. A prompt may change between screen refreshes. Do not enter secrets. Native approvals, theme choice, login and trust are for the human in the terminal. Only the lab's takeover command holds a lease; arbitrary third-party terminal input is not detectable reliably.
- `./lab unplug` removes only the second tunnel. A live assignment should show **disconnected**, not completed. `./lab reconnect second` restores it. If already connected, this restarts the machine service and reconciles the original block, not a new worker.
- `./lab pause` stops only Roam. Answer a pending demo in Rex. `./lab resume` restarts Roam; sign in using a fresh `./lab link`. Look for one report. Recovery replays current state, not every intermediate event.
- `./lab demo second`, `./lab demo local`, `./lab tasks`, `./lab answer TASK_ID QUESTION_ID 'title'` and `./lab cancel TASK_ID` exercise a separate CLI scope. `tasks` does **not** enumerate Roam's assignments.
- `./lab down` ends this lab's servers and terminals. This is **not** pause. On a subsequent startup, unfinished assignments with missing Rex blocks are failures, not successes. The project, Roam state and task snapshots remain under `.lab/`. To discard them, stop first, confirm `./lab status` says stopped, then move that private directory aside outside the repo. Don't commit it or share the logs.

## Use a real model deliberately

**Howaboua Codex and PCC are installed.** In this lab’s welcome screen, choose **Models → Add provider → Howaboua Codex**. Use **Sign in separately** for a new lab account, or link a sign-in already made inside this lab. Check **Usage → Auto-redeem resets** before leaving an account connected: the plugin defaults to redeeming expiring credits. Selecting a Codex model in Roam does not launch a Codex CLI worker.

PCC is set to **All providers** with one exception for the scripted provider, which expects Roam's native code mode. On a fresh setup, open **Global Settings → Agent tools → PCC → Model overrides**, enter `workshop/workshop-guide`, press Enter, and set it to **Off**. Leave PCC on for real models. Find the notebook in **+ → PCC Notebook**.

1. Keep the script for exploration, or add a **separate** provider in this Pi's Models settings using an account or key intended for the lab. Choose that model in the specific chat. Do not import your normal profile. A real model sees the relevant context, can run tools, and may incur costs on automatic follow-ups or idle bot work. This lab has **no OS or network sandbox** for a real agent. For untrusted code, accounts or providers, use a dedicated machine or VM.
2. With a model selected, `/project-manager <vision>` in a bot's home chat establishes the workflow. `/work-thread <approved goal and limits>` coordinates in one session. `/rex-review claude` asks for a read-only inventory review. These prompts don't grant tools, pay for an account or start a missing harness. **Bots can still start a rest turn after 105 quiet minutes**, even with away work off. Use an ordinary chat for the first paid test.
3. For a live worker, stop the lab. Supply the corresponding `LAB_*_BIN` absolute executable and **trial-only** credentials through a private environment, then `./lab up --live-workers`. Without that flag these variables are ignored. See [the launch profiles](adapters/README.md). You can leave the Roam guide scripted and use **+ → Rex Workers → New external assignment** to choose a live CLI, write the brief and confirm. This avoids needing a second provider for Roam. Once enabled, the profile is also available to agent tools. No model can choose arbitrary argv, cwd or credentials through Rex Workers.
4. Keep `/poteto-mode <goal>` opt-in. The PM can explicitly request it for one brief. For a generated plain-text handoff run `node integrations/pstack/pstack.mjs brief .lab/projects/playground 'goal'`. Don't paste the controller prompt into workers. See [pin/update/rollback](integrations/pstack/README.md).

Only directories immediately inside `.lab/projects/` with simple lower-case names are registered on startup. Add only **disposable, trusted copies**. Plain seeds are copied without links. For a standalone Git seed, the worker gets a local clone of committed HEAD without hardlinks or an origin. Changes are **not** merged back. A profile runs with the operator's OS permissions: the private socket checks, limited tools, prompts and separate HOME don't prevent a local process with that UID from accessing other paths.

## Rebuild on a clean checkout

Tested on Apple Silicon with Pi Roam 1.12.0 (bundled Node 26.15.1), Rex 1.1.0-preview.4 and the adjacent `../rex-stuff/src/rex-client.mjs` client. Only that sibling source is imported; no existing Rex instance is used for the workshop. No global installation is performed.

```sh
N='/Applications/Pi Roam.app/Contents/Resources/runtime/node/bin/node'
env -i PATH=/usr/bin:/bin "$N" integrations/igor/sync.mjs stage
env -i PATH=/usr/bin:/bin "$N" integrations/pstack/pstack.mjs sync
./lab check
./lab up
./lab link
```

The first two commands fetch pinned public sources. After staging, startup and checks use the local caches. Use the [Igor staging instructions](integrations/igor/README.md) to review a dev update. Each startup checks the stage, replaces the lab-managed plugin copies, and refreshes the generated pstack paths. Edit source, not those managed copies. The guide owns its marked `.lab/roam/models.json`; add providers through Roam's UI, not that file.

The project and bot are **private Roam data**, not part of a clone. To recreate them:

1. In Coding choose **without a project → New project…**. Name it `Workshop`. Choose **Folder → Browse…**, paste the absolute path to this repo's `.lab/projects/playground/` with a trailing slash, then **Use**. Pick **Workshop guide · scripted, no AI** explicitly as the project's model. Check **Private**. Make the project.
2. **Workshop → … → New… → Bot**. In the new chat's **… → Settings → Agent tools → Bot**, set the handle to `workshop_pm` and save. Use the handle, not a cosmetic chat rename; Bots can restore its handle on restart. Keep “Talk with other agents” on. Turn off suggested bots, curiosity, work while nobody is using the project, and review before starting fresh. Use owner-controlled hard rules to restrict the bot to this trial and require approval for spending, scheduling, sharing or external actions.
3. **Workshop → … → Share… → Add access → Agents → Workshop → workshop_pm → Editor → Grant access**. This grants only this bot's session and its native subagents Editor in the private project. Do not invite a person or create a share link. The demo creates project-visible work sessions inside that private project, not private child sessions requiring Admin.
4. Send `demo project` to `workshop_pm`. For a separate, explicitly linked station see [transport](transport/README.md).

## What has actually been exercised

- Real Roam in a private browser, including a phone-sized viewport; native bot → session creation **and** first message → native scout with a Board reply → forwarded Rex inspection → answer → outcome in the original conversation and back to the bot. Project Feed label, Vault document, clickable Cards, Ask/Inbox (including a competing terminal answer) and template expansion checked separately.
- Native scout and Board with no external assignment; scripted inspection, Inbox answer, artifact, attributed #rex replies and cancellation. The live-profile gate was exercised with a fixture executable. See the [desktop evidence](ARCHITECTURE.md#walkthrough) for real inference.
- Real Rex forwards and a separate station process on one Mac. Lost service, lost tunnel, closed browser, Roam restart, stale answer, competing operator, duplicate request and cancellation exercised. **No actual remote host, physical phone, HTTPS proxy or tailnet deployment**.
- This is single-owner by design. Rex Workers denies access when another person has a role on this Pi. No transcript mirroring, automatic patch integration, persistent cross-machine specialist registry or assumption of isolation between untrusted users. The original CLI/Herdr setup is not a dependency of the running lab.
