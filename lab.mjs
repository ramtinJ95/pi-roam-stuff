import { spawn } from "node:child_process";
import { openSync, closeSync, existsSync, cpSync, rmSync, lstatSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { lab, home, pi, root, node, env, setup, runPi, runRex, machineDir, privateDir, binary, exec, isPeer, linkPath } from "./bridge/runtime.mjs";
import { rpc } from "./bridge/wire.mjs";
import { inspect } from "./bridge/operator.mjs";

const control = join(lab, "control.sock");
const call = (method, params = {}) => rpc(env.REX_WORKERS_SOCKET, method, { scope: "operator", ...params });
const state = () => rpc(control, "status", {}, 2000).catch(e => {
  if (["ENOENT","ECONNREFUSED"].includes(e.code)) return null;
  throw e;
});

async function prepare(full) {
  const project = join(lab, "projects", "playground");
  if (!existsSync(project)) cpSync(join(root, "playground"), project, { recursive: true });
  if (!lstatSync(project).isDirectory()) throw Error("Expected a real playground directory inside the lab");
  if (!full) return;
  await exec(node, [join(root, "integrations/pstack/pstack.mjs"), "install", project], { env, cwd: home });
  await stagePlugins(join(pi, "plugins"));
}

async function stagePlugins(piPlugins) {
  await exec(node, [join(root, "integrations/igor/sync.mjs"), "check"], { env, cwd: home, timeout: 90000 });
  privateDir(piPlugins);
  const items = ["bots", "feed", "agent-comms", "ask", "cards", "vault", "better-skills-tool",
    "guardian", "routines", "subdir-agents", "codex-provider", "codex-conversion"];
  const staged = join(root, "integrations/igor/staged");
  for (const id of [...items, "rex-workers"]) {
    const src = id === "rex-workers" ? join(root, "plugins", id) : join(staged, id);
    if (!existsSync(join(src, "plugin.json"))) throw Error("Missing " + id + "; see integrations/igor/README.md");
    const dest = join(piPlugins, id);
    if (existsSync(dest)) rmSync(dest, { recursive: true });
    cpSync(src, dest, { recursive: true, verbatimSymlinks: true, filter: path =>
      id !== "rex-workers" || !path.startsWith(join(src, "node_modules")) });
  }
  const { stageActivity } = await import("./integrations/igor/activity/stage.mjs");
  stageActivity(piPlugins);
  const { stageBoard } = await import("./integrations/igor/board.mjs");
  stageBoard(join(piPlugins, "agent-comms"), join(piPlugins, "rex-workers"));
  // Use the installed app's artwork, not a vendored logo or a remote image.
  const icon = "/Applications/Rex.app/Contents/Resources/App Icon.icns";
  if (existsSync(icon)) {
    const png = join(env.TMPDIR, randomUUID() + ".png");
    try {
      await exec("/usr/bin/sips", ["-s", "format", "png", "-z", "64", "64", icon, "--out", png], { env, timeout: 5000 });
      writeFileSync(join(piPlugins, "rex-workers", "rex-icon.ts"),
        'export const rexIcon = "data:image/png;base64,' + readFileSync(png).toString("base64") + '";\n');
    } finally { rmSync(png, { force: true }); }
  }
}

async function up(mode, args) {
  const real = mode === "studio";
  if (real && args.length) throw Error("Native workers use installed CLI profiles; no additional flags.");
  const live = args.includes("--live-workers");
  const rest = args.filter(arg => arg !== "--live-workers");
  const start = [];
  if (mode === "station") {
    if (rest.length !== 1 || !isPeer(rest[0])) throw Error("Expected ./lab station peer-NAME");
    start.push(rest[0]);
  } else {
    while (rest.length) {
      if (rest.shift() !== "--peer" || !rest.length) throw Error("Expected ./lab up [--peer peer-NAME] [--live-workers]");
      const peer = rest.shift();
      const path = linkPath(peer);
      const info = lstatSync(path);
      if (!info.isSocket() || info.uid !== process.getuid() || (info.mode & 0o077))
        throw Error("Expected a private forwarded socket: " + path);
      if (start.includes(peer)) throw Error("Duplicate station");
      start.push(peer);
    }
  }
  if (await state()) throw Error("Trial already running. See ./lab status");
  if (existsSync(join(pi, "server.sock")) || existsSync(join(pi, "supervisor.sock")))
    throw Error("Previous Roam socket still present; verify that this lab instance stopped before restaging.");
  if (!real) await prepare(mode === "up");
  const extra = live ? Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => /^LAB_(CLAUDE|AGY|CODEX)_(BIN|API_KEY|ISOLATED_ACCOUNT)$/.test(k))) :
    real ? { LAB_STUDIO_HOME: homedir() } : {};
  if (live && !Object.keys(extra).some(k => k.endsWith("_BIN")))
    throw Error("Set a dedicated lab worker profile first. See adapters/README.md");
  const log = openSync(join(lab, "service.log"), "w", 0o600);
  const child = spawn(node, [join(root, "bridge/supervisor.mjs"), mode, ...start], {
    detached: true, cwd: lab, env: { ...env, LAB_REX_BIN: binary, ...extra }, stdio: ["ignore", log, log],
  });
  closeSync(log);
  child.unref();
  const end = Date.now() + 120000;
  do {
    if (child.exitCode != null || child.signalCode) throw Error("Startup failed. See .lab/service.log");
    if ((await state())?.ready) {
      console.log(mode === "station" ? "Station ready: " + join(machineDir(start[0]), "fleet.sock") :
        mode === "studio" ? "Studio bridge ready. No extra Roam server." :
        "Trial ready. " + (mode === "bridge-only" ? "./lab demo" : "Run ./lab link privately for a browser sign-in."));
      return;
    }
    await delay(250);
  } while (Date.now() < end);
  throw Error("Startup timed out. Inspect .lab/service.log and ./lab status");
}

async function down() {
  if (!await state()) return console.log("Trial is not running");
  await rpc(control, "stop", {});
  const end = Date.now() + 45000;
  while (Date.now() < end) {
    if (!await state()) return console.log("Stopped only the trial");
    await delay(200);
  }
  throw Error("Shutdown timed out. See .lab/service.log");
}

async function main([command, ...args]) {
  if (!command || command === "help") return console.log([
    "./lab studio                     Only the studio Rex bridge for an existing Roam",
    "./lab stage-desktop              Prepare plugins for one desktop Pi (no installation)",
    "./lab up                         Start scripted workshop instead",
    "./lab station peer-NAME           Standalone executor only (see transport/README.md)",
    "./lab link                       Print a private one-time Roam sign-in link",
    "./lab status | plugins            Check trial services or plugin state",
    "./lab check                      Run offline checks with disposable test data",
    "./lab demo [local|second]             Start a scripted Rex inspection",
    "./lab tasks                      List assignments from the operator CLI",
    "./lab answer TASK_ID QUESTION_ID 'text'",
    "./lab cancel TASK_ID",
    "./lab inspect [local|second]      List private Rex sessions",
    "./lab peek ID                    Checkout path and Rex screen (first 8 ID characters suffice)",
    "./lab takeover ID                Manually type into that exact live Rex terminal",
    "./lab capture MACHINE SESSION BLOCK",
    "./lab pause | resume             Stop/start just Roam, leaving Rex workers alive",
    "./lab unplug                     Disconnect the second machine tunnel",
    "./lab reconnect [local|second]    Restore the tunnel or restart a service, not its workers",
    "./lab down                       Shut down the lab including live lab terminals",
  ].join("\n"));
  if (command === "check") return (await import("./bridge/check.mjs")).check();
  setup(command === "up");
  if (command === "stage-desktop") {
    const stage = mkdtempSync(join(lab, "desktop-"));
    await stagePlugins(stage);
    // Pin the desktop server to Studio only. It must not subscribe to the
    // workshop gateway or receive any of the demo instance's events.
    const path = join(machineDir("studio"), "fleet.sock");
    writeFileSync(join(stage, "rex-workers", "endpoint.ts"),
      "export const serviceSocket = () => " + JSON.stringify(path) + ";\n");
    console.log(stage);
    return;
  }
  if (["up", "studio", "station", "bridge-only"].includes(command)) return up(command, args);
  if (command === "down") return down();
  const status = await state();
  if (command === "status") {
    console.log(status ?? "Trial is not running");
    if (status?.ready) console.log(JSON.stringify(await call("discover")));
    return;
  }
  if (!status?.ready || status.stopping) throw Error("Start Rex with ./lab studio (or ./lab up for the workshop)");
  const machine = args[0] ?? status.machines[0];
  if (["demo","inspect","capture","reconnect"].includes(command) && !status.machines.includes(machine))
    throw Error("Expected a station managed on this host: " + status.machines.join(", "));
  switch (command) {
    case "link":
    case "plugins": {
      if (!status.piStarted) throw Error("Roam is paused or running in bridge-only mode");
      console.log((await runPi(...(command === "link" ? ["login", "--link"] : ["plugin", "list"]))).stdout.trim());
      return;
    }
    case "demo": {
      if (status.machines.includes("studio")) throw Error("Demos are off in studio");
      if (args.length > 1) throw Error("Use ./lab demo [local|second]");
      return call("delegate", { machine, profile: "demo", project: "playground",
        name: "Inspection", requestId: "cli:" + randomUUID(), brief: "Inspect this lab checkout." });
    }
    case "tasks": return call("list");
    case "peek":
    case "takeover": return inspect(args[0], command === "takeover", status.machines);
    case "answer": return call("reply", { taskId: args[0], questionId: args[1], text: args[2] });
    case "cancel": return call("cancel", { taskId: args[0] });
    case "inspect": console.log((await runRex(machineDir(machine), ["ls"])).stdout); return;
    case "capture": {
      if (!/^session:[a-f0-9-]+$/.test(args[1]) || !/^block:[a-f0-9-]+$/.test(args[2]))
        throw Error("Use full session: and block: IDs");
      console.log((await runRex(machineDir(machine), ["capture", "-s", args[1], "-b", args[2], "--trim"])).stdout);
      return;
    }
    case "pause":
    case "resume":
    case "unplug":
    case "reconnect": return rpc(control, command, { machine }, 100000);
    default: throw Error("Unknown command. See ./lab help");
  }
}

try {
  const result = await main(process.argv.slice(2));
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (e) {
  console.error((e.stderr || e.message).replace(/https?:\S+/g, "[redacted]"));
  process.exitCode = 1;
}
