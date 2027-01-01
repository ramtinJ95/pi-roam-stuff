import { appendedPath, type Context, pathBelow } from "@earendil-works/pi-roam/v1";
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { Batch, Step } from "./contract.ts";
import type { LessonState } from "./lesson.ts";

export type Files = Pick<
	NonNullable<ToolExecutionApi["env"]>,
	"canonicalPath" | "cwd" | "fileInfo" | "openBinaryReader"
>;

// Conservative filename policy shared by traces, direct reads, discovery and Git metadata.
// This excludes common secret stores, not arbitrary sensitive data in source code.
export function safeName(name: string) {
	return (
		!!name &&
		name.length <= 255 &&
		!(
			/^[. ]|[. ]$|[\\/:*?"<>|\p{Cc}\p{Cf}]/u.test(name) ||
			/^(?:node_modules|__pycache__|dist|build|target|coverage|vendor|venv|out|con|prn|aux|nul|com\d|lpt\d)$/i.test(
				name,
			) ||
			/(?:^|[._-])(?:env|secrets?|credentials?|passwords?|passwd|tokens?|(?:private|api)[-_]?keys?|id_rsa|id_dsa|id_ed25519|id_ecdsa|kubeconfig|keychain|keystore|service[-_]?account(?:key)?|netrc|tfstate)(?:[._-]|$)/i.test(
				name,
			) ||
			/\.(?:pem|pfx|p12|p8|ppk|key|jwk|crt|cer|der|jks|kdbx?|gpg|asc|sqlite\d*|db|log|bin|exe|so|dll|dylib|o|class|jar|zip|gz|tgz|rar|tar|7z|xz|pdf|wasm|png|jpe?g|gif|webp|ico|mp[34]|mov|woff2?|ttf)$/i.test(
				name,
			)
		)
	);
}

export async function scopedPath(env: Files, requested: string, ctx: Context) {
	const relative =
		requested === "./"
			? "."
			: requested
					.replaceAll("\\", "/")
					.replace(/^(?:\.\/)+/, "")
					.replace(/\/$/, "");
	if (
		requested.length > 1024 ||
		/^(?:\/|\\)/.test(requested) ||
		(relative !== "." && !relative.split("/").every(safeName))
	)
		throw new Error("Use ordinary project-relative source paths, not private or generated files.");
	const root = await env.canonicalPath(env.cwd, ctx);
	if (!root.ok) throw new Error("Cannot verify the source root.");
	const path = appendedPath(root.value, relative);
	if (!path) throw new Error("Cannot resolve project-relative path.");
	const placed = await env.canonicalPath(path, ctx);
	// Even a link to another file inside the project could bypass the name policy.
	if (!placed.ok || placed.value !== path || !pathBelow(root.value, path))
		throw new Error("Source must stay within the working folder without symbolic links.");
	const info = await env.fileInfo(path, ctx);
	if (!info.ok) throw new Error("Cannot inspect the project path.");
	return { path, relative, info: info.value };
}

export async function scopedFile(
	env: Files,
	requested: string,
	ctx: Context,
	maxBytes = 1024 * 1024,
	budget?: { remaining: number },
) {
	const file = await scopedPath(env, requested, ctx);
	const { path, info } = file;
	if (
		info.kind !== "file" ||
		!Number.isSafeInteger(info.size) ||
		info.size < 0 ||
		info.size > maxBytes ||
		(budget && info.size > budget.remaining)
	)
		throw new Error("Use a regular source file within the size limit.");
	// Charge reads even if decoding fails or the data is binary.
	if (budget) budget.remaining -= info.size;
	const opened = await env.openBinaryReader(path, { noFollow: true }, ctx);
	if (!opened.ok) throw new Error("Cannot open source file.");
	const reader = opened.value;
	try {
		const placed = await env.canonicalPath(path, ctx);
		if (!placed.ok || placed.value !== path) throw new Error("Source moved while opening.");
		const bytes = await reader.read(0, info.size + 1, ctx);
		const after = await reader.info(ctx);
		if (
			!bytes.ok ||
			bytes.value.length !== info.size ||
			!after.ok ||
			after.value.size !== info.size ||
			after.value.mtimeMs !== info.mtimeMs
		)
			throw new Error("Cannot verify the complete source file.");
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes.value);
		if (/[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g, "")) || /-----BEGIN [\w ]*PRIVATE KEY-----/.test(text))
			throw new Error("Binary or private data is not source evidence.");
		return { ...file, bytes: bytes.value, text };
	} finally {
		await reader.close(ctx);
	}
}

export async function digest(bytes: Uint8Array, algorithm: "SHA-256" | "SHA-1" = "SHA-256") {
	const hash = await crypto.subtle.digest(algorithm, new Uint8Array(bytes));
	return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function sourceStamp(env: Files | undefined, trace: NonNullable<Step["trace"]>, ctx: Context) {
	if (!env || !trace.hops.length || trace.hops.length > 12) throw new Error("Cannot verify this source trace.");
	const files = new Map<string, string>();
	const hashes = [];
	for (const { at } of trace.hops) {
		const path = at.replace(/:\d+(?:-\d+)?$/, "").replaceAll("\\", "/");
		if (!files.has(path)) files.set(path, await digest((await scopedFile(env, path, ctx)).bytes));
		hashes.push(files.get(path));
	}
	return `sha256:${hashes.join(":")}`;
}

export function invalidate(s: LessonState, step?: Step, entry?: number): LessonState {
	const next = { ...s, pending: undefined, epoch: (s.epoch ?? 0) + 1 };
	if (!s.pending) return next;
	const { solution: _solution, correct: _correct, awaitingConfidence: held, ...question } = s.pending;
	const submitted = step?.answer?.trim() ? step : undefined;
	const stale = {
		...question,
		stale: true,
		resolvedAt: entry,
		answer: submitted?.answer ?? held?.answer,
		selected: submitted ? submitted.selected : held?.selected,
		probability: step?.probability,
		confidence: step?.confidence,
		feedback: "Source changed; answer not graded. Repeat prediction.",
	};
	return { ...next, history: [...s.history, stale] };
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
