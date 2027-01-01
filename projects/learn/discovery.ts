import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { digest, type Files, safeName, scopedFile, scopedPath } from "./evidence.ts";

type Query = {
	action: "list" | "find" | "search";
	path?: string;
	query?: string;
	glob?: string;
	limit?: number;
};

const fileLimit = 256 * 1024;
const readLimit = 4 * 1024 * 1024;
const resultLimit = 16000;

// Match literal segments with * and ?; a whole ** segment consumes zero or more directories.
// Backtrack only to the last star, not all combinations. User input is never a regular expression.
function wildcard(pattern: string[], input: string[], star: string, match: (p: string, s: string) => boolean) {
	let i = 0,
		j = 0,
		last = -1,
		retry = 0;
	while (j < input.length) {
		if (pattern[i] === star) {
			last = i++;
			retry = j;
		} else if (i < pattern.length && match(pattern[i], input[j])) {
			i++;
			j++;
		} else if (last >= 0) {
			i = last + 1;
			j = ++retry;
		} else return false;
	}
	while (pattern[i] === star) i++;
	return i === pattern.length;
}

function matches(glob: string, path: string) {
	const segment = (p: string, s: string) => wildcard([...p], [...s], "*", (a, b) => a === "?" || a === b);
	const parts = path.split("/");
	if (!glob.includes("/")) return segment(glob, parts[parts.length - 1]);
	return wildcard(glob.split("/"), parts, "**", segment);
}

function excerpts(text: string, literal: string, path: string, count: number) {
	const found: string[] = [];
	let start = 0,
		line = 1;
	for (let hit = text.indexOf(literal); hit >= 0 && found.length < count; hit = text.indexOf(literal, start)) {
		for (let i = start; i < hit; i++)
			if (text[i] === "\n") {
				line++;
				start = i + 1;
			}
		const newline = text.indexOf("\n", hit);
		const end = newline < 0 ? text.length : newline;
		const left = Math.max(start, hit - 60);
		const right = Math.min(end, left + 240);
		found.push(
			path +
				":" +
				line +
				": " +
				(left > start ? "…" : "") +
				text.slice(left, right).trimEnd() +
				(right < end ? "…" : ""),
		);
		if (newline < 0) break;
		start = newline + 1;
		line++;
	}
	return found;
}

type DirectoryEnv = Files & Pick<ExecutionEnv, "openDirReader">;
async function* walk(
	env: DirectoryEnv,
	requested: string,
	recursive: boolean,
	status: { partial: boolean },
	ctx: Context,
) {
	const root = await scopedPath(env, requested, ctx);
	if (root.info.kind !== "directory") throw new Error("Choose a project directory.");
	const queue = [{ prefix: "", depth: 0 }];
	let entries = 0;
	for (const { prefix, depth } of queue) {
		ctx.abortSignal?.throwIfAborted();
		const here = root.relative === "." ? prefix : root.relative + (prefix ? `/${prefix}` : "");
		const dir = prefix ? await scopedPath(env, here, ctx) : root;
		const opened = await env.openDirReader(dir.path, ctx);
		if (!opened.ok) {
			if (!prefix) throw new Error("Cannot list this project directory.");
			status.partial = true;
			continue;
		}
		const reader = opened.value;
		try {
			const placed = await env.canonicalPath(dir.path, ctx);
			if (!placed.ok || placed.value !== dir.path) throw new Error("Directory moved while opening.");
			while (true) {
				if (entries >= 1500) {
					status.partial = true;
					return;
				}
				const page = await reader.next(Math.min(64, 1500 - entries), ctx);
				if (!page.ok || (!page.value.entries.length && !page.value.done)) {
					status.partial = true;
					break;
				}
				entries += page.value.entries.length;
				for (const { name, kind, size } of page.value.entries) {
					if (kind === "symlink" || !safeName(name)) continue;
					const sub = prefix ? `${prefix}/${name}` : name;
					const path = here ? `${here}/${name}` : name;
					if (path.length > 1024) {
						status.partial = true;
						continue;
					}
					if (kind === "directory" && recursive) {
						if (queue.length >= 64 || depth >= 10) status.partial = true;
						else queue.push({ prefix: sub, depth: depth + 1 });
					}
					yield { sub, path, name, kind, size };
				}
				if (page.value.done) break;
			}
		} finally {
			await reader.close(ctx);
		}
	}
}

export async function discover(env: DirectoryEnv | undefined, args: Query, ctx: Context) {
	if (!env) throw new Error("No working folder. Ask for an excerpt.");
	const { action, query = "", glob = "", limit = 40 } = args;
	if (!["list", "find", "search"].includes(action) || !Number.isInteger(limit) || limit < 1 || limit > 100)
		throw new Error("Use list, find or search with limit 1–100.");
	if (
		query.length > 128 ||
		glob.length > 128 ||
		/[\p{Cc}]/u.test(query + glob) ||
		glob.startsWith("/") ||
		glob.includes("\\") ||
		glob.split("/").includes("..")
	)
		throw new Error("Use a single-line literal or relative glob of at most 128 characters.");
	if ((action === "search" && !query.trim()) || (action === "find" && !query.trim() && !glob))
		throw new Error("Provide a search literal or find by name or glob.");
	const results: string[] = [];
	const status = { partial: false };
	const budget = { remaining: readLimit };
	let files = 0,
		chars = 0;
	scan: for await (const { sub, path, name, kind, size } of walk(
		env,
		args.path || ".",
		action !== "list",
		status,
		ctx,
	)) {
		if (glob && !matches(glob, sub)) continue;
		let rows: string[];
		if (action === "search") {
			if (kind !== "file" || !size) continue;
			if (size > fileLimit || size > budget.remaining) {
				status.partial = true;
				continue;
			}
			if (files >= 100) {
				status.partial = true;
				break;
			}
			files++;

			try {
				const file = await scopedFile(env, path, ctx, fileLimit, budget);
				rows = excerpts(file.text, query, path, limit - results.length);
			} catch {
				ctx.abortSignal?.throwIfAborted();
				status.partial = true;
				continue;
			}
		} else {
			if (action === "find" && !name.toLowerCase().includes(query.toLowerCase())) continue;
			rows = [path + (kind === "directory" ? "/" : "")];
		}
		for (const row of rows) {
			chars += row.length + 1;
			if (chars > resultLimit) {
				status.partial = true;
				break scan;
			}
			results.push(row);
			if (results.length >= limit) {
				status.partial = true;
				break scan;
			}
		}
	}
	ctx.abortSignal?.throwIfAborted();
	const output = results.length ? results.join("\n") : "No results.";
	return status.partial ? `${output}\nPartial results: limits or skipped files. Narrow the path or glob.` : output;
}

// This is the one exact command allowed via the host-authorized nested bash tool.
// Never let Git diff the working tree (clean filters), detect renames across the scope,
// render commit messages, or print blobs. Bound even the host's raw metadata output.
const git =
	"GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_NO_LAZY_FETCH=1 GIT_OPTIONAL_LOCKS=0 git --no-pager --no-replace-objects -c core.fsmonitor=false -c core.hooksPath=/dev/null -c core.quotePath=true -c color.ui=false";
const flags =
	"--relative --raw --no-abbrev --no-renames --no-ext-diff --no-textconv --no-color --ignore-submodules=all";
export const gitCommand = [
	`test "$(${git} rev-parse --is-inside-work-tree)" = true || exit 1`,
	"printf 'Staged\\n'",
	`${git} diff --cached ${flags} -- . | head -c 8192`,
	"printf '\\nRecent\\n'",
	"if " +
		git +
		" rev-parse --verify -q HEAD >/dev/null; then " +
		git +
		" log -5 --format='Commit %H %cs' --no-notes --no-decorate --no-show-signature " +
		flags +
		" -- . | head -c 16384; fi",
	"printf '\\nIndex\\n'",
	`${git} ls-files --stage -- . | head -c 16384`,
].join("; ");

async function blobId(bytes: Uint8Array, id: string) {
	const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
	const blob = new Uint8Array(header.length + bytes.length);
	blob.set(header);
	blob.set(bytes, header.length);
	return digest(blob, id.length === 40 ? "SHA-1" : "SHA-256");
}

function safeGitPath(path: string) {
	return path.length <= 1024 && path.split("/").every(safeName);
}

export async function changesReport(env: Files | undefined, result: unknown, ctx: Context) {
	if (
		!env ||
		!result ||
		typeof result !== "object" ||
		!("output" in result) ||
		typeof result.output !== "string" ||
		("truncated" in result && result.truncated) ||
		("exitCode" in result && result.exitCode !== 0)
	)
		throw new Error("Cannot verify Git metadata. Ask for the relevant diff.");
	const sections = result.output.split(/\n(?:Recent|Index)\n/);
	if (sections.length !== 3 || !sections[0].startsWith("Staged\n")) throw new Error("Incomplete Git metadata.");
	const report: string[] = ["Staged (status only):"];
	const staged = new Map<string, string>();
	const tracked = new Map<string, string>();
	// Ignore incomplete rows at each output bound, non-regular modes, and Git-quoted paths.
	const lines = (section: string) => section.split("\n").slice(0, -1);
	for (const [i, section] of sections.entries()) {
		if (i === 1) report.push("Recent commits (status only):");
		for (const line of lines(section)) {
			if (i === 2) {
				const match = /^100(?:644|755) ([0-9a-f]{40}|[0-9a-f]{64}) 0\t(.+)$/.exec(line);
				if (match && safeGitPath(match[2])) tracked.set(match[2], match[1]);
				continue;
			}
			if (i === 1 && /^Commit [0-9a-f]{40,64} \d{4}-\d\d-\d\d$/.test(line)) report.push(line);
			const change =
				/^:(?:100644|100755|000000) (?:100644|100755|000000) [0-9a-f]{40,64} [0-9a-f]{40,64} ([AMD])\t(.+)$/.exec(
					line,
				);
			if (!change || !safeGitPath(change[2])) continue;
			report.push(`${change[1]} ${change[2]}`);
			if (i === 0) staged.set(change[2], change[1]);
		}
	}
	const working: string[] = [];
	const additions: string[] = [];
	const budget = { remaining: readLimit };
	let files = 0,
		skipped = 0;
	// Compare raw bytes, not Git's filtered representation. No status, diff-files or hash-object.
	for (const path of new Set([...staged.keys(), ...tracked.keys()])) {
		const id = tracked.get(path);
		if (!id) continue;
		if (files >= 100 || budget.remaining <= 0) break;
		files++;
		try {
			const file = await scopedFile(env, path, ctx, fileLimit, budget);

			if ((await blobId(file.bytes, id)) !== id) working.push(`M ${path}`);
			else if (staged.get(path) === "A" && additions.length < 4) {
				const excerpt = file.text
					.slice(0, 800)
					.split("\n", 12)
					.map((line) => `+${line}`)
					.join("\n");
				additions.push(`${path}\n${excerpt}`);
			}
		} catch {
			ctx.abortSignal?.throwIfAborted();
			skipped++;
		}
	}
	return [
		"Bounded project sample; excludes hidden, private, untracked and unavailable files. Ask for exact diffs.",
		`Working bytes vs index (line endings or filters may differ): ${files - skipped} files checked.`,
		...working,
		...report,
		...(additions.length ? ["Verified staged additions (excerpts):", ...additions] : []),
	]
		.join("\n")
		.slice(0, resultLimit);
}
