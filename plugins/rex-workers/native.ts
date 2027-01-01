// The only desktop transport is private IPC to a client owned by this server
// facet. Stopping Roam closes the client, not the Rex session or its workers.
import { fork, type ChildProcess } from "node:child_process";
import { EventEmitter, on } from "node:events";
import { randomUUID } from "node:crypto";
import { checkValue, type Context, invalid, type Schema, type Static } from "@earendil-works/pi-roam/v1";
import { Task, TaskList } from "./contract.ts";
import { desktop } from "./endpoint.ts";

type Method = "discover" | "list" | "get" | "delegate" | "reply" | "cancel";
export type Desktop = {
	node: string; entry: string; checkout: string; home: string; state: string;
	socket: string; binary: string; hostId: string; programs: Record<string, string>;
};

type Frame = { id?: string; result?: unknown; error?: string; task?: { scope: string } };
type Connection = { process: ChildProcess; events: EventEmitter };
let client: Connection | undefined;

// Only the server-wide return subscription starts a client. A lost connection
// interrupts pending requests; never retry a launch, cancellation or answer here.
function start(config: Desktop, ctx: Context) {
	const proc = fork(config.entry, [], {
		execPath: config.node, execArgv: [], cwd: config.home,
		env: { HOME: config.home, PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", LANG: "en_US.UTF-8" },
		stdio: ["ignore", "ignore", "inherit", "ipc"],
	});
	const events = new EventEmitter();
	events.setMaxListeners(0);
	const close = () => { if (proc.connected) proc.disconnect(); };
	ctx.abortSignal?.addEventListener("abort", close, { once: true });
	const gone = () => {
		ctx.abortSignal?.removeEventListener("abort", close);
		if (client?.process === proc) client = undefined;
		events.emit("gone");
	};
	proc.on("error", gone);
	proc.once("disconnect", gone);
	proc.on("message", (frame: Frame) => {
		if (frame.id) events.emit(frame.id, frame);
		else if (frame.task) {
			events.emit("*", frame.task);
			events.emit(frame.task.scope, frame.task);
		}
	});
	client = { process: proc, events };
	proc.send({ config });
	return client;
}

function request(c: Connection, method: Method, params: object, ctx: Context) {
	const id = randomUUID();
	return new Promise<unknown>((resolve, reject) => {
		const stop = () => {
			clearTimeout(timer);
			ctx.abortSignal?.removeEventListener("abort", fail);
			c.events.off(id, reply).off("gone", fail);
		};
		const fail = () => { stop(); reject(invalid("args", "Rexherd disconnected or timed out. Check Rex before retrying.")); };
		const reply = (frame: Frame) => {
			stop();
			if (frame.error) reject(invalid("args", "Rexherd: " + frame.error));
			else resolve(frame.result);
		};
		const timer = setTimeout(fail, 30000);
		if (ctx.abortSignal?.aborted || !c.process.connected) return fail();
		ctx.abortSignal?.addEventListener("abort", fail, { once: true });
		c.events.once(id, reply).once("gone", fail);
		c.process.send({ id, method, params }, error => { if (error) fail(); });
	});
}

function checked<S extends Schema>(schema: S, value: unknown): Static<S> {
	const problem = checkValue(schema, value);
	if (problem) throw invalid("args", "Rex Workers: invalid Rexherd response: " + problem);
	return value as Static<S>;
}

function scoped(tasks: Task[], scope: string) {
	if (scope !== "*" && tasks.some(task => task.scope !== scope)) {
		throw invalid("args", "Rex Workers: wrong session in response.");
	}
	return tasks;
}

export async function call<S extends Schema>(
	scope: string, method: Method, args: object, schema: S, ctx: Context,
): Promise<Static<S>> {
	if (!scope || scope === "*") throw invalid("args", "Rex Workers: a session is required.");
	if (!client) throw invalid("args", "Rexherd client unavailable. Reopen Rex Workers.");
	const value = checked(schema, await request(client, method, { ...args, scope }, ctx));
	if (method === "list") scoped((value as { tasks: Task[] }).tasks, scope);
	else if (method !== "discover") scoped([value as Task], scope);
	return value;
}

export async function* changes(scope: string, ctx: Context) {
	if (!desktop) throw invalid("args", "Stage Rex Workers for this Mac before installing it.");
	const c = client ?? (scope === "*" ? start(desktop, ctx) : undefined);
	if (!c) throw invalid("args", "Rexherd client is starting.");
	const updates = on(c.events, scope, { signal: ctx.abortSignal, close: ["gone"] });
	try {
		const snapshot = checked(TaskList, await request(c, "list", { scope }, ctx));
		yield { snapshot: true, tasks: scoped(snapshot.tasks, scope) };
		for await (const [task] of updates)
			yield { snapshot: false, tasks: scoped([checked(Task, task)], scope) };
		throw new Error("Rexherd client stopped");
	} finally {
		await updates.return?.();
	}
}
