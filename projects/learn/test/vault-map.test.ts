import assert from "node:assert/strict";
import test from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import { emptyGraph, merge, removeSource } from "../graph.ts";
import { passageLimit, selectedBatch, sourceList } from "../library.ts";
import { checkEvidence, type Selection, vaultCitation, vaultReference, verifySelection } from "../vault-map.ts";

const excerpt = "🔬 Force equals mass times acceleration.";
const note = {
	id: "doc:abc-123",
	space: "private-session",
	path: "hidden/Topic.md",
	title: "Secret topic",
	content: ["Private header", excerpt, "Private appendix"].join("\n"),
	updatedAt: 1700000000000 as EpochMs,
};
const newer = { ...note, updatedAt: (note.updatedAt + 1) as EpochMs };
const captured: Selection = { note, excerpt, revision: 7 };
const label = "Physics · motion";

test("live Vault references round-trip with a readable label and stable ID but no excerpt, unselected text, title or location", async () => {
	const citation = await vaultCitation(note, label, excerpt);
	assert.ok(citation.includes(label));
	assert.ok(citation.includes(note.id));
	assert.doesNotMatch(citation, /Force|Private|Secret|hidden|private-session/);
	const ref = vaultReference(citation);
	assert.ok(ref);
	assert.equal(ref.id, note.id);
	assert.equal(ref.updatedAt, note.updatedAt);
	assert.equal(ref.range?.length, excerpt.length);
	assert.equal(ref.range?.start, note.content.indexOf(excerpt));
	assert.equal(await checkEvidence(ref, note), "match");
	assert.equal(await checkEvidence(ref, newer), "changed");
	// A body edit need not bump Vault's touchedAt.
	assert.equal(await checkEvidence(ref, { ...note, content: note.content.replace("mass", "time") }), "changed");
	assert.equal(await checkEvidence(ref, { ...note, content: "" }), "changed");
	await assert.rejects(checkEvidence(ref, { ...note, id: "doc:replacement" }), /unavailable/);
	// No fingerprint of the original unselected appendix.
	assert.equal(
		await vaultCitation({ ...note, content: note.content.replace("appendix", "other") }, label, excerpt),
		citation,
	);
});

test("redaction or paraphrase never fingerprints the original; no false match", async () => {
	const redacted = "Force equals [redacted].";
	const citation = await vaultCitation(note, label, redacted);
	assert.ok(citation.endsWith(" · manual"));
	const ref = vaultReference(citation)!;
	assert.equal(ref.range, undefined);
	assert.equal(await checkEvidence(ref, note), "manual");
	assert.equal(await checkEvidence(ref, newer), "changed");
	assert.doesNotMatch(citation, /redacted|Force|Private/);
});

test("stale data, deselection or revoked access mid-read and a changed map revision block both steps", () => {
	assert.doesNotThrow(() => verifySelection(captured, structuredClone(captured), structuredClone(note)));
	for (const change of [
		{ content: `${note.content}.` },
		{ space: "another-project" },
		{ path: "another.md" },
		{ title: "Edited" },
		{ id: "doc:copy" },
		{ updatedAt: newer.updatedAt },
	]) {
		const moved = { ...note, ...change };
		assert.throws(() => verifySelection(captured, captured, moved), /selection changed/);
		assert.throws(() => verifySelection(captured, { ...captured, note: moved }, note), /selection changed/);
	}
	assert.throws(
		() => verifySelection(captured, { ...captured, excerpt: "Redacted again" }, note),
		/selection changed/,
	);
	assert.throws(() => verifySelection(captured, undefined, note), /map changed/);
	assert.throws(() => verifySelection(captured, { ...captured, revision: 8 }, note), /map changed/);
});

test("malformed map sources are not interpreted as live Vault requests", async () => {
	const valid = await vaultCitation(note, label, excerpt);
	for (const invalid of [
		`Library · ${valid}`,
		`${valid} extra`,
		valid.replace(note.id, ""),
		valid.replace(note.id, "doc:x\nmisleading"),
		valid.replace(note.id, "https://wrong"),
		valid.replace(label, "\u202eWrong"),
		valid.replace(new Date(note.updatedAt).toISOString(), "yesterday"),
		valid.replace(/:\d+:[a-f0-9]+$/, ":99999:aaaaaaaaaaaaaaaaaaaaaaaa"),
	]) {
		assert.equal(vaultReference(invalid), undefined);
	}
	for (const invalid of ["", "   ", "\u202eHidden", "x".repeat(241)])
		await assert.rejects(vaultCitation(note, invalid, excerpt), /label/);
	for (const invalid of [" ", "x".repeat(passageLimit + 1)])
		await assert.rejects(vaultCitation(note, label, invalid), /excerpt/);
	await assert.rejects(vaultCitation({ ...note, id: "x".repeat(769) }, label, excerpt), /ID/);
});

test("only reviewed evidence reaches the map; withdrawal affects the exact citation, not other versions", async () => {
	const first = await vaultCitation(note, label, excerpt);
	const second = await vaultCitation(newer, label, excerpt);
	const batch = {
		claims: [
			{ key: "a", statement: "F = ma", source: "Private placeholder" },
			{ key: "b", statement: "m = 1", source: "Private placeholder" },
			{ key: "c", statement: "F = a", source: "Private placeholder" },
			{ key: "d", statement: "Unselected", source: "Private placeholder" },
		],
		chains: [{ premises: ["a", "b"], conclusion: "c", source: "Private placeholder" }],
	};
	const selected = selectedBatch(batch, first, new Set(["a", "b", "c"]), new Set([0]));
	const partial = selectedBatch(batch, second, new Set(["a", "c"]), new Set([0]));
	const graph = merge(merge(emptyGraph(), selected), partial);
	assert.doesNotMatch(JSON.stringify(graph), /Private|Secret|Unselected|Force/);
	assert.deepEqual(graph.chains[0]?.sources, [first]);
	assert.deepEqual(sourceList(graph), [first, second]);
	const before = structuredClone(graph);
	await checkEvidence(vaultReference(first)!, newer);
	assert.deepEqual(graph, before);
	const remaining = removeSource(graph, first);
	assert.deepEqual(sourceList(remaining), [second]);
	assert.deepEqual(
		remaining.nodes.map((n) => n.statement),
		["F = ma", "F = a"],
	);
	assert.deepEqual(remaining.chains, []);
});
