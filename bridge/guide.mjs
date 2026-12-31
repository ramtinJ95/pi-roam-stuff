// An offline *script*, not an LLM. Roam still runs the actual tool, subscription,
// question and report paths. Never evaluate text supplied by a person or worker.
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { briefing, menu, openThread, recordDecision, publish, dispatch, native, scout, reviewer, closeThread } from "./workshop.mjs";

const model = "workshop-guide";
const marker = "// Managed by ./lab. Delete this line to manage this file yourself.\n";
const intro = "This is the offline Workshop guide, not an AI model. In **workshop_pm** send **demo project** to open a work thread. In any session, send **demo native** for native research and review or **demo second** for a forwarded Rex inspection. Use Inbox to answer any external question. For other tasks, choose a separately configured model.";
const textOf = m => typeof m.content === "string" ? m.content : (m.content ?? []).map(part => part.text ?? "").join("\n");

function call(name, args) {
  return { tool_calls: [{ index: 0, id: "call_" + randomUUID().replaceAll("-", ""), type: "function",
    function: { name, arguments: JSON.stringify(args) } }] };
}

function answer(messages) {
  const last = messages.at(-1);
  if (!last) return { content: intro };
  const input = textOf(last).trim();
  // Igor's passive Board notice can follow a tool result in the same step.
  if (last.role === "user" && !input.startsWith("<sender ") && input.includes("Board") && messages.at(-2)?.role === "tool")
    return answer(messages.slice(0, -1));
  if (last.role === "tool") {
    if (input.includes("Added to chat.")) return { content: "Use these buttons with the **Workshop guide** selected. Each click starts a new scripted exercise. Send **demo help** to show them again." };
    if (input.includes("inbox inspection:")) return { content: "A scripted contractor is inspecting the sample on **second**. Watch Inbox for the title decision." };
    if (input.includes("native verified")) return { content: "Native scout read the sample and checked in on the Board. No external CLI was used." };
    if (input.includes("artifact checked")) return { content: "Artifact checked." };
    if (input.includes("scout checked")) return { content: "Scout checked inventory.mjs and replied on the Board." };
    if (input.includes("brief sent:")) return { content: "Opened **Inventory inspection** and sent the brief. Open that session's **+ → Rex Workers** pane for the worker question." };
    if (input.includes("created:")) return { content: "The session exists, but delivery was not confirmed. Inspect it before retrying." };
    if (input.includes("sent to PM")) return { content: "Posted the outcome for review on the Board and notified **workshop_pm**." };
    if (input.includes("posted to Workshop")) return { content: "Published the check-in to the project Feed." };
    if (input.includes("project note saved")) return { content: "Saved **Workshop · acceptance** in the project. Open Vault to inspect it." };
    return { content: input.includes("accepted:")
      ? "Inspection requested. Open **+ → Rex Workers** to follow it or answer the worker directly in Rex."
      : "Action unconfirmed. Expand the tool result to see what happened. Check for partial work before retrying." };
  }
  if (last.role !== "user") return { content: intro };
  const script = code => call("codemode", { code });
  const scoutTask = /^<sender kind="conversation" [^>]+\/>\s*Workshop scout: read inventory\.mjs and reply on Board thread ([a-f0-9-]{36})$/.exec(input);
  if (scoutTask) return script(scout(scoutTask[1]));
  const reviewTask = /^<sender kind="conversation" [^>]+\/>\s*Workshop reviewer: inspect ([a-f0-9-]{36}) for Board ([a-f0-9-]{36})$/.exec(input);
  if (reviewTask) return script(reviewer(reviewTask[1], reviewTask[2]));
  const agent = /^<sender kind="agent" session="([a-f0-9-]+)" [^>]+\/>\s*(.*)$/;
  const sent = agent.exec(input);
  if (sent?.[2] === briefing) return script(dispatch("second", true));
  if (sent?.[2].startsWith("Workshop result:")) return { content: "The work thread checked in. Review the assignment ID above with **./lab peek ID**. Accept or request changes yourself." };
  const update = /^<sender kind="plugin" plugin="rex-workers" [^>]+\/>\s*Rex worker update [^:]+: (\{.*\})$/.exec(input);
  if (update) {
    const task = JSON.parse(update[1]);
    const pm = messages.filter(m => m.role === "user").map(m => agent.exec(textOf(m).trim())).find(a => a?.[2] === briefing);
    const close = closeThread(task, pm?.[1]);
    if (close) return script(close);
    if (task.state === "blocked") return { content: "The worker has a question. Answer once in **+ → Rex Workers**." };
    if (task.state === "completed") return { content: "The worker submitted a report. Review the card and verify the evidence in its private checkout before accepting it." };
    return { content: "The worker sent a status update. Check **+ → Rex Workers** before continuing." };
  }
  const command = /^<sender kind="person" [^>]+\/>\s*([\s\S]*)$/.exec(input)?.[1] ?? "";
  if (/^(help|demo help)$/i.test(command)) return script(menu());
  if (command.startsWith("Use poteto-mode for this goal only,"))
    return { content: "The project template expanded correctly. The Workshop guide does not execute poteto-mode; select an AI model and resend the command to run the workflow." };
  if (command === "demo project") return script(openThread());
  if (command === "demo note") return script(recordDecision());
  if (command === "demo publish") return script(publish());
  if (command === "demo native") return script(native());
  const choice = /^demo (local|second|inbox)$/i.exec(command)?.[1]?.toLowerCase();
  return choice ? script(dispatch(choice, false)) : { content: intro };
}

export async function guide(pi) {
  const file = join(pi, "models.json");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isFile()) throw Error("Expected a regular lab models.json file");
    const previous = readFileSync(file, "utf8");
    if (!previous.startsWith(marker)) {
      console.log("Using operator-managed models.json; offline guide disabled.");
      return { close() {} };
    }
    let saved;
    try { saved = JSON.parse(previous.slice(marker.length)); }
    catch { throw Error("Invalid managed models.json; refusing to replace it"); }
    const old = saved?.providers?.workshop;
    if (!old || JSON.stringify(saved) !== JSON.stringify(configFor(old.baseUrl, old.apiKey)))
      throw Error("Refusing to overwrite edited models.json. Remove the management comment to own it.");
  }
  const key = randomUUID();
  const server = createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions" || req.headers.authorization !== "Bearer " + key) {
      res.writeHead(404).end();
      return;
    }
    try {
      let body = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8 * 1024 * 1024) return res.writeHead(413).end();
      }
      const request = JSON.parse(body);
      const delta = answer(request.messages);
      const id = "chatcmpl-" + randomUUID();
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      const send = (delta, reason = null) => res.write("data: " + JSON.stringify({
        id, object: "chat.completion.chunk", created: Math.floor(Date.now()/1000), model,
        choices: [{ index: 0, delta, finish_reason: reason }],
      }) + "\n\n");
      send({ role: "assistant", ...delta });
      send({}, delta.tool_calls ? "tool_calls" : "stop");
      res.end("data: [DONE]\n\n");
    } catch { res.writeHead(400).end(); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const config = configFor("http://127.0.0.1:" + server.address().port + "/v1", key);
  const next = file + "." + randomUUID();
  writeFileSync(next, marker + JSON.stringify(config, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  renameSync(next, file);
  return { close: () => server.close() };
}

function configFor(baseUrl, apiKey) {
  return { providers: { workshop: {
    baseUrl, api: "openai-completions", apiKey, authHeader: true,
    models: [{ id: model, name: "Workshop guide · scripted, no AI", contextWindow: 128000, maxTokens: 4096 }],
  } } };
}
