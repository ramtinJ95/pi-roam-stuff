import type { SessionId, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	type Held,
	inEffectOf,
	useAction,
	useHeld,
	useMe,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LessonState } from "./lesson.ts";
import type { useStudyTools } from "./study-tools.tsx";
import css from "./vault.module.css";
import { VaultMap } from "./vault-map.tsx";
import { VaultPublish } from "./vault-publish.tsx";
import {
	type Intent,
	maxExcerpt,
	maxSources,
	related,
	type Selection,
	sameNote,
	searchTerms,
	vaultDraft,
} from "./vault-study.ts";
import { type NoteDetail, type SearchHit, VaultApi, VaultKind } from "./vendor/vault/contract.ts";

type VaultHeld = Held<typeof VaultApi, readonly ["revision"]>;
type Props = {
	session: SessionId;
	parent?: WorkspaceId;
	s: LessonState;
	draft: (text: string) => void;
	reviewing: boolean;
	extract: ReturnType<typeof useStudyTools>["extract"];
};

// No Vault server import or global bridge: bind only the installed person's API,
// and only while a reader has explicitly opened this optional panel.
export function VaultPanel(props: Props) {
	const settings = useThings(props.session, { kind: VaultKind });
	const row = settings.kind === "ready" ? inEffectOf(settings.rows, VaultKind.name) : undefined;
	const me = useMe();
	const [started, start] = useState(false);
	if (!row || me?.kind !== "person") return null;
	return (
		<details
			className={css.panel}
			onToggle={(e) => {
				if (e.currentTarget.open) start(true);
			}}
		>
			<summary>Learn from Vault</summary>
			{started && <Connect {...props} key={[props.session, props.parent, me.person, row.thing].join("/")} />}
		</details>
	);
}
function Connect(props: Props) {
	// Only Documents, not the contents of other plugins' things.
	const connection = useHeld(VaultApi, { contentKinds: "" }, ["revision"] as const);
	const place = useWorkspace(props.parent, ["info"] as const);
	if (connection.kind === "loading" || (props.parent && place.kind === "loading"))
		return <small>Connecting to Vault…</small>;
	if (connection.kind !== "ready")
		return <small role="alert">Vault is unavailable. You can still study from an excerpt or a file.</small>;
	const info = place.kind === "ready" ? place.held.data.info : undefined;
	const project =
		info?.present && info.kind === "pi.coding.project" && info.workspace === props.parent
			? info.workspace
			: undefined;
	return (
		<Reader
			key={JSON.stringify([project, props.session, props.s.epoch])}
			{...props}
			api={connection.held}
			project={project}
		/>
	);
}
type ReaderProps = Props & { api: VaultHeld; project?: WorkspaceId };
function Reader({ session, project, api, s, draft, reviewing, extract }: ReaderProps) {
	const [chosen, setChosen] = useState<Selection[]>([]);
	const notes = useMemo(() => chosen.map((source) => source.note), [chosen]);
	const excerpts = useMemo(() => new Map(chosen.map((source) => [source.note.id, source.excerpt])), [chosen]);
	const [preview, show] = useState<NoteDetail>();
	const [problem, setProblem] = useState("");
	const [intent, aim] = useState<Intent>("teach");
	const [busy, working] = useState(false);
	const { run } = useAction(api);
	const box = useRef<HTMLDivElement>(null);
	const revision = api.data.revision;
	const reason = reviewing
		? "Finish or cancel the open draft first."
		: s.pending || s.proposedAt !== undefined
			? "Finish the current check or plan before sending learning material."
			: "";
	// A slow Vault refresh must not replace a review opened while waiting,
	// or deliver a draft into a different lesson or unmounted session.
	const active = useRef(false);
	useLayoutEffect(() => {
		active.current = !reason;
		return () => {
			active.current = false;
		};
	}, [reason]);
	const total = chosen.reduce((n, x) => n + x.excerpt.length, 0);
	const issue = !chosen.length
		? ""
		: chosen.some((x) => !x.excerpt.trim())
			? "Remove an empty excerpt or enter text."
			: total > maxExcerpt
				? "Shorten the excerpts to 12,000 characters in total."
				: intent === "connect" && chosen.length < 2
					? "Select two or more notes to compare."
					: "";
	async function open(id: string) {
		if (busy) return;
		working(true);
		setProblem("");
		show(undefined);
		const result = await run(async (ctx) => {
			await api.plain.overview({ space: session, includeConnected: false, refresh: true }, ctx);
			return api.plain.getNote({ id }, ctx);
		});
		working(false);
		if (result.kind !== "done" || result.value.id !== id) {
			setProblem("This note is no longer available. Try refreshing Vault.");
			return;
		}
		show(result.value);
		requestAnimationFrame(() => box.current?.scrollIntoView({ block: "nearest" }));
	}
	function select(note: NoteDetail, excerpt: string) {
		setProblem("");
		setChosen((old) => [...old.filter((x) => x.note.id !== note.id), { note, excerpt }]);
		show(undefined);
	}
	async function prepare() {
		if (busy || reason || issue || !chosen.length) return;
		working(true);
		setProblem("");
		const verified = await run(async (ctx) => {
			await api.plain.overview({ space: session, includeConnected: false, refresh: true }, ctx);
			for (const { note } of chosen) {
				const current = await api.plain.getNote({ id: note.id }, ctx);
				if (!sameNote(note, current)) return false;
			}
			return true;
		});
		working(false);
		if (verified.kind !== "done" || !verified.value) {
			setProblem("A source changed or became unavailable. Reopen it and replace or remove the excerpt.");
			return;
		}
		if (!active.current) {
			setProblem("The lesson changed. Check the current draft or question first.");
			return;
		}
		draft(vaultDraft(intent, chosen));
	}
	return (
		<div className={css.body}>
			<small>Find documents written by you or your Work agents. Selecting notes doesn’t send them to a model.</small>
			<details>
				<summary>How to collect notes in Work</summary>
				<small>Select text in Work, open Learn and choose Save for later. Or ask your agent:</small>
				<blockquote>
					Save a Roam document in this session tagged #study-later. Summarize the key idea, explain one design
					choice and include a question for me. Link any related notes. Leave out secrets and private details.
				</blockquote>
			</details>
			<fieldset disabled={busy} className={css.group}>
				<Search api={api} session={session} project={project} revision={revision} open={open} />
				<div ref={box}>
					{preview && (
						<Preview
							key={preview.id}
							note={preview}
							open={open}
							choose={select}
							close={() => show(undefined)}
							replacing={chosen.some((x) => x.note.id === preview.id)}
							full={chosen.length >= maxSources}
						/>
					)}
				</div>
				{chosen.length > 0 && (
					<section aria-label="Study selection" className={css.selection}>
						<div className={css.line}>
							<strong>
								Study selection · {chosen.length}/{maxSources}
							</strong>
							<button
								type="button"
								onClick={() => {
									setChosen([]);
									setProblem("");
								}}
							>
								Clear selection
							</button>
						</div>
						{chosen.map(({ note, excerpt }, index) => (
							<div key={note.id} className={css.item}>
								<div className={css.line}>
									<button type="button" onClick={() => open(note.id)}>
										{index + 1}. {note.title}
									</button>
									<button
										type="button"
										aria-label={`Remove ${note.title}`}
										onClick={() => {
											setChosen((old) => old.filter((x) => x.note.id !== note.id));
											setProblem("");
										}}
									>
										Remove
									</button>
								</div>
								<small>
									{note.spaceName} · {note.path}
								</small>
								<textarea
									rows={4}
									maxLength={maxExcerpt}
									aria-label={`Excerpt from ${note.title}`}
									value={excerpt}
									onChange={(e) => {
										const text = e.target.value;
										setChosen((old) => old.map((x) => (x.note.id === note.id ? { ...x, excerpt: text } : x)));
									}}
								/>
							</div>
						))}
						<label>
							What should the tutor do?
							<select value={intent} onChange={(e) => aim(e.target.value as Intent)}>
								<option value="teach">Teach me</option>
								<option value="test">Test me</option>
								<option value="plan">Find gaps and build a plan</option>
								<option value="connect">Connect these ideas</option>
							</select>
						</label>
						<small>
							{total.toLocaleString()} / 12,000 characters. Sending shares the titles, paths and edited excerpts
							with the session and model, even if the originals are private. It does not keep them in sync.
						</small>
						{issue || reason ? <output>{issue || reason}</output> : null}
						<button type="button" disabled={!!issue || !!reason} className={css.primary} onClick={prepare}>
							Review lesson draft
						</button>
					</section>
				)}
			</fieldset>
			{busy && <output>Checking Vault…</output>}
			{problem && <p role="alert">{problem}</p>}
			{project && (
				<VaultMap
					api={api}
					session={session}
					project={project}
					notes={notes}
					excerpts={excerpts}
					extract={extract}
					onOpen={open}
				/>
			)}
			<VaultPublish api={api} session={session} project={project} notes={notes} s={s} />
		</div>
	);
}

function Search({
	api,
	session,
	project,
	revision,
	open,
}: {
	api: VaultHeld;
	session: SessionId;
	project?: WorkspaceId;
	revision: number;
	open: (id: string) => void;
}) {
	const [scope, setScope] = useState<string>(project ?? session);
	const [input, type] = useState("");
	const [query, submit] = useState("");
	const [retry, refresh] = useState(0);
	const [page, setPage] = useState<{
		revision: number;
		scope: string;
		query: string;
		retry: number;
		rows: SearchHit[];
	}>();
	const results =
		page?.revision === revision && page.scope === scope && page.query === query && page.retry === retry
			? page.rows
			: undefined;
	const [error, warn] = useState(false);
	const { overlap } = useAction(api);
	useEffect(() => {
		let current = true;
		setPage(undefined);
		warn(false);
		const filter = { ...(scope === "all" ? {} : { space: scope }), includeConnected: false };
		void overlap(async (ctx) => {
			if (query) return (await api.plain.search({ ...filter, ...searchTerms(query), limit: 40 }, ctx)).hits;
			const listed = await api.plain.overview(filter, ctx);
			return [...listed.notes]
				.sort((a, b) => b.updatedAt - a.updatedAt)
				.slice(0, 20)
				.map((note) => ({ note, score: 0, excerpt: note.description }));
		}).then((result) => {
			if (!current) return;
			if (result.kind === "done") setPage({ revision, scope, query, retry, rows: result.value });
			else warn(true);
		});
		return () => {
			current = false;
		};
	}, [api, scope, query, revision, retry, overlap]);
	return (
		<>
			<label>
				Search in
				<select
					aria-label="Search in"
					value={scope}
					onChange={(e) => {
						setScope(e.target.value);
						submit("");
						type("");
					}}
				>
					{project && <option value={project}>Project and sessions</option>}
					<option value={session}>This session and subspaces</option>
					<option value="all">All readable spaces</option>
				</select>
			</label>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					submit(input.trim());
					refresh((n) => n + 1);
				}}
				className={css.line}
			>
				<input
					type="search"
					aria-label="Search Vault"
					value={input}
					placeholder="Find notes or #tag"
					maxLength={300}
					onChange={(e) => type(e.target.value)}
				/>
				<button type="submit">Search</button>
				<button
					type="button"
					onClick={() => {
						type("#study-later");
						submit("#study-later");
						refresh((n) => n + 1);
					}}
				>
					Study later
				</button>
				{query && (
					<button
						type="button"
						onClick={() => {
							type("");
							submit("");
						}}
					>
						Recent
					</button>
				)}
			</form>
			{error ? (
				<small role="alert">Cannot search Vault. Check access or try again.</small>
			) : !results ? (
				<output>Searching…</output>
			) : !results.length ? (
				<small>No notes found here.</small>
			) : (
				<>
					<small>
						{query ? "Matches" : "Recent notes"} · {results.length}
					</small>
					<div className={css.results}>
						{results.map(({ note, excerpt }) => (
							<button type="button" key={note.id} onClick={() => open(note.id)}>
								<strong>{note.title}</strong>
								<small>
									{note.spaceName} · {note.path}
								</small>
								{excerpt && <span>{excerpt.slice(0, 140)}</span>}
							</button>
						))}
					</div>
				</>
			)}
		</>
	);
}

function Preview({
	note,
	open,
	choose,
	close,
	replacing,
	full,
}: {
	note: NoteDetail;
	open: (id: string) => void;
	choose: (note: NoteDetail, text: string) => void;
	close: () => void;
	replacing: boolean;
	full: boolean;
}) {
	const [selection, pick] = useState("");
	const text = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		const el = text.current;
		if (!el) return;
		const read = () => pick(el.value.slice(el.selectionStart, el.selectionEnd));
		el.addEventListener("select", read);
		return () => el.removeEventListener("select", read);
	}, []);
	const links = related(note);
	const excerpt = selection || note.content;
	const reason =
		full && !replacing
			? "Remove a note to add another."
			: !excerpt.trim()
				? "No readable text."
				: excerpt.length > maxExcerpt
					? "Highlight a passage of up to 12,000 characters."
					: "";
	return (
		<section className={css.preview} aria-label="Vault note preview">
			<div className={css.line}>
				<strong>{note.title}</strong>
				<button type="button" onClick={close}>
					Close preview
				</button>
			</div>
			<small>
				{note.spaceName} · {note.path}
			</small>
			<textarea
				ref={text}
				readOnly
				aria-label="Vault note text"
				rows={8}
				value={note.content}
				onSelect={(e) => {
					const el = e.currentTarget;
					pick(el.value.slice(el.selectionStart, el.selectionEnd));
				}}
			/>
			<small>
				{reason ||
					(selection
						? `Highlighted text · ${selection.length} characters`
						: "Highlight an excerpt above, or use the entire note.")}
			</small>
			<button type="button" className={css.primary} disabled={!!reason} onClick={() => choose(note, excerpt)}>
				{replacing ? "Replace excerpt" : selection ? "Add highlighted text" : "Add to study selection"}
			</button>
			{links.length > 0 && (
				<details>
					<summary>Linked notes · {links.length}</summary>
					<small>These may be in other readable spaces.</small>
					{links.map(([id, item]) => (
						<button type="button" key={id} onClick={() => open(id)}>
							{item.kind} · {item.title}
						</button>
					))}
				</details>
			)}
		</section>
	);
}
