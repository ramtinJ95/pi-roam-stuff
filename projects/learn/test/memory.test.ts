import assert from "node:assert/strict";
import { it } from "node:test";
import { advance, start } from "../lesson.ts";
import { compact, emptyMemory, eventFor, type ReviewEvent, record, review, reviewPrompt } from "../memory.ts";

const hour = 3_600_000;
const day = 24 * hour;
const base: ReviewEvent = {
	id: "session:1",
	at: 0,
	kind: "problem",
	topic: "Eviction",
	outcome: "sound",
	hints: 0,
	confidence: "high",
};
const memory = (...checks: Partial<ReviewEvent>[]) =>
	checks.map((e, i) => ({ ...base, id: `session:${i}`, ...e })).reduce(record, emptyMemory());

it("projects only labelled resolution metadata, including mistakes before hints", () => {
	const q = {
		askedAt: 4,
		kind: "problem",
		topic: "  Cache   expiry ",
		question: "private question",
		answer: "private learner answer",
		feedback: "private feedback",
		solution: "private solution",
		hints: ["private hint", "another"],
		attempts: [{ answer: "private", feedback: "private", verdict: "partial" as const }],
		revealed: true,
		verdict: "unsure" as const,
		trace: {
			revision: "abc",
			scenario: "private",
			evidence: "source" as const,
			hops: [{ at: "private:1", effect: "private" }],
			observable: "private",
			verification: "private",
		},
	};
	const s = { ...start(), goal: "private goal", history: [q] };
	const event = eventFor(s, "s", 5, 123);
	assert.deepEqual(event, {
		id: "s:5",
		at: 123,
		kind: "problem",
		topic: "Cache expiry",
		outcome: "revealed",
		confidence: "unknown",
		hints: 2,
		priorMistakes: 1,
		revision: "abc",
	});
	assert.equal(eventFor(start(), "s", 5, 123), undefined);
	assert.equal(eventFor({ ...s, pending: q }, "s", 5, 123), undefined);
	assert.equal(eventFor(s, "s", 4, 123), undefined);
	assert.equal(eventFor({ ...s, history: [{ ...q, topic: undefined }] }, "s", 5, 123), undefined);
	assert.equal(
		eventFor({ ...s, history: [{ ...q, revealed: false, dismissed: true }] }, "s", 5, 123)?.outcome,
		"dismissed",
	);
	const [row] = review(record(emptyMemory(), event), 123);
	assert.equal(row.mistakes, 1);
	assert.equal(row.hints, 2);
	assert.equal(row.dueAt, 123 + hour / 6);
});

it("keeps practice hints out of the log until a conclusion or reveal", () => {
	const practice = advance(start(), { revision: 0, action: "practice" }, 1);
	const problem = advance(
		practice,
		{ revision: 1, action: "problem", topic: "Eviction", question: "What leaves?", solution: "Oldest" },
		2,
	);
	const hinted = advance(
		problem,
		{ revision: 2, action: "hint", answer: "Latest", verdict: "miss", feedback: "Check insertion order" },
		3,
	);
	assert.equal(eventFor(hinted, "s", 3, 10), undefined);
	const solved = advance(
		hinted,
		{ revision: 3, action: "conclude", verdict: "sound", answer: "Oldest", confidence: "high", feedback: "Yes" },
		4,
	);
	const event = eventFor(solved, "s", 4, 20);
	assert.ok(event);
	const [row] = review(record(emptyMemory(), event), 20);
	assert.equal(row.mistakes, 1);
	assert.equal(row.hints, 1);
	assert.equal(row.weak, true);
	const revealed = advance(hinted, { revision: 3, action: "reveal", feedback: "Oldest" }, 4);
	assert.equal(eventFor(revealed, "s", 4, 20)?.outcome, "revealed");
});

it("is immutable, session-aware and idempotent on retries; late arrivals replay chronologically", () => {
	const initial = emptyMemory();
	const m = record(initial, { ...base, at: day });
	assert.equal(initial.events.length, 0);
	assert.equal(record(m, { ...base, at: day + 1 }), m);
	const next = record(m, { ...base, id: "other:1", topic: "eviction", outcome: "miss" });
	assert.equal(m.events.length, 1);
	assert.equal(next.events.length, 2);
	const rows = review(next, day);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].mistakes, 1);
	assert.equal(rows[0].attempts, 2);
	assert.equal(rows[0].weak, false);
	assert.deepEqual(review(emptyMemory(), day), []);
});

it("dismissals neither create review work nor overwrite earlier evidence", () => {
	assert.deepEqual(review(memory({ outcome: "dismissed" }), 0), []);
	assert.deepEqual(
		review(memory({ outcome: "miss" }, { outcome: "dismissed", at: day }), day),
		review(memory({ outcome: "miss" }), day),
	);
});

it("prioritizes confident errors, then other mistakes and doubts before routine reviews", () => {
	const m = memory(
		{},
		{ topic: "A", outcome: "partial" },
		{ topic: "B", outcome: "miss", at: day },
		{ topic: "C", outcome: "unsure" },
		{ topic: "D", hints: 1, at: day },
		{ topic: "E", at: day },
	);
	assert.deepEqual(
		review(m, day).map((r) => r.topic),
		["B", "A", "C", "Eviction", "D", "E"],
	);
	assert.deepEqual(
		compact(m, day).map((r) => r.topic),
		["B", "A", "C", "Eviction", "D"],
	);
	assert.doesNotMatch(JSON.stringify(compact(m, day)), /session:/);
	for (const assisted of [{ hints: 1 }, { confidence: "low" as const }]) {
		const [r] = review(memory(assisted), hour - 1);
		assert.equal(r.due, false);
		assert.equal(r.weak, true);
		assert.equal(r.dueAt, hour);
	}
});

it("spaces only independent transfer, not rapid repeats, recall, prediction or uncalibrated success", () => {
	const m = memory(
		{},
		{ at: hour },
		{ kind: "predict", at: day },
		{ kind: "recall", at: day },
		{ confidence: "unknown", at: day },
	);
	assert.deepEqual(compact(memory({}), day - 1), []);
	assert.equal(review(m, day)[0].dueAt, day);
	const after = record(m, { ...base, id: "repeat", at: day });
	assert.equal(review(after, day)[0].dueAt, 4 * day);
	assert.equal(review(after, 4 * day)[0].due, true);
	const later = record(after, { ...base, id: "next", at: 4 * day });
	assert.equal(review(later, 4 * day)[0].dueAt, 11 * day);
	assert.equal(
		review(record(later, { ...base, id: "oops", at: 5 * day, outcome: "miss" }), 5 * day)[0].intervalDays,
		0,
	);
	assert.equal(review(memory({ outcome: "miss" }, { kind: "predict" }), 0)[0].weak, true);
});

it("starts a fresh interval on a changed revision and drafts a new code prediction", () => {
	const m = memory({ revision: "v1" }, { revision: "v1", at: day }, { revision: "v2", at: 4 * day });
	const [row] = review(m, 4 * day);
	assert.equal(row.revision, "v2");
	assert.equal(row.intervalDays, 1);
	assert.match(reviewPrompt(row), /^Start practice\. Code walkthrough:.*Eviction.*current code.*predict.*Wait/);
	assert.match(
		reviewPrompt(review(memory({ outcome: "miss" }), 0)[0]),
		/^Start practice\..*one premise.*first missing link/,
	);
});

it("bounds the persisted log and model context", () => {
	const m = memory(...Array.from({ length: 1030 }, (_, at) => ({ at, topic: `topic ${at}` })));
	assert.equal(m.events.length, 1024);
	assert.equal(m.events[0].at, 6);
	assert.equal(compact(m, day * 2).length, 6);
});
