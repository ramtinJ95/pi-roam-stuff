import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validate } from "./generate.mjs";
import { pins, references } from "./upstream.mjs";

test("rejects dangling playbooks, relative links and new host assumptions", () => {
  const mode = "skills/poteto-mode/";
  const refs = new Map([
    ["LICENSE", "MIT License"], [mode + "worker.md", ""],
    [mode + "playbooks/feature.md", ""], [mode + "playbooks/investigation.md", ""],
    [mode + "SKILL.md", "---\nname: poteto-mode\n---\n"],
  ]);
  validate(refs);
  for (const [body, problem] of [
    ["[missing](other.md)", /missing reference/],
    ["`playbooks/new.md`", /needs playbooks\/new/],
    ["`/new-controller`", /unmapped command/],
    ["Use the CloudLauncher tool", /review host term/],
  ]) {
    refs.set(mode + "worker.md", body);
    assert.throws(() => validate(refs), problem);
  }
});

const synced = existsSync(join(import.meta.dirname, ".cache/upstream.git"));
test("offline project install, PM brief, drift and ownership", {
  skip: synced ? false : "run node pstack.mjs sync for the canonical integration test",
}, t => {
  const home = mkdtempSync(join(tmpdir(), "pstack-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const project = join(home, "project");
  const pi = join(project, ".pi");
  const cli = (...args) => execFileSync(process.execPath, [join(import.meta.dirname, "pstack.mjs"), ...args], {
    cwd: home, env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8", stdio: "pipe",
  });
  const { active } = pins();
  assert.throws(() => references({ ...active, tree: "0".repeat(40) }), /hash mismatch/);

  mkdirSync(project);
  cli("install", project);
  cli("install", project);
  cli("check", project);
  assert.deepEqual(readdirSync(pi).sort(), ["prompts", "pstack"]);
  assert.deepEqual(readdirSync(join(pi, "prompts")), ["poteto-mode.md"]);
  const template = join(pi, "prompts/poteto-mode.md");
  const body = readFileSync(template, "utf8").split("---\n")[2];
  const goal = "Check scope with $1 left alone";
  assert.equal(cli("brief", project, goal), body.replace("$ARGUMENTS", () => goal));
  assert.match(readFileSync(join(pi, "pstack/adapter.md"), "utf8"), /playbooks\/feature\.md/);
  assert.deepEqual(readFileSync(join(pi, "pstack/upstream/LICENSE")), references(active).get("LICENSE"));

  appendFileSync(template, "local edit");
  assert.throws(() => cli("check", project), /generated drift/);
  assert.throws(() => cli("install", project), /generated drift/);
  assert.match(readFileSync(template, "utf8"), /local edit$/);

  const other = join(home, "other");
  mkdirSync(other);
  symlinkSync(pi, join(other, ".pi"));
  assert.throws(() => cli("install", other), /Unsafe project path/);
});
