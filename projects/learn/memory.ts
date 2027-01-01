import type { Check, LessonState } from "./lesson.ts";
import { keyOf as normalized } from "./practice.ts";

type Mistake = NonNullable<Check["mistake"]>;
type Mode = NonNullable<Check["mode"]>;
type Counts = Record<Mistake, number>;
function emptyCounts(): Counts {
	return { cue: 0, discrimination: 0, execution: 0, careless: 0, structural: 0 };
}
const diagnoses = Object.keys(emptyCounts()) as Mistake[];

export const repair: Record<Mistake, string> = {
	cue: "Identify the clue that calls for this idea.",
	discrimination: "Contrast two plausible approaches and name the deciding difference.",
	execution: "Trace the steps and check the first one that went wrong.",
	careless: "Use a quick check to catch the slip before submitting.",
	structural: "Rebuild the missing prerequisite, then connect it to the whole problem.",
};

// One opt-in log per learner and project, never merged into the shared proposition map.
export type ReviewEvent = {
	id: string;
	at: number;
	topic: string;
	kind: string;
	outcome: "sound" | "partial" | "miss" | "unsure" | "revealed" | "dismissed" | "movedOn";
	probability?: number;
	confidence: "high" | "medium" | "low" | "unknown";
	hints: number;
	priorMistakes?: number;
	revision?: string;
	mistake?: Mistake;
	mistakeCounts?: Counts;
	mode?: Mode;
	surface?: string;
	rung?: number;
	needsRetest?: boolean;
};
export type Memory = { version: 1; events: ReviewEvent[] };
export function emptyMemory(): Memory {
	return { version: 1, events: [] };
}

// Called immediately after a resolution. Unlabelled legacy checks have no stable
// concept; neither a question nor the learner's words are safe fallback labels.
export function eventFor(s: LessonState, session: string, entry: number, now: number): ReviewEvent | undefined {
	const q = s.history.at(-1);
	if (!q || q.stale || s.pending || entry <= q.askedAt) return;
	const topic = q.topic?.trim().replace(/\s+/g, " ");
	const outcome =
		q.outcome === "movedOn"
			? "movedOn"
			: q.dismissed || q.outcome === "dismissed"
				? "dismissed"
				: q.revealed || q.outcome === "surrendered"
					? "revealed"
					: q.verdict;
	if (!topic || !outcome) return;
	const priorMistakes = q.attempts?.filter((a) => a.verdict !== "unsure" || !!a.mistake).length ?? 0;
	const mistakeCounts = emptyCounts();
	let mistake: Mistake | undefined;
	function count(type: Mistake | undefined) {
		if (!type) return;
		mistakeCounts[type]++;
		if (mistake !== "structural") mistake = type;
	}
	for (const attempt of q.attempts ?? []) count(attempt.mistake);
	// A resolved practice problem may mirror the last attempt's diagnosis.
	// Only assessments have a separate final wrong answer.
	if (!mistake || outcome === "miss" || outcome === "partial" || outcome === "unsure") count(q.mistake);
	const surface = q.surface?.trim().replace(/\s+/g, " ");
	return {
		id: `${session}:${entry}`,
		at: now,
		topic,
		kind: q.kind,
		outcome,
		...(q.probability !== undefined && { probability: q.probability }),
		confidence: q.confidence ?? "unknown",
		hints: q.hints?.length ?? 0,
		...(priorMistakes && { priorMistakes }),
		...(mistake && { mistake, mistakeCounts }),
		...(q.mode && { mode: q.mode }),
		...(surface && { surface }),
		...(q.rung !== undefined && { rung: q.rung }),
		...((q.needsRetest || q.outcome === "solvedWithHints") && { needsRetest: true }),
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

export type Review = Omit<ReviewEvent, "id" | "at" | "priorMistakes"> & {
	attempts: number;
	mistakes: number;
	weak: boolean;
	due: boolean;
	dueAt: number;
	intervalDays: number;
};

const hour = 3600000;
const spacing = [1, 3, 7, 14, 30, 60, 90];

function weak(e: ReviewEvent) {
	return (
		e.outcome !== "sound" ||
		e.confidence === "low" ||
		e.hints > 0 ||
		e.rung !== undefined ||
		!!e.priorMistakes ||
		!!e.needsRetest ||
		!!e.mistake ||
		// v1 uncalibrated successes have no practice metadata. They remain
		// neutral, but never discharge a later-format retest.
		(e.kind === "problem" && e.confidence === "unknown" && !!(e.mode || e.surface))
	);
}

// Each practice mode needs its own independent transfer. Keep all failed
// surfaces during replay, but expose just the next target in the topic row.
type Targets = Map<Mode, { event: ReviewEvent; surfaces: Set<string> }>;
function retest(targets: Targets, e: ReviewEvent) {
	if (e.kind === "problem") {
		const mode = e.mode ?? "recall";
		const target = targets.get(mode);
		const surface = normalized(e.surface ?? "");
		if (weak(e)) {
			const surfaces = target?.surfaces ?? new Set<string>();
			if (surface) surfaces.add(surface);
			const prior = target?.event.mistake;
			const mistake = prior === "structural" ? prior : (e.mistake ?? prior);
			targets.set(mode, { event: { ...e, mode, mistake }, surfaces });
		} else if (
			target &&
			e.confidence !== "unknown" &&
			(!target.surfaces.size || (surface && !target.surfaces.has(surface)))
		) {
			targets.delete(mode);
		}
	}
	return [...targets.values()].map((t) => t.event).sort((a, b) => severity(b) - severity(a) || a.at - b.at)[0];
}

function update(previous: Review | undefined, e: ReviewEvent, now: number, target?: ReviewEvent): Review {
	const { topic, kind, outcome, confidence, probability, mode, mistake, surface, rung } = target ?? e;
	const revision = e.revision ?? previous?.revision;
	const changed = revision !== previous?.revision;
	const needsWork = !!target || weak(e);
	const transfer = (kind === "problem" || kind === "explain" || kind === "quiz") && confidence !== "unknown";
	let intervalDays = 0;
	let dueAt = target?.at ?? e.at;
	if (needsWork) {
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
	let mistakeCounts = previous?.mistakeCounts;
	if (e.mistakeCounts || e.mistake) {
		mistakeCounts = { ...(mistakeCounts ?? emptyCounts()) };
		for (const type of diagnoses) mistakeCounts[type] += e.mistakeCounts?.[type] ?? Number(type === e.mistake);
	}
	return {
		topic,
		kind,
		outcome,
		confidence,
		probability,
		revision,
		mode,
		mistake: mistake ?? (!transfer && previous?.weak ? previous.mistake : undefined),
		mistakeCounts,
		surface,
		rung,
		needsRetest: !!target,
		attempts: (previous?.attempts ?? 0) + 1,
		mistakes:
			(previous?.mistakes ?? 0) + (e.priorMistakes ?? 0) + Number(e.outcome === "miss" || e.outcome === "partial"),
		hints: (previous?.hints ?? 0) + e.hints,
		weak: needsWork || (!transfer && !!previous?.weak),
		due: dueAt <= now,
		dueAt,
		intervalDays,
	};
}

function severity(r: Pick<ReviewEvent, "outcome" | "confidence" | "mistake">) {
	if (r.mistake === "structural") return 4;
	if (r.outcome === "miss" && r.confidence === "high") return 3;
	if (r.outcome === "miss" || r.outcome === "partial") return 2;
	return 1;
}

export function review(memory: Memory, now: number): Review[] {
	const topics = new Map<string, Review>();
	const pending = new Map<string, Targets>();
	for (const e of memory.events) {
		// A bare skip is neutral; dismissing after a miss cannot erase it.
		if (e.outcome === "dismissed" && !e.priorMistakes && !e.needsRetest && !e.mistake) continue;
		const key = normalized(e.topic);
		const targets: Targets = pending.get(key) ?? new Map();
		pending.set(key, targets);
		topics.set(key, update(topics.get(key), e, now, retest(targets, e)));
	}
	return [...topics.values()].sort(
		(a, b) =>
			Number(b.due) - Number(a.due) ||
			(a.due ? (b.weak ? severity(b) : 0) - (a.weak ? severity(a) : 0) : 0) ||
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
	const focus = r.mode
		? ` Give me a new ${r.mode} problem without hints${r.surface ? `, using a different surface from ${JSON.stringify(r.surface)}` : ""}.`
		: "";
	const help = r.weak
		? ` If I stumble, repair just the first missing link, then try a fresh case.${r.mistake ? ` ${repair[r.mistake]}` : ""}`
		: "";
	return `Start practice. ${r.revision ? "Code walkthrough: " : ""}Revisit the topic ${JSON.stringify(r.topic)}.${focus} ${task} Wait for my answer and confidence.${help}`;
}
