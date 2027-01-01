// Interactive test transport. A human or model supplies tutoring decisions, never arbitrary code.
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Lesson } from "../contract.ts";
import { connect } from "./conversation.mjs";

const root = fileURLToPath(new URL("../dist/learn/", import.meta.url));
const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER], idleMs: 600000 }, ctx);
let h;
try {
	h = await testHarness(server, { plugins: [root] }, ctx);
	const { person, name } = await owner(server, ctx);
	const { thing } = await server.host.root(
		async (c) =>
			makeThing(
				await c.get(Things, {}),
				Lesson,
				{ workspace: h.workspace, name: "Tutor trial", input: {}, by: { kind: "person", person } },
				c,
			),
		ctx,
	);
	const tutor = await connect(h, thing, person, name);
	const input = createInterface({ input: process.stdin, terminal: false });
	console.log("Ready. One JSON line per turn: {learner,steps:[Step],reply}. Type quit to close.");
	let last = "";
	let resumePhase = "probe";
	for await (const line of input) {
		if (line.trim() === "quit") break;
		try {
			const { learner, steps = [], reply = "Continue." } = JSON.parse(line);
			let phase = await tutor.phase();
			const rounds = steps.map((step) => {
				const tool = step.tool ?? "step";
				if (!["step", "prepare", "map", "changes", "explore", "source"].includes(tool))
					throw new Error("Unknown tool");
				const args = step.tool ? (step.args ?? {}) : step;
				const name = tool === "step" ? phase : tool;
				if (step.action === "probe_done") phase = "teach";
				if (step.action === "new_goal") phase = "probe";
				if (step.action === "practice") {
					resumePhase = phase;
					phase = "practice";
				}
				if (step.action === "resume") phase = resumePhase;
				return fauxAssistantMessage([fauxToolCall(`ramtin__learn__lesson__${name}`, args)], {
					stopReason: "toolUse",
				});
			});
			const n = tutor.results().length;
			h.respond([...rounds, fauxAssistantMessage([fauxText(reply)])]);
			const result = await tutor.ask(learner, ctx);
			const section = [tutor.sections().get("learn_method"), tutor.sections().get("learn")].join("\n");
			const [policy, state] = section.split("Lesson data: ");
			if (policy !== last) {
				console.log(policy);
				last = policy;
			}
			const calls = tutor.results().slice(n);
			const updated = calls.findLast((x) => x.text.startsWith('{"result":"{\\"revision\\"'));
			console.log("STATE", updated ? JSON.parse(updated.text).result : state);
			console.log(
				"RESULT",
				result.status,
				calls.map((x) => (x.text.includes('"result"') ? "ok" : x.text.slice(-350))),
				h.errors,
			);
		} catch (e) {
			console.log("Error", String(e));
		}
	}
} finally {
	await h?.close(ctx);
	await server.close(ctx);
}
