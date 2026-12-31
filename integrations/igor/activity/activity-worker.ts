import { contribute, reportError, type Context, withAbortSignal, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { conversationId } from "@earendil-works/pi-roam/v1/harness";
import { chord, defineExtension, GenerationTask, hook, section } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, HeldThings, type HeldThing, SessionSettings } from "@earendil-works/pi-roam/v1/worker/harness";
import { Activity } from "./activity.ts";
import { FeedKind } from "./contract.ts";
import { milestone } from "./milestone.ts";
import { feedPlugin, type RoamFacetHost } from "./plugin.ts";

export function observeWork(host: RoamFacetHost) {
	contribute(host, feedPlugin.id("milestones"), self => {
		const settings = self.registry(SessionSettings);
		const held = self.registry(HeldThings);
		function enabled(id: number) {
			const known = settings.value;
			const here = held.value?.here.info.value;
			if (!known?.known || known.ended || conversationId(known.main) !== id ||
				!here?.present || here.private || !here.parent) return false;
			const feed = held.value?.things.get(FeedKind.name)?.at(-1) as HeldThing<typeof FeedKind> | undefined;
			const read = feed && withTicks(feed.ref, "read");
			return !!read && !read.disabled.value.includes("post");
		}
		type Update = NonNullable<ReturnType<typeof milestone>> | { kind: "work"; summary: string };
		async function publish(event: Update, run: number, context: Context) {
			await chord(async ctx => {
				const activity = await ctx.get(Activity, {});
				await activity.publish({ ...event, run: String(run) }, ctx);
			}, withAbortSignal(AbortSignal.timeout(2000), context));
		}
		let sawStart = false;
		self.contribute(HarnessPlugins, [defineExtension({
			name: feedPlugin.id("milestones"),
			sections: [section("project_milestones", async ({ conversationId: id, agent }, context) => {
				const workspace = held.value?.here.info.value.parent;
				if (!workspace || !enabled(id) || agent.tools.some(t => t.name === "stay_quiet")) return;
				try {
					const project = await chord(async ctx =>
						(await ctx.get(Workspace, { workspace })).info.value.kind === Project.name,
						withAbortSignal(AbortSignal.timeout(1500), context));
					if (!project) return;
				} catch (error) {
					reportError("Feed: cannot identify project", error, context);
					return;
				}
				return "Keep routine work, progress, clean reviews, minor issues and technical failures off Feed. Use the session Board for details. " +
					"Only if the project owner needs to know, begin the final answer with ONE project-safe line (max 360 characters) in this format:\n" +
					"Milestone: <meaningful new project outcome>. Verified: <specific check you ran and passing result>. " +
					"Only for a real project goal you verified, never a task completion or unverified contractor report.\n" +
					"Significant finding: <confirmed serious review issue>. Impact: <who or what is at risk>.\n" +
					"Owner needed: <project work that cannot proceed>. Action: <specific decision or intervention only the owner can provide>.\n" +
					"The first line is published automatically. No separate post, secrets, private details, links, or raw output. " +
					"When in doubt answer normally without these headings.";
			})],
			hooks: [hook(GenerationTask, {
				async beforeRequest(_request, api, context) {
					// The server excludes pre-existing sessions and deduplicates by session ID.
					if (sawStart || !enabled(api.conversationId)) return;
					try {
						await publish({ kind: "work", summary: "" }, api.taskId, context);
						sawStart = true;
					} catch (error) {
						reportError("Feed: work start not published", error, context);
					}
				},
				async onRunEnd(end, api, context) {
					if (end.kind !== "answered" || end.reason !== "answer" || end.cut || !enabled(api.conversationId)) return;
					const message = (await api.entry(end.answer, context))?.model?.[0];
					if (message?.role !== "assistant" || message.stopReason !== "stop") return;
					const event = milestone(message.content.filter(p => p.type === "text").map(p => p.text).join("\n"));
					if (event) await publish(event, end.taskId, context);
				},
			})],
		})]);
	});
}
