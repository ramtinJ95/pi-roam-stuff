# Learn 0.6 — comparison for the pilot

References rechecked: [architecture](https://github.com/amosblomqvist/learnharness/blob/6a3584ff2e2823c4b038c9816a986102f42eacba/docs/architecture.md), [teaching methodology](https://github.com/amosblomqvist/learnharness/blob/6a3584ff2e2823c4b038c9816a986102f42eacba/docs/teaching-methodology.md), [Agent Harness for Learning Things](https://www.youtube.com/watch?v=nfTDljFG2g0). The original implementation study used 9c04ccc; the repeat comparison used 6a3584f. Video evidence here is chapter descriptions and sampled storyboard frames, not a transcript or a complete viewing.

## 1A — teaching first

LearnHarness identifies the boundary between current understanding and goal, then builds the smallest useful dependency tree one inference at a time. It treats mastery as distinct from objective knowledge. In Learn, probing must gather an answer before proposing a route. Teaching waits for agreement. The prober, teacher and practice coach receive distinct instructions, with independent, context-limited advice when enabled. The [upstream engine](https://github.com/amosblomqvist/learnharness/blob/6a3584ff2e2823c4b038c9816a986102f42eacba/src/agent/teacher-agent.ts#L253-L278) stops on a clean question or prober handoff and reconstructs the agent. Roam reconfigures its Durable agent over the same transcript. The prober cannot submit a plan. The teacher gets a fresh model request within the same run, not a separate queued background job. A stopped handoff can be resumed from the panel. Learn now supports bounded experiments, diagram review and source tools; their scope is described below.

In the [probing demo](https://www.youtube.com/watch?v=nfTDljFG2g0&t=741s), choices, confidence and an explanation can coexist. Learn uses a single choice, three confidence levels rather than a slider, and a separate rationale. Generated messages are editable in a separate review so they never mix with native drafts. Question state and composer drafts survive reload; partially filled answer forms persist across mode switches on the page. Roam ends the run after an accepted question even if a sibling tool fails. Invalid calls remain repairable. A new person entry is required to resolve the question. The runtime cannot prevent a spoiler written before the call.

In [teaching](https://www.youtube.com/watch?v=nfTDljFG2g0&t=922s) the route and check stay close to the explanation. Learn surfaces the proposal inline and keeps branching edits in the journal. Each question or saved passage can have a separate, tool-free thread. Unlike upstream, the helper sees a scoped excerpt rather than a reconstruction of the entire lesson. The tutor gets bounded recent exchanges after a side reply completes. Selected text can be quoted in a separate review, and discussions can float or dock. A proposed plan needs explicit consent here. A teacher must cite evidence to finish a landmark and can instead repair it in place. The tutor must check missing code evidence. Teach deliberately lacks graph search, matching the upstream phase boundary.

In [practice](https://www.youtube.com/watch?v=nfTDljFG2g0&t=1078s), the goal is independent use, not fact repetition. Learn commits a solution before posing, stores attempts and hints, rejects an unsuccessful conclusion and offers an explicit reveal. Grading is still model judgment, not a formal proof of understanding.

## 2A and 3B — intentional Roam differences

The cap opens a full-screen learning view in the same session, leaving Work mounted. Unlike 0.2, the lesson is not a system-prompt toggle on Work. Each transcript has a separate draft and model context. Selected passages go into a reviewable draft, never an automatic send. The project, session permissions, available providers and working files are still shared. A project map stores propositions and joint implications. Unlike the video’s broad graph overview, Learn focuses on a navigable neighborhood. The extractor reads teaching cards, examples and assistant prose across tool boundaries. It queues each passage separately and audits candidate identities before review. It uses individual passages rather than the upstream 4,096-token default, fingerprints by session/entry rather than content revisions, and requires approval to publish. It does not implement upstream graph import, global worker admission or arbitrary document re-extraction.

Practice memory is opt-in per person in a project and lives separately from objective claims. It schedules review, not a mastery score. Notes use existing Vault documents or explicit Markdown saves, not a second file browser.

## Vault integration in 0.6

Vault owns document discovery, links, tags and daily notes. Learn owns assessments, practice and argument structure. A person chooses what crosses between them. The tutor cannot crawl Vault. A note or a published proposition is not evidence that the learner understands it.

Pilot: have Work save a tagged decision note and link it to an older explanation. In a different session, find it via **Study later**, select only the decision, and ask for a transfer problem. Inspect the lesson draft for unrelated text. Publish one reviewed claim, change its cited sentence, and check the evidence again. Save a short takeaway to the daily note without exporting the journal.

Private Chrome exercised both standalone Learn and a real Vault installation on an isolated Pi. The combined run used an agent-authored document, narrowed and expanded search scope, highlighted excerpts, multi-note drafts, reviewed extraction with a scripted provider, changed-source detection, resolved concept links and daily and source appends. It did not evaluate a production tutor or concurrent multi-user editing.

## Ten changes in 0.5

1. **Runnable experiments** use an event interpreter, editable controls and checked examples. No arbitrary generated applications or browser automation by the tutor.
2. **Diagram feedback** combines declarative drawing, geometric checks and opt-in vision review. Corrections can be compared, not automatically published.
3. **Figure markup** uses a saved crop of a local image or PDF. The original file is neither copied wholesale nor modified.
4. **Concurrent research** uses a cancellable owner-approved HTTPS lookup or English Wikipedia search with optional separate model synthesis, not a configurable search-agent fleet.
5. **Prior reasoning** is searchable by exact quotation and keywords in explicitly selected Learn journal pairs. No unrestricted transcript indexing.
6. **Folder ingestion** is a local selection queue with passage-by-passage extraction, source provenance and review, not batch publication or folder synchronization.
7. **Scoped practice** selects eligible claims across searches or by source, then drafts the request for approval. The tutor still has project-level map access.
8. **Outline** indexes loaded transcript pages and lesson entries. Repeated headings are distinguished by entry and ordinal.
9. **Pinned demos** remain mounted next to the lesson. Reopening restores the pin, not a replay of the simulation.
10. **Quoted discussions** can float or dock. A sent selection persists with its entry citation and thread, not as a live highlight in mutable source files.

### Review against Pi Roam 1.12

The review followed the SDK's Things admission, Harness, Durable task, page, storage and removal contracts and checked the shipped Markdown Documents, Docs, Sessions and Transcript implementations. A worker holding an inherited lesson is not its local tutor. Private tutor reads and updates check a live depth-zero grant and Editor control. Optional history and figure tools follow the nearest Agent tools switches. Study calls check the requesting person's lesson permission in addition to session Send. The requesting RPC owns study payloads; the Durable record holds only an opaque request ID. The lesson keeps task definitions registered while inactive. Interrupted study jobs are abandoned on restart.

Regression coverage includes a real lesson move and revocation, person removal across reload, v0.4 practice-store compatibility, a non-person input after a learner, a disabled history tool, practice commands during a pending check, independent evidence after source removal and restored review flags. Private Chrome exercised local PDF rendering, map publication, scoped practice, history sharing and revocation, a cache experiment, annotation, pinning and side citations. Model extraction, synthesis and vision responses were scripted. Network tests use fixtures. These tests do not establish live search availability, production model quality or parity with every upstream worker.

## Codebase intuition — extension

A code route requires a prediction, a revision-specific execution trace and a distinct transfer case. A changed-path lookup identifies claims and downstream inferences to revisit, not automatic evidence of falsehood. A person can retire or supersede a claim and inspect invalidated arguments. A human editor can re-verify a downstream claim with new evidence. Old arguments stay invalid. For sessions with file access the worker checks project-relative paths, size and modification time, requiring a fresh prediction on detected edits. Commit identity, unchanged metadata, actual tests, and the meaning of a purportedly fresh case remain the tutor’s responsibility. This is not a background repository watcher.

## Acceptance bar

Use a small change you can verify. Predict the first observable difference before seeing the decisive line. Ask an anchored side question. Try a wrong answer, ask for a hint, then solve a variant. Return in a second session and check that an opted-in weak concept is available while an unrelated project stays isolated. Repeat with a genuinely unfamiliar non-code subject. A good outcome is explaining **why** a new case behaves differently, not completing a progress bar.
