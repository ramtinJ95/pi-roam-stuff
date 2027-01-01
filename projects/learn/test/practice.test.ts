import assert from "node:assert/strict";
import { it } from "node:test";
import type { Step } from "../contract.ts";
import { advance, type LessonState, learnerView, start, summary } from "../lesson.ts";
import { exposed, leaks, repair, repeated, retests, selection } from "../practice.ts";

const run = (s: LessonState, step: Omit<Step, "revision">) =>
	advance(s, { revision: 0, ...step }, Math.max(s.pending?.askedAt ?? 0, s.history.at(-1)?.resolvedAt ?? 0) + 1);
const begin = () => run(start(), { action: "practice" });
const ask = {
	action: "problem",
	mode: "recall",
	topic: "Order",
	surface: "Bookshelf",
	question: "Which book is returned first?",
	solution: "B was borrowed before C.",
} as const;
const miss = {
	action: "attempt",
	answer: "C",
	feedback: "Check the order of the loans.",
	verdict: "miss",
	confidence: "high",
} as const;
const pass = {
	action: "conclude",
	answer: "B",
	feedback: "You used loan order.",
	verdict: "sound",
	confidence: "medium",
} as const;
const fresh = {
	...ask,
	question: "Which patient is called next?",
	surface: "Waiting room",
	solution: "The first arrival.",
};
it("all five mistakes produce distinct repair guidance, not hints or automatic conclusions", () => {
	let s = run(begin(), ask);
	assert.throws(() => run(s, miss), /mistake/);
	assert.equal(new Set(Object.values(repair)).size, 5);
	for (const mistake of ["cue", "discrimination", "execution", "careless", "structural"] as const) {
		s = run(s, { ...miss, mistake });
		const { pending } = summary(s);
		assert.equal(pending?.repair, repair[mistake]);
		assert.equal(pending?.attempts?.at(-1)?.mistake, mistake);
		assert.equal(pending?.nextRung?.rung, 0);
		assert.equal(pending?.hintCount, undefined);
		assert.equal(s.history.length, 0);
		assert.equal(learnerView(s).pending?.solution, undefined);
	}
	s = run(s, pass);
	assert.equal(s.history[0].outcome, "solved");
	assert.equal(s.history[0].attempts?.length, 5);
	assert.equal(s.history[0].needsRetest, true);
	assert.equal(summary(s).retests[0].mistake, "structural");
	assert.throws(() => run(s, { ...fresh, surface: "  BOOKSHELF  " }), /fresh surface/);
	assert.throws(() => run(s, { ...ask, surface: "Air traffic" }), /earlier question/);
	const independent = run(run(s, fresh), pass);
	assert.deepEqual(retests(independent), []);
	for (const confidence of ["low", "unknown"] as const)
		assert.equal(retests(run(run(s, fresh), { ...pass, confidence })).length, 1);
	assert.equal(retests(run(run(s, { ...fresh, mode: "composition" }), pass)).length, 1);
});
it("clarifies freely and meters R0–R5 by request, never revealing a wrapped solution", () => {
	let s = run(begin(), ask);
	assert.throws(() => run(s, { action: "hint", feedback: `Try this: ${ask.solution}` }), /solution/);
	s = run(s, { action: "clarify", feedback: "Use the borrowers' return dates." });
	assert.equal(s.pending?.rung, undefined);
	assert.equal(s.pending?.attempts, undefined);
	for (let i = 0; i < 6; i++) {
		assert.equal(summary(s).pending?.nextRung?.rung, i);
		s = run(s, { action: "hint", feedback: `A different nudge ${i}` });
		assert.equal(s.pending?.rung, i);
		assert.equal(s.pending?.attempts, undefined);
	}
	assert.equal(summary(s).pending?.nextRung, null);
	assert.throws(() => run(s, { action: "hint", feedback: "more" }), /rung/);
	s = run(s, pass);
	assert.equal(s.history[0].outcome, "solvedWithHints");
	assert.equal(s.history[0].hints?.length, 6);
	assert.equal(retests(s).length, 1);
});
it("keeps misses when abandoned and distinguishes explicit exits and a bare skip", () => {
	const s = run(begin(), ask);
	const skipped = run(s, { action: "dismiss" });
	assert.equal(skipped.history[0].outcome, "dismissed");
	assert.deepEqual(retests(skipped), []);
	const unsure = run(s, { ...miss, answer: "I don't know.", verdict: "unsure" });
	assert.equal(unsure.pending?.mistake, undefined);
	for (const action of ["move_on", "dismiss", "reveal"] as const) {
		const closed = run(unsure, { action, feedback: "Look at the order." });
		const item = closed.history[0];
		assert.equal(item.outcome, action === "move_on" ? "movedOn" : action === "reveal" ? "surrendered" : "dismissed");
		assert.equal(item.solution, action === "reveal" ? ask.solution : undefined);
		assert.equal(retests(closed).length, 1);
	}
});
it("blocks replaying a worked example and a reordered question about the same givens", () => {
	const q = "At capacity 2 on LRU A B A C which key gets evicted?";
	assert.ok(
		exposed(
			{ action: "quiz", revision: 0, teaching: "LRU refreshes a hit. For A B A C, B is evicted at capacity 2." },
			q,
		),
	);
	assert.ok(repeated(q, "Which key is evicted for LRU A B A C, capacity 2?"));
	assert.ok(!repeated(q, "Which key is evicted for LRU D E E F, capacity 2?"));
	assert.ok(
		leaks("Try this: **B is evicted** because A was touched again!", "B is evicted because A was touched again."),
	);
});
it("requires a real selection on scoped practice and never names the targets to the learner", () => {
	const ids = selection("Start practice. Use these project map propositions only: n_1, n_7. Look up each ID.")!;
	assert.deepEqual(ids, ["n_1", "n_7"]);
	const s = { ...begin(), scope: { ids, project: "p", map: "x" } };
	assert.throws(() => run(s, ask), /targetIds/);
	assert.throws(() => run(s, { ...ask, targetIds: ["n_7", "n_9"] }), /selected/);
	const q = run(s, { ...ask, targetIds: ["n_1"] });
	assert.equal(q.pending?.targetIds?.[0], "n_1");
	assert.doesNotMatch(JSON.stringify(learnerView(q)), /n_1|n_7|Bookshelf|Order/);
});
