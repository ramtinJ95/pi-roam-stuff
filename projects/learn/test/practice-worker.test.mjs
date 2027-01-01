import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Lesson } from "../contract.ts";
import { fragments } from "../generated/learnharness-prompts.ts";
import { freshRequest } from "../practice.ts";
import { connect } from "./conversation.mjs";

it("runs the pinned practice doctrine: separate misses, hints and gaps; clear only on a fresh independent answer", async () => {
	const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
	const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, ctx);
	let h;
	try {
		h = await testHarness(server, { plugins: [root] }, ctx);
		const { person, name } = await owner(server, ctx);
		const { thing } = await server.host.root(
			async (c) =>
				makeThing(
					await c.get(Things, {}),
					Lesson,
					{ workspace: h.workspace, name: "Practice", input: {}, by: { kind: "person", person } },
					c,
				),
			ctx,
		);
		const tutor = await connect(h, thing, person, name);
		let revision = 0;
		const ask = async (text, step, error) => {
			const call = (role, transition) =>
				fauxAssistantMessage([fauxToolCall(`ramtin__learn__lesson__${role}`, transition)], {
					stopReason: "toolUse",
				});
			const start = revision === 0 ? [call("probe", { action: "practice", revision: revision++ })] : [];
			h.respond([...start, call("practice", { ...step, revision }), fauxAssistantMessage("Stop")]);
			await tutor.ask(text, ctx);
			const out = tutor.results().at(-1).text;
			if (error) {
				assert.match(out, error);
				return;
			}
			assert.equal(tutor.messages().at(-1).role, "toolResult", out.slice(0, 200));
			const view = JSON.parse(JSON.parse(out).result);
			assert.equal(view.revision, ++revision);
			return view;
		};
		const demand = {
			action: "problem",
			mode: "recall",
			topic: "Order",
			surface: "Bookshelf",
			question: "Which book comes back first?",
			solution: "B was borrowed before C.",
		};
		const first = await ask("Start practice.", demand);
		assert.ok(tutor.sections().get("learn_method").includes(fragments["practice/10-doctrine"]));
		assert.equal(first.pending.nextRung.rung, 0);
		assert.equal(first.pending.solution, undefined);
		await ask("C (Confidence: high)", { action: "hint", feedback: "Try again." }, /claimed answer/);
		const missed = await ask("C (Confidence: high)", {
			action: "attempt",
			mistake: "structural",
			answer: "invented",
			verdict: "miss",
			feedback: "Check the assumption about order.",
		});
		assert.equal(missed.pending.attempts[0].answer, "C");
		assert.equal(missed.pending.attempts[0].mistake, "structural");
		assert.equal(missed.pending.hintCount, undefined);
		await ask(
			"Give me a hint.",
			{ action: "hint", feedback: `Try this: ${demand.solution}` },
			/revealing the solution/,
		);
		const help = await ask("Give me a hint.\nMy thinking: I looked at return dates.", {
			action: "hint",
			feedback: "Read the second given.",
		});
		assert.equal(help.pending.rung, 0);
		assert.equal(help.pending.attempts.length, 1);
		const grade = { action: "conclude", verdict: "sound", feedback: "You used the order of borrowing." };
		const done = await ask("B (Confidence: high)", grade);
		assert.equal(done.history.at(-1).outcome, "solvedWithHints");
		assert.equal(done.retestCount, 1);
		assert.equal(done.retests[0].mistake, "structural");
		const fresh = {
			...demand,
			question: "Which patient is called next?",
			surface: "Waiting room",
			solution: "The first arrival.",
		};
		await ask(freshRequest, { ...fresh, topic: "Unrelated" }, /queued retest/);
		await ask(freshRequest, { ...fresh, surface: "BOOKSHELF!" }, /fresh surface/);
		await ask(freshRequest, fresh);
		const gap = await ask("I don't know.", {
			action: "attempt",
			verdict: "miss",
			mistake: "careless",
			confidence: "high",
			feedback: "Look for the clue.",
		});
		assert.equal(gap.pending.attempts[0].verdict, "unsure");
		assert.equal(gap.pending.attempts[0].mistake, undefined);
		assert.equal(gap.pending.attempts[0].confidence, "unknown");
		const corrected = await ask("The first (Confidence: high)", grade);
		assert.equal(corrected.retestCount, 1);
		await ask(freshRequest, {
			...demand,
			surface: "Printer jobs",
			question: "Which job prints next?",
			solution: "The earliest job.",
		});
		const verified = await ask("The earliest job (Confidence: medium)", {
			...grade,
			feedback: "You used arrival order.",
		});
		assert.equal(verified.retestCount, 0);
		assert.equal(verified.history.at(-1).outcome, "solved");
		assert.deepEqual(h.errors, []);
	} finally {
		await h?.close(ctx);
		await server.close(ctx);
	}
});
