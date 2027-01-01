import type { Step } from "./contract.ts";
import type { Check } from "./lesson.ts";

export const HINT = "Give me a hint.";
export const REVEAL = "End practice and show the solution.";
export const DISMISS = "Dismiss this question.";

type Response = { answer: string; selected?: number; confidence?: Step["confidence"] };

// The draft stays editable. Never serialize a selection index, answer key or solution.
export function formatResponse(q: Check, text: string, selected?: number, confidence?: Step["confidence"]) {
	const option = selected && q.options?.[selected - 1];
	if (q.options && !option) return "";
	const words = text.trim();
	const answer = option ? option + (words ? `\nReason: ${words}` : "") : words;
	if (!answer) return "";
	return confidence && confidence !== "unknown" ? `${answer} (Confidence: ${confidence})` : answer;
}

export function rating(text: string) {
	const m = /^(?:\(confidence:\s*(low|medium|high)\)|(low|medium|high))$/i.exec(text.trim());
	return (m?.[1] ?? m?.[2])?.toLowerCase() as Step["confidence"] | undefined;
}
export function parseResponse(text: string, q: Check): Response {
	const response: Response = { answer: text.trim() };
	const options = q.options ?? [];
	// A literal option can itself look like metadata. Prefer it over an inferred choice.
	const literal = options.indexOf(response.answer);
	if (literal !== -1) return { ...response, selected: literal + 1 };
	const suffix = /\(confidence:\s*(low|medium|high)\)$/i.exec(response.answer);
	if (suffix) {
		response.confidence = suffix[1].toLowerCase() as Step["confidence"];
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
	const confidenceTags = text.match(/\(confidence:\s*(low|medium|high)\)/gi)?.length ?? 0;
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
