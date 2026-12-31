import {
	arr, bool, int, method, obj, oneOf, opt, Server, Session, SessionId, type Static, str,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { fleet } from "./plugin.ts";

const key = str({ min: 1, max: 256 });
const label = str({ min: 1, max: 80 });
const destination = { machine: label, project: label, profile: label };
export const fields = {
	goal: "Goal", constraints: "Constraints and permitted paths", acceptance: "Acceptance criteria",
	context: "Relevant context and references", artifacts: "Expected artifacts", verification: "Checks and evidence to return",
};
const paragraph = str({ min: 1, max: 2400 });
const assignment = {
	machine: label, profile: oneOf("claude", "codex", "agy", "demo"), name: opt(label),
	goal: paragraph, constraints: paragraph, acceptance: paragraph,
	context: paragraph, artifacts: paragraph, verification: paragraph,
};
export const Delegate = obj(assignment);
export type Delegate = Static<typeof Delegate>;
export function formatBrief(args: Delegate) {
	return (Object.keys(fields) as (keyof typeof fields)[]).map(k => fields[k] + ": " + args[k].trim()).join("\n");
}
export const launchers = new Map([
	["demo", "File inspection · scripted"], ["claude", "Claude Code"],
	["codex", "Codex CLI"], ["agy", "Antigravity"],
]);
export const isLive = (profile: string) => profile !== "demo";
export const TargetList = obj({ targets: arr(obj({
	machine: key, project: key, workspace: str(), profiles: arr(key), capabilities: arr(key),
})) });
export const Origin = obj({ place: key, folder: str(), local: bool() });
export const ById = obj({ taskId: key });
export const Reply = obj({ taskId: key, questionId: key, text: str({ min: 1, max: 16000 }) });

export const Task = obj({
	id: key, scope: SessionId, requestId: str({ min: 1, max: 192 }),
	...destination, name: str(), brief: str(),
	workspace: opt(str()), conversation: opt(ConversationKey), place: opt(key), attention: opt(bool()), terminalOpen: opt(bool()),
	state: oneOf("starting", "working", "blocked", "completed", "failed", "cancelled", "disconnected"),
	createdAt: int(), updatedAt: int(), revision: int(),
	location: opt(obj({ session: str(), block: str(), window: opt(str()) })),
	question: opt(obj({ id: key, text: str(), route: opt(oneOf("owner", "agent")) })),
	report: opt(str()), error: opt(str()), activity: opt(str()), manual: opt(bool()),
});
export type Task = Static<typeof Task>;
export const TaskList = obj({ tasks: arr(Task) });
export function rexLink(task: Task) {
	if (task.terminalOpen === false || (task.state === "completed" && !task.terminalOpen)) return;
	const id = task.location?.session;
	if (task.machine !== "studio" || !id || !/^session:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) return;
	return "rex://session/" + id;
}

export function soleWorker(tasks: readonly Task[]) {
	const active = tasks.filter(t => t.state === "working" || t.state === "blocked" || t.state === "starting");
	const choices = active.length ? active : tasks.filter(t => t.state === "completed" && t.terminalOpen);
	return choices.length === 1 && rexLink(choices[0]!) ? choices[0] : undefined;
}

export const Notice = fleet.entry<Task>("notice");

// Bound to a session by the owner page's route or the worker runtime, and checked by admission.
export const Fleet = fleet.remote("fleet", {
	version: 2,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { live: obj({ connected: bool(), tasks: arr(Task), issue: opt(str()) }) },
	methods: {
		discover: method(obj({ conversation: ConversationKey }), TargetList),
		list: method(obj({}), TaskList),
		get: method(ById, Task),
		show: method(ById, obj({})),
		delegate: method(obj({ ...assignment, workspace: str(), requestId: str({ min: 1, max: 192 }) }), Task),
		reply: method(Reply, Task),
		cancel: method(ById, Task),
	},
});

// Unlike SessionControl.send, a manual dispatch notice must never start a Roam run.
export const Inbox = fleet.remote("inbox", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: {
		origin: method(obj({ conversation: ConversationKey }), Origin),
		deliver: method(obj({ task: Task, requestId: key, conversation: ConversationKey })),
	},
});
