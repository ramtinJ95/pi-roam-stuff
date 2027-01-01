import { useState } from "react";
import type { Graph } from "./graph.ts";
import css from "./learn.module.css";

type Node = Graph["nodes"][number];
type Retire = (id: string, reason: string, replacement?: string) => Promise<void>;
type Reverify = (id: string, source: string) => Promise<void>;
type Props = { graph: Graph; onRetire?: Retire; onReverify?: Reverify };

function choice(node: Node) {
	return (
		<option key={node.id} value={node.id}>
			{node.id} · {node.statement.slice(0, 100)}
			{node.statement.length > 100 ? "…" : ""}
		</option>
	);
}

const control = { width: "100%", minWidth: 0, font: "inherit", padding: 6 };

function RetireForm({ node, active, onRetire }: { node: Node; active: Node[]; onRetire: Retire }) {
	const [reason, setReason] = useState("");
	const [replacement, setReplacement] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const target = active.find((n) => n.id === replacement);
	return (
		<details className={css.box}>
			<summary>Retire or supersede</summary>
			<p>
				This permanently removes {node.id} from the active map for everyone. Its arguments move to history, not to
				the replacement. Dependent claims will be flagged for review.
			</p>
			<label>
				Reason for retiring
				<input
					value={reason}
					maxLength={240}
					placeholder="What changed? Include the revision or source."
					disabled={saving}
					onChange={(e) => setReason(e.target.value)}
				/>
			</label>
			<label>
				Replacement (optional)
				<select
					style={control}
					value={replacement}
					disabled={saving}
					onChange={(e) => setReplacement(e.target.value)}
				>
					<option value="">None</option>
					{active.filter((n) => n.id !== node.id).map(choice)}
				</select>
			</label>
			{target && (
				<p>
					Superseded by {target.id} · {target.statement}
				</p>
			)}
			<button
				type="button"
				disabled={saving || !reason.trim()}
				onClick={async () => {
					setSaving(true);
					setError("");
					try {
						await onRetire(node.id, reason.trim(), replacement || undefined);
					} catch (e) {
						setError(e instanceof Error ? e.message : "Could not retire this proposition.");
					} finally {
						setSaving(false);
					}
				}}
			>
				{saving ? "Saving…" : target ? "Supersede proposition" : "Retire proposition"}
			</button>
			{error && <small role="alert">{error}</small>}
		</details>
	);
}

function ReverifyForm({ node, onReverify }: { node: Node; onReverify: Reverify }) {
	const [source, setSource] = useState("");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	return (
		<section className={css.box}>
			<p>
				If you checked {node.id} independently of the retired premises, cite a new source the project can see. This
				clears only this claim’s review flag. Invalidated arguments stay in history.
			</p>
			<label>
				Fresh supporting evidence
				<input
					value={source}
					maxLength={4096}
					placeholder="New source, test or observation, with revision if relevant"
					disabled={saving}
					onChange={(e) => {
						setSource(e.target.value);
						setError("");
					}}
				/>
			</label>
			<button
				type="button"
				disabled={saving || !source.trim()}
				onClick={async () => {
					setSaving(true);
					try {
						await onReverify(node.id, source.trim());
					} catch (e) {
						setError(e instanceof Error ? e.message : "Could not re-verify this proposition.");
					} finally {
						setSaving(false);
					}
				}}
			>
				{saving ? "Saving…" : "Re-verify proposition"}
			</button>
			{error && <small role="alert">{error}</small>}
		</section>
	);
}

function Review({ graph, onRetire, onReverify }: Props) {
	const active = graph.nodes.filter((n) => !n.retired);
	const retired = graph.nodes
		.filter((n) => n.retired)
		.sort((a, b) => (b.retired?.revision ?? 0) - (a.retired?.revision ?? 0));
	const review = active.filter((n) => n.review?.length);
	const first = review[0] ?? active[0] ?? retired[0];
	const [selected, pick] = useState(first?.id ?? "");
	const lookup = new Map(graph.nodes.map((n) => [n.id, n]));
	const node = lookup.get(selected) ?? first;
	if (!node) return null;
	const history = node.retired;
	const affected = history ? review.filter((n) => n.review?.includes(node.id)) : [];
	const invalid = graph.chains.filter(
		(c) => c.invalidated?.length && (c.conclusion === node.id || c.premises.includes(node.id)),
	);
	const follow = (id: string) => (
		<button type="button" key={id} onClick={() => pick(id)}>
			{id} · {lookup.get(id)?.statement}
		</button>
	);
	return (
		<>
			<label>
				Proposition to review
				<select style={control} value={node.id} onChange={(e) => pick(e.target.value)}>
					{review.length > 0 && <optgroup label="Needs review">{review.map(choice)}</optgroup>}
					<optgroup label="Active">{active.filter((n) => !n.review?.length).map(choice)}</optgroup>
					{retired.length > 0 && <optgroup label="History">{retired.map(choice)}</optgroup>}
				</select>
			</label>
			<p>
				<b>
					{history ? "Retired" : "Active"} · {node.id}
				</b>{" "}
				· {node.statement}
			</p>
			<small>Sources · {node.sources.join(" · ")}</small>
			{node.aliases.length > 0 && <p>Also recorded as: {node.aliases.join(" · ")}</p>}
			{history && (
				<>
					<p>
						Retired in map revision {history.revision} · {history.reason}
					</p>
					{history.replacement && <>Superseded by{follow(history.replacement)}</>}
					{affected.length > 0 && (
						<details>
							<summary>Dependent propositions to check · {affected.length}</summary>
							{affected.map((n) => follow(n.id))}
						</details>
					)}
				</>
			)}
			{node.verifications?.length ? (
				<details className={css.box} key={`checks-${node.id}`}>
					<summary>Re-verification history · {node.verifications.length}</summary>
					{node.verifications.map((v) => (
						<p key={v.revision}>
							Re-verified in map revision {v.revision} after retirement of {v.causes.join(", ")} · {v.source}
						</p>
					))}
				</details>
			) : null}
			{node.review?.length ? (
				<>
					<p>Check the reasoning. These earlier premises were retired:</p>
					{node.review.map(follow)}
					{!history && onReverify && (
						<ReverifyForm key={`${node.id}:${graph.revision}`} node={node} onReverify={onReverify} />
					)}
				</>
			) : null}
			{invalid.length > 0 && (
				<details className={css.box} key={node.id}>
					<summary>Invalidated arguments · {invalid.length}</summary>
					{invalid.map((c) => (
						<section key={`${c.premises.join(",")}:${c.conclusion}`}>
							<p>
								{c.premises.join(" + ")} → {c.conclusion} · retired: {c.invalidated?.join(", ")}
							</p>
							<small>{c.sources.join(" · ")}</small>
						</section>
					))}
				</details>
			)}
			{!history && (
				<>
					<p>To practice, send this in a Learn session in this project:</p>
					<blockquote>
						Start practice. Check project map proposition {node.id} against its sources first. If it still holds,
						give me a new case to predict and explain. Wait for my attempt.
					</blockquote>
					{onRetire && <RetireForm key={node.id} node={node} active={active} onRetire={onRetire} />}
				</>
			)}
		</>
	);
}

export function MapManagement(props: Props) {
	const [open, setOpen] = useState(false);
	const { nodes, revision } = props.graph;
	if (!nodes.length) return null;
	const retired = nodes.filter((n) => n.retired).length;
	const review = nodes.filter((n) => !n.retired && n.review?.length).length;
	return (
		<details className={css.box} onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary>
				Review &amp; history · {review} to check · {retired} retired
			</summary>
			<p>
				Map revision {revision ?? 0} · {nodes.length - retired} active
			</p>
			{open && <Review {...props} />}
		</details>
	);
}
