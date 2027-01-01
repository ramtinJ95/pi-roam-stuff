import assert from "node:assert/strict";
import test from "node:test";
import { AssistantEntry } from "@earendil-works/pi-roam/v1";
import type { Batch } from "../contract.ts";
import { extractionHook, type Passage } from "../extraction.ts";
import { emptyGraph, merge } from "../graph.ts";

const graph = merge(emptyGraph(), {
	claims: [{ key: "a", statement: "A implies B.", source: "private provenance" }],
	chains: [],
});
const draft = JSON.stringify({
	claims: [
		{ key: "c1", statement: "B follows from A." },
		{ key: "c2", statement: "A." },
		{ key: "c3", statement: "B." },
	],
	chains: [{ premises: ["c1", "c2"], conclusion: "c3" }],
});
const audit = JSON.stringify({ matches: [{ key: "c1", id: "n_1" }] });

const binding = { project: "project", map: "map", revision: 1 };
const card = (entry: number) => ({ entry, text: `Card teaching ${entry}`, source: `card #${entry}`, topic: "Topic" });

function setup(replies: (string | Error | { stopReason: string })[], earlier = false, started?: (n: number) => void) {
	const calls: string[] = [],
		offers: Batch[] = [],
		errors: { message: string; entries: number[]; quarantine: boolean }[] = [];
	const requested: string[] = [];
	let active = true;
	let currentBinding = binding;
	const queue: Passage[] = [];
	const acknowledge = (entries: number[]) => {
		for (const entry of entries) {
			const i = queue.findIndex((p) => p.entry === entry);
			if (i >= 0) queue.splice(i, 1);
		}
	};
	const { handlers } = extractionHook({
		enabled: () => active,
		capture: async (entry, text) => {
			if (active)
				queue.push({
					text,
					entry,
					topic: "Topic",
					source: earlier ? `cache.ts:8 @ ref · lesson #${entry}` : `Teacher message ${entry}`,
				});
		},
		queue: () => queue,
		main: () => "1",

		graph: () => graph,
		binding: () => currentBinding,
		offer: async (b, _, entries) => {
			acknowledge(entries);
			if (b) offers.push(b);
		},
		error: async (message, _, entries, quarantine) => {
			errors.push({ message, entries, quarantine });
			if (quarantine) acknowledge(entries);
		},
	});
	const { onRunEnd } = handlers as { onRunEnd: (end: object, api: object, ctx: object) => Promise<void> };
	const run = (conversationId = 1, role = "assistant", cut?: string) =>
		onRunEnd(
			{ kind: "answered", reason: role === "card" ? "terminate" : "answer", answer: 42, first: 40, last: 43, cut },
			{
				conversationId,
				snapshot: async (_doc: unknown, id: number) => ({
					model: id === 1 ? { provider: "account", modelId: "test" } : { provider: "work", modelId: "wrong" },
				}),
				entries: async () => ({
					items: [
						...(earlier
							? [
									{
										id: 40,
										kind: AssistantEntry.kind,
										model: [
											{
												role: "assistant",
												content: [
													{ type: "text", text: "Pre-tool teaching" },
													{ type: "toolCall", name: "step", arguments: { solution: "private" } },
												],
											},
										],
									},
									{
										id: 41,
										kind: "tool",
										model: [{ role: "assistant", content: [{ type: "text", text: "private result" }] }],
									},
								]
							: []),
						{
							id: 42,
							kind: AssistantEntry.kind,
							model: [
								{
									role: role === "card" ? "assistant" : role,
									content: [
										role === "card"
											? { type: "toolCall", name: "step", arguments: { solution: "private" } }
											: { type: "text", text: "Teacher explanation" },
										{ type: "thinking", thinking: "private thoughts" },
									],
								},
								{ role: "user", content: "private reply" },
							],
						},
					],
				}),
				models: {
					getModel: (provider: string, id: string) => {
						requested.push(`${provider}/${id}`);
						return provider === "account" && id === "test" ? {} : undefined;
					},
					completeSimple: async (_model: unknown, request: unknown) => {
						calls.push(JSON.stringify(request));
						started?.(calls.length);
						const reply = replies.shift();
						if (reply instanceof Error) throw reply;
						if (typeof reply === "object") return { ...reply, content: [{ type: "text", text: draft }] };
						return { stopReason: "stop", content: [{ type: "text", text: reply }] };
					},
				},
			},
			{},
		);
	return {
		requested,
		calls,
		queue,
		offers,
		errors,
		run,
		changeMap: () => {
			currentBinding = { ...binding, revision: 2 };
		},
		disable: () => {
			active = false;
		},
	};
}

test("extracts assistant prose, audits identity separately and rewrites joint premises with trusted provenance", async () => {
	const s = setup([`\`\`\`json\n${draft}\n\`\`\``, audit]);
	await s.run();
	assert.deepEqual(s.errors, []);
	assert.equal(s.calls.length, 2);
	assert.match(s.calls[0], /Teacher explanation/);
	assert.doesNotMatch(s.calls[1], /Teacher explanation/);
	assert.doesNotMatch(s.calls.join(""), /private/);
	assert.equal(s.offers.length, 1);
	assert.deepEqual(s.offers[0].claims[0], {
		key: "n_1",
		statement: "B follows from A.",
		source: "Teacher message 42",
	});
	assert.deepEqual(s.offers[0].chains, [{ premises: ["n_1", "c2"], conclusion: "c3", source: "Teacher message 42" }]);
	assert.equal(graph.nodes.length, 1);
});

test("invalid JSON, injected IDs, dangling chains and unoffered identities cannot create drafts", async () => {
	for (const responses of [
		["not JSON"],
		[draft.replaceAll("c1", "n_1")],
		[draft.replace('"key":"c1"', '"key":"c1","source":"forged"')],
		[{ stopReason: "length" }],
		[{ stopReason: "toolUse" }],
		[draft.replace('"conclusion":"c3"', '"conclusion":"c4"')],
		[draft, audit.replace("n_1", "n_2")],
		[draft, "{}"],
	]) {
		const s = setup(responses);
		await s.run();
		assert.equal(s.offers.length, 0);
		assert.equal(s.errors.length, 1);
		assert.equal(s.errors[0].quarantine, true);
		assert.deepEqual(s.errors[0].entries, [42]);
		assert.deepEqual(s.queue, []);
	}
});

test("no work on learner messages, unrelated conversations or disabled lessons", async () => {
	const s = setup([]);
	await s.run(2);
	await s.run(1, "user");
	s.disable();
	await s.run();
	assert.deepEqual(s.calls, []);
	assert.deepEqual(s.errors, []);
});

test("empty extractions and opt-out during a call skip audit and offer", async () => {
	const started = Promise.withResolvers<void>();
	const s = setup(['{"claims":[],"chains":[]}', draft, audit], false, (n) => {
		if (n === 2) started.resolve();
	});
	await s.run();
	const pending = s.run();
	await started.promise;
	s.disable();
	await pending;
	assert.equal(s.calls.length, 2);
	assert.deepEqual(s.offers, []);
	assert.deepEqual(s.errors, []);
});

test("pre-tool teaching and later prose are separate; an invalid passage cannot block or taint its neighbor", async () => {
	const s = setup(["private malformed response", draft, audit], true);
	await s.run();
	assert.equal(s.calls.length, 3);
	assert.match(s.calls[0], /Pre-tool teaching/);
	assert.doesNotMatch(s.calls[0], /Teacher explanation/);
	assert.match(s.calls[1], /Teacher explanation/);
	assert.doesNotMatch(s.calls[1], /Pre-tool teaching/);
	assert.doesNotMatch(s.calls.join(""), /private/);
	assert.deepEqual(s.errors[0].entries, [40]);
	assert.equal(s.errors[0].quarantine, true);
	assert.doesNotMatch(s.errors[0].message, /private/);
	assert.equal(s.offers.length, 1);
	assert.equal(s.offers[0].claims[0].source, "cache.ts:8 @ ref · lesson #42");
	assert.equal(s.offers[0].chains[0].source, "cache.ts:8 @ ref · lesson #42");
	assert.deepEqual(s.queue, []);
});

test("tool-only termination drains queued card teaching, but never on a cut or unrelated run", async () => {
	const s = setup([draft, audit]);
	s.queue.push(card(42), card(43));
	await s.run(2, "card");
	await s.run(1, "card", "aborted");
	assert.deepEqual(s.calls, []);
	await s.run(1, "card");
	assert.equal(s.calls.length, 2);
	assert.match(s.calls[0], /Card teaching 42/);
	assert.doesNotMatch(s.calls.join(""), /private|Card teaching 43/);
	assert.deepEqual(s.offers[0].binding, binding);
	assert.equal(s.offers[0].claims[0].source, "card #42");
	assert.deepEqual(s.queue, [card(43)]);
	assert.deepEqual(s.errors, []);
});

test("bad audit and empty extraction consume only their passages, with a four-passage budget per run", async () => {
	const s = setup([draft, "{}", '{"claims":[],"chains":[]}', "bad", "bad", draft, audit]);
	s.queue.push(...[1, 2, 3, 4, 5].map(card));
	await s.run(1, "card");
	assert.deepEqual(
		s.errors.map((e) => e.entries),
		[[1], [3], [4]],
	);
	assert.deepEqual(s.queue, [card(5)]);
	assert.equal(s.offers.length, 0);
	await s.run(1, "card");
	assert.equal(s.offers[0].claims[0].source, "card #5");
	assert.deepEqual(s.queue, []);
});

test("an interrupted audit leaves the passage queued for a fresh attempt and never offers unaudited output", async () => {
	const s = setup([draft, new Error("private provider error"), draft, audit]);
	s.queue.push(card(13));
	await s.run(1, "card");
	assert.equal(s.errors[0].quarantine, false);
	assert.doesNotMatch(s.errors[0].message, /private/);
	assert.deepEqual(s.queue, [card(13)]);
	assert.equal(s.offers.length, 0);
	await s.run(1, "card");
	assert.equal(s.offers[0].claims[0].source, "card #13");
	assert.deepEqual(s.queue, []);
});

test("a provider rejection of one input does not prevent a later card from producing a draft", async () => {
	const s = setup([new Error("rejected"), draft, audit]);
	s.queue.push(card(13), card(14));
	await s.run(1, "card");
	assert.equal(s.errors[0].quarantine, false);
	assert.deepEqual(s.queue, [card(13)]);
	assert.equal(s.offers[0].claims[0].source, "card #14");
});

test("a map edit during verification leaves the card queued, without offering or quarantining stale output", async () => {
	for (const result of [audit, "bad JSON"]) {
		const started = Promise.withResolvers<void>();
		const s = setup([draft, result], false, (n) => {
			if (n === 2) started.resolve();
		});
		s.queue.push(card(1));
		const pending = s.run(1, "card");
		await started.promise;
		s.changeMap();
		await pending;
		assert.deepEqual(s.offers, []);
		assert.deepEqual(s.errors, []);
		assert.deepEqual(s.queue, [card(1)]);
	}
});

test("extraction and audit use the lesson agent model, never a Work override", async () => {
	const s = setup([draft, audit]);
	await s.run();
	assert.deepEqual(s.requested, ["account/test"]);
	assert.equal(s.calls.length, 2);
});
