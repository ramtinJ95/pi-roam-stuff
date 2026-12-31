import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdir, realpath, lstat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

const run = promisify(execFile);

// Never add worktrees or refs to a user's repository. A registered project is
// a seed inside the lab. Each assignment gets its own inspectable checkout.
export async function checkout({ seed, dir, id, shared = false }) {
  if (!seed || !isAbsolute(seed)) throw Error("Missing registered project");
  const dest = join(dir, "tasks", id);
  const home = join(dest, "home");
  const cwd = join(dest, "work");
  await mkdir(dest, { recursive: false, mode: 0o700 });
  await mkdir(home, { mode: 0o700 });
  // Studio passes a host-selected, owner-controlled direct child. Do not
  // clone away uncommitted edits or pretend these changes need merging.
  if (shared) {
    if (!(await lstat(seed)).isDirectory()) throw Error("Invalid studio project");
    return { home, cwd: seed };
  }
  const root = await realpath(join(dir, "..", "projects"));
  const source = await realpath(seed);
  if (!source.startsWith(root + sep)) throw Error("Not a lab project");
  const git = await lstat(join(source, ".git")).catch(e => {
    if (e.code !== "ENOENT") throw e;
  });
  if (git) {
    if (!git.isDirectory()) throw Error("Only standalone, trusted seed repositories can be cloned");
    const options = { cwd: dest, timeout: 60000, env: {
      HOME: home, PATH: process.env.PATH, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1",
    } };
    await run("git", ["clone", "--no-hardlinks", "--single-branch", "--no-tags",
      "--", source, cwd], options);
    await run("git", ["-C", cwd, "remote", "remove", "origin"], options);
  } else {
    await cp(source, cwd, { recursive: true, errorOnExist: true, force: false,
      filter: async path => {
        if ((await lstat(path)).isSymbolicLink())
          throw Error("No symlinks in plain project seeds: " + relative(source, path));
        return true;
      } });
  }
  return { home, cwd };
}
