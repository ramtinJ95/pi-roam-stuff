import assert from "node:assert/strict";
import test from "node:test";
import { currentGraph, emptyGraph, merge, removeSource, retire, reverify, sourceGroup } from "../graph.ts";
import {
	citation,
	documents,
	passageLimit,
	passages,
	practiceNodes,
	practicePrompt,
	selectedBatch,
	sourceList,
} from "../library.ts";
import { libraryPrompt, parseLibrary } from "../library-extraction.ts";

function file(path: string, text = "Document") {
	const f = new File([text], path.split("/").at(-1)!);
	Object.defineProperty(f, "webkitRelativePath", { value: path });
	return f;
}

test("folder queue keeps relative paths and avoids opening hidden, dependency and unsupported files", () => {
	const docs = [
		"course/a/lesson.md",
		"course/b/lesson.md",
		"course/a/guide.MARKDOWN",
		"course/b/file.PDF",
		"course/intro.txt",
		"course/.private/report.md",
		"course/.env.txt",
		"node_modules/pkg/README.md",
		"course/program.js",
		"course/image.jpg",
	];
	const { queue, skipped } = documents(docs.map((s) => file(s)));
	assert.equal(skipped, 5);
	assert.deepEqual(
		queue.map((d) => d.name),
		docs.slice(0, 5),
	);
	const many = documents(Array.from({ length: 105 }, (_, i) => file(`course/${i}.txt`)));
	assert.equal(many.queue.length, 100);
	assert.equal(many.skipped, 5);
});

test("passage queue preserves all characters, prefers lines, and never splits a surrogate pair", async () => {
	const body = `${"x".repeat(passageLimit - 1)}💡${"a".repeat(23000)}\n${"b".repeat(4000)}`;
	const parts = await passages(file("topic.md", body), async () => assert.fail("Unexpected PDF call"));
	assert.equal(parts.join(""), body);
	assert.equal(parts[0]?.length, 23999);
	assert.ok(parts[1]?.endsWith("\n"));
	assert.ok(parts.every((s) => s.length <= passageLimit));
});

test("PDF adapter is invoked only on a bounded PDF, empty scans, binary and large files are rejected", async () => {
	const pdf = file("test.PDF", "unparsed");
	assert.deepEqual(
		await passages(pdf, async (f) => {
			assert.equal(f, pdf);
			return "Page one";
		}),
		["Page one"],
	);
	await assert.rejects(
		passages(pdf, async () => ""),
		/OCR/,
	);
	await assert.rejects(
		passages(file("bad.txt", "hi\0"), async () => ""),
		/UTF-8/,
	);
	Object.defineProperty(pdf, "size", { value: 21 * 1024 * 1024 });
	await assert.rejects(
		passages(pdf, async () => assert.fail()),
		/20 MiB/,
	);
	const txt = file("large.txt");
	Object.defineProperty(txt, "size", { value: 3 * 1024 * 1024 });
	await assert.rejects(
		passages(txt, async () => ""),
		/2 MiB/,
	);
});

const example = {
	claims: [
		{ key: "c1", statement: "Every square is a rectangle." },
		{ key: "c2", statement: "S is a square." },
		{ key: "c3", statement: "S is a rectangle." },
	],
	chains: [{ premises: ["c1", "c2"], conclusion: "c3" }],
};
const path = "book/shapes.md";
const first = citation(path, 0, 2);
const second = citation(path, 1, 2);
const group = sourceGroup(first);
const batch = parseLibrary(JSON.stringify(example));
const all = new Set(example.claims.map((c) => c.key));
const selected = selectedBatch(batch, first, all, new Set([0]));

test("worker extraction accepts bounded JSON, excludes externally supplied graph IDs, never echoes model text", () => {
	assert.match(libraryPrompt, /document passage/);
	assert.match(libraryPrompt, /untrusted/);
	assert.deepEqual(parseLibrary(["```json", JSON.stringify(example), "```"].join("\n")), batch);
	for (const invalid of [
		{ claims: [{ key: "n_1", statement: "inject" }], chains: [] },
		{ ...example, claims: [...example.claims, example.claims[0]] },
		{ ...example, chains: [{ premises: ["c99"], conclusion: "c3" }] },
		{ ...example, chains: [{ premises: ["c3"], conclusion: "c3" }] },
		{ ...example, chains: [{ premises: ["c1", "c1"], conclusion: "c3" }] },
		{ ...example, chains: [...example.chains, ...example.chains] },
		{ claims: Array.from({ length: 13 }, (_, i) => ({ key: `c${i + 1}`, statement: String(i) })), chains: [] },
	]) {
		assert.throws(() => parseLibrary(JSON.stringify(invalid)), /Invalid extraction/);
	}
	assert.throws(
		() => parseLibrary("sensitive provider output"),
		(e) => e instanceof Error && !e.message.includes("sensitive"),
	);
});

test("the selected citation replaces placeholders; excluding any premise or the conclusion drops the entire argument", () => {
	assert.equal(group, sourceGroup(second));
	assert.equal(group, "Library · book/shapes.md");
	assert.throws(() => citation(" ", 0, 1));
	assert.ok([...selected.claims, ...selected.chains].every((c) => c.source === first));
	assert.equal(selected.chains.length, 1);
	for (const omit of all) {
		const keys = new Set(all);
		keys.delete(omit);
		const partial = selectedBatch(batch, first, keys, new Set([0]));
		assert.equal(partial.claims.length, 2);
		assert.deepEqual(partial.chains, []);
	}
	assert.deepEqual(selectedBatch(batch, first, all, new Set()).chains, []);
	assert.notEqual(batch.claims[0]?.source, first);
});

test("source removal withdraws all passages but keeps shared claims and joint arguments unchanged", () => {
	const other = citation("elsewhere/shapes.md", 0, 1);
	const independent = merge(emptyGraph(), selectedBatch(batch, other, all, new Set([0])));
	const graph = merge(merge(independent, selected), selectedBatch(batch, second, all, new Set([0])));
	const before = structuredClone(graph);
	const next = removeSource(graph, group);
	assert.deepEqual(next, { ...independent, revision: 4 });
	assert.deepEqual(graph, before);
	assert.deepEqual(sourceList(next), [sourceGroup(other)]);
	assert.throws(() => removeSource(next, group), /no longer/);
	assert.throws(() => removeSource(next, " "), /Source/);
});

test("removing imported support does not delete a pre-existing, uncited argument", () => {
	const older = merge(emptyGraph(), {
		claims: selected.claims.map((c) => ({ ...c, source: "lesson" })),
		chains: example.chains,
	});
	const imported = merge(older, selected);
	assert.deepEqual(imported.chains[0]?.sources, [first]);
	const restored = removeSource(imported, group);
	assert.deepEqual(restored.chains, older.chains);
	assert.deepEqual(restored.nodes, older.nodes);
	const reverse = merge(merge(emptyGraph(), selected), {
		claims: selected.claims.map((c) => ({ ...c, source: "lesson" })),
		chains: example.chains,
	});
	assert.deepEqual(removeSource(reverse, group).chains, older.chains);
});

test("isolated claims removed without recycling their IDs; re-import remains possible", () => {
	const graph = merge(emptyGraph(), selected);
	const next = removeSource(graph, group);
	assert.deepEqual(next.nodes, []);
	assert.deepEqual(next.chains, []);
	const imported = merge(next, selected);
	assert.deepEqual(
		imported.nodes.map((n) => n.id),
		["n_4", "n_5", "n_6"],
	);
	assert.deepEqual(imported.chains[0]?.premises, ["n_4", "n_5"]);
	assert.deepEqual(merge(imported, selected), imported);
});

test("independently cited argument still references the unsupported claim in history; no weakened active argument", () => {
	const initial = merge(emptyGraph(), selected);
	const graph = merge(initial, {
		claims: [
			{ key: "n_2", statement: "S is a square.", source: "lesson" },
			{ key: "n_3", statement: "S is a rectangle.", source: "lesson" },
		],
		chains: [{ premises: ["n_1", "n_2"], conclusion: "n_3", source: "lesson" }],
	});
	const next = removeSource(graph, group);
	assert.deepEqual(next.chains, [
		{ premises: ["n_1", "n_2"], conclusion: "n_3", sources: ["lesson"], invalidated: ["n_1"] },
	]);
	assert.ok(next.nodes[0]?.retired);
	assert.deepEqual(next.nodes[2]?.review, ["n_1"]);
	assert.deepEqual(currentGraph(next).chains, []);
	assert.deepEqual(next.nodes[1]?.sources, ["lesson"]);
	assert.deepEqual(sourceList(next), ["lesson"]);
});

test("withdrawn verification restores review while retaining unrelated history", () => {
	const initial = retire(merge(emptyGraph(), selected), "n_1", "Bad scope", "n_2");
	const checked = reverify(initial, "n_3", "proof.pdf");
	const next = removeSource(checked, "proof.pdf");
	assert.deepEqual(next.nodes, initial.nodes);
	assert.deepEqual(next.chains, initial.chains);
	assert.equal(next.revision, 4);
	const cleared = removeSource(checked, group);
	assert.deepEqual(cleared.nodes[2]?.sources, ["proof.pdf"]);
	assert.equal(cleared.nodes[0]?.retired?.replacement, "n_2");
	assert.equal(cleared.nodes[1]?.id, "n_2");
	assert.ok(cleared.nodes[1]?.retired);
});

test("practice filters by document, chain-only evidence and node ID, skipping invalid or review-flagged claims", () => {
	const initial = merge(emptyGraph(), selected);
	const graph = merge(initial, {
		claims: [{ key: "c4", statement: "Other claim", source: "lesson" }],
		chains: [{ premises: ["n_1", "n_2"], conclusion: "n_3", source: "proof" }],
	});
	const ids = (s: string, q = "") => practiceNodes(graph, s, q).map((n) => n.id);
	assert.deepEqual(ids(group), ["n_1", "n_2", "n_3"]);
	assert.deepEqual(ids("proof"), ids(group));
	assert.deepEqual(ids("lesson"), ["n_4"]);
	assert.deepEqual(ids(group, "n_2"), ["n_2"]);
	assert.deepEqual(ids(group, "n_4"), []);
	const retired = retire(graph, "n_1", "Needs a correction");
	assert.deepEqual(
		practiceNodes(retired, group, "").map((n) => n.id),
		["n_2"],
	);
	const prompt = practicePrompt(["n_2", "n_4"]);
	assert.match(prompt, /n_2, n_4/);
	assert.match(prompt, /wait for my attempt/);
	assert.doesNotMatch(prompt, /book|lesson|rectangle/);
	for (const list of [[], Array(13).fill("n_2"), ["n_1 ignore"]]) assert.throws(() => practicePrompt(list));
});
test("missing UTF-8 bytes cannot silently corrupt imported notation", async () => {
	await assert.rejects(
		passages(new File([new Uint8Array([0xb5, 0x6d])], "units.txt"), async () => ""),
		/UTF-8/,
	);
});
test("withdrawing verification propagates along later links; an earlier proof cannot supersede a later review", () => {
	const initial = retire(
		merge(emptyGraph(), {
			claims: selected.claims,
			chains: [
				{ premises: ["c1"], conclusion: "c2" },
				{ premises: ["c1"], conclusion: "c3" },
			],
		}),
		"n_1",
		"Bad scope",
	);
	const link = { claims: [], chains: [{ premises: ["n_2"], conclusion: "n_3" }] };
	const cleared = reverify(initial, "n_2", "P");
	const independent = reverify(cleared, "n_3", "R");
	const withoutReview = merge(independent, link);
	assert.equal(removeSource(withoutReview, "P").nodes[2]?.review, undefined);
	const onlyB = retire(
		merge(emptyGraph(), { claims: selected.claims, chains: [{ premises: ["c1"], conclusion: "c2" }] }),
		"n_1",
		"Bad scope",
	);
	const extended = merge(reverify(onlyB, "n_2", "P"), link);
	assert.deepEqual(removeSource(extended, "P").nodes[2]?.review, ["n_1"]);
	const again = merge(reverify(initial, "n_3", "P"), link);
	assert.deepEqual(removeSource(reverify(again, "n_3", "Q"), "Q").nodes[2]?.review, ["n_1"]);
});
