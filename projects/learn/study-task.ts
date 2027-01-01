import { type Context, uuidv7 } from "@earendil-works/pi-roam/v1";
import { type ConversationId, defineTask, type Harness } from "@earendil-works/pi-roam/v1/worker";
import { learn } from "./plugin.ts";

// A reviewed passage and its result stay with the requesting RPC, never in the durable
// task record or an agent's history. A restart loses the request, not the user's draft,
// and cannot silently resend a document or incur a second model charge.
export function studyTasks() {
	type Job = {
		instruction: string;
		content: Record<string, string>;
		provider: string;
		model: string;
		signal?: AbortSignal;
		response?: string;
		image?: string;
	};
	const requests = new Map<string, Job>();
	const task = defineTask<string, { phase: "analyze" }, null>({
		name: learn.id("study-analysis"),
		version: 1,
		initial: () => ({ phase: "analyze" }),
		phases: {
			analyze: async ({ input }, api, ctx) => {
				const job = requests.get(input);
				if (job) {
					const model = api.models.getModel(job.provider, job.model);
					const signal = AbortSignal.any([
						api.signal,
						AbortSignal.timeout(60000),
						...(job.signal ? [job.signal] : []),
					]);
					if (model && (!job.image || model.input.includes("image")) && !signal.aborted) {
						try {
							const result = await api.models.completeSimple(
								model,
								{
									systemPrompt: job.instruction,
									messages: [
										{
											role: "user",
											content: job.image
												? [
														{ type: "text", text: JSON.stringify(job.content) },
														{
															type: "image",
															mimeType: "image/jpeg",
															data: job.image.slice(job.image.indexOf(",") + 1),
														},
													]
												: JSON.stringify(job.content),
											timestamp: Date.now(),
										},
									],
								},
								{ signal, maxTokens: 3200 },
							);
							if (result.stopReason === "stop")
								job.response = result.content
									.filter((p) => p.type === "text")
									.map((p) => p.text)
									.join("")
									.trim();
						} catch {
							/* Don't leak the provider's error body (it can include document contents). */
						}
					}
				}
				return api.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), ctx);
			},
		},
		abort: (_, api, ctx) => api.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), ctx),
	});
	return {
		task,
		run: async (h: Harness, conversationId: ConversationId, job: Job, ctx: Context) => {
			const key = uuidv7();
			requests.set(key, job);
			try {
				const id = await h.commit(
					(tx) =>
						tx.createTask(task, key, {
							ownership: { kind: "conversation" },
							conversationId,
							background: true,
							abandonOnRestart: true,
						}),
					ctx,
				);
				const settled = await h.waitForTask(id, ctx);
				if (settled.state.outcome.status !== "completed" || !job.response)
					throw new Error("Analysis unavailable or interrupted. Check the session model and try again.");
				return job.response;
			} finally {
				requests.delete(key);
			}
		},
	};
}
