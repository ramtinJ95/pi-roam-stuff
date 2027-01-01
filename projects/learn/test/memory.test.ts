import assert from "node:assert/strict";
import { it } from "node:test";
import { type Check, start } from "../lesson.ts";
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

it("keeps all five diagnoses but no transcript, including attempts before a solve or abandonment", () => {
	const pending: Check = {
		kind: "problem",
		topic: "Eviction",
		askedAt: 8,
		mode: "composition",
		surface: " cache  writes ",
		question: "private question",
		solution: "private key",
		clarification: "private aside",
		hints: ["private hint"],
		rung: 0,
		attempts: (["cue", "structural", "execution", "discrimination", "careless", "execution"] as const).map(
			(mistake) => ({
				answer: "private answer",
				feedback: "private nudge",
				mistake,
				verdict: mistake === "cue" ? "unsure" : "miss",
			}),
		),
	};
	assert.equal(eventFor({ ...start(), pending }, "s", 8, 10), undefined);
	const solved = {
		...start(),
		history: [
			{
				...pending,
				mistake: "execution" as const,
				outcome: "solvedWithHints" as const,
				verdict: "sound" as const,
				confidence: "high" as const,
			},
		],
	};
	const event = eventFor(solved, "s", 9, 20);
	assert.ok(event);
	assert.equal(event.rung, 0);
	assert.equal(event.surface, "cache writes");
	assert.equal(event.needsRetest, true);
	assert.equal(event.mistake, "structural");
	assert.deepEqual(event.mistakeCounts, { cue: 1, structural: 1, execution: 2, discrimination: 1, careless: 1 });
	const [row] = compact(record(emptyMemory(), event), 20);
	assert.doesNotMatch(JSON.stringify({ event, row }), /private/);
	assert.equal(row.mistakes, 6);
	assert.equal(row.hints, 1);
	assert.equal(row.weak, true);
	assert.equal(row.mode, "composition");
	assert.match(reviewPrompt(row), /composition.*without hints.*cache writes.*prerequisite/);
	for (const outcome of ["surrendered", "movedOn", "dismissed"] as const) {
		const e = eventFor({ ...start(), history: [{ ...pending, outcome }] }, "s", 9, 20);
		assert.ok(e);
		assert.equal(e.outcome, outcome === "surrendered" ? "revealed" : outcome);
		assert.equal(review(memory(e), 20)[0].mistakes, 6);
	}
	assert.equal(
		eventFor({ ...start(), history: [{ ...pending, stale: true, verdict: "sound" }] }, "s", 9, 20),
		undefined,
	);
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

it("keeps a labelled assessment diagnosis through recall, then spaces clean recall-mode practice", () => {
	const question = {
		kind: "quiz",
		topic: "Eviction",
		askedAt: 1,
		question: "Which rule?",
		confidence: "high",
		verdict: "miss",
		mistake: "discrimination",
	} as const;
	const e = eventFor({ ...start(), history: [question] }, "s", 2, 0);
	assert.ok(e);
	assert.equal(e.mistakeCounts?.discrimination, 1);
	const [weak] = review(memory(e, { kind: "recall" }), 0);
	assert.equal(weak.weak, true);
	assert.equal(weak.mistake, "discrimination");
	assert.match(reviewPrompt(weak), /Contrast two/);
	const [transfer] = review(memory(e, { mode: "recall", surface: "cache read" }), 0);
	assert.equal(transfer.weak, false);
	assert.equal(transfer.dueAt, day);
	assert.equal(transfer.mistakes, 1);
	assert.equal(transfer.mistakeCounts?.discrimination, 1);
});

it("requires a fresh unaided practice transfer, not easier checks or repeat surfaces", () => {
	const miss = {
		mode: "composition",
		surface: "First case",
		outcome: "movedOn",
		priorMistakes: 1,
		mistake: "structural",
	} as const;
	const fresh = { mode: "composition", surface: "Second case", at: day } as const;
	for (const wrong of [
		{ kind: "probe" },
		{ kind: "quiz" },
		{ kind: "explain" },
		{ kind: "recall" },
		{ kind: "predict" },
		{ mode: "recall" },
		{ mode: "discrimination" },
		{ rung: 0 },
		{ hints: 1 },
		{ priorMistakes: 1 },
		{ needsRetest: true },
		{ confidence: "unknown" },
		{ confidence: "low" },
		{ surface: undefined },
		{ surface: " FIRST   Case! " },
	] as const) {
		const m = memory(miss, { ...fresh, ...wrong });
		const [r] = review(m, 2 * day);
		assert.equal(r.needsRetest, true, JSON.stringify(wrong));
		assert.equal(r.weak, true);
		assert.equal(r.intervalDays, 0);
		assert.equal(r.mode, "composition");
		assert.equal(r.mistake, "structural");
	}
	const [clean] = review(memory(miss, { ...fresh, confidence: "medium" }), day);
	assert.equal(clean.needsRetest, false);
	assert.equal(clean.weak, false);
	assert.equal(clean.dueAt, 2 * day);
	assert.equal(clean.mistake, undefined);
	assert.equal(clean.mistakeCounts?.structural, 1);
});

it("retains concurrent modes, counts and failed surfaces across sessions, prioritizing structural repairs", () => {
	const m = memory(
		{ topic: "Other", outcome: "miss" },
		{ mode: "composition", surface: "A", outcome: "miss", mistake: "structural" },
		{ mode: "composition", surface: "B", outcome: "partial", mistake: "careless" },
		{ mode: "discrimination", surface: "A", outcome: "miss", mistake: "discrimination" },
		{ mode: "composition", surface: "A" },
		{ kind: "probe", outcome: "miss", mistake: "cue" },
	);
	const [first] = compact(m, day);
	assert.equal(first.mode, "composition");
	assert.equal(first.mistake, "structural");
	assert.equal(first.mistakes, 4);
	assert.deepEqual(first.mistakeCounts, { structural: 1, careless: 1, discrimination: 1, cue: 1, execution: 0 });
	const second = record(JSON.parse(JSON.stringify(m)), {
		...base,
		id: "new-session:1",
		at: day,
		mode: "composition",
		surface: "C",
	});
	const unresolved = review(second, day).find((r) => r.topic === base.topic);
	assert.equal(unresolved?.mode, "discrimination");
	assert.equal(unresolved?.needsRetest, true);
	const done = record(second, { ...base, id: "new-session:2", at: day, mode: "discrimination", surface: "B" });
	assert.deepEqual(
		compact(done, day).map((r) => r.topic),
		["Other"],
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

it("does not turn a declined guess into a careless mistake or an invented confidence", () => {
	const [gap] = review(memory({ kind: "quiz", outcome: "unsure", confidence: "unknown" }), 0);
	assert.equal(gap.mistakes, 0);
	assert.equal(gap.weak, true);
	assert.equal(gap.mistake, undefined);
	assert.equal(gap.probability, undefined);
});
