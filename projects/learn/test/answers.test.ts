import assert from "node:assert/strict";
import { it } from "node:test";
import {
	DISMISS,
	displayChoices,
	formatResponse,
	HINT,
	MOVE_ON,
	parseResponse,
	REVEAL,
	rating,
	startsCollapsed,
	UNSURE,
} from "../answers.ts";
import { advance, type Check, start } from "../lesson.ts";

const q: Check = {
	askedAt: 7,
	kind: "predict",
	question: "First visible effect?",
	options: ["Return", "Return stale", "Retry"],
	correct: 1,
	solution: "Private reference solution",
};

it("offers the lesson first only on a taught quiz or explanation", () => {
	for (const kind of ["quiz", "explain"]) {
		const taught = { ...q, kind, teaching: "Check freshness before using a cached result." };
		assert.ok(startsCollapsed(taught));
		assert.ok(startsCollapsed({ ...taught, teaching: " " }));
		assert.ok(!startsCollapsed({ ...taught, awaitingConfidence: { person: "", answer: "Return" } }));
	}
	for (const kind of ["probe", "predict", "problem", "recall"]) {
		assert.ok(!startsCollapsed({ ...q, kind, teaching: "Prediction first." }));
	}
});

it("shuffles independently of the key and keeps original choice IDs through attempts and restores", () => {
	const options = Object.freeze(["Return", "Return stale", "Retry", "Throw"]);
	const check = { ...q, options, openedAt: q.askedAt };
	const layouts = new Set<string>();
	for (let n = 0; n < 24; n++) {
		const lesson = `lesson:${n}`;
		const choices = displayChoices(check, lesson);
		assert.deepEqual(
			choices,
			displayChoices(
				{
					...check,
					askedAt: 12,
					attempts: [{ answer: "Retry", feedback: "Look at expiry." }],
					hints: ["Start at the guard."],
					correct: 4,
					solution: undefined,
				},
				lesson,
			),
		);
		assert.deepEqual(choices.map((c) => c.selected).sort(), [1, 2, 3, 4]);
		layouts.add(choices.map((c) => c.selected).join(","));
		for (const { text, selected } of choices) {
			const message = formatResponse(check, "", selected, "medium");
			assert.equal(message, `${text} (Confidence: medium)`);
			assert.equal(text, options[selected - 1]);
			assert.equal(parseResponse(message, check).selected, selected);
		}
	}
	assert.ok(layouts.size > 1);
	assert.deepEqual(displayChoices({ ...q, options: undefined }, "lesson"), []);
});

it("drafts just the chosen option, rationale and confidence in one editable message", () => {
	const reason = " The guard fires.\nNo fetch. ";
	const draft = formatResponse(q, reason, 2, "low");
	assert.equal(draft, "Return stale\nReason: The guard fires.\nNo fetch. (Confidence: low)");
	assert.deepEqual(parseResponse(draft, q), {
		answer: "Return stale\nReason: The guard fires.\nNo fetch.",
		selected: 2,
		confidence: "low",
	});
});

it("does not draft a rationale or a confidence rating as an answer by itself", () => {
	assert.equal(formatResponse(q, "Only a reason", undefined, "high"), "");
	assert.equal(formatResponse(q, "", 4, "low"), "");
	assert.equal(formatResponse({ ...q, options: undefined }, " \n", undefined, "medium"), "");
});

it("accepts legacy pasted choices with trailing spaces and mixed-case confidence", () => {
	assert.deepEqual(parseResponse(" Return   (Confidence: HIGH) \n", q), {
		answer: "Return",
		selected: 1,
		confidence: "high",
	});
	assert.deepEqual(parseResponse("Retry ", q), { answer: "Retry", selected: 3 });
	assert.equal(formatResponse(q, "", 1, "high"), "Return (Confidence: high)");
});

it("honors edits, never inferring a choice from a prefix or mention", () => {
	for (const answer of ["A", "return", "Return later", "Return or Retry", "We should Retry"]) {
		assert.deepEqual(parseResponse(answer, q), { answer });
	}
	const draft = formatResponse(q, "Guard", 1, "medium");
	assert.equal(parseResponse(draft.replace("Return", "Retry"), q).selected, 3);
	assert.equal(parseResponse(draft.replaceAll("\n", "\r\n"), q).selected, 1);
});

it("rejects pasted redrafts rather than grading the first option with the last confidence", () => {
	const first = formatResponse(q, "Cache hit", 1, "low");
	const last = formatResponse(q, "Cache expired", 3, "high");
	for (const text of [
		`${first} ${last}`,
		`${first}${last}`,
		`${first}\nRetry`,
		`${last} ${last}`,
		"Return\nReason: Cached. Retry\nReason: Stale.",
		"Return Retry\r\nReason: Changed my mind (Confidence: high)",
		"Return Retry",
		"Return\nRetry",
	]) {
		assert.throws(() => parseResponse(text, q), /one answer/);
	}
	const state = { ...start(), pending: q };
	assert.throws(
		() =>
			advance(
				state,
				{
					action: "evaluate",
					revision: 1,
					answer: `${first} ${last}`,
					selected: 1,
					verdict: "sound",
					feedback: "OK",
				},
				8,
			),
		/one answer/,
	);
	assert.equal(state.pending, q);
	assert.equal(state.history.length, 0);
});

it("rejects stacked confidence replies but accepts an actual explanation referring to alternatives", () => {
	const free = { ...q, options: undefined };
	const doubled = "Skip (Confidence: low) Fetch (confidence: HIGH)";
	assert.throws(() => parseResponse(doubled, free), /one answer/);
	assert.throws(() => parseResponse(`${doubled} and more`, free), /one answer/);
	const waiting = { ...free, awaitingConfidence: { answer: "Skip", person: "me" } };
	for (const text of ["Low High", "Medium (Confidence: low)", "(Confidence: low) High"])
		assert.throws(() => parseResponse(text, waiting), /one answer/);
	assert.equal(parseResponse("Low", waiting).answer, "Low");
	const rationale = "Retry is for misses.\nReturn stale is unnecessary here.";
	assert.deepEqual(parseResponse(formatResponse(q, rationale, 1, "high"), q), {
		answer: `Return\nReason: ${rationale}`,
		selected: 1,
		confidence: "high",
	});
});

it("honors a whole option even when its words are other options", () => {
	const check = { ...q, options: ["Cache", "miss", "Cache miss"] };
	assert.equal(parseResponse(formatResponse(check, "No entry", 3, "medium"), check).selected, 3);
});

it("keeps a literal option that resembles a confidence token or a rationale", () => {
	const options = ["Return", "Return (Confidence: low)", "Return\nReason: no fetch"];
	for (const [index, answer] of options.entries()) {
		assert.deepEqual(parseResponse(answer, { ...q, options }), { answer, selected: index + 1 });
	}
});

it("retains free-form work, including multiline code, with optional confidence", () => {
	const problem = { ...q, kind: "problem", options: undefined };
	const answer = "if (expired) {\n  return fetch(key);\n}";
	assert.equal(formatResponse(problem, answer), answer);
	assert.deepEqual(parseResponse(formatResponse(problem, answer, undefined, "medium"), problem), {
		answer,
		confidence: "medium",
	});
	assert.deepEqual(parseResponse("Depends (confidence: maybe)", problem), { answer: "Depends (confidence: maybe)" });
});

it("uses distinct human commands for coaching, revealing and skipping", () => {
	assert.equal(HINT, "Give me a hint.");
	assert.equal(REVEAL, "End practice and show the solution.");
	assert.equal(DISMISS, "Dismiss this question.");
	assert.equal(UNSURE, "I don't know.");
	assert.equal(MOVE_ON, "Move on without showing the solution.");
	assert.equal(rating(UNSURE), undefined);
});
it("accepts standalone ratings without reading confidence into an explanation", () => {
	assert.equal(rating("High"), "high");
	assert.equal(rating("(Confidence: MEDIUM)"), "medium");
	assert.equal(rating("low confidence because I guessed"), undefined);
	assert.equal(rating("High or low"), undefined);
});

it("recognizes punctuated and conversational short ratings on saved answers", () => {
	const waiting = { ...q, awaitingConfidence: { answer: "Return", person: "learner" } };
	for (const [text, expected] of [
		["low.", "low"],
		["  HIGH!  ", "high"],
		["Medium confidence.", "medium"],
		["Confidence: HIGH.", "high"],
		["(Confidence: low).", "low"],
		["My confidence is high.", "high"],
		["I'd say medium.", "medium"],
		["I’d say low", "low"],
		["I'd go with medium.", "medium"],
		["I have high confidence!", "high"],
		["I'm at low confidence.", "low"],
	]) {
		assert.equal(rating(text), expected, text);
		assert.doesNotThrow(() => parseResponse(text, waiting));
	}
	for (const text of [
		"I'm not confident",
		"Not low.",
		"high, maybe",
		"I don't know.",
		"low or medium",
		"high. low.",
		"High confidence because I read the code.",
		"Choose High",
		"Retry (Confidence: high)",
		"Low (Confidence: medium)",
		"High\nReason: it worked.",
	]) {
		assert.equal(rating(text), undefined, text);
	}
	assert.throws(() => parseResponse("Medium confidence. (Confidence: high)", waiting), /one answer/);
});

it("retains the LearnHarness probability including zero and an untouched coin flip", () => {
	const choice = { ...q, options: ["C", "D"] };
	for (const n of [0, 30, 50, 70, 90, 100]) {
		const result = parseResponse(formatResponse(choice, "because", 1, n), choice);
		assert.equal(result.probability, n);
		assert.equal(result.selected, 1);
		assert.equal(result.answer, "C\nReason: because");
		assert.equal(result.confidence, n >= 90 ? "high" : n >= 70 ? "medium" : "low");
	}
});
