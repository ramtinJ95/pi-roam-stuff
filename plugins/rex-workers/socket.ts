// Server only. No fallback path, network transport, command channel or retry of mutations.
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
import { isAbsolute } from "node:path";
import { checkValue, type Context, invalid, isChordError, type Schema, type Static } from "@earendil-works/pi-roam/v1";
import { Task, TaskList } from "./contract.ts";
import { serviceSocket } from "./endpoint.ts";

const MAX_LINE = 16 * 1024 * 1024;
type Method = "discover" | "list" | "get" | "delegate" | "reply" | "cancel" | "subscribe";

export function checked<S extends Schema>(schema: S, value: unknown): Static<S> {
	const problem = checkValue(schema, value);
	if (problem) throw invalid("args", "Rex Workers: invalid service response: " + problem);
	return value as Static<S>;
}

async function* messages(method: Method, params: object, ctx: Context) {
	const path = serviceSocket();
	if (!path || !isAbsolute(path)) throw invalid("args", "Rex Workers requires a local service socket.");
	const id = randomUUID();
	const socket = createConnection({ path, signal: ctx.abortSignal });
	const timer = setTimeout(() => socket.destroy(new Error("Rex Workers timed out")), 30000);
	try {
		socket.write(JSON.stringify({ id, method, params }) + "\n");
		socket.setEncoding("utf8");
		let buffer = "";
		let first = true;
		for await (const chunk of socket) {
			buffer += chunk;
			let end: number;
			while ((end = buffer.indexOf("\n")) >= 0) {
				if (end > MAX_LINE) throw new Error("Rex Workers: line too large");
				const msg = JSON.parse(buffer.slice(0, end));
				buffer = buffer.slice(end + 1);
				if (first) {
					clearTimeout(timer);
					if (msg?.id !== id) throw new Error("Rex Workers: mismatched response");
					if (msg.error) throw invalid("args", "Rex Workers " + msg.error.code + ": " + msg.error.message);
					first = false;
					yield msg.result;
				} else {
					if (msg?.event !== "task") throw new Error("Rex Workers: unknown event");
					yield msg.task;
				}
			}
			if (buffer.length > MAX_LINE) throw new Error("Rex Workers: line too large");
		}
		throw new Error("Rex Workers: service disconnected");
	} catch (error) {
		// In particular, never put the local socket path or malformed JSON on the wire.
		if (isChordError(error, "invalid")) throw error;
		throw invalid("args", "Rex Workers service unavailable or sent an invalid response.");
	} finally {
		clearTimeout(timer);
		socket.destroy();
	}
}

function scoped(tasks: Task[], scope: string) {
	if (scope !== "*" && tasks.some(task => task.scope !== scope)) {
		throw invalid("args", "Rex Workers: wrong session in response.");
	}
	return tasks;
}

export async function call<S extends Schema>(
	scope: string, method: Exclude<Method, "subscribe">, args: object, schema: S, ctx: Context,
): Promise<Static<S>> {
	if (!scope || scope === "*") throw invalid("args", "Rex Workers: a session is required.");
	for await (const result of messages(method, { ...args, scope }, ctx)) {
		const value = checked(schema, result);
		if (method === "list") scoped((value as { tasks: Task[] }).tasks, scope);
		else if (method !== "discover") scoped([value as Task], scope);
		return value;
	}
	throw new Error("Rex Workers: missing response");
}

export async function* changes(scope: string, ctx: Context) {
	let snapshot = true;
	for await (const value of messages("subscribe", { scope }, ctx)) {
		const tasks = snapshot ? checked(TaskList, value).tasks : [checked(Task, value)];
		yield { snapshot, tasks: scoped(tasks, scope) };
		snapshot = false;
	}
}
