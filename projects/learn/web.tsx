import { IconButton } from "@earendil-works/elanor-react";
import {
	defineFacet,
	type IdOf,
	idOf,
	mayMake,
	type SessionId,
	Translations,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	CheckRow,
	DescriptionIcon,
	plugin,
	type ThingViewProps,
	thingPage,
	useAction,
	useMakeIn,
	usePageSlot,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { useMainConversation } from "@earendil-works/pi-roam/v1/web/sessions";
import { type ComposerButtonProps, composerPart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useMemo, useRef, useState } from "react";
import { AnswerView, TraceView } from "./answer-view.tsx";
import { Constellation } from "./constellation.tsx";
import { Atlas, AtlasView, Folder, FolderView, Lesson, LessonView, OPTIONS, TutorTools } from "./contract.ts";
import { OpenExperiment, ReopenDiscussion } from "./desk-experiment.tsx";
import { FolderViewPage, useDestination } from "./destination.tsx";
import { bindingMatches } from "./evidence.ts";
import { Figures } from "./experiment.tsx";
import { vaultNote } from "./export.ts";
import { ExportLesson } from "./export-view.tsx";
import { currentGraph, type Graph, searchGraph } from "./graph.ts";
import css from "./learn.module.css";
import type { LessonState } from "./lesson.ts";
import { Library } from "./library-view.tsx";
import { MapManagement } from "./map-management.tsx";
import type { Memory } from "./memory.ts";
import { MemoryView } from "./memory-view.tsx";
import { learn, words } from "./plugin.ts";
import { Rich } from "./rich.tsx";
import { RouteView } from "./route-view.tsx";
import studio from "./studio.module.css";
import { RoomFrame, StudioRoom } from "./studio-view.tsx";
import { checked, StudyTools, useStudyTools } from "./study-tools.tsx";
import { VaultPanel } from "./vault-view.tsx";

function Cap() {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 24 24"
			width="20"
			height="20"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.7"
			strokeLinejoin="round"
			strokeLinecap="round"
		>
			<path d="M2 9 12 4 22 9 12 14Z M6 11v5q6 5 12 0v-5 M22 9v7" />
		</svg>
	);
}
const READ = ["snapshot"] as const;
const MAKES = ["makes", "info"] as const;
const opened = plugin("ramtin.learn").pageSlot<boolean>("opened", { initial: false });
function Control({ where }: ComposerButtonProps) {
	return where.session && where.conversation ? (
		<Gate session={where.session} conversation={where.conversation} />
	) : null;
}
function Gate({ session, conversation }: { session: SessionId; conversation: string }) {
	const main = useMainConversation(session);
	return main.kind === "ready" && main.main === conversation ? <Learn key={session} workspace={session} /> : null;
}
function Learn({ workspace }: { workspace: SessionId }) {
	const [open, show] = usePageSlot(opened, workspace);
	const selected = useRef("");
	const [journal, setJournal] = useState(false);
	const [selection, select] = useState("");
	const items = useThings(workspace, { kind: Lesson });
	const local = items.kind === "ready" ? items.rows.filter((r) => !r.hidden && r.from === null) : [];
	const id = local.length === 1 ? idOf(Lesson, local[0]) : undefined;
	const hold = useThing(Lesson, workspace, id, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held),
		make = useMakeIn(),
		place = useWorkspace(workspace, MAKES);
	const destination = useDestination(workspace, place.kind === "ready" ? place.held.data.info.parent : undefined);
	const snap = held?.data.snapshot;
	const s: LessonState | undefined = snap ? JSON.parse(snap.json) : undefined;
	const edit = held?.can.control;
	const add = place.kind === "ready" && mayMake(place.held.data.makes, Lesson);
	if (items.kind !== "ready" || (!id && !add)) return null;
	const close = () => {
		show(false);
		select("");
		if (destination.visible) destination.toggle();
	};
	const activate = async (enhanced = false) => {
		if (!id) await action.run((ctx) => make(workspace, Lesson, { name: "Learn session", input: { enhanced } }, ctx));
		else if (edit && snap && !s?.active) await action.run((ctx) => edit.toggle({ revision: snap.revision }, ctx));
	};
	const begin = () => {
		select(selected.current || window.getSelection()?.toString().trim() || "");
		selected.current = "";
		show(true);
		if (!destination.configured && !destination.problem && !destination.visible) destination.toggle();
		else if (!destination.problem && local.length <= 1) void activate();
	};
	return (
		<>
			<IconButton
				aria-label="Learning mode"
				title={id ? "Continue learning · select text to teach me this" : "Learn · select text to teach me this"}
				aria-pressed={open}
				hierarchy="tertiary"
				disabled={!destination.ready || action.pending || (!!id && !held)}
				onPointerDown={() => {
					selected.current = window.getSelection()?.toString().trim() ?? "";
				}}
				onClick={begin}
			>
				<Cap />
			</IconButton>
			{open && (
				<RoomFrame close={close}>
					{local.length > 1 || destination.problem || action.error ? (
						<div className={studio.center} role="alert">
							{destination.problem ?? action.error ?? "Keep one lesson here to use learning mode."}
						</div>
					) : destination.visible ? (
						<div className={studio.center}>
							{destination.panel(
								activate,
								!id,
								destination.configured && s?.active ? destination.toggle : close,
							)}
						</div>
					) : id && s?.active && held ? (
						<Figures.Provider value={s.figures}>
							<StudioRoom
								key={id}
								session={workspace}
								lesson={id}
								selected={selection}
								s={s}
								panel={(draft, openAside, reviewing) => (
									<Coach
										reviewing={reviewing}
										workspace={workspace}
										draft={draft}
										openAside={openAside}
										journal={journal}
										setJournal={setJournal}
										id={id}
										s={s}
										destination={destination}
									/>
								)}
							/>
						</Figures.Provider>
					) : (
						<div className={studio.center}>
							{s && !s.active && !edit
								? "Ask a session editor to resume this paused lesson."
								: "Preparing your lesson…"}
						</div>
					)}
				</RoomFrame>
			)}
		</>
	);
}
function Coach({
	reviewing,
	workspace,
	draft,
	openAside,
	journal,
	setJournal,
	id,
	s,
	destination,
}: {
	workspace: SessionId;
	draft: (text: string) => void;
	openAside: () => void;
	journal: boolean;
	setJournal: (v: boolean) => void;
	id: IdOf<typeof Lesson>;
	s: LessonState;
	reviewing: boolean;
	destination: ReturnType<typeof useDestination>;
}) {
	const hold = useThing(Lesson, workspace, id, READ);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held),
		place = useWorkspace(workspace, MAKES);
	const edit = held?.can.control,
		snap = held?.data.snapshot;
	const study = useStudyTools(workspace, id);
	const q = s.pending;
	const previous = s.history.length > (s.goalStart ?? 0) ? s.history.at(-1) : undefined;
	const lastTrace = s.history.findLast((h) => h.trace)?.trace;
	return (
		<div className={css.bar} data-coach="">
			<div className={css.line}>
				<button
					type="button"
					title="Lesson journal and route"
					aria-expanded={journal}
					onClick={() => setJournal(!journal)}
				>
					<b>Learn</b> ·{" "}
					{s.phase === "probe"
						? "Probing"
						: s.phase === "practice"
							? "Practice"
							: `Teaching ${s.cursor}/${s.plan.length}`}
				</button>
				<span>{s.phase === "teach" ? (q?.topic ?? s.plan[s.cursor] ?? s.goal) : q ? "" : s.goal}</span>
				<button
					type="button"
					onMouseDown={(e) => e.preventDefault()}
					title="Open a separate conversation without advancing"
					onClick={() => openAside()}
				>
					Ask aside
				</button>
				{destination.editable && (
					<button type="button" title={destination.location?.folder ?? "Roam only"} onClick={destination.toggle}>
						Folder
					</button>
				)}
				<ExportLesson workspace={workspace} lesson={s} location={destination.location} />
				{!q && (s.goal || s.history.length > 0 || s.phase === "practice") && (
					<button type="button" onClick={() => draft("Start a new learning goal.")}>
						New goal
					</button>
				)}
				{!q && s.phase === "practice" && (
					<button type="button" onClick={() => draft("Give me the next practice problem.")}>
						Next problem
					</button>
				)}
				{!q && (
					<button
						type="button"
						onClick={() => draft(s.phase === "practice" ? "Resume the lesson." : "Start a practice problem.")}
					>
						{s.phase === "practice" ? "Resume" : "Practice"}
					</button>
				)}
			</div>
			{s.phase === "teach" && !s.plan.length && (
				<section className={css.box}>
					<strong>Starting point</strong>
					<Rich text={s.basis} />
					<button type="button" onClick={() => draft("Build my learning plan from this starting point.")}>
						Request plan
					</button>
				</section>
			)}
			{s.phase === "teach" && s.proposedAt !== undefined && (
				<section className={css.box}>
					<strong>Proposed route · {s.code ? "Code walkthrough" : "Lesson"}</strong>
					<ol start={s.cursor + 1}>
						{s.plan.slice(s.cursor).map((p, i) => (
							<li key={p}>
								{p}
								{s.requires[s.cursor + i]?.length ? ` · after ${s.requires[s.cursor + i].join(", ")}` : ""}
							</li>
						))}
					</ol>
					<button type="button" onClick={() => draft("I agree to this learning plan.")}>
						Agree to plan
					</button>{" "}
					<button type="button" onClick={() => setJournal(!journal)}>
						Review or edit route
					</button>
				</section>
			)}
			{!q && s.phase === "practice" && previous?.kind === "problem" && !previous.dismissed && previous.solution && (
				<section
					className={css.box}
					data-worked-solution=""
					data-learn-entry={previous.openedAt ?? previous.askedAt}
				>
					<strong>{previous.revealed ? "Solution revealed" : "Practice complete"}</strong>
					<Rich text={previous.feedback} />
					{previous.feedback !== previous.solution && <Rich text={previous.solution} />}
				</section>
			)}
			{q ? (
				<div data-learn-entry={q.openedAt ?? q.askedAt}>
					<AnswerView lesson={`${id}:${s.history.length}`} pending={q} draft={draft} />
				</div>
			) : (
				!s.goal &&
				s.phase === "probe" && (
					<div className={css.line}>
						<button
							type="button"
							onClick={() =>
								draft(
									"Code walkthrough: Help me build intuition for this codebase. Start with one end-to-end workflow and ask me to predict the next step.",
								)
							}
						>
							Trace a workflow
						</button>
						<button
							type="button"
							onClick={() =>
								draft(
									"Code walkthrough: Catch me up on recent changes in this repository. Inspect the latest commit and staged changes, group changes by behavior, and help me choose one workflow. Probe my old mental model, ask me to predict the new behavior, trace the decisive diff with revisions, and give me a transfer problem. Read only.",
								)
							}
						>
							Catch up on changes
						</button>
					</div>
				)
			)}
			<VaultPanel
				session={workspace}
				parent={place.kind === "ready" ? (place.held.data.info.parent ?? undefined) : undefined}
				s={s}
				draft={draft}
				reviewing={reviewing}
				extract={study.extract}
			/>
			<StudyTools workspace={workspace} id={id} s={s} draft={draft} synthesize={study.synthesize} />
			{journal && held && <Journal held={held} workspace={workspace} />}
			{lastTrace && (
				<details className={css.map}>
					<summary>Latest code trace · {lastTrace.revision}</summary>
					<TraceView trace={lastTrace} expanded />
				</details>
			)}
			{s.passages?.some((p) => p.queued) && (
				<small>
					{s.passages.filter((p) => p.queued).length} passages queued for extraction
					{s.draft ? " · Review the current draft first." : ""}
				</small>
			)}
			{s.drafts?.length ? <small>{s.drafts.length} more drafts waiting</small> : null}
			{place.kind === "ready" && place.held.data.info.parent && (
				<MapControl
					key={place.held.data.info.parent}
					extract={study.extract}
					blocked={!!q || s.proposedAt !== undefined}
					parent={place.held.data.info.parent}
					draft={s.draft}
					insert={draft}
					clear={
						edit && snap
							? async () => {
									await action.run((ctx) => edit.clearDraft({ revision: snap.revision }, ctx));
								}
							: undefined
					}
				/>
			)}
			{edit && snap && (
				<div className={css.line}>
					<small>Specialist tutors · {s.enhanced ? "On" : "Off"}</small>
					<small>
						{s.enhanced
							? "Extra model calls enabled for this session."
							: "Extra model calls for phase advice and map drafts if enabled."}
					</small>
					<button
						type="button"
						disabled={action.pending}
						onClick={() =>
							void action.run((ctx) => edit.enhance({ revision: snap.revision, enabled: !s.enhanced }, ctx))
						}
					>
						{s.enhanced ? "Disable specialists" : "Enable specialists"}
					</button>
				</div>
			)}
			{s.mapError && <output>{s.mapError}</output>}
			{action.error && <small role="alert">{action.error}</small>}
		</div>
	);
}
function MapControl({
	parent,
	extract,
	blocked,
	insert,
	draft,
	clear,
}: {
	parent: WorkspaceId;
	extract: ReturnType<typeof useStudyTools>["extract"];
	blocked: boolean;
	insert: (text: string) => void;
	draft: LessonState["draft"];
	clear?: (() => Promise<void>) | undefined;
}) {
	const space = useWorkspace(parent, MAKES);
	const info = space.kind === "ready" ? space.held.data.info : undefined;
	if (space.kind !== "ready") return null;
	if (info?.kind !== "pi.coding.project")
		return draft && clear ? (
			<button type="button" onClick={() => void clear()}>
				Discard local draft (no project)
			</button>
		) : null;
	return (
		<ProjectMap
			extract={extract}
			blocked={blocked}
			parent={parent}
			name={info.name}
			insert={insert}
			draft={draft}
			clear={clear}
			canMake={mayMake(space.held.data.makes, Atlas)}
		/>
	);
}
function ProjectMap({
	parent,
	extract,
	blocked,
	insert,
	name,
	draft,
	clear,
	canMake,
}: {
	parent: WorkspaceId;
	extract: ReturnType<typeof useStudyTools>["extract"];
	blocked: boolean;
	insert: (text: string) => void;
	name: string;
	draft: LessonState["draft"];
	clear?: (() => Promise<void>) | undefined;
	canMake: boolean;
}) {
	const things = useThings(parent, { kind: Atlas }),
		make = useMakeIn();
	const [explore, openMap] = useState(false);
	const maps = things.kind === "ready" ? things.rows.filter((r) => r.from === null && !r.hidden) : [];
	const id = maps.length === 1 ? idOf(Atlas, maps[0]) : undefined;
	const hold = useThing(Atlas, parent, id, ["snapshot", "progress"] as const);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const publish = held?.can.write;
	const coach = held?.can.coach;
	const memory: Memory | null = held ? JSON.parse(held.data.progress.json) : null;
	if (things.kind !== "ready") return null;
	const graph: Graph | undefined = held ? JSON.parse(held.data.snapshot.json) : undefined;
	const stale = draft && held && id && !bindingMatches(draft, parent, id, held.data.snapshot.revision);
	const statement = (key: string) =>
		draft?.claims.find((c) => c.key === key)?.statement ?? graph?.nodes.find((n) => n.id === key)?.statement ?? key;
	return (
		<details className={css.map}>
			<summary>
				{draft ? `Review map draft · ${draft.claims.length}` : "Project map"} · {name}
			</summary>
			{maps.length > 1 ? (
				<p>Keep one map in this project to enable shared lookup.</p>
			) : id ? (
				<button type="button" onClick={() => openMap(!explore)}>
					Explore map
				</button>
			) : canMake ? (
				<button
					type="button"
					disabled={action.pending}
					onClick={() => void action.run((ctx) => make(parent, Atlas, { name: "Learn map", input: {} }, ctx))}
				>
					Create shared project map
				</button>
			) : (
				<small>Ask a project editor to add a Learn map.</small>
			)}
			{explore && held && <Explorer held={held} />}
			{graph && held && id && (
				<Library
					key={id}
					graph={graph}
					revision={held.data.snapshot.revision}
					onExtract={publish ? extract : undefined}
					onPractice={blocked ? undefined : insert}
					onPublish={
						publish
							? async (batch, revision) => {
									checked(
										await action.run((ctx) =>
											publish.publish({ ...batch, binding: { project: parent, map: id, revision } }, ctx),
										),
									);
								}
							: undefined
					}
					onRemove={
						publish
							? async (source, revision) => {
									checked(await action.run((ctx) => publish.removeSource({ revision, source }, ctx)));
								}
							: undefined
					}
				/>
			)}
			{coach && (
				<details>
					<summary>Practice memory · {memory ? "On" : "Off"}</summary>
					<p>
						Opt in across this project. Store concept labels, attempts, confidence, hints and revision metadata,
						not answer text. Your sessions’ agents can retrieve this context and discuss it in shared chats.
						Turning off erases your log.
					</p>
					<button
						type="button"
						disabled={action.pending}
						onClick={() => void action.run((ctx) => coach.track({ enabled: !memory }, ctx))}
					>
						{memory ? "Turn off and erase my log" : "Remember my practice"}
					</button>
				</details>
			)}
			{memory && <MemoryView memory={memory} draft={insert} />}
			{draft && (
				<>
					<p>
						Only these statements, links and sources will be shared with readers of the project map. Check for
						sensitive details.
					</p>
					{draft.claims.map((c) => (
						<p key={c.key}>
							{c.statement} · <small>{c.source}</small>
							{graph?.nodes.find((n) => n.id === c.key) && (
								<b> · Alias of {graph.nodes.find((n) => n.id === c.key)?.statement}</b>
							)}
						</p>
					))}
					{draft.chains.map((c) => (
						<p key={c.premises.join(",") + c.conclusion}>
							{c.premises.map(statement).join(" + ")} → {statement(c.conclusion)} <small>{c.source}</small>
						</p>
					))}
					{stale && <p role="alert">Map or project changed. Discard this draft and request extraction again.</p>}
					{publish && clear && !stale && (
						<button
							type="button"
							disabled={action.pending}
							onClick={async () => {
								const res = await action.run((ctx) => publish.publish(draft, ctx));
								if (res.kind === "done") await clear();
							}}
						>
							Publish to {name}
						</button>
					)}
					{clear && (
						<button type="button" disabled={action.pending} onClick={() => void clear()}>
							Discard draft
						</button>
					)}
				</>
			)}
			{action.error && <small role="alert">{action.error}</small>}
		</details>
	);
}
function Journal({ held, workspace }: Pick<ThingViewProps<typeof Lesson, ["snapshot"]>, "held" | "workspace">) {
	const s: LessonState = JSON.parse(held.data.snapshot.json);
	const action = useAction(held),
		make = useMakeIn();
	const edit = held.can.control;
	const [savedAt, setSaved] = useState<string>();
	const saved = savedAt === held.data.snapshot.json;
	const place = useWorkspace(workspace, MAKES);
	const createNote = async () => {
		const snapshot = held.data.snapshot.json;
		const result = await action.run((ctx) => make(workspace, DocumentKind, vaultNote(s), ctx));
		if (result.kind === "done") setSaved(snapshot);
	};
	return (
		<article className={css.page}>
			<small>LEARN / {s.active ? s.phase.toUpperCase() : "PAUSED"}</small>
			<h2>{s.goal || "Find your starting point"}</h2>
			<Rich
				text={
					s.basis ||
					"Describe what you want to be able to explain or do. The lesson starts with a question, not a lecture."
				}
			/>
			{s.plan.length > 0 && (
				<RouteView
					plan={s.plan}
					requires={s.requires}
					cursor={s.cursor}
					onRevise={
						edit && s.active && s.phase === "teach" && !s.pending
							? async (plan, requires) => {
									const result = await action.run((ctx) =>
										edit.revise({ revision: held.data.snapshot.revision, plan, requires }, ctx),
									);
									if (result.kind !== "done")
										throw new Error(result.kind === "failed" ? result.error : "Another save is in progress.");
								}
							: undefined
					}
				/>
			)}
			{place.kind === "ready" && mayMake(place.held.data.makes, DocumentKind) && (
				<>
					<small>
						Full journal snapshot: may include your answers, feedback and code. Visible to session readers. For a
						short takeaway, use Learn from Vault → Save to Vault when available.
					</small>
					<button type="button" disabled={action.pending || saved} onClick={() => void createNote()}>
						{saved ? "Session note saved" : "Save a session note for Vault"}
					</button>
				</>
			)}
			{action.error && <small role="alert">{action.error}</small>}
			{s.pending && (
				<section data-learn-entry={s.pending.openedAt ?? s.pending.askedAt}>
					<b>Open question</b>
					<Rich field="Question" text={s.pending.question} />
				</section>
			)}
			{s.asides?.length ? (
				<details className={css.box}>
					<summary>Side questions · {s.asides.length}</summary>
					{s.asides.map((a) => (
						<section key={a.entry ?? a.at + a.question}>
							<strong>{a.question}</strong>
							<Rich text={a.answer} />
							<ReopenDiscussion at={a.at} />
						</section>
					))}
				</details>
			) : null}
			{s.passages?.length ? (
				<details className={css.box}>
					<summary>Lesson passages · {s.passages.length}</summary>
					{s.passages.map((p) => (
						<section key={p.entry} data-learn-entry={p.entry}>
							<small>
								{p.topic} · #{p.entry}
							</small>
							<Rich field="Passage" text={p.text} />
							{p.error && <small>{p.error}</small>}
						</section>
					))}
				</details>
			) : null}
			<h3>Attempts · {s.history.length}</h3>
			{s.history.map((h) => (
				<details className={css.box} key={h.askedAt} data-learn-entry={h.openedAt ?? h.askedAt}>
					<summary>
						{h.dismissed ? "Skipped" : (h.verdict ?? "Probe")} · {h.question}
					</summary>
					<p>{h.source}</p>
					{h.teaching && <Rich field="Teaching" text={h.teaching} />}
					<OpenExperiment check={h} />
					<Rich field="Answer" text={h.answer} />
					{h.confidence && <small>{h.confidence} confidence</small>}
					<Rich text={h.feedback} />
					{h.completionBasis && <Rich text={h.completionBasis} />}
					{!h.dismissed && h.correct && <p>Answer · {h.options?.[h.correct - 1]}</p>}
					{!h.dismissed && h.solution && (
						<details>
							<summary>Worked solution</summary>
							<Rich text={h.solution} />
						</details>
					)}
					{h.hints?.map((hint, i) => (
						<section key={hint}>
							Hint {i + 1}
							<Rich text={hint} />
						</section>
					))}
					{h.attempts?.map((a) => (
						<p key={a.feedback}>Attempt · {a.answer}</p>
					))}
					{h.trace && <TraceView trace={h.trace} />}
				</details>
			))}
		</article>
	);
}
function Explorer({ held }: Pick<ThingViewProps<typeof Atlas, ["snapshot"]>, "held">) {
	const full: Graph = useMemo(() => JSON.parse(held.data.snapshot.json), [held.data.snapshot.json]);
	const action = useAction(held),
		edit = held.can.write;
	const g = useMemo(() => currentGraph(full), [full]);
	const [query, setQuery] = useState(""),
		[selection, pick] = useState("");
	const nodes = searchGraph(g, query);
	const target = g.nodes.find((n) => n.id === selection) ?? nodes[0];
	const node = (id: string) => (
		<button type="button" key={id} aria-pressed={id === target?.id} onClick={() => pick(id)}>
			{g.nodes.find((n) => n.id === id)?.statement}
		</button>
	);
	return (
		<article className={css.page}>
			<small>LEARN / REASONING MAP</small>
			<h2>
				{g.nodes.length} propositions · {g.chains.length} arguments
			</h2>
			<MapManagement
				graph={full}
				onReverify={
					edit
						? async (id, source) => {
								const r = await action.run((ctx) =>
									edit.reverify({ revision: held.data.snapshot.revision, id, source }, ctx),
								);
								if (r.kind !== "done") throw new Error(r.kind === "failed" ? r.error : "Save pending");
							}
						: undefined
				}
				onRetire={
					edit
						? async (id, reason, replacement) => {
								const result = await action.run((ctx) =>
									edit.retire({ revision: held.data.snapshot.revision, id, reason, replacement }, ctx),
								);
								if (result.kind !== "done")
									throw new Error(result.kind === "failed" ? result.error : "Save pending");
							}
						: undefined
				}
			/>
			{!g.nodes.length ? (
				<p>
					Ask Learn to save the reasoning from a lesson to this project map. Only publish what the project may see.
				</p>
			) : (
				<>
					<input
						aria-label="Find a proposition"
						placeholder="Find a proposition…"
						value={query}
						onChange={(e) => {
							setQuery(e.target.value);
							pick("");
						}}
					/>
					{target && <Constellation graph={g} selected={target.id} onSelect={pick} />}
					<div className={css.list}>{nodes.slice(0, 100).map((n) => node(n.id))}</div>
					{target && (
						<>
							<h3>{target.statement}</h3>
							<small>{target.sources.join(" · ")}</small>
							{g.chains
								.filter((c) => c.conclusion === target.id || c.premises.includes(target.id))
								.map((c) => (
									<div key={`${c.premises.join(",")}:${c.conclusion}`} className={css.box}>
										<small>{c.premises.length > 1 ? "ALL PREMISES TOGETHER" : "PREMISE"}</small>
										{c.premises.map(node)}
										<small>↓ IMPLY</small>
										{node(c.conclusion)}
										<small>{c.sources.join(" · ")}</small>
									</div>
								))}
						</>
					)}
				</>
			)}
		</article>
	);
}
export default defineFacet((_host, self) => {
	self.contribute(Translations, words.translations);
	switchesPage(self, TutorTools, {
		makeRow: CheckRow,
		icon: DescriptionIcon,
		title: words.message("tools"),
		note: words.message("toolsNote"),
		hiddenLine: words.message("hidden"),
		switches: OPTIONS,
		labels: { history: { label: words.message("history") }, figure: { label: words.message("figure") } },
	});
	composerPart(self, { slot: "controls", part: learn.id("cap"), component: Control });

	thingPage(self, Folder, {
		configuration: true,
		title: words.message("folder"),
		icon: Cap,
		views: [
			{
				id: FolderView,
				title: words.message("view"),
				area: "main",
				component: FolderViewPage,
				read: ["destination"],
			},
		],
	});
	thingPage(self, Lesson, {
		title: words.message("lesson"),
		icon: Cap,
		views: [{ id: LessonView, title: words.message("view"), area: "main", component: Journal, read: ["snapshot"] }],
	});
	thingPage(self, Atlas, {
		title: words.message("atlas"),
		icon: Cap,
		views: [{ id: AtlasView, title: words.message("view"), area: "main", component: Explorer, read: ["snapshot"] }],
	});
});
