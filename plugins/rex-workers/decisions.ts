// Ask is a native Inbox request, not a second model turn or text scraped
// from the terminal. The settlement wakes this task after a client disconnect.
import {
	type Context, type RequestId, type SessionId, SessionRequestWrites, reportError,
} from "@earendil-works/pi-roam/v1";
import { chord, defineTask, RequestSettled, type ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { Fleet } from "./contract.ts";
import { fleet } from "./plugin.ts";

type Input = { session: SessionId; conversation: ConversationId; taskId: string; questionId: string; title: string; text: string };
type State = { phase: "raise" } | { phase: "answer"; request: RequestId };
const done = () => ({ status: "terminal", outcome: { status: "completed", result: null } }) as const;

async function raise(input: Input, invocation: string, context: Context) {
	const { session, conversation, questionId, title, text } = input;
	return chord(async ctx => {
		const requests = await ctx.get(SessionRequestWrites, { session });
		return requests.raise({
			type: "howaboua.ask.questions", why: "", invocation,
			origin: { conversation: String(conversation), toolCall: "rex:" + questionId },
			input: { handoff: false, allowOther: true, prompts: [{
				title, multiple: false, choices: [],
				body: "Your answer goes to this external CLI. Never send secrets or terminal approvals.\n\n" + text,
			}] },
		}, ctx);
	}, context);
}

export const Decision = defineTask<Input, State, null>({
	name: fleet.id("decision"), version: 1, initial: () => ({ phase: "raise" }),
	phases: {
		raise: async ({ input }, runtime, ctx) => {
			try {
				const { request } = await raise(input, String(runtime.taskId), ctx);
				return runtime.commit(() => ({
					status: "sleeping", signals: [RequestSettled.key(request)],
					checkpoint: { phase: "answer", request },
				}), ctx);
			} catch (error) {
				ctx.abortSignal?.throwIfAborted();
				reportError("Rex Workers: Ask unavailable; answer on the assignment", error, ctx);
				return runtime.commit(done, ctx);
			}
		},
		answer: async ({ input, state }, runtime, ctx) => {
			const { request } = state.checkpoint;
			const settled = await runtime.readSignal(RequestSettled, request, ctx);
			if (settled?.kind === "value" && settled.value.status === "resolved") {
				const result = settled.value.result as { responses?: { other?: string; comment?: string }[] };
				const reply = result?.responses?.[0];
				const text = [reply?.other, reply?.comment].filter(Boolean).join("\n").trim();
				if (text) {
					const { session, taskId, questionId } = input;
					try {
						await chord(async root => {
							const client = await root.get(Fleet, { session });
							const task = await client.get({ taskId }, root);
							if (task.state === "blocked" && !task.manual && task.question?.id === questionId)
								await client.reply({ taskId, questionId, text }, root);
						}, ctx);
					} catch (error) {
						ctx.abortSignal?.throwIfAborted();
						reportError("Rex Workers: answer not confirmed; inspect the assignment", error, ctx);
					}
				}
			}
			return runtime.commit(done, ctx);
		},
	},
	abort: async ({ input, state }, runtime, context) => {
		const pending = state.checkpoint;
		if (pending.phase === "answer") {
			await chord(async ctx => {
				const requests = await ctx.get(SessionRequestWrites, { session: input.session });
				await requests.withdraw({ request: pending.request }, ctx);
			}, context);
		}
		return runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context);
	},
});
