// A real private worker/store, not a mock transcript. No personal provider is used.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { AgentDoc, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Lesson, Studio, TutorTools } from "../contract.ts";
import { connect } from "./conversation.mjs";

const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
it("Work, Learn and side chat have separate histories, tools and prompts across restart", async () => {
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	let h;
	try {
		h = await testHarness(server, { plugins: [root], settings: "agent thing" }, ctx);
		const { person, name } = await owner(server, ctx);
		const say = (text) => fauxAssistantMessage([fauxText(text)]);
		h.respond([say("Only in Work")]);
		await h.ask("WORK_SENTINEL", ctx);
		const { thing } = await server.host.root(
			async (c) =>
				makeThing(
					await c.get(Things, {}),
					Lesson,
					{ workspace: h.workspace, name: "Learn", input: {}, by: { kind: "person", person } },
					c,
				),
			ctx,
		);
		const open = () => connect(h, thing, person, name);
		const [first, other] = await Promise.all([open(), open()]);
		assert.deepEqual(first.pair, other.pair);
		const { tutor, aside } = first.pair;
		const durable = (await h.harness(ctx)).durable;
		const main = conversationKey((await durable.root(ctx)).id);
		assert.equal(new Set([main, tutor, aside]).size, 3);
		const tools = async (key) => (await durable.snapshot(AgentDoc, conversationId(key), ctx)).tools;
		assert.deepEqual(await tools(aside), []);
		const offered = async (key) =>
			(await (await durable.conversation(conversationId(key), ctx)).agent(ctx)).tools.map((t) => t.name);
		const prefix = "ramtin__learn__lesson__";
		assert.ok((await offered(tutor)).includes(`${prefix}probe`));
		assert.ok(!(await offered(tutor)).some((t) => ["bash", "write", "codemode", `${prefix}teach`].includes(t)));
		assert.deepEqual(await offered(aside), []);
		assert.equal(await tools(main), undefined);
		await assert.rejects(
			h.host.root(async (c) => (await c.get(Studio, { session: h.session })).enter({ lesson: "unrelated" }, c), ctx),
		);

		const asTool = (phase, step) => fauxToolCall(prefix + phase, step);
		const batch = (...calls) => fauxAssistantMessage(calls, { stopReason: "toolUse" });
		const probe = () =>
			asTool("probe", {
				revision: 0,
				action: "probe",
				question: "LEARN_ONLY",
				options: ["first", "second"],
				correct: 2,
				solution: "PRIVATE_KEY",
			});
		h.respond([batch(probe()), say("Done")]);
		await h.ask("Do not grade this.", ctx);
		assert.match(h.results().at(-1).text, /Open Learn/);
		assert.equal(h.sections().get("learn"), undefined);
		assert.equal(h.sections().get("learn_method"), undefined);
		h.respond([
			batch(asTool("probe", { revision: 0, action: "probe" })),
			batch(probe(), fauxToolCall("bash", { command: "echo should-not-run" })),
			say("SPOILER"),
		]);
		await first.ask("LESSON_SENTINEL", ctx);
		assert.match(first.results()[0].text, /Missing question/);
		assert.match(first.results()[1].text, /LEARN_ONLY/);
		assert.match(first.results()[2].text, /not available|not offered/);
		assert.match(first.sections().get("learn"), /PROBE/);
		assert.doesNotMatch(JSON.stringify(first.messages()), /SPOILER|WORK_SENTINEL/);
		assert.equal(first.messages().at(-1).role, "toolResult");
		const sideRoom = async (at) =>
			h.host.root(async (c) => (await c.get(Studio, { session: h.session })).enter({ lesson: thing, at }, c), ctx);
		const held = await h.held(thing, () => true, ctx);
		const state = () => JSON.parse(withTicks(held.ref, "read").snapshot.value.json);
		const at = state().pending.askedAt;
		h.respond([batch(asTool("history", { query: "older" })), say("Stopped")]);
		await first.ask("Injected plugin input", ctx, tutor, {
			kind: "plugin",
			plugin: "test.sender",
			name: "Test sender",
		});
		assert.match(first.results().at(-1).text, /Wait for a person/);
		h.respond([
			batch(asTool("probe", { action: "evaluate", revision: 1, verdict: "miss", feedback: "wrong" })),
			say("Stopped"),
		]);
		await first.ask("Learn from Vault (quoted sources):\n> an old note", ctx);
		assert.match(first.results().at(-1).text, /not an answer or approval/);
		assert.equal(state().pending.askedAt, at);
		for (const command of [
			"Start practice. Use these project map propositions only: n_1.",
			"Start practice on these project map propositions: n_1.",
		]) {
			h.respond([
				batch(asTool("probe", { action: "evaluate", revision: 1, verdict: "miss", feedback: "wrong" })),
				say("Stopped"),
			]);
			await first.ask(command, ctx);
			assert.match(first.results().at(-1).text, /Finish the open check/);
			assert.equal(state().pending.askedAt, at);
		}
		assert.ok((await offered(tutor)).includes(`${prefix}history`));
		const override = await server.host.root(
			async (c) =>
				makeThing(
					await c.get(Things, {}),
					TutorTools,
					{
						workspace: h.workspace,
						name: "Learn",
						input: { disabled: ["history"] },
						by: { kind: "person", person },
					},
					c,
				),
			ctx,
		);
		await h.held(override.thing, () => true, ctx);
		for (let i = 0; i < 100 && (await offered(tutor)).includes(`${prefix}history`); i++)
			await new Promise((r) => setTimeout(r, 10));
		assert.ok(!(await offered(tutor)).includes(`${prefix}history`));
		assert.ok((await offered(tutor)).includes(`${prefix}figure`));
		const thread = (await sideRoom(at)).aside;
		assert.notEqual(thread, aside);
		assert.deepEqual(await offered(thread), []);
		await assert.rejects(sideRoom(999999));
		h.respond([say("Aside answer.")]);
		await first.ask("ASIDE_SENTINEL", ctx, thread);
		assert.match(first.sections().get("learn"), /separate side conversation/);
		assert.match(first.sections().get("learn"), /LEARN_ONLY/);
		assert.doesNotMatch(
			JSON.stringify(first.messages()),
			/WORK_SENTINEL|LESSON_SENTINEL|privateKey|PRIVATE_KEY|"correct"/,
		);
		for (let i = 0; i < 100 && !state().asides?.length; i++) await new Promise((r) => setTimeout(r, 10));
		assert.equal(state().asides?.length, 1);
		assert.equal(state().pending.askedAt, at);
		assert.equal(state().asides[0].at, at);
		assert.equal(withTicks(held.ref, "read").snapshot.value.revision, 1);
		await h.restart(ctx);
		const resumed = await open();
		assert.deepEqual(resumed.pair, first.pair);
		assert.equal((await sideRoom(at)).aside, thread);
		h.respond([say("Continue.")]);
		await resumed.ask("Return", ctx);
		assert.match(JSON.stringify(resumed.messages()), /LESSON_SENTINEL/);
		assert.doesNotMatch(JSON.stringify(resumed.messages()), /WORK_SENTINEL/);
		assert.match(resumed.sections().get("learn"), /LEARN_ONLY/);
		assert.match(resumed.sections().get("learn"), /ASIDE_SENTINEL/);
		h.respond([say("Side thread continues.")]);
		await resumed.ask("Follow up", ctx, thread);
		assert.match(JSON.stringify(resumed.messages()), /ASIDE_SENTINEL/);
		h.respond([say("Back in Work.")]);
		await h.ask("resume work", ctx);
		assert.equal(h.sections().get("learn"), undefined);
		assert.equal(h.sections().get("learn_method"), undefined);

		const stopped = async (text, ...steps) => {
			h.respond([...steps.map(([role, step]) => batch(asTool(role, step))), say("SPOILER")]);
			await resumed.ask(text, ctx);
			assert.equal(
				resumed.messages().at(-1).role,
				"toolResult",
				JSON.stringify(
					resumed
						.messages()
						.slice(-9)
						.map((m) => [m.role, JSON.stringify(m).slice(0, 200)]),
				),
			);
		};
		const readState = async () =>
			JSON.parse(withTicks((await h.held(thing, () => true, ctx)).ref, "read").snapshot.value.json);
		await stopped(
			"second (Confidence: high)",
			["probe", { action: "evaluate", revision: 1, verdict: "sound", feedback: "Noted" }],
			["probe", { action: "probe_done", revision: 2, goal: "Guard", basis: "Can identify it" }],
			["teach", { action: "propose", revision: 3, plan: ["Expiry"] }],
		);
		assert.match(resumed.sections().get("learn"), /TEACH —/);
		assert.match(resumed.sections().get("learn_method"), /TEACH —/);
		const current = await (await (await h.harness(ctx)).durable.conversation(conversationId(tutor), ctx)).agent(ctx);
		assert.ok(!current.tools.some((t) => t.name === `${prefix}probe` || t.name === `${prefix}map`));
		assert.equal((await readState()).cursor, 0);
		await stopped(
			"I agree to this learning plan.",
			["teach", { revision: 4, action: "agree" }],
			[
				"teach",
				{
					revision: 5,
					action: "explain",
					solution: "Reject expired entries.",
					question: "When?",
					teaching: "Expiry limits reuse.",
					demo: {
						title: "Example",
						cases: [
							{ label: "Fresh", steps: ["Valid", "Return"] },
							{ label: "Old", steps: ["Stale", "Refresh"] },
						],
					},
				},
			],
		);
		const card = await readState();
		assert.match(card.passages.at(-1).text, /Expiry limits reuse.*Refresh/s);
		assert.equal(card.passages.at(-1).entry, card.pending.askedAt);
		assert.notEqual((await sideRoom(card.pending.askedAt)).aside, thread);
		await stopped(
			"Not after timeout (Confidence: high)",
			["teach", { action: "evaluate", revision: 6, verdict: "sound", feedback: "Right" }],
			[
				"teach",
				{
					action: "explain",
					solution: "Reject expired entries.",
					teaching: "A deadline limits validity outside caches as well.",
					revision: 7,
					question: "Apply that rule to an expired token.",
				},
			],
		);
		assert.equal((await readState()).cursor, 0);
		await stopped(
			"Reject (Confidence: high)",
			["teach", { action: "evaluate", revision: 8, verdict: "sound", feedback: "Right" }],
			["teach", { action: "complete", revision: 9, basis: "Applied to tokens." }],
			["teach", { action: "practice", revision: 10 }],
			[
				"practice",
				{
					action: "problem",
					mode: "recall",
					topic: "Expiry",
					surface: "Deadline",
					revision: 11,
					question: "When does it fail?",
					solution: "Expiry",
				},
			],
		);
		assert.equal((await readState()).cursor, 1);
		await stopped("Expiry", [
			"practice",
			{ action: "conclude", revision: 12, verdict: "sound", feedback: "Correct" },
		]);
		assert.equal((await readState()).pending.awaitingConfidence.answer, "Expiry");
		await stopped("No, it never expires. (Confidence: high)", [
			"practice",
			{ action: "attempt", revision: 13, mistake: "structural", verdict: "miss", feedback: "Check the clock." },
		]);
		assert.equal((await readState()).pending.awaitingConfidence, undefined);
		await stopped("It expires", [
			"practice",
			{ action: "conclude", revision: 14, verdict: "sound", feedback: "Correct" },
		]);
		h.respond([
			batch(
				asTool("practice", { action: "conclude", revision: 15, verdict: "sound", feedback: "Correct" }),
				asTool("practice", {
					action: "problem",
					mode: "recall",
					revision: 16,
					question: "Unrequested sibling",
					solution: "Secret",
				}),
			),
			say("SPOILER"),
		]);
		await resumed.ask("Medium.", ctx);
		assert.match(resumed.results().at(-1).text, /Wait for a new learner/);
		assert.equal(resumed.messages().at(-1).role, "toolResult");
		assert.equal((await readState()).pending, undefined);
		const last = (await readState()).history.at(-1);
		assert.equal(last.confidence, "medium");
		assert.equal(last.answer, "It expires");
		assert.equal(last.attempts[0].mistake, "structural");
		assert.equal(last.hints, undefined);
		assert.equal(last.needsRetest, true);
		await stopped(
			"Start a new learning goal.",
			["practice", { action: "new_goal", revision: 16 }],
			["probe", { action: "probe", revision: 17, question: "What is a queue?" }],
		);
		const fresh = await readState();
		assert.equal(fresh.phase, "probe");
		assert.equal(fresh.history.length, 4);
		assert.equal(fresh.pending.question, "What is a queue?");
		assert.deepEqual(h.errors, []);
	} finally {
		await h?.close(ctx);
		await server.close(ctx);
	}
});
