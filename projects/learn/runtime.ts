import { agentTool, oneOf } from "@earendil-works/pi-roam/v1";
import {
	type AfterToolsDecision,
	type AgentState,
	defineTask,
	GenerationTask,
	hook,
	hookTask,
} from "@earendil-works/pi-roam/v1/worker";
import { Lesson, Step } from "./contract.ts";
import type { Phase } from "./lesson.ts";
import { learn } from "./plugin.ts";

export const historySearch = agentTool(Lesson.name, "history"),
	figure = agentTool(Lesson.name, "figure");
export const explore = agentTool(Lesson.name, "explore"),
	source = agentTool(Lesson.name, "source"),
	prepare = agentTool(Lesson.name, "prepare"),
	map = agentTool(Lesson.name, "map"),
	changes = agentTool(Lesson.name, "changes");
export const actions = {
	probe: ["probe", "recall", "evaluate", "probe_done", "practice", "dismiss", "new_goal"],
	teach: [
		"propose",
		"agree",
		"predict",
		"quiz",
		"explain",
		"recall",
		"evaluate",
		"complete",
		"refine",
		"extract",
		"practice",
		"dismiss",
		"new_goal",
	],
	practice: [
		"problem",
		"attempt",
		"clarify",
		"move_on",
		"hint",
		"conclude",
		"reveal",
		"dismiss",
		"resume",
		"new_goal",
	],
} as const;
export const roles = Object.keys(actions) as Phase[];
export function roleTool(phase: Phase) {
	return agentTool(Lesson.name, phase);
}
export function schema(phase: Phase) {
	return { ...Step, properties: { ...(Step.properties as object), action: oneOf(...actions[phase]) } } as typeof Step;
}
export function offeredTools(phase: Phase) {
	const offered = [source, explore, changes, prepare, historySearch, figure, roleTool(phase)];
	if (phase !== "teach") offered.push(map);
	return offered;
}
export function configureRole(agent: AgentState, phase: Phase) {
	const offered = offeredTools(phase);
	agent.modelTools = offered;
	agent.tools = [...offered, "read", "bash"];
}

export { gitCommand } from "./discovery.ts";
export const WaitForLearner = defineTask<null, { phase: "done" }, AfterToolsDecision>({
	name: learn.id("wait-for-learner"),
	version: 1,
	initial: () => ({ phase: "done" }),
	phases: {
		done: (_task, runtime, ctx) =>
			runtime.commit(
				() => ({ status: "terminal", outcome: { status: "completed", result: { terminate: true } } }),
				ctx,
			),
	},
	abort: (_task, runtime, ctx) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
});
export const stopAfterQuestion = hook(GenerationTask, {
	async afterTools(_assistant, results, api, ctx) {
		for (const id of results) {
			const res = (await api.entry(id, ctx))?.model?.[0];
			if (res?.role !== "toolResult" || res.isError || !roles.some((p) => roleTool(p) === res.toolName)) continue;
			if (
				res.details &&
				typeof res.details === "object" &&
				"waitForLearner" in res.details &&
				res.details.waitForLearner === true
			)
				return { tasks: [hookTask(WaitForLearner, null)] };
		}
		return undefined;
	},
});
