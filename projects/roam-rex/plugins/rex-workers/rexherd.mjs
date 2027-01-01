// Private Node client of the Roam server. Rexherd owns profiles, CLI startup,
// the board, worker identity, task sequences, terminal management and mail.
// This receipt maps one durable Roam request to one Rexherd assignment.
import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync,
  renameSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

const ended = t => ["completed", "failed", "cancelled"].includes(t.state);
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const trusted = dir => {
  const stat = lstatSync(dir);
  return stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o022);
};
const contextRequest = "Context: ";

// Only the Roam server supplies this path, from the authorized conversation.
// The basename is a display label, never a lookup key or a fallback directory.
function checkWorkspace(workspace, home) {
  if (!workspace || !isAbsolute(workspace) || workspace === "/" || workspace === home ||
      /[\p{Cc}\p{Bidi_Control}]/u.test(workspace))
    throw Error("Select a specific local working folder, not Home or the filesystem root.");
  let real;
  try {
    real = realpathSync(workspace);
    accessSync(workspace, constants.R_OK | constants.X_OK);
  } catch {
    throw Error("Folder missing or inaccessible. Change this conversation’s working folder on This device: " + workspace);
  }
  if (real !== workspace)
    throw Error("Select the real folder path instead of a link or alias: " + real);
  if (!trusted(workspace))
    throw Error("Choose a directory you own that isn't group/world writable: " + workspace);
  return basename(workspace).slice(0, 80);
}

async function connect(config, emit) {
  const { home, state, binary, socket, hostId, checkout, programs } = config;
  const load = path => import(pathToFileURL(join(checkout, path)).href);
  const { Herd } = await load("native/client.mjs");
  const { RexClient } = await load("src/rex-client.mjs");
  const rex = new RexClient(socket, binary);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  if (!trusted(state) || (lstatSync(state).mode & 0o077)) throw Error("Expected private Rex Workers storage");
  const records = new Map();
  process.once("exit", () => { for (const row of records.values()) stop(row); });
  const file = id => join(state, id + ".json");

  async function checkHost() {
    const status = await rex.call("server.status");
    if (status.host_id !== hostId || !status.plugins?.some(p => p.name === "local.shepherdr"))
      throw Error("Pinned Rex server or Rexherd plugin unavailable");
  }
  function save(row, patch, initial = false) {
    const next = { ...row.task, ...patch };
    if (!initial && JSON.stringify(next) === JSON.stringify(row.task)) return;
    next.updatedAt = Date.now();
    next.revision++;
    const path = file(next.id);
    // Exclusive first write happens before any Rex side effect. Never relaunch
    // an uncertain request, including a crash between spawn and recording the ID.
    writeFileSync(initial ? path : path + ".tmp", JSON.stringify({ task: next, board: row.board, seq: row.seq }),
      { flag: initial ? "wx" : "w", mode: 0o600, flush: true });
    if (!initial) renameSync(path + ".tmp", path);
    row.task = next;
    records.set(next.id, row);
    emit(next);
  }
  function stop(row) {
    clearTimeout(row.timer);
    row.off?.();
    row.off = undefined;
    row.peer = undefined;
  }
  function queue(row, fn) {
    const result = (row.tail ?? Promise.resolve()).then(fn);
    row.tail = result.catch(() => {});
    return result;
  }
  function lost(row, error) {
    stop(row);
    if (ended(row.task) && !row.task.terminalOpen) return;
    console.error("Rex Workers: reconnecting", row.task.id.slice(0, 8), error.message);
    if (!ended(row.task)) save(row, { state: "disconnected", activity: "Rexherd disconnected. Check Rex; do not relaunch." });
    row.delay = Math.min(30000, (row.delay || 500) * 2);
    row.timer = setTimeout(() => refresh(row), row.delay);
  }
  async function attach(row, session = row.task.location.session) {
    const { id } = row.task;
    const identity = digest(["roam", hostId, id]);
    const peer = new Herd(rex, "remote:" + identity);
    peer.machine = { session, programs, path: [dirname(process.execPath)] };
    const role = await peer.connect("remote", identity);
    if (role.version !== 2 || role.parent || (row.board && row.board !== peer.board.block_id))
      throw Error("Rexherd board identity or protocol changed");
    row.board = peer.board.block_id;
    row.peer = peer;
    return peer;
  }
  async function sync(row) {
    const { location } = row.task;
    if (!location || (ended(row.task) && !row.task.terminalOpen)) return;
    if (!row.off) {
      await checkHost();
      const { sessions } = await rex.call("session.list");
      if (!sessions?.some(s => s.session_id === location.session)) return closed(row);
      const { blocks } = await rex.call("session.list_blocks", { session_id: location.session });
      if (!blocks?.some(b => b.block_id === row.board)) return closed(row, "Rexherd board is gone. Check Rex.");
      if (!row.peer) await attach(row);
      const off = rex.events(({ payload }) => {
        if (row.off !== off) return;
        const event = payload?.event;
        const part = event?.payload;
        if (event?.type === "block_closed" || event?.type === "session_closed" ||
          (part?.block_id === row.board && ["mail", "activity"].includes(part.name)) ||
          (part?.block_id === location.block && part.name === "program_status_changed")) refresh(row);
      }, error => queue(row, () => { if (row.off === off) lost(row, error); }), location.session);
      row.off = off;
      row.timer = setTimeout(() => refresh(row), 1000); // cover the CLI subscription gap
    }
    const peer = row.peer;
    const { workers } = await peer.call("list");
    const worker = workers.find(w => w.id === location.block && w.owned);
    const { messages } = await peer.call("inbox");
    const mail = messages.filter(m => m.from === location.block && m.task === row.seq);
    if (!mail.length && worker?.status === "blocked") {
      const { latest } = await peer.call("read", { target: location.block });
      if (latest?.task === row.seq && latest.kind === "question") mail.push(latest);
    }
    const outcome = mail.find(m => ["report", "failed", "closed"].includes(m.kind));
    if (outcome && !ended(row.task)) {
      save(row, { state: outcome.kind === "report" ? "completed" : "failed",
        report: outcome.kind === "report" ? outcome.text : undefined,
        error: outcome.kind === "report" ? undefined : outcome.text,
        question: undefined, activity: undefined, attention: undefined, terminalOpen: !!worker });
    } else if (!worker) return closed(row);
    else if (!ended(row.task)) {
      const question = mail.findLast(m => m.kind === "question");
      const needsTerminal = worker.kind === "permission" || worker.kind === "auth" || (question?.dialog && !question.template);
      if (worker.task !== row.seq || worker.status === "offline") {
        save(row, { state: "disconnected", question: undefined, activity: "Assignment interrupted. Inspect in Rex before retrying." });
      } else if (question && !needsTerminal) {
        const agent = !question.dialog && row.task.requestId.startsWith("tool:") && question.text.startsWith(contextRequest);
        save(row, { state: "blocked", activity: undefined, attention: undefined,
          question: { id: String(question.seq), text: question.text, route: agent ? "agent" : "owner" } });
      } else {
        const attention = needsTerminal || worker.status === "blocked" || worker.status === "error";
        save(row, { state: "working", question: undefined, attention: !!attention,
          activity: attention ? "Check native prompt in Rex" : worker.status === "starting" ?
            "Waiting for Rexherd · check sign-in and trust in Rex" : "Rexherd · " + worker.status });
      }
    }
    // Leave questions queued until Rexherd consumes the matching reply.
    // The durable receipt, not a notification, authorizes acknowledgement.
    if (outcome) await peer.call("ack_result", { seq: outcome.seq });
    row.delay = 0;
    if (!worker) closed(row);
  }
  function closed(row, error = "Rex session closed without a report") {
    stop(row);
    save(row, ended(row.task) ? { terminalOpen: false } :
      { state: "failed", error, terminalOpen: false, activity: undefined, question: undefined, attention: undefined });
  }
  function refresh(row) {
    if (row.pending) return;
    row.pending = true;
    return queue(row, async () => {
      row.pending = false;
      try { await sync(row); } catch (e) { lost(row, e); }
    });
  }
  async function launch(row) {
    const task = row.task;
    try {
      await checkHost();
      checkWorkspace(task.workspace, home);
      const { session_id: session } = await rex.call("session.create", {
        label: "Roam · " + task.project + " · " + task.id.slice(0,8), idempotency_key: "roam:" + task.id,
      });
      const peer = await attach(row, session);
      checkWorkspace(task.workspace, home);
      const worker = await peer.run({ action: "spawn", profile: "general", harness: task.profile,
        placement: "tab", label: task.name, cwd: task.workspace, waitSeconds: 1,
        message: task.brief + "\nUse rexherd ask for decisions. Only prefix factual context questions with 'Context: '. " +
          "Keep permissions in Rex. Return evidence via rexherd report." });
      if (!worker.id || !worker.task) throw Error("Missing Rexherd assignment");
      row.seq = worker.task;
      save(row, { location: { session, block: worker.id }, state: "working", terminalOpen: true });
      // User profiles can require a blocking wait, which consumes first mail.
      const result = worker.result;
      if (result?.task === row.seq && result.from === worker.id) {
        if (result.kind === "report") save(row, { state: "completed", report: result.text });
        if (["failed", "closed"].includes(result.kind)) save(row, { state: "failed", error: result.text });
      }
      refresh(row);
    } catch (e) {
      console.error("Rex Workers: dispatch failed", e.message);
      save(row, { state: "failed", error: "Rexherd launch not confirmed. Inspect Rex before retrying." });
    }
  }
  for (const name of readdirSync(state).filter(n => /^[a-f0-9]{64}\.json$/.test(n))) {
    const row = JSON.parse(readFileSync(join(state, name), "utf8"));
    if (file(row.task.id) !== join(state, name)) throw Error("Invalid Rex Workers receipt");
    records.set(row.task.id, row);
    if (row.task.state === "starting") closed(row, "Launch interrupted. Inspect Rex before retrying.");
    else if (row.task.terminalOpen) refresh(row);
  }

  return async (method, p) => {
    const { scope } = p;
    if (!scope || (scope === "*" && method !== "list")) throw Error("Session required");
    if (method === "list") return { tasks: [...records.values()].map(r => r.task).filter(t => scope === "*" || t.scope === scope) };
    const profiles = ["claude", "codex", "agy"].filter(key => Object.hasOwn(programs, key));
    if (method === "discover") {
      await checkHost();
      const project = checkWorkspace(p.workspace, home);
      return { targets: [{ project, workspace: p.workspace, machine: "rexherd", profiles, capabilities: ["interactive", "ask", "report", "in-place"] }] };
    }
    if (method === "delegate") {
      if (p.machine !== "rexherd" || !profiles.includes(p.profile) || !p.conversation || !p.requestId || !p.brief?.trim())
        throw Error("Unapproved Rexherd assignment");
      const project = checkWorkspace(p.workspace, home);
      accessSync(programs[p.profile], constants.X_OK);
      const id = digest([scope, p.requestId]);
      const prior = records.get(id)?.task;
      if (prior) {
        if (["brief","workspace","profile","conversation","place"].some(key => p[key] !== prior[key]) ||
            (p.name || p.profile) !== prior.name)
          throw Error("Request already used for a different assignment");
        return prior;
      }
      if ([...records.values()].filter(r => !ended(r.task)).length >= 12) throw Error("Too many active assignments");
      if (p.name && (!p.name.trim() || Buffer.byteLength(p.name) > 100 || /[\x00-\x1f\x7f]/.test(p.name)))
        throw Error("Expected a short worker name");
      const row = { task: { ...p, project, name: p.name || p.profile, id, revision: 0, state: "starting", createdAt: Date.now() } };
      save(row, {}, true);
      queue(row, () => launch(row));
      return row.task;
    }
    const row = records.get(p.taskId);
    if (!row || row.task.scope !== scope) throw Error("No such assignment in this chat");
    if (method === "get") return row.task;
    return queue(row, async () => {
      await checkHost();
      await sync(row);
      const task = row.task;
      if (ended(task) || !row.peer) throw Error("No active Rexherd assignment");
      const target = task.location.block;
      if (method === "reply" && task.state === "blocked" && p.questionId === task.question?.id && p.text?.trim()) {
        await row.peer.run({ action: "reply", target, seq: Number(p.questionId), message: p.text });
        save(row, { state: "working", question: undefined });
      } else if (method === "cancel" && ["working", "blocked"].includes(task.state)) {
        await row.peer.run({ action: "close", target, cancel: true });
        save(row, { state: "cancelled", terminalOpen: false, question: undefined, activity: undefined, attention: undefined });
        stop(row);
      } else throw Error("Question changed or worker unavailable; refresh first");
      return row.task;
    });
  };
}

if (import.meta.main && process.send) {
  process.umask(0o077);
  process.on("disconnect", () => process.exit(0));
  process.once("message", ({ config }) => {
    const ready = connect(config, task => process.send({ task }));
    ready.catch(error => { console.error("Rex Workers initialization failed:", error.message); process.exit(1); });
    process.on("message", async ({ id, method, params }) => {
      try { process.send({ id, result: await (await ready)(method, params) }); }
      catch (error) { process.send({ id, error: error.message.slice(0, 320) }); }
    });
  });
}
