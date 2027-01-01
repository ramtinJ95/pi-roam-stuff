import assert from "node:assert/strict";
import test from "node:test";
import { currentGraph, emptyGraph, impacted, merge, retire, reverify, searchGraph } from "../graph.ts";

const claim = (key: string, statement: string, source = "lesson:1") => ({ key, statement, source });
const batch = {
	claims: [claim("a", "All squares are rectangles."), claim("b", "S is a square."), claim("c", "S is a rectangle.")],
	chains: [{ premises: ["a", "b"], conclusion: "c", source: "lesson:1" }],
};

test("joint premises stay together; independent arguments survive; replay is idempotent", () => {
	const graph = merge(emptyGraph(), batch);
	const [a, b, c] = graph.nodes.map((n) => n.id);
	assert.deepEqual(graph.chains, [{ premises: [a, b], conclusion: c, sources: ["lesson:1"] }]);
	assert.deepEqual(merge(graph, batch), graph);
	const next = merge(graph, {
		claims: [claim("a", "S has four right angles and is a quadrilateral.", "notes")],
		chains: [
			{ premises: [b!, a!, a!], conclusion: c!, source: "lesson:2" },
			{ premises: ["a"], conclusion: c!, source: "notes" },
		],
	});
	assert.deepEqual(next.chains, [
		{ premises: [a, b], conclusion: c, sources: ["lesson:1", "lesson:2"] },
		{ premises: [next.nodes[3]!.id], conclusion: c, sources: ["notes"] },
	]);
});

test("existing ID links preserve the original statement and union alias evidence", () => {
	const initial = merge(emptyGraph(), batch);
	const first = initial.nodes[0]!;
	const alias = "Every square is rectangular.";
	const linked = merge(initial, {
		claims: [claim("local", alias, "notes"), claim(first.id, alias, "lesson:2")],
		chains: [{ premises: ["local", initial.nodes[1]!.id], conclusion: initial.nodes[2]!.id }],
	});
	assert.equal(linked.nodes.length, 3);
	assert.deepEqual(linked.nodes[0], {
		...first,
		aliases: [alias],
		sources: ["lesson:1", "notes", "lesson:2"],
	});
	assert.deepEqual(
		linked.chains,
		initial.chains.map((c) => ({ ...c, previouslyUncited: true })),
	);
	assert.deepEqual(merge(linked, { claims: [claim("x", alias, "notes")], chains: [] }), linked);
});

test("isolated propositions deduplicate whitespace but preserve meaningful case", () => {
	const graph = merge(emptyGraph(), {
		claims: [claim("__proto__", "A = B"), claim("x", " A   = B "), claim("y", "a = b")],
		chains: [],
	});
	assert.deepEqual(
		graph.nodes.map((n) => n.statement),
		["A = B", "a = b"],
	);
});

test("merge never shares mutable arrays with inputs", () => {
	const input = structuredClone(batch);
	const initial = merge(emptyGraph(), input);
	const next = merge(initial, input);
	next.nodes[0]!.sources.push("extra");
	next.nodes[0]!.aliases.push("extra");
	next.chains[0]!.premises.pop();
	next.chains[0]!.sources.pop();
	assert.deepEqual(input, batch);
	assert.deepEqual(initial, merge(emptyGraph(), batch));
});

test("rejects malformed, incomplete or circular arguments atomically after resolving IDs", () => {
	const graph = merge(emptyGraph(), batch);
	const a = graph.nodes[0]!;
	for (const premises of [[], ["missing", a.id], [a.id, "same"]]) {
		assert.throws(() =>
			merge(graph, {
				claims: [claim("same", a.statement, "late")],
				chains: [{ premises, conclusion: premises.includes("same") ? a.id : graph.nodes[2]!.id }],
			}),
		);
	}
	assert.deepEqual(graph, merge(emptyGraph(), batch));
});

test("rejects ambiguous identities, unknown IDs, missing evidence and excessive input", () => {
	const graph = merge(emptyGraph(), batch);
	for (const claims of [
		[claim("x", "A"), claim("x", "B")],
		[claim(graph.nodes[0]!.id, graph.nodes[1]!.statement)],
		[claim("n_999", "Unlinked")],
		[claim("x", "A", " ")],
		[claim("x", " ".repeat(5))],
		[claim("x", "a".repeat(2001))],
		Array.from({ length: 129 }, (_, i) => claim(String(i), "x")),
	])
		assert.throws(() => merge(graph, { claims, chains: [] }));
});

test("node cap rejects growth without evicting evidence or preventing re-encounters", () => {
	let graph = emptyGraph();
	for (let i = 0; i < 2000; i += 100) {
		const claims = Array.from({ length: 100 }, (_, j) => claim(String(j), String(i + j)));
		graph = merge(graph, { claims, chains: [] });
	}
	assert.throws(() => merge(graph, { claims: [claim("x", "new")], chains: [] }), /2000/);
	const linked = merge(graph, { claims: [claim("x", "0", "again")], chains: [] });
	assert.equal(linked.nodes.length, 2000);
	assert.deepEqual(linked.nodes[0]!.sources, ["lesson:1", "again"]);
});

test("supersession preserves the whole argument and evidence, flagging only downstream claims", () => {
	const before = merge(emptyGraph(), {
		claims: [...batch.claims, claim("d", "S has parallel opposite sides."), claim("e", "S is a diamond.")],
		chains: [
			...batch.chains,
			{ premises: ["c"], conclusion: "d" },
			{ premises: ["d"], conclusion: "c" },
			{ premises: ["a"], conclusion: "b" },
		],
	});
	const next = retire(before, "n_2", "  Rechecked diagram. ", "n_5");
	assert.equal(before.revision, 1);
	assert.equal(next.revision, 2);
	assert.deepEqual(next.nodes[1], {
		...before.nodes[1],
		retired: { reason: "Rechecked diagram.", replacement: "n_5", revision: 2 },
	});
	assert.deepEqual(
		next.nodes.map((n) => n.review),
		[undefined, undefined, ["n_2"], ["n_2"], undefined],
	);
	assert.deepEqual(next.chains[0], { ...before.chains[0], invalidated: ["n_2"] });
	assert.deepEqual(next.chains[3], { ...before.chains[3], invalidated: ["n_2"] });
	assert.deepEqual(currentGraph(next).chains, before.chains.slice(1, 3));
	assert.deepEqual(
		currentGraph(next).nodes.map((n) => n.id),
		["n_1", "n_3", "n_4", "n_5"],
	);
	assert.equal(before.nodes[1]?.retired, undefined);
	assert.equal(before.nodes[2]?.review, undefined);
	const later = retire(next, "n_3", "Withdrawn");
	assert.deepEqual(later.nodes[3]?.review, ["n_2", "n_3"]);
	assert.deepEqual(later.chains[0]?.invalidated, ["n_2", "n_3"]);
	assert.deepEqual(currentGraph(later).chains, []);
});

test("invalid retirements and stale merge attempts fail atomically without reviving a claim", () => {
	const first = merge(emptyGraph(), batch);
	const graph = retire(merge(first, { claims: [claim("n_1", "Alias")], chains: [] }), "n_1", "Wrong scope");
	for (const id of ["n_1", "n_900"]) assert.throws(() => retire(graph, id, "reason"), /active/);
	for (const replacement of ["n_2", "n_1", "unknown", ""])
		assert.throws(() => retire(graph, "n_2", "reason", replacement), /Replacement/);
	for (const reason of [" ", "x".repeat(241)]) assert.throws(() => retire(graph, "n_2", reason), /Reason/);
	for (const c of [claim("n_1", "Changed"), claim("x", " Alias "), batch.claims[0]!]) {
		assert.throws(() => merge(graph, { claims: [claim("y", "new"), c], chains: [] }), /retired/i);
	}
	for (const [premise, conclusion] of [
		["n_1", "n_2"],
		["n_2", "n_1"],
	] as const) {
		assert.throws(() => merge(graph, { claims: [], chains: [{ premises: [premise], conclusion }] }), /retired/i);
	}
	assert.equal(graph.nodes.length, 3);
	assert.equal(graph.revision, 3);
	assert.deepEqual(graph.nodes[0]?.aliases, ["Alias"]);
});

test("review status reaches later arguments independent of order without merging history into active nodes", () => {
	const graph = retire(merge(emptyGraph(), batch), "n_1", "Scope changed");
	const more = {
		claims: [claim("x", "D"), claim("y", "E")],
		chains: [
			{ premises: ["x"], conclusion: "y" },
			{ premises: ["n_3"], conclusion: "x" },
		],
	};
	const extended = merge(graph, more);
	assert.deepEqual(
		extended.nodes.slice(-2).map((n) => n.review),
		[["n_1"], ["n_1"]],
	);
	assert.deepEqual(merge(extended, more), extended);
	assert.equal(extended.nodes[3]?.id, "n_4");
	assert.equal(extended.revision, 3);
	extended.nodes[0]!.retired!.reason = "Edited";
	extended.nodes[2]!.review!.pop();
	extended.chains[0]!.invalidated!.pop();
	assert.equal(graph.nodes[0]?.retired?.reason, "Scope changed");
	assert.deepEqual(graph.nodes[2]?.review, ["n_1"]);
	assert.deepEqual(graph.chains[0]?.invalidated, ["n_1"]);
});

test("publishing duplicates, aliases and new support never clears a review; explicit checks apply to one claim only", () => {
	const initial = merge(emptyGraph(), {
		claims: [...batch.claims, claim("d", "The diagonals of S are equal.")],
		chains: [...batch.chains, { premises: ["c"], conclusion: "d" }],
	});
	const flagged = retire(initial, "n_1", "Wrong scope");
	const support = {
		claims: [claim("x", batch.claims[2]!.statement), claim("n_3", "S is rectangular.", "new source")],
		chains: [{ premises: ["n_2"], conclusion: "x", source: "another argument" }],
	};
	const published = merge(flagged, support);
	assert.deepEqual(published.nodes[2]?.review, ["n_1"]);
	assert.deepEqual(merge(published, support), published);
	const checked = reverify(published, "n_3", " diagram.svg:20 @ v2 ");
	assert.equal(checked.revision, 4);
	assert.deepEqual(checked.nodes[2], {
		...initial.nodes[2],
		aliases: ["S is rectangular."],
		sources: ["lesson:1", "new source", "diagram.svg:20 @ v2"],
		verifications: [{ revision: 4, causes: ["n_1"], source: "diagram.svg:20 @ v2" }],
	});
	assert.deepEqual(checked.nodes[3]?.review, ["n_1"]);
	assert.deepEqual(checked.nodes[0], flagged.nodes[0]);
	assert.deepEqual(checked.chains, published.chains);
	assert.deepEqual(currentGraph(checked).chains, published.chains.slice(1));
	assert.deepEqual(impacted(checked, ["diagram.svg"]), ["n_3", "n_4"]);
	assert.deepEqual(merge(checked, support), checked);
	assert.deepEqual(published, merge(flagged, support));

	const again = retire(checked, "n_2", "Misread the label");
	assert.deepEqual(again.nodes[2]?.review, ["n_2"]);
	assert.deepEqual(again.nodes[3]?.review, ["n_1", "n_2"]);
	const latest = reverify(reverify(again, "n_3", "independent check"), "n_4", "measured lengths");
	assert.deepEqual(latest.nodes[2]?.verifications, [
		{ revision: 4, causes: ["n_1"], source: "diagram.svg:20 @ v2" },
		{ revision: 6, causes: ["n_2"], source: "independent check" },
	]);
	assert.deepEqual(latest.nodes[3]?.verifications?.[0]?.causes, ["n_1", "n_2"]);
	assert.equal(checked.nodes[2]?.verifications?.length, 1);
});

test("re-verification rejects stale targets, reused support and missing or oversized evidence atomically", () => {
	const g = retire(
		merge(emptyGraph(), {
			claims: [
				claim("a", "A", "withdrawn source"),
				claim("b", "B"),
				claim("c", "C", "proof.ts:6 @ old · lesson #7 through #9"),
			],
			chains: batch.chains,
		}),
		"n_1",
		"Refuted",
	);
	const snapshot = structuredClone(g);
	for (const id of ["n_1", "n_2", "n_99"]) assert.throws(() => reverify(g, id, "new"), /active/);
	for (const source of [" ", "x".repeat(4097)]) assert.throws(() => reverify(g, "n_3", source), /evidence/);
	for (const source of [" lesson:1 ", "withdrawn source", "proof.ts:6   @ old", "proof.ts:6 @ old · other #1"]) {
		assert.throws(() => reverify(g, "n_3", source), /fresh/);
	}
	const checked = reverify(g, "n_3", "proof.ts:6 @ new");
	assert.throws(() => reverify(checked, "n_3", "another"), /review/);
	assert.throws(() => reverify(retire(g, "n_3", "Also wrong"), "n_3", "new"), /active/);
	assert.deepEqual(g, snapshot);
	g.nodes[2]!.sources = Array.from({ length: 128 }, (_, i) => String(i));
	assert.throws(() => reverify(g, "n_3", "extra"), /128/);
	assert.deepEqual(g.nodes[2]?.review, ["n_1"]);
});

test("legacy map revisions advance on new aliases, new evidence, and chains but not replays", () => {
	const { nodes, chains } = merge(emptyGraph(), batch);
	const alias = merge({ nodes, chains }, { claims: [claim("n_1", "Equivalent")], chains: [] });
	assert.equal(alias.revision, 1);
	const added = merge(alias, { claims: [], chains: [{ premises: ["n_2"], conclusion: "n_3" }] });
	assert.equal(added.revision, 2);
	const record = { claims: [], chains: [{ premises: ["n_2"], conclusion: "n_3", source: "new" }] };
	const linked = merge(added, record);
	assert.equal(linked.revision, 3);
	assert.deepEqual(merge(linked, record), linked);
	assert.deepEqual(currentGraph({ ...linked, nodes: nodes.slice(1) }).chains, [linked.chains[1]]);
});

test("map query ranks distinct terms across aliases, sources and statements, skipping retired claims", () => {
	const initial = merge(emptyGraph(), {
		claims: [
			claim("x", "The cache loads."),
			claim("y", "Cache misses fail.", "src/lookup.ts:2"),
			claim("z", "Cache hit"),
		],
		chains: [],
	});
	const graph = retire(merge(initial, { claims: [claim("n_2", "Déjà vu")], chains: [] }), "n_3", "stale");
	const find = (query: string) => searchGraph(graph, query).map((n) => n.id);
	assert.deepEqual(find(" DÉJÀ Cache cache "), ["n_2", "n_1"]);
	assert.deepEqual(find("lookup"), ["n_2"]);
	assert.deepEqual(find("N_1"), ["n_1"]);
	assert.deepEqual(find("n_3"), []);
	assert.deepEqual(find("hit"), []);
	assert.deepEqual(find("   "), ["n_1", "n_2"]);
});

test("changed paths match whole cited files, propagate to dependents and ignore invalidated evidence", () => {
	const graph = merge(emptyGraph(), {
		claims: [
			claim("a", "P", "./src/my file.ts:19 @ b2f · session #32"),
			claim("b", "Q", "test/src/my file.ts:19"),
			claim("c", "R", "src/my file.tsx:19"),
			claim("d", "S", "lib/types.ts#L1-L2"),
		],
		chains: [
			{ premises: ["a", "b"], conclusion: "c", source: "src/proof.ts:7-8 @ old" },
			{ premises: ["c"], conclusion: "d" },
		],
	});
	assert.deepEqual(impacted(graph, ["src/my file.ts", "src/my file.ts"]), ["n_1", "n_3", "n_4"]);
	assert.deepEqual(impacted(graph, ["src\\proof.ts"]), ["n_3", "n_4"]);
	assert.deepEqual(impacted(graph, ["lib/types.ts"]), ["n_4"]);
	assert.deepEqual(impacted(graph, ["", "file.ts", "src/my file", "src/My file.ts"]), []);
	assert.deepEqual(impacted(retire(graph, "n_1", "Out of date"), ["src/my file.ts", "src/proof.ts"]), []);
});
test("a later trace hop can invalidate reasoning too", () => {
	const g = merge(emptyGraph(), {
		claims: [claim("a", "Guard skips retry.", "x.ts:1, retry.ts:3 @ v1 · lesson #4")],
		chains: [],
	});
	assert.deepEqual(impacted(g, ["retry.ts"]), ["n_1"]);
});
