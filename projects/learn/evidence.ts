import { appendedPath, type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { Batch, Step } from "./contract.ts";
import type { LessonState } from "./lesson.ts";

// No shell, contents or arbitrary absolute paths. Metadata detects common edits, not semantic equivalence.
type Files = Pick<NonNullable<ToolExecutionApi["env"]>, "canonicalPath" | "cwd" | "fileInfo">;
export async function scopedFile(env: Files, requested: string, ctx: Context) {
	const path = requested.replaceAll("\\", "/");
	const root = await env.canonicalPath(env.cwd, ctx);
	if (!root.ok) throw new Error("Cannot verify the source root.");
	const candidate = appendedPath(root.value, path);
	if (!path || !candidate || /^\/|^[a-z]:/i.test(path) || path.split("/").includes(".."))
		throw new Error("Use project-relative trace paths.");
	const file = await env.canonicalPath(candidate, ctx);
	if (!file.ok || !pathBelow(root.value, file.value)?.length)
		throw new Error("Trace must stay within the working folder.");
	const info = await env.fileInfo(file.value, ctx);
	if (!info.ok || info.value.kind !== "file") throw new Error("Inspect current project files before citing a trace.");
	return { path: file.value, info: info.value };
}
export async function sourceStamp(env: Files | undefined, trace: NonNullable<Step["trace"]>, ctx: Context) {
	if (!env) return;
	const stats = [];
	for (const { at } of trace.hops) {
		const path = at.replace(/:\d+(?:-\d+)?$/, "").replaceAll("\\", "/");
		const { info } = await scopedFile(env, path, ctx);
		stats.push([info.size, info.mtimeMs]);
	}
	return JSON.stringify(stats);
}
export function invalidate(s: LessonState): LessonState {
	const history = s.pending
		? [
				...s.history,
				{
					kind: s.pending.kind,
					topic: s.pending.topic,
					question: s.pending.question,
					askedAt: s.pending.askedAt,
					openedAt: s.pending.openedAt,
					dismissed: true,
					feedback: "Source changed; repeat prediction.",
				},
			]
		: s.history;
	return { ...s, pending: undefined, history, epoch: (s.epoch ?? 0) + 1 };
}
export function bindingMatches(batch: Batch, project: string, map: string, revision: number) {
	const b = batch.binding;
	if (!b || b.project !== project) return false;
	if (b.map) return b.map === map && b.revision === revision;
	// A proposal created before the project map can only refer to its own new keys.
	return (
		!batch.claims.some((c) => /^n_\d+$/.test(c.key)) &&
		!batch.chains.some((c) => [...c.premises, c.conclusion].some((k) => /^n_\d+$/.test(k)))
	);
}
