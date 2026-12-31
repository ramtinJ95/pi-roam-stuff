// Runs in a detached process with a clean environment. Only these private
// servers and sockets are managed here. No PID files or broad process kills.
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { binary, cleanChild, endpoint, env, lab, machineDir, node, pi, privateDir, isPeer, linkPath,
  root, runPi, runRex, spawnRex } from "./runtime.mjs";
import { Gateway } from "./gateway.mjs";
import { listen, rpc } from "./wire.mjs";
import { forward } from "../transport/forward.mjs";
import { guide } from "./guide.mjs";

const [mode, ...peers] = process.argv.slice(2);
const station = mode === "station";
const real = mode === "studio";
if (station && (peers.length !== 1 || !isPeer(peers[0]))) throw Error("Invalid station name");
const names = station ? peers : real ? ["studio"] : ["local", "second"];
const workers = new Map();
const servers = new Map();
const cleanup = [];
let stopping = false;
let ready = false;
let piStarted = false;
let control;
let hub;
let tunnel;
let switching = false;
const controlPath = join(lab, "control.sock");

async function terminate(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  const closed = once(child, "close");
  child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), 4500);
  try { await closed; } finally { clearTimeout(force); }
}

async function shutdown(error) {
  if (stopping) return;
  stopping = true;
  if (error) console.error("Trial error:", error.message);
  if (piStarted) {
    try { await runPi("stop"); }
    catch (e) { console.error("Roam stop failed:", e.message); }
  }
  for (const close of cleanup.reverse()) {
    try { await close(); } catch (e) { console.error("Cleanup failed:", e.message); }
  }
  for (const child of workers.values()) await terminate(child);
  for (const child of servers.values()) await terminate(child);
  control?.();
  process.exit(error ? 1 : 0);
}

async function until(fn, title) {
  const end = Date.now() + 12000;
  let last;
  do {
    if (stopping) throw Error("Stopping");
    try { if (await fn()) return; } catch (e) { last = e; }
    await delay(80);
  } while (Date.now() < end);
  throw Error("Not ready: " + title + " " + (last?.message || ""));
}

async function launch(name) {
  const dir = machineDir(name);
  const credentials = Object.fromEntries(Object.entries(process.env)
    .filter(([k]) => /^LAB_(CLAUDE|AGY|CODEX)_(BIN|API_KEY|ISOLATED_ACCOUNT)$/.test(k)));
  const child = cleanChild(node, [join(root, "bridge/serve.mjs"), name],
    { LAB_REX_BIN: binary, ...credentials,
      ...(real && { LAB_STUDIO_HOME: process.env.LAB_STUDIO_HOME }) });
  workers.set(name, child);
  child.once("close", code => {
    if (workers.get(name) === child && !stopping) {
      console.error("Service exited:", name, code, "— use ./lab reconnect " + name);
    }
  });
  await until(() => rpc(join(dir, "fleet.sock"), "discover", { scope: "health" }, 1500), name + " service");
}

async function openRoam() {
  // Capture, never log, the one-use owner URL printed at startup.
  try {
    await runPi("start", "--host", "127.0.0.1", "--port", "0");
    piStarted = true;
  } catch (e) {
    throw Error("Isolated Roam failed to start. " + (e.stderr || "").replace(/https?:\S+/g, "[redacted]").slice(0, 900));
  }
}

async function connectTunnel() {
  const second = machineDir("second");
  tunnel = await forward({ binary, server: endpoint(second), local: join(lab, "forward.sock"),
    remote: join(second, "fleet.sock"), label: "lab-tunnel", onExit: e => {
      tunnel = undefined;
      console.error("Rex forward stopped:", e.message, "— use ./lab reconnect second");
    } });
}

async function request(method, p) {
  if (method === "status") return { ready, stopping, mode, machines: names, piStarted,
    connected: [...(hub?.nodes.values() ?? [])].filter(n => n.connected).map(n => n.machine) };
  if (!ready || switching || stopping) throw Error("Lab is changing state. Check ./lab status");
  if (method === "stop") {
    setImmediate(() => shutdown());
    return { stopping: true };
  }
  switching = true;
  try {
    if (method === "pause" && piStarted) {
      await runPi("stop");
      piStarted = false;
      return { piStarted };
    }
    if (method === "resume" && !piStarted && mode === "up") {
      await openRoam();
      return { piStarted };
    }
    if (method === "unplug" && tunnel) {
      await tunnel();
      tunnel = undefined;
      await until(() => !hub.nodes.get("second").connected, "tunnel disconnect");
      return { disconnected: "second" };
    }
    if (method === "reconnect" && names.includes(p.machine)) {
      const child = workers.get(p.machine);
      if (p.machine === "second" && !tunnel) await connectTunnel();
      else {
        workers.delete(p.machine);
        await terminate(child);
        await launch(p.machine);
      }
      await until(() => hub.nodes.get(p.machine).connected, p.machine + " gateway");
      return { connected: p.machine };
    }
    throw Error("Invalid control request or incorrect trial state");
  } finally {
    switching = false;
  }
}

async function start() {
  control = await listen(controlPath, request);
  for (const signal of ["SIGHUP","SIGTERM","SIGINT"]) process.once(signal, () => shutdown());
  const paths = {};
  if (mode === "up") {
    const guideServer = await guide(pi);
    cleanup.push(guideServer.close);
  }
  for (const name of names) {
    const dir = machineDir(name);
    privateDir(dir);
    const child = spawnRex(dir);
    servers.set(name, child);
    child.once("close", () => { if (!stopping) shutdown(Error(name + " isolated Rex stopped")); });
    await until(async () => {
      const status = JSON.parse((await runRex(dir, ["server", "status", "--json"])).stdout);
      return status.pid === child.pid;
    }, name + " Rex");
    await launch(name);
    paths[name] = join(dir, "fleet.sock");
  }

  if (!station && !real) {
    // A real tunnel against the second sandbox. Additional stations must be
    // forwarded separately by their owner; no lookup of hosts or credentials.
    const second = machineDir("second");
    await runRex(second, ["new", "lab-tunnel", "--json", "--shell=none", "--", "/bin/cat"]);
    await connectTunnel();
    cleanup.push(() => tunnel?.());
    paths.second = join(lab, "forward.sock");
    for (const peer of peers) paths[peer] = linkPath(peer);
  }
  hub = new Gateway(paths);
  cleanup.push(await hub.start(env.REX_WORKERS_SOCKET));
  await until(() => [...hub.nodes.values()].every(n => n.connected), "service snapshots");
  await rpc(env.REX_WORKERS_SOCKET, "discover", { scope: "health" });
  if (mode === "up") await openRoam();
  ready = true;
  console.log("Trial ready", new Date().toISOString());
}
start().catch(shutdown);
