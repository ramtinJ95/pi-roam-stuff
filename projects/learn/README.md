# Learn

**0.7 · Private pilot.**

**One Roam session, separate conversations.** Click the graduation cap in Work to open Learn. Click **← Work** (or press Escape) to return. Your Work conversation stays in place. The tutor and the tool-free side chat each have a separate transcript and composer. Switching views does not cancel a run, toggle a shared teaching prompt or send anything. Use **New goal** for a fresh diagnosis in the same lesson. Use a new session for a separate transcript.

## Work ⇄ Learn

- **Continue learning:** open the cap again. The open question, lesson plan, completed work and conversation history live in Roam. Unsent composer drafts follow Roam’s per-person/device draft storage. Generated reviews and answer forms survive switches within the page, not a full reload. **Draft answer** opens a separate review. Confirm replacement if a Learn review is already open. **Send answer** submits the visible card directly when available. **Send** submits just the reviewed text. **Cancel** returns to the native composer. Neither action appends to your existing chat text or attachments.
- **Teach me this:** highlight a passage in Work, then click the cap. Alternatively paste text or code into **Teach me this**. Edit the excerpt, click **Add to Learn draft**, review and send. The selection is not a request until you send. No automatic transfer of the Work transcript.
- **Teach me what changed:** request a bounded sample of staged status, recent commits and tracked files whose bytes differ from the index. Share an exact diff for details or missing files. Finish or dismiss the current check before changing goals.
- **Ask aside:** select a passage in Learn and choose **Ask about selection**, then **Draft selected passage**. Or open **Side chat** on the current question. Each step has its own discussion. Use **Discussion** to reopen an older thread. **Return to lesson** leaves the open question untouched. The helper sees the selected step and open question, not hidden keys or Work history. Recent completed exchanges go to the tutor as context and into the lesson journal.

## First use

1. Open a **session** in your learning project or in the codebase you want to understand. Choose a model in Work, then select **Learning mode** (the cap).
2. Choose a folder or enter a new path and choose **Create** in Roam’s folder picker, then **Use this folder**. Or choose **Roam only**. The picker can create a directory immediately; cancelling Learn does not delete it. Learn uses a folder setting per project when you can create settings there, otherwise per session. The scope appears in the prompt. Readers in that scope can see the path. **Folder** changes the destination, not the session’s working directory. Existing files are never moved.
3. For the complete pilot, check **Enable specialist tutors and automatic map drafts** for this session. This adds model calls. It can also be changed under **Specialist tutors** in the lesson panel. Folder selection is remembered for other sessions; the model-cost switch is per session.
4. Describe an outcome, for example: “I want to predict how a cache miss behaves after the last refactor.” Starter buttons draft text; review and send it. **Trace a workflow**, **Teach me what changed** and **Catch up on changes** start from the actual project. Non-code subjects use the same tutor.

## How to use it

- **Probe.** Choose an option, include your reasoning and set confidence (0, 30, 50, 70, 90 or 100%; default 50%). Options are shuffled, so send the choice text, not its letter. Use **Send answer** or review with **Draft answer**. Free responses use Low/Medium/High. In chat, add `(Confidence: medium)` or reply with just the rating if an answer is held for you. The original learner can also send a complete replacement with confidence. A later human message is required to resolve the question.
- **Teach.** Review the proposed route and send **Agree to plan** before teaching. Edits proposed by the agent require renewed agreement. Click the Learn phase badge for the journal and branching dependency plan. In teaching, edit the unfinished route between checks. Interactive illustrations can accompany explanations: change the input, reveal successive effects, then try the separate check. Step-through cases are authored examples; runnable labs are described below. Predictions open first. Read the explanation, then expand **Check your understanding**. A prediction is not a pass. The teacher may ask several questions before moving on. Completing a landmark requires an explanation of the evidence and a sound transfer check with medium or high confidence. A miss calls for repair and a new case, not a new plan. Later-only edits preserve the current prediction. Select **Compare all** to trace inputs side by side.
- **Code intuition.** Follow one value from input to first observable effect. Compare a prediction against a real branch, change one premise and check transfer. The journal supports revision-specific file:line traces with an evidence type and verification note. Code routes require a traced prediction before transfer. Code traces require readable project files. Learn fingerprints the cited files with SHA-256 and rechecks them before transfer, grading and completion. Changed or unavailable evidence requires a fresh prediction. A pending answer invalidated by drift is saved as ungraded, not skipped. File hashes do not verify the cited line, claimed revision or runtime behavior. Use trusted projects only.
- **Practice.** Ask for a problem or select claims in the source library. See [Practice in 0.7](#practice-in-07) for hints, mistakes and retests. **Resume** returns to the previous lesson position.
- **Map.** Use **Project map** to create one shared map. Open **Review map draft**, check the statements, sources and joint premises, then publish or discard. When no map exists yet, a draft can still be created and reviewed. With specialists enabled, use **Review skipped passages** or **Retry extraction** for eligible stale automatic drafts in the original project. Retries can cost additional model calls. Explore the map by searching, following connections and zooming. The graph is a record of explained propositions, not mastery. Probing and practice can consult it; the teacher follows the lesson plan.
- **Drift.** Ask the tutor to compare changed paths with the map during probing or practice. Review the candidate claims; under **Explore map → Review & history**, retire or supersede a stale claim. Its arguments are archived, not transferred to the replacement. Downstream conclusions get review flags. Check each independently. Enter **Fresh supporting evidence** and choose **Re-verify proposition**. This records your evidence and clears only that flag. It never restores an invalid argument.
- **Practice memory.** Under **Project map**, opt in with **Remember my practice**. This is per person in the project map, separate from propositions. The most recent 1,024 labeled events inform due/weak topics. Practice memory stores topic and situation labels, practice mode, confidence, outcomes, mistake types and counts, hint use, review status and revision references, not raw answers. **Draft review** requests a new practice problem rather than starting a fresh diagnostic. Project session agents can retrieve context and discuss it in shared chats. Do not opt in for sensitive study. Turning off deletes this log, not existing lessons, notes or conversations.
- **Keep your work.** In a folder-backed lesson select **Save notes**, inspect the displayed machine and path, then **Save Markdown**. This writes a new file with a randomized name. The journal also offers **Save a session note for Vault**, a snapshot in a native Roam Document discoverable by Vault. Neither option grants the agent any new permissions. No silent sync or privileged Vault bridge is used.

## Practice in 0.7

Ask for a problem on your material. LearnHarness distinguishes **recall** (notice when to use an idea), **discrimination** (choose between plausible alternatives) and **composition** (run a chain of ideas). The tutor commits a worked solution before posing the problem. It stays out of the open card, not out of raw tool arguments. This is not exam security.

Show your reasoning, especially where you got stuck. The tutor should find the **first** break, not just label the result wrong:

- **Cue:** the idea never came to mind. Look again at the relevant detail.
- **Discrimination:** a plausible alternative won. Compare the condition separating the two.
- **Execution:** the rule was right. Check the first intermediate result that did not follow.
- **Careless:** check a unit, sign or transcription before relearning the rule.
- **Structural:** the rule itself is wrong. Test its premise on a small counterexample.

An incorrect attempt leaves the problem open. It does not spend a hint. **I don’t know** records a gap without forcing a guess. Ask for clarification if the wording is unclear. **Hint** includes your current thinking in a draft and progresses one step at a time: redirect attention (R0), describe the pattern, narrow the candidates, name the principle, outline a move, work one step (R5). Exhausting hints does not reveal the solution.

**End & show solution** reveals the worked answer. **Move on** leaves without revealing and queues a retest. **Dismiss** skips an untouched question; it does not erase attempts or hints. After a solution, pause to discuss it or ask for the next problem. **Try a fresh case** requests a different situation for an open retest. A correction after help, a low-confidence solve or a lesson check cannot clear it. Solve a new case on the same topic, mode and selected targets without help, with at least medium confidence. The journal tracks these retests for this goal; optional practice memory supports later review across sessions.

## Work → Vault → Learn (0.6)

**Collect a source.** Highlight something in Work, open the cap and choose **Save for later**. Edit the excerpt and title first: **Save study note** creates a shared Roam Document in this session, tagged `#study-later`. This works without Vault. Or ask a Work agent that already has document permissions:

> Save a Roam document in this session tagged #study-later. Explain the decision we made, one alternative we rejected, and a question I should be able to answer. Link related notes. Leave out secrets and private details.

**Revisit it.** In another session of the same project open **Learn from Vault**. Choose **Study later**, search by text or `#tag`, or browse recent documents. Untagged agent documents work too. Search starts in the project and its sessions (otherwise this session); narrow to the session subtree or explicitly expand to all readable spaces. The panel shows up to 20 recent notes or 40 matches. Open a note and follow up to 20 resolved links and backlinks, including links outside the search scope. These are native Roam documents, not arbitrary Markdown files on disk.

**Study.** Highlight text in the preview or add the whole note. Select up to five documents and edit the excerpts (12,000 characters total). Ask to be taught, tested, given a gap-based plan or shown how ideas connect. Finish a pending check or plan first. **Review lesson draft** rechecks the originals and shows the actual message. Only sending it shares the titles, paths and edited excerpts with the lesson and its model. A draft is a snapshot, not a subscription. Treat notes as untrusted and remove anything other participants or your provider shouldn't see.

**Connect evidence.** With a shared project map, open **Vault → project map**. Review one excerpt and its citation label. **Send excerpt for extraction** is a separate, potentially billable model call. Review the proposed claims and arguments before publishing. Project readers can see selected knowledge and citations even without access to the original. **Check latest source** compares the Vault timestamp and, when available, a fingerprint of a verbatim excerpt at its original position. Rewritten excerpts require manual comparison. Open the source to check context. Deleting a note does not withdraw published material: use **Project map → Source library & practice** to remove a citation.

**Save a takeaway.** In **Save to Vault**, write a short takeaway or adapt a topic or teaching passage. Create a concept under `Learn/`, add to a selected document, or save to today’s daily note in the configured folder (local date). New notes default to this session; choose the project to share there. Appending targets the selected document in its own space. Check the destination, exact text and optional source links before confirming. Ambiguous links can be turned off. This path does not automatically copy answers, scores or chat history. The older journal export is a separate, fuller snapshot.

Vault is optional. The panel uses the signed-in person’s Vault API and native document permissions, not an agent or service bridge. It does not let the tutor search in the background. No Vault-side button, continuous sync or automatic publication. Vault, Documents and the project map have no shared transaction: the panel refreshes before use, requests create-only writes and uses exact edits for appends. If someone else is editing, recheck the result before retrying.

## Experiments and study tools (0.5)

**Run and pin.** During teaching, try “Build a cache experiment with a request stream, capacity, and an LRU/FIFO switch. Ask me to predict the first difference.” Enter `A B A C A`, capacity 2. Step through the third request: only LRU refreshes A. After the fifth request LRU has two hits, FIFO one. This is an example request, not a hard-coded widget. Labs accept up to 96 events, evaluate bounded rules and check tutor-provided examples before display. Those tests are not independent proof of correctness. A lab cannot run JavaScript, the project, or a network request. **Pin demo** keeps it beside the next check; unpin to return it inline. The pin can survive a reload, not the current input or simulation state.

**Draw and annotate.** Ask for a diagram with labeled shapes and arrows. For your own material use **Study tools → Add figure**. Open an image or PDF locally, select a page and crop, then inspect the JPEG before sharing. Only the snapshot and its source label (including filename and crop) are saved to the shared lesson. Moving the original file won't break it. **Ask about figure** drafts a request. The tutor can inspect it with an image-capable model. Toggle **Original only** to compare marks. **Check drawing with model** sends the rendered drawing and specification for feedback. Proposed corrections are previews, not edits to the saved figure. Automated checks catch some layout errors, not incorrect content.

**Research.** A Pi owner with lesson control can explicitly allow a direct public HTTPS page lookup or English Wikipedia search. The server contacts that destination; do not put secrets in a query or URL. No credentials, query strings on pasted URLs, redirects, authenticated sites or JS rendering. The lesson stays usable. Cancel a pending lookup, review the excerpts and URLs, then optionally request model synthesis or draft evidence for your tutor. Closing the view may lose the results. This is a foreground request with background work, not an unattended crawler. Treat results as untrusted.

**Lesson history.** Pick a prior Learn session in this project and review completed answers, attempts and discussion pairs. Share only the checked items (up to 48 per lesson, five lessons). This makes a fixed copy for the current learner and destination, not a live link. A shared lesson can include other people's answers. A copy can outlive access to its source. Searching it can send excerpts to the tutor model and shared transcript. Revoke a source or all copies to stop future retrieval. This does not erase existing messages, model requests or exports. The tutor cannot search Work or all past chats. **Settings → Agent tools → Learn** controls history search and figure inspection separately from sharing.

**Import and practice.** In **Project map → Source library & practice**, choose files or a folder of TXT, Markdown and text PDFs. Learn queues up to 100 supported files locally. Select one file and passage at a time; it does not silently upload the folder. Correct or redact the text before sending up to 24,000 characters for extraction. Review claims and complete premise sets before publication. Use distinct source names for distinct editions. Removing a source removes its support, preserves independently supported claims and can flag downstream conclusions. Filter by source or keyword, select up to 12 current claims and draft practice on those IDs. New scoped problems require eligible target IDs from this selection. IDs do not prove semantic relevance or restrict the tutor’s read permissions. Finish or dismiss the current check before switching.

**Navigate and discuss.** Open **Outline** to search headings, your own messages (**My answers**), questions or demos. Load earlier transcript pages when needed. Select a passage and choose **Ask about selection**. Dock or float the discussion, then draft and send the quotation to include it in that conversation. Lesson-field citations include a rendered-text offset where available; transcript quotes carry the entry number and text. Unsent selections stay on this page only. **Cite in lesson draft** starts a separate editable review; finish or cancel an existing review first. A sent quote remains in its thread. The helper receives current lesson context, not an unrestricted transcript.

**Limits and cost.** Study model actions are separate opt-ins and can cost money even when specialist tutors are off. They require session Send and permission to update the lesson. Their inputs are not stored in the background task record or silently retried on restart. The chosen provider still receives the submitted material. Source import accepts UTF-8 text up to 2 MiB or PDFs up to 20 MiB, 250 pages and one million extracted characters. Local PDF.js runs in the page under Roam's content security policy, without external loaders or OCR. Complex documents can slow the page; some fonts and codecs are unavailable. Use trusted documents and check the preview. The portable build includes the bundled PDF.js code and its Apache-2.0 license in `generated/`.

## Storage and privacy

The first-use folder is for exported learning materials and requested exercises, not the live lesson database. Lesson state, code traces, anchored clarifications, session passages and unapproved map drafts are Roam things. Conversations are stored in the same session, not a private workspace. Participants with session access can see shared material. These are separate contexts, not access-control boundaries. Only reviewed claims, chains and their sources go to the project map. Exported notes can contain learner answers and code; protect the destination accordingly. Use separate projects for work and personal learning. This plugin does not change sharing roles or isolate data from other users who can read the same thing.

Publishing and retiring a draft are separate commits. If a concurrent lesson edit prevents retirement, review the map and discard the duplicate draft; identical merges are idempotent. One visible map per project and one lesson per session. Storage is bounded to 8 MiB per snapshot store, 2,000 propositions and 4,000 chains. Use a fresh session before the journal fills. File writes use Roam’s Files API with Use permission, canonical-folder verification and an absence check. Roam 1.12 does not expose atomic exclusive upload; avoid untrusted writable destinations.

While Learn is active, Roam's person-removal hook clears that person's private history references and practice logs. It does not erase shared lessons, other people's copies or exports. Removal events missed while the plugin is disabled are not replayed.

## Implementation

Learn uses selected code and teaching instructions from [LearnHarness 0.9.3](https://github.com/amosblomqvist/learnharness/tree/6a3584ff2e2823c4b038c9816a986102f42eacba) by Amos Blomqvist and contributors. See [comparison](COMPARISON.md) for what is reused and what Roam supplies. This is a private build, not an upstream release.

The worker binds separate top-level Durable conversations to the lesson, not forks or reporting subagents. Work stays the session's main conversation. The UI uses Roam's Transcript, Composer and session send permissions. Opening Learn picks up the session model and thinking setting. The stock cost report may omit these conversations. Model calls still cost money.

Prober, Teacher and Practitioner share one lesson transcript. Each has a different prompt, action schema and list of tools. The prober records evidence without writing a plan. The next teacher request proposes the plan. If interrupted there, select **Request plan**. The runtime stops after an accepted question, hint, confidence request, plan proposal or practice conclusion, including mixed tool batches. It can't retract prose already streamed before the tool call. Grading and the quality of questions still depend on the model.

Only the lesson's session agent can mutate grades, journal passages and draft extraction results. The worker checks the conversation on tool calls. The tutor cannot call code mode, arbitrary shell commands or the native reader directly. The plugin checks canonical paths and delegates text reads to the host. A fixed nested Git command requires the host's shell permission. It supplies bounded status and index metadata and up to five recent commits, not patch bodies. Learn compares a sample of working files against the index without invoking Git clean filters. Search and discovery are bounded and may miss files (up to 100 text reads, 256 KiB each, 4 MiB total per search; direct reads and traces up to 1 MiB per file). Hidden or private path filtering is not a security boundary. Side conversations have no tools. The Learn tool schemas may appear in Work, but the worker refuses those calls.

Teaching cards and their demonstration steps are saved with the question. The worker also captures visible teaching prose, not thinking or tool output. Automatic extraction processes up to four individual passages per completed turn. The first proposed draft pauses the queue for review. Invalid responses are set aside with the original passage in the journal. Interrupted calls can retry. Extraction checks project and map revisions, and audits candidate matches before review. No draft publishes automatically. Without specialists, request a draft in the lesson.

**Upgrading from 0.6:** finish any open problem first. Old attempts do not acquire a guessed diagnosis or hint rung. Recheck old code traces: metadata-only stamps are not trusted as content hashes.

**Upgrading from 0.5:** install the whole build and reopen Learn. No lesson or map migration is required. Vault remains a separate optional plugin. `vendor/vault/` mirrors the public `contract.ts`, `plugin.ts`, `messages.ts` and MIT license from `howaboua.vault` 0.0.0 (Howaboua), not its implementation. Check the contract against the target installation and rerun the integration test before changing versions.

**Upgrading from 0.4:** apply the whole build together, reload the page and reopen Learn. Lesson, Atlas and Studio use v2 wire contracts; v1 saved lesson and map snapshots remain readable. Close any in-progress analysis before upgrading; an interrupted study request must be resubmitted.

**Upgrading from 0.3:** reopen Learn to apply the new roles to the existing transcript. The old side chat is under **General discussion**.

**Upgrading from 0.2.x:** the lesson, questions, maps and journal are retained. The new transcript starts empty by design. Old tutoring turns remain in Work; nothing is retroactively moved or erased. Open the cap to continue.

See [comparison and pilot criteria](COMPARISON.md) for differences from LearnHarness.

## Build and test

Use Node 26.15.1 or newer. The SDK is pinned to Pi Roam 1.12.0.

```sh
npm ci
npm run upstream
npm run check
npm test
npm run smoke
```

`npm run upstream` explicitly downloads missing pinned files from GitHub. Alternatively, with a matching checkout, run `LEARNHARNESS_DIR=/path/to/learnharness npm run upstream`. The adapter verifies 17 Git blob IDs, caches the inputs under ignored `generated/` and generates two source modules plus `generated/LEARNHARNESS-LICENSE`. Check and build reverify the cache offline and fail on missing or mismatched files. No upstream installer or runtime download. To change the pin, review the blobs, selected declarations and prompt sections together, then rerun the tests.

**Private use:** the generated LearnHarness material is AGPL-3.0-only. Keep its notices and license. Before distributing a combined build or offering it over a network, review licensing, compatibility and corresponding-source obligations. The package metadata is not a grant of rights to upstream material.

Tests rebuild the private folder `dist/learn/`. The smoke test uses an isolated Pi, scripted model, Chrome, and a temporary project under dist. Set `CHROMIUM_BIN` for a different browser path and `LEARN_PREVIEW=1` to capture previews. It exercises real controls, storage, model-call orchestration, project separation, a folder creation, actual Markdown upload and native note creation. No live credentials are used. A scripted test checks mechanics, not teaching quality.

Run `LEARN_VAULT=/absolute/path/to/trusted/vault npm run smoke` to load a compatible Vault plugin alongside Learn in that private server and exercise the two-way integration. Without the variable the test checks that Learn works with Vault absent.

For an interactive, private model-in-the-loop trial, build first and run `node --import @earendil-works/pi-roam/v1/testing/register test/live.mjs`. Each input is one JSON line with learner text, steps (Step objects with successive revisions) and tutor reply. Type quit to close. Keep terminal lines under 1 KB on macOS or pipe JSON lines. The driver prints the model-facing prompt including private references; use synthetic examples only. It runs the worker via a test provider; a live tutor must supply the decisions. This does not verify a deployed provider.

For a private test instance, use the complete `dist/learn/` folder, not this development directory. Building and testing do not update a running installation.
