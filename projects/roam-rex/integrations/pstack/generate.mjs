import { readFileSync } from "node:fs";
import { join, posix } from "node:path";

const mode = "skills/poteto-mode";
const adapter = readFileSync(join(import.meta.dirname, "adapter.md"), "utf8");
const worker = readFileSync(join(import.meta.dirname, "worker.md"));
export const prompt = "prompts/poteto-mode.md";

export function brief(goal) {
  if (!goal?.trim()) throw new Error("Provide a goal");
  return [
    "Use poteto-mode for this goal only, as the sole main Pi orchestrator.",
    "Read .pi/pstack/adapter.md first. If unavailable, report the blocker.",
    "Local permissions, approvals, human direction and budget override upstream.",
    "Do not propagate this mode to delegates. If the goal is empty, ask for it.",
    "",
    "Goal: " + goal,
  ].join("\n");
}

// Check the same inline links and skill names used by the canonical generator,
// plus playbook paths (often code spans, not links) and foreign host commands.
export function validate(refs) {
  if (!refs.get("LICENSE")?.toString().startsWith("MIT License")) throw new Error("Review upstream license");
  for (const file of ["SKILL.md", "worker.md", "playbooks/feature.md", "playbooks/investigation.md"])
    if (!refs.has(mode + "/" + file)) throw new Error("Missing poteto-mode " + file);

  const paths = new Set(refs.keys());
  for (const path of refs.keys())
    for (let dir = posix.dirname(path); dir !== "."; dir = posix.dirname(dir)) paths.add(dir);

  for (const [file, bytes] of refs) {
    if (!file.endsWith(".md")) continue;
    const body = bytes.toString();
    const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(file)?.[1];
    if (skill && body.match(/^name:\s*["']?([\w-]+)["']?\s*$/m)?.[1] !== skill)
      throw new Error("Skill name mismatch: " + file);

    for (const [, href] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = href.split(/[?#]/)[0];
      if (!target || /^[a-z][\w+.-]*:/i.test(target)) continue;
      const local = posix.join(posix.dirname(file), target).replace(/\/$/, "");
      if (target.startsWith("/") || !paths.has(local))
        throw new Error(file + " links to missing reference " + href);
    }
    if (file.startsWith(mode + "/")) {
      for (const [, rel] of body.matchAll(/`(?:\.\.\/)?((?:playbooks|references)\/[\w-]+\.md)`/g))
        if (!refs.has(mode + "/" + rel)) throw new Error(file + " needs " + rel);
    }
    if (!/^(skills|agents)\//.test(file)) continue;
    for (const [, name] of body.matchAll(/`\/([a-z][a-z0-9-]*)`/g))
      if (!refs.has("skills/" + name + "/SKILL.md") && !new RegExp("/" + name + "(?![\\w-])").test(adapter))
        throw new Error(file + ": unmapped command /" + name);
    for (const [term] of body.matchAll(/\b(?:[A-Z][a-zA-Z]+(?= tool\b)|AskQuestion|Task|[a-z]+_[a-z_]+(?=: ))\b/g))
      if (term !== "The" && !new RegExp("\\b" + term + "\\b").test(adapter))
        throw new Error(file + ": review host term " + term);
  }
}

export function generate(pin, refs) {
  validate(refs);
  const links = [...refs.keys()].filter(file => file.startsWith(mode + "/playbooks/") && file.endsWith(".md")).sort()
    .map(file => "- [" + posix.basename(file, ".md") + "](upstream/" + file + ")");
  const index = adapter.trimEnd() + "\n\n## Playbooks\n\ncursor/plugins " + pin.commit +
    " (pstack " + pin.tree + ")\n\n" + links.join("\n") + "\n";
  const template = [
    "---",
    "description: Run the pstack workflow for one goal, subject to local permissions.",
    "argument-hint: <goal>",
    "---",
    brief("$ARGUMENTS"),
    "",
  ].join("\n");
  const files = new Map([
    [prompt, Buffer.from(template)],
    ["pstack/adapter.md", Buffer.from(index)],
    ["pstack/worker.md", worker],
  ]);
  for (const [file, bytes] of refs) files.set("pstack/upstream/" + file, bytes);
  return files;
}
