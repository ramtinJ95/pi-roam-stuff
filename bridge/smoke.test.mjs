// Actual Rex, worker and forward, no GUI or external provider.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cpSync, mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { exec, root } from "./runtime.mjs";
import { hold, rpc } from "./wire.mjs";

const binary = process.env.TRIAL_REX_BINARY;
test("studio: installed CLI in Rex writes to a new direct project, no keys or demo workers", {
  skip: !binary && "Use ./lab check with private Rex servers", timeout: 60000,
}, async () => {
  const temp = mkdtempSync("/private/tmp/studio-");
  const cwd = join(temp, "project");
  const data = join(cwd, ".lab");
  const projects = join(temp, "personal/roam-projects");
  const run = (...args) => exec(process.execPath, ["lab.mjs", ...args], { cwd, timeout: 30000,
    env: { LAB_REX_BIN: binary, HOME: temp, TMPDIR: temp, PATH: "/usr/bin:/bin", OPENAI_API_KEY: "fixture" } });
  const call = (method, p) => rpc(join(data, "roam.sock"), method, { scope: "trial-one", ...p });
  try {
    for (const dir of [cwd, projects, join(temp, ".local/bin")]) mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const name of ["lab.mjs", "adapters", "bridge", "transport/forward.mjs", "../rex-stuff/src/rex-client.mjs"])
      cpSync(join(root, name), join(cwd, name), { recursive: true });
    writeFileSync(join(temp, ".local/bin/agy"), [
      "#!/bin/sh", "set -eu", "test -t 0",
      'test "$PWD" = "$HOME/personal/roam-projects/My App"',
      'test -z "${OPENAI_API_KEY-}${PI_CODING_AGENT_DIR-}"',
      'echo verified > result.txt', '"$REX_WORKERS_CALLBACK" report verified',
    ].join("\n") + "\n", { mode: 0o700 });
    await run("studio");
    assert.deepEqual((await call("discover")).targets, []);
    symlinkSync(temp, join(projects, "escape"));
    mkdirSync(join(projects, "My App"), { mode: 0o700 });
    const { targets } = await call("discover");
    assert.deepEqual(targets.map(t => t.project), ["My App"]);
    assert(!targets[0].profiles.some(p => p === "pi" || p.includes("demo")));
    const args = { requestId: "studio", machine: "studio", profile: "agy", project: "My App", workspace: join(projects, "My App"), conversation: "1", place: "place", brief: "Example" };
    await assert.rejects(call("delegate", { ...args, project: "escape", requestId: "escape" }), /authorized/);
    await assert.rejects(call("delegate", { ...args, profile: "demo", requestId: "demo" }), /authorized/);
    await assert.rejects(call("delegate", { ...args, profile: "pi" }), /authorized/);
    await assert.rejects(call("delegate", { ...args, workspace: temp }), /workspace/);
    const { id: taskId } = await call("delegate", args);
    const deadline = Date.now() + 7000;
    let task;
    do {
      await delay(50);
      task = await call("get", { taskId });
    } while (["working", "starting"].includes(task.state) && Date.now() < deadline);
    assert.equal(task.report, "verified", task.error || task.state);
    assert.equal(readFileSync(join(projects, "My App/result.txt"), "utf8"), "verified\n");
  } finally {
    await run("down");
    rmSync(temp, { recursive: true, force: true });
  }
});

test("scoped assignment survives a lost bridge and a lost tunnel without a second launch", {
  skip: !binary && "Use ./lab check with the bundled runtime and private Rex servers",
  timeout: 60000,
}, async () => {
  const temp = mkdtempSync("/private/tmp/workshop-");
  const cwd = join(temp, "project");
  const data = join(cwd, ".lab");
  const run = (...args) => exec(process.execPath, ["lab.mjs", ...args], { cwd, timeout: 30000,
    env: { LAB_REX_BIN: binary, HOME: temp, TMPDIR: temp, PATH: "/usr/bin:/bin" } });
  const call = (method, p) => rpc(join(data, "roam.sock"), method, { scope: "trial-one", ...p });
  const args = { requestId: "once", machine: "second", profile: "demo", project: "playground", brief: "Inspect." };
  let lease;
  try {
    mkdirSync(cwd);
    for (const name of ["lab.mjs", "playground", "bridge", "transport/forward.mjs", "../rex-stuff/src/rex-client.mjs"])
      cpSync(join(root, name), join(cwd, name), { recursive: true });
    await run("bridge-only");
    const [{ id: taskId }, again] = await Promise.all([
      call("delegate", args), call("delegate", args),
      assert.rejects(call("delegate", { ...args, machine: "local" }), { code: "conflict" }),
    ]);
    assert.equal(again.id, taskId);
    await assert.rejects(call("get", { scope: "trial-two", taskId }), { code: "missing" });
    const until = async predicate => {
      const end = Date.now() + 7000;
      do {
        const task = await call("get", { taskId });
        if (predicate(task)) return task;
        await delay(50);
      } while (Date.now() < end);
      assert.fail("Assignment did not reach expected state");
    };
    const first = await until(t => t.state === "blocked");
    const reply = { taskId, questionId: first.question.id, text: "After recovery" };
    await run("reconnect", "second");
    const restored = await until(t => t.state === "blocked");
    assert.deepEqual(restored.location, first.location);
    assert.deepEqual(restored.question, first.question);
    assert.equal((await call("list", {})).tasks.length, 1);
    lease = await hold(join(data, "second", "operator.sock"), "take", { taskId, key: "terminal" });
    await until(t => t.manual);
    await assert.rejects(call("reply", reply), { code: "conflict" });
    await assert.rejects(call("cancel", { taskId }), { code: "conflict" });
    lease.destroy();
    await until(t => !t.manual);
    await run("unplug");
    await until(t => t.state === "disconnected");
    await assert.rejects(call("reply", reply), { code: "offline" });
    await run("reconnect", "second");
    await call("reply", reply);
    await assert.rejects(call("reply", reply), { code: "conflict" });
    const final = await until(t => t.state === "completed");
    assert.match(final.report, /After recovery/);
    const file = join(data, "second", "tasks", taskId, "work", "inspection.json");
    assert.equal(JSON.parse(readFileSync(file, "utf8")).title, reply.text);
    assert.equal((await call("delegate", args)).id, taskId);
    assert.equal((await call("list", {})).tasks.length, 1);
  } finally {
    lease?.destroy();
    await run("down");
    rmSync(temp, { recursive: true, force: true });
  }
});
