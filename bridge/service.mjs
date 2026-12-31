// Machine-local service. No shell, path, environment or terminal input APIs
// are exposed to Roam. Only a trusted operator can configure launch profiles.
import { randomUUID, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EventEmitter } from "node:events";
import { checkout } from "./checkout.mjs";
import { listen, STREAM, problem } from "./wire.mjs";

const worker = fileURLToPath(new URL("worker.mjs", import.meta.url));
const terminal = new Set(["completed", "failed", "cancelled"]);
const invalid = message => problem("invalid", message);
const conflict = message => problem("conflict", message);
function required(s, label, n = 192) {
  if (typeof s !== "string" || !s.trim() || s.length > n || s.includes("\0"))
    throw invalid("Invalid " + label + " (1–" + n + " characters)");
  return s;
}

function target(task) {
  return { session_id: task.location.session, block_id: task.location.block };
}

export class Service {
  records = new Map();
  changes = new EventEmitter();
  launches = new Map();
  operators = new Map();
  constructor({ dir, rex, machine, projects, profiles }) {
    Object.assign(this, { dir, rex, machine, projects, profiles });
    this.changes.setMaxListeners(0);
    this.path = join(dir, "worker.sock");
    for (const sub of ["records", "tasks"]) mkdirSync(join(dir, sub), { recursive: true, mode: 0o700 });
    for (const name of readdirSync(join(dir, "records"))) {
      if (!name.endsWith(".json")) continue;
      const row = JSON.parse(readFileSync(join(dir, "records", name), "utf8"));
      this.records.set(row.task.id, row);
    }
  }

  // Persist before publishing. The private envelope (including prior answers
  // and capability) is never returned to a controller.
  save(row, patch, internal = {}) {
    const task = { ...row.task, ...patch, revision: row.task.revision + 1, updatedAt: Date.now() };
    task.manual = this.operators.has(task.id) && !terminal.has(task.state) ? true : undefined;
    const next = { ...row, ...internal, task };
    const file = join(this.dir, "records", task.id + ".json");
    writeFileSync(file + ".tmp", JSON.stringify(next), { mode: 0o600, flush: true });
    renameSync(file + ".tmp", file);
    Object.assign(row, next);
    this.records.set(task.id, row);
    this.changes.emit("task", task);
    return task;
  }

  finish(row, state, detail = {}) {
    if (terminal.has(row.task.state)) return row.task;
    return this.save(row, { state, question: undefined, activity: undefined, attention: undefined,
      terminalOpen: state === "completed" && row.task.terminalOpen, ...detail });
  }

  async launch(row) {
    const { task } = row;
    const { cwd, home } = await checkout({
      seed: this.projects()[task.project], id: task.id, dir: this.dir, shared: this.machine === "studio",
    });
    if (row.task.state !== "starting") return;
    // The launcher receives only an identifier, not the brief or a secret
    // in Rex's layout. It must claim its own block from the worker socket.
    const options = { shell: "none", login: false, cwd,
      command: [process.execPath, worker, this.path, task.id],
      exit: { quick_exit_threshold_ms: 0 } };
    const block = { flavor: "com.superlogical.terminal.shell", label: task.name, options };
    const made = await this.rex.call("session.create", {
      label: "lab-" + task.id.slice(0, 8),
      initial_windows: [{ window_label: task.name, layout: { block } }],
    });
    const first = made.initial_windows?.[0];
    const location = { session: made.session_id, block: first?.block_ids?.[0], window: first?.window_id };
    if (!location.session || !location.block) throw Error("Rex did not return a worker block");
    this.save(row, { location }, { cwd, home });
  }

  async delegate(p) {
    const { scope } = p;
    const requestId = required(p.requestId, "requestId");
    const brief = required(p.brief, "brief", 16000);
    const name = required(p.name ?? p.profile, "name", 80);
    if (/[\x00-\x1f\x7f]/.test(name)) throw invalid("Control characters in name");
    const old = [...this.records.values()].find(r => r.task.scope === scope && r.task.requestId === requestId);
    if (old) {
      if (["brief", "machine", "project", "profile", "workspace", "conversation", "place"].some(k => old.task[k] !== p[k]) || old.task.name !== name)
        throw conflict("Request already used for a different assignment");
      return old.task;
    }
    const { machine, project, profile } = p;
    if (machine !== this.machine || typeof project !== "string" || typeof profile !== "string" ||
        !Object.hasOwn(this.projects(), project) || !Object.hasOwn(this.profiles, profile))
      throw invalid("Choose an authorized target from discover");
    if (profile !== "demo") {
      if (required(p.workspace, "workspace", 4096) !== this.projects()[project])
        throw invalid("Assignment workspace no longer matches the registered folder");
      required(p.conversation, "conversation");
      required(p.place, "Roam project");
    }
    if ([...this.records.values()].filter(r => !terminal.has(r.task.state)).length >= 12)
      throw conflict("Trial supports at most 12 active assignments");
    const id = randomUUID();
    const row = { token: randomBytes(32).toString("hex"), task: {
      id, scope, requestId, brief, name, machine, project, profile, createdAt: Date.now(),
      workspace: p.workspace, conversation: p.conversation, place: p.place,
      state: "starting", revision: 0,
    } };
    this.save(row, {});
    const launched = this.launch(row).catch(error => {
      this.finish(row, "failed", { error: error.message.slice(0, 800) });
    }).finally(() => this.launches.delete(id));
    this.launches.set(id, launched);
    // Return the accepted task immediately. Watching starts from a snapshot.
    return row.task;
  }

  answer(row, questionId, text) {
    if (row.task.state !== "blocked" || questionId !== row.task.question?.id)
      throw conflict("Question already answered or no longer current. Refresh the assignment.");
    return this.save(row, { state: "working", question: undefined },
      { answer: { id: questionId, text: required(text, "answer", 16000) } });
  }

  async cancel(row) {
    if (terminal.has(row.task.state)) throw conflict("Assignment already ended");
    await this.launches.get(row.task.id);
    if (terminal.has(row.task.state)) return row.task;
    if (!row.task.location) throw conflict("No confirmed Rex block");
    if (this.operators.has(row.task.id)) throw conflict("Operator has control in Rex");
    this.save(row, { activity: "Cancelling", question: undefined, state: "working", attention: undefined }, { cancelling: true });
    await this.rex.call("block.close", target(row.task));
    return this.finish(row, "cancelled");
  }

  // A local terminal lease dies with its socket. Only the execution host has
  // this endpoint; the remote forward exposes fleet.sock, never operator.sock.
  operator(method, p, channel) {
    const row = this.records.get(p.taskId);
    if (!row?.task.location || row.cancelling) throw conflict("No controllable Rex block");
    const key = required(p.key, "operator key");
    if (method === "take") {
      if (this.operators.has(p.taskId)) throw conflict("Another operator has control");
      if (channel.socket.destroyed) return STREAM;
      this.operators.set(p.taskId, key);
      channel.socket.once("close", () => {
        this.operators.delete(p.taskId);
        if (row.task.manual) this.save(row, {});
      });
      if (!terminal.has(row.task.state)) this.save(row, {});
      channel.result(row.task);
      return STREAM;
    }
    if (key !== this.operators.get(p.taskId)) throw conflict("Operator lease ended");
    if (method === "check") return row.task;
    if (method === "answer") return this.answer(row, required(p.questionId, "questionId"), p.text);
    throw invalid("Unknown operator command");
  }

  // Controllers may subscribe to one scope. Only the local trusted Roam
  // delivery broker uses '*' to resume all of its outstanding deliveries.
  request(method, p, channel) {
    const scope = required(p.scope, "scope", 256);
    const all = scope === "*" && method === "subscribe";
    if (scope === "*" && !all) throw invalid("A single session is required");
    if (method === "discover") return { targets: Object.entries(this.projects()).map(([project, workspace]) => ({
      machine: this.machine, project, workspace, profiles: Object.keys(this.profiles),
      capabilities: ["interactive", "progress", "ask", "report", this.machine === "studio" ? "in-place" : "private-copy"],
    })) };
    if (method === "delegate") return this.delegate(p);
    if (method === "list" || method === "subscribe") {
      const match = task => all || task.scope === scope;
      const tasks = [...this.records.values()].map(row => row.task).filter(match);
      if (method === "list") return { tasks };
      channel.result({ tasks });
      const publish = task => { if (match(task)) channel.send({ event: "task", task }); };
      this.changes.on("task", publish);
      channel.socket.once("close", () => this.changes.off("task", publish));
      return STREAM;
    }
    const row = this.records.get(p.taskId);
    if (!row || row.task.scope !== scope) throw problem("missing", "No such assignment in this session");
    if (method !== "get" && this.operators.has(row.task.id)) throw conflict("Operator has control in Rex");
    switch (method) {
      case "get": return row.task;
      case "reply": return this.answer(row, required(p.questionId, "questionId"), p.text);
      case "cancel": return this.cancel(row);
      default: throw invalid("Unknown method");
    }
  }

  async callback(method, p, channel) {
    const row = this.records.get(p.taskId);
    if (!row) throw problem("missing", "No such worker");
    if (method === "claim") {
      await this.launches.get(p.taskId);
      if (!p.block || row.task.location?.block !== p.block || row.task.state !== "starting" || row.cancelling)
        throw conflict("Worker claim refused");
      const profile = this.profiles[row.task.profile];
      if (!profile) throw conflict("Worker profile disabled");
      if (profile.nativeHome && this.projects()[row.task.project] !== row.cwd) {
        this.finish(row, "failed", { error: "Studio project is no longer available" });
        throw conflict("Studio project is no longer available");
      }
      this.save(row, { state: "working", terminalOpen: true, activity: profile.executable ? "Started · check Rex for sign-in, trust and native prompts" : undefined });
      return { cwd: row.cwd, home: row.home, token: row.token, brief: row.task.brief,
        profile: row.task.profile, ...profile };
    }
    if (!row.token || row.token !== p.token) throw problem("denied", "Invalid worker capability");
    const t = row.task;
    if (row.cancelling) throw conflict("Cancelling assignment");
    if (method === "exit") {
      if (t.state === "completed" && t.terminalOpen) this.save(row, { terminalOpen: false });
      if (!terminal.has(t.state))
        this.finish(row, "failed", { error: String(p.message || "Worker exited without a report").slice(0, 800) });
      return {};
    }
    if (method === "progress") {
      if (t.state !== "working") throw conflict("Not an active assignment");
      const activity = required(p.text, "progress", 2000);
      if (activity !== t.activity) this.save(row, { activity, attention: undefined });
      return {};
    }
    if (method === "report" && t.state === "completed" && t.report === p.text) return {};
    if (terminal.has(t.state)) throw conflict("Assignment ended");
    if (method === "report") {
      if (t.question) throw conflict("Answer the pending question first");
      this.finish(row, "completed", { report: required(p.text, "report", 16000) });
      return {};
    }
    if (method === "answer") {
      this.answer(row, required(p.questionId, "questionId"), p.text);
      return {};
    }
    if (method === "withdraw") {
      const id = required(p.questionId, "questionId");
      if (id === t.question?.id)
        this.save(row, { state: "working", question: undefined, activity: "Question withdrawn in Rex" }, { withdrawn: id });
      return {};
    }
    if (method !== "ask" && method !== "clarify") throw invalid("Unknown callback");
    const id = required(p.questionId, "questionId");
    const text = required(p.text, "question", 16000);
    // Retries of the same open question resume waiting after a service restart.
    if (row.withdrawn === id) throw conflict("Question withdrawn");
    if (row.answer?.id === id) return { text: row.answer.text };
    if (t.question && (t.question.id !== id || t.question.text !== text))
      throw conflict("Another question is pending");
    const route = method === "clarify" && t.requestId.startsWith("tool:") ? "agent" : "owner";
    if (!t.question) this.save(row, { state: "blocked", question: { id, text, route }, activity: undefined, attention: undefined });
    if (channel.socket.destroyed) return STREAM;
    const receive = task => {
      if (task.id !== t.id || task.question?.id === id) return;
      this.changes.off("task", receive);
      if (row.answer?.id === id) channel.result({ text: row.answer.text });
      channel.socket.end();
    };
    this.changes.on("task", receive);
    channel.socket.once("close", () => this.changes.off("task", receive));
    return STREAM;
  }

  // OSC is a liveness hint, never a structured question or a report.
  event({ event }) {
    if (!event || !["block_closed", "block_event"].includes(event.type)) return;
    const row = [...this.records.values()].find(r => (!terminal.has(r.task.state) || r.task.terminalOpen) &&
      r.task.location?.block === event.payload.block_id);
    if (!row) return;
    if (event.type === "block_closed") return this.closed(row);
    if (event.payload.name !== "program_status_changed" || row.task.state !== "working" || row.cancelling) return;
    const status = event.payload.payload?.record;
    if (!status || status.id) return;
    const activity = {
      blocked: "Native prompt · answer in Rex",
      idle: "Idle · no report yet", done: "Turn ended · awaiting report", error: "Inspect worker in Rex",
    }[status.state];
    const attention = status.state === "blocked" || status.state === "error" || undefined;
    if (row.task.activity !== activity || row.task.attention !== attention)
      this.save(row, { activity, attention });
  }

  closed(row) {
    if (row.task.state === "completed" && row.task.terminalOpen) return this.save(row, { terminalOpen: false });
    this.finish(row, row.cancelling ? "cancelled" : "failed",
      row.cancelling ? {} : { error: "Rex worker closed without a report" });
  }

  async reconcile() {
    // A successful inventory, not a socket error, proves a block is gone.
    const { sessions = [] } = await this.rex.call("session.list");
    for (const row of this.records.values()) {
      if (this.launches.has(row.task.id)) continue;
      const reported = row.task.state === "completed" && !!row.task.conversation;
      if (terminal.has(row.task.state) && (!reported || row.task.terminalOpen === false)) continue;
      if (row.task.manual) this.save(row, {});
      const loc = row.task.location;
      if (!loc || !sessions.some(s => s.session_id === loc.session)) { this.closed(row); continue; }
      const { blocks = [] } = await this.rex.call("session.list_blocks", { session_id: loc.session });
      if (!blocks.some(b => b.block_id === loc.block)) this.closed(row);
      else if (reported && row.task.terminalOpen === undefined) this.save(row, { terminalOpen: true });
      else if (row.cancelling) await this.cancel(row);
    }
  }

  async start() {
    await this.reconcile();
    const closeWorker = await listen(this.path, this.callback.bind(this));
    const closeOperator = await listen(join(this.dir, "operator.sock"), this.operator.bind(this));
    const closeController = await listen(join(this.dir, "fleet.sock"), this.request.bind(this));
    const events = this.rex.events(frame => this.event(frame), error => {
      console.error("Rex event connection failed:", error.message);
      process.exit(1); // supervised: reconnect after a fresh inventory, never respawn a task
    });
    return () => { events(); closeController(); closeWorker(); closeOperator(); };
  }
}
