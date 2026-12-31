#!/usr/bin/env node
// Capability is scoped to one assignment and supplied by the private launcher;
// MCP/extension clients need neither a controller socket nor a terminal ID.
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { rpc } from "./wire.mjs";

export async function callback(method, args, wait = 15000) {
  const path = process.env.SHEPHERDR_WORKER_SOCKET;
  const [taskId, token] = (process.env.SHEPHERDR_WORKER_TOKEN || "").split(":");
  if (!path || !taskId || !token) throw Error("No assignment capability");
  let next = 150;
  let disconnected;
  for (;;) {
    try {
      return await rpc(path, method, { taskId, token, ...args }, wait);
    } catch (e) {
      if (!["closed","ENOENT","ECONNREFUSED","ECONNRESET","EPIPE"].includes(e.code)) throw e;
      disconnected ??= Date.now();
      if (Date.now() - disconnected > 30000) throw Error("Bridge unavailable for 30 seconds; verify delivery in Roam");
      await delay(next);
      next = Math.min(next * 2, 2000);
    }
  }
}

if (import.meta.main) {
  try {
    const [method, text] = process.argv.slice(2);
    if (!["ask", "clarify", "progress", "report"].includes(method) || !text || process.argv.length !== 4)
      throw Error("Expected ask, clarify, progress or report and one text argument");
    const questionId = randomUUID();
    const question = method === "ask" || method === "clarify";
    if (question) {
      // MCP aborting the tool is different from the bridge restarting.
      // Retract only this invocation's question, never a later one.
      const withdraw = async () => {
        const deadline = setTimeout(() => process.exit(1), 1500);
        try { await callback("withdraw", { questionId }, 1000); }
        finally { clearTimeout(deadline); process.exit(1); }
      };
      for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, withdraw);
    }
    const result = await callback(method, { text, questionId }, question ? 0 : 15000);
    console.log(result.text ?? "ok");
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
