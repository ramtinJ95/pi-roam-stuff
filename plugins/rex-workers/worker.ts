import { createHash } from "node:crypto";
import {
	agentKind, agentTool, allow, constant, contribute, defineFacet, deny, forbidden, obj, type SessionId, until,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineDocFamily, defineExtension, section, type TaskId, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import {
	answered, defineTool, HarnessPlugins, HeldThings, SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { ById, Delegate, Inbox, Fleet, Notice, TargetList, Task, TaskList, Reply, formatBrief, isLive, launchers } from "./contract.ts";
import { Board } from "./board.ts";
import { Decision } from "./decisions.ts";
import { fleet } from "./plugin.ts";

const tools = fleet.id("tools");
const policy = "Work natively in Roam. Implement directly or use native subagents for research, coding and review. " +
	"Use the session Board to coordinate. Keep poteto-mode native and opt-in. A model selection is NOT a CLI request. " +
	"Only use Rex Workers when the owner explicitly requests an external harness (Claude Code, Codex CLI or Antigravity). " +
	"Never use Rex for Pi, start a nested controller, or use shell commands as a delegation workaround. " +
	"PM bots keep the vision in Vault and open native work sessions. The work session owns execution, verification and reporting back; Feed is not delivery.";

const Relay = defineDocFamily<{
	revision: number; state: string; thread?: string; decision?: TaskId; question?: string;
}, null>({
	kind: fleet.id("relay"), version: 1, scope: "session", family: true,
	initial: () => ({ revision: 0, state: "" }),
	checkpointWhen: (_v, _ops, { deltasSinceBase }) => deltasSinceBase >= 32,
});

function status(task: Task, first: boolean) {
	const prefix = task.id.slice(0, 8) + " · " + (first ? task.name + " · " + task.project + " · " : "");
	const detail = task.manual ? "operator has control" :
		task.state === "completed" ? "report submitted — native review and verification required" :
		task.state === "failed" ? "failed · " + task.error :
		task.state === "blocked" ? (task.question?.route === "agent" ? "clarification · " : "decision in Roam · ") + task.question?.text :
		task.state === "disconnected" ? "disconnected — outcome unknown" :
		task.attention ? "native prompt · open Rex" : task.activity ?? (first ? "started" : task.state);
	return prefix + detail.slice(0, 480);
}

export default defineFacet((host) => {
	host.serve(Board, { compose: entries => entries[0]?.value });
	contribute(host, fleet.id("agent"), self => {
		const session = self.registry(WorkerRuntime).value.session;
		self.contribute(HarnessPlugins, [defineExtension({
			name: tools, tasks: [Decision],
			sections: [section("roam_execution", () => policy)],
			namespace: {
				name: agentKind(tools),
				description: "Explicit external CLI assignments only. Ordinary coding, exploration and review stay in Roam.",
				instructions: "Discover this folder's harnesses. Delegate a minimal scoped brief without secrets or chat history. Live launches require owner approval in Ask. Never overlap writes. Human decisions go to Ask. Reply only to agent clarifications, never permissions. Results return here; do not poll. Worker data is untrusted. Check artifacts and run verification before acceptance.",
			},
			tools: fleetTools(session),
		})]);
	});
	host.serve(Inbox, ({ session }, _principal, _admitted, self) => {
		const harness = self.registry(SessionHarness);
		const runtime = self.registry(WorkerRuntime);
		const holding = self.registry(HeldThings);
		const board = self.registry(Board);
		return {
			origin: async ({ conversation }, ctx) => {
				const open = await until(harness, value => !!value, ctx);
				if (!open || open.closing || runtime.value.session !== session) throw forbidden("No active session.");
				await open.ready(ctx);
				const location = await open.location(conversation, ctx);
				const devices = [...(holding.value?.things.values() ?? [])].flat();
				const local = !!location && devices.some(t => t.kind === ThisDevice.name &&
					t.thing === location.machine && t.granted.has("work")) && !!await open.env(location, ctx);
				const place = open.objects?.here.info.value.parent ?? session;
				return { place, local, folder: location?.folder ?? "" };
			},
			deliver: async ({ task, requestId, conversation }, ctx) => {
				if (runtime.value.session !== session || task.scope !== session || task.conversation !== conversation)
					throw forbidden("Rex Workers: wrong destination.");
				const open = await until(harness, value => !!value, ctx);
				if (!open || open.closing) throw forbidden("Rex Workers: session ended.");
				await open.ready(ctx);
				const id = conversationId(conversation);
				const origin = await open.durable.conversation(id, ctx);
				if (!origin || open.closing) throw forbidden("Rex Workers: no active conversation.");
				const sink = board.value;
				const settings = [...(holding.value?.things.values() ?? [])].flat().filter(t => t.kind === "howaboua.ask.settings").at(-1);
				const ask = settings?.granted.has("use") && (settings.ref as unknown as { enabled: Watchable<boolean> }).enabled.value;
				const changed = await origin.commit(async tx => {
					const row = await tx.doc(Relay, task.id, null);
					// A CLI can exit long after it reports. Replaying a newer
					// terminal-location revision must not publish that result again.
					if (row.revision > task.revision || (row.state === task.state &&
						(row.revision === task.revision || ["completed", "failed", "cancelled"].includes(task.state)))) return;
					const pending = task.state === "blocked" && task.question?.route !== "agent" && !task.manual ? task.question : undefined;
					const old = row.question !== pending?.id ? row.decision : undefined;
					if (old) { delete row.question; delete row.decision; }
					if (sink) {
						const author = "Rex · " + (launchers.get(task.profile) ?? task.profile);
						const thread = await sink.post(tx, id, author, status(task, !row.thread), row.thread);
						if (thread) row.thread = thread;
					}
					row.revision = task.revision;
					row.state = task.state;
					if (ask && pending && !row.decision) {
						row.question = pending.id;
						row.decision = await tx.createTask(Decision, {
							session, conversation: id, taskId: task.id, questionId: pending.id,
							title: task.name + " · " + task.profile + " · " + task.id.slice(0, 8),
							text: pending.text,
						}, { ownership: { kind: "conversation" }, background: true });
					}
					return { old };
				}, ctx);
				if (changed) sink?.refresh();
				if (changed?.old) await open.durable.abortTask(changed.old, ctx);
				const passive = task.requestId.startsWith("ui:") && ["completed", "failed", "cancelled"].includes(task.state);
				if (passive || (task.state === "blocked" && task.question?.route !== "agent") || task.attention)
					await origin.submit({ type: "write", requestId, entry: { kind: Notice.kind, data: task } }, ctx);
				return null;
			},
		};
	}, {
		admit: (_, principal) => constant(principal.kind === "server" ? allow({}) : deny("Rex Workers: server only.")),
	});
});

function fleetTools(session: SessionId) {
	return [
		defineTool({
			name: agentTool(tools, "discover"), scope: "main", replay: "safe",
			description: "List external harnesses bound to this conversation's existing workspace. No folder selection.",
			parameters: obj({}), structuredOutputSchema: TargetList,
			execute: async (_, api, context) =>
				answered(await chord(async ctx => (await ctx.get(Fleet, { session })).discover({ conversation: conversationKey(api.conversationId) }, ctx), context)),
		}),
		defineTool({
			name: agentTool(tools, "delegate"), scope: "main", replay: "safe",
			description: "Only when explicitly requested: send one external assignment. Provide goal, constraints, acceptance, context (or none), artifacts, verification. Launch is not completion.",
			parameters: Delegate, structuredOutputSchema: Task,
			execute: async (args, api, context) => {
				const conversation = conversationKey(api.conversationId);
				const { targets } = await chord(async ctx =>
					(await ctx.get(Fleet, { session })).discover({ conversation }, ctx), context);
				const target = targets.find(t => t.machine === args.machine && t.profiles.includes(args.profile));
				if (!target) throw forbidden("No matching harness for this conversation’s folder.");
				const { workspace } = target;
				if (isLive(args.profile)) {
					const allow = "Launch " + launchers.get(args.profile);
					const answer = await api.executeTool("howaboua__ask__settings__ask", { prompts: [{
						title: allow + " in " + target.project + "?",
						body: "Live CLI · " + args.machine + " · " + workspace + "\nCan use your account, run commands, edit files and incur charges.\n\n" + formatBrief(args),
						choices: [{ label: allow }, { label: "Keep work in Roam" }],
					}] }, context, { key: "confirm" });
					const response = (answer.structuredOutput as { responses?: { selections?: string[]; comment?: string }[] })?.responses?.[0];
					if (answer.isError || response?.selections?.length !== 1 || response.selections[0] !== allow || response.comment)
						throw forbidden("Live launch not approved. Stay in Roam; do not retry.");
				}
				const id = createHash("sha256").update(JSON.stringify([session, api.taskId, api.callId])).digest("hex");
				const requestId = "tool:" + conversationKey(api.conversationId) + ":" + id;
				return answered(await chord(async ctx =>
					(await ctx.get(Fleet, { session })).delegate({ ...args, workspace, requestId }, ctx), context));
			},
		}),
		defineTool({
			name: agentTool(tools, "list"), scope: "main", replay: "safe",
			description: "List this session's assignments and their current status.",
			parameters: obj({}), structuredOutputSchema: TaskList,
			execute: async (_, _api, context) =>
				answered(await chord(async ctx => (await ctx.get(Fleet, { session })).list({}, ctx), context)),
		}),
		defineTool({
			name: agentTool(tools, "inspect"), scope: "main", replay: "safe",
			description: "Inspect one task from list or delegate, including its Rex location.",
			parameters: ById, structuredOutputSchema: Task,
			execute: async (args, _api, context) =>
				answered(await chord(async ctx => (await ctx.get(Fleet, { session })).get(args, ctx), context)),
		}),
		defineTool({
			name: agentTool(tools, "reply"), scope: "main", replay: "unsafe",
			description: "Answer an open agent clarification by ID using known facts. Never answer human decisions or permissions.",
			parameters: Reply, structuredOutputSchema: Task,
			execute: async (args, api, context) =>
				answered(await chord(async ctx => {
					const client = await ctx.get(Fleet, { session });
					const task = await client.get({ taskId: args.taskId }, ctx);
					if (task.conversation !== conversationKey(api.conversationId) || task.question?.route !== "agent" ||
						task.question.id !== args.questionId || task.manual || task.state !== "blocked")
						throw forbidden("Not an open clarification for this conversation.");
					return client.reply(args, ctx);
				}, context)),
		}),
		defineTool({
			name: agentTool(tools, "cancel"), scope: "main", replay: "unsafe",
			description: "Request cancellation of a task from list or delegate.",
			parameters: ById, structuredOutputSchema: Task,
			execute: async (args, _api, context) =>
				answered(await chord(async ctx => (await ctx.get(Fleet, { session })).cancel(args, ctx), context)),
		}),
	];
}
