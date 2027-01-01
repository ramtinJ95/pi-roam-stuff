import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, parse } from "node:path";
import { homedir } from "node:os";
import { prompt } from "./generate.mjs";

const stamp = "pstack/.generated";

function digest(files) {
  const hash = createHash("sha256");
  for (const name of [...files.keys()].sort()) {
    const bytes = files.get(name);
    hash.update(name + "\0" + bytes.length + "\0").update(bytes);
  }
  return hash.digest("hex");
}

function exists(path, directory) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error("Unsafe project path: " + path);
  return true;
}

function readProject(project) {
  const root = realpathSync(project);
  if (root === parse(root).root || root === realpathSync(homedir()) || !exists(root, true))
    throw new Error("Expected an explicit project directory, not home or root");
  const pi = join(root, ".pi");
  exists(pi, true);
  exists(join(pi, "prompts"), true);
  const files = new Map();
  if (exists(join(pi, prompt), false)) files.set(prompt, readFileSync(join(pi, prompt)));
  const refs = join(pi, "pstack");
  if (exists(refs, true)) {
    if (!exists(join(pi, stamp), false)) throw new Error("Refusing unmanaged .pi/pstack");
    function readDir(dir) {
      const entries = readdirSync(dir, { withFileTypes: true });
      if (!entries.length) throw new Error("Unexpected empty directory: " + dir);
      for (const entry of entries) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) readDir(path);
        else if (entry.isFile()) files.set(path.slice(pi.length + 1), readFileSync(path));
        else throw new Error("Unsafe project entry: " + path);
      }
    }
    readDir(refs);
  }
  const recorded = files.get(stamp)?.toString();
  files.delete(stamp);
  if ((recorded !== undefined || files.size) && recorded !== digest(files))
    throw new Error("Unmanaged prompt or generated drift. Inspect and move aside .pi/pstack and .pi/" + prompt);
  return { pi, recorded };
}

export function projectFiles(project, files, install = false) {
  const { pi, recorded } = readProject(project);
  const next = digest(files);
  if (recorded === next) return;
  if (!install) throw new Error("Missing or stale generated files. Run install for this project.");

  mkdirSync(join(pi, "prompts"), { recursive: true });
  const stage = mkdtempSync(join(pi, ".pstack-"));
  const old = join(stage, "old");
  for (const [file, bytes] of files) {
    const path = join(stage, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes, { flag: "wx" });
  }
  writeFileSync(join(stage, stamp), next);
  // Only replace an intact previous generation. Leave the staging directory
  // (including the old references) for recovery if publication fails.
  if (recorded) renameSync(join(pi, "pstack"), old);
  renameSync(join(stage, "pstack"), join(pi, "pstack"));
  renameSync(join(stage, prompt), join(pi, prompt));
  rmSync(stage, { recursive: true });
}
