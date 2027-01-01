import type { Step } from "./contract.ts";
import type { Check, LessonState } from "./lesson.ts";

export const repair = {
	cue: "Point back to a relevant detail. Ask what it might signal without naming the rule.",
	discrimination: "Contrast two near cases. Ask which condition separates them.",
	execution: "Keep the chosen rule. Ask for the first intermediate result that does not follow.",
	careless: "Ask for an independent check of the sign, unit, value or transcription. Do not reteach.",
	structural: "Isolate the faulty premise. Ask for a prediction on the smallest counterexample before rebuilding it.",
} as const;

const ladder = [
	"redirect attention",
	"redescribe the pattern",
	"narrow the candidate class",
	"name the principle",
	"outline one move",
	"work a single step",
] as const;
export function nextRung(q: Check) {
	const rung = q.rung === undefined ? 0 : q.rung + 1;
	return rung < ladder.length ? { rung, give: ladder[rung] } : null;
}

function tokens(text: string) {
	return (
		text
			.normalize("NFKC")
			.replaceAll("**", "")
			.toLowerCase()
			.match(/[\p{L}\p{N}]+|[+*=<>−-]/gu) ?? []
	);
}
function contains(text: string, phrase: string) {
	return ` ${text} `.includes(` ${phrase} `);
}
// Literal safeguards; these don't claim to recognize semantic paraphrases.
export function leaks(text: string, key?: string) {
	if (!key) return false;
	const a = tokens(text).join(" "),
		b = tokens(key).join(" ");
	if (!b) return text.trim().includes(key.trim());
	if (b === "a" && key.trim() === "A")
		return /(?:^|\s)A(?:[.!?,]|$)|\b(?:answer|result|choice)\s*(?:is|:)\s*a\b/i.test(text);
	if (contains(a, b)) return true;
	// Catch a copied result even if the explanation or formatting was changed.
	return key.split(/[.!?;。\n]+/).some((line) => {
		const parts = tokens(line);
		return parts.length >= 4 && contains(a, parts.join(" "));
	});
}
export function repeated(first: string, next: string) {
	const a = tokens(first),
		b = tokens(next);
	if (a.join(" ") === b.join(" ")) return true;
	const meaningful = (list: string[]) =>
		list.filter(
			(w) => !/^(?:the|which|a[n]?|what|if|on|in|for|to|is|at|does|would|gets?|will|of|it|happens?|key)$/.test(w),
		);
	const x = meaningful(a),
		y = meaningful(b);
	if (Math.min(x.length, y.length) < 4) return false;
	const counts = new Map<string, number>();
	for (const w of x) counts.set(w, (counts.get(w) ?? 0) + 1);
	let common = 0;
	for (const w of y) {
		const n = counts.get(w) ?? 0;
		if (n) {
			common++;
			counts.set(w, n - 1);
		}
	}
	return common / Math.max(x.length, y.length) >= 0.9;
}

// Keep long, concrete givens out of worked examples on the same card.
export function exposed(input: Step, question: string) {
	const example = [input.teaching, ...(input.demo?.cases.flatMap((c) => [c.label, ...c.steps]) ?? [])]
		.filter(Boolean)
		.join(" ");
	if (!example) return false;
	if (input.solution && tokens(input.solution).length >= 4 && leaks(example, input.solution)) return true;
	const words = tokens(question),
		given = tokens(example).join(" ");
	for (let i = 0; i + 4 <= words.length; i++) {
		const run = words.slice(i, i + 4);
		if (run.every((w) => w.length <= 2) && contains(given, run.join(" "))) return true;
	}
	return false;
}

export function selection(text: string) {
	const match =
		/^Start practice\. (?:Use these project map propositions only: (n_\d+(?:, n_\d+)*)\.|Check project map proposition (n_\d+) against its sources first\.)/i.exec(
			text,
		);
	if (!match) return;
	const ids = [...new Set((match[1] ?? match[2]).split(", "))];
	if (ids.length > 12) throw new Error("Select at most 12 map propositions.");
	return ids;
}

export const keyOf = (s: string) =>
	s
		.normalize("NFKC")
		.trim()
		.replace(/\s+/g, " ")
		.replace(/[?!.。？！]+$/, "")
		.trim()
		.toLowerCase();

export function checkDemand(s: LessonState, input: Step, topic: string | undefined, question: string) {
	if (!input.mode) throw new Error("Choose a practice mode: recall, discrimination or composition.");
	if (!topic || !keyOf(topic) || !keyOf(input.surface ?? ""))
		throw new Error("Supply a stable topic and a short surface label for the cue class.");
	if (input.targetIds && new Set(input.targetIds).size !== input.targetIds.length)
		throw new Error("Use unique targetIds.");
	if (s.scope && !input.targetIds?.length) throw new Error("Specify targetIds from the selected propositions.");
	if (input.targetIds?.some((id) => !s.scope?.ids.includes(id))) throw new Error("Use only selected targetIds.");
	if (leaks(question, input.solution) && tokens(input.solution ?? "").length >= 3)
		throw new Error("The problem contains its solution.");
	for (const prev of s.history.slice(s.goalStart)) {
		if (repeated(prev.question, question)) throw new Error("Use a new problem, not an earlier question.");
		if (
			prev.kind === "problem" &&
			prev.topic &&
			prev.surface &&
			keyOf(prev.topic) === keyOf(topic) &&
			keyOf(prev.surface) === keyOf(input.surface ?? "")
		)
			throw new Error("Use a fresh surface for this target, not a repeated cue class.");
	}
}

export function mistakeFor(verdict: Step["verdict"], input: Step) {
	if (verdict === "sound") return;
	if (input.mistake) return input.mistake;
	if (verdict === "unsure") return;
	throw new Error(
		"Identify the first break with mistake: cue, discrimination, execution, careless or structural. If uncertain, ask for reasoning first.",
	);
}
export function nudge(q: Check, input: Step, entry: number, feedback: string): Check {
	if (input.solution || leaks(feedback, q.solution)) throw new Error("Give a nudge without revealing the solution.");
	const base = { ...q, askedAt: entry, clarification: undefined };
	if (input.action === "clarify") return { ...base, clarification: feedback };
	if (q.awaitingConfidence && !input.answer) throw new Error("Finish the saved answer first.");
	const pending = { ...base, awaitingConfidence: undefined };
	if (input.action === "hint") {
		if (input.answer?.trim() || input.verdict || input.mistake)
			throw new Error("A hint isn't a grade. Use attempt for a claim.");
		const next = nextRung(q);
		if (!next) throw new Error("No further hint rung. Wait for an attempt or an explicit end request.");
		const hints = q.hints ?? [];
		if (hints.some((h) => repeated(h, feedback))) throw new Error("Give a new hint, not a repeated one.");
		return { ...pending, hints: [...hints, feedback], rung: next.rung, needsRetest: true };
	}
	const { verdict, confidence = "unknown" } = input;
	const answer = input.answer?.trim();
	if (!answer || !verdict || verdict === "sound")
		throw new Error(
			"An attempt requires the learner's answer and a miss, partial or unsure verdict. Conclude on success.",
		);
	const mistake = mistakeFor(verdict, input);
	return {
		...pending,
		mistake: mistake ?? q.mistake,
		needsRetest: true,
		attempts: [...(q.attempts ?? []), { answer, feedback, confidence, verdict, mistake }],
	};
}

type RecordItem = LessonState["history"][number];
function retestItem(h: RecordItem) {
	const mistake = h.attempts?.some((a) => a.mistake === "structural") ? "structural" : h.mistake;
	return {
		targetIds: h.targetIds,
		topic: h.topic,
		mode: h.mode ?? "recall",
		surface: h.surface,
		question: h.question.slice(0, 240),
		mistake,
		rung: h.rung,
		outcome: h.outcome,
		repair: mistake && repair[mistake],
	};
}
// Reconstruct from the journal, so restoring or branching cannot lose a queue.
// A lesson check and an assisted correction never cancel a practice debt.
export function retests(s: LessonState) {
	const open = new Map<string, ReturnType<typeof retestItem>>();
	for (const h of s.history.slice(s.goalStart)) {
		if (h.kind !== "problem" || !h.topic || h.stale) continue;
		if (s.scope && !h.targetIds?.every((id) => s.scope?.ids.includes(id))) continue;
		const key = JSON.stringify([keyOf(h.topic), h.mode ?? "recall", h.targetIds?.slice().sort()]);
		if (h.needsRetest || h.revealed || h.attempts?.length || h.hints?.length) {
			const item = retestItem(h);
			const prior = open.get(key);
			if (prior?.mistake && (prior.mistake === "structural" || !item.mistake)) {
				item.mistake = prior.mistake;
				item.repair = prior.repair;
			}
			open.set(key, item);
		} else if (
			!h.dismissed &&
			h.verdict === "sound" &&
			(h.confidence === "medium" || h.confidence === "high") &&
			h.surface &&
			keyOf(h.surface) !== keyOf(open.get(key)?.surface ?? "")
		)
			open.delete(key);
	}
	return [...open.values()];
}

export const freshRequest =
	"Give me a fresh, unaided retest from my open practice queue. Change the situation and do not name the target.";

function sameTargets(a?: string[], b?: string[]) {
	return JSON.stringify(a?.slice().sort()) === JSON.stringify(b?.slice().sort());
}

// The dedicated button is an instruction about *which* capability to test,
// not permission to serve an unrelated warm-up. Selection is checked separately.
export function checkRetest(s: LessonState, input: Step) {
	if (
		!retests(s).some(
			(item) =>
				item.topic &&
				input.topic &&
				keyOf(item.topic) === keyOf(input.topic) &&
				item.mode === (input.mode ?? "recall") &&
				sameTargets(item.targetIds, input.targetIds),
		)
	)
		throw new Error(
			"Choose a queued retest with the same topic, mode and targets, or explain why none is available.",
		);
}
