import { DISMISS, HINT, parseResponse, REVEAL } from "./answers.ts";
import type { Batch, Step } from "./contract.ts";
import { validateLab } from "./lab.ts";
import { sameLandmark, validateRoute } from "./route.ts";
import { validateVisual } from "./visual.ts";
export type Phase = "probe" | "teach" | "practice";
export type Check = {
	askedAt: number;
	openedAt?: number;
	awaitingConfidence?: { answer: string; selected?: number; person: string };
	epoch?: number;
	resolvedAt?: number;
	stamp?: string;
	teaching?: string;
	demo?: Step["demo"];
	lab?: Step["lab"];
	visual?: Step["visual"];
	code?: boolean;
	hints?: string[];
	attempts?: (Pick<Step, "confidence" | "verdict"> & { answer: string; feedback: string })[];
	revealed?: boolean;
	solution?: string;
	correct?: number;
	selected?: number;
	kind: string;
	question: string;
	options?: readonly string[];
	source?: string;
	topic?: string;
};
export type LessonState = {
	active: boolean;
	figures?: { id: string; data: string; source: string; width: number; height: number }[];
	waitAt?: number;
	enhanced?: boolean;
	passages?: {
		entry: number;
		text: string;
		topic: string;
		source?: string;
		queued?: boolean;
		error?: string;
		project?: string;
	}[];
	asides?: { entry?: number; question: string; answer: string; at: number; anchor?: string }[];
	mapError?: string;
	phase: Phase;
	goal: string;
	goalStart?: number; // First history index eligible as evidence for this goal.
	basis: string;
	plan: string[];
	requires: number[][];
	cursor: number;
	draft?: Batch;
	drafts?: Batch[];
	code?: boolean;
	proposedAt?: number;
	epoch?: number;
	pending?: Check;
	history: (Check &
		Pick<Step, "trace" | "answer" | "confidence" | "feedback" | "verdict"> & {
			dismissed?: boolean;
			completionBasis?: string;
		})[];
};
export function start(): LessonState {
	return { active: true, phase: "probe", goal: "", basis: "", plan: [], requires: [], cursor: 0, history: [] };
}
function requireText(value: string | undefined, key: string) {
	if (!value?.trim()) throw new Error(`Missing ${key}`);
	return value.trim();
}

function validateTrace(trace: NonNullable<Step["trace"]>) {
	requireText(trace.revision, "revision");
	requireText(trace.scenario, "scenario");
	requireText(trace.observable, "observable");
	requireText(trace.verification, "verification");
	if (!trace.hops.length) throw new Error("Trace at least one source hop");
	for (const hop of trace.hops) {
		requireText(hop.effect, "state transition");
		const match = /^(.+):([1-9][0-9]*)(?:-([1-9][0-9]*))?$/.exec(hop.at);
		if (!match?.[1].trim() || (match[3] && Number(match[3]) < Number(match[2])))
			throw new Error("Use file:line for each source hop");
	}
}

function comparable(text: string) {
	return text
		.trim()
		.replace(/\s+/g, " ")
		.replace(/[?!.。？！]+$/, "")
		.trim()
		.toLowerCase();
}

function resolve(s: LessonState, q: Check, input: Step, entry: number): LessonState {
	if (entry <= q.askedAt) throw new Error("Wait for a new learner message before resolving this question.");
	const a = input.action;
	if (a === "dismiss") {
		const { solution: _solution, correct: _correct, awaitingConfidence: _waiting, ...rest } = q;
		return { ...s, pending: undefined, history: [...s.history, { ...rest, dismissed: true }] };
	}
	const problem = q.kind === "problem";
	if (problem ? !["hint", "reveal", "conclude"].includes(a) : a !== "evaluate")
		throw new Error("Resolve the current question first.");
	const feedback = requireText(input.feedback, "feedback");
	const { confidence = "unknown", trace } = input;
	if (a === "hint") {
		if (input.solution || (q.solution && comparable(feedback) === comparable(q.solution)))
			throw new Error("Give a nudge without revealing the solution.");
		const hints = q.hints ?? [];
		if (hints.some((h) => comparable(h) === comparable(feedback)))
			throw new Error("Give a new hint, not a repeated one.");
		const answer = input.answer?.trim();
		const attempts = answer
			? [...(q.attempts ?? []), { answer, feedback, confidence, verdict: input.verdict }]
			: q.attempts;
		// Consume this learner message: another hint or a conclusion needs another reply.
		return {
			...s,
			pending: { ...q, awaitingConfidence: undefined, askedAt: entry, hints: [...hints, feedback], attempts },
		};
	}
	const revealed = a === "reveal";
	const answer = revealed ? undefined : requireText(input.answer, "learner answer");
	let verdict: Step["verdict"] = revealed ? "unsure" : input.verdict;
	if (problem && !revealed && verdict !== "sound")
		throw new Error("Use hint for an incomplete attempt; conclude only on success.");
	let selected = input.selected;
	if (q.options && q.correct && answer) {
		selected = parseResponse(answer, q).selected ?? selected;
		if (selected !== undefined) {
			if (!q.options[selected - 1]) throw new Error("Invalid choice");
			if (selected !== q.correct) verdict = "miss";
			else if (!verdict) verdict = "sound";
		} else if (verdict === "sound") throw new Error("Specify the learner's selected option or use unsure.");
	}
	if ((s.code || q.code) && (problem || q.kind === "predict") && !trace)
		throw new Error("Include a code trace when resolving predictions and practice problems.");
	if (trace) {
		if (s.phase === "probe") throw new Error("Do not reveal traces during probing.");
		validateTrace(trace);
	}
	if (!verdict) throw new Error("Missing verdict");
	return {
		...s,
		pending: undefined,
		history: [
			...s.history,
			{
				...q,
				awaitingConfidence: undefined,
				resolvedAt: entry,
				answer,
				feedback,
				confidence: revealed ? "unknown" : confidence,
				verdict,
				trace,
				selected,
				revealed: revealed || undefined,
			},
		],
	};
}

function predictionFor(s: LessonState) {
	const current = s.plan[s.cursor];
	if (!current) return;
	return s.history.findLast(
		(h, i) =>
			i >= (s.goalStart ?? 0) && h.epoch === s.epoch && h.topic === current && h.kind === "predict" && h.answer,
	);
}

// A successful transfer is evidence, not a cursor movement. Never reach past a newer
// check on this landmark to spend an older success. Practice is a separate detour.
function completionCheck(s: LessonState) {
	const current = s.plan[s.cursor];
	if (!s.active || s.phase !== "teach" || !current || s.pending || s.proposedAt !== undefined) return;
	const check = s.history.findLast(
		(h, i) => i >= (s.goalStart ?? 0) && h.epoch === s.epoch && h.topic === current && h.kind !== "problem",
	);
	if (
		check &&
		(check.kind === "quiz" || check.kind === "explain") &&
		!check.dismissed &&
		!check.completionBasis &&
		check.answer &&
		check.resolvedAt !== undefined &&
		check.resolvedAt > check.askedAt &&
		check.verdict === "sound" &&
		(check.confidence === "medium" || check.confidence === "high") &&
		(!s.code || predictionFor(s)?.trace)
	)
		return check;
}

export function canComplete(s: LessonState) {
	return !!completionCheck(s);
}

function changeRoute(s: LessonState, plan: string[], requires: number[][], code = s.code): LessonState {
	const checked = validateRoute(plan, requires, s.cursor);
	for (let i = 0; i < s.cursor; i++) {
		if (!sameLandmark(s, checked, i)) throw new Error("Completed steps cannot change");
		checked.requires[i] = s.requires[i];
	}
	const keep = sameLandmark(s, checked, s.cursor) && !!code === !!s.code;
	if (keep && s.plan.length === checked.plan.length && s.plan.every((_, i) => sameLandmark(s, checked, i))) return s;
	return { ...s, ...checked, code, epoch: keep ? s.epoch : (s.epoch ?? 0) + 1 };
}

function proposeRoute(s: LessonState, input: Step, entry: number): LessonState {
	const first = !s.plan.length;
	if (s.phase !== "teach" || input.action !== (first ? "propose" : "refine"))
		throw new Error("Use propose once after the probe handoff, then refine only for changes.");
	const remaining = input.plan?.map((name) => requireText(name, "step"));
	if (!remaining?.length) throw new Error("Provide the remaining plan.");
	const plan = [...s.plan.slice(0, s.cursor), ...remaining];
	// With omitted edges, retain any unchanged prefix (including independent branches).
	const changed = plan.findIndex((name, i) => name !== s.plan[i]);
	const requires = input.requires
		? [...s.requires.slice(0, s.cursor), ...input.requires]
		: plan.map((_, i) => (changed < 0 || i < changed ? s.requires[i] : i ? [i] : []));
	const next = changeRoute(s, plan, requires, s.code || input.code);
	if (next === s) throw new Error("Refine only for a material plan change. Repair with a fresh check instead.");
	return { ...next, proposedAt: entry, basis: first ? s.basis : requireText(input.basis, "reason for the change") };
}

export function advance(s: LessonState, input: Step, entry: number): LessonState {
	if (!s.active) throw new Error("Learning mode is paused.");
	const a = input.action;
	if (input.lab || input.visual) {
		if (s.phase !== "teach" || !["quiz", "explain"].includes(a) || !input.teaching?.trim())
			throw new Error("Include experiments with a teaching card only.");
		if (input.lab) validateLab(input.lab);
		if (input.visual) {
			validateVisual(input.visual);
			if (input.visual.figure) {
				const figure = s.figures?.find((f) => f.id === input.visual?.figure);
				if (!figure || figure.width !== input.visual.width || figure.height !== input.visual.height)
					throw new Error("Use a saved figure ID and its exact dimensions.");
			}
		}
	}
	if (input.demo) {
		if (s.phase !== "teach" || !["quiz", "explain"].includes(a) || !input.teaching?.trim())
			throw new Error("Demonstrations belong with a teaching explanation before a new transfer check.");
		const labels = input.demo.cases.map((item) => requireText(item.label, "case label"));
		if (new Set(labels).size !== labels.length) throw new Error("Use different demonstration cases.");
	}
	if (input.trace && !["evaluate", "conclude", "reveal"].includes(a))
		throw new Error("Reveal code traces only when resolving a question.");
	if (a === "new_goal") {
		if (s.pending) throw new Error("Resolve the current question before starting a new goal.");
		return {
			...s,
			phase: "probe",
			goal: "",
			goalStart: s.history.length,
			basis: "",
			plan: [],
			requires: [],
			cursor: 0,
			proposedAt: undefined,
			code: undefined,
			epoch: (s.epoch ?? 0) + 1,
		};
	}
	if (a === "agree") {
		if (s.phase !== "teach" || !s.plan.length || s.proposedAt === undefined || s.pending)
			throw new Error("No route awaiting agreement.");
		if (entry <= s.proposedAt) throw new Error("Wait for a new learner message agreeing to the route.");
		return { ...s, proposedAt: undefined };
	}
	if (s.phase === "teach" && s.proposedAt !== undefined && a !== "refine" && a !== "practice")
		throw new Error("Wait for route agreement before teaching. Use agree or refine.");
	if (s.phase === "teach" && !s.plan.length && a !== "propose" && a !== "practice")
		throw new Error("Use propose with a plan before teaching.");
	if (a === "extract") {
		if (s.phase !== "teach" || !input.batch?.claims.length || s.draft)
			throw new Error("Extract once per review, from teaching with nonempty claims.");
		return { ...s, draft: input.batch, mapError: undefined };
	}
	if (s.pending) return resolve(s, s.pending, input, entry);
	if (a === "practice" && s.phase !== "practice") return { ...s, phase: "practice" };
	if (a === "resume" && s.phase === "practice") return { ...s, phase: s.goal ? "teach" : "probe" };
	if (a === "probe_done") {
		if (s.phase !== "probe") throw new Error("Not in probing.");
		if (input.plan !== undefined || input.requires !== undefined)
			throw new Error("Hand off goal and basis only. The teacher will propose a plan.");
		if (!s.history.slice(s.goalStart).some((h) => (h.kind === "probe" || h.kind === "recall") && h.answer))
			throw new Error("Probe first; establish a starting point for this goal.");
		return {
			...s,
			phase: "teach",
			code: s.code || input.code,
			goal: requireText(input.goal, "learning goal"),
			basis: requireText(input.basis, "evidence and gaps"),
		};
	}
	if (a === "propose" || a === "refine") return proposeRoute(s, input, entry);
	if (a === "complete") {
		const check = completionCheck(s);
		if (!check) throw new Error("Complete requires a current sound transfer check with medium or high confidence.");
		const completionBasis = requireText(input.basis, "basis for completing this landmark");
		return {
			...s,
			cursor: s.cursor + 1,
			history: s.history.map((h) => (h === check ? { ...h, completionBasis } : h)),
		};
	}
	const allowed = {
		probe: ["probe", "recall"],
		teach: ["predict", "quiz", "explain", "recall"],
		practice: ["problem"],
	};
	if (!allowed[s.phase].includes(a)) throw new Error(`Invalid action for ${s.phase}`);
	if (s.phase === "teach" && !s.plan[s.cursor]) throw new Error("Plan complete. Practice or refine.");
	const question = requireText(input.question, "question");
	const topic = s.phase === "teach" ? s.plan[s.cursor] : input.topic?.trim() || undefined;
	if (s.phase === "teach" && a !== "predict") {
		// A repair can reuse the evidence for this step, not the same question.
		const prediction = predictionFor(s);
		if (s.code && !prediction?.trace)
			throw new Error("Resolve a prediction with a trace for this step before checking transfer.");
		if (
			(a === "quiz" || a === "explain") &&
			!prediction &&
			!input.teaching?.trim() &&
			!s.history.some(
				(h, i) => i >= (s.goalStart ?? 0) && h.topic === topic && h.epoch === s.epoch && h.teaching?.trim(),
			)
		)
			throw new Error("Teach the inference before checking transfer; supply teaching or resolve a prediction.");
		if (
			s.history.some(
				(h, i) => i >= (s.goalStart ?? 0) && !h.dismissed && comparable(h.question) === comparable(question),
			)
		)
			throw new Error("Check transfer with a different question.");
	}
	if (input.correct !== undefined && !input.options?.[input.correct - 1])
		throw new Error("Correct must be a 1-based option number");
	if (input.options && input.correct === undefined) throw new Error("Commit the correct option number before asking");
	if (a === "problem" && !input.solution?.trim()) throw new Error("Commit a worked solution before posing a problem");
	const options = input.options?.map((v) => requireText(v, "option"));
	if (options && (!["predict", "quiz", "probe"].includes(a) || new Set(options).size !== options.length))
		throw new Error("Use distinct choices for a probe or quiz");
	if (
		options?.some(
			(o) =>
				/[\r\n]|\(confidence:\s*(low|medium|high)\)$/i.test(o) ||
				/^side question:/i.test(o) ||
				[HINT, REVEAL, DISMISS].includes(o),
		)
	)
		throw new Error("Use single-line choices without answer metadata or lesson commands.");
	return {
		...s,
		code: s.code || (s.phase === "probe" && input.code) || undefined,
		pending: {
			openedAt: entry,
			askedAt: entry,
			epoch: s.epoch,
			teaching: s.phase === "teach" && (a === "quiz" || a === "explain") ? input.teaching : undefined,
			demo: input.demo,
			lab: input.lab,
			visual: input.visual,
			solution: input.solution?.trim(),
			correct: input.correct,
			kind: a,
			question,
			code: a === "problem" ? input.code : undefined,
			options,
			source: input.source,
			topic,
		},
	};
}
export function revise(s: LessonState, plan: string[], requires: number[][]) {
	if (!s.active || s.pending || s.phase !== "teach" || !s.plan.length)
		throw new Error("Finish the active question and return to a teaching plan before editing.");
	return changeRoute(s, plan, requires);
}
export function learnerView(s: LessonState): LessonState {
	const view = publicState(s);
	const pending =
		view.pending && s.phase !== "teach" ? { ...view.pending, topic: undefined, source: undefined } : view.pending;
	const history = s.goal
		? s.history
		: s.history.map((item, i) => {
				if (i < (s.goalStart ?? 0) || item.kind === "problem") return item;
				const { correct: _correct, solution: _solution, topic: _topic, ...h } = item;
				return { ...h, feedback: undefined, verdict: undefined };
			});
	return { ...view, pending, history };
}
export function publicState(s: LessonState): LessonState {
	if (!s.pending) return s;
	const { solution: _solution, correct: _correct, ...pending } = s.pending;
	if (pending.awaitingConfidence) pending.awaitingConfidence = { ...pending.awaitingConfidence, person: "" };
	return { ...s, pending };
}
function excerpt(text: string | undefined, limit = 240) {
	return text && text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function evidence(h: LessonState["history"][number]) {
	return {
		kind: h.kind,
		topic: h.topic,
		question: excerpt(h.question),
		verdict: h.verdict,
		confidence: h.confidence,
		feedback: excerpt(h.feedback),
		completionBasis: excerpt(h.completionBasis),
		dismissed: h.dismissed,
		revealed: h.revealed,
		hints: h.hints?.length,
		source: h.source,
		revision: h.trace?.revision,
		observable: h.trace?.observable,
	};
}

export function summary(s: LessonState) {
	const { pending } = publicState(s);
	const history = s.goalStart ? s.history.slice(s.goalStart) : s.history;
	const earlier = history.slice(0, -4);
	const current = s.plan[s.cursor];
	const prediction = predictionFor(s);
	// Keep starting evidence and a few older repair targets, not a second transcript.
	const baseline = earlier.find((h) => (h.kind === "probe" || h.kind === "recall") && h.answer);
	const revisit = earlier.filter(
		(h) =>
			h !== baseline &&
			!h.dismissed &&
			(h.verdict !== "sound" || h.confidence === "low" || h.confidence === "unknown" || h.hints?.length),
	);
	return {
		...s,
		figures: s.figures?.map(({ id, source, width, height }) => ({ id, source, width, height })),
		passages: undefined,
		passageAnchors: s.passages
			?.slice(-4)
			.map((p) => ({ entry: p.entry, topic: p.topic, preview: excerpt(p.text, 160) })),
		draft: !!s.draft,
		drafts: s.drafts?.length,
		pending: pending && {
			...pending,
			hintCount: pending.hints?.length,
			hints: pending.hints?.slice(-3).map((h) => excerpt(h, 480)),
			attempts: pending.attempts
				?.slice(-2)
				.map((a) => ({ answer: excerpt(a.answer, 480), verdict: a.verdict, confidence: a.confidence })),
		},
		asides: s.asides?.slice(-2).map((a) => ({
			...a,
			question: excerpt(a.question),
			answer: excerpt(a.answer, 480),
			anchor: excerpt(a.anchor),
		})),
		earlier: earlier.length
			? { count: earlier.length, baseline: baseline && evidence(baseline), revisit: revisit.slice(-5).map(evidence) }
			: undefined,
		history: history.slice(-4).map((h) => ({
			...evidence(h),
			answer: excerpt(h.answer, 480),
			selected: h.selected,
			solution: !pending && h.kind === "problem" && h === s.history.at(-1) ? h.solution : undefined,
		})),
		prediction: prediction ? evidence(prediction) : undefined,
		current,
		completed: s.cursor,
		canComplete: canComplete(s),
	};
}
