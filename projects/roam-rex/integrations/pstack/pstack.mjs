#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { activate, fetchPin, pins, references, review } from "./upstream.mjs";
import { brief, generate } from "./generate.mjs";
import { projectFiles } from "./project.mjs";

const cache = join(import.meta.dirname, ".cache");
const candidate = join(cache, "candidate.json");
const usage = "pstack.mjs sync | check [PROJECT] [--upstream] | install PROJECT | brief PROJECT GOAL | update [SHA] | promote SHA | rollback";

function render(pin) {
  if (!existsSync(join(cache, "upstream.git"))) throw new Error("Run sync first");
  return generate(pin, references(pin));
}

function main(command, ...args) {
  const { active, previous } = pins();
  let selected = active;
  if (command === "sync" && !args.length) {
    fetchPin(active.commit);
    render(active);
    if (previous) {
      fetchPin(previous.commit);
      references(previous);
    }
  } else if (command === "check") {
    const remote = args.at(-1) === "--upstream";
    if (remote) args.pop();
    if (args.length > 1) throw new Error(usage);
    const files = render(active);
    if (args.length) projectFiles(args[0], files);
    if (remote) {
      const latest = fetchPin();
      if (review(active, latest)) {
        throw new Error("Upstream pstack changed at " + latest.commit + ". Run update to stage.");
      }
    }
  } else if (command === "install" && args.length === 1) {
    projectFiles(args[0], render(active), true);
  } else if (command === "brief" && args.length === 2) {
    projectFiles(args[0], render(active));
    return console.log(brief(args[1]));
  } else if (command === "update" && args.length <= 1) {
    render(active);
    const next = fetchPin(args[0]);
    if (!review(active, next)) return console.log("No upstream pstack or harness changes since " + active.commit);
    render(next);
    writeFileSync(candidate, JSON.stringify({ base: active.commit, next }));
    return console.log("Pin unchanged. After review: node pstack.mjs promote " + next.commit);
  } else if (command === "promote" && args.length === 1) {
    const { base, next } = JSON.parse(readFileSync(candidate, "utf8"));
    if (base !== active.commit || next.commit !== args[0]) throw new Error("Not the staged update");
    selected = next;
  } else if (command === "rollback" && !args.length) {
    if (!previous) throw new Error("No previous pin");
    selected = previous;
  } else {
    throw new Error(usage);
  }

  if (selected !== active) {
    render(selected);
    activate(selected, active);
    console.log("Pin changed. Run install again in each selected project.");
  }
  console.log("pstack OK: " + selected.commit + " tree " + selected.tree);
}

try {
  main(...process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
