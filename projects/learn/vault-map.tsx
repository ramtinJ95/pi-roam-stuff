import { idOf, type SessionId, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { type Held, useAction, useThing, useThings, useWorkspace } from "@earendil-works/pi-roam/v1/web";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Atlas, type Batch } from "./contract.ts";
import type { Graph } from "./graph.ts";
import library from "./library.module.css";
import { passageLimit, sourceList } from "./library.ts";
import { Review } from "./library-view.tsx";
import { checked } from "./study-tools.tsx";
import css from "./vault-map.module.css";
import {
	checkEvidence,
	type Selection,
	sameSource,
	type VaultReference,
	vaultCitation,
	vaultReference,
	verifySelection,
} from "./vault-map.ts";
import type { NoteDetail, VaultApi } from "./vendor/vault/contract.ts";

type VaultHeld = Held<typeof VaultApi, readonly ["revision"]>;
type Props = {
	api: VaultHeld;
	notes: NoteDetail[];
	excerpts: ReadonlyMap<string, string>;
	session: SessionId;
	project: WorkspaceId;
	extract?: (text: string) => Promise<Batch>;
	onOpen: (id: string) => void;
};
type ReadNote = (id: string) => Promise<NoteDetail>;

export function VaultMap(props: Props) {
	const [started, start] = useState(false);
	return (
		<details
			className={library.library}
			onToggle={(e) => {
				if (e.currentTarget.open) start(true);
			}}
		>
			<summary>Vault → project map</summary>
			{started && <Destination key={`${props.session}:${props.project}`} {...props} />}
		</details>
	);
}

const INFO = ["info"] as const;
const SNAPSHOT = ["snapshot"] as const;

function Destination({ api, session, project, notes, excerpts, extract, onOpen }: Props) {
	const here = useWorkspace(session, INFO);
	const parent = useWorkspace(project, INFO);
	const info = parent.kind === "ready" ? parent.held.data.info : undefined;
	const things = useThings(project, { kind: Atlas });
	const maps = things.kind === "ready" ? things.rows.filter((r) => r.from === null && !r.hidden) : [];
	const id = maps.length === 1 ? idOf(Atlas, maps[0]) : undefined;
	const hold = useThing(Atlas, project, id, SNAPSHOT);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const publish = useAction(held);
	const read = useAction(api);
	const write = held?.can.write;
	const [picked, pick] = useState("");
	const note = notes.find((n) => n.id === picked) ?? notes[0];
	if (here.kind === "loading" || parent.kind === "loading" || things.kind === "loading")
		return <small>Checking project…</small>;
	if (
		here.kind !== "ready" ||
		!here.held.data.info.present ||
		here.held.data.info.parent !== project ||
		!info?.present ||
		info.workspace !== project ||
		info.kind !== "pi.coding.project" ||
		things.kind !== "ready"
	)
		return <small>Parent project unavailable.</small>;
	if (!id)
		return (
			<small>
				{maps.length ? "Keep only one Learn map in this project." : "Create a shared map under Project map first."}
			</small>
		);
	if (!held) return <small>{hold.kind === "loading" ? "Loading map…" : "Map unavailable. Check your access."}</small>;
	const { revision, json } = held.data.snapshot;
	const latest: ReadNote = async (id) => {
		const result = await read.run(async (ctx) => {
			// A forced index refresh covers edits and revocations during Vault's
			// watch debounce. Limit the unused overview, not the ID lookup.
			await api.plain.overview({ space: project, includeConnected: false, refresh: true }, ctx);
			return api.plain.getNote({ id }, ctx);
		});
		if (result.kind !== "done" || result.value.id !== id)
			throw new Error("Cannot read the latest Vault source. Check access or reselect the note.");
		return result.value;
	};
	return (
		<>
			<strong>
				{info.name} · {maps[0]!.name}
			</strong>
			{!write ? (
				<small>Map editor access is required to publish.</small>
			) : !extract ? (
				<small>Extraction is unavailable in this session.</small>
			) : !note ? (
				<small>Select a Vault note to review an excerpt.</small>
			) : (
				<Importer
					key={`${id}:${note.id}`}
					note={note}
					excerpt={excerpts.get(note.id) ?? ""}
					notes={notes}
					pick={pick}
					latest={latest}
					revision={revision}
					extract={extract}
					publish={async (batch, revision) => {
						checked(
							await publish.run((ctx) =>
								write.publish({ ...batch, binding: { project, map: id, revision } }, ctx),
							),
						);
					}}
				/>
			)}
			<Evidence key={id} json={json} latest={latest} onOpen={onOpen} />
		</>
	);
}

type ImportProps = Required<Pick<Props, "extract" | "notes">> & {
	note: NoteDetail;
	excerpt: string;
	pick: (id: string) => void;
	latest: ReadNote;
	revision: number;
	publish: (batch: Batch, revision: number) => Promise<void>;
};

function Importer({ note, excerpt, notes, pick, latest, revision, extract, publish }: ImportProps) {
	const [original, setOriginal] = useState({ note, excerpt });
	const [text, edit] = useState(excerpt);
	const [label, rename] = useState(note.title.slice(0, 240));
	const [draft, setDraft] = useState<{ batch: Batch; source: string; revision: number }>();
	const [status, show] = useState("");
	const [error, fail] = useState("");
	const [busy, setBusy] = useState(false);
	const current = useRef<Selection>(undefined);
	useLayoutEffect(() => {
		current.current = { note, excerpt, revision };
		return () => {
			current.current = undefined;
		};
	}, [note, excerpt, revision]);

	async function run(message: string, work: () => Promise<string>) {
		setBusy(true);
		show(message);
		fail("");
		try {
			show(await work());
		} catch (e) {
			show("");
			fail(e instanceof Error ? e.message : "Cannot complete this import.");
		} finally {
			setBusy(false);
		}
	}

	async function verify(capturedRevision: number) {
		const fresh = await latest(original.note.id);
		verifySelection({ ...original, revision: capturedRevision }, current.current, fresh);
	}

	if (original.excerpt !== excerpt || !sameSource(original.note, note))
		return (
			<section>
				<p role="alert">The Vault selection changed. Replace the excerpt and any draft before continuing.</p>
				<button
					type="button"
					disabled={busy}
					onClick={() => {
						setOriginal({ note, excerpt });
						edit(excerpt);
						rename(note.title.slice(0, 240));
						setDraft(undefined);
						fail("");
						show("");
					}}
				>
					Load updated excerpt
				</button>
			</section>
		);
	const valid = !!text.trim() && text.length <= passageLimit && !!label.trim();
	return (
		<fieldset className={library.form} disabled={busy}>
			<fieldset className={library.form} disabled={!!draft}>
				<label>
					Vault source
					<select value={note.id} onChange={(e) => pick(e.target.value)}>
						{notes.map((n) => (
							<option key={n.id} value={n.id}>
								{n.spaceName} / {n.path}
							</option>
						))}
					</select>
				</label>
				<label>
					Citation label
					<input value={label} maxLength={240} onChange={(e) => rename(e.target.value)} />
				</label>
				<label>
					Excerpt to send
					<textarea rows={6} value={text} spellCheck={false} onChange={(e) => edit(e.target.value)} />
				</label>
				<small>{text.length.toLocaleString()} / 24,000 characters · Switching notes replaces edits.</small>
				{!draft && (
					<>
						<p>
							Redact first. Only this excerpt goes to the model. Extraction may cost money and does not publish
							to the map.
						</p>
						<button
							className={library.primary}
							type="button"
							disabled={!valid}
							onClick={() =>
								void run("Checking source and extracting…", async () => {
									const source = await vaultCitation(original.note, label, text);
									await verify(revision);
									const batch = await extract(text);
									if (!batch.claims.length) throw new Error("No claims found. Try a different excerpt.");
									setDraft({ batch, source, revision });
									return "";
								})
							}
						>
							Send excerpt for extraction
						</button>
					</>
				)}
			</fieldset>
			{draft && (
				<>
					<small>
						Map readers may not have note access. Check the label, note ID, timestamp and{" "}
						{draft.source.endsWith(" · manual") ? "manual recheck marker" : "excerpt fingerprint"} before sharing.
						Removing the Vault note won’t retract published claims.
					</small>
					<Review
						{...draft}
						stale={draft.revision !== revision}
						discard={() => {
							setDraft(undefined);
							fail("");
						}}
						publish={(batch) =>
							void run("Rechecking and publishing…", async () => {
								await verify(draft.revision);
								await publish(batch, draft.revision);
								setDraft(undefined);
								return (
									"Published " +
									batch.claims.length +
									" claims and " +
									batch.chains.length +
									" arguments to this project map."
								);
							})
						}
					/>
				</>
			)}
			{status && <output>{status}</output>}
			{error && <p role="alert">{error}</p>}
		</fieldset>
	);
}

function Evidence({ json, latest, onOpen }: { json: string; latest: ReadNote; onOpen: Props["onOpen"] }) {
	const graph: Graph = useMemo(() => JSON.parse(json), [json]);
	const refs = useMemo(
		() =>
			sourceList(graph)
				.map(vaultReference)
				.filter((r) => !!r),
		[graph],
	);
	const [picked, pick] = useState("");
	const ref = refs.find((r) => r.citation === picked) ?? refs[0];
	if (!ref) return null;
	const cites = (item: { sources: string[] }) => item.sources.includes(ref.citation);
	return (
		<section className={css.evidence}>
			<strong>Recheck map evidence</strong>
			<label>
				Map citation
				<select value={ref.citation} onChange={(e) => pick(e.target.value)}>
					{refs.map((r) => (
						<option key={r.citation} value={r.citation}>
							{r.citation}
						</option>
					))}
				</select>
			</label>
			<small>{ref.citation}</small>
			<div className={css.claims}>
				{graph.nodes.filter(cites).map((n) => (
					<p key={n.id}>
						<b>{n.id}</b>
						{n.retired ? " (retired)" : ""} · {n.statement}
					</p>
				))}
				{graph.chains.filter(cites).map((c) => (
					<p key={JSON.stringify([c.premises, c.conclusion])}>
						{c.premises.join(" + ")} → {c.conclusion}
						{c.invalidated?.length ? " (history)" : ""}
					</p>
				))}
			</div>
			<Check key={ref.citation} source={ref} latest={latest} onOpen={onOpen} />
			<small>
				Checking never changes the map. To withdraw this exact citation, use Project map → Source library &amp;
				practice. Other versions and the Vault note stay intact.
			</small>
		</section>
	);
}

function Check({ source, latest, onOpen }: { source: VaultReference; latest: ReadNote; onOpen: Props["onOpen"] }) {
	const [result, set] = useState<"busy" | "missing" | Awaited<ReturnType<typeof checkEvidence>>>();
	return (
		<>
			<button
				type="button"
				disabled={result === "busy"}
				onClick={async () => {
					set("busy");
					try {
						set(await checkEvidence(source, await latest(source.id)));
					} catch {
						set("missing");
					}
				}}
			>
				{result === "busy" ? "Checking…" : "Check latest source"}
			</button>
			{result === "missing" ? (
				<small role="alert">Source unavailable. Check your Vault access or try again.</small>
			) : (
				result &&
				result !== "busy" && (
					<>
						<output>
							At last check:{" "}
							{result === "changed"
								? "Evidence changed or moved. Recheck the claims against the latest note."
								: result === "match"
									? "Timestamp and cited excerpt match. Check the surrounding context."
									: "Timestamp matches. Compare this excerpt manually."}
						</output>
						<button type="button" onClick={() => onOpen(source.id)}>
							Open in Vault
						</button>
					</>
				)
			)}
		</>
	);
}
