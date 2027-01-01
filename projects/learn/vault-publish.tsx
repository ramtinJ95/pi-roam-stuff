import { type Context, idOf, mayMake, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import {
	type Held,
	inEffectOf,
	useAction,
	useHeld,
	useThing,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useRef, useState } from "react";
import type { LessonState } from "./lesson.ts";
import css from "./vault-publish.module.css";
import {
	type Draft,
	inspect,
	isDocument,
	localDay,
	publish,
	type Review,
	sourceRef,
	suggestions,
	takeawayLimit,
	titleLimit,
} from "./vault-publish.ts";
import { type NoteDetail, type VaultApi, VaultKind } from "./vendor/vault/contract.ts";

type VaultHeld = Held<typeof VaultApi, readonly ["revision"]>;
type Props = { api: VaultHeld; session: SessionId; project?: WorkspaceId; s: LessonState; notes: NoteDetail[] };

function useDailyFolder(space: WorkspaceId) {
	const list = useThings(space, { kind: VaultKind });
	const row = list.kind === "ready" ? inEffectOf(list.rows, VaultKind.name) : undefined;
	const held = useHeld(VaultKind.contract, row ? { workspace: row.from ?? space, thing: row.thing } : undefined, [
		"dailyFolder",
	] as const);
	return held.kind === "ready" ? held.held.data.dailyFolder : undefined;
}

function read(api: VaultHeld, ctx: Context) {
	return {
		overview: () => api.plain.overview({ refresh: true }, ctx),
		get: (id: string) => api.plain.getNote({ id }, ctx),
		resolve: async (space: string, targetRaw: string, fromNoteId?: string) =>
			(await api.plain.resolveTarget({ space, targetRaw, ...(fromNoteId ? { fromNoteId } : {}) }, ctx)).note?.id,
	};
}

export function VaultPublish(props: Props) {
	const [open, setOpen] = useState(false);
	return (
		<details className={css.publish} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>Save to Vault</summary>
			{open && (
				<Editor
					{...props}
					cancel={() => setOpen(false)}
					key={JSON.stringify([props.session, props.project, props.s.epoch, props.notes.map((n) => n.id)])}
				/>
			)}
		</details>
	);
}

function Editor({ api, session, project, s, notes, cancel }: Props & { cancel: () => void }) {
	const [choices] = useState(() => suggestions(s));
	const [choice, choose] = useState(0);
	const [title, setTitle] = useState(choices[0].title);
	const [takeaway, setTakeaway] = useState(choices[0].takeaway);
	const [destination, setDestination] = useState("concept");
	const [scope, setScope] = useState<WorkspaceId>(session);
	const [link, setLink] = useState(true);
	const [checked, setChecked] = useState<{ draft: Draft; review: Review }>();
	const [saved, setSaved] = useState("");
	const action = useAction(api);
	const source = notes.find((n) => n.id === destination);
	const links = notes.filter((n) => n.id !== destination);
	const folder = useDailyFolder(scope);
	const review = checked?.review;
	const existing = review?.existing;
	const workspace = existing?.workspaceId as WorkspaceId | undefined;
	const creation = useWorkspace(review && !existing ? scope : undefined, ["makes"] as const);
	const docs = useThings(workspace ?? scope, { kind: DocumentKind, from: "here" });
	const row =
		docs.kind === "ready"
			? docs.rows.find((r) => !r.hidden && r.available && r.thing === existing?.thingId)
			: undefined;
	const doc = useThing(DocumentKind, workspace ?? scope, row ? idOf(DocumentKind, row) : undefined, [] as const);
	const write = doc.kind === "ready" ? doc.held.can.write : undefined;
	const allowed = existing ? !!write : creation.kind === "ready" && mayMake(creation.held.data.makes, DocumentKind);
	const loading = existing ? docs.kind === "loading" || (row && doc.kind === "loading") : creation.kind === "loading";
	const current = useRef(false);
	useLayoutEffect(() => {
		current.current = true;
		return () => {
			current.current = false;
		};
	}, []);
	const prepare = async () => {
		const target: Draft["target"] = source
			? { kind: "source", note: sourceRef(source) }
			: destination === "daily"
				? { kind: "daily", space: scope, day: localDay(), folder: folder ?? "" }
				: { kind: "concept", space: scope };
		const draft = { target, title, takeaway, sources: link ? links.map(sourceRef) : [] };
		const result = await action.run((ctx) => inspect(draft, read(api, ctx)));
		if (current.current && result.kind === "done") setChecked({ draft, review: result.value });
	};
	const save = async () => {
		if (!checked || !allowed) return;
		const { draft, review } = checked;
		const result = await action.run((ctx) =>
			publish(draft, review, read(api, ctx), {
				active: () => current.current,
				create: (input) => api.plain.saveNote(input, ctx),
				document: write
					? {
							read: async () => (await write.readText({}, ctx)).markdown,
							edit: (input) => write.edit(input, ctx),
						}
					: undefined,
			}),
		);
		if (current.current && result.kind === "done") setSaved(`${review.place} · ${review.path}`);
	};
	if (saved)
		return (
			<div className={css.panel}>
				<output>Saved to {saved}</output>
				<button
					type="button"
					onClick={() => {
						setSaved("");
						setChecked(undefined);
						choose(0);
						setTitle(choices[0].title);
						setTakeaway(choices[0].takeaway);
						setScope(session);
						setDestination("concept");
					}}
				>
					New draft
				</button>
			</div>
		);
	const moved = checked?.draft.target.kind === "daily" && folder !== checked.draft.target.folder;
	return (
		<div className={css.panel}>
			{review ? (
				<>
					<strong>
						{existing ? "Append to" : "Create in"} {review.place} · {review.path}
					</strong>
					<small>Anyone with access to this note can read the following text and source names.</small>
					<pre>{review.addition.trim()}</pre>
					{moved ? (
						<small role="alert">Daily folder changed. Review again.</small>
					) : (
						!allowed && <small>{loading ? "Checking access…" : "You need write permission here."}</small>
					)}
					<div className={css.actions}>
						<button type="button" disabled={action.pending} onClick={cancel}>
							Cancel
						</button>
						<button type="button" disabled={action.pending} onClick={() => setChecked(undefined)}>
							Back
						</button>
						<button
							className={css.confirm}
							type="button"
							disabled={action.pending || !allowed || moved}
							onClick={() => void save()}
						>
							{action.pending ? "Saving…" : existing ? "Append to note" : "Create note"}
						</button>
					</div>
				</>
			) : (
				<>
					<label>
						Destination
						<select
							value={destination}
							disabled={action.pending}
							onChange={(e) => setDestination(e.target.value)}
						>
							<option value="concept">New concept note</option>
							<option value="daily">Today’s daily note</option>
							{notes.filter(isDocument).map((n) => (
								<option key={n.id} value={n.id}>
									Append to {n.spaceName} · {n.path}
								</option>
							))}
						</select>
					</label>
					{!source && project && (
						<label>
							Save in
							<select
								disabled={action.pending}
								value={scope}
								onChange={(e) => setScope(e.target.value === project ? project : session)}
							>
								<option value={session}>This session</option>
								<option value={project}>This project</option>
							</select>
						</label>
					)}
					{destination === "daily" && !folder && <small>Waiting for access to Vault’s daily folder.</small>}
					{choices.length > 1 && (
						<label>
							Topic or passage
							<select
								value={choice}
								disabled={action.pending}
								onChange={(e) => {
									const i = Number(e.target.value);
									choose(i);
									setTitle(choices[i].title);
									setTakeaway(choices[i].takeaway);
								}}
							>
								{choices.map((item, i) => (
									<option key={item.id} value={i}>
										{item.label}
									</option>
								))}
							</select>
						</label>
					)}
					<label>
						Title
						<input
							maxLength={titleLimit}
							value={title}
							disabled={action.pending}
							onChange={(e) => setTitle(e.target.value)}
						/>
					</label>
					<label>
						Takeaway
						<textarea
							rows={3}
							maxLength={takeawayLimit}
							value={takeaway}
							disabled={action.pending}
							placeholder="What’s worth remembering?"
							onChange={(e) => setTakeaway(e.target.value)}
						/>
					</label>
					{links.length > 0 && (
						<label className={css.links}>
							<input
								type="checkbox"
								checked={link}
								disabled={action.pending}
								onChange={(e) => setLink(e.target.checked)}
							/>
							Include selected source links ({links.length})
						</label>
					)}
					<small>Plain text only. No answers, scores or chat history added.</small>
					<button
						type="button"
						disabled={action.pending || !title.trim() || (destination === "daily" && !folder)}
						onClick={() => void prepare()}
					>
						{action.pending ? "Checking…" : "Review"}
					</button>
				</>
			)}
			{action.error && <small role="alert">{action.error}</small>}
		</div>
	);
}
