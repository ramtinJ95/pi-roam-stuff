import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { changesReport, discover, gitCommand } from "../discovery.ts";

async function fixture(t: TestContext) {
	const root = await mkdtemp(resolve(".discovery-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const cwd = join(root, "lesson");
	await mkdir(cwd);
	const env = new NodeExecutionEnv({ cwd });
	const file = (path: string, data: string) => writeFile(join(cwd, path), data);
	return { root, cwd, env, file };
}

it("lists one folder, finds recursively with simple globs and searches literal text with line numbers", async (t) => {
	const { env, cwd, file } = await fixture(t);
	await mkdir(join(cwd, "src", "pkg"), { recursive: true });
	await file("README.md", "foo(.*)");
	await file("src/guard.ts", "top\nfoo(.*) foo(.*)\n\nnext\nfoo(.*)");
	await file("src/pkg/GUARD.ts", `foooo\n${"x".repeat(300)}foo(.*)`);
	assert.deepEqual((await discover(env, { action: "list" }, ctx)).split("\n").sort(), ["README.md", "src/"]);
	assert.deepEqual((await discover(env, { action: "list", path: "src/" }, ctx)).split("\n").sort(), [
		"src/guard.ts",
		"src/pkg/",
	]);
	assert.equal(await discover(env, { action: "find", glob: "src/*/G?ARD.ts" }, ctx), "src/pkg/GUARD.ts");
	assert.equal(
		await discover(env, { action: "find", query: "guard", glob: "src/**/*.ts" }, ctx),
		"src/guard.ts\nsrc/pkg/GUARD.ts",
	);
	const hits = await discover(env, { action: "search", query: "foo(.*)", glob: "**/*.ts", path: "src" }, ctx);
	assert.equal(hits.split("\n").length, 3);
	assert.match(hits, /src\/guard.ts:2: foo\(\.\*\)/);
	assert.match(hits, /src\/guard.ts:5: foo/);
	assert.match(hits, /src\/pkg\/GUARD.ts:2: …x+foo/);
	assert.doesNotMatch(hits, /README|foooo/);
	assert.equal(await discover(env, { action: "search", query: "$(" }, ctx), "No results.");
});

it("does not enter links, private or dependency folders, or return binary and oversized file contents", async (t) => {
	const { env, cwd, file } = await fixture(t);
	await mkdir(join(cwd, "node_modules"));
	await mkdir(join(cwd, ".git"));
	for (const path of [
		"../outside.ts",
		".env",
		".git/config",
		"node_modules/kit.ts",
		"secret.env",
		"credentials.json",
		"id_ed25519",
		"dev.pem",
		"tokens.txt",
	])
		await file(path, "needle PRIVATE");
	await file("binary.ts", "needle PRIVATE\0");
	await file("big.ts", `needle PRIVATE${"x".repeat(256 * 1024)}`);
	await file("key.ts", "needle PRIVATE\n-----BEGIN OPENSSH PRIVATE KEY-----");
	await file("target.ts", "needle public");
	await symlink("..", join(cwd, "parent"), "dir");
	await symlink("../outside.ts", join(cwd, "link.ts"));
	await symlink("target.ts", join(cwd, "alias.ts"));
	const hits = await discover(env, { action: "search", query: "needle" }, ctx);
	assert.match(hits, /target.ts:1: needle public/);
	assert.doesNotMatch(hits, /PRIVATE|parent|alias|link/);
	const names = await discover(env, { action: "find", glob: "*" }, ctx);
	assert.doesNotMatch(
		names,
		/outside|alias|parent|link|private|tokens|credentials|node_modules|\.env|\.git|pem|id_ed/,
	);
	for (const path of ["../", "/", "..\\outside.ts", "parent", "node_modules", ".git"])
		await assert.rejects(discover(env, { action: "list", path }, ctx));
	await assert.rejects(discover(undefined, { action: "list" }, ctx));
	await assert.rejects(discover(env, { action: "search", query: "" }, ctx));
	await assert.rejects(discover(env, { action: "find", glob: "*".repeat(129) }, ctx));
});

it("bounds results, file scans and response size even without a match", async (t) => {
	const { env, file } = await fixture(t);
	for (let i = 0; i < 105; i++) await file(`f${i}.ts`, `needle${"x".repeat(260)}`);
	const open = env.openBinaryReader.bind(env);
	let reads = 0;
	env.openBinaryReader = (...args) => {
		reads++;
		return open(...args);
	};
	assert.match(await discover(env, { action: "search", query: "nonexistent" }, ctx), /Partial/);
	assert.equal(reads, 100);
	const few = await discover(env, { action: "find", query: "f", limit: 2 }, ctx);
	assert.equal(few.split("\n").length, 3);
	assert.match(few, /Partial/);
	const many = await discover(env, { action: "search", query: "needle", limit: 100 }, ctx);
	assert.ok(many.length < 16500);
	assert.match(many, /Partial/);
});

it("runs only the fixed Git metadata query, compares working bytes, suppresses secrets and ignores configured filters", async (t) => {
	const { env, cwd, root, file } = await fixture(t);
	const clean = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env: clean });
	git("init", "-q");
	await file("added.ts", "export function read() { return 'cached' }");
	await file("changed.ts", "staged");
	await file(".env", "PRIVATE INSIDE");
	await file("../outside.ts", "PRIVATE OUTSIDE");
	git("add", "--", ".");
	await file("changed.ts", "edited");
	await file(".gitattributes", "*.ts filter=unsafe diff=unsafe");
	for (const key of ["filter.unsafe.clean", "diff.unsafe.command", "diff.unsafe.textconv", "core.fsmonitor"])
		git("config", key, "touch FILTER_RAN; cat");
	const output = execSync(gitCommand, { cwd, env: clean, encoding: "utf8", timeout: 10000 });
	assert.doesNotMatch(output, /outside|PRIVATE|export function/);
	assert.ok(!existsSync(join(root, "FILTER_RAN")) && !existsSync(join(cwd, "FILTER_RAN")));
	const report = await changesReport(env, { output, exitCode: 0, truncated: false }, ctx);
	assert.match(report, /M changed\.ts/);
	assert.match(report, /A added\.ts/);
	assert.match(report, /\+export function read.*cached/);
	assert.doesNotMatch(report, /outside|PRIVATE|\.env|FILTER_RAN|edited/);
	await assert.rejects(changesReport(env, { output, truncated: true }, ctx));
	await assert.rejects(changesReport(env, { output: "garbage" }, ctx));
});
