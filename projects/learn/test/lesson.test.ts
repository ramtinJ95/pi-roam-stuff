import assert from "node:assert/strict";
import { it } from "node:test";
import type { Step } from "../contract.ts";
import { invalidate } from "../evidence.ts";
import { advance, canComplete, type LessonState, learnerView, publicState, revise, start, summary } from "../lesson.ts";

const run = (s: LessonState, a: Omit<Step, "revision">) =>
	advance(
		s,
		{ revision: 0, ...a },
		Math.max(s.proposedAt ?? 0, s.pending?.askedAt ?? 0, (s.history.at(-1)?.askedAt ?? 0) + 1) + 1,
	);
const probe = { action: "probe", question: "Where does a hit go?" } as const;
const hit = {
	action: "evaluate",
	answer: "Return before fetch",
	verdict: "sound",
	confidence: "medium",
	feedback: "The guard returns",
} as const;
const handoff = {
	action: "probe_done",
	goal: "Cache freshness",
	basis: "Can follow a hit",
} as const;
const propose = { action: "propose", plan: ["Expiry", "Invalidation"] } satisfies Omit<Step, "revision">;
const complete = { action: "complete", basis: "Applied the expiry rule to a new case" } as const;
const transfer = {
	action: "explain",
	solution: "Apply the expiry condition.",
	teaching: "Expiry compares age against the lifetime.",
	question: "What if TTL is negative?",
} as const;
const planning = (code = false) => run(run(run(start(), probe), hit), { ...handoff, code });
const proposed = (code = false) => run(planning(code), propose);
const ready = (code = false) => run(proposed(code), { action: "agree" });
const trace = {
	revision: "demo",
	scenario: "Cache hit",
	evidence: "source" as const,
	hops: [{ at: "cache.ts:12", effect: "Return" }],
	observable: "No fetch",
	verification: "Guard",
};
it("requires real probing before planning and one question at a time", () => {
	assert.throws(() => run(start(), handoff), /Probe first/);
	const q = run(start(), probe);
	assert.throws(() => run(q, probe));
	assert.throws(() => run(q, handoff));
	assert.throws(() => run(run(q, { action: "dismiss" }), handoff), /Probe first/);
	assert.throws(() => run({ ...q, active: false }, hit));
	const graded = run(q, hit);
	assert.throws(() => run(graded, propose));
	assert.throws(() => run(graded, { ...handoff, goal: " " }), /goal/);
	assert.throws(() => run(graded, { ...handoff, basis: " " }), /evidence/);
	assert.throws(() => run(graded, { ...handoff, plan: propose.plan }), /teacher/);
	assert.throws(() => run(graded, { ...handoff, requires: [[]] }), /teacher/);
	assert.equal(ready().phase, "teach");
});
it("keeps planning separate from probing, agreement and teaching, even after practice", () => {
	const s = planning(true);
	assert.equal(s.phase, "teach");
	assert.equal(s.goal, handoff.goal);
	assert.equal(s.basis, handoff.basis);
	assert.equal(s.code, true);
	assert.deepEqual(s.plan, []);
	assert.deepEqual(s.requires, []);
	assert.equal(s.proposedAt, undefined);
	assert.throws(() => revise(s, ["Shortcut"], [[]]));
	assert.throws(() => run(s, { action: "agree" }));
	assert.throws(() => run(s, { action: "propose" }), /plan/);
	assert.throws(() => run(s, { action: "refine", plan: ["Shortcut"], basis: "Skip" }), /propose/);
	assert.throws(() => run(s, { action: "predict", question: "First?" }), /propose/);
	assert.throws(
		() => run(s, { action: "extract", batch: { claims: [{ key: "a", statement: "A", source: "x" }], chains: [] } }),
		/propose/,
	);
	const back = run(run(s, { action: "practice" }), { action: "resume" });
	assert.throws(() => run(back, transfer), /propose/);
	const proposed = run(back, { ...propose, requires: [[], []] });
	assert.deepEqual(proposed.requires, [[], []]);
	assert.equal(proposed.basis, handoff.basis);
	assert.equal(proposed.code, true);
	assert.ok(proposed.proposedAt);
	assert.throws(() => run(proposed, propose));
	assert.throws(() => run(ready(), propose));
});
it("diff predictions and unconfident answers never count as a passed transfer check", () => {
	const pred = run(ready(), { action: "predict", question: "Move the guard after the fetch. Which test breaks?" });
	const explained = run(pred, hit);
	assert.equal(explained.cursor, 0);
	assert.throws(() => run(explained, complete), /transfer/);
	assert.throws(() => run(explained, { ...transfer, teaching: undefined }), /Teach the inference/);
	const check = run(explained, { ...transfer, question: "What if fetch throws?" });
	for (const grade of [
		...(["miss", "unsure", "partial"] as const).map((verdict) => ({
			...hit,
			mistake: "structural" as const,
			verdict,
		})),
		...(["low", "unknown", undefined] as const).map((confidence) => ({ ...hit, confidence })),
	]) {
		const checked = run(check, grade);
		assert.equal(checked.cursor, 0);
		assert.throws(() => run(checked, complete), /transfer/);
	}
	const sound = run(check, hit);
	assert.equal(sound.cursor, 0);
	const next = run(sound, complete);
	assert.equal(next.cursor, 1);
	assert.deepEqual(run(next, { action: "refine", plan: ["Stale entries"], basis: "Revisit writes" }).plan, [
		"Expiry",
		"Stale entries",
	]);
});
it("requires a reason to complete, and a fresh success after a weaker follow-up", () => {
	const s = ready();
	assert.throws(() => run(s, complete), /transfer/);
	const passed = run(run(s, transfer), hit);
	assert.equal(summary(passed).canComplete, true);
	assert.equal(passed.cursor, 0);
	assert.throws(() => run(passed, { ...complete, basis: " " }), /basis/);
	const second = run(passed, { ...transfer, question: "What if the clock jumps?" });
	assert.equal(canComplete(second), false);
	assert.throws(() => run(second, complete));
	assert.throws(() => run(run(second, { action: "dismiss" }), complete), /transfer/);
	const gap = run(second, { ...hit, mistake: "execution", verdict: "partial" });
	assert.throws(() => run(gap, complete), /transfer/);
	const repair = run(gap, {
		...transfer,
		question: "What if the clock freezes?",
		teaching: "Expiry depends on elapsed time.",
	});
	const fixed = run(repair, { ...hit, confidence: "high" });
	assert.equal(fixed.cursor, 0);
	const done = run(fixed, complete);
	assert.equal(done.cursor, 1);
	assert.equal(done.history.length, fixed.history.length);
	assert.equal(done.history.at(-1)?.completionBasis, complete.basis);
	assert.equal(fixed.history.at(-1)?.completionBasis, undefined);
	assert.equal(summary(done).canComplete, false);
	assert.throws(() => run(done, complete), /transfer/);
	const last = run(run(run(done, { ...transfer, question: "What changes on write?" }), hit), complete);
	assert.equal(last.cursor, last.plan.length);
	assert.throws(() => run(last, complete), /transfer/);
});
it("practice doesn't advance or discard the lesson", () => {
	const lesson = ready();
	const problem = run(run(lesson, { action: "practice" }), {
		action: "problem",
		mode: "recall",
		topic: "Branch",
		surface: "Guard",
		question: "Which branch fails?",
		solution: "Check the hit branch.",
	});
	assert.throws(() => run(problem, hit));
	const back = run(run(problem, { ...hit, action: "conclude" }), { action: "resume" });
	assert.deepEqual(back.plan, lesson.plan);
	assert.equal(back.phase, "teach");
	assert.equal(back.cursor, 0);
});
it("requires a later person message, not just a second tool call", () => {
	const s = advance(start(), { revision: 0, ...probe }, 42);
	assert.throws(() => advance(s, { revision: 1, ...hit }, 42), /Wait for a new learner/);
	assert.throws(() => advance(s, { revision: 1, action: "dismiss" }, 41), /Wait/);
	assert.equal(advance(s, { revision: 1, ...hit }, 43).history.length, 1);
});
it("a trace cites actual line positions and is withheld in probing", () => {
	assert.throws(() => run(run(start(), probe), { ...hit, trace }), /probing/);
	const s = run(ready(), { action: "predict", question: "Which function sees it?" });
	assert.throws(
		() => run(s, { ...hit, trace: { ...trace, hops: [{ at: "cache.ts", effect: "Return" }] } }),
		/file:line/,
	);
	assert.deepEqual(run(s, { ...hit, trace }).history.at(-1)?.trace, trace);
});
it("a draft is session-local, never overwrites another, and is not a grade", () => {
	const extract = {
		action: "extract" as const,
		batch: { claims: [{ key: "a", statement: "A returns.", source: "x:5" }], chains: [] },
	};
	assert.throws(() => run(start(), extract));
	const q = run(ready(), {
		action: "quiz",
		solution: "Look up at origin.",
		teaching: "A miss goes to origin.",
		question: "What if it is missing?",
	});
	const draft = run(q, extract);
	assert.deepEqual(draft.pending, q.pending);
	assert.throws(() => run(draft, extract));
	assert.equal(draft.cursor, 0);
});
it("a choice is precommitted, masked while open, and a wrong selection cannot earn credit", () => {
	const question = {
		action: "quiz" as const,
		teaching: "Guards can prevent a side effect.",
		question: "Which runs first?",
		options: ["Guard", "Origin"],
		solution: "The guard runs first.",
	};
	assert.throws(() => run(ready(), question), /Commit/);
	const q = run(ready(), { ...question, correct: 1 });
	assert.equal(publicState(q).pending?.solution, undefined);
	assert.equal(publicState(q).pending?.correct, undefined);
	const bad = run(q, { ...hit, answer: "Origin", selected: 1 });
	assert.equal(bad.history.at(-1)?.verdict, "miss");
	assert.equal(bad.cursor, 0);
	assert.throws(() => run(bad, complete), /transfer/);
	assert.equal(run(run(q, { ...hit, answer: "Guard" }), complete).cursor, 1);
	const rationale = "Origin\nReason: it is unconditional (Confidence: high)";
	assert.equal(canComplete(run(q, { ...hit, selected: 1, answer: rationale })), false);
	assert.equal(run(run(q, { ...hit, selected: 1, answer: "I choose the first one." }), complete).cursor, 1);
	assert.equal(run(q, { action: "dismiss" }).history.at(-1)?.solution, undefined);
});
it("practice hides its worked solution until conclusion", () => {
	const p = run(start(), { action: "practice" });
	const q = {
		action: "problem" as const,
		mode: "recall" as const,
		topic: "Walkthrough",
		surface: "Branch",
		question: "Trace a miss.",
	};
	assert.throws(() => run(p, q));
	const pending = run(p, { ...q, solution: "Fetch from origin" });
	assert.equal(publicState(pending).pending?.solution, undefined);
	assert.equal(run(pending, { ...hit, action: "conclude" }).history[0].solution, "Fetch from origin");
});
it("revising a branching plan can't rewrite completed work or dodge an open check", () => {
	const asked = run(ready(), { ...transfer, question: "What expires?" });
	assert.throws(() => revise(asked, ["Other"], [[]]));
	const passed = run(run(asked, hit), complete);
	assert.throws(() => revise(passed, ["Overwrite", "Next"], [[], [1]]));
	assert.deepEqual(revise(passed, ["Expiry", "Independent", "Join"], [[], [], [1, 2]]).requires, [[], [], [1, 2]]);
});

it("requires a later agreement to the latest proposal, even after a practice detour or a refinement", () => {
	const s = proposed(true);
	assert.ok(s.proposedAt);
	const question = { action: "predict", question: "Which guard runs?" } as const;
	assert.throws(() => run(s, question), /agreement/);
	assert.throws(() => advance(s, { revision: 0, action: "agree" }, s.proposedAt ?? 0), /Wait/);
	const back = run(run(s, { action: "practice" }), { action: "resume" });
	assert.throws(() => run(back, question), /agreement/);
	const revised = run(back, { action: "refine", plan: ["Guard"], basis: "Shorter route" });
	assert.equal(revised.basis, handoff.basis);
	assert.equal(revised.planReason, "Shorter route");
	assert.equal(revised.code, true);
	assert.ok(revised.proposedAt && revised.proposedAt > s.proposedAt);
	assert.throws(() => advance(revised, { revision: 0, action: "agree" }, s.proposedAt ?? 0), /Wait/);
	const agreed = run(revised, { action: "agree" });
	assert.equal(agreed.proposedAt, undefined);
	assert.throws(() => run(agreed, { action: "agree" }));
	assert.equal(run(agreed, question).pending?.topic, "Guard");
});

it("requires a traced prediction per code step and a fresh case for every transfer or repair", () => {
	const s = ready(true);
	const predict = { action: "predict", question: "Hit after expiry?" } as const;
	const transfer = {
		action: "explain",
		solution: "Apply the expiry condition.",
		teaching: "Expired entries must be fetched again.",
		question: "What changes for TTL zero?",
	} as const;
	for (const action of ["explain", "quiz", "recall"] as const)
		assert.throws(() => run(s, { ...transfer, action }), /prediction/);
	const pending = run(s, predict);
	assert.throws(() => run(pending, hit), /trace/);
	assert.throws(() => run(pending, { ...hit, trace: { ...trace, verification: " " } }), /verification/);
	assert.throws(() => run(run(pending, { action: "dismiss" }), transfer), /prediction/);
	const explained = run(pending, { ...hit, mistake: "cue", verdict: "miss", trace });
	assert.equal(explained.cursor, 0);
	assert.throws(() => run(explained, { ...transfer, question: "  hit  after expiry! " }), /different/);
	const repair = run(run(explained, transfer), { ...hit, mistake: "execution", verdict: "partial" });
	assert.throws(() => run(repair, transfer), /different/);
	assert.throws(() => run(repair, { ...transfer, teaching: "", question: "New case?" }), /Teach the inference/);
	const passed = run(run(run(repair, { ...transfer, question: "What if TTL is negative?" }), hit), complete);
	assert.equal(passed.cursor, 1);
	assert.throws(() => run(passed, { ...transfer, question: "Two writers?" }), /prediction/);
});

const problem = {
	action: "problem",
	mode: "recall",
	topic: "Cache misses",
	surface: "Lookup",
	question: "First effect of a miss?",
	solution: "Fetch from origin.",
} as const;
const practice = () => run(run(start(), { action: "practice" }), problem);
it("keeps hints and attempts on one open problem, guarding the solution across turns", () => {
	const q = practice();
	const hint = { action: "hint", feedback: "Where is the branch?" } as const;
	assert.throws(() => run(q, { action: "hint" }), /feedback/);
	assert.throws(() => run(q, { ...hint, feedback: problem.solution }), /solution/);
	assert.throws(() => run(q, { ...hint, trace }), /trace/);
	for (const verdict of ["partial", "miss", "unsure"] as const)
		assert.throws(() => run(q, { ...hit, action: "conclude", verdict }), /hint/);
	const first = run(q, hint);
	assert.throws(
		() => advance(first, { ...hit, action: "conclude", revision: 0 }, first.pending?.askedAt ?? 0),
		/Wait/,
	);
	assert.throws(() => run(first, hint), /new hint/);
	const second = run(first, {
		action: "attempt",
		mistake: "discrimination",
		feedback: "Follow the false arm.",
		answer: "It returns.",
		verdict: "miss",
	});
	assert.deepEqual(second.pending?.hints, [hint.feedback]);
	assert.equal(second.pending?.rung, 0);
	assert.equal(second.pending?.attempts?.[0].answer, "It returns.");
	assert.equal(second.history.length, 0);
	assert.equal(publicState(second).pending?.solution, undefined);
	assert.equal(summary(second).pending?.solution, undefined);
	const done = run(second, { ...hit, action: "conclude", answer: "It fetches." });
	assert.equal(done.history[0].solution, problem.solution);
	assert.equal(done.history[0].attempts?.[0].verdict, "miss");
	assert.equal(done.history[0].topic, problem.topic);
	const abandoned = run(second, { action: "dismiss" });
	assert.equal(abandoned.history[0].solution, undefined);
});

it("records reveal as assisted, not sound; code practice needs a trace on either exit", () => {
	const reveal = { ...hit, action: "reveal" } as const;
	const conclude = { ...hit, action: "conclude" } as const;
	assert.throws(() => run(run(start(), probe), reveal));
	for (const q of [
		run(run(ready(true), { action: "practice" }), problem),
		run(run(start(), { action: "practice" }), { ...problem, code: true }),
	]) {
		assert.throws(() => run(q, reveal), /trace/);
		assert.throws(() => run(q, conclude), /trace/);
		const result = run(q, { action: "reveal", feedback: "Follow the miss branch.", trace });
		const h = result.history.at(-1);
		assert.equal(h?.revealed, true);
		assert.equal(h?.verdict, "unsure");
		assert.equal(h?.answer, undefined);
		assert.equal(h?.solution, problem.solution);
		assert.deepEqual(h?.trace, trace);
		assert.equal(result.cursor, 0);
		assert.equal(run(q, { ...conclude, trace }).history.at(-1)?.verdict, "sound");
	}
});

it("summarizes older evidence and current prediction without replaying the journal or answer keys", () => {
	const s = run(run(ready(true), { action: "predict", question: "Hit?" }), {
		...hit,
		trace,
		mistake: "execution",
		verdict: "miss",
	});
	const missed = { ...s.history.at(-1)!, feedback: "x".repeat(4000), answer: "y".repeat(4000) };
	const view = summary({ ...s, history: [...s.history, ...Array(100).fill(missed)] });
	assert.equal(view.history.length, 4);
	assert.equal(view.earlier?.baseline?.question, probe.question);
	assert.equal(view.earlier?.revisit.length, 5);
	assert.equal(view.prediction?.observable, trace.observable);
	assert.ok(JSON.stringify(view).length < 12000);
	assert.equal(run(start(), { ...probe, topic: "Cache" }).pending?.topic, "Cache");
});
it("a code starter survives a missing route flag; non-code quiz needs instruction first", () => {
	const coded = run(run(run(start(), { ...probe, code: true }), hit), handoff);
	assert.equal(coded.code, true);
	for (const action of ["quiz", "explain"] as const)
		assert.throws(() => run(ready(), { action, question: "How?" }), /Teach the inference/);
});
it("prevents learner-format collisions before posing an option", () => {
	for (const second of [
		"Retry (Confidence: high)",
		"Retry\nReason: now",
		"Dismiss this question.",
		"Side question: why?",
	])
		assert.throws(() => run(start(), { ...probe, options: ["Retry", second], correct: 1 }), /metadata/);
});
it("recall cannot pass; stale code evidence cannot be spent even if the topic is restored", () => {
	const p = run(run(ready(true), { action: "predict", question: "When?" }), { ...hit, trace });
	const recalled = run(run(p, { action: "recall", question: "Name it" }), hit);
	assert.equal(recalled.cursor, 0);
	assert.throws(() => run(recalled, complete), /transfer/);
	const checked = run(run(recalled, transfer), hit);
	const untraced = { ...checked, history: checked.history.filter((h) => h.kind !== "predict") };
	assert.throws(() => run(untraced, complete), /transfer/);
	const renamed = revise(checked, ["Different"], [[]]);
	const refine = { action: "refine", basis: "Different premise" } as const;
	const changed = run(checked, { ...refine, plan: ["Different"] });
	for (const edited of [
		invalidate(checked),
		revise(renamed, checked.plan, checked.requires),
		run(run(changed, { ...refine, plan: checked.plan }), { action: "agree" }),
	]) {
		assert.notEqual(edited.epoch, checked.epoch);
		assert.throws(() => run(edited, complete), /transfer/);
		assert.throws(
			() => run(edited, { action: "explain", solution: "Apply the expiry condition.", question: "New case?" }),
			/prediction/,
		);
	}
});

it("later edits retain the current prediction, transfer and epoch; only actual changes need agreement", () => {
	const p = run(run(ready(true), { action: "predict", question: "When?" }), { ...hit, trace });
	const checked = run(run(p, transfer), hit);
	const refine = { action: "refine" as const, basis: "Leave out invalidation", plan: ["Expiry", "Refresh"] };
	assert.throws(() => run(checked, { ...refine, plan: checked.plan }), /material/);
	assert.throws(() => run(checked, { ...refine, plan: [" Expiry ", "Invalidation"] }), /material/);
	const proposal = run(checked, refine);
	assert.equal(canComplete(proposal), false);
	assert.throws(() => run(proposal, complete), /agreement/);
	for (const edited of [
		revise(checked, checked.plan, checked.requires),
		revise(checked, refine.plan, [[], []]),
		run(proposal, { action: "agree" }),
	]) {
		assert.equal(edited.epoch, checked.epoch);
		assert.equal(summary(edited).prediction?.observable, trace.observable);
		assert.equal(run(edited, complete).cursor, 1);
		assert.equal(run(edited, { ...transfer, question: "New case?" }).pending?.topic, "Expiry");
	}
});

it("refinement cannot silently linearize a fork or re-propose a join with reordered prerequisites", () => {
	const plan = ["Hit", "Age", "Freshness"];
	const s = run(run(planning(), { action: "propose", plan, requires: [[], [], [1, 2]] }), { action: "agree" });
	const refine = { action: "refine" as const, basis: "Reordered", plan };
	assert.throws(() => run(s, refine), /material/);
	assert.throws(() => run(s, { ...refine, requires: [[], [], [2, 1]] }), /material/);
	assert.throws(() => run(s, { ...refine, requires: [[1], [], [2, 1]] }), /earlier/);
	assert.throws(() => run(s, { ...refine, plan: ["Hit", "Age", "Age"] }), /unique/);
	assert.throws(() => run(s, { ...refine, plan: ["Hit"], basis: " " }), /reason/);
});

it("changing premises for the current landmark invalidates its evidence but not earlier work", () => {
	const first = run(run(run(ready(), transfer), hit), complete);
	const second = run(run(first, { ...transfer, question: "Invalidating a miss?" }), hit);
	const refine = { action: "refine" as const, plan: ["Invalidation"], requires: [[]], basis: "Independent" };
	for (const edited of [revise(second, second.plan, [[], []]), run(run(second, refine), { action: "agree" })]) {
		assert.equal(edited.cursor, 1);
		assert.equal(edited.history[1].completionBasis, complete.basis);
		assert.notEqual(edited.epoch, second.epoch);
		assert.throws(() => run(edited, complete), /transfer/);
		const fresh = run(run(edited, { ...transfer, question: "Invalidating a stale hit?" }), hit);
		const extended = run(fresh, { ...refine, plan: ["Invalidation", "Purge"], requires: undefined });
		assert.deepEqual(extended.requires, [[], [], [2]]);
		assert.equal(extended.epoch, fresh.epoch);
		assert.equal(run(run(extended, { action: "agree" }), complete).cursor, 2);
	}
});
it("new goals retain the journal without reusing any old probe, prediction or transfer", () => {
	const prediction = { action: "predict", question: "When?" } as const;
	const coded = run(run(ready(true), prediction), { ...hit, trace });
	const checked = run(run(coded, transfer), hit);
	const prior = {
		...run(checked, complete),
		enhanced: true,
		passages: [{ entry: 9, topic: "Expiry", text: "Expiry example" }],
	};
	const next = run(prior, { action: "new_goal" });
	assert.equal(next.phase, "probe");
	assert.equal(next.code, undefined);
	assert.equal(next.goal, "");
	assert.equal(next.basis, "");
	assert.equal(next.cursor, 0);
	assert.deepEqual(next.plan, []);
	assert.deepEqual(next.requires, []);
	assert.deepEqual(next.history, prior.history);
	assert.deepEqual(learnerView(next).history, prior.history);
	assert.equal(next.enhanced, true);
	assert.deepEqual(next.passages, prior.passages);
	assert.equal(next.goalStart, prior.history.length);
	assert.deepEqual(summary(next).history, []);
	assert.equal(summary(next).earlier, undefined);
	assert.throws(() => run(next, handoff), /Probe first/);
	assert.throws(() => run(run(run(next, probe), { action: "dismiss" }), handoff), /Probe first/);
	const fresh = run(run(next, { ...probe, action: "recall", code: true }), hit);
	assert.equal(learnerView(fresh).history.at(-1)?.verdict, undefined);
	assert.equal(learnerView(fresh).history[0].verdict, "sound");
	const again = run(run(run(fresh, handoff), propose), { action: "agree" });
	assert.notEqual(again.epoch, prior.epoch);
	assert.throws(() => run(again, complete), /transfer/);
	assert.throws(() => run(again, transfer), /prediction/);
	const taught = run(run(again, prediction), { ...hit, trace });
	assert.equal(run(run(run(taught, transfer), hit), complete).cursor, 1);
});

it("new_goal exits proposals and practice but never drops an open question", () => {
	const reset = { action: "new_goal" } as const;
	for (const s of [run(start(), probe), run(ready(), transfer), practice()])
		assert.throws(() => run(s, reset), /current question/);
	for (const s of [proposed(), planning(), run(ready(), { action: "practice" })]) {
		const next = run(s, reset);
		assert.equal(next.phase, "probe");
		assert.equal(next.proposedAt, undefined);
		assert.throws(() => run(next, { action: "agree" }));
		assert.throws(() => run(next, handoff), /Probe first/);
	}
});

it("a detour into practice cannot earn or erase a transfer", () => {
	const checked = run(run(ready(), transfer), hit);
	const q = run(run(checked, { action: "practice" }), { ...problem, topic: "Expiry" });
	const concluded = run(q, { ...hit, action: "conclude" });
	assert.throws(() => run(concluded, complete));
	const done = run(run(concluded, { action: "resume" }), complete);
	assert.equal(done.history.at(-1)?.completionBasis, undefined);
	assert.equal(done.history.at(-2)?.completionBasis, complete.basis);
});

it("the learner does not see probe topics, diagnostic labels or answer keys", () => {
	const asked = run(start(), { ...probe, topic: "Secret cue", options: ["Origin", "Hit"], correct: 2, source: "Cue" });
	assert.equal(learnerView(asked).pending?.topic, undefined);
	assert.equal(learnerView(asked).pending?.source, undefined);
	const graded = run(asked, { ...hit, answer: "Hit" });
	assert.equal(learnerView(graded).history[0].correct, undefined);
	assert.equal(learnerView(graded).history[0].verdict, undefined);
	assert.equal(learnerView(run(graded, handoff)).history[0].correct, 2);
});
it("interactive examples accompany teaching, never probe, prediction or practice", () => {
	const demo = {
		title: "Compare",
		cases: [
			{ label: "hit", steps: ["Check", "Return"] },
			{ label: "miss", steps: ["Check", "Fetch"] },
		],
	};
	const sample = { question: "What if an entry expires?", teaching: "The guard determines whether to return.", demo };
	assert.throws(() => run(start(), { ...sample, action: "probe" }), /Demonstrations/);
	assert.throws(() => run(ready(), { ...sample, action: "predict" }), /Demonstrations/);
	assert.throws(
		() =>
			run(ready(), {
				...sample,
				action: "explain",
				solution: "Apply the expiry condition.",
				demo: { ...demo, cases: [demo.cases[0], demo.cases[0]] },
			}),
		/different/,
	);
	const asked = run(ready(), { action: "explain", solution: "Apply the expiry condition.", ...sample });
	assert.deepEqual(learnerView(asked).pending?.demo, demo);
	assert.deepEqual(run(asked, hit).history.at(-1)?.demo, demo);
});
