import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { renameSync } from "node:fs";
import { dirname } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { Machine, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { OneThing } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids, owner, person, ROOT_CONVERSATION, TEST_MODEL_PROVIDER, testHarness, testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { Fleet, Notice, rexLink, soleWorker, type Task } from "../contract.ts";
import { noticeId } from "../server.ts";

type EntryRecord = NonNullable<Parameters<typeof Notice.is>[0]>;
const root = fileURLToPath(new URL("../", import.meta.url));
const bounded = () => withAbortSignal(AbortSignal.timeout(7000), context);

it("opens only an unambiguous active Rexherd terminal and never accepts arbitrary URLs", () => {
	const id = "session:" + randomUUID();
	const t = { machine: "rexherd", state: "working", location: { session: id, block: "b" } } as Task;
	assert.equal(rexLink(t), "rex://session/" + id);
	assert.equal(soleWorker([t, { ...t, state: "completed" }]), t);
	assert.equal(soleWorker([t, { ...t, state: "starting" }]), undefined);
	const reported = { ...t, state: "completed", terminalOpen: true } as const;
	assert.equal(soleWorker([reported]), reported);
	assert.equal(soleWorker([{ ...reported, terminalOpen: false }]), undefined);
	assert.equal(soleWorker([]), undefined);
	assert.equal(rexLink({ ...t, machine: "elsewhere" }), undefined);
	assert.equal(rexLink({ ...t, location: { session: id + "?other", block: "b" } }), undefined);
});
const options = {
	plugins: [root, TEST_MODEL_PROVIDER],
	leaveOut: ["radius", "ssh", "backup", "onboarding", "shell-env", "mcp", "ports", "host-bridge"],
};

it("dispatches through Rexherd only from the owner's actual folder and recovers pending questions without replaying reports", async t => {
	const folder = process.env.REX_TEST_WORKSPACE;
	assert.ok(folder, "Run ./manage check rex-workers");
	let pi = await testServer(options, context);
	try {
		const machine = await pi.host.root(async ctx => {
			const one = await ctx.get(OneThing, { kind: ThisDevice.name });
			return until(one.thing, id => id !== "", ctx);
		}, bounded());
		assert.ok(machine);
		const principal = await owner(pi, context);
		const h = await testHarness(pi, { plugins: [root], location: { machine: ids.thing(machine, Machine), folder: ids.folder(folder) }, settings: "agent thing" }, context);
		const { session } = h;
		const notices = () => pi.host.root(async ctx => {
			const ref = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
			const page = await ref.entries!({ limit: 100 }, ctx);
			return (page.items as EntryRecord[]).filter(Notice.is);
		}, bounded(), { principal });
		const waitFor = async (count: number) => {
			const deadline = Date.now() + 5000;
			while ((await notices()).length < count && Date.now() < deadline) await delay(30);
			assert.equal((await notices()).length, count, JSON.stringify((await notices()).map(n => [n.data.id, n.data.state])));
		};
		try {
			await assert.rejects(h.host.root(ctx => ctx.get(Fleet, { session: ids.session("*") }), bounded()));
			await assert.rejects(h.host.root(ctx => ctx.get(Fleet, { session: ids.session("other") }), bounded()));
			await pi.host.root(async ctx => {
				const ref = await ctx.get(Fleet, { session });
				await until(ref.live, view => view.connected, ctx);
				const targets = await ref.discover({ conversation: ROOT_CONVERSATION }, ctx);
				assert.deepEqual(targets.targets.map(t => t.workspace), [folder]);
				const args = {
					machine: "rexherd", profile: "claude", workspace: folder, goal: "Example", constraints: "No edits",
					acceptance: "One answer", context: "Test", artifacts: "Report", verification: "Check answer",
					requestId: "ui:live:1:" + randomUUID(),
				} as const;
				await assert.rejects(ref.delegate({ ...args, workspace: dirname(folder) }, ctx), /folder changed/);
				renameSync(folder, folder + ".moved");
				try {
					await assert.rejects(ref.discover({ conversation: ROOT_CONVERSATION }, ctx), /missing|existing working folder/);
					await assert.rejects(ref.delegate(args, ctx), /missing|existing working folder/);
				} finally { renameSync(folder + ".moved", folder); }
				await assert.rejects(ref.delegate({ ...args, machine: "remote" }, ctx));
				await assert.rejects(ref.delegate({ ...args, profile: "pi" as never }, ctx));
				await assert.rejects(ref.delegate({ ...args, requestId: "ui:1:" + randomUUID() }, ctx));
				await assert.rejects(ref.delegate({ ...args, requestId: "tool:1:" + "a".repeat(64) }, ctx));
				h.respond([fauxAssistantMessage([fauxToolCall("codemode", {
					code: "return await tools.rex_workers__tools__discover({})",
				})], { stopReason: "toolUse" }), fauxAssistantMessage([fauxText("Checked.")])]);
				await h.ask("Check this folder.", ctx);
				assert.ok(JSON.stringify(h.results().at(-1)).includes(folder), "Main agent must discover the exact folder");
				// The Ask plugin isn't installed here. Missing consent must never launch.
				const code = "return await tools.rex_workers__tools__delegate(" + JSON.stringify({
					machine: args.machine, profile: args.profile, goal: args.goal, constraints: args.constraints,
					acceptance: args.acceptance, context: args.context, artifacts: args.artifacts, verification: args.verification,
				}) + ")";
				h.respond([fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Stopped.")])]);
				await h.ask("Run script.", ctx);
				assert.equal(h.results().at(-1)?.isError, true);
				assert.equal((await ref.list({}, ctx)).tasks.length, 0);
				const { id: taskId } = await ref.delegate(args, ctx);
				assert.equal((await ref.delegate(args, ctx)).id, taskId);
				await until(ref.live, view => view.tasks.some(task => task.state === "blocked"), ctx);
				const q = await ref.get({ taskId }, ctx);
				assert.equal(q.scope, session);
				assert.equal(q.question?.route, "owner");
				await waitFor(1);
				await assert.rejects(ref.reply({ taskId, questionId: "stale", text: "No" }, ctx));
				await ref.reply({ taskId, questionId: q.question!.id, text: "Yes" }, ctx);
				await until(ref.live, view => view.tasks.some(task => task.state === "completed"), ctx);
				await waitFor(2);
				const [question, report] = (await notices()).sort((a, b) => a.data.revision - b.data.revision);
				assert.equal(question?.data.question?.text, "Proceed?");
				assert.equal(report?.data.report, "Verified: Yes");
				assert.equal(report?.model, undefined);
				assert.notEqual(noticeId(question!.data), noticeId(report!.data));
				const second = await ref.delegate({ ...args, requestId: "ui:live:1:" + randomUUID() }, ctx);
				assert.notEqual(second.id, taskId);
				await until(ref.live, view => view.tasks.some(task => task.id === second.id && task.state === "blocked"), ctx);
				await waitFor(3);
			}, bounded(), { principal });
			assert.deepEqual(h.errors, []);
		} finally { await h.close(context); }
		pi = await pi.restart(context);
		await pi.host.root(async ctx => {
			const ref = await ctx.get(Fleet, { session });
			const view = await until(ref.live, view => view.connected && view.tasks.some(task => task.question), ctx);
			const pending = view.tasks.find(task => task.question)!;
			await ref.reply({ taskId: pending.id, questionId: pending.question!.id, text: "After restart" }, ctx);
		}, bounded(), { principal });
		await waitFor(4);
		assert.deepEqual((await notices()).flatMap(e => e.data.report ?? []).sort(), ["Verified: After restart", "Verified: Yes"]);
		const guest = await person(pi, { name: "Guest", in: [h.workspace], role: "participant" }, context);
		for (const caller of [principal, guest])
			await assert.rejects(pi.host.root(ctx => ctx.get(Fleet, { session }), bounded(), { principal: caller }));
		assert.deepEqual(pi.errors, []);
	} catch (error) {
		for (const issue of pi.errors) t.diagnostic(String("error" in issue ? issue.error : issue.kind));
		throw error;
	} finally { await pi.close(context); }
});
