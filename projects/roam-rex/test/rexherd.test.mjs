// Real private Rex and native board, scripted interactive process, no provider.
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, mkdirSync, readFileSync, realpathSync, rmdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { nativeServer, until } from "../../../../rex-stuff/test/native-server.mjs";
const root = dirname(import.meta.dirname);

const binary = process.env.TEST_REX_BINARY;
test("Roam → Rexherd: one tab, durable scoped reconnect, question, report, close and cancel", {
  skip: !binary && "Use ./manage check", timeout: 90000,
}, async t => {
  process.env.PATH = dirname(binary) + ":" + dirname(process.execPath) + ":/usr/bin:/bin";
  const { dir, server, rex } = await nativeServer(t);
  const home = realpathSync(dir);
  const workspace = join(home, "code/team (local)/scratch/whiteboard/My App");
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  symlinkSync(home, join(dirname(workspace), "escape"));
  const checkout = join(root, "../../../rex-stuff");
  const claude = join(home, "fixture.mjs");
  writeFileSync(claude, [
    "#!/usr/bin/env node",
    "import { Herd } from " + JSON.stringify(pathToFileURL(join(checkout, "native/client.mjs")).href) + ";",
    'import { appendFileSync } from "node:fs";',
    'if (!process.stdin.isTTY) throw Error("No interactive terminal");',
    'appendFileSync("started", "1");',
    'const peer = new Herd();',
    'await peer.connect("claude-code", crypto.randomUUID());',
    'peer.listen(async messages => {',
    '  for (const m of messages) {',
    '    if (m.kind === "task" && m.text.includes("Example")) await peer.run({action:"ask", message:"Proceed?"});',
    '    if (m.kind === "reply") await peer.run({action:"report", message:"Verified: " + m.text});',
    '  }',
    '}, e => { throw e; });',
  ].join("\n"), { mode: 0o700 });
  const config = { checkout, home, state: join(home, "receipts"), binary, socket: server,
    hostId: (await rex.call("server.status")).host_id, programs: { claude } };
  const entry = join(root, "plugins/rex-workers/rexherd.mjs");
  const scope = "one";
  let proc, call;
  const events = [];
  function start(override) {
    proc = fork(entry, [], { env: { HOME: home, PATH: process.env.PATH }, cwd: home, execArgv: [] });
    const pending = new Map();
    proc.on("message", ({ task, id, result, error }) => {
      if (task) events.push(task);
      else if (error) pending.get(id).reject(Error(error));
      else pending.get(id).resolve(result);
      pending.delete(id);
    });
    proc.send({ config: { ...config, ...override } });
    call = (method, p) => {
      const id = crypto.randomUUID();
      const request = Promise.withResolvers();
      pending.set(id, request);
      proc.send({ method, id, params: { scope, ...p } });
      return request.promise;
    };
  }
  async function stop() {
    const exited = once(proc, "exit");
    proc.disconnect();
    assert.equal((await exited)[0], 0);
  }
  try {
    start({ hostId: "wrong" });
    await assert.rejects(call("discover", { workspace }), /Pinned/);
    await stop();
    start();
    const { targets } = await call("discover", { workspace });
    assert.deepEqual(targets.map(t => [t.workspace, t.project]), [[workspace, "My App"]]);
    const args = { requestId: "ui:live:1:" + crypto.randomUUID(), conversation: "1", place: "place",
      brief: "Example", profile: "claude", machine: "rexherd", workspace };
    const stale = join(home, "old folder");
    mkdirSync(stale);
    assert.equal((await call("discover", { workspace: stale })).targets[0].workspace, stale);
    rmdirSync(stale);
    const shared = join(home, "shared");
    mkdirSync(shared);
    chmodSync(shared, 0o770);
    for (const [invalid, why] of [
      [home, /Home/], ["/", /root/], ["relative", /local/], [stale, /missing/],
      [join(dirname(workspace), "escape"), /real folder/], [shared, /writable/],
      [claude, /directory/],
    ]) {
      await assert.rejects(call("discover", { workspace: invalid }), why);
      await assert.rejects(call("delegate", { ...args, workspace: invalid }), why);
    }
    assert.deepEqual((await call("list")).tasks, []);
    await assert.rejects(call("delegate", { ...args, profile: "pi" }), /Unapproved/);
    const [a,b] = await Promise.all([call("delegate", args), call("delegate", args)]);
    assert.equal(a.id, b.id);
    const taskId = a.id;
    assert.deepEqual((await call("list", { scope: "two" })).tasks, []);
    await assert.rejects(call("get", { scope: "two", taskId }), /No such/);
    const wait = (id, state) => until(() => events.find(e => e.id === id && e.state === state), state);
    const q = await wait(taskId, "blocked");
    assert.equal(q.question.text, "Proceed?");
    await stop();
    start();
    assert.equal((await call("delegate", args)).id, taskId);
    assert.equal(readFileSync(join(workspace, "started"), "utf8"), "1");
    await assert.rejects(call("reply", { taskId, questionId: "old", text: "go" }), /changed/);
    await call("reply", { taskId, questionId: q.question.id, text: "yes" });
    const done = await wait(taskId, "completed");
    assert.equal(done.report, "Verified: yes");
    assert.equal(done.terminalOpen, true);
    await rex.call("block.close", { session_id: done.location.session, block_id: done.location.block });
    await until(() => events.some(e => e.id === taskId && e.terminalOpen === false), "terminal close");
    const another = await call("delegate", { ...args, requestId: "ui:live:1:" + crypto.randomUUID() });
    await wait(another.id, "blocked");
    assert.equal((await call("cancel", { taskId: another.id })).state, "cancelled");
    assert.equal(events.filter(e => e.id === taskId && e.report && e.terminalOpen).length, 1);
    await stop();
    // Load the same client through the real Roam server facet, with a different
    // private receipt store. Only this temporary copy can launch the test binary.
    const plugin = join(home, "rex-workers");
    cpSync(dirname(entry), plugin, { recursive: true, filter: path => path !== join(dirname(entry), "node_modules") });
    symlinkSync(join(dirname(process.execPath), "../../pi-roam/node_modules"), join(home, "node_modules"), "dir");
    writeFileSync(join(plugin, "endpoint.ts"), "export const desktop = " + JSON.stringify({
      ...config, node: process.execPath, entry: join(plugin, "rexherd.mjs"), state: join(home, "roam-receipts"),
    }) + ";\n");
    const suite = spawn(process.execPath, ["--import", "@earendil-works/pi-roam/v1/testing/register",
      "--test", "--test-timeout=45000", "test/fleet.test.ts"], {
      cwd: plugin, stdio: "inherit", timeout: 60000,
      env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, REX_TEST_WORKSPACE: workspace },
    });
    assert.equal((await once(suite, "exit"))[0], 0);
  } catch (e) {
    t.diagnostic(JSON.stringify(events.slice(-3)));
    throw e;
  } finally { if (proc?.connected) proc.disconnect(); }
});
