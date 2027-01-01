import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { bindingMatches, invalidate, sourceStamp } from "../evidence.ts";
import { start } from "../lesson.ts";

it("detects a real edit at the eighth hop and refuses unsafe paths", async () => {
	const cwd = await mkdtemp(process.platform === "win32" ? "dist/evidence-" : "dist/evidence-\\literal-");
	try {
		const env = {
			cwd,
			canonicalPath: async (path: string) => ({ ok: true as const, value: await realpath(path) }),
			fileInfo: async (path: string) => ({
				ok: true as const,
				value: { ...(await stat(path)), name: path, path, kind: "file" as const },
			}),
		};
		const hops = Array.from({ length: 8 }, (_, i) => ({ at: `long-source-path-${i}.ts:1`, effect: "call" }));
		for (const h of hops) await writeFile(join(cwd, h.at.slice(0, -2)), "return 1");
		const trace = {
			revision: "dirty",
			scenario: "check",
			evidence: "source" as const,
			hops,
			observable: "one",
			verification: "read",
		};
		const before = await sourceStamp(env, trace, BACKGROUND_CONTEXT);
		await writeFile(join(cwd, "long-source-path-7.ts"), "return 22");
		assert.notEqual(before, await sourceStamp(env, trace, BACKGROUND_CONTEXT));
		const stale = invalidate({ ...start(), pending: { kind: "explain", question: "What?", askedAt: 5 } });
		assert.equal(stale.pending, undefined);
		assert.equal(stale.epoch, 1);
		assert.equal(stale.history[0].dismissed, true);
		hops[0].at = "../outside.ts:1";
		await assert.rejects(sourceStamp(env, trace, BACKGROUND_CONTEXT), /project-relative/);
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});
it("prevents redirected graph identity in a moved session, replaced map or newer snapshot", () => {
	const b = {
		binding: { project: "p", map: "a", revision: 1 },
		claims: [{ key: "n_1", source: "lesson", statement: "Alias" }],
		chains: [],
	};
	assert.equal(bindingMatches(b, "p", "a", 1), true);
	assert.equal(bindingMatches(b, "q", "a", 1), false);
	assert.equal(bindingMatches(b, "p", "b", 1), false);
	assert.equal(bindingMatches(b, "p", "a", 2), false);
	assert.equal(bindingMatches({ ...b, binding: { project: "p" } }, "p", "a", 1), false);
});
