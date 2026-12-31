// Deterministic exercise of the real worker path. Never execute brief text.
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { readdir, writeFile } from "node:fs/promises";
import { callback } from "./callback.mjs";

const status = s => process.stdout.write("\x1b]7501;app=trial:state=" + s + "\x1b\\");
const printable = s => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
status("working");
console.log("Rex Workers  /  demo worker  ·  no model or shell");
console.log("Brief:", printable(process.env.DEMO_BRIEF));
const files = (await readdir(".")).filter(f => !f.startsWith("."));
await callback("progress", { text: "Listed the private checkout." });
const text = "What should I name the inspection? Reply in Roam or type a title in this Rex block.";
const questionId = randomUUID();
const response = callback("ask", { questionId, text }, 0);
status("blocked:kind=question");
console.log(text);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", line => {
  if (!line.trim()) return;
  callback("answer", { questionId, text: line }).catch(e => console.error(e.message));
});
const answer = await response;
input.close();
process.stdin.pause();
status("working");
const report = printable(answer.text).slice(0, 160) + " — inspected " + files.length +
  " visible entries in this assignment's private checkout: " + files.slice(0, 20).map(printable).join(", ") +
  ". Saved inspection.json. Demo only; no model ran.";
await writeFile("inspection.json", JSON.stringify({ title: answer.text, files }, null, 2) + "\n", { flag: "wx" });
await callback("report", { text: report });
console.log(report);
status("done");
