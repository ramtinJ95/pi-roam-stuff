import { useMemo, useState } from "react";
import type { Batch } from "./contract.ts";
import { type Graph, removeSource } from "./graph.ts";
import css from "./library.module.css";
import {
	citation,
	documents,
	type LocalDocument,
	passageLimit,
	passages,
	practiceLimit,
	practiceNodes,
	practicePrompt,
	selectedBatch,
	sourceList,
} from "./library.ts";
import { pdfText } from "./pdf.ts";

type Props = {
	graph: Graph;
	revision: number;
	onExtract?: (text: string) => Promise<Batch>;
	onPublish?: (batch: Batch, revision: number) => Promise<void>;
	onRemove?: (source: string, revision: number) => Promise<void>;
	onPractice?: (prompt: string, ids: string[]) => void;
};

function toggle<T>(set: Set<T>, value: T) {
	const next = new Set(set);
	if (!next.delete(value)) next.add(value);
	return next;
}

export function Review({
	batch,
	source,
	stale,
	publish,
	discard,
}: {
	batch: Batch;
	source: string;
	stale: boolean;
	publish: (result: Batch) => void;
	discard: () => void;
}) {
	const [keys, choose] = useState(() => new Set(batch.claims.map((c) => c.key)));
	const [chains, link] = useState(() => new Set(batch.chains.map((_, i) => i)));
	const result = selectedBatch(batch, source, keys, chains);
	return (
		<section className={css.review}>
			<strong>Review map draft</strong>
			<p>
				Check each statement against the passage. Only selected claims, complete arguments and this citation go to
				the shared project map:
			</p>
			<small>{source}</small>
			{batch.claims.map((c) => (
				<label key={c.key} className={css.check}>
					<input type="checkbox" checked={keys.has(c.key)} onChange={() => choose(toggle(keys, c.key))} />
					<span>
						<b>{c.key}</b> · {c.statement}
					</span>
				</label>
			))}
			{batch.chains.length > 0 && <strong>Arguments · all premises required</strong>}
			{batch.chains.map((c, i) => {
				const complete = keys.has(c.conclusion) && c.premises.every((k) => keys.has(k));
				return (
					<label key={`${c.premises.join(",")}:${c.conclusion}`} className={css.check}>
						<input
							type="checkbox"
							checked={complete && chains.has(i)}
							disabled={!complete}
							onChange={() => link(toggle(chains, i))}
						/>
						<span>
							{c.premises.join(" + ")} → {c.conclusion}
						</span>
					</label>
				);
			})}
			{stale && <p role="alert">Map changed. Discard and review a new extraction.</p>}
			<button
				className={css.primary}
				type="button"
				disabled={stale || !result.claims.length}
				onClick={() => publish(result)}
			>
				Publish selected to map
			</button>
			<button type="button" onClick={discard}>
				Discard draft
			</button>
		</section>
	);
}

type ImportProps = Required<Pick<Props, "onExtract" | "onPublish" | "revision">>;

function Importer({ onExtract, onPublish, revision }: ImportProps) {
	const [files, setFiles] = useState<LocalDocument[]>([]);
	const [skipped, setSkipped] = useState(0);
	const [fileIndex, setFileIndex] = useState(0);
	const [name, setName] = useState("");
	const [parts, setParts] = useState<string[]>([]);
	const [part, setPart] = useState(0);
	const [text, setText] = useState("");
	const [draft, setDraft] = useState<{ batch: Batch; revision: number; source: string }>();
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const [message, setMessage] = useState("");

	async function run(label: string, action: () => Promise<void>) {
		setError("");
		setMessage("");
		setBusy(label);
		try {
			await action();
		} catch (e) {
			setError(e instanceof Error ? e.message : "Could not complete the import.");
		} finally {
			setBusy("");
		}
	}

	function clear() {
		setFiles([]);
		setSkipped(0);
		setName("");
		setParts([]);
		setText("");
		setPart(0);
		setError("");
		setMessage("");
	}

	function open(queue: LocalDocument[], i: number) {
		const doc = queue[i]!;
		setFileIndex(i);
		setName(doc.name);
		setParts([]);
		setPart(0);
		setText("");
		void run("Reading locally…", async () => {
			const loaded = await passages(doc.file, pdfText);
			setParts(loaded);
			setText(loaded[0]!);
		});
	}

	function openPassage(i: number) {
		setPart(i);
		setText(parts[i]!);
		setMessage("");
		setError("");
	}

	function chooseFiles(input: HTMLInputElement) {
		if (!input.files?.length) return;
		const { queue, skipped } = documents(input.files);
		input.value = "";
		clear();
		setFiles(queue);
		setSkipped(skipped);
		if (queue.length) open(queue, 0);
		else setError("No matching files. Choose text, Markdown or PDF.");
	}

	function extract() {
		void run("Extracting claims…", async () => {
			const source = citation(name, part, parts.length || 1);
			const batch = await onExtract(text);
			if (!batch.claims.length) throw new Error("No factual claims found. Try a different passage.");
			setDraft({ batch, source, revision });
		});
	}

	return (
		<fieldset disabled={!!busy} className={css.form}>
			<legend>Import to map</legend>
			<fieldset disabled={!!draft} className={css.form}>
				<p>
					Paste text or open TXT, Markdown or PDF locally. Choose up to 100 files. Hidden files and dependency
					folders are skipped.
				</p>
				<div className={css.pickers}>
					<label>
						Choose files
						<input
							type="file"
							multiple
							accept=".txt,.md,.markdown,.pdf"
							onChange={(e) => chooseFiles(e.currentTarget)}
						/>
					</label>
					<label>
						Choose folder
						<input
							type="file"
							multiple
							{...{ webkitdirectory: "" }}
							onChange={(e) => chooseFiles(e.currentTarget)}
						/>
					</label>
				</div>
				{skipped > 0 && <small>Skipped {skipped} unsupported, hidden or excess files.</small>}
				{files.length > 0 && (
					<label>
						Local file ({fileIndex + 1} of {files.length})
						<select value={fileIndex} onChange={(e) => open(files, Number(e.target.value))}>
							{files.map((f, i) => (
								<option key={`${i}:${f.name}`} value={i}>
									{f.name}
								</option>
							))}
						</select>
					</label>
				)}
				{parts.length > 1 && (
					<label>
						Passage
						<select value={part} onChange={(e) => openPassage(Number(e.target.value))}>
							{parts.map((p, i) => (
								<option key={`${i}:${p.length}`} value={i}>
									{i + 1} of {parts.length} · {p.length} characters
								</option>
							))}
						</select>
					</label>
				)}
				<label>
					Source name
					<input
						value={name}
						maxLength={1000}
						placeholder="Title or path, including revision"
						onChange={(e) => setName(e.target.value)}
					/>
				</label>
				<small>
					Passages with the same source name are removed together. Give different editions distinct names.
				</small>
				<label>
					Passage to send
					<textarea
						spellCheck={false}
						rows={7}
						placeholder="Paste or edit an excerpt…"
						value={text}
						onChange={(e) => setText(e.target.value)}
					/>
				</label>
				<small>
					{text.length.toLocaleString()} / 24,000 characters · Switching files or passages replaces local edits.
				</small>
				{!draft && (
					<>
						<p>
							Review and redact first. Only the passage above is sent to the model for extraction. This may incur
							costs. Nothing is published yet.
						</p>
						<button
							type="button"
							className={css.primary}
							disabled={!text.trim() || !name.trim() || text.length > passageLimit}
							onClick={extract}
						>
							Send passage for extraction
						</button>
						{part + 1 < parts.length ? (
							<button type="button" onClick={() => openPassage(part + 1)}>
								Preview next passage
							</button>
						) : (
							fileIndex + 1 < files.length && (
								<button type="button" onClick={() => open(files, fileIndex + 1)}>
									Preview next file
								</button>
							)
						)}
						<button type="button" onClick={clear}>
							Clear local files and text
						</button>
					</>
				)}
			</fieldset>
			{draft && (
				<Review
					{...draft}
					stale={draft.revision !== revision}
					discard={() => {
						setDraft(undefined);
						setError("");
					}}
					publish={(batch) =>
						void run("Publishing…", async () => {
							await onPublish(batch, draft.revision);
							setDraft(undefined);
							setMessage(
								`Published ${batch.claims.length} claims and ${batch.chains.length} arguments from ${draft.source}.`,
							);
						})
					}
				/>
			)}
			{(busy || message) && <output>{busy || message}</output>}
			{error && <p role="alert">{error}</p>}
		</fieldset>
	);
}

function Removal({
	graph,
	revision,
	source,
	onRemove,
}: Required<Pick<Props, "graph" | "revision" | "onRemove">> & { source: string }) {
	const [preview, setPreview] = useState<Graph>();
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	if (!preview)
		return (
			<button type="button" onClick={() => setPreview(removeSource(graph, source))}>
				Remove source
			</button>
		);
	const lost = graph.nodes.filter((n) => !n.retired).length - preview.nodes.filter((n) => !n.retired).length;
	return (
		<section className={css.review}>
			<p>
				Remove all citations to <b>{source}</b> from this map for everyone? {lost} active claims will leave the map
				and {graph.chains.length - preview.chains.length} arguments will be deleted. Other evidence stays. Arguments
				that lose a premise move to history. This does not erase lessons or local files.
			</p>
			<button
				type="button"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					setError("");
					try {
						await onRemove(source, revision);
						setPreview(undefined);
					} catch (e) {
						setError(e instanceof Error ? e.message : "Could not remove source.");
					} finally {
						setBusy(false);
					}
				}}
			>
				Confirm removal
			</button>
			<button type="button" disabled={busy} onClick={() => setPreview(undefined)}>
				Cancel
			</button>
			{error && <p role="alert">{error}</p>}
		</section>
	);
}

function Practice({ graph, revision, onPractice, onRemove }: Props) {
	const sources = useMemo(() => sourceList(graph), [graph]);
	const [filter, setFilter] = useState("");
	const [query, search] = useState("");
	const [picked, setPicked] = useState(new Set<string>());
	const source = sources.includes(filter) ? filter : "";
	const candidates = useMemo(() => practiceNodes(graph, source, ""), [graph, source]);
	const nodes = useMemo(
		() => (query ? practiceNodes(graph, source, query) : candidates),
		[candidates, graph, source, query],
	);
	const ids = candidates.filter((n) => picked.has(n.id)).map((n) => n.id);
	const prompt = ids.length ? practicePrompt(ids) : "";
	return (
		<section>
			<strong>Practice from the map</strong>
			<label>
				Filter by source
				<select
					value={source}
					onChange={(e) => {
						setFilter(e.target.value);
						search("");
						setPicked(new Set());
					}}
				>
					<option value="">All sources</option>
					{sources.map((s) => (
						<option key={s} value={s}>
							{s}
						</option>
					))}
				</select>
			</label>
			{source && onRemove && (
				<Removal
					key={`${revision}:${source}`}
					graph={graph}
					source={source}
					revision={revision}
					onRemove={onRemove}
				/>
			)}
			<input
				aria-label="Find practice propositions"
				placeholder="Search claims or enter a node ID…"
				value={query}
				onChange={(e) => search(e.target.value)}
			/>
			<small>
				{nodes.length} matches · excludes retired claims and those needing review. Select up to 12 across searches.
				Changing source clears the selection.
			</small>
			{(!!nodes.length || !!ids.length) && (
				<>
					<button
						type="button"
						onClick={() =>
							setPicked(ids.length ? new Set() : new Set(nodes.slice(0, practiceLimit).map((n) => n.id)))
						}
					>
						{ids.length
							? `Clear selection (${ids.length})`
							: nodes.length > practiceLimit
								? "Select first 12"
								: "Select all matches"}
					</button>
					<div className={css.nodes}>
						{nodes.slice(0, 100).map((n) => (
							<label className={css.check} key={n.id}>
								<input
									type="checkbox"
									checked={picked.has(n.id)}
									disabled={ids.length >= practiceLimit && !picked.has(n.id)}
									onChange={() => setPicked(toggle(picked, n.id))}
								/>
								<span>
									<b>{n.id}</b> · {n.statement}
								</span>
							</label>
						))}
						{nodes.length > 100 && <small>Showing the first 100. Narrow your search for more.</small>}
					</div>
				</>
			)}
			{prompt && (
				<>
					<label>
						Practice request
						<textarea readOnly rows={4} value={prompt} onFocus={(e) => e.currentTarget.select()} />
					</label>
					{onPractice ? (
						<button type="button" className={css.primary} onClick={() => onPractice(prompt, ids)}>
							Draft practice on {ids.length} selected
						</button>
					) : (
						<small>Copy this request into a Learn session in this project.</small>
					)}
				</>
			)}
		</section>
	);
}

export function Library(props: Props) {
	const { revision, onExtract, onPublish, graph } = props;
	const [open, setOpen] = useState(false);
	const importer = onExtract && onPublish;
	if (!graph.nodes.length && !importer) return null;
	return (
		<details className={css.library} onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>Source library &amp; practice</summary>
			{importer && <Importer revision={revision} onExtract={onExtract} onPublish={onPublish} />}
			{open && graph.nodes.length > 0 && <Practice key={revision} {...props} />}
		</details>
	);
}
