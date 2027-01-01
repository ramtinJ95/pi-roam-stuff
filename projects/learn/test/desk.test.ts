import assert from "node:assert/strict";
import { it } from "node:test";
import { INPUT_ENTRY } from "@earendil-works/pi-roam/v1/harness";
import type { EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { cite, filterLines, fit, lessonLines, messageLines } from "../desk.ts";
import { start } from "../lesson.ts";
import { sidePrompt } from "../side.ts";

function message(id: number, content: unknown[]) {
	return { kind: "pi.assistant", id, model: [{ role: "assistant", content }] } as unknown as EntryRecord;
}
it("indexes real Pi message types, excluding thoughts, tool arguments, mention expansions and digests", () => {
	const response = message(7, [
		{ type: "thinking", thinking: "# Don't leak" },
		{ type: "toolCall", arguments: { solution: "hidden" } },
		{ type: "text", text: "## Intro\nHello" },
	]);
	const input = {
		kind: INPUT_ENTRY,
		id: 6,
		data: { author: { kind: "person", person: "ann" }, chat: { messages: 1 }, mentions: [{ blocks: 1 }] },
		model: [
			{
				role: "user",
				content: ["sender", "digest", "What's next?", "private expansion"].map((text) => ({ type: "text", text })),
			},
		],
	} as unknown as EntryRecord;
	assert.deepEqual(messageLines(input), [
		{ at: 6, kind: "Message", label: "What's next?", author: "Learner", person: "ann" },
	]);
	assert.equal(filterLines(messageLines(input), "Mine", "", "ann").length, 1);
	assert.equal(filterLines(messageLines(input), "Mine", "", "ben").length, 0);
	assert.deepEqual(messageLines(response), [
		{ at: 7, kind: "Message", label: "## Intro\nHello", author: "Tutor" },
		{ at: 7, kind: "Heading", label: "Intro", heading: 0 },
	]);
	assert.deepEqual(messageLines({ ...response, kind: "pi.tool-result" }), []);
});
it("jumps by entry and ordinal even when Markdown headings repeat inside the same message", () => {
	const rows = [13, 9].flatMap((id) =>
		messageLines(
			message(id, [{ type: "text", text: "## **Block**\n\n~~~md\n# Hidden\n~~~\n\nOther\n===\n\n> ### Block" }]),
		),
	);
	assert.deepEqual(
		filterLines(rows, "Heading", "block").map((line) => [line.at, line.heading]),
		[
			[9, 0],
			[9, 2],
			[13, 0],
			[13, 2],
		],
	);
	assert.equal(filterLines(rows, "Heading", "Hidden").length, 0);
	assert.equal(filterLines(rows, "Message", "Hidden").length, 2);
});
it("keys duplicate questions and demos to their opening entry, not a later hint or confidence turn", () => {
	const q = {
		kind: "explain",
		question: "Which hit?",
		teaching: "## A\n\n## A",
		demo: { title: "Guard", cases: [] },
		solution: "hidden",
		correct: 2,
	};
	const lines = lessonLines({
		...start(),
		pending: { ...q, askedAt: 19, openedAt: 15 },
		history: [{ ...q, askedAt: 10 }],
	});
	assert.deepEqual(
		filterLines(lines, "Question", "hit").map((line) => line.at),
		[10],
	);
	assert.deepEqual(
		filterLines(lines, "Question", "understanding").map((line) => line.at),
		[15],
	);
	assert.deepEqual(
		filterLines(lines, "Demo", "guard").map((line) => line.at),
		[10, 15],
	);
	assert.deepEqual(
		filterLines(lines, "Heading", "A").map((l) => [l.at, l.heading]),
		[
			[10, 0],
			[10, 1],
			[15, 0],
			[15, 1],
		],
	);
	assert.doesNotMatch(JSON.stringify(lines), /correct|hidden/);
});
it("quotes exact multiline whitespace with entry and selection position", () => {
	assert.equal(
		cite({ at: 43, thread: 12, quote: "Why?", source: "Discussion" }),
		"[Discussion #43 · lesson #12]\n> Why?",
	);
	assert.equal(
		cite({ at: 19, offset: 6, quote: "  a\n\nb ", source: "Message" }),
		"[Message #19, position 7]\n>   a\n> \n> b ",
	);
});
it("keeps a restored floating panel reachable on mobile and desktop", () => {
	const box = { top: 100, left: 450, width: 590, height: 650 };
	assert.deepEqual(fit(box, { width: 320, height: 400 }), { top: 0, left: 0, width: 320, height: 400 });
	assert.deepEqual(fit(box, { width: 1400, height: 1000 }), box);
	assert.deepEqual(fit({ ...box, left: -50, height: -1 }, { width: 960, height: 1000 }), {
		top: 100,
		left: 0,
		width: 590,
		height: 360,
	});
});
it("selects visible step context and prerequisites without projecting attempts, commitments or unrelated threads", () => {
	const pending = {
		kind: "explain",
		question: "What about expiry?",
		askedAt: 8,
		openedAt: 7,
		topic: "Freshness",
		teaching: "Compare lifetimes",
		hints: ["Check time"],
		correct: 2,
		solution: "SECRET",
		attempts: [{ answer: "SECRET", feedback: "SECRET" }],
		awaitingConfidence: { answer: "SECRET", person: "SECRET" },
	};
	const raw = sidePrompt(
		{
			...start(),
			phase: "teach",
			pending,
			plan: ["Storage", "Freshness", "Eviction"],
			cursor: 1,
			requires: [[], [1], [2]],
			asides: [{ at: 4, question: "SECRET", answer: "SECRET" }],
		},
		7,
	);
	assert.match(raw, /Storage/);
	assert.match(raw, /Check time/);
	assert.match(raw, /Compare lifetimes/);
	assert.doesNotMatch(raw, /Eviction|SECRET|"correct"|"solution"/);
});
