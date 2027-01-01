import type { Batch } from "./contract.ts";
import { currentGraph, type Graph, searchGraph, sourceGroup } from "./graph.ts";

export const passageLimit = 24000;
const maxDocuments = 100;
export const practiceLimit = 12;

export type LocalDocument = { name: string; file: File };

/** Queue file handles only. Don't open every file just because the user chose a folder. */
export function documents(files: Iterable<File>) {
	const queue: LocalDocument[] = [];
	let skipped = 0;
	for (const file of files) {
		const name = file.webkitRelativePath || file.name;
		if (
			queue.length >= maxDocuments ||
			name.length > 1000 ||
			!/\.(?:txt|md|markdown|pdf)$/i.test(name) ||
			name.split("/").some((part) => part.startsWith(".") || part === "node_modules") ||
			/\p{Cc}/u.test(name)
		) {
			skipped++;
			continue;
		}
		queue.push({ name, file });
	}
	return { queue, skipped };
}

export async function passages(file: File, pdfText: (file: File) => Promise<string>): Promise<string[]> {
	const pdf = /\.pdf$/i.test(file.name);
	const max = pdf ? 20 : 2;
	if (file.size > max * 1024 * 1024) throw new Error(`Choose a file up to ${max} MiB.`);
	let text: string;
	if (pdf) text = await pdfText(file);
	else {
		try {
			text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
		} catch {
			throw new Error("Choose a readable UTF-8 text file.");
		}
	}
	if (!text.trim()) throw new Error("No readable text. For scanned PDFs paste an OCR transcript.");
	if (text.includes("\0")) throw new Error("Use UTF-8 text or a PDF with selectable text.");
	if (text.length > 2 * 1024 * 1024) throw new Error("Use a smaller excerpt (up to 2 million characters).");
	const result: string[] = [];
	let offset = 0;
	while (text.length - offset > passageLimit) {
		let end = offset + passageLimit;
		const newline = text.lastIndexOf("\n", end - 1);
		if (newline > end - 2000) end = newline + 1;
		else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
		result.push(text.slice(offset, end));
		offset = end;
	}
	result.push(text.slice(offset));
	return result;
}

export function citation(name: string, index: number, count: number) {
	const label = name.trim();
	if (!label || label.length > 1000 || /\p{Cc}/u.test(label))
		throw new Error("Enter a source name of up to 1,000 characters.");
	return `Library · ${label} · passage ${index + 1}/${count}`;
}

/** Dropping even one premise drops the whole argument. No inferred relationships. */
export function selectedBatch(batch: Batch, source: string, keys: Set<string>, chains: Set<number>): Batch {
	const claims = batch.claims.filter((c) => keys.has(c.key)).map(({ key, statement }) => ({ key, statement, source }));
	const selected = new Set(claims.map((c) => c.key));
	return {
		claims,
		chains: batch.chains
			.filter((c, i) => chains.has(i) && selected.has(c.conclusion) && c.premises.every((p) => selected.has(p)))
			.map(({ premises, conclusion }) => ({ premises, conclusion, source })),
	};
}

export function sourceList(graph: Graph) {
	const groups = new Set<string>();
	for (const row of [...graph.nodes, ...graph.chains]) for (const src of row.sources) groups.add(sourceGroup(src));
	return [...groups].sort();
}

/** Include arguments cited independently from the propositions they connect. */
export function practiceNodes(graph: Graph, source: string, query: string) {
	const active = currentGraph(graph);
	const cites = (row: { sources: string[] }) => row.sources.some((s) => sourceGroup(s) === source);
	const linked = new Set(active.chains.filter(cites).flatMap((c) => [...c.premises, c.conclusion]));
	return searchGraph(active, query).filter((n) => !n.review?.length && (!source || cites(n) || linked.has(n.id)));
}

export function practicePrompt(ids: string[]) {
	if (!ids.length || ids.length > practiceLimit || !ids.every((id) => /^n_\d+$/.test(id)))
		throw new Error("Choose 1–12 map propositions.");
	return `Start practice. Use these project map propositions only: ${ids.join(", ")}. Look up each ID and check its sources first. Skip retired, flagged or unsupported claims. Give me one new application problem at a time. Ask for my prediction and reasoning, then wait for my attempt before giving feedback or a solution.`;
}
