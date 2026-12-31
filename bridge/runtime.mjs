// Paths and environment for the standalone lab. Nothing modifies the user's
// Rex configuration, discovery folders, account settings or default Pi data.
import { accessSync, constants, existsSync, lstatSync, mkdirSync, writeFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, isAbsolute } from "node:path";
import { homedir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";

export const root = fileURLToPath(new URL("../", import.meta.url));
export const lab = join(root, ".lab");
export const home = join(lab, "home");
export const pi = join(lab, "roam");
export const node = process.execPath;
export const piCli = join(dirname(node), "../../pi-roam/node_modules/@earendil-works/pi-roam/dist/pi-roam.js");
export const binary = process.env.LAB_REX_BIN || join(homedir(),
  "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex");
export const machineDir = machine => join(lab, machine);
export const isPeer = name => typeof name === "string" && /^peer-[a-z][a-z0-9-]{0,15}$/.test(name);
export const linkPath = name => {
  if (!isPeer(name)) throw Error("Use a station ID like peer-studio");
  return join(lab, "links", name + ".sock");
};
export const endpoint = dir => "unix://" + join(dir, "rex.sock");
export const paths = [dirname(node), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
export const env = {
  HOME: home, TMPDIR: join(lab, "tmp"), SHELL: "/bin/sh", PATH: paths.join(":"),
  LANG: "en_US.UTF-8", USER: userInfo().username, LOGNAME: userInfo().username,
  XDG_CONFIG_HOME: join(home, ".config"), XDG_CACHE_HOME: join(home, ".cache"),
  XDG_DATA_HOME: join(home, ".local/share"), XDG_STATE_HOME: join(home, ".local/state"),
  XDG_RUNTIME_DIR: join(lab, "tmp"), GIT_CONFIG_NOSYSTEM: "1",
  GIT_CEILING_DIRECTORIES: lab,
  REX_WORKERS_SOCKET: join(lab, "roam.sock"),
};

export function privateDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw Error("Need private, user-owned directory " + dir);
}

export function setup(needsRoam = false) {
  process.umask(0o077);
  if (!isAbsolute(binary)) throw Error("LAB_REX_BIN must be absolute");
  for (const dir of [lab, home, env.TMPDIR, join(lab, "projects"), join(lab, "links")]) privateDir(dir);
  accessSync(binary, constants.X_OK);
  if (needsRoam) {
    privateDir(pi);
    accessSync(piCli, constants.R_OK);
  }
  if (Buffer.byteLength(join(lab, "local", "worker.sock")) > 102)
    throw Error("Use a shorter path for the lab's Unix sockets");
}

// Only the explicitly selected studio service receives the operator HOME.
// Neither the Roam process nor the Rex server inherits the user's environment.
function studioConfig(dir) {
  const nativeHome = process.env.LAB_STUDIO_HOME;
  if (!nativeHome || !isAbsolute(nativeHome) || nativeHome === home)
    throw Error("Native CLI profiles require ./lab studio");
  const projectsRoot = join(nativeHome, "personal/roam-projects");
  const trusted = path => {
    const stat = lstatSync(path);
    return stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o022);
  };
  const canonical = realpathSync(projectsRoot);
  function projects() {
    if (!trusted(projectsRoot) || realpathSync(projectsRoot) !== canonical)
      throw Error("Expected an owner-controlled ~/personal/roam-projects directory");
    const entries = readdirSync(projectsRoot, { withFileTypes: true });
    return Object.fromEntries(entries.filter(d => d.isDirectory() && /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,78}$/.test(d.name))
      .map(d => [d.name, join(projectsRoot, d.name)]).filter(([, path]) => trusted(path)));
  }
  const profiles = {};
  for (const profile of ["claude", "codex", "agy"]) {
    const executable = [join(nativeHome, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]
      .map(d => join(d, profile)).find(path => existsSync(path));
    if (!executable) continue;
    accessSync(executable, constants.X_OK);
    profiles[profile] = { executable, nativeHome };
  }
  if (!Object.keys(profiles).length) throw Error("No supported native CLI installed");
  return { dir, machine: "studio", profiles, projects };
}

export function machineConfig(machine) {
  const dir = machineDir(machine);
  privateDir(dir);
  if (machine === "studio") return studioConfig(dir);
  const projects = Object.fromEntries(readdirSync(join(lab, "projects"), { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z][a-z0-9_-]{0,62}$/.test(d.name))
    .map(d => [d.name, join(lab, "projects", d.name)]));
  const profiles = { demo: {} };
  // Explicit lab-only flags. Never fall back to a logged-in CLI or real HOME.
  for (const profile of ["claude", "codex", "agy"]) {
    const prefix = "LAB_" + profile.toUpperCase();
    const executable = process.env[prefix + "_BIN"];
    if (!executable) continue;
    if (!isAbsolute(executable)) throw Error(prefix + "_BIN must be absolute");
    accessSync(executable, constants.X_OK);
    if (profile === "agy") {
      if (process.env.LAB_AGY_ISOLATED_ACCOUNT !== "yes")
        throw Error("Antigravity requires a separate OS account; see adapters/README.md");
      profiles[profile] = { executable };
      continue;
    }
    const key = process.env[prefix + "_API_KEY"];
    if (!key) throw Error(prefix + "_API_KEY required; account login reuse is disabled");
    const variable = profile === "codex" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
    profiles[profile] = { executable, credentials: { [variable]: key } };
  }
  return { machine, dir, projects: () => projects, profiles };
}

export const exec = promisify(execFile);
export function runRex(dir, args) {
  return exec(binary, ["--autostart=false", "-S", endpoint(dir), ...args],
    { cwd: dir, env, timeout: 12000 });
}

export function runPi(...args) {
  return exec(node, [piCli, ...args, "--dir", pi], { cwd: home, env, timeout: 90000, maxBuffer: 8 * 1024 * 1024 });
}

export function cleanChild(exe, args, extra = {}) {
  const child = spawn(exe, args, { cwd: lab, env: { ...env, ...extra }, stdio: ["ignore","inherit","inherit"] });
  child.on("error", err => console.error("Child failed:", err.message));
  return child;
}

export function spawnRex(dir) {
  const config = join(dir, "init.lua");
  writeFileSync(config, "-- Deliberately empty; standalone trial only.\n");
  return cleanChild(binary, ["server", "run", "--listen", endpoint(dir), "--state-dir", join(dir, "state"),
    "--restore=false", "--config", config, "--no-fs"], { REX_CONFIG: config });
}
