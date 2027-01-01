import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { bindingMatches, invalidate, scopedFile, sourceStamp } from "../evidence.ts";
import { start } from "../lesson.ts";

it("hashes complete files: touches keep evidence but same-size edits at the eighth hop invalidate it", async (t) => {
	const cwd = await mkdtemp(resolve(process.platform === "win32" ? ".evidence-" : ".evidence-\\literal-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const env = new NodeExecutionEnv({ cwd });
	const hops = Array.from({ length: 8 }, (_, i) => ({ at: `long-source-path-${i}.ts:1`, effect: "call" }));
	const body = "x".repeat(256 * 1024);
	for (const h of hops) await writeFile(join(cwd, h.at.slice(0, -2)), `${body}1`);
	const trace = {
		revision: "dirty",
		scenario: "check",
		evidence: "source" as const,
		hops,
		observable: "one",
		verification: "read",
	};
	const before = await sourceStamp(env, trace, ctx);
	assert.match(before, /^sha256:[0-9a-f]{64}:/);
	const last = join(cwd, "long-source-path-7.ts");
	await utimes(last, 1000, 1000);
	assert.equal(before, await sourceStamp(env, trace, ctx));
	await writeFile(last, `${body}2`);
	await utimes(last, 1000, 1000);
	assert.notEqual(before, await sourceStamp(env, trace, ctx));
	await writeFile(last, "x".repeat(1024 * 1024 + 1));
	await assert.rejects(sourceStamp(env, trace, ctx), /size limit/);
	await rm(last);
	await assert.rejects(sourceStamp(env, trace, ctx));
	await assert.rejects(sourceStamp(undefined, trace, ctx));
	hops[0].at = "../outside.ts:1";
	await assert.rejects(sourceStamp(env, trace, ctx), /project-relative/);
});

it("refuses private stores, alias paths, binary content and partial reads", async (t) => {
	const cwd = await mkdtemp(resolve(".evidence-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const env = new NodeExecutionEnv({ cwd });
	for (const name of ["credentials.json", "id_rsa", "saved.key", ".env.local", "hello.ts"])
		await writeFile(join(cwd, name), "private");
	await writeFile(join(cwd, "binary.ts"), "text\0text");
	await writeFile(join(cwd, "other.ts"), new Uint8Array([0xff, 0xff]));
	await symlink("hello.ts", join(cwd, "alias.ts"));
	for (const path of [
		"credentials.json",
		"id_rsa",
		"saved.key",
		".env.local",
		"alias.ts",
		"binary.ts",
		"other.ts",
		"C:\\src\\hello.ts",
		"hello.ts:stream",
		"../hello.ts",
		"/hello.ts",
	])
		await assert.rejects(scopedFile(env, path, ctx));
	const open = env.openBinaryReader.bind(env);
	let closed = false;
	env.openBinaryReader = async (...args) => {
		const result = await open(...args);
		if (result.ok) {
			const reader = result.value;
			const close = reader.close.bind(reader);
			reader.read = async () => ({ ok: true, value: new Uint8Array([65]) });
			reader.close = async (context) => {
				closed = true;
				await close(context);
			};
		}
		return result;
	};
	await assert.rejects(scopedFile(env, "hello.ts", ctx), /complete/);
	assert.ok(closed);
});

it("stale transfer retains learner work without grading it or publishing the key or identity", () => {
	const pending = {
		kind: "quiz",
		topic: "guards",
		question: "Which?",
		options: ["a", "b"],
		solution: "private solution",
		correct: 2,
		askedAt: 5,
		openedAt: 4,
	};
	const stale = invalidate(
		{ ...start(), pending },
		{
			action: "evaluate",
			revision: 0,
			answer: "a",
			confidence: "high",
			selected: 1,
			verdict: "miss",
			feedback: "private grading",
		},
		6,
	);
	assert.equal(stale.pending, undefined);
	assert.equal(stale.epoch, 1);
	const check = stale.history[0];
	assert.equal(check.answer, "a");
	assert.equal(check.confidence, "high");
	assert.equal(check.selected, 1);
	assert.equal(check.resolvedAt, 6);
	assert.ok("stale" in check && check.stale);
	assert.equal(check.verdict, undefined);
	assert.equal(check.dismissed, undefined);
	assert.doesNotMatch(JSON.stringify(check), /private|solution|correct/);
	const held = invalidate({
		...start(),
		pending: { ...pending, awaitingConfidence: { answer: "b", person: "private person", selected: 2 } },
	});
	assert.equal(held.history[0].answer, "b");
	assert.equal(held.history[0].selected, 2);
	assert.doesNotMatch(JSON.stringify(held), /private|awaitingConfidence|correct/);
	assert.equal(invalidate(stale).history.length, 1);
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
