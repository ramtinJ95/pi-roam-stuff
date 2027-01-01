import assert from "node:assert/strict";
import { it } from "node:test";
import { advance, type LessonState, start } from "../lesson.ts";
import {
	emptyRecall,
	maxEntries,
	maxSources,
	parseRecall,
	type RecallBundle,
	type RecallEntry,
	recallEntries,
	revokeRecall,
	searchRecall,
} from "../recall.ts";
import { recallLimit } from "../recall-contract.ts";

const answer = "Retry\nReason: The cache miss evicts café records;\nwe need to fetch again.";
const question = "Which branch fires?";
const a: RecallEntry = { kind: "Answer", item: 1, question, answer };
const b: RecallEntry = {
	kind: "Discussion",
	item: 1,
	question: "Why does the guard skip I/O?",
	answer: "The first branch returns early.",
};
const source = { lesson: "lesson-private-id", title: "Lookups", entries: [a] };
const source2 = { lesson: "other-lesson", title: "Control flow", entries: [b] };
const bundle: RecallBundle = { project: "project-private-id", sources: [source, source2] };

it("uses the committed journal answer and original reasoning, not a reconstruction from a grade", () => {
	const asked = advance(start(), { revision: 0, action: "probe", question, options: ["End", "Retry"], correct: 2 }, 4);
	const done = advance(
		asked,
		{
			revision: 1,
			action: "evaluate",
			answer,
			mistake: "execution",
			verdict: "partial",
			feedback: "Do not export this judgment.",
		},
		7,
	);
	assert.deepEqual(recallEntries(done), [a]);
});

it("projects only completed Learn pairs, even from a full tutor snapshot", () => {
	const check = {
		kind: "problem",
		askedAt: 1,
		question,
		answer,
		solution: "SECRET solution",
		correct: 5,
		teaching: "SECRET teaching",
		source: "SECRET path",
		feedback: "SECRET judgment",
		options: ["SECRET option"],
		hints: ["SECRET hint"],
		completionBasis: "SECRET rationale",
		attempts: [{ answer: "First idea", feedback: "SECRET feedback" }],
	};
	const lesson = {
		...start(),
		goal: "SECRET goal",
		basis: "SECRET private diagnosis",
		passages: [{ entry: 8, topic: "SECRET", text: "SECRET model passage" }],
		asides: [{ ...b, at: 5, anchor: "SECRET", toolCall: "SECRET tool" }],
		history: [check],
		pending: { ...check, question: "SECRET pending", awaitingConfidence: { person: "SECRET", answer: "SECRET" } },
		work: [{ text: "SECRET Work transcript" }],
		rawTools: "SECRET arguments",
	};
	const entries = recallEntries(lesson);
	assert.deepEqual(entries, [{ kind: "Attempt", item: 1, question, answer: "First idea" }, a, b]);
	assert.doesNotMatch(JSON.stringify(entries), /SECRET|correct|toolCall|work|solution|topic/);
});

it("does not turn a reveal, dismissal or pending response into a learner answer", () => {
	const check = { kind: "problem", askedAt: 42, question, answer };
	const state: LessonState = {
		...start(),
		history: [
			{ ...check, revealed: true },
			{ ...check, dismissed: true },
		],
		pending: check,
	};
	assert.deepEqual(recallEntries(state), []);
});

it("requires a project and rejects extra fields, invalid shapes and non-Learn kinds even deep inside client JSON", () => {
	const encode = (entry: unknown) => JSON.stringify({ ...bundle, sources: [{ ...source, entries: [entry] }] });
	for (const bad of [
		"{",
		"null",
		"[]",
		JSON.stringify({ ...bundle, project: " " }),
		JSON.stringify({ ...bundle, person: "someone else" }),
		JSON.stringify({ ...bundle, sources: [{ ...source, snapshot: "PRIVATE" }] }),
		encode({ ...a, solution: "PRIVATE" }),
		encode({ ...a, answer: { tool: "PRIVATE" } }),
		encode({ ...a, kind: "Work" }),
		encode({ ...a, kind: "Tool" }),
		encode({ ...a, item: -1 }),
		encode({ ...a, answer: " " }),
		encode({ ...a, question: "x".repeat(4001) }),
		encode({ ...a, answer: "x".repeat(4001) }),
		encode({ ...a, ["__proto__"]: { value: "PRIVATE" } }),
	])
		assert.throws(() => parseRecall(bad), /^Error: Invalid Learn references\.$/);
	assert.deepEqual(parseRecall(JSON.stringify(bundle)), bundle);
});

it("bounds the stored copy and rejects duplicate lessons and duplicate item references", () => {
	for (const sources of [
		[source, source],
		[{ ...source, entries: [a, a] }],
		[{ ...source, entries: [] }],
		[{ ...source, entries: Array.from({ length: maxEntries + 1 }, (_, i) => ({ ...a, item: i + 1 })) }],
		Array.from({ length: maxSources + 1 }, (_, i) => ({ ...source, lesson: String(i) })),
	])
		assert.throws(() => parseRecall(JSON.stringify({ ...bundle, sources })));
	assert.throws(() => parseRecall(" ".repeat(recallLimit + 1)), /Choose fewer/);
});

it("searches only chosen pairs across lessons, matching Unicode and code literally while retaining the original text", () => {
	assert.deepEqual(searchRecall(bundle, "  CAFE\u0301    retry   "), [{ source: "Lookups", sourceNumber: 1, ...a }]);
	assert.deepEqual(searchRecall(bundle, "FLOW  i/o"), [{ source: "Control flow", sourceNumber: 2, ...b }]);
	assert.equal(searchRecall(bundle, "branch").length, 2);
	assert.deepEqual(searchRecall(bundle, ".*"), []);
	assert.deepEqual(searchRecall(bundle, "branch absent"), []);
	assert.deepEqual(searchRecall(bundle, " "), []);
	assert.deepEqual(searchRecall(bundle, source.lesson), []);
	assert.deepEqual(searchRecall(bundle, bundle.project), []);
	assert.doesNotMatch(JSON.stringify(searchRecall(bundle, "branch")), /private-id|other-lesson/);
});

it("opt-in is empty by default, copies don't sync, and revocation immediately removes hits without discarding other sources", () => {
	assert.deepEqual(searchRecall(emptyRecall(), "branch"), []);
	const original = structuredClone(bundle);
	const saved = parseRecall(JSON.stringify(original));
	original.sources[0].entries[0].answer = "newly added secret";
	assert.deepEqual(searchRecall(saved, "secret"), []);
	const after = revokeRecall(saved, source.lesson);
	assert.deepEqual(searchRecall(after, "retry"), []);
	assert.equal(searchRecall(after, "guard")[0].answer, b.answer);
	assert.deepEqual(revokeRecall(after, source2.lesson), emptyRecall());
});

it("caps search by count and text size, returning full quotations and preferring learner text", () => {
	const entries = Array.from({ length: 10 }, (_, i) => ({ ...a, item: i + 1 }));
	const many = { ...bundle, sources: [{ ...source, entries: [...entries, b] }] };
	const hits = searchRecall(many, "branch");
	assert.equal(hits.length, 5);
	assert.equal(hits[0].kind, "Discussion");
	const long = "x".repeat(4000);
	const results = searchRecall(
		{ ...bundle, sources: [{ ...source, entries: entries.map((e) => ({ ...e, question: long, answer: long })) }] },
		"xxx",
	);
	assert.equal(results.length, 1);
	assert.equal(results[0].answer, long);
});
