type Proposition = {
	id: string;
	statement: string;
	aliases: string[];
	sources: string[];
	retired?: { reason: string; revision: number; replacement?: string };
	/** Retired premises upstream. A review flag is not itself a retraction. */
	review?: string[];
	/** The supporting citation and upstream retirements checked in each explicit editorial review. */
	verifications?: { revision: number; source: string; causes: string[] }[];
};

type Argument = { premises: string[]; conclusion: string };

export type Graph = {
	/** Legacy snapshots start at revision zero. */
	revision?: number;
	/** Never recycle IDs after removing the last evidence for an isolated claim. */
	nextId?: number;
	nodes: Proposition[];
	chains: (Argument & { sources: string[]; invalidated?: string[]; previouslyUncited?: true })[];
};

type Batch = {
	claims: { key: string; statement: string; source: string }[];
	chains: (Argument & { source?: string })[];
};

export function emptyGraph(): Graph {
	return { revision: 0, nodes: [], chains: [] };
}

function checkSize(items: unknown[], max: number, label: string) {
	if (!Array.isArray(items) || items.length > max) {
		throw new Error(`${label} must be an array of at most ${max} items`);
	}
}

function field(value: string, max: number, label: string): string {
	if (typeof value !== "string" || value.length > max || !value.trim()) {
		throw new Error(`${label} must be nonempty text of at most ${max} characters`);
	}
	return value.trim();
}

function addUnique(items: string[], value: string, max: number, label: string) {
	if (items.includes(value)) return false;
	if (items.length >= max) throw new Error(`Too many ${label} (limit ${max})`);
	items.push(value);
	return true;
}

function chainKey(chain: Argument): string {
	return JSON.stringify([chain.conclusion, [...chain.premises].sort()]);
}

/**
 * Fold one extraction into a snapshot without mutating either input.
 * An existing ID as a claim key is an explicit identity judgment; otherwise
 * only matching text (including known aliases) unifies propositions.
 * Fail the whole batch rather than lose evidence or weaken a joint premise.
 */
export function merge(graph: Graph, batch: Batch): Graph {
	checkSize(batch.claims, 128, "Claims");
	checkSize(batch.chains, 256, "Batch chains");
	checkSize(graph.nodes, 2000, "Nodes");
	checkSize(graph.chains, 4000, "Chains");

	const nextGraph = structuredClone(graph);
	const { nodes, chains } = nextGraph;
	let changed = false;
	const existing = new Map(nodes.map((n) => [n.id, n]));
	const byText = new Map<string, Proposition>();
	function index(statement: string, node: Proposition) {
		const match = byText.get(statement);
		if (match && match !== node) throw new Error("Statement already belongs to a different proposition");
		byText.set(statement, node);
	}
	for (const node of nodes) {
		index(node.statement, node);
		for (const alias of node.aliases) index(alias, node);
	}

	// Register explicit links first so a new local key may use a paraphrase
	// introduced later in this same batch.
	const claims = new Map<string, { statement: string; source: string }>();
	for (const claim of batch.claims) {
		const key = field(claim.key, 128, "Claim key");
		if (claims.has(key)) throw new Error(`Duplicate claim key: ${key}`);
		const statement = field(claim.statement, 2000, "Statement").replace(/\s+/g, " ");
		const source = field(claim.source, 4096, "Source");
		claims.set(key, { statement, source });
		const node = existing.get(key);
		if (node) {
			if (node.retired) throw new Error(`Retired proposition: ${key}`);
			index(statement, node);
			if (statement !== node.statement && addUnique(node.aliases, statement, 32, "aliases")) changed = true;
		} else if (/^n_\d+$/.test(key)) {
			throw new Error(`Unknown proposition ID: ${key}`);
		}
	}

	const refs = new Map(nodes.map((n) => [n.id, n.id]));
	let next = graph.nextId ?? nodes.length + 1;
	for (const [key, { statement, source }] of claims) {
		let node = byText.get(statement);
		if (node?.retired) throw new Error(`Statement belongs to retired proposition: ${node.id}`);
		if (!node) {
			if (nodes.length >= 2000) throw new Error("Too many propositions (limit 2000)");
			while (existing.has(`n_${next}`)) next++;
			node = { id: `n_${next++}`, statement, aliases: [], sources: [] };
			nodes.push(node);
			index(statement, node);
		}
		if (addUnique(node.sources, source, 128, "sources")) changed = true;
		refs.set(key, node.id);
	}

	function resolve(key: string): string {
		const ref = field(key, 128, "Chain reference");
		const id = refs.get(ref);
		if (!id) throw new Error(`Unknown chain reference: ${ref}`);
		if (existing.get(id)?.retired) throw new Error(`Retired chain reference: ${ref}`);
		return id;
	}

	const argumentsByKey = new Map(chains.map((c) => [chainKey(c), c]));
	const review = new Map<string, Set<string>>();
	for (const input of batch.chains) {
		checkSize(input.premises, 32, "Premises");
		if (!input.premises.length) throw new Error("A chain needs at least one premise");
		const premises = [...new Set(Array.from(input.premises, resolve))];
		const conclusion = resolve(input.conclusion);
		if (premises.includes(conclusion)) throw new Error("A conclusion cannot be its own premise");
		const key = chainKey({ premises, conclusion });
		let chain = argumentsByKey.get(key);
		if (!chain) {
			if (chains.length >= 4000) throw new Error("Too many chains (limit 4000)");
			chain = { premises, conclusion, sources: [] };
			chains.push(chain);
			argumentsByKey.set(key, chain);
			changed = true;
			// A later argument can extend the reach of an earlier retirement.
			for (const premise of premises) {
				for (const cause of existing.get(premise)?.review ?? []) {
					const seeds = review.get(cause) ?? new Set<string>();
					seeds.add(conclusion);
					review.set(cause, seeds);
				}
			}
		} else if (!chain.previouslyUncited && (input.source !== undefined) !== !!chain.sources.length) {
			// Preserve independent uncited arguments regardless of import order.
			chain.previouslyUncited = true;
			changed = true;
		}
		if (
			input.source !== undefined &&
			addUnique(chain.sources, field(input.source, 4096, "Chain source"), 128, "sources")
		)
			changed = true;
	}
	if (review.size) {
		const edges = dependencies(currentGraph(nextGraph));
		for (const [cause, seeds] of review) flag(nodes, cause, downstream(edges, seeds));
	}
	if (graph.nextId !== undefined) nextGraph.nextId = next;
	if (changed) nextGraph.revision = (graph.revision ?? 0) + 1;
	return nextGraph;
}

/** Read projection only. Never rewrite an argument with fewer premises or a different claim. */
export function currentGraph(graph: Graph): Graph {
	const nodes = graph.nodes.filter((n) => !n.retired);
	const active = new Set(nodes.map((n) => n.id));
	const chains = graph.chains.filter(
		(c) =>
			!c.invalidated?.length &&
			active.has(c.conclusion) &&
			c.premises.length &&
			c.premises.every((p) => active.has(p)),
	);
	return { ...graph, nodes, chains };
}

// For impact analysis only, NOT inference: any one changed premise is enough
// to require another look at a jointly supported conclusion.
function dependencies(graph: Graph) {
	const edges = new Map<string, string[]>();
	for (const { premises, conclusion } of graph.chains) {
		for (const premise of premises) {
			const list = edges.get(premise) ?? [];
			list.push(conclusion);
			edges.set(premise, list);
		}
	}
	return edges;
}

function downstream(edges: Map<string, string[]>, roots: Iterable<string>) {
	const reached = new Set(roots);
	for (const id of reached) {
		for (const next of edges.get(id) ?? []) reached.add(next);
	}
	return reached;
}

function flag(nodes: Proposition[], cause: string, affected: Set<string>) {
	for (const node of nodes) {
		if (node.id !== cause && affected.has(node.id) && !node.review?.includes(cause)) {
			node.review ??= [];
			node.review.push(cause);
		}
	}
}

function invalidate(chains: Graph["chains"], id: string) {
	for (const chain of chains) {
		if (chain.conclusion !== id && !chain.premises.includes(id)) continue;
		chain.invalidated ??= [];
		chain.invalidated.push(id);
	}
}

/** Preserve the original sources and arguments. Replacement is a pointer, not an identity judgment. */
export function retire(graph: Graph, id: string, reason: string, replacement?: string): Graph {
	const next = structuredClone(graph);
	const node = next.nodes.find((n) => n.id === id);
	if (!node || node.retired) throw new Error("Choose an active proposition to retire");
	if (
		replacement !== undefined &&
		(replacement === id || !next.nodes.some((n) => n.id === replacement && !n.retired))
	) {
		throw new Error("Replacement must be a different active proposition");
	}

	const affected = downstream(dependencies(currentGraph(next)), [id]);
	flag(next.nodes, id, affected);
	next.revision = (graph.revision ?? 0) + 1;
	node.retired = { reason: field(reason, 240, "Reason"), revision: next.revision };
	if (replacement !== undefined) node.retired.replacement = replacement;
	invalidate(next.chains, id);
	return next;
}

/** Multiple independently reviewed passages belong to the same named document.
 * All non-library citations retain exact equality, including lesson locations. */
export function sourceGroup(source: string): string {
	return /^(Library · \S(?:.*\S)?) · passage \d+\/\d+$/s.exec(source)?.[1] ?? source;
}

/** Withdraw evidence, not identities shared with other sources. Keep referenced
 * orphans in history, invalidating whole arguments rather than dropping premises. */
export function removeSource(graph: Graph, source: string): Graph {
	const target = field(source, 4096, "Source");
	const next = structuredClone(graph);
	const matches = (s: string) => sourceGroup(s) === target;
	let changed = false;
	function strip(item: { sources: string[] }) {
		if (!item.sources.some(matches)) return false;
		item.sources = item.sources.filter((s) => !matches(s));
		changed = true;
		return !item.sources.length;
	}
	next.chains = next.chains.filter((c) => {
		if (!strip(c)) return true;
		if (!c.previouslyUncited) return false;
		delete c.previouslyUncited;
		return true;
	});
	const referenced = new Set(next.chains.flatMap((c) => [c.conclusion, ...c.premises]));
	const orphans = new Set<string>();
	const restored = new Map<string, Set<string>>();
	for (const node of next.nodes) {
		if (strip(node) && !node.retired) orphans.add(node.id);
		if (node.retired?.replacement) referenced.add(node.retired.replacement);
		if (node.verifications?.some((v) => matches(v.source))) {
			// A withdrawn independent check no longer clears that review.
			const checks = node.verifications.filter((v) => !matches(v.source));
			// Only the latest verification per cause can clear a later review.
			const latest = new Map<string, string>();
			for (const v of node.verifications) for (const cause of v.causes) latest.set(cause, v.source);
			for (const [cause, last] of latest)
				if (matches(last)) {
					const seeds = restored.get(cause) ?? new Set<string>();
					seeds.add(node.id);
					restored.set(cause, seeds);
					referenced.add(cause);
				}
			if (checks.length) node.verifications = checks;
			else delete node.verifications;
		}
		for (const id of node.review ?? []) referenced.add(id);
		for (const check of node.verifications ?? []) for (const id of check.causes) referenced.add(id);
	}
	if (!changed) throw new Error("Source no longer exists on this map");
	next.revision = (graph.revision ?? 0) + 1;
	const edges = dependencies(currentGraph(next));
	// Follow surviving arguments, stopping at an independently re-verified claim.
	const byId = new Map(next.nodes.map((n) => [n.id, n]));
	for (const [cause, reached] of restored) {
		for (const id of reached) {
			for (const child of edges.get(id) ?? []) {
				const node = byId.get(child);
				if (node?.verifications?.some((v) => v.causes.includes(cause)) && !node.review?.includes(cause)) continue;
				reached.add(child);
			}
		}
		flag(next.nodes, cause, reached);
	}
	const surviving = next.nodes.filter((n) => !orphans.has(n.id));
	for (const node of next.nodes) {
		if (!orphans.has(node.id) || !referenced.has(node.id)) continue;
		node.retired = { reason: "Last supporting source removed", revision: next.revision };
		flag(surviving, node.id, downstream(edges, [node.id]));
		invalidate(next.chains, node.id);
	}
	next.nodes = next.nodes.filter((n) => !orphans.has(n.id) || n.retired);
	if (next.nodes.length !== graph.nodes.length) {
		next.nextId = Math.max(graph.nextId ?? 1, ...graph.nodes.map((n) => Number(n.id.slice(2)) + 1));
	}
	return next;
}

// A second reference to the same citation from a different lesson isn't new evidence.
function citationKey(source: string) {
	return source
		.trim()
		.normalize()
		.replace(/\s+/g, " ")
		.replace(/ · [^·]*#\d+(?: through #\d+)?$/, "");
}

/** An editor checked this proposition independently. Neither its invalidated
 * arguments nor the conclusions that depend on it inherit that judgment. */
export function reverify(graph: Graph, id: string, source: string): Graph {
	const next = structuredClone(graph);
	const node = next.nodes.find((n) => n.id === id);
	if (!node || node.retired || !node.review?.length) throw new Error("Choose an active proposition needing review");
	const evidence = field(source, 4096, "Supporting evidence");
	const key = citationKey(evidence);
	const same = (s: string) => citationKey(s) === key;
	const causes = new Set(node.review);
	if (
		node.sources.some(same) ||
		next.nodes.some((n) => causes.has(n.id) && n.sources.some(same)) ||
		next.chains.some((c) => c.conclusion === id && c.sources.some(same))
	) {
		throw new Error("Cite fresh supporting evidence, not an existing source for this claim or its retired premises");
	}
	addUnique(node.sources, evidence, 128, "sources");
	next.revision = (graph.revision ?? 0) + 1;
	node.verifications ??= [];
	node.verifications.push({ revision: next.revision, source: evidence, causes: node.review });
	delete node.review;
	return next;
}

function tokens(text: string) {
	return text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

/** Rank by distinct token coverage. A literal ID or phrase wins ties; keep stable graph order otherwise. */
export function searchGraph(graph: Graph, query: string): Graph["nodes"] {
	const nodes = graph.nodes.filter((n) => !n.retired);
	const phrase = query.trim().toLowerCase();
	if (!phrase) return nodes;
	if (/^n_\d+$/.test(phrase)) return nodes.filter((n) => n.id === phrase);
	const terms = new Set(tokens(phrase));
	return nodes
		.map((node) => {
			const fields = [node.id, node.statement, ...node.aliases, ...node.sources];
			const found = new Set<string>();
			let literal = false;
			for (const field of fields) {
				if (field.toLowerCase().includes(phrase)) literal = true;
				for (const t of tokens(field)) if (terms.has(t)) found.add(t);
			}
			const score = 2 * found.size + Number(literal);
			return { node, score };
		})
		.filter((row) => row.score > 0)
		.sort((a, b) => b.score - a.score)
		.map((row) => row.node);
}

function pathKey(path: string) {
	return path
		.trim()
		.replaceAll("\\", "/")
		.replace(/^(?:\.\/)+/, "");
}

/** Match whole project paths, not filename substrings in prose. A changed
 * argument source calls its conclusion into question, not its premises. */
export function impacted(graph: Graph, paths: string[]): string[] {
	const changed = new Set(paths.map(pathKey).filter(Boolean));
	if (!changed.size) return [];
	const cites = (source: string) => {
		// "path:line @ revision · session #entry", or a bare file citation.
		const location = source.split(/\s+(?:@|·)\s+/, 1)[0] ?? "";
		return location
			.split(/,\s+/)
			.some((hop) => changed.has(pathKey(hop.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:-L?\d+)?)$/, ""))));
	};
	const active = currentGraph(graph);
	const roots = active.nodes.filter((n) => n.sources.some(cites)).map((n) => n.id);
	for (const chain of active.chains) if (chain.sources.some(cites)) roots.push(chain.conclusion);
	return [...downstream(dependencies(active), roots)];
}
