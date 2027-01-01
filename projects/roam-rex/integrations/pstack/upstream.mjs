import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const source = "https://github.com/cursor/plugins.git";
const cache = join(import.meta.dirname, ".cache");
const repo = join(cache, "upstream.git");
const lock = join(import.meta.dirname, "upstream.json");

function git(args, input) {
  // Public source only. Never inherit a checkout, credential helper or URL rewrite.
  return execFileSync("git", ["--git-dir=" + repo, "-c", "core.hooksPath=/dev/null", ...args], {
    env: { PATH: process.env.PATH, HOME: cache, GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" },
    input, maxBuffer: 32 << 20, timeout: 90_000,
  });
}

function sha(value) {
  if (!/^[0-9a-f]{40}$/.test(value)) throw new Error("Expected a full Git SHA");
  return value;
}

export function pins() {
  return JSON.parse(readFileSync(lock, "utf8"));
}

export function activate(active, previous) {
  mkdirSync(cache, { recursive: true });
  const temp = join(cache, "pin-" + process.pid);
  writeFileSync(temp, JSON.stringify({ active, previous }, null, 2) + "\n", { flag: "wx" });
  renameSync(temp, lock);
}

function treeOf(commit) {
  const tree = git(["rev-parse", "--verify", sha(commit) + ":pstack"]).toString().trim();
  return sha(tree);
}

export function fetchPin(commit = "refs/heads/main") {
  mkdirSync(cache, { recursive: true });
  git(["init", "-q", "--bare", "--template="]);
  if (commit !== "refs/heads/main") sha(commit);
  git(["fetch", "-q", "--no-tags", "--no-recurse-submodules", "--depth=1", source, commit]);
  const fetched = git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"]).toString().trim();
  if (commit !== "refs/heads/main" && commit !== fetched) throw new Error("Unexpected upstream commit");
  git(["update-ref", "refs/pins/" + sha(fetched), fetched]);
  return { commit: fetched, tree: treeOf(fetched) };
}

export function review(before, after) {
  const range = [before.commit, after.commit, "--", "pstack", "scripts/generate-pstack-harness-trees.mjs"];
  const diff = ["diff", "--no-ext-diff", "--no-textconv"];
  const stat = git([...diff, "--stat", ...range]).toString().trim();
  if (!stat) return false;
  console.log(stat);
  const host = /Cursor|Claude|Task|[A-Za-z]+ tool|AskQuestion|agent|readonly|environment:|model|automation|Bugbot|MCP|permissions?|approval|autonomy|todolist|\/[a-z]+-/i;
  const lines = git([...diff, ...range]).toString().split("\n").filter(line => /^\+[^+]/.test(line) && host.test(line));
  if (lines.length) console.log("Review host-sensitive additions (" + lines.length + "):\n" +
    lines.slice(0, 10).map(line => JSON.stringify(line.slice(0, 240))).join("\n"));
  console.log("Review full diff from integrations/pstack:\ngit --git-dir=.cache/upstream.git " + [...diff, ...range].join(" "));
  return true;
}

// Read exact blobs; no checkout, filters, symlinks, archive substitutions or upstream scripts.
export function references(pin) {
  if (treeOf(pin.commit) !== sha(pin.tree)) throw new Error("pstack subtree hash mismatch");
  const files = [];
  for (const entry of git(["ls-tree", "-rz", pin.tree]).toString().split("\0").filter(Boolean)) {
    const [, id, path] = /^100(?:644|755) blob ([a-f0-9]{40})\t(.+)$/.exec(entry) ?? [];
    if (!id) throw new Error("Unsupported Git entry: " + entry);
    if (path !== "LICENSE" && !/\.(md|jpg|png|yaml|tsv)$/.test(path)) continue;
    if (!/^[A-Za-z0-9_/-][A-Za-z0-9_./-]*$/.test(path) || path.includes("/.") || path.startsWith("/"))
      throw new Error("Unexpected reference path: " + path);
    files.push({ id, path });
  }
  const bytes = git(["cat-file", "--batch"], files.map(f => f.id + "\n").join(""));
  let offset = 0;
  const refs = new Map();
  for (const { id, path } of files) {
    const start = bytes.indexOf(10, offset) + 1;
    const [oid, type, size] = bytes.toString("utf8", offset, start - 1).split(" ");
    offset = start + Number(size) + 1;
    if (oid !== id || type !== "blob" || bytes[offset - 1] !== 10) throw new Error("Bad Git blob: " + path);
    refs.set(path, bytes.subarray(start, offset - 1));
  }
  return refs;
}
