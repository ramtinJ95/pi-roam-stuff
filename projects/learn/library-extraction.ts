import type { Batch } from "./contract.ts";
import { draft, extract, parse } from "./extraction.ts";
import { emptyGraph, merge } from "./graph.ts";

// This code runs only in the worker. Never use a model-supplied source or
// identity, and never leak a failed response in an error message.
export const libraryPrompt = extract.replace("the teacher's explanation", "the provided document passage");

export function parseLibrary(text: string): Batch {
	try {
		const parsed = parse(draft, text);
		const source = "Unpublished passage";
		const batch = {
			claims: parsed.claims.map(({ key, statement }) => ({ key, statement, source })),
			chains: parsed.chains.map(({ premises, conclusion }) => ({ premises, conclusion, source })),
		};
		const checked = merge(emptyGraph(), batch);
		if (
			checked.nodes.length !== batch.claims.length ||
			checked.chains.length !== batch.chains.length ||
			batch.chains.some((c) => new Set(c.premises).size !== c.premises.length)
		)
			throw new Error("Repeated claim or argument");
		return batch;
	} catch {
		throw new Error("Invalid extraction. Try a shorter, self-contained passage.");
	}
}
