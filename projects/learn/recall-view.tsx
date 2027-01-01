import { type IdOf, idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useMemo, useState } from "react";
import { Lesson } from "./contract.ts";
import css from "./recall.module.css";
import {
	emptyRecall,
	maxEntries,
	maxSources,
	parseRecall,
	type RecallBundle,
	type RecallEntry,
	type RecallSource,
	recallEntries,
	revokeRecall,
	searchRecall,
} from "./recall.ts";

const INFO = ["info"] as const;
const PROJECT = ["info", "children"] as const;
const REFERENCES = ["references"] as const;
const JOURNAL = ["snapshot"] as const;

type Props = { workspace: SessionId; id: IdOf<typeof Lesson> };

export function RecallView(props: Props) {
	const [open, setOpen] = useState(false);
	return (
		<details className={css.history} onToggle={(event) => setOpen(event.currentTarget.open)}>
			<summary>Lesson history</summary>
			{open && <Manager key={props.id} {...props} />}
		</details>
	);
}

function Manager({ workspace, id }: Props) {
	const place = useWorkspace(workspace, INFO);
	const parent = place.kind === "ready" ? place.held.data.info.parent : undefined;
	const above = useWorkspace(parent ?? undefined, PROJECT);
	const info = above.kind === "ready" ? above.held.data.info : undefined;
	const project =
		info?.present && info.kind === "pi.coding.project" && info.workspace === parent ? info.workspace : undefined;
	const hold = useThing(Lesson, workspace, id, REFERENCES);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const copy = held?.data.references;
	const bundle = useMemo(() => {
		if (!copy) return;
		try {
			return parseRecall(copy.json);
		} catch {
			return;
		}
	}, [copy]);
	const write = held?.can.write;
	if (!copy || !write)
		return <small>{hold.kind === "loading" ? "Loading…" : "You need permission to share history here."}</small>;

	const save = (next: RecallBundle) =>
		action.run((ctx) => {
			const json = JSON.stringify(next);
			parseRecall(json);
			return write.shareHistory({ revision: copy.revision, json }, ctx);
		});
	if (place.kind === "loading" || (parent && above.kind === "loading")) return <small>Loading project…</small>;
	const blocked = !bundle || (bundle.sources.length > 0 && bundle.project !== project);
	const sessions =
		project && above.kind === "ready"
			? above.held.data.children.rows.filter(
					(row) =>
						row.kind === SessionWorkspace.name && row.presence.kind === "present" && row.workspace !== workspace,
				)
			: [];

	return (
		<div className={css.panel}>
			<small>
				Only excerpts you choose become searchable by this tutor when you send a message. Results go to its model
				and may appear in shared chat. Revoking stops future searches, not copies already in chat.
			</small>
			{action.error && <div role="alert">{action.error}</div>}
			{(blocked || bundle.sources.length > 0) && (
				<button type="button" disabled={action.pending} onClick={() => void save(emptyRecall())}>
					Revoke all
				</button>
			)}
			{blocked ? (
				<small>Saved references unavailable in this project. Revoke them to start over.</small>
			) : (
				<>
					{bundle.sources.length ? (
						<Shared
							bundle={bundle}
							busy={action.pending}
							revoke={(lesson) => void save(revokeRecall(bundle, lesson))}
						/>
					) : (
						<small>No lessons shared. Choosing a session only opens a preview.</small>
					)}
					{!project ? (
						<small>Choose prior lessons inside a project.</small>
					) : bundle.sources.length >= maxSources ? (
						<small>Revoke a lesson to add another.</small>
					) : sessions.length ? (
						<Chooser
							key={`${project}:${copy.revision}`}
							sessions={sessions}
							bundle={bundle}
							busy={action.pending}
							add={(source) => void save({ project, sources: [...bundle.sources, source] })}
						/>
					) : (
						<small>No other readable sessions here.</small>
					)}
				</>
			)}
		</div>
	);
}

function Shared({ bundle, busy, revoke }: { bundle: RecallBundle; busy: boolean; revoke: (lesson: string) => void }) {
	const [query, setQuery] = useState("");
	const hits = searchRecall(bundle, query);
	return (
		<>
			{bundle.sources.map((source, index) => (
				<div key={source.lesson} className={css.row}>
					<details>
						<summary>
							{index + 1}. {source.title} · {source.entries.length} shared
						</summary>
						<div className={css.list}>
							{source.entries.map((e) => (
								<div key={e.kind + e.item}>
									<Excerpt entry={e} />
								</div>
							))}
						</div>
					</details>
					<button type="button" disabled={busy} onClick={() => revoke(source.lesson)}>
						Revoke
					</button>
				</div>
			))}
			<input
				className={css.field}
				aria-label="Search shared history"
				type="search"
				maxLength={240}
				placeholder="Search shared history"
				value={query}
				onChange={(event) => setQuery(event.target.value)}
			/>
			{query.trim() &&
				(hits.length ? (
					<div className={css.list}>
						{hits.map((hit) => (
							<div key={hit.sourceNumber + hit.kind + hit.item}>
								<strong>
									{hit.sourceNumber}. {hit.source}
								</strong>{" "}
								· <Excerpt entry={hit} />
							</div>
						))}
					</div>
				) : (
					<small>No matches.</small>
				))}
		</>
	);
}

type Share = { busy: boolean; add: (source: RecallSource) => void };
type Session = { workspace: WorkspaceId; name: string };

function Chooser({ sessions, bundle, ...share }: { sessions: Session[]; bundle: RecallBundle } & Share) {
	const [selected, setSelected] = useState("");
	const session = sessions.find((s) => s.workspace === selected);
	return (
		<>
			<label>
				Prior session
				<select
					className={css.field}
					value={session?.workspace ?? ""}
					disabled={share.busy}
					onChange={(event) => setSelected(event.target.value)}
				>
					<option value="">Choose a session…</option>
					{sessions.map((s) => (
						<option key={s.workspace} value={s.workspace}>
							{s.name || "Untitled"} · {s.workspace.slice(-6)}
						</option>
					))}
				</select>
			</label>
			{session && <Prior key={session.workspace} session={session} bundle={bundle} {...share} />}
		</>
	);
}

function Prior({ session, bundle, ...share }: { session: Session; bundle: RecallBundle } & Share) {
	// Hold only the selected session's local lesson. No agents, global index or conversation reads.
	const items = useThings(session.workspace, { kind: Lesson, from: "here" });
	const rows = items.kind === "ready" ? items.rows.filter((row) => !row.hidden && row.from === null) : [];
	const id = rows.length === 1 ? idOf(Lesson, rows[0]) : undefined;
	const already = bundle.sources.some((source) => source.lesson === id);
	const hold = useThing(Lesson, session.workspace, already ? undefined : id, JOURNAL);
	const snapshot = hold.kind === "ready" ? hold.held.data.snapshot : undefined;
	const entries = useMemo(() => snapshot && recallEntries(JSON.parse(snapshot.json)), [snapshot]);
	if (already) return <small>Already shared. Revoke this copy to make a new selection.</small>;
	if (items.kind === "loading" || (id && hold.kind === "loading")) return <small>Loading preview…</small>;
	if (!id || !snapshot || !entries) return <small>No single readable Learn lesson here.</small>;
	if (!entries.length) return <small>No completed answers or discussions yet.</small>;
	return (
		<Preview
			key={`${id}:${snapshot.revision}:${entries.length}:${session.name}`}
			lesson={id}
			title={session.name || "Untitled"}
			entries={entries}
			{...share}
		/>
	);
}

function Excerpt({ entry }: { entry: RecallEntry }) {
	return (
		<span className={css.excerpt}>
			<b>
				{entry.kind} #{entry.item}
			</b>{" "}
			· {entry.question}
			<span>{entry.answer}</span>
		</span>
	);
}

function Preview({ lesson, title, entries, add, busy }: RecallSource & Share) {
	const [chosen, setChosen] = useState(new Set<string>());
	const [query, setQuery] = useState("");
	const [count, setCount] = useState(20);
	const filtered = entries.filter((e) =>
		`${e.question} ${e.answer}`.toLowerCase().includes(query.trim().toLowerCase()),
	);
	const selected = entries.filter((e) => chosen.has(e.kind + e.item));
	// A filter must never hide what the learner is about to share.
	const visible = filtered.slice(0, count);
	const pinned = selected.filter((e) => !visible.includes(e));
	return (
		<>
			<small>
				Share a fixed copy of the name <strong>{title}</strong> and checked pairs only. It stays here even if access
				to the original changes. Lessons can include other people’s words. Only share with permission.
			</small>
			{entries.length > 5 && (
				<input
					className={css.field}
					type="search"
					placeholder="Find an excerpt"
					aria-label="Find an excerpt"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
				/>
			)}
			<div className={css.list}>
				{pinned.length > 0 && <small>Checked excerpts outside this filter stay visible.</small>}
				{!filtered.length && !pinned.length && <small>No matching excerpts.</small>}
				{[...pinned, ...visible].map((e) => {
					const key = e.kind + e.item;
					return (
						<label key={key} className={css.pick}>
							<input
								type="checkbox"
								aria-label={`${e.kind} #${e.item}`}
								checked={chosen.has(key)}
								disabled={busy || (!chosen.has(key) && chosen.size >= maxEntries)}
								onChange={(event) => {
									const next = new Set(chosen);
									if (event.target.checked) next.add(key);
									else next.delete(key);
									setChosen(next);
								}}
							/>
							<Excerpt entry={e} />
						</label>
					);
				})}
				{filtered.length > count && (
					<button type="button" onClick={() => setCount(count + 20)}>
						Show more
					</button>
				)}
			</div>
			{chosen.size >= maxEntries && <small>Up to {maxEntries} excerpts per lesson.</small>}
			<button
				type="button"
				className={css.share}
				disabled={busy || !selected.length}
				onClick={() => add({ lesson, title, entries: selected })}
			>
				Share selected ({selected.length})
			</button>
		</>
	);
}
