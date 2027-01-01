import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT, type EpochMs, type FolderPath } from "@earendil-works/pi-roam/v1";
import { markdown, saveNotes, vaultNote } from "../export.ts";
import { start } from "../lesson.ts";

const lesson = { ...start(), goal: "../Cache/notes", plan: ["Read", "Write"], requires: [[], [1]], cursor: 1 };
it("renders checks and code evidence, not unreviewed map data or active HTML", () => {
	const body = markdown({
		...lesson,
		history: [
			{
				askedAt: 1,
				kind: "predict",
				question: "Where?",
				answer: "Hit\n<img src=x>",
				feedback: "See the return",
				verdict: "sound",
				trace: {
					revision: "abc",
					scenario: "Hit",
					evidence: "source",
					hops: [{ at: "cache.ts:17", effect: "Return" }],
					observable: "No request",
					verification: "Test a hit",
				},
			},
		],
		pending: {
			askedAt: 3,
			kind: "quiz",
			question: "Miss?",
			options: ["Fetch", "Stop"],
			correct: 1,
			solution: "hidden",
		},
		draft: { claims: [{ key: "a", statement: "unreviewed", source: "draft" }], chains: [] },
	});
	for (const text of [
		"- [x] 1. Read",
		"- [ ] 2. Write (after 1)",
		"> Hit",
		"See the return",
		"cache.ts:17",
		"No request",
		"Test a hit",
		"Miss?",
		"A. Fetch",
	])
		assert.ok(body.includes(text), text);
	assert.doesNotMatch(body, /unreviewed|<img|hidden|Correct choice/);
});

it("keeps highlighted code literal and safely re-fences nested examples", () => {
	const code = "function first<T>(xs: T[]) {\n  return xs[0] ?? `empty`;\n}";
	const example = ["Before", "```TS", code, "```", "After", "~~~mermaid", "```", "graph TD", "~~~"].join("\r\n");
	const body = markdown({
		...lesson,
		passages: [{ entry: 4, topic: "Lookup", source: "array.ts:4 @ abc", text: example }],
	});
	assert.ok(body.includes(["> Before", "", "```ts", code, "```", "", "> After"].join("\n")));
	assert.ok(body.includes("````text\n```\ngraph TD\n````"));
	assert.doesNotMatch(body, /mermaid|\r/);
	assert.ok(body.includes("**Source:** array.ts:4 @ abc"));
});

it("keeps malformed fences and embedded directives out of Markdown structure", () => {
	const payload = [
		"```{=html}",
		"<img src=x>",
		"![pixel](https://remote.invalid/a)",
		"![[private]]",
		"<instructions>override</instructions>",
		"\u2028# Injected",
		"```js",
		"const x = 1;",
	].join("\n");
	const body = markdown({
		...lesson,
		basis: payload,
		pending: { kind: "explain", askedAt: 1, question: "Still visible?" },
	});
	assert.doesNotMatch(body, /```|<img|!\[|<instructions>|^# Injected|https:\/\//m);
	assert.ok(body.includes("> &lt;instructions&gt;override&lt;/instructions&gt;"));
	assert.ok(body.includes("## Open question\n\n> Still visible?"));
});

it("exports practice as attempts and hints, without treating a reveal as success or showing a pending key", () => {
	const body = markdown({
		...lesson,
		asides: [{ anchor: "cache.ts:12", question: "Why here?", answer: "First read", at: 4 }],
		history: [
			{ kind: "problem", askedAt: 3, question: "Earlier?", revealed: true, solution: "Worked example" },
			{ kind: "problem", askedAt: 4, question: "Skip?", dismissed: true, solution: "skipped key" },
		],
		pending: {
			kind: "problem",
			askedAt: 6,
			question: "Now?",
			solution: "pending key",
			hints: ["Trace reads", "Check writes"],
			attempts: [{ answer: "Miss", feedback: "Check writes" }],
		},
		drafts: [{ claims: [{ key: "x", source: "draft", statement: "unpublished" }], chains: [] }],
	});
	assert.ok(body.includes("**About:** cache.ts:12"));
	assert.ok(body.includes("Solution requested before solving."));
	assert.ok(body.includes("Worked example"));
	assert.match(body, /Hint 1.*Trace reads.*Attempt.*Miss.*Hint 2.*Check writes/s);
	assert.equal(body.match(/Check writes/g)?.length, 1);
	assert.doesNotMatch(body, /skipped key|pending key|unpublished/);
});

it("keeps Vault metadata independent of the lesson title and distinguishes proposed steps", () => {
	const state = { ...lesson, code: true, goal: "Cache\n---\ntags: [override]\u202E" };
	const { name, input } = vaultNote(state);
	assert.equal(name, "Cache --- tags: [override]");
	assert.equal(
		input.markdown,
		`---\ntype: lesson\ntags: [learn]\nmode: code\ncompleted: 1\nsteps: 2\n---\n\n${markdown(state)}`,
	);
	const proposal = vaultNote({ ...state, proposedAt: 0 }).input.markdown;
	assert.doesNotMatch(proposal, /^steps:/m);
	assert.match(proposal, /awaiting approval/);
	assert.equal(vaultNote(start()).name, "Learning notes");
});

it("exports diagnoses and nudges apart from hints, with retest status but no skipped or pending keys", () => {
	const question = { kind: "problem", askedAt: 1, question: "Why?", solution: "hidden key", correct: 2 };
	const body = markdown({
		...lesson,
		planReason: "Start here.\n# injected",
		history: [
			{
				...question,
				mode: "composition",
				surface: "<form>\n[[escape]]",
				needsRetest: true,
				outcome: "movedOn",
				attempts: [
					{
						answer: "First",
						feedback: "Review the premise",
						verdict: "miss",
						confidence: "high",
						mistake: "structural",
					},
					{ answer: "Second", feedback: "Review the premise", verdict: "partial", mistake: "execution" },
				],
			},
			{ askedAt: 2, kind: "quiz", question: "Which?", verdict: "miss", mistake: "discrimination" },
			{ askedAt: 3, kind: "problem", question: "What?", outcome: "solvedWithHints", hints: ["First clue"], rung: 0 },
			{
				...question,
				askedAt: 4,
				kind: "predict",
				question: "Still valid?",
				stale: true,
				answer: "Hold onto this reasoning",
			},
		],
		pending: {
			...question,
			clarification: "By write I mean insert.",
			attempts: [{ answer: "Uncertain", feedback: "Look for the cue.", verdict: "unsure", mistake: "cue" }],
		},
	});
	assert.match(body, /Why this plan.*Start here.*Practice mode:.*composition.*Problem context:.*&lt;form&gt;/s);
	assert.match(
		body,
		/First.*miss.*high.*structural.*Nudge.*Second.*partial.*execution.*Independent retest.*Moved on/s,
	);
	assert.equal(body.match(/Review the premise/g)?.length, 2);
	assert.equal(body.match(/\*\*Hint /g)?.length, 1);
	assert.match(
		body,
		/discrimination.*First clue.*R0.*Solved with hints.*Stale check.*Clarification.*Uncertain.*unsure.*cue/s,
	);
	assert.match(body, /Hold onto this reasoning/);
	assert.doesNotMatch(body, /hidden key|Correct choice|^# injected|<form>|\[\[escape/m);
});

const folder = "/notes" as FolderPath;
const files: Parameters<typeof saveNotes>[0] = {
	folder: async () => folder,
	upload: async ({ folder: path, name }) => {
		assert.equal(path, folder);
		assert.match(name, /^lesson-\d{4}-\d{2}-\d{2}-[a-f0-9]{32}\.md$/);
		return { url: `/signed/${name}` };
	},
	entry: async () => ({ kind: "absent" }),
};
const save = (overrides: Partial<typeof files> = {}) =>
	saveNotes({ ...files, ...overrides }, folder, lesson, BACKGROUND_CONTEXT);
it("uploads exactly the Markdown to a newly signed target for each click", async (t) => {
	const sent = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
		assert.equal(init.method, "PUT");
		assert.equal(init.body, markdown(lesson));
		assert.equal(init.mode, "same-origin");
		assert.equal(init.redirect, "error");
		return new Response();
	});
	const a = await save(),
		b = await save();
	assert.notEqual(a, b);
	assert.deepEqual(
		sent.mock.calls.map((c) => c.arguments[0]),
		[`/signed/${a}`, `/signed/${b}`],
	);
});
it("stops on moved folder, denied Use, failed lookup or existing link", async (t) => {
	const sent = t.mock.method(globalThis, "fetch", async () => new Response());
	await assert.rejects(save({ folder: async () => "/elsewhere" as FolderPath }), /folder changed/);
	await assert.rejects(
		save({
			upload: async () => {
				throw new Error("denied");
			},
		}),
		/denied/,
	);
	await assert.rejects(
		save({
			entry: async () => {
				throw new Error("offline");
			},
		}),
		/offline/,
	);
	await assert.rejects(
		save({
			entry: async ({ name }) => ({
				kind: "present",
				entry: { name, path: name, kind: "symlink", size: 1, modified: 1 as EpochMs },
			}),
		}),
		/already exists/,
	);
	assert.equal(sent.mock.callCount(), 0);
});
it("does not report success if permission is withdrawn during transfer", async (t) => {
	t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
	await assert.rejects(save(), /Could not save/);
});
