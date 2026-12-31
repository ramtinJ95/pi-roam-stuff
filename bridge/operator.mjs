// Operator only. Never register these controls as model tools or web methods.
// Show a Rex snapshot before each explicit line/key, not a second terminal renderer.
import { createInterface } from "node:readline/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { binary, endpoint, machineDir, env, runRex } from "./runtime.mjs";
import { hold, rpc } from "./wire.mjs";

const clean = text => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");

export async function assignment(prefix) {
  if (!/^[a-f0-9-]{8,36}$/.test(prefix ?? "")) throw Error("Expected assignment ID or first 8 characters");
  const { tasks } = await rpc(env.REX_WORKERS_SOCKET, "subscribe", { scope: "*" });
  const matches = tasks.filter(t => t.id.startsWith(prefix));
  if (matches.length !== 1) throw Error("Missing or ambiguous assignment ID");
  return matches[0];
}

export async function inspect(prefix, interact, localMachines) {
  const task = await assignment(prefix);
  if (!localMachines.includes(task.machine))
    throw Error("Run this command on the execution host: " + task.machine);
  const dir = machineDir(task.machine);
  console.log(task.id, task.machine, task.profile, task.state);
  if (task.machine === "studio") console.log("Shared folder: ~/personal/roam-projects/" + task.project);
  else console.log("Checkout:", join(dir, "tasks", task.id, "work"));
  if (!task.location) throw Error("Rex location unavailable");
  const { session, block } = task.location;
  console.log("Rex:", session, block);
  if (interact && (!process.stdin.isTTY || !process.stdout.isTTY))
    throw Error("Manual intervention needs an interactive terminal");
  const path = join(dir, "operator.sock");
  const id = { taskId: task.id, key: randomUUID() };
  const lease = interact ? await hold(path, "take", id) : null;
  const prompt = interact ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  const ended = new AbortController();
  lease?.once("close", () => ended.abort());
  prompt?.once("close", () => ended.abort());
  prompt?.once("SIGINT", () => ended.abort());
  try {
    do {
      const current = lease ? await rpc(path, "check", id) : task;
      let result;
      try { result = await runRex(dir, ["capture", "-s", session, "-b", block, "--trim"]); }
      catch (error) {
        const latest = await assignment(task.id);
        if (!["failed","completed","cancelled"].includes(latest.state) || !error.stderr?.includes("not found")) throw error;
        console.log("Rex block closed.", clean(latest.report || latest.error || latest.state));
        return;
      }
      console.log(clean(result.stdout).trimEnd().split("\n").slice(-40).join("\n"));
      if (!prompt) return;
      const structured = current.question && task.profile !== "demo";
      if (structured) console.log("Question:", clean(current.question.text));
      const line = await prompt.question("Rex · " + (structured ? ":answer TEXT" : "text + Enter") +
        " | :key NAME | Enter refresh | :q leave > ", { signal: ended.signal });
      if (line === ":q") return;
      if (!line) continue;
      if (line.startsWith(":answer ") && structured) {
        await rpc(path, "answer", { ...id, questionId: current.question.id, text: line.slice(8) });
        continue;
      }
      const key = line.match(/^:key ([a-z0-9+-]+)$/i)?.[1];
      if (!key && line.startsWith(":")) { console.log("Unknown command"); continue; }
      const live = await rpc(path, "check", id);
      if (live.question?.id !== current.question?.id || (structured && !key)) {
        console.log("Not sent. Refresh and use :answer for a structured question.");
        continue;
      }
      // Never resolve an input via focus, cache an answer or switch blocks.
      // Pipe text via stdin, not command line arguments.
      const flags = ["--autostart=false", "-S", endpoint(dir)];
      const args = key ? ["send-key", "-s", session, "-b", block, key] :
        ["send", "-s", session, "-b", block, "--submit"];
      await new Promise((resolve, reject) => {
        const child = execFile(binary, [...flags, ...args], { cwd: dir, env, timeout: 5000 },
          e => e ? reject(Error("Rex refused input. Check the original block.")) : resolve());
        child.stdin.on("error", reject);
        child.stdin.end(key ? "" : line);
      });
      if (task.profile === "demo" && !key) {
        // Rex accepting input doesn't imply the worker consumed it. Keep the
        // lease until its callback closes the question or explicitly time out.
        const deadline = Date.now() + 3000;
        do {
          await delay(50);
          const next = await rpc(path, "check", id);
          if (!next.question) return;
        } while (Date.now() < deadline);
        throw Error("Input was queued, but the answer was not confirmed. Inspect before retrying.");
      }
    } while (true);
  } finally { prompt?.close(); lease?.destroy(); }
}
