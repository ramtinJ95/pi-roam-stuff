// Fan in a snapshot + live changes from each trusted per-machine service.
// The gateway never persists transcripts, authorizes new machines or replays
// mutations after a disconnect. A machine owns its tasks and idempotency keys.
import { createConnection } from "node:net";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { lines, listen, rpc, problem, STREAM } from "./wire.mjs";

export class Gateway {
  changes = new EventEmitter();
  nodes = new Map();
  routes = new Map();

  reserve(scope, requestId, machine) {
    if (typeof requestId !== "string" || !requestId.trim() || requestId.length > 192)
      throw problem("invalid", "A request ID is required");
    const key = JSON.stringify([scope, requestId]);
    const existing = this.routes.get(key);
    if (existing && existing !== machine) throw problem("conflict", "This request belongs to a different machine");
    this.routes.set(key, machine);
  }

  constructor(paths) {
    this.changes.setMaxListeners(0);
    for (const [machine, path] of Object.entries(paths))
      this.nodes.set(machine, { machine, path, tasks: new Map(), connected: false });
  }

  update(node, task) {
    if (task.machine !== node.machine) throw Error("Unexpected machine identity");
    this.reserve(task.scope, task.requestId, node.machine);
    const previous = node.tasks.get(task.id);
    if (previous && previous.revision >= task.revision && previous.state === task.state) return;
    if (previous && previous.revision > task.revision) return;
    node.tasks.set(task.id, task);
    this.changes.emit("task", task);
  }

  connect(node) {
    const s = node.stream = createConnection(node.path);
    const id = randomUUID();
    s.setTimeout(8000, () => s.destroy());
    s.on("error", err => { node.issue = err.message; });
    s.once("connect", () => s.write(JSON.stringify({ id, method: "subscribe", params: { scope: "*" } }) + "\n"));
    lines(s, frame => {
      if (!node.connected) {
        if (frame.id !== id || !Array.isArray(frame.result?.tasks)) throw Error("Invalid fleet snapshot");
        s.setTimeout(0);
        for (const task of frame.result.tasks) this.update(node, task);
        node.connected = true;
        node.issue = undefined;
        node.backoff = 100;
      } else {
        if (frame.event !== "task") throw Error("Invalid fleet event");
        this.update(node, frame.task);
      }
    });
    s.on("close", () => {
      node.connected = false;
      if (this.stopping) return;
      for (const t of node.tasks.values()) {
        if (["working","blocked","starting"].includes(t.state))
          this.update(node, { ...t, state: "disconnected", activity: "Waiting for machine" });
      }
      node.backoff = Math.min(5000, (node.backoff || 50) * 2);
      node.timer = setTimeout(() => this.connect(node), node.backoff);
    });
  }

  async handle(method, p, channel) {
    const { scope } = p;
    if (typeof scope !== "string" || !scope || (scope === "*" && method !== "subscribe"))
      throw problem("invalid", "Session scope required");
    const nodes = [...this.nodes.values()];
    if (method === "discover") {
      const connected = nodes.filter(n => n.connected);
      if (!connected.length) throw problem("offline", "No connected service");
      const results = await Promise.all(connected.map(async n => {
        const result = await rpc(n.path, method, p);
        if (!Array.isArray(result.targets) || result.targets.some(t => t.machine !== n.machine))
          throw problem("invalid", "Unexpected station identity at " + n.machine);
        return result;
      }));
      return { targets: results.flatMap(r => r.targets) };
    }
    const match = task => task.scope === scope || scope === "*";
    const tasks = nodes.flatMap(n => [...n.tasks.values()].filter(match));
    if (method === "list") return { tasks };
    if (method === "subscribe") {
      channel.result({ tasks });
      const publish = task => { if (match(task)) channel.send({ event: "task", task }); };
      this.changes.on("task", publish);
      channel.socket.once("close", () => this.changes.off("task", publish));
      return STREAM;
    }
    const known = method === "delegate" ? undefined : tasks.find(t => t.id === p.taskId);
    if (method === "get" && known) return known;
    if (!known && method !== "delegate") throw problem("missing", "Unknown assignment in this session");
    const n = this.nodes.get(known?.machine || p.machine);
    if (!n?.connected) throw problem("offline", "Target not connected");
    // Pin before the first await: two simultaneous deliveries must not race
    // to launch on different machines. A lost acknowledgement isn't a denial.
    if (method === "delegate") this.reserve(scope, p.requestId, n.machine);
    const result = await rpc(n.path, method, p);
    if (result.scope !== scope || result.machine !== n.machine) throw problem("invalid", "Misrouted assignment");
    this.update(n, result);
    return result;
  }

  async start(path) {
    const close = await listen(path, this.handle.bind(this));
    for (const n of this.nodes.values()) this.connect(n);
    return () => {
      this.stopping = true;
      for (const n of this.nodes.values()) {
        clearTimeout(n.timer);
        n.stream.destroy();
      }
      close();
    };
  }
}
