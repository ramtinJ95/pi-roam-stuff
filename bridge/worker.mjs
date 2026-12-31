// Started by Rex directly, never via an interactive shell or the user's RCs.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { userInfo } from "node:os";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rpc } from "./wire.mjs";
import { callback } from "./callback.mjs";

process.umask(0o077);
const [socket, taskId] = process.argv.slice(2);
const assignment = await rpc(socket, "claim", { taskId, block: process.env.REX_BLOCK });
const { profile, home, cwd, token, brief, executable, credentials, nativeHome } = assignment;
const file = name => fileURLToPath(new URL(name, import.meta.url));
const tmp = join(home, "tmp");
mkdirSync(tmp, { recursive: true, mode: 0o700 });
process.env.SHEPHERDR_WORKER_SOCKET = socket;
process.env.SHEPHERDR_WORKER_TOKEN = taskId + ":" + token;
const env = {
  HOME: nativeHome ?? home, TMPDIR: tmp, PWD: cwd, SHELL: "/bin/sh",
  PATH: [dirname(process.execPath), ...(nativeHome ? [join(nativeHome, ".local/bin")] : []),
    "/opt/homebrew/bin","/usr/local/bin","/usr/bin","/bin","/usr/sbin","/sbin"].join(":"),
  LANG: "en_US.UTF-8", TERM: "xterm-256color", COLORTERM: "truecolor",
  ...(nativeHome ? {
    USER: userInfo().username, LOGNAME: userInfo().username,
  } : {
    XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local/share"),
    XDG_CACHE_HOME: join(home, ".cache"), XDG_STATE_HOME: join(home, ".local/state"),
  }),
  GIT_CONFIG_NOSYSTEM: "1", GIT_CEILING_DIRECTORIES: dirname(cwd),
  SHEPHERDR_WORKER_SOCKET: socket, SHEPHERDR_WORKER_TOKEN: process.env.SHEPHERDR_WORKER_TOKEN,
  ...credentials,
};

let message;
try {
  const run = profile === "demo" ? { command: process.execPath, args: [file("demo.mjs")], env: { ...env, DEMO_BRIEF: brief } }
    : await (await import("../adapters/index.mjs")).prepare({
      profile, executable, taskId, brief, cwd, home, env, callback: file("callback.mjs"),
      nativeHome,
    });
  const child = spawn(run.command, run.args, { env: run.env, stdio: "inherit", cwd });
  // Foreground PTY delivers SIGINT to the entire group. Don't kill the launcher
  // if the inner CLI treats Ctrl-C as 'stop turn' rather than 'exit'.
  process.on("SIGINT", () => {});
  for (const s of ["SIGHUP","SIGTERM"]) process.on(s, () => child.kill(s));
  const [code, signal] = await once(child, "exit");
  process.exitCode = code ?? 1;
  message = profile + " closed (" + (signal || code) + ") without submitting a report";
} catch (e) {
  message = "Could not start " + profile + ": " + e.message;
  console.error(message);
  process.exitCode = 1;
}
await callback("exit", { message }).catch(e => console.error("Exit notification:", e.message));
