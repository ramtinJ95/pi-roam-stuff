// Stage only. No plugin install, Rex startup, focus resolution or worker launch.
import { accessSync, constants, existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { RexClient } from "../../../../rex-stuff/src/rex-client.mjs";

export async function desktop(stage, root, binary) {
  const node = process.execPath;
  if (!isAbsolute(binary)) throw Error("Expected an absolute Rex executable");
  const home = homedir();
  const socket = "unix://" + pathToFileURL(join(home, "Library/Application Support/rex/server.sock")).pathname;
  const checkout = join(root, "../../../rex-stuff");
  accessSync(join(checkout, "native/client.mjs"), constants.R_OK);
  const { host_id: hostId, plugins } = await new RexClient(socket, binary).call("server.status");
  if (!hostId || !plugins?.some(p => p.name === "local.shepherdr"))
    throw Error("Start local Rex with Rexherd installed before staging");
  const programs = {};
  for (const profile of ["claude", "codex", "agy"]) {
    const executable = [join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]
      .map(dir => join(dir, profile)).find(path => existsSync(path));
    if (!executable) continue;
    accessSync(executable, constants.X_OK);
    programs[profile] = executable;
  }
  if (!Object.keys(programs).length) throw Error("No supported native CLI installed");
  const entry = join(home, ".config/pi/server/default/plugins/rex-workers/rexherd.mjs");
  const state = join(home, "Library/Application Support/rex-workers/default");
  const config = { node, entry, checkout, home, state, binary, socket, hostId, programs };
  writeFileSync(join(stage, "rex-workers/endpoint.ts"), [
    'import type { Desktop } from "./native.ts";',
    "export const desktop: Desktop = " + JSON.stringify(config, null, 2) + ";",
    "",
  ].join("\n"));
}
