import type { Step } from "./contract.ts";
import { questionDisplayOptions, questionNeedsReveal } from "./generated/learnharness-questions.ts";
import type { Check } from "./lesson.ts";

export const HINT = "Give me a hint.";
export const REVEAL = "End practice and show the solution.";
export const DISMISS = "Dismiss this question.";
export const UNSURE = "I don't know.";
export const MOVE_ON = "Move on without showing the solution.";

type Response = { probability?: number; answer: string; selected?: number; confidence?: Step["confidence"] };

export function startsCollapsed(q: Check) {
	return !q.awaitingConfidence && questionNeedsReveal(q.kind, { type: "check" }, "teach");
}
export function displayChoices(q: Check, lesson: string) {
	const raw = q.options?.map((label, i) => ({ label, value: String(i + 1) }));
	const seed = `${lesson}:${q.openedAt ?? ""}:${q.question}`;
	return questionDisplayOptions(raw, "quiz", false, seed).options.map((o) => ({
		text: o.label,
		selected: Number(o.value),
	}));
}
// The draft stays editable. Never serialize a selection index, answer key or solution.
export function formatResponse(q: Check, text: string, selected?: number, confidence?: Step["confidence"] | number) {
	const option = selected && q.options?.[selected - 1];
	if (q.options && !option) return "";
	const words = text.trim();
	const answer = option ? option + (words ? `\nReason: ${words}` : "") : words;
	if (!answer) return "";
	if (typeof confidence === "number") return `${answer} (Confidence: ${confidence}%)`;
	return confidence && confidence !== "unknown" ? `${answer} (Confidence: ${confidence})` : answer;
}

export function rating(text: string) {
	// Match whole replies only. A hedge, negation, second rating or explanation
	// must never turn into confidence for a previously saved answer.
	const reply = text.trim().toLowerCase().replace(/\s+/gu, " ");
	if (reply.length > 64) return;
	const value = reply
		.replace(/[.!?,…]+$/u, "")
		.trimEnd()
		.replace(/^\( *([^()]+?) *\)$/, "$1");
	const level =
		/^(?:my )?confidence(?: is | *: *| )(low|medium|high)$/.exec(value) ??
		/^(?:i(?:['’]d| would) (?:say|go with) )?(low|medium|high)(?: confidence)?$/.exec(value) ??
		/^i(?: have|['’]m at| am at) (low|medium|high) confidence$/.exec(value);
	return level?.[1] as Step["confidence"] | undefined;
}
export function parseResponse(text: string, q: Check): Response {
	const response: Response = { answer: text.trim() };
	const options = q.options ?? [];
	// A literal option can itself look like metadata. Prefer it over an inferred choice.
	const literal = options.indexOf(response.answer);
	if (literal !== -1) return { ...response, selected: literal + 1 };
	const suffix = /\(confidence:\s*(low|medium|high|100%|[0-9]{1,2}%)\)$/i.exec(response.answer);
	// The worker matches standalone ratings to the original author and held answer.
	// A punctuated "(Confidence: high)." is not a malformed edited answer.
	if (!suffix && q.awaitingConfidence && rating(response.answer)) return response;
	if (suffix) {
		if (suffix[1].endsWith("%")) {
			const pct = Number(suffix[1].slice(0, -1));
			response.probability = pct;
			// Preserve exact probability separately. Older completion and spacing
			// rules use bands; a coin flip (or worse) cannot clear a transfer.
			response.confidence = pct >= 90 ? "high" : pct >= 70 ? "medium" : "low";
		} else response.confidence = suffix[1].toLowerCase() as Step["confidence"];
		response.answer = response.answer.slice(0, suffix.index).trimEnd();
	}
	const exact = options.indexOf(response.answer);
	if (exact !== -1) return { ...response, selected: exact + 1 };

	// Old drafts could contain two answers pasted end to end. Don't combine the
	// first option with the last confidence, or let a tool guess a selection.
	const fields = response.answer.split(/\r?\nReason:/i, 3);
	const choice = fields[0].trim();
	const stacked =
		!options.includes(choice) &&
		options.some((o) => choice.startsWith(o) && options.includes(choice.slice(o.length).trim()));
	const confidenceTags = text.match(/\(confidence:\s*(low|medium|high|100%|[0-9]{1,2}%)\)/gi)?.length ?? 0;
	const stackedRatings = /^(?:low|medium|high)(?:\s+(?:low|medium|high))+$/i.test(response.answer);
	if (
		confidenceTags > 1 ||
		(confidenceTags && !response.confidence && (options.length || q.awaitingConfidence)) ||
		(q.awaitingConfidence && (stackedRatings || (response.confidence && rating(response.answer)))) ||
		(options.length && (fields.length > 2 || stacked))
	)
		throw new Error("Send one answer with at most one confidence rating. Please remove any earlier drafts.");

	// Preserve the learner's rationale verbatim. Never guess from a prefix or a mention.
	const index = options.indexOf(fields[0]);
	if (fields.length === 2 && index !== -1) response.selected = index + 1;
	return response;
}
