import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until, withAbortSignal } from "@earendil-works/pi-roam/v1";
import { drawnInput } from "@earendil-works/pi-roam/v1/harness";
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions";
import {
	ids, owner, person, ROOT_CONVERSATION, TEST_MODEL_PROVIDER, testHarness, testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { Fleet, Notice, rexLink, soleWorker, type Task } from "../contract.ts";
import { noticeId } from "../server.ts";

type EntryRecord = NonNullable<Parameters<typeof Notice.is>[0]>;
const root = fileURLToPath(new URL("../", import.meta.url));
const target = { machine: "local", profile: "demo", name: "Trial", goal: "Inspect", constraints: "No edits",
	acceptance: "Inventory", context: "Sample", artifacts: "Report", verification: "List entries" } as const;
const workspace = "/demo";
const bounded = () => withAbortSignal(AbortSignal.timeout(6000), context);
it("opens only an unambiguous active Studio terminal and never accepts arbitrary URLs", () => {
	const id = "session:" + randomUUID();
	const t = { machine: "studio", state: "working", location: { session: id, block: "b" } } as Task;
	assert.equal(rexLink(t), "rex://session/" + id);
	assert.equal(soleWorker([t, { ...t, state: "completed" }]), t);
	assert.equal(soleWorker([t, { ...t, state: "starting" }]), undefined);
	const reported = { ...t, state: "completed", terminalOpen: true } as const;
	assert.equal(soleWorker([reported]), reported);
	assert.equal(soleWorker([{ ...reported, terminalOpen: false }]), undefined);
	assert.equal(soleWorker([]), undefined);
	assert.equal(rexLink({ ...t, machine: "second" }), undefined);
	assert.equal(rexLink({ ...t, location: { session: id + "?other", block: "b" } }), undefined);
});
const options = {
	plugins: [root, TEST_MODEL_PROVIDER],
	leaveOut: ["radius", "ssh", "backup", "onboarding", "shell-env", "mcp", "ports", "host-bridge"],
};

async function service() {
	const dir = await mkdtemp(join(tmpdir(), "fleet-"));
	const path = join(dir, "s");
	const subscribers = new Map<Socket, string>();
	const tasks = new Map<string, Task>();
	const calls: { method: string; scope: string }[] = [];
	const publish = (task: Task) => {
		tasks.set(task.id, task);
		for (const [socket, scope] of subscribers) {
			if (scope === "*" || scope === task.scope) socket.write(JSON.stringify({ event: "task", task }) + "\n");
		}
	};
	const server = createServer(socket => {
		socket.on("close", () => subscribers.delete(socket));
		socket.on("error", error => {
			// A browser may have dropped the pane just as the mock emits its next update.
			if ((error as NodeJS.ErrnoException).code !== "EPIPE") throw error;
		});
		let input = "";
		socket.setEncoding("utf8").on("data", chunk => {
			input += chunk;
			if (!input.includes("\n")) return;
			const { id, method, params } = JSON.parse(input);
			const { scope } = params;
			calls.push({ method, scope });
			const result = (value: object) => socket.write(JSON.stringify({ id, result: value }) + "\n");
			const rows = [...tasks.values()].filter(t => scope === "*" || t.scope === scope);
			if (method === "subscribe") subscribers.set(socket, scope);
			if (method === "list" || method === "subscribe") result({ tasks: rows });
			else if (method === "discover") result({ targets: [
				...["local", "second"].map(machine => ({ machine, project: "playground", workspace, capabilities: [], profiles: ["demo", "pi", "claude"] })),
				{ machine: "studio", project: "Example", workspace: "/elsewhere", capabilities: [], profiles: ["claude"] },
			] });
			else if (method === "delegate") {
				const task = rows.find(t => t.requestId === params.requestId) ?? {
					scope, requestId: params.requestId, conversation: params.conversation, place: params.place, workspace: params.workspace, machine: params.machine, project: params.project, profile: params.profile, brief: params.brief, id: randomUUID(), state: "working", name: "Trial", revision: 1, createdAt: 1, updatedAt: 1,
				};
				result(task);
				publish(task);
			} else {
				const task = rows.find(row => row.id === params.taskId)!;
				if (method === "reply") {
					if (task.question?.id === params.questionId && params.text === "Continue") {
						const next: Task = { ...task, revision: task.revision + 1, state: "working" };
						delete next.question;
						result(next);
						publish(next);
					} else socket.write(JSON.stringify({ id, error: { code: "stale", message: "Already answered" } }) + "\n");
				} else if (method === "get") {
					// Wrong scope deliberately for UI requests: do not trust a misrouted service answer.
					result(task.requestId.startsWith("ui:") ? { ...task, scope: "somebody-else" } : task);
				} else if (method === "cancel") {
					const next: Task = { ...task, state: "cancelled", revision: task.revision + 1 };
					result(next);
					publish(next);
				} else throw new Error("Unexpected method: " + method);
			}
		});
	});
	await once(server.listen(path), "listening");
	process.env.REX_WORKERS_SOCKET = path;
	return {
		calls, tasks, publish, subscribers,
		async close() {
			delete process.env.REX_WORKERS_SOCKET;
			for (const socket of subscribers.keys()) socket.destroy();
			server.close();
			await rm(dir, { recursive: true, force: true });
		},
	};
}

it("binds tools to the worker, streams only the owner's session and appends demo notices without a model", async t => {
	const mock = await service();
	t.after(() => mock.close());
	const pi = await testServer(options, context);
	try {
		const h = await testHarness(pi, { plugins: [root], settings: "agent thing" }, context);
		try {
			const { session } = h;
			const principal = await owner(pi, context);
			const ns = "tools.rex_workers__tools__";
			async function script(code: string) {
				h.respond([
					fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" }),
					fauxAssistantMessage([fauxText("Done.")]),
				]);
				await h.ask("Run script.", context);
				const result = h.results().at(-1);
				assert.equal(result?.isError, false, result?.text);
				return result.text;
			}
			const launch = "await " + ns + "delegate(" + JSON.stringify(target) + ")";
			assert.match(await script([
				"const {targets} = await " + ns + "discover({});",
				"const task = " + launch + ";",
				"const {tasks} = await " + ns + "list({});",
				"const found = await " + ns + "inspect({taskId: task.id});",
				"return [targets[0].profiles[0], found.id === tasks[0].id];",
			].join("\n")), /demo.*true/s);
			const tool = [...mock.tasks.values()][0]!;
			assert.equal(tool.scope, session);
			assert.match(tool.requestId, /^tool:1:[0-9a-f]{64}$/);
			await assert.rejects(h.host.root(ctx => ctx.get(Fleet, { session: ids.session("*") }), bounded()));
			await assert.rejects(h.host.root(ctx => ctx.get(Fleet, { session: ids.session("other") }), bounded()));
			const notices = () => pi.host.root(async ctx => {
				const ref = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
				const entries = (await ref.entries!({ limit: 100 }, ctx)).items as EntryRecord[];
				return entries.filter(Notice.is);
			}, bounded(), { principal });
			const expectCount = async (count: number) => {
				const deadline = Date.now() + 4000;
				while ((await notices()).length < count && Date.now() < deadline) await delay(20);
				assert.equal((await notices()).length, count, JSON.stringify({ calls: mock.calls, errors: h.errors.map(e => e.kind) }));
			};
			await pi.host.root(async ctx => {
				const ref = await ctx.get(Fleet, { session });
				await until(ref.live, view => view.connected, bounded());
				const requestId = "ui:1:" + randomUUID();
				const args = { ...target, workspace, machine: "second", requestId };
				await assert.rejects(ref.delegate({ ...args, profile: "pi" as never }, ctx));
				await assert.rejects(ref.delegate({ ...args, profile: "claude" }, ctx));
				await assert.rejects(ref.delegate({ ...args, workspace: "other" }, ctx));
				await assert.rejects(ref.delegate({ ...args, machine: "remote" }, ctx));
				await assert.rejects(ref.delegate({ ...args, requestId: tool.requestId }, ctx));
				const studio = { ...args, machine: "studio", workspace: "/elsewhere", profile: "claude" } as const;
				await assert.rejects(ref.delegate(studio, ctx));
				const live = { ...studio, requestId: "ui:live:1:" + randomUUID() };
				await assert.rejects(ref.delegate({ ...live, workspace: "../other" }, ctx));
				await assert.rejects(ref.delegate(live, ctx));
				const ui = await ref.delegate(args, ctx);
				assert.equal((await ref.delegate(args, ctx)).id, ui.id);
				assert.equal(ui.scope, session);
				await assert.rejects(ref.get({ taskId: ui.id }, ctx), /wrong session/);
				await assert.rejects(ref.show({ taskId: ui.id }, ctx), /wrong session/);
				const question = { ...ui, state: "blocked", revision: 2, question: { id: "q", text: "Which?" } } as const;
				mock.publish(question);
				await until(ref.live, view => view.tasks.some(task => task.question?.id === "q"), bounded());
				await expectCount(1);
				assert.deepEqual((await notices())[0]?.data, question);
				await assert.rejects(ref.reply({ taskId: ui.id, questionId: "q", text: "Yes" }, ctx), /stale/);
				const done = { ...ui, state: "completed", revision: 3, report: "Verified" } as const;
				assert.notEqual(noticeId(done), noticeId(question));
				assert.notEqual(noticeId({ ...done, state: "disconnected" }), noticeId(done));
				// Drop the return link. Only the authoritative reconnect snapshot carries the report.
				for (const [socket, scope] of mock.subscribers) if (scope === "*") socket.destroy();
				mock.publish(done);
				await expectCount(2);
				const report = (await notices()).find(entry => entry.data.report === "Verified");
				assert.ok(report);
				assert.equal(report.model, undefined);
				mock.publish({ ...done, revision: 4 });
				assert.equal(mock.calls.filter(c => c.method === "subscribe" && c.scope === "*").length, 2);
				assert.ok(mock.calls.every(c => c.scope === session || c.method === "subscribe" && c.scope === "*"));
			}, context, { principal });
			// No UI or Fleet reference is live. This session's native worker uses the
			// scripted test provider, never an external model.
			const ask = { ...tool, revision: 2, state: "blocked", question: { id: "agent-q", text: "What next?", route: "agent" } } as const;
			mock.publish(ask);
			await expectCount(3);
			assert.deepEqual((await notices()).map(drawnInput).find(Boolean)?.data, ask);
			const reply = { taskId: tool.id, questionId: ask.question.id, text: "Continue" };
			assert.match(await script("return (await " + ns + "reply(" + JSON.stringify(reply) + ")).state"), /working/);
			const update = { ...tool, revision: 4, state: "completed", report: "Tool result" } as const;
			mock.publish(update);
			await expectCount(4);
			const input = (await notices()).map(drawnInput).find(item => (item?.data as Task)?.report === "Tool result");
			assert.deepEqual(input?.author, { kind: "plugin", plugin: "rex-workers", name: "Rex Workers" });
			assert.deepEqual(input?.data, update);
			assert.match(await script("const task = " + launch + "; return (await " + ns + "cancel({taskId: task.id})).state"), /cancelled/);
			await expectCount(5);
			const guest = await person(pi, { name: "Guest", in: [h.workspace], role: "participant" }, context);
			for (const caller of [principal, guest]) {
				await assert.rejects(pi.host.root(ctx => ctx.get(Fleet, { session }), bounded(), { principal: caller }));
			}
			await assert.rejects(h.host.root(ctx => ctx.get(Fleet, { session }), bounded()));
			await expectCount(5);
			assert.deepEqual(h.errors, []);
			assert.deepEqual(pi.errors, []);
		} finally {
			await h.close(context);
		}
	} catch (error) {
		for (const issue of pi.errors) t.diagnostic(String("error" in issue ? issue.error : issue.kind));
		throw error;
	} finally {
		await pi.close(context);
	}
});

it("replays the snapshot after Pi restarts, without duplicate questions or reports", async t => {
	const mock = await service();
	t.after(() => mock.close());
	let pi = await testServer(options, context);
	try {
		const h = await testHarness(pi, { plugins: [root] }, context);
		const { session } = h;
		await h.close(context);
		const principal = await owner(pi, context);
		const start = () => pi.host.root(async ctx =>
			(await ctx.get(Fleet, { session })).delegate({ ...target, workspace, requestId: "ui:1:" + randomUUID() }, ctx),
			bounded(), { principal });
		const a = await start();
		const b = await start();
		const c = await start();
		const entries = () => pi.host.root(async ctx => {
			const ref = await ctx.get(AgentConversation, { session, conversation: ROOT_CONVERSATION });
			const page = await ref.entries!({ limit: 100 }, ctx);
			return (page.items as EntryRecord[]).filter(Notice.is).map(entry => entry.data.id);
		}, bounded(), { principal });
		const received = async (id: string) => {
			const end = Date.now() + 5000;
			while (!(await entries()).includes(id) && Date.now() < end) await delay(20);
			assert.ok((await entries()).includes(id));
		};
		mock.publish({ ...a, revision: 2, state: "blocked", question: { id: "before", text: "Continue?" } });
		mock.publish({ ...b, state: "completed", report: "Before restart" });
		await received(b.id);
		// Insertion order puts this new notice after the two replayed notices.
		mock.tasks.set(c.id, { ...c, state: "completed", report: "While offline" });
		pi = await pi.restart(context);
		await received(c.id);
		assert.deepEqual((await entries()).sort(), [a.id, b.id, c.id].sort());
		assert.deepEqual(pi.errors, []);
	} finally {
		await pi.close(context);
	}
});
