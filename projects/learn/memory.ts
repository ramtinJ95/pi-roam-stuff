import type { LessonState } from "./lesson.ts";

// One opt-in log per learner and project, never merged into the shared proposition map.
export type ReviewEvent = {
	id: string;
	at: number;
	topic: string;
	kind: string;
	outcome: "sound" | "partial" | "miss" | "unsure" | "revealed" | "dismissed";
	confidence: "high" | "medium" | "low" | "unknown";
	hints: number;
	priorMistakes?: number;
	revision?: string;
};
export type Memory = { version: 1; events: ReviewEvent[] };
export function emptyMemory(): Memory {
	return { version: 1, events: [] };
}

// Called immediately after a resolution. Unlabelled legacy checks have no stable
// concept; neither a question nor the learner's words are safe fallback labels.
export function eventFor(s: LessonState, session: string, entry: number, now: number): ReviewEvent | undefined {
	const q = s.history.at(-1);
	if (!q || s.pending || entry <= q.askedAt) return;
	const topic = q.topic?.trim().replace(/\s+/g, " ");
	const outcome = q.dismissed ? "dismissed" : q.revealed ? "revealed" : q.verdict;
	if (!topic || !outcome) return;
	const priorMistakes = q.attempts?.filter((a) => a.verdict === "miss" || a.verdict === "partial").length;
	return {
		id: `${session}:${entry}`,
		at: now,
		topic,
		kind: q.kind,
		outcome,
		confidence: q.confidence ?? "unknown",
		hints: q.hints?.length ?? 0,
		...(priorMistakes && { priorMistakes }),
		...(q.trace && { revision: q.trace.revision }),
	};
}

const limit = 1024;
export function record(memory: Memory, event: ReviewEvent): Memory {
	if (memory.events.some((e) => e.id === event.id)) return memory;
	// Delayed writes must not supersede newer evidence. Stable sort preserves
	// resolution order when several entries share one millisecond.
	const events = [...memory.events, event].sort((a, b) => a.at - b.at).slice(-limit);
	return { version: 1, events };
}

export type Review = Pick<ReviewEvent, "topic" | "kind" | "outcome" | "confidence" | "revision"> & {
	attempts: number;
	mistakes: number;
	hints: number;
	weak: boolean;
	due: boolean;
	dueAt: number;
	intervalDays: number;
};

const hour = 3600000;
const spacing = [1, 3, 7, 14, 30, 60, 90];

function update(previous: Review | undefined, e: ReviewEvent, now: number): Review {
	const { topic, kind, outcome, confidence } = e;
	const revision = e.revision ?? previous?.revision;
	const changed = revision !== previous?.revision;
	const weak = outcome !== "sound" || confidence === "low" || e.hints > 0 || !!e.priorMistakes;
	const transfer = (kind === "problem" || kind === "explain" || kind === "quiz") && confidence !== "unknown";
	let intervalDays = 0;
	let dueAt = e.at;
	if (weak) {
		// Repair errors immediately. After help or a reveal, revisit unaided.
		if (outcome === "revealed") dueAt += hour / 6;
		if (outcome === "sound") dueAt += hour;
	} else if (transfer) {
		// Repeating a check early cannot move the due date or inflate the interval.
		if (!changed && previous?.intervalDays && previous.dueAt > e.at) {
			intervalDays = previous.intervalDays;
			dueAt = previous.dueAt;
		} else {
			const last = changed ? 0 : (previous?.intervalDays ?? 0);
			intervalDays = spacing.find((days) => days > last) ?? 90;
			dueAt += intervalDays * 24 * hour;
		}
	} else {
		// Recall, prediction and uncalibrated answers are not proof of transfer.
		if (previous && (!changed || previous.weak)) {
			dueAt = previous.dueAt;
			intervalDays = previous.intervalDays;
		} else dueAt += 24 * hour;
	}
	return {
		topic,
		kind,
		outcome,
		confidence,
		revision,
		attempts: (previous?.attempts ?? 0) + 1,
		mistakes:
			(previous?.mistakes ?? 0) + (e.priorMistakes ?? 0) + Number(outcome === "miss" || outcome === "partial"),
		hints: (previous?.hints ?? 0) + e.hints,
		weak: weak || (!transfer && !!previous?.weak),
		due: dueAt <= now,
		dueAt,
		intervalDays,
	};
}

function priority(r: Review) {
	if (!r.weak) return 0;
	if (r.outcome === "miss" && r.confidence === "high") return 3;
	if (r.outcome === "miss" || r.outcome === "partial") return 2;
	return 1;
}

export function review(memory: Memory, now: number): Review[] {
	const topics = new Map<string, Review>();
	for (const e of memory.events) {
		// Skipping is neither failure nor evidence for extending an interval.
		if (e.outcome === "dismissed") continue;
		const key = e.topic.toLowerCase();
		topics.set(key, update(topics.get(key), e, now));
	}
	return [...topics.values()].sort(
		(a, b) =>
			Number(b.due) - Number(a.due) ||
			(a.due ? priority(b) - priority(a) : 0) ||
			a.dueAt - b.dueAt ||
			b.mistakes - a.mistakes,
	);
}

// Model context contains no event/session identifiers or text of past exchanges.
export function compact(memory: Memory, now: number): Review[] {
	return review(memory, now)
		.filter((r) => r.weak || r.due)
		.slice(0, 6);
}

export function reviewPrompt(r: Review): string {
	const task = r.revision
		? "Check the current code first. Change one input and ask me to predict the first observable effect before tracing it."
		: "Change one premise and ask me to explain what follows and why.";
	const repair = r.weak ? " If I stumble, repair just the first missing link, then try a fresh case." : "";
	return `Start practice. ${r.revision ? "Code walkthrough: " : ""}Revisit the topic ${JSON.stringify(r.topic)}. ${task} Wait for my answer and confidence.${repair}`;
}
